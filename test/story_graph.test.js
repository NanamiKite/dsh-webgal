import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { parseScene } from '../src/parser.js';
import { GAP_X, NODE_H, NODE_W, ROUTE_COLORS, TRUNK_COLOR, buildStoryGraph, edgePath, labelPoint, traceLine } from '../src/story_graph.js';

/** 把脚本文本解析成带 scene 字段的语句（与 lintScene 的输出同形）。 */
const statementsOf = (scenes) => Object.entries(scenes).flatMap(([scene, text]) => parseScene(text).map((s) => ({ ...s, scene })));
const build = (scenes, story = null) => buildStoryGraph(statementsOf(scenes), Object.keys(scenes), story);
const byId = (g) => Object.fromEntries(g.nodes.map((n) => [n.id, n]));
const laneBetween = (g, from, to) => g.lanes.find((l) => l.from === from && l.to === to);

/** 相邻层之间的交叉数：两条边在上层的顺序与在下层的顺序相反。 */
function crossings(g) {
  const pos = new Map(g.nodes.map((n) => [n.id, [n.layer, n.column]]));
  let count = 0;
  const adjacent = g.lanes.filter((l) => pos.get(l.to)[0] - pos.get(l.from)[0] === 1);
  for (const a of adjacent) for (const b of adjacent) {
    if (a === b || pos.get(a.from)[0] !== pos.get(b.from)[0]) continue;
    if (pos.get(a.from)[1] < pos.get(b.from)[1] && pos.get(a.to)[1] > pos.get(b.to)[1]) count += 1;
  }
  return count;
}

