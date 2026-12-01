import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { hashText } from '../src/hash.js';
import { refreshStatus } from '../src/status.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

const fakePreview = (state) => ({ status: () => state });

test('refreshStatus writes a snapshot with story, scenes, assets, diagnostics and the live preview url', t => {
  const dir = makeProject(t, {
    ...VALID_PROJECT,
    'game/story.json': JSON.stringify({ title: 'Starlight', chapters: [{ id: 'ch1', scene: 'start.txt' }] }),
    'game/scene/orphan.txt': 'WebGAL:lost;\n',
    'assets_meta.json': JSON.stringify({ 'bgm/summer.mp3': { description: 'Calm theme' } }),
  });
  const status = refreshStatus(dir, { preview: fakePreview({ running: true, url: 'http://127.0.0.1:1234/', runtime: '4.6.7', startScene: 'chapter2.txt' }) });
  assert.equal(status.title, 'Starlight');
  assert.equal(status.hasStory, true);
  assert.equal(status.story.chapters[0].id, 'ch1');
  assert.deepEqual(status.scenes, ['chapter2.txt', 'orphan.txt', 'start.txt']);
  assert.deepEqual(status.assets, {
    background: ['bg/room.jpg'], figure: ['hero/figure.json', 'hero/smile.png'], bgm: ['summer.mp3'],
    scene: ['chapter2.txt', 'orphan.txt', 'start.txt'], vocal: ['V3.ogg', 'rain.wav'],
  });
  // 面板冲突防护用的指纹：每个脚本一份，大纲一份；资源来源来自 assets_meta.json
  assert.deepEqual(Object.keys(status.sceneHashes).sort(), ['chapter2.txt', 'orphan.txt', 'start.txt']);
  assert.equal(status.sceneHashes['start.txt'], hashText(readFileSync(path.join(dir, 'game/scene/start.txt'), 'utf8')));
  assert.equal(status.storyHash, hashText(JSON.stringify(status.story)));
  assert.deepEqual(status.assetSources, {});
  // 资源描述与引用位置：描述来自 assets_meta.json；引用按 linter 的规则列出语句位置（VALID_PROJECT 的 start.txt 引 bg/room.jpg、hero/smile.png、summer.mp3、V3.ogg、rain.wav 各一次）
  assert.deepEqual(status.assetDescriptions, { 'bgm/summer.mp3': 'Calm theme' });
  assert.deepEqual(status.assetRefs, {
    'background/bg/room.jpg': [{ scene: 'start.txt', line: 2 }], 'figure/hero/smile.png': [{ scene: 'start.txt', line: 3 }], 'bgm/summer.mp3': [{ scene: 'start.txt', line: 4 }],
    'vocal/V3.ogg': [{ scene: 'start.txt', line: 5 }], 'vocal/rain.wav': [{ scene: 'start.txt', line: 6 }],
  });
  // 分支图随快照下发：start.txt 是入口，chapter2.txt 跳回 start.txt（成环，所以不是终幕），orphan.txt 不可达；
  // choose 的 `Stay home:home` 是 label 跳转，不是场景边
  const graph = status.storyGraph;
  assert.equal(graph.start, 'start.txt');
  assert.deepEqual(graph.nodes.map((n) => [n.id, n.isStart, n.isEnding, n.isOrphan]), [['chapter2.txt', false, false, false], ['orphan.txt', false, false, true], ['start.txt', true, false, false]]);
  assert.deepEqual(graph.edges.map((e) => [e.from, e.to, e.source, e.broken]), [['chapter2.txt', 'start.txt', 'script', false], ['start.txt', 'chapter2.txt', 'script', false], ['start.txt', 'chapter2.txt', 'script', false]], 'script edges only (choose + changeScene from start, changeScene back from chapter2); the fixture outline declares no branches');
  // 环不会让分层死循环：start 在第 0 列，chapter2 在第 1 列；孤立节点在最后一列
  assert.deepEqual(graph.layers, [['start.txt'], ['chapter2.txt'], ['orphan.txt']]);
  // 快照里的图必须带上 story.json：章节标题（这里是 id 兜底）、大纲分支与路线色都来自它，lintScene 自己拿不到大纲
  assert.equal(graph.nodes.find((n) => n.id === 'start.txt').title, 'ch1', 'the outline chapter title reaches the snapshot graph');
  assert.deepEqual(graph.lanes.map((l) => [l.kind, l.from, l.to, l.broken]), [['loop', 'chapter2.txt', 'start.txt', false], ['curve', 'start.txt', 'chapter2.txt', false]], 'lanes follow statement order (scene files sorted); the back edge is routed as a loop under the graph');
  // 每个素材的 mtime（ISO），面板附在缩略图 / 音频 URL 后当版本号（scene/ 也算资源目录，一并记录）
  assert.deepEqual(Object.keys(status.assetMtimes).sort(), ['background/bg/room.jpg', 'bgm/summer.mp3', 'figure/hero/figure.json', 'figure/hero/smile.png', 'scene/chapter2.txt', 'scene/orphan.txt', 'scene/start.txt', 'vocal/V3.ogg', 'vocal/rain.wav']);
  assert.match(status.assetMtimes['bgm/summer.mp3'], /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(status.summary, { files: 3, errors: 0, warnings: 1 });
  assert.equal(status.diagnostics[0].code, 'ORPHAN_SCENE');
  assert.equal(status.diagnosticsTruncated, 0);
  assert.equal(status.preview, 'http://127.0.0.1:1234/');
  assert.equal(status.previewRuntime, '4.6.7', 'the panel shows the served runtime version in the preview tooltip');
  assert.equal(status.previewScene, 'chapter2.txt', 'and the pinned start scene, if any');
  // 行数：空文件为 0，末尾换行不多算一行
  assert.equal(status.sceneLines['start.txt'], 11);
  assert.equal(status.sceneLines['chapter2.txt'], 2);
  assert.equal(status.sceneLines['orphan.txt'], 1);
  assert.match(status.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
  const onDisk = JSON.parse(readFileSync(path.join(dir, '.webgal-status.json'), 'utf8'));
  assert.deepEqual(onDisk, status);
});

test('without story.json the title falls back to Game_name from config.txt', t => {
  const dir = makeProject(t, VALID_PROJECT);
  assert.equal(refreshStatus(dir).title, 'Test');
});

test('preview is taken from the manager, so a later tool call does not erase a running preview', t => {
  const dir = makeProject(t, VALID_PROJECT);
  refreshStatus(dir, { preview: fakePreview({ running: true, url: 'http://x/' }) });
  // 下一次工具调用（例如 webgal_asset）也传 preview manager：状态保持
  assert.equal(refreshStatus(dir, { preview: fakePreview({ running: true, url: 'http://x/' }) }).preview, 'http://x/');
  // 预览停了：快照如实反映
  assert.equal(refreshStatus(dir, { preview: fakePreview({ running: false }) }).preview, null);
  assert.equal(refreshStatus(dir, { preview: fakePreview({ running: false, runtime: '4.6.7' }) }).previewRuntime, null, 'no runtime shown while stopped');
  // 不传 preview manager（例如测试或其他调用方）：preview 为 null，不会误报
  assert.equal(refreshStatus(dir).preview, null);
});

test('diagnostics are capped while summary keeps full counts', t => {
  const dir = makeProject(t, VALID_PROJECT);
  const lines = Array.from({ length: 300 }, (_, i) => `WebGAL:line ${i};\njumpLabel:nowhere${i};\n`).join('');
  writeFileSync(path.join(dir, 'game/scene/big.txt'), lines);
  const status = refreshStatus(dir);
  assert.equal(status.diagnostics.length, 200);
  assert.equal(status.summary.errors, 300, 'one LABEL_NOT_FOUND per jumpLabel');
  assert.equal(status.summary.warnings, 1, 'big.txt is an orphan scene');
  assert.equal(status.diagnosticsTruncated, 300 + 1 - 200);
});

test('refreshStatus returns null without writing for a non-project directory', t => {
  const dir = makeProject(t, { 'readme.md': 'x' });
  assert.equal(refreshStatus(dir), null);
  assert.equal(existsSync(path.join(dir, '.webgal-status.json')), false);
});

test('refreshStatus on a fresh project reports an empty story and a clean lint', t => {
  const dir = makeProject(t, {});
  mkdirSync(path.join(dir, 'game/scene'), { recursive: true });
  writeFileSync(path.join(dir, 'game/scene/start.txt'), 'WebGAL:Hi;\n');
  const status = refreshStatus(dir);
  assert.equal(status.hasStory, false);
  assert.equal(status.storyHash, null, 'no story.json → nothing to compare against');
  assert.deepEqual(status.sceneHashes, { 'start.txt': hashText('WebGAL:Hi;\n') });
  assert.equal(status.title, path.basename(dir), 'no story.json and no config.txt: the directory name');
  assert.deepEqual(status.assets, { scene: ['start.txt'] });
  assert.deepEqual(status.summary, { files: 1, errors: 0, warnings: 0 });
});

test('assetSources mirrors the source field of assets_meta.json for every asset that has one', t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'assets_meta.json': JSON.stringify({ 'background/bg/room.jpg': { source: 'placeholder' }, 'bgm/summer.mp3': { source: 'upload', description: 'x' } }) });
  assert.deepEqual(refreshStatus(dir).assetSources, { 'background/bg/room.jpg': 'placeholder', 'bgm/summer.mp3': 'upload' });
});
