// 需要 DSH 运行时：powershell -NoProfile -ExecutionPolicy Bypass -File test/dsh-tests.ps1
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { assertSupportedJsonSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { createTools } from '../tools.js';
import { createAssetService } from '../src/asset-provider.js';
import { createPreviewManager } from '../src/preview-server.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

const TOOLS = ['webgal_init', 'webgal_list_assets', 'webgal_lint_scene', 'webgal_write_scene', 'webgal_preview', 'webgal_story', 'webgal_asset', 'webgal_runtime_install'];

function mount(cwd, config = { runtimeTemplate: '' }) {
  const registered = new Map();
  const ctx = { workingDirectory: { ensure: async () => cwd } };
  const preview = createPreviewManager();
  const assets = createAssetService();
  const runtimeDir = path.join(cwd, '.runtimes');
  for (const definition of createTools({ ctx, config: { runtimeDir, ...config }, preview, assets })) registered.set(definition.name, definition);
  return { tools: registered, preview, assets, runtimeDir };
}

// 假 agent 让工具走 ctx.workingDirectory.ensure(exec.agent) 解析相对路径；没有 agent 时才回退到 process.cwd()。
async function call(tools, name, args) {
  const tool = tools.get(name);
  const value = await tool.execute(args, { agent: {}, signal: new AbortController().signal });
  assert.deepEqual(validateJsonSchemaValue(tool.output.schema, value, ''), [], `${name} output matches its declared schema`);
  return { value, text: tool.output.render(args, value).map(block => block.text).join('\n') };
}

test('registers exactly the eight WebGAL tools with schemas the registry accepts', t => {
  const { tools } = mount(makeProject(t, {}));
  assert.deepEqual([...tools.keys()], TOOLS);
  for (const tool of tools.values()) {
    assert.ok(tool.description.length > 40);
    assert.doesNotThrow(() => assertSupportedJsonSchema(tool.parameters), `${tool.name} parameters`);
    assert.doesNotThrow(() => assertSupportedJsonSchema(tool.output.schema), `${tool.name} output`);
    assert.equal(typeof tool.output.render, 'function');
  }
  assert.deepEqual(tools.get('webgal_init').parameters.required, ['project_dir']);
  assert.deepEqual(tools.get('webgal_preview').parameters.required, ['project_dir', 'action']);
  assert.equal(tools.get('webgal_lint_scene').parameters.properties.scene_file.type, 'string');
  assert.ok(!('required' in tools.get('webgal_lint_scene').parameters.properties), 'optional parameters stay optional');
});

test('local argument validation agrees with the DSH validator on valid and invalid samples', async t => {
  const { tools, preview } = mount(makeProject(t, {}));
  t.after(preview.stopAll);
  const samples = [
    ['webgal_init', { project_dir: 'demo', title: 'x' }],
    ['webgal_init', { project_dir: 'demo' }],
    ['webgal_init', {}],
    ['webgal_init', { project_dir: 42 }],
    ['webgal_init', { project_dir: 'demo', extra: true }],
    ['webgal_preview', { project_dir: '.', action: 'status', port: 0 }],
    ['webgal_preview', { project_dir: '.', action: 'explode' }],
    ['webgal_preview', { project_dir: '.', action: 'start', port: 1.5 }],
    ['webgal_preview', { project_dir: '.', action: 'start', port: '8080' }],
    ['webgal_lint_scene', { project_dir: '.', scene_file: 'start.txt' }],
    ['webgal_write_scene', { project_dir: '.', scene_file: 'a.txt' }],
    ['webgal_story', { project_dir: '.', action: 'read' }],
    ['webgal_story', { project_dir: '.', action: 'write' }],
    ['webgal_story', { project_dir: '.', action: 'write', patch: { chapters: [{ id: 'a' }] } }],
    ['webgal_story', { project_dir: '.', action: 'write', patch: { bogus: 1 } }],
    ['webgal_asset', { project_dir: '.', kind: 'background', name: 'x' }],
    ['webgal_asset', { project_dir: '.', kind: 'live2d', name: 'x' }],
    ['webgal_asset', { project_dir: '.', kind: 'bgm', name: 'x', mood: 'not-a-mood' }],
    ['webgal_runtime_install', { action: 'list' }],
    ['webgal_runtime_install', { action: 'install' }],
    ['webgal_runtime_install', { action: 'install', zip_path: 'x.zip' }],
  ];
  for (const [name, args] of samples) {
    const tool = tools.get(name);
    // 只比较“是否被参数校验拒绝”：参数合法时函数体仍可能因工程不存在等原因抛普通 Error
    const rejectedByArgs = await tool.execute(args, { agent: {}, signal: new AbortController().signal }).then(() => false, error => error.name === 'ToolArgsError');
    const dshValid = validateJsonSchemaValue(tool.parameters, args, '').length === 0;
    assert.equal(!rejectedByArgs, dshValid, `${name} ${JSON.stringify(args)}: local rejected=${rejectedByArgs} dshValid=${dshValid}`);
  }
});

test('init → write → lint → list assets round trip against the session working directory', async t => {
  const cwd = makeProject(t, {});
  const { tools } = mount(cwd);
  const init = await call(tools, 'webgal_init', { project_dir: 'demo', title: 'Starlight' });
  assert.equal(path.basename(init.value.project_dir), 'demo');
  assert.match(init.text, /Initialized .*demo\nCreated: .*game\/scene\//);
  assert.match(init.text, /Runtime shell: none/);

  const written = await call(tools, 'webgal_write_scene', { project_dir: 'demo', scene_file: 'chapter1/intro.txt', content: 'changeBg:ghost.png;\nchangeScene:nowhere.txt;\n' });
  assert.equal(written.value.created, true);
  assert.deepEqual(written.value.lint.diagnostics.map(d => [d.line, d.code]), [[0, 'ORPHAN_SCENE'], [1, 'ASSET_NOT_FOUND'], [2, 'SCENE_NOT_FOUND']]);
  assert.match(written.text, /^Created game\/scene\/chapter1\/intro\.txt\n[\s\S]*ASSET_NOT_FOUND/);

  const lint = await call(tools, 'webgal_lint_scene', { project_dir: 'demo', scene_file: 'chapter1/intro.txt' });
  assert.deepEqual(lint.value.files, ['chapter1/intro.txt']);
  assert.equal(lint.value.errors, 2);
  assert.equal(lint.value.warnings, 1);
  const all = await call(tools, 'webgal_lint_scene', { project_dir: 'demo' });
  assert.deepEqual(all.value.files, ['chapter1/intro.txt', 'start.txt']);
  assert.deepEqual([all.value.errors, all.value.warnings], [2, 1]);
  assert.match(all.text, /chapter1\/intro\.txt:0 warning ORPHAN_SCENE/);

  const assets = await call(tools, 'webgal_list_assets', { project_dir: 'demo' });
  assert.deepEqual(assets.value.assets.map(a => `${a.dir}/${a.path}`), ['scene/chapter1/intro.txt', 'scene/start.txt']);
  assert.match(assets.text, /scene\/ \(2\)\n  chapter1\/intro\.txt\n  start\.txt/);
});

test('list_assets attaches assets_meta.json entries and renders them briefly', async t => {
  const cwd = makeProject(t, { ...VALID_PROJECT, 'assets_meta.json': JSON.stringify({ 'bgm/summer.mp3': { description: 'Calm theme' } }) });
  const { tools } = mount(cwd);
  const assets = await call(tools, 'webgal_list_assets', { project_dir: '.' });
  assert.deepEqual(assets.value.assets.find(a => a.path === 'summer.mp3').meta, { description: 'Calm theme' });
  assert.match(assets.text, /summer\.mp3 — \{"description":"Calm theme"\}/);
});

test('preview start/status/stop drives a reachable local server per project', async t => {
  const cwd = makeProject(t, VALID_PROJECT);
  const { tools, preview } = mount(cwd);
  t.after(preview.stopAll);
  assert.match((await call(tools, 'webgal_preview', { project_dir: '.', action: 'status' })).text, /not running/);
  const started = await call(tools, 'webgal_preview', { project_dir: '.', action: 'start', port: 0 });
  assert.equal(started.value.running, true);
  assert.equal((await fetch(`${started.value.url}game/scene/start.txt`)).status, 200);
  const again = await call(tools, 'webgal_preview', { project_dir: './', action: 'start' });
  assert.equal(again.value.url, started.value.url);
  assert.match((await call(tools, 'webgal_preview', { project_dir: '.', action: 'status' })).text, /Preview running at http:\/\/127\.0\.0\.1:\d+\//);
  assert.deepEqual(await call(tools, 'webgal_preview', { project_dir: '.', action: 'stop' }), { value: { running: false }, text: 'Preview is not running.' });
  await assert.rejects(fetch(started.value.url));
});

test('invalid arguments fail as ToolArgsError before the body runs', async t => {
  const { tools } = mount(makeProject(t, {}));
  for (const [name, args] of [['webgal_init', {}], ['webgal_preview', { project_dir: '.', action: 'explode' }], ['webgal_preview', { project_dir: '.', action: 'start', port: 1.5 }]]) {
    await assert.rejects(call(tools, name, args), error => error.name === 'ToolArgsError' && /invalid arguments/.test(error.message));
  }
});

test('a missing project is a plain error with the path in the message', async t => {
  const { tools } = mount(makeProject(t, {}));
  await assert.rejects(call(tools, 'webgal_lint_scene', { project_dir: 'nope' }), /Not a WebGAL project/);
});

test('runtime install → preview serves the engine merged with the project; list reports versions', async t => {
  // 用最简 zip 格式构造一个运行时包（与 runtime.test.js 的 buildZip 相同，这里内联避免测试文件互相 import）
  const { deflateRawSync } = await import('node:zlib');
  const buildZip = (files) => {
    const locals = []; const centrals = []; let offset = 0;
    const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const crc32 = (buf) => { let crc = -1; for (const b of buf) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8); return (crc ^ -1) >>> 0; };
    for (const [name, content] of Object.entries(files)) {
      const nameBuf = Buffer.from(name); const raw = Buffer.from(content); const data = deflateRawSync(raw); const crc = crc32(raw);
      const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
      locals.push(local, nameBuf, data);
      const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
      centrals.push(central, nameBuf); offset += 30 + nameBuf.length + data.length;
    }
    const centralBuf = Buffer.concat(centrals); const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10); eocd.writeUInt32LE(centralBuf.length, 12); eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralBuf, eocd]);
  };
  const cwd = makeProject(t, {});
  const { tools, preview, runtimeDir } = mount(cwd);
  writeFileSync(path.join(cwd, 'WebGAL-4.6.7-web.zip'), buildZip({ 'index.html': '<h1>WebGAL 4.6.7</h1>', 'main.js': 'engine' }));

  try {
    assert.match((await call(tools, 'webgal_runtime_install', { action: 'list' })).text, /\(none\)/);
    const installed = await call(tools, 'webgal_runtime_install', { action: 'install', zip_path: 'WebGAL-4.6.7-web.zip' });
    assert.equal(installed.value.version, '4.6.7');
    assert.equal(installed.value.files, 2);
    assert.match(installed.text, /^Installed WebGAL 4\.6\.7 \(2 files\)/);
    assert.deepEqual((await call(tools, 'webgal_runtime_install', { action: 'list' })).value.installed, ['4.6.7']);
    await assert.rejects(call(tools, 'webgal_runtime_install', { action: 'install' }), /requires zip_path/);

    await call(tools, 'webgal_init', { project_dir: 'demo' });
    const started = await call(tools, 'webgal_preview', { project_dir: 'demo', action: 'start', port: 0 });
    assert.equal(started.value.runtime, '4.6.7');
    assert.match(started.text, /WebGAL 4\.6\.7/);
    assert.equal(await (await fetch(started.value.url)).text(), '<h1>WebGAL 4.6.7</h1>', 'engine index.html served');
    assert.equal((await fetch(`${started.value.url}game/scene/start.txt`)).status, 200, 'project game served');
    assert.ok(existsSync(path.join(runtimeDir, '4.6.7', 'index.html')));
    assert.equal(existsSync(path.join(cwd, 'demo', 'index.html')), false, 'runtime is not copied into the project');
  } finally {
    // 先关服务器再让 makeProject 的 after 钩子删目录，否则 Windows 下 rmSync 会遇到未释放的句柄；
    // 给 close 一拍让 keep-alive 连接与 upgrade 过的 socket 真正断开
    await preview.stopAll();
    await new Promise((done) => setTimeout(done, 50));
  }
});