test('a normal branch tree merges story branches and script jumps, layers left-to-right from the entry, and marks endings', () => {
  const scenes = {
    'start.txt': 'changeScene:chapter1.txt;',
    'chapter1.txt': 'choose:去天台:chapter2_soyo.txt|留在教室:chapter2_anon.txt;',
    'chapter2_soyo.txt': 'changeScene:ending.txt;',
    'chapter2_anon.txt': 'changeScene:ending.txt;',
    'ending.txt': 'WebGAL:完;',
  };
  const story = { chapters: [{ id: 'rooftop', title: '放学后的天台', scene: 'chapter1.txt', branches: [{ label: '跟素世走', to: 'soyo' }, { label: '跟爱音走', to: 'anon' }] }, { id: 'soyo', title: '她记得', scene: 'chapter2_soyo.txt' }, { id: 'anon', title: '想说话', scene: 'chapter2_anon.txt' }] };
  const g = build(scenes, story);
  const node = (id) => byId(g)[id];
  assert.equal(g.start, 'start.txt');
  assert.equal(node('chapter1.txt').title, '放学后的天台', 'chapter titles come from the outline');
  assert.equal(node('start.txt').title, 'start', 'scenes without a chapter fall back to the file stem (the panel then shows the file name on one line)');
  assert.deepEqual([node('start.txt').isStart, node('ending.txt').isEnding, node('start.txt').isEnding], [true, true, false], 'entry + zero-out-degree reachable ending');
  assert.ok(g.nodes.every((n) => !n.isOrphan), 'everything is reachable');
  // 角色：入口 / 分支（出度 ≥ 2）/ 终幕 / 普通；直接上下游
  assert.deepEqual(g.nodes.map((n) => [n.file, n.role]), [['chapter1.txt', 'branch'], ['chapter2_anon.txt', 'normal'], ['chapter2_soyo.txt', 'normal'], ['ending.txt', 'ending'], ['start.txt', 'start']]);
  assert.deepEqual([node('chapter1.txt').parents, node('chapter1.txt').children], [['start.txt'], ['chapter2_anon.txt', 'chapter2_soyo.txt']]);
  assert.deepEqual(node('ending.txt').parents, ['chapter2_anon.txt', 'chapter2_soyo.txt']);
  // 边：剧本的 changeScene / choose + 大纲分支（去重：同一 from→to→label 只留一条；choose 的非 .txt 目标是 label 跳转，不算场景边）
  const scriptEdges = g.edges.filter((e) => e.source === 'script').map((e) => [e.from, e.to, e.label]).sort();
  assert.deepEqual(scriptEdges, [
    ['chapter1.txt', 'chapter2_anon.txt', '留在教室'], ['chapter1.txt', 'chapter2_soyo.txt', '去天台'],
    ['chapter2_anon.txt', 'ending.txt', '→'], ['chapter2_soyo.txt', 'ending.txt', '→'], ['start.txt', 'chapter1.txt', '→'],
  ].sort());
  const storyEdges = g.edges.filter((e) => e.source === 'story').map((e) => [e.from, e.to, e.label]).sort();
  assert.deepEqual(storyEdges, [['chapter1.txt', 'chapter2_anon.txt', '跟爱音走'], ['chapter1.txt', 'chapter2_soyo.txt', '跟素世走']].sort(), 'outline branches carry their option copy as labels');
  assert.ok(g.edges.every((e) => !e.broken));
  // 同一对 from→to 的大纲分支与剧本 choose 共用一条 lane：一条连线，首个文案做胶囊
  assert.equal(g.lanes.length, 5, '4 script lanes + the story branches merged into the same lanes');
  const toSoyo = laneBetween(g, 'chapter1.txt', 'chapter2_soyo.txt');
  assert.deepEqual(toSoyo.labels, ['跟素世走', '去天台'], 'both labels survive for the tooltip; the first one becomes the capsule');
  assert.ok(g.edges.filter((e) => e.from === 'chapter1.txt' && e.to === 'chapter2_soyo.txt').every((e) => e.lane === g.lanes.indexOf(toSoyo)), 'parallel edges point at the same lane');
  // 分层（左 → 右）：start 第 0 列；chapter1 第 1 列；两个 chapter2 第 2 列并排；ending 第 3 列。每列垂直居中
  assert.deepEqual(g.layers, [['start.txt'], ['chapter1.txt'], ['chapter2_anon.txt', 'chapter2_soyo.txt'], ['ending.txt']]);
  assert.deepEqual([node('chapter2_anon.txt').layer, node('chapter2_anon.txt').column], [2, 0]);
  assert.deepEqual([node('chapter2_soyo.txt').layer, node('chapter2_soyo.txt').column], [2, 1]);
  const x = (level) => node('start.txt').x + level * (NODE_W + GAP_X);
  assert.deepEqual(g.nodes.map((n) => n.x), [x(1), x(2), x(2), x(3), x(0)], 'X follows the layer: nodeWidth + gapX per step');
  const column = (level) => g.layers[level].map((id) => node(id).y);
  assert.deepEqual([column(0), column(1), column(3)], [[column(2)[0] + (NODE_H + g.gapY) / 2], [column(0)[0]], [column(0)[0]]], 'single-node columns are centred against the two-track column');
  assert.ok(node('chapter2_soyo.txt').y === column(2)[0] + NODE_H + g.gapY, 'tracks stack with gapY');
  assert.ok(g.width === 4 * NODE_W + 3 * GAP_X + 2 * g.pad && g.height === column(2)[1] + NODE_H + g.pad, 'the canvas spans the grid plus PAD on every side');
});

