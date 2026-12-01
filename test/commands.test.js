// /webgal 命令的 handler 直接调用：ctx 用假 workingDirectory + 假 attachments（readFileStream 分块产出）。
// 验证面板通道与工具共用同一批函数：同样的校验、同样的状态文件刷新、同样的错误文本。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCommands, sentenceIdAtLine } from '../commands.js';
import { createAssetService } from '../src/asset-provider.js';
import { hashText } from '../src/hash.js';
import { createPreviewManager } from '../src/preview-server.js';
import { refreshStatus, readStatus } from '../src/status.js';
import { readStory } from '../src/story.js';
import { makeProject, VALID_PROJECT } from './helpers.js';
import { connectSync } from './ws-client.js';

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
  assert.match(wrongType.text, /"\.ogg" is not a background format WebGAL can load/, 'extensions are reported lowercased');

  // 删除（面板卡片上的垃圾桶）：不需要附件；文件与 assets_meta.json 条目一起消失；路径越界或不存在都拒绝
  const deleted = await run({ a: 'asset', dir: 'game-project', kind: 'bgm', delete: 'bgm/evening_breeze.ogg' });
  assert.deepEqual(deleted, { kind: 'success', text: 'Deleted game/bgm/evening_breeze.ogg.' });
  assert.equal(existsSync(path.join(root, 'game/bgm/evening_breeze.ogg')), false);
  assert.equal(JSON.parse(readFileSync(path.join(root, 'assets_meta.json'), 'utf8'))['bgm/evening_breeze.ogg'], undefined);
  assert.equal(readStatus(root).assets.bgm.includes('evening_breeze.ogg'), false, 'snapshot refreshed');
  for (const [kind, target] of [['bgm', 'bgm/missing.ogg'], ['bgm', 'background/room.jpg'], ['bgm', '../package.json']]) {
    const refused = await run({ a: 'asset', dir: 'game-project', kind, delete: target });
    assert.equal(refused.kind, 'error', target);
  }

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

test('preview with a scene pins the entry scene for the panel\'s "play from here" without editing start.txt', async t => {
  const { root, run } = setup(t);
  materialize(root, VALID_PROJECT);
  const startFile = path.join(root, 'game/scene/start.txt');
  const real = readFileSync(startFile, 'utf8');
  const started = await run({ a: 'preview', dir: 'game-project', port: 0, scene: 'chapter2.txt' });
  assert.match(started.text, /\(WebGAL [^)]*\), starting from chapter2\.txt\./);
  const url = started.text.match(/running at (\S+)/)[1];
  assert.equal(await (await fetch(`${url}game/scene/start.txt`)).text(), 'changeScene:chapter2.txt;');
  assert.equal(readStatus(root).previewScene, 'chapter2.txt', 'snapshot carries the pinned scene');
  assert.equal(readFileSync(startFile, 'utf8'), real, 'disk untouched');
  const plain = await run({ a: 'preview', dir: 'game-project', port: 0 });
  assert.doesNotMatch(plain.text, /starting from/);
  assert.equal(readStatus(root).previewScene, null, 'a plain start unpins');
});

