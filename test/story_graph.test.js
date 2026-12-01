import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScene } from '../src/parser.js';
import { buildStoryGraph } from '../src/story_graph.js';

/** 把脚本文本解析成带 scene 字段的语句（与 lintScene 的输出同形）。 */
const statementsOf = (scenes) => Object.entries(scenes).flatMap(([scene, text]) => parseScene(text).map((s) => ({ ...s, scene })));

test('a normal branch tree merges story branches and script jumps, layers top-down from the entry, and marks endings', () => {
  const scenes = {
    'start.txt': 'changeScene:chapter1.txt;',
    'chapter1.txt': 'choose:去天台:chapter2_soyo.txt|留在教室:chapter2_anon.txt;',
    'chapter2_soyo.txt': 'changeScene:ending.txt;',
    'chapter2_anon.txt': 'changeScene:ending.txt;',
    'ending.txt': 'WebGAL:完;',
  };
  const story = { chapters: [{ id: 'rooftop', title: '放学后的天台', scene: 'chapter1.txt', branches: [{ label: '跟素世走', to: 'soyo' }, { label: '跟爱音走', to: 'anon' }] }, { id: 'soyo', title: '好记得', scene: 'chapter2_soyo.txt' }, { id: 'anon', title: '想说话', scene: 'chapter2_anon.txt' }] };
  const g = buildStoryGraph(statementsOf(scenes), Object.keys(scenes), story);
  assert.equal(g.start, 'start.txt');
  const node = (id) => g.nodes.find((n) => n.id === id);
  assert.equal(node('chapter1.txt').title, '放学后的天台', 'chapter titles come from the outline');
  assert.equal(node('start.txt').title, 'start', 'scenes without a chapter fall back to the file stem');
  assert.deepEqual([node('start.txt').isStart, node('ending.txt').isEnding, node('start.txt').isEnding], [true, true, false], 'entry + zero-out-degree reachable ending');
  assert.ok(g.nodes.every((n) => !n.isOrphan), 'everything is reachable');
  // 边：剧本的 changeScene / choose + 大纲分支（去重：同一 from→to→label 只留一条；choose 的非 .txt 目标是 label 跳转，不算场景边）
  const scriptEdges = g.edges.filter((e) => e.source === 'script').map((e) => [e.from, e.to, e.label]).sort();
  assert.deepEqual(scriptEdges, [
    ['chapter1.txt', 'chapter2_anon.txt', '留在教室'], ['chapter1.txt', 'chapter2_soyo.txt', '去天台'],
    ['chapter2_anon.txt', 'ending.txt', '→'], ['chapter2_soyo.txt', 'ending.txt', '→'], ['start.txt', 'chapter1.txt', '→'],
  ].sort());
  const storyEdges = g.edges.filter((e) => e.source === 'story').map((e) => [e.from, e.to, e.label]).sort();
  assert.deepEqual(storyEdges, [['chapter1.txt', 'chapter2_anon.txt', '跟爱音走'], ['chapter1.txt', 'chapter2_soyo.txt', '跟素世走']].sort(), 'outline branches carry their option copy as labels');
  assert.ok(g.edges.every((e) => !e.broken));
  // 分层：start 第 0 层；chapter1 第 1 层；两个 chapter2 第 2 层并排；ending 第 3 层
  assert.deepEqual(g.layers, [['start.txt'], ['chapter1.txt'], ['chapter2_anon.txt', 'chapter2_soyo.txt'], ['ending.txt']]);
  assert.deepEqual([node('chapter2_anon.txt').layer, node('chapter2_anon.txt').column], [2, 0]);
  assert.deepEqual([node('chapter2_soyo.txt').layer, node('chapter2_soyo.txt').column], [2, 1]);
  assert.ok(g.width > g.nodeWidth && g.height > g.nodeHeight, 'SVG size spans the grid');
});