test('route colours: branches hand out palette slots in order, exclusive chains inherit them, merges fall back to the trunk', () => {
  const scenes = {
    'start.txt': 'changeScene:hub.txt;',
    'hub.txt': 'choose:左:s1.txt|右:s2.txt|直通:end.txt;',
    's1.txt': 'changeScene:s1b.txt;',
    's1b.txt': 'changeScene:end.txt;',
    's2.txt': 'changeScene:s2b.txt;',
    's2b.txt': 'changeScene:end.txt;',
    'end.txt': 'WebGAL:完;',
  };
  const g = build(scenes);
  const colour = (id) => byId(g)[id].color;
  assert.equal(colour('start.txt'), TRUNK_COLOR, 'the entry is trunk');
  assert.equal(colour('hub.txt'), TRUNK_COLOR, 'a branch node on the common path is trunk');
  assert.deepEqual([colour('s1.txt'), colour('s2.txt'), colour('end.txt')], [ROUTE_COLORS[0], ROUTE_COLORS[1], TRUNK_COLOR], 'the three out-links take palette slots in order; the merge is trunk');
  assert.deepEqual([colour('s1b.txt'), colour('s2b.txt')], [ROUTE_COLORS[0], ROUTE_COLORS[1]], 'an in-degree-1 downstream node inherits its lane colour');
  const laneColour = (from, to) => laneBetween(g, from, to).color;
  assert.equal(laneColour('start.txt', 'hub.txt'), TRUNK_COLOR);
  assert.deepEqual([laneColour('hub.txt', 's1.txt'), laneColour('s1.txt', 's1b.txt'), laneColour('s1b.txt', 'end.txt')], [ROUTE_COLORS[0], ROUTE_COLORS[0], ROUTE_COLORS[0]], 'a lane keeps its colour all the way into the merge');
  assert.deepEqual([laneColour('hub.txt', 's2.txt'), laneColour('s2b.txt', 'end.txt')], [ROUTE_COLORS[1], ROUTE_COLORS[1]]);
  assert.equal(laneColour('hub.txt', 'end.txt'), ROUTE_COLORS[2], 'a direct branch into the merge still gets its own slot');
  assert.equal(g.nodes.find((n) => n.id === 'hub.txt').isBranch, true, 'three distinct targets make the hub a branch node');
  // 重启回路：end → start 不会把入口染成路线色，回边也是主干色
  const loop = build({ ...scenes, 'end.txt': 'changeScene:start.txt;' });
  assert.equal(byId(loop)['start.txt'].color, TRUNK_COLOR, 'a restart loop never re-colours the entry');
  assert.equal(laneBetween(loop, 'end.txt', 'start.txt').color, TRUNK_COLOR);
});

test('barycenter sweeps remove the crossing that alphabetical order would introduce', () => {
  // a1 → b2、a2 → b1：按文件名排会交叉，重心排序后 b2 排到 b1 前面
  const g = build({ 'start.txt': 'choose:一:a1.txt|二:a2.txt;', 'a1.txt': 'changeScene:b2.txt;', 'a2.txt': 'changeScene:b1.txt;', 'b1.txt': 'WebGAL:一;', 'b2.txt': 'WebGAL:二;' });
  assert.deepEqual(g.layers, [['start.txt'], ['a1.txt', 'a2.txt'], ['b2.txt', 'b1.txt']], 'tracks are reordered by the average position of their neighbours');
  assert.equal(crossings(g), 0, 'no crossing between the a and b columns');
  assert.deepEqual(byId(g)['b1.txt'].parents, ['a2.txt'], 'and the edges themselves are untouched');
});

