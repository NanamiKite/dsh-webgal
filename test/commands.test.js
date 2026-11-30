// /webgal 命令的 handler 直接调用：ctx 用假 workingDirectory + 假 attachments（readFileStream 分块产出）。
// 验证面板通道与工具共用同一批函数：同样的校验、同样的状态文件刷新、同样的错误文本。
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCommands } from '../commands.js';
import { createAssetService } from '../src/asset-provider.js';
import { createPreviewManager } from '../src/preview-server.js';
import { readStatus } from '../src/status.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

/** 把文件表写到 root 下（makeProject 建的是临时目录本身，这里需要一个子目录当工程）。 */
function materialize(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
}

/** 假 ctx：工作区就是 ws；附件库里按 attachmentId 存字节，readFileStream 分两块吐出。 */
function fakeCtx(ws, stored = {}) {
  return {
    workingDirectory: { ensure: async () => ws },
    get: name => (name === 'attachments' ? { readFileStream: async function* (ref) {
      const bytes = stored[ref.attachmentId];
      const half = Math.ceil(bytes.length / 2);
      yield bytes.subarray(0, half);
      yield bytes.subarray(half);
    } } : undefined),
  };
}

const signal = () => new AbortController().signal;

function build(ctx, t) {
  const preview = createPreviewManager();
  t.after(() => preview.stopAll());
  // 不存在的 runtimeDir：resolveRuntimeDir 返回 null，预览退化为只托管工程文件
  const [definition] = createCommands({ ctx, config: { runtimeTemplate: '', runtimeDir: path.join(tmpdir(), 'webgal-no-runtimes') }, preview, assets: createAssetService() });
  return { definition, preview };
}

function setup(t, stored = {}) {
  const ws = makeProject(t, {});
  const ctx = fakeCtx(ws, stored);
  const { definition, preview } = build(ctx, t);
  const run = (req, attachments = []) => definition.handler({ agent: {}, rawInput: JSON.stringify(req), attachments, signal: signal() });
  return { ws, root: path.join(ws, 'game-project'), run, preview, definition };
}

test('the definition is one attachment-accepting command whose input is not recorded', t => {
  const { definition } = setup(t);
  assert.equal(definition.name, 'webgal');
  assert.deepEqual(definition.input, { hint: '<json>', attachments: true });
  assert.equal(definition.recordInput, false);
  assert.match(definition.description, /WebGAL panel actions/);
});

test('bad payloads settle as error results instead of throwing', async t => {
  const { definition, run } = setup(t);
  const raw = rawInput => definition.handler({ agent: {}, rawInput, attachments: [], signal: signal() });
  assert.equal((await raw('{ nope')).kind, 'error');
  assert.match((await raw('{}')).text, /Unknown webgal action "undefined"/);
  assert.match((await run({ a: 'write', scene: 'x.txt', content: '' })).text, /needs "dir"/);
  assert.match((await run({ a: 'write', dir: '.', scene: 'x.txt', content: '' }, [{ type: 'image', attachment: {} }])).text, /webgal write does not use attachments/);
  assert.match((await run({ a: 'asset', dir: '.', kind: 'bgm', name: 'x' })).text, /needs one uploaded file attachment/);
});