test('cycles between scenes never loop the layout; the back edge is kept as an edge but not re-layered', () => {
  const scenes = { 'start.txt': 'changeScene:a.txt;', 'a.txt': 'changeScene:b.txt;', 'b.txt': 'changeScene:a.txt;' };
  const g = buildStoryGraph(statementsOf(scenes), Object.keys(scenes));
  assert.deepEqual(g.layers, [['start.txt'], ['a.txt'], ['b.txt']], 'BFS keeps the first (shallowest) layer for every node');
  assert.ok(g.edges.some((e) => e.from === 'b.txt' && e.to === 'a.txt'), 'the back edge still exists for drawing');
  assert.ok(g.nodes.every((n) => !n.isEnding), 'a pure cycle has no ending');
  assert.ok(g.nodes.every((n) => !n.isOrphan));
});

test('orphan scenes and broken targets are flagged; a missing start.txt falls back to the first chapter without inbound edges', () => {
  // `留:home` 是本文件内的 label 跳转，不是场景边；`走:nowhere.txt` 指向不存在的场景 → 断链
  const scenes = { 'chapter1.txt': 'choose:走:nowhere.txt|留:home;\nlabel:home;', 'chapter2.txt': 'WebGAL:完;', 'island.txt': 'WebGAL:没人来;' };
  const story = { chapters: [{ id: 'a', title: 'A', scene: 'chapter1.txt' }] };
  const g = buildStoryGraph(statementsOf(scenes), Object.keys(scenes), story);
  const node = (id) => g.nodes.find((n) => n.id === id);
  assert.equal(g.start, 'chapter1.txt', 'no start.txt → the first chapter with zero inbound edges is the entry');
  assert.equal(node('chapter1.txt').isStart, true);
  assert.equal(node('island.txt').isOrphan, true, 'unreachable scene');
  assert.equal(node('island.txt').exists, true, 'but it exists on disk');
  assert.equal(node('chapter2.txt').isOrphan, true, 'nothing jumps to chapter2 any more (the only path was a label jump), so it is an orphan too');
  assert.equal(node('chapter1.txt').isEnding, true, 'its only outgoing edge is broken, so it is a dead-end leaf');
  const broken = g.edges.find((e) => e.to === 'nowhere.txt');
  assert.equal(broken.broken, true, 'a choose target that is not a scene file is a broken edge');
  assert.equal(node('nowhere.txt').exists, false, 'and still gets a (ghost) node so the dead end is visible');
  assert.equal(node('nowhere.txt').isOrphan, true, 'a broken target is never reachable');
  assert.ok(!g.edges.some((e) => e.to === 'home.txt' || e.to === 'home'), 'a label target is not a scene edge');
  assert.deepEqual(g.layers[g.layers.length - 1].sort(), ['chapter2.txt', 'island.txt', 'nowhere.txt'], 'orphans are parked on the last layer');
});

test('a chapter without a scene file gets a placeholder node and its branches resolve through other chapters', () => {
  const g = buildStoryGraph([], [], { chapters: [{ id: 'intro', title: '序章', branches: [{ label: '开始', to: 'one' }] }, { id: 'one', title: '第一章', scene: 'one.txt' }] });
  const node = (id) => g.nodes.find((n) => n.id === id);
  assert.equal(node('intro.txt').exists, false, 'placeholder <id>.txt, not on disk');
  assert.equal(g.start, 'intro.txt', 'first chapter with no inbound edges');
  const edge = g.edges.find((e) => e.source === 'story');
  assert.deepEqual([edge.from, edge.to, edge.label, edge.broken], ['intro.txt', 'one.txt', '开始', false]);
});

test('an empty project yields an empty graph without throwing', () => {
  const g = buildStoryGraph([], [], null);
  assert.deepEqual(g.nodes, []);
  assert.deepEqual(g.edges, []);
  assert.equal(g.start, null);
  assert.deepEqual(g.layers, []);
});