test('long edges detour through a free corridor and back edges loop under the graph, never across a card', () => {
  // start → ending 跨三层，中间列的卡片挡在目标高度上 → 走廊从上方绕过
  const scenes = { 'start.txt': 'choose:直达:ending.txt|绕路:a.txt;', 'a.txt': 'changeScene:b.txt;', 'b.txt': 'changeScene:ending.txt;', 'ending.txt': 'WebGAL:完;' };
  const g = build(scenes);
  const node = byId(g);
  const long = laneBetween(g, 'start.txt', 'ending.txt');
  assert.equal(long.kind, 'route');
  assert.equal(long.points.length, 4);
  assert.deepEqual([long.points[0], long.points[3]], [{ x: node['start.txt'].x + NODE_W, y: node['start.txt'].y + NODE_H / 2 }, { x: node['ending.txt'].x, y: node['ending.txt'].y + NODE_H / 2 }], 'leaves the source at the right edge, enters the target at the left edge');
  assert.equal(long.points[1].y, long.points[2].y, 'the middle segment is horizontal');
  assert.ok(long.points[1].y < Math.min(node['a.txt'].y, node['b.txt'].y), 'and runs above the cards of both intermediate columns');
  assert.deepEqual([long.points[1].x, long.points[2].x], [node['a.txt'].x - GAP_X / 2, node['ending.txt'].x - GAP_X / 2], 'vertical transitions happen in the column gaps');
  assert.equal(laneBetween(g, 'start.txt', 'a.txt').kind, 'curve', 'adjacent layers are plain bezier curves');
  assert.equal(laneBetween(g, 'a.txt', 'b.txt').kind, 'curve');
  assert.equal(long.points[1].y, g.pad + 10, 'the corridor sits right above the padding so its label capsule still fits');
  assert.equal(g.height, node['ending.txt'].y + NODE_H + g.pad, 'the canvas grew upward to hold the corridor; the bottom is still the cards');
  assert.ok(g.nodes.every((n) => n.y > g.pad + 10), 'every card was pushed down below the corridor');
  // 回边：b → start（跨列往回）从 b 右侧的列间空隙绕到图下方，再从 start 左侧的空隙回来
  const back = build({ 'start.txt': 'changeScene:a.txt;', 'a.txt': 'changeScene:b.txt;', 'b.txt': 'changeScene:start.txt;' });
  const loop = laneBetween(back, 'b.txt', 'start.txt');
  assert.equal(loop.kind, 'loop');
  assert.ok(loop.points[1].y >= Math.max(...back.nodes.map((n) => n.y + NODE_H)) + 16, 'the loop runs below every card');
  assert.deepEqual([loop.points[1].x, loop.points[2].x], [byId(back)['b.txt'].x + NODE_W + GAP_X / 2, byId(back)['start.txt'].x - GAP_X / 2], 'down the gap right of b, back up the gap left of start');
  assert.ok(loop.points[1].x > byId(back)['b.txt'].x + NODE_W && loop.points[2].x < byId(back)['start.txt'].x, 'both vertical runs are outside every column');
  // 同层边：断链不参与分层，一个孤立场景指向幽灵节点时两者都挤在最后一列 → 也走 loop
  const same = build({ 'start.txt': 'WebGAL:嗨;', 'island.txt': 'changeScene:nowhere.txt;' });
  assert.equal(byId(same)['island.txt'].layer, byId(same)['nowhere.txt'].layer, 'both parked on the orphan column');
  assert.equal(laneBetween(same, 'island.txt', 'nowhere.txt').kind, 'loop');
  assert.equal(laneBetween(same, 'island.txt', 'nowhere.txt').broken, true);
  // 边标签：choose 文案进胶囊，changeScene 的 → 不进
  assert.deepEqual(long.labels, ['直达']);
  assert.deepEqual(laneBetween(g, 'a.txt', 'b.txt').labels, []);
});

test('cycles between scenes never loop the layout; the back edge is kept as an edge but not re-layered', () => {
  const g = build({ 'start.txt': 'changeScene:a.txt;', 'a.txt': 'changeScene:b.txt;', 'b.txt': 'changeScene:a.txt;' });
  assert.deepEqual(g.layers, [['start.txt'], ['a.txt'], ['b.txt']], 'longest path on the acyclic remainder: a one layer after start, b one after a');
  assert.ok(g.edges.some((e) => e.from === 'b.txt' && e.to === 'a.txt'), 'the back edge still exists for drawing');
  assert.equal(laneBetween(g, 'b.txt', 'a.txt').kind, 'loop');
  assert.ok(g.nodes.every((n) => !n.isEnding), 'a pure cycle has no ending');
  assert.ok(g.nodes.every((n) => !n.isOrphan));
  // 互相继承的环上节点都落回主干色，不死循环
  assert.ok(g.nodes.every((n) => n.color === TRUNK_COLOR));
});