test('init creates the layout and the status snapshot', async t => {
  const { root, run } = setup(t, {});
  const result = await run({ a: 'init', dir: 'game-project', title: 'Panel Game' });
  assert.equal(result.kind, 'success');
  assert.match(result.text, /Initialized .*game-project/);
  assert.ok(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'));
  assert.equal(readStatus(root).title, 'Panel Game');
});

test('story and write go through the same validators as the tools and refresh the snapshot', async t => {
  const { root, run } = setup(t);
  materialize(root, VALID_PROJECT);
  const story = await run({ a: 'story', dir: 'game-project', patch: { title: 'From Panel', chapters: [{ id: 'ch1', title: 'One', scene: 'start.txt', branches: [{ label: 'go', to: 'missing' }] }] } });
  assert.equal(story.kind, 'error');
  assert.match(story.text, /branches\[0\]\.to must reference an existing chapter id/);
  const ok = await run({ a: 'story', dir: 'game-project', patch: { title: 'From Panel', chapters: [{ id: 'ch1', title: 'One', scene: 'start.txt' }] } });
  assert.equal(ok.text, 'Story updated: 1 chapters, 0 characters.');
  assert.equal(readStatus(root).story.chapters[0].title, 'One');

  const written = await run({ a: 'write', dir: 'game-project', scene: 'chapter3.txt', content: '# not a command\nWebGAL:Hi;\n' });
  assert.equal(written.kind, 'success');
  assert.match(written.text, /^Wrote game\/scene\/chapter3\.txt: 1 errors, 1 warnings\.$/, 'markdown residue is an error, the orphan scene a warning');
  assert.ok(readStatus(root).scenes.includes('chapter3.txt'), 'snapshot refreshed');
  assert.equal(readFileSync(path.join(root, 'game/scene/chapter3.txt'), 'utf8'), '# not a command\nWebGAL:Hi;\n', 'content written verbatim');

  const rejected = await run({ a: 'write', dir: 'game-project', scene: '../escape.txt', content: 'x' });
  assert.equal(rejected.kind, 'error');
  assert.match(rejected.text, /Invalid scene file/);
});

test('asset imports the uploaded FileBlock verbatim and reports unsupported formats', async t => {
  const bytes = Buffer.from('OggS-audio-bytes');
  const { root, run } = setup(t, { sha: bytes });
  materialize(root, VALID_PROJECT);
  const file = { type: 'file', attachment: { attachmentId: 'sha', name: 'Evening Breeze.OGG', bytes: bytes.length } };

  const imported = await run({ a: 'asset', dir: 'game-project', kind: 'bgm' }, [file]);
  assert.equal(imported.kind, 'success');
  assert.equal(imported.text, 'Imported game/bgm/evening_breeze.ogg. Reference it as: bgm/evening_breeze.ogg');
  assert.equal(readFileSync(path.join(root, 'game/bgm/evening_breeze.ogg'), 'utf8'), 'OggS-audio-bytes');
  assert.equal(JSON.parse(readFileSync(path.join(root, 'assets_meta.json'), 'utf8'))['bgm/evening_breeze.ogg'].source, 'upload');
  assert.ok(readStatus(root).assets.bgm.includes('evening_breeze.ogg'));

  const kept = await run({ a: 'asset', dir: 'game-project', kind: 'bgm' }, [file]);
  assert.match(kept.text, /^Kept existing game\/bgm\/evening_breeze\.ogg \(set overwrite to replace it\)/);
  const forced = await run({ a: 'asset', dir: 'game-project', kind: 'bgm', overwrite: true }, [file]);
  assert.match(forced.text, /^Imported game\/bgm\/evening_breeze\.ogg/);

  const wrongType = await run({ a: 'asset', dir: 'game-project', kind: 'background' }, [file]);
  assert.equal(wrongType.kind, 'error');
  assert.match(wrongType.text, /"\.OGG" is not a background format WebGAL can load/);

  const noStore = { ...fakeCtx('.'), get: () => undefined };
  const { definition } = build(noStore, t);
  const missing = await definition.handler({ agent: {}, rawInput: JSON.stringify({ a: 'asset', dir: '.', kind: 'bgm' }), attachments: [file], signal: signal() });
  assert.match(missing.text, /No attachment store is composed/);
});

test('preview start, restart and stop drive the same manager as the tool', async t => {
  const { root, run, preview } = setup(t);
  materialize(root, VALID_PROJECT);
  const started = await run({ a: 'preview', dir: 'game-project', port: 0 });
  assert.equal(started.kind, 'success');
  const url = started.text.match(/running at (\S+)/)[1];
  assert.equal(preview.status(root).url, url);
  assert.equal(readStatus(root).preview, url, 'snapshot carries the live preview url');
  const restarted = await run({ a: 'preview', dir: 'game-project', action: 'restart', port: 0 });
  assert.notEqual(restarted.text.match(/running at (\S+)/)[1], url, 'restart binds a fresh port');
  assert.deepEqual(await run({ a: 'preview', dir: 'game-project', action: 'stop' }), { kind: 'success', text: 'Preview stopped.' });
  assert.equal(preview.status(root).running, false);
  assert.equal(readStatus(root).preview, null);
});