test('preview jump switches an open preview page over the editor-sync socket without pinning or reloading', async t => {
  const { root, run, preview } = setup(t);
  materialize(root, VALID_PROJECT);
  const started = await run({ a: 'preview', dir: 'game-project', port: 0 });
  const url = started.text.match(/running at (\S+)/)[1];
  const before = readStatus(root).preview;
  assert.equal(readStatus(root).previewSync, false, 'no page connected yet');
  const queued = await run({ a: 'preview', dir: 'game-project', action: 'jump', scene: 'chapter2.txt' });
  assert.match(queued.text, /^Jumped to chapter2\.txt \(will apply once the preview page connects\)\./, 'queued, not pinned');
  assert.equal(preview.status(root).startScene, null, 'jump never pins start.txt');
  assert.equal(readStatus(root).preview, before, 'same server, no restart');

  // 一个“页面”连上来：收到注册应答，然后立刻收到排队的那次跳幕；看完就关，免得 stopAll 等 keep-alive 连接
  const ws = await connectSync(url);
  ws.send({ kind: 'request', type: 'session.register-preview', requestId: 'r-1', payload: {} });
  const reply = await ws.next();
  assert.deepEqual([reply.kind, reply.type, reply.requestId], ['response', 'session.register-preview', 'r-1']);
  const jump = await ws.next();
  assert.deepEqual([jump.kind, jump.type, jump.payload], ['request', 'preview.command.sync-scene', { sceneName: 'chapter2.txt', sentenceId: 0 }]);
  // 快照是 jump 那一刻写的（当时页面还没连上），页面连上后下一次命令会把它刷成 true
  assert.equal(preview.status(root).syncConnected, 1, 'manager sees the registered page');
  // 已连接时再跳：立刻推，且快照记下已连接
  const again = ws.next();
  await run({ a: 'preview', dir: 'game-project', action: 'jump', scene: 'start.txt' });
  assert.deepEqual((await again).payload, { sceneName: 'start.txt', sentenceId: 0 });
  assert.equal(readStatus(root).previewSync, true, 'snapshot reports the page as connected');
  // 行级跳幕：line 是脚本行号（1-based），Host 用 parseScene 换成语句下标透传给 sentenceId。
  // parseScene 把注释行也算作语句（kind=comment），所以下标与行号一一对应：VALID_PROJECT 的 start.txt L5 = 语句 4
  const withLine = ws.next();
  const jumped = await run({ a: 'preview', dir: 'game-project', action: 'jump', scene: 'start.txt', line: 5 });
  assert.match(jumped.text, /^Jumped to start\.txt line 5\./);
  assert.deepEqual((await withLine).payload, { sceneName: 'start.txt', sentenceId: 4 }, 'line 5 maps to statement index 4');
  // 不存在的行号 / 文件 / 不带 line：回 0
  assert.equal(sentenceIdAtLine(root, 'start.txt', 999), 0, 'beyond the end → 0');
  assert.equal(sentenceIdAtLine(root, 'nowhere.txt', 3), 0, 'missing file → 0');
  assert.equal(sentenceIdAtLine(root, 'start.txt', 0), 0, 'no line → 0');
  await ws.close();
});