test('orphan scenes and broken targets are flagged; a missing start.txt falls back to the first chapter without inbound edges', () => {
  // `留:home` 是本文件内的 label 跳转，不是场景边；`走:nowhere.txt` 指向不存在的场景 → 断链
  const scenes = { 'chapter1.txt': 'choose:走:nowhere.txt|留:home;\nlabel:home;', 'chapter2.txt': 'WebGAL:完;', 'island.txt': 'WebGAL:没人来;' };
  const story = { chapters: [{ id: 'a', title: 'A', scene: 'chapter1.txt' }] };
  const g = build(scenes, story);
  const node = (id) => byId(g)[id];
  assert.equal(g.start, 'chapter1.txt', 'no start.txt → the first chapter with zero inbound edges is the entry');
  assert.equal(node('chapter1.txt').isStart, true);
  assert.equal(node('chapter1.txt').role, 'start', 'role precedence: the entry wins even though its only out-edge is broken');
  assert.equal(node('island.txt').isOrphan, true, 'unreachable scene');
  assert.equal(node('island.txt').role, 'orphan');
  assert.equal(node('island.txt').exists, true, 'but it exists on disk');
  assert.equal(node('chapter2.txt').isOrphan, true, 'nothing jumps to chapter2 any more (the only path was a label jump), so it is an orphan too');
  assert.equal(node('chapter1.txt').isEnding, true, 'its only outgoing edge is broken, so it is a dead-end leaf');
  const broken = g.edges.find((e) => e.to === 'nowhere.txt');
  assert.equal(broken.broken, true, 'a choose target that is not a scene file is a broken edge');
  assert.equal(broken.color, null, 'broken edges carry no route colour (the panel paints them red)');
  assert.equal(g.lanes[broken.lane].broken, true, 'but still get a lane so the dead end is visible');
  assert.equal(node('nowhere.txt').exists, false, 'and still gets a (ghost) node so the dead end is visible');
  assert.equal(node('nowhere.txt').isOrphan, true, 'a broken target is never reachable');
  assert.ok(!g.edges.some((e) => e.to === 'home.txt' || e.to === 'home'), 'a label target is not a scene edge');
  assert.deepEqual(g.layers[g.layers.length - 1].sort(), ['chapter2.txt', 'island.txt', 'nowhere.txt'], 'orphans are parked on the last layer');
});

test('chapter titles match scene / file / id whether or not they carry the .txt suffix', () => {
  const scenes = { 'start.txt': 'changeScene:chapter1.txt;', 'chapter1.txt': 'changeScene:chapter2_soyo.txt;', 'chapter2_soyo.txt': 'changeScene:ending.txt;', 'ending.txt': 'WebGAL:完;' };
  const story = { chapters: [
    { id: 'rooftop', title: '放学后的天台', file: 'chapter1.txt' },
    { id: 'soyo', title: '她记得', scene: 'chapter2_soyo' },
    { id: 'ending.txt', title: '尾声' },
    { id: 'intro', title: '序章', scene: './scene/start.txt' },
  ] };
  const g = build(scenes, story);
  const title = (id) => byId(g)[id].title;
  assert.deepEqual([title('chapter1.txt'), title('chapter2_soyo.txt'), title('ending.txt'), title('start.txt')], ['放学后的天台', '她记得', '尾声', '序章']);
  assert.ok(g.nodes.every((n) => n.exists), 'every chapter resolved to a scene on disk');
  assert.equal(g.start, 'start.txt');
  // 用 file / id 声明、磁盘上却没有的场景算「声明过」（不标断链），但 exists 仍为 false
  const declared = build({ 'start.txt': 'changeScene:next.txt;' }, { chapters: [{ id: 'intro', title: '序章', scene: 'start.txt' }, { id: 'next', title: '下一章', file: 'next.txt' }] });
  assert.equal(byId(declared)['next.txt'].exists, false);
  assert.equal(declared.edges[0].broken, false, 'a declared-but-unwritten target is not a broken edge');
});

