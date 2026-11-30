import assert from 'node:assert/strict';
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
  assert.deepEqual(manager.status(dir), { running: true, url: first.url, port: first.port });
  assert.equal((await fetch(`${first.url}game/scene/start.txt`)).status, 200);
  assert.deepEqual(await manager.stop(dir), { running: false });
  assert.deepEqual(manager.status(dir), { running: false });
  await assert.rejects(fetch(first.url));
  const again = await manager.start(dir, 0);
  assert.equal((await fetch(`${again.url}game/scene/start.txt`)).status, 200);
  await manager.stopAll();
  assert.deepEqual(manager.status(dir), { running: false });
});