test('write refuses to clobber a scene the agent changed after the panel opened it, unless forced', async t => {
  const { root, run } = setup(t);
  materialize(root, VALID_PROJECT);
  const original = readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8');
  const opened = hashText(original);
  // Agent 在面板打开之后改了文件
  writeFileSync(path.join(root, 'game/scene/start.txt'), 'WebGAL:agent edit;\n');
  const refused = await run({ a: 'write', dir: 'game-project', scene: 'start.txt', content: 'WebGAL:panel edit;\n', expectedHash: opened });
  assert.equal(refused.kind, 'error');
  assert.match(refused.text, /^CONFLICT: game\/scene\/start\.txt changed on disk since it was opened \([0-9a-f.]+ now, [0-9a-f.]+ when opened\)/);
  assert.equal(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'), 'WebGAL:agent edit;\n', 'nothing was written');

  // 重新打开后的指纹匹配 → 正常保存，草稿带错也照常落盘
  const fresh = hashText('WebGAL:agent edit;\n');
  const saved = await run({ a: 'write', dir: 'game-project', scene: 'start.txt', content: '# markdown residue\nWebGAL:panel edit;\n', expectedHash: fresh });
  assert.equal(saved.kind, 'success');
  assert.match(saved.text, /^Wrote game\/scene\/start\.txt: 1 errors, 0 warnings\.$/, 'start.txt is the root scene, so only the markdown residue counts');
  assert.equal(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'), '# markdown residue\nWebGAL:panel edit;\n');

  // 不带指纹 = 明知改了也要覆盖；新建文件时指纹无所谓
  const forced = await run({ a: 'write', dir: 'game-project', scene: 'start.txt', content: 'WebGAL:forced;\n', expectedHash: 'deadbeef.0' });
  assert.equal(forced.kind, 'error', 'a stale hash is still refused');
  const noHash = await run({ a: 'write', dir: 'game-project', scene: 'start.txt', content: 'WebGAL:forced;\n' });
  assert.equal(noHash.kind, 'success');
  const created = await run({ a: 'write', dir: 'game-project', scene: 'new.txt', content: 'WebGAL:new;\n', expectedHash: 'whatever.1' });
  assert.equal(created.kind, 'success', 'no file to compare against');
});

test('story refuses a stale outline hash and accepts a fresh one', async t => {
  const { root, run } = setup(t);
  materialize(root, { ...VALID_PROJECT, 'game/story.json': JSON.stringify({ title: 'A', chapters: [{ id: 'ch1' }] }) });
  const stale = await run({ a: 'story', dir: 'game-project', patch: { title: 'B' }, expectedHash: '00000000.1' });
  assert.equal(stale.kind, 'error');
  assert.match(stale.text, /^CONFLICT: game\/story\.json changed on disk/);
  // 面板从快照里拿到的是补齐了空字段的大纲对象，Host 也按同一形态算指纹
  const fresh = hashText(JSON.stringify(readStory(root).story));
  const ok = await run({ a: 'story', dir: 'game-project', patch: { title: 'B' }, expectedHash: fresh });
  assert.equal(ok.text, 'Story updated: 1 chapters, 0 characters.');
  assert.equal(readStatus(root).storyHash, hashText(JSON.stringify(readStory(root).story)), 'snapshot hash is what the panel will send next time');
});

test('replace swaps an existing asset in place, keeps its path, and flips the meta source to upload', async t => {
  const bytes = Buffer.from('real-png-bytes');
  const { root, run } = setup(t, { png: bytes });
  materialize(root, { ...VALID_PROJECT, 'assets_meta.json': JSON.stringify({ 'background/bg/room.jpg': { description: 'room', source: 'placeholder' } }) });
  refreshStatus(root);
  assert.equal(readStatus(root).assetSources['background/bg/room.jpg'], 'placeholder');
  const file = { type: 'file', attachment: { attachmentId: 'png', name: 'Room Final.JPG', bytes: bytes.length } };

  const replaced = await run({ a: 'asset', dir: 'game-project', kind: 'background', replace: 'background/bg/room.jpg' }, [file]);
  assert.equal(replaced.kind, 'success');
  assert.match(replaced.text, /^Replaced game\/background\/bg\/room\.jpg\. Reference it as: background\/bg\/room\.jpg$/);
  assert.equal(readFileSync(path.join(root, 'game/background/bg/room.jpg'), 'utf8'), 'real-png-bytes', 'same path, so start.txt still resolves');
  const meta = JSON.parse(readFileSync(path.join(root, 'assets_meta.json'), 'utf8'));
  assert.equal(meta['background/bg/room.jpg'].source, 'upload');
  assert.equal(readStatus(root).assetSources['background/bg/room.jpg'], 'upload');

  // 后缀不同（占位 .jpg → 用户上传 .png）：保持主文件名、换后缀落盘、删旧文件、改写 start.txt 的引用与 assets_meta
  const swapped = await run({ a: 'asset', dir: 'game-project', kind: 'background', replace: 'background/bg/room.jpg' }, [{ type: 'file', attachment: { attachmentId: 'png', name: 'x.png', bytes: bytes.length } }]);
  assert.equal(swapped.kind, 'success');
  assert.equal(swapped.text, 'Replaced game/background/bg/room.jpg with game/background/bg/room.png (placeholder cleared). References updated in: game/scene/start.txt.');
  assert.equal(existsSync(path.join(root, 'game/background/bg/room.jpg')), false, 'old file removed');
  assert.equal(readFileSync(path.join(root, 'game/background/bg/room.png'), 'utf8'), 'real-png-bytes');
  assert.match(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'), /changeBg:bg\/room\.png -next;/, 'script reference follows the new extension');
  // VALID_PROJECT 的 start.txt 里 changeFigure 写的是 hero/smile.png（figure），不受 background 改名影响
  assert.match(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'), /changeFigure:hero\/smile\.png -left -id=hero;/, 'other references untouched');
  const meta2 = JSON.parse(readFileSync(path.join(root, 'assets_meta.json'), 'utf8'));
  assert.equal(meta2['background/bg/room.jpg'], undefined, 'old meta key dropped');
  assert.equal(meta2['background/bg/room.png'].source, 'upload', 'new key is a plain upload, no longer a placeholder');
  assert.equal(readStatus(root).summary.errors, 0, 'no ASSET_NOT_FOUND after the swap');
  const again = await run({ a: 'asset', dir: 'game-project', kind: 'background', replace: 'background/bg/room.png' }, [{ type: 'file', attachment: { attachmentId: 'png', name: 'x.png', bytes: bytes.length } }]);
  assert.match(again.text, /^Replaced game\/background\/bg\/room\.png\./, 'same extension again: plain in-place overwrite');
  const wrongKind = await run({ a: 'asset', dir: 'game-project', kind: 'bgm', replace: 'background/bg/room.png' }, [file]);
  assert.match(wrongKind.text, /"\.jpg" is not a bgm format WebGAL can load/, 'a background file is not a bgm asset');
  const escaped = await run({ a: 'asset', dir: 'game-project', kind: 'bgm', replace: 'bgm/../../escape.mp3' }, [{ type: 'file', attachment: { attachmentId: 'png', name: 'x.mp3', bytes: bytes.length } }]);
  assert.match(escaped.text, /Cannot replace game\/bgm\/\.\.\/\.\.\/escape\.mp3: it does not exist/, 'only existing assets can be replaced');
  const missing = await run({ a: 'asset', dir: 'game-project', kind: 'background', replace: 'background/nowhere.png' }, [file]);
  assert.match(missing.text, /Cannot replace game\/background\/nowhere\.png: it does not exist/);
});

test('replacing a placeholder bgm .mp3 with an .ogg rewrites every scene reference and keeps the outline figure untouched', async t => {
  const ogg = Buffer.from('OggS real audio');
  const { root, run } = setup(t, { ogg });
  materialize(root, {
    ...VALID_PROJECT,
    'game/scene/chapter2.txt': 'bgm:summer.mp3 -volume=30;\nchangeBg:summer.mp3;\n',
    'game/story.json': JSON.stringify({ title: 'A', characters: [{ id: 'h', figure: 'summer.mp3' }], chapters: [{ id: 'ch1' }] }),
    'assets_meta.json': JSON.stringify({ 'bgm/summer.mp3': { description: 'Calm theme', source: 'placeholder' } }),
  });
  // 人物立绘写的是裸 summer.mp3，按 figure/summer.mp3 比对，与 bgm 的改名无关
  const result = await run({ a: 'asset', dir: 'game-project', kind: 'bgm', replace: 'bgm/summer.mp3' }, [{ type: 'file', attachment: { attachmentId: 'ogg', name: 'Summer Theme.OGG', bytes: ogg.length } }]);
  assert.equal(result.kind, 'success');
  assert.equal(result.text, 'Replaced game/bgm/summer.mp3 with game/bgm/summer.ogg (placeholder cleared). References updated in: game/scene/chapter2.txt, game/scene/start.txt.', 'story.json is untouched: its figure points at figure/summer.mp3, not the bgm');
  assert.equal(existsSync(path.join(root, 'game/bgm/summer.mp3')), false);
  assert.equal(readFileSync(path.join(root, 'game/bgm/summer.ogg'), 'utf8'), 'OggS real audio');
  // 场景：只改以 bgm/summer.mp3 为内容的语句，写法保持原样（裸文件名）；-volume=30 参数和别的资源引用保持原样（changeBg:summer.mp3 是另一个资源的引用，不动）
  assert.equal(readFileSync(path.join(root, 'game/scene/chapter2.txt'), 'utf8'), 'bgm:summer.ogg -volume=30;\nchangeBg:summer.mp3;\n');
  assert.match(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'), /bgm:summer\.ogg;/);
  assert.match(readFileSync(path.join(root, 'game/scene/start.txt'), 'utf8'), /playEffect:rain\.wav -id=rain;/, 'other references untouched');
  // 大纲：人物立绘写的是 figure/summer.mp3，与 bgm 的改名无关，保持原样
  assert.equal(readStory(root).story.characters[0].figure, 'summer.mp3');
  const meta = JSON.parse(readFileSync(path.join(root, 'assets_meta.json'), 'utf8'));
  assert.deepEqual(meta['bgm/summer.ogg'], { description: 'Summer Theme.OGG', source: 'upload' });
  assert.equal(meta['bgm/summer.mp3'], undefined);
});

test('cleanup deletes several unused assets at once, drops their assets_meta entries and refreshes the snapshot', async t => {
  const { root, run } = setup(t);
  materialize(root, {
    ...VALID_PROJECT,
    'game/background/unused.jpg': '',
    'game/figure/leftover.png': '',
    'assets_meta.json': JSON.stringify({ 'bgm/summer.mp3': { source: 'placeholder' }, 'background/unused.jpg': { source: 'placeholder' }, 'figure/leftover.png': { source: 'upload' } }),
  });
  refreshStatus(root);
  assert.equal(readStatus(root).assetRefs['background/unused.jpg'], undefined, 'unused: no reference sites');
  const result = await run({ a: 'asset', dir: 'game-project', cleanup: ['background/unused.jpg', 'figure/leftover.png'] });
  assert.equal(result.kind, 'success');
  assert.match(result.text, /^Deleted 2 unused assets: background\/unused\.jpg, figure\/leftover\.png\.$/);
  assert.equal(existsSync(path.join(root, 'game/background/unused.jpg')), false);
  assert.equal(existsSync(path.join(root, 'game/figure/leftover.png')), false);
  const meta = JSON.parse(readFileSync(path.join(root, 'assets_meta.json'), 'utf8'));
  assert.deepEqual(Object.keys(meta), ['bgm/summer.mp3'], 'meta entries removed, referenced asset untouched');
  assert.equal(readStatus(root).assets.background.includes('unused.jpg'), false, 'snapshot refreshed');
  // 路径越界或不存在：逐个报失败，其余照删；不需要附件
  const mixed = await run({ a: 'asset', dir: 'game-project', cleanup: ['background/bg/room.jpg', 'bgm/nowhere.mp3', '../escape.txt'] });
  assert.match(mixed.text, /^Deleted 1 unused asset: background\/bg\/room\.jpg\. Failed: bgm\/nowhere\.mp3: Cannot delete game\/bgm\/nowhere\.mp3: it does not exist\.; \.\.\/escape\.txt: Unsupported asset kind/);
});

test('a long multi-line script with special characters round-trips through the JSON rawInput', async t => {
  const { root, run } = setup(t);
  materialize(root, VALID_PROJECT);
  const content = Array.from({ length: 6000 }, (_, i) => `祥子:第 ${i} 行 "引号" ; \\反斜杠\\ :冒号 -横杠 |竖线\tTab 絵文字🎨;\n`).join('');
  assert.ok(content.length > 200_000, 'payload is large');
  const result = await run({ a: 'write', dir: 'game-project', scene: 'big.txt', content });
  assert.equal(result.kind, 'success');
  assert.equal(readFileSync(path.join(root, 'game/scene/big.txt'), 'utf8'), content, 'byte-exact');
});