test('a chapter without a scene file gets a placeholder node and its branches resolve through other chapters', () => {
  const g = buildStoryGraph([], [], { chapters: [{ id: 'intro', title: '序章', branches: [{ label: '开始', to: 'one' }] }, { id: 'one', title: '第一章', scene: 'one.txt' }] });
  const node = (id) => g.nodes.find((n) => n.id === id);
  assert.equal(node('intro.txt').exists, false, 'placeholder <id>.txt, not on disk');
  assert.equal(g.start, 'intro.txt', 'first chapter with no inbound edges');
  assert.equal(node('intro.txt').title, '序章');
  const edge = g.edges.find((e) => e.source === 'story');
  assert.deepEqual([edge.from, edge.to, edge.label, edge.broken], ['intro.txt', 'one.txt', '开始', false]);
  assert.deepEqual(g.lanes[edge.lane].labels, ['开始'], 'an outline branch label becomes the capsule text');
});

test('an empty project yields an empty graph without throwing', () => {
  const g = buildStoryGraph([], [], null);
  assert.deepEqual(g.nodes, []);
  assert.deepEqual(g.edges, []);
  assert.deepEqual(g.lanes, []);
  assert.equal(g.start, null);
  assert.deepEqual(g.layers, []);
  assert.equal(g.width, 32);
});

test('a 24-scene branching script with a cycle lays out deterministically, quickly and without a lane through a card', () => {
  const id = (i) => `n${String(i).padStart(2, '0')}.txt`;
  const scenes = { 'start.txt': `changeScene:${id(1)};` };
  // 菱形链：奇数节点分两路（i+1、i+2），偶数节点汇合后跳到 i+3；n23 跳回 n05 成环；再加一个没人来的 lost.txt
  for (let i = 1; i <= 23; i += 1) {
    if (i === 23) scenes[id(i)] = `changeScene:${id(5)};`;
    else if (i % 2 === 1) scenes[id(i)] = `choose:左:${id(i + 1)}|右:${id(i + 2)};`;
    else if (i < 22) scenes[id(i)] = `changeScene:${id(i + 3)};`;
    else scenes[id(i)] = 'WebGAL:完;';
  }
  scenes['lost.txt'] = 'WebGAL:没人来;';
  const started = performance.now();
  const g = build(scenes);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 200, `layout of ${g.nodes.length} nodes took ${elapsed.toFixed(1)}ms`);
  assert.equal(g.nodes.length, 25, 'start + 23 + the orphan: nothing else, so no ghost scene was invented');
  const node = byId(g);
  assert.ok(g.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y) && n.x >= g.pad && n.y >= g.pad && n.x + NODE_W <= g.width && n.y + NODE_H <= g.height), 'every card sits inside the canvas');
  assert.ok(g.lanes.every((l) => l.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))), 'every lane point is finite');
  for (const lane of g.lanes) {
    if (lane.kind === 'loop') continue;
    assert.ok(node[lane.to].layer > node[lane.from].layer, `${lane.from} → ${lane.to} points forward`);
    if (lane.kind === 'route') {
      const { y } = lane.points[1];
      for (let level = node[lane.from].layer + 1; level < node[lane.to].layer; level += 1) {
        for (const id of g.layers[level]) assert.ok(!(y > node[id].y - 6 && y < node[id].y + NODE_H + 6), `the corridor of ${lane.from} → ${lane.to} clears ${id}`);
      }
    }
  }
  assert.equal(node['n23.txt'].role, 'normal');
  assert.ok(g.lanes.some((l) => l.from === 'n23.txt' && l.to === 'n05.txt' && l.kind === 'loop'), 'the long jump back to n05 is drawn as a loop under the graph');
  assert.equal(node['lost.txt'].role, 'orphan');
  assert.deepEqual(g.layers[g.layers.length - 1], ['lost.txt'], 'orphans get their own last column');
  assert.ok(g.layers.length > 8, `the mesh spreads over ${g.layers.length} layers`);
  assert.ok(g.nodes.every((n) => n.color === TRUNK_COLOR || ROUTE_COLORS.includes(n.color)), 'every node carries a palette colour or the trunk colour');
  // traceLine：n05 的整条线 = 入口链 + 它分出的全部后代（n23 跳回 n05，所以沿环也能追溯到 n23）；自身与孤立节点不在线上
  const line = traceLine(g, 'n05.txt');
  for (const id of ['start.txt', 'n01.txt', 'n02.txt', 'n03.txt', 'n23.txt']) assert.ok(line.ancestors.includes(id), `${id} is an ancestor of n05`);
  assert.ok(!line.ancestors.includes('n05.txt') && !line.ancestors.includes('lost.txt'));
  assert.ok(line.descendants.includes('n23.txt') && !line.descendants.includes('lost.txt'), 'descendants run to every terminal, orphans excluded');
  assert.deepEqual(traceLine(g, 'lost.txt'), { ancestors: [], descendants: [] });
  assert.deepEqual(traceLine(g, 'nope.txt'), { ancestors: [], descendants: [] }, 'an unknown id traces nothing');
});