test('story outline: read is empty, write merges, read renders it back', async t => {
  const { tools } = mount(makeProject(t, {}));
  const empty = await call(tools, 'webgal_story', { project_dir: '.', action: 'read' });
  assert.equal(empty.value.exists, false);
  assert.match(empty.text, /does not exist yet/);

  const written = await call(tools, 'webgal_story', {
    project_dir: '.', action: 'write',
    patch: { title: 'Starlight', characters: [{ id: 'hero', name: 'Hachiman' }], chapters: [{ id: 'ch1', scene: 'chapter1.txt', branches: [{ label: 'Stay', to: 'ch2' }] }, { id: 'ch2' }] },
  });
  assert.equal(written.value.exists, true);
  assert.match(written.text, /# Starlight\n\nCharacters:\n- hero \(Hachiman\)\n\nChapters:\n- ch1 \[chapter1\.txt\]\n  branches: Stay→ch2\n- ch2/);

  const merged = await call(tools, 'webgal_story', { project_dir: '.', action: 'write', patch: { premise: 'A café after sunset.' } });
  assert.equal(merged.value.story.title, 'Starlight', 'merge keeps other fields');
  assert.equal(merged.value.story.premise, 'A café after sunset.');

  await assert.rejects(call(tools, 'webgal_story', { project_dir: '.', action: 'write', patch: { chapters: [{ id: 'x', branches: [{ to: 'ghost' }] }] } }), /branches\[0\]\.to must reference/);
});

test('asset: lint reports ASSET_NOT_FOUND with a webgal_asset hint, generating clears it', async t => {
  const { tools } = mount(makeProject(t, {}));
  await call(tools, 'webgal_init', { project_dir: '.' });
  const written = await call(tools, 'webgal_write_scene', { project_dir: '.', scene_file: 'start.txt', content: 'changeBg:cafe_dusk.png -next;\nbgm:theme.wav;\nWebGAL:Hi;\n' });
  const notFound = written.value.lint.diagnostics.filter(d => d.code === 'ASSET_NOT_FOUND');
  assert.equal(notFound.length, 2);
  assert.match(notFound[0].message, /Generate it with webgal_asset \(kind "background"\)/);
  assert.match(notFound[1].message, /Generate it with webgal_asset \(kind "bgm"\)/);

  const bg = await call(tools, 'webgal_asset', { project_dir: '.', kind: 'background', name: 'cafe_dusk', description: 'The café interior, evening light' });
  assert.equal(bg.value.path, 'background/cafe_dusk.png');
  assert.equal(bg.value.provider, 'placeholder');
  assert.equal(bg.value.meta.mood, 'indoor');
  assert.match(bg.text, /^Created game\/background\/cafe_dusk\.png via placeholder — The café interior, evening light\nReference it as: background\/cafe_dusk\.png/);
  assert.deepEqual(bg.value.providers, [{ id: 'placeholder', kinds: ['background', 'figure', 'bgm', 'vocal'] }]);

  const fig = await call(tools, 'webgal_asset', { project_dir: '.', kind: 'figure', name: 'hero', description: 'Protagonist', color: '#993366' });
  assert.equal(fig.value.meta.color, '#993366');
  const again = await call(tools, 'webgal_asset', { project_dir: '.', kind: 'figure', name: 'hero' });
  assert.equal(again.value.created, false);
  assert.match(again.text, /^Already exists/);

  await call(tools, 'webgal_asset', { project_dir: '.', kind: 'bgm', name: 'theme' });
  const lint = await call(tools, 'webgal_lint_scene', { project_dir: '.' });
  assert.deepEqual(lint.value.diagnostics.filter(d => d.code === 'ASSET_NOT_FOUND'), []);

  const listed = await call(tools, 'webgal_list_assets', { project_dir: '.' });
  assert.deepEqual(listed.value.assets.find(a => a.path === 'cafe_dusk.png').meta, { description: 'The café interior, evening light', source: 'placeholder', mood: 'indoor', palette: ['#5a4634', '#2e2318'] });
  assert.match(listed.text, /cafe_dusk\.png — \{"description":"The café interior, evening light","source":"placeholder","mood":"indoor"/);
});
