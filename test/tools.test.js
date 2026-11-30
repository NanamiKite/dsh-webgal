// 需要 DSH 运行时：powershell -NoProfile -ExecutionPolicy Bypass -File test/dsh-tests.ps1
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { assertSupportedJsonSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { createTools } from '../tools.js';
import { createPreviewManager } from '../src/preview-server.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

const TOOLS = ['webgal_init', 'webgal_list_assets', 'webgal_lint_scene', 'webgal_write_scene', 'webgal_preview'];

function mount(cwd, config = { runtimeTemplate: '' }) {
  const registered = new Map();
  const ctx = { workingDirectory: { ensure: async () => cwd } };
  const preview = createPreviewManager();
  for (const definition of createTools({ ctx, config, preview })) registered.set(definition.name, definition);
  return { tools: registered, preview };
}

// 假 agent 让工具走 ctx.workingDirectory.ensure(exec.agent) 解析相对路径；没有 agent 时才回退到 process.cwd()。
async function call(tools, name, args) {
  const tool = tools.get(name);
  const value = await tool.execute(args, { agent: {}, signal: new AbortController().signal });
  assert.deepEqual(validateJsonSchemaValue(tool.output.schema, value, ''), [], `${name} output matches its declared schema`);
  return { value, text: tool.output.render(args, value).map(block => block.text).join('\n') };
}

test('registers exactly the five WebGAL tools with schemas the registry accepts', t => {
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
