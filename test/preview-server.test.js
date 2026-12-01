import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { createPreviewManager, resolveRequestPath, startPreview } from '../src/preview-server.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

test('resolveRequestPath maps root and directories to index.html and refuses traversal', t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'index.html': 'shell', 'assets/app.js': '', 'game/scene/nested/index.html': '' });
  assert.equal(resolveRequestPath(dir, '/'), path.join(dir, 'index.html'));
  assert.equal(resolveRequestPath(dir, '/game/scene/nested/'), path.join(dir, 'game/scene/nested/index.html'));
  assert.equal(resolveRequestPath(dir, '/assets/app.js'), path.join(dir, 'assets/app.js'));
  assert.equal(resolveRequestPath(dir, '/game/scene/%E6%97%A5%E6%9C%AC.txt'), null);
  for (const bad of ['/../package.json', '/..%2f..%2fsecret', '/%25', '/missing.png']) {
    assert.equal(resolveRequestPath(dir, bad), null, bad);
  }
});

test('the server serves files with content types, honours HEAD, and answers 404/405', async t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'index.html': '<h1>shell</h1>', 'game/bgm/summer.mp3': 'audio' });
  const session = await startPreview(dir, { port: 0 });
  t.after(session.close);
  assert.match(session.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

  const index = await fetch(session.url);
  assert.equal(index.status, 200);
  assert.equal(index.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(await index.text(), '<h1>shell</h1>');

  const head = await fetch(`${session.url}game/bgm/summer.mp3`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await head.text(), '');

  assert.equal((await fetch(`${session.url}game/scene/start.txt`)).status, 200);
  assert.equal((await fetch(`${session.url}..%2f..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${session.url}nope.png`)).status, 404);
  assert.equal((await fetch(session.url, { method: 'POST' })).status, 405);
});

test('the preview manager runs one server per project and reports status', async t => {
  const manager = createPreviewManager();
  t.after(manager.stopAll);
  const dir = makeProject(t, VALID_PROJECT);
  assert.deepEqual(manager.status(dir), { running: false });
  const first = await manager.start(dir, 0);
  const second = await manager.start(dir, 0);
  assert.equal(first.running, true);
  assert.equal(second.url, first.url);
  assert.deepEqual(manager.status(dir), { running: true, url: first.url, port: first.port, runtimeDir: null, runtime: null, startScene: null, syncConnected: 0 });
  const withRuntime = await manager.start(makeProject(t, VALID_PROJECT), 0, { runtimeVersion: '4.6.7' });
  assert.equal(withRuntime.runtime, '4.6.7', 'status carries the served runtime version for the panel tooltip');
  assert.equal((await fetch(`${first.url}game/scene/start.txt`)).status, 200);
  assert.deepEqual(await manager.stop(dir), { running: false });
  assert.deepEqual(manager.status(dir), { running: false });
  await assert.rejects(fetch(first.url));
  const again = await manager.start(dir, 0);
  assert.equal((await fetch(`${again.url}game/scene/start.txt`)).status, 200);
  await manager.stopAll();
  assert.deepEqual(manager.status(dir), { running: false });
});

test('with a runtime dir, engine files come from the runtime while game/ always comes from the project', async t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'game/scene/only-project.txt': ';' });
  const runtime = makeProject(t, {
    'index.html': '<h1>WebGAL engine</h1>',
    'assets/main.js': 'engine()',
    // 引擎自带的示例游戏：必须被工程的 game/ 完全遮蔽
    'game/scene/start.txt': 'ENGINE SAMPLE',
    'game/scene/only-runtime.txt': 'RUNTIME ONLY',
  });
  const session = await startPreview(dir, { port: 0, runtimeDir: runtime });
  t.after(session.close);
  assert.equal(session.runtimeDir, runtime);
  assert.equal(await (await fetch(session.url)).text(), '<h1>WebGAL engine</h1>', '/ falls back to the runtime index.html');
  assert.equal(await (await fetch(`${session.url}assets/main.js`)).text(), 'engine()');
  assert.equal(await (await fetch(`${session.url}game/scene/start.txt`)).text(), readFileSync(path.join(dir, 'game/scene/start.txt'), 'utf8'), 'project game wins');
  assert.equal((await fetch(`${session.url}game/scene/only-project.txt`)).status, 200);
  assert.equal((await fetch(`${session.url}game/scene/only-runtime.txt`)).status, 404, 'runtime game/ is unreachable');
  assert.equal((await fetch(`${session.url}nope.html`)).status, 404);
});