test('edges record the physical line of their choose: / changeScene: statement; lanes expose scene + sourceLine for the panel', () => {
  const scenes = { 'start.txt': '; 开场\nchangeScene:chapter1.txt;', 'chapter1.txt': 'WebGAL:你好;\nchoose:去天台:chapter2_soyo.txt|留在教室:chapter2_anon.txt;\nlabel:x;', 'chapter2_soyo.txt': 'changeScene:ending.txt;', 'chapter2_anon.txt': 'WebGAL:完;', 'ending.txt': 'WebGAL:完;' };
  const story = { chapters: [{ id: 'rooftop', title: '放学后的天台', scene: 'chapter1.txt', branches: [{ label: '跟素世走', to: 'soyo' }] }, { id: 'soyo', title: '她记得', scene: 'chapter2_soyo.txt' }] };
  const g = build(scenes, story);
  const edge = (from, to, source) => g.edges.find((e) => e.from === from && e.to === to && e.source === source);
  assert.equal(edge('start.txt', 'chapter1.txt', 'script').line, 2, 'the changeScene sits on physical line 2 (after the comment)');
  assert.equal(edge('chapter1.txt', 'chapter2_soyo.txt', 'script').line, 2, 'the choose sits on line 2');
  assert.equal(edge('chapter1.txt', 'chapter2_soyo.txt', 'story').line, null, 'outline branches carry no line');
  const lane = laneBetween(g, 'chapter1.txt', 'chapter2_soyo.txt');
  assert.deepEqual([lane.scene, lane.sourceLine], ['chapter1.txt', 2], 'the lane names the source scene and takes the line from its script edge, not the outline edge');
  assert.equal(laneBetween(g, 'chapter2_soyo.txt', 'ending.txt').sourceLine, 1, 'a changeScene on the first line');
  // 只有大纲分支、剧本里没有对应跳转的 lane：sourceLine 为 null，面板只打开源场景不跳行
  const outlineOnly = build({ 'start.txt': 'WebGAL:嗨;' }, { chapters: [{ id: 'a', title: 'A', scene: 'start.txt', branches: [{ label: 'x', to: 'b' }] }, { id: 'b', title: 'B', scene: 'b.txt' }] });
  assert.equal(laneBetween(outlineOnly, 'start.txt', 'b.txt').sourceLine, null);
});

test('edgePath and labelPoint describe the two lane shapes', () => {
  const curve = [{ x: 10, y: 20 }, { x: 106, y: 40 }];
  assert.equal(edgePath(curve), 'M10,20 C58,20 58,40 106,40', 'two points: a horizontal bezier with the control points at the midpoint');
  const route = [{ x: 10, y: 20 }, { x: 58, y: -8 }, { x: 220, y: -8 }, { x: 268, y: 50 }];
  assert.equal(edgePath(route), 'M10,20 C50,20 18,-8 58,-8 L220,-8 C260,-8 228,50 268,50', 'four points: two vertical S-curves in the gaps joined by a horizontal run');
  assert.deepEqual(labelPoint(curve), { x: 58, y: 30 }, 'curve labels sit at the bezier midpoint');
  assert.deepEqual(labelPoint(route), { x: 139, y: -8 }, 'route labels sit on the horizontal run');
});