test('the merged resolver still refuses traversal through the runtime dir', async t => {
  const dir = makeProject(t, VALID_PROJECT);
  const runtime = makeProject(t, { 'index.html': 'x' });
  const session = await startPreview(dir, { port: 0, runtimeDir: runtime });
  t.after(session.close);
  const status = await rawGet(session.port, '/assets/..%2f..%2fpackage.json');
  assert.equal(status, '404');
});

test('a pinned start scene is served in place of start.txt without touching disk; a plain start unpins', async t => {
  const dir = makeProject(t, VALID_PROJECT);
  const startFile = path.join(dir, 'game/scene/start.txt');
  const real = readFileSync(startFile, 'utf8');
  const startSceneRef = { current: null };
  const session = await startPreview(dir, { port: 0, startSceneRef });
  t.after(session.close);
  // 用 node:http 而不是 fetch：系统随机分配的端口可能落在 fetch 的“坏端口”名单里
  const text = (url) => new Promise((resolve, reject) => {
    http.get(url, (res) => { let body = ''; res.setEncoding('utf8'); res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body })); }).on('error', reject);
  });
  assert.equal((await text(`${session.url}game/scene/start.txt`)).body, real, 'unpinned: the real entry scene');

  startSceneRef.current = 'chapter2.txt';
  const pinned = await text(`${session.url}game/scene/start.txt`);
  assert.equal(pinned.status, 200);
  assert.equal(pinned.type, 'text/plain; charset=utf-8');
  assert.equal(pinned.body, 'changeScene:chapter2.txt;', 'the engine always opens start.txt, so it is redirected to the pinned scene');
  assert.equal((await text(`${session.url}game/scene/chapter2.txt`)).body, 'WebGAL:Chapter two;\nchangeScene:start.txt;\n', 'other scenes are untouched');
  assert.equal(readFileSync(startFile, 'utf8'), real, 'the file on disk is never modified');
  const head = await new Promise((resolve, reject) => { http.request(`${session.url}game/scene/start.txt`, { method: 'HEAD' }, (res) => { res.resume(); res.on('end', () => resolve(res)); }).on('error', reject).end(); });
  assert.equal(head.statusCode, 200);
  assert.equal(head.headers['content-type'], 'text/plain; charset=utf-8', 'HEAD is answered with the same headers and no body');

  startSceneRef.current = null;
  assert.equal((await text(`${session.url}game/scene/start.txt`)).body, real, 'unpinned again');

  // 管理器：start 带 scene 就钉住，不带 scene 的一切 start 都从头开始
  const manager = createPreviewManager();
  t.after(manager.stopAll);
  const pinnedStatus = await manager.start(dir, 0, { startScene: 'chapter2.txt' });
  assert.equal(pinnedStatus.startScene, 'chapter2.txt');
  assert.equal((await text(`${pinnedStatus.url}game/scene/start.txt`)).body, 'changeScene:chapter2.txt;');
  assert.equal(manager.status(dir).startScene, 'chapter2.txt');
  const plain = await manager.start(dir, 0);
  assert.equal(plain.startScene, null, 'a plain start unpins');
  assert.equal((await text(`${plain.url}game/scene/start.txt`)).body, real);
});

function rawGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(`GET ${rawPath} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
    });
    socket.once('data', (chunk) => { resolve(chunk.toString().split('\r\n')[0].split(' ')[1]); socket.destroy(); });
    socket.once('error', reject);
  });
}
