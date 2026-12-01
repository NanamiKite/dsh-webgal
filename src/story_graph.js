/**
 * 只读剧情分支图：纯函数，Host 算好随状态快照下发，浏览器半侧只负责画 SVG（零图布局库）。
 *
 * 节点：story.json 章节（scene / file / id 都认，带不带 .txt 都行；没写场景的章节用 <id>.txt 占位）+ 磁盘上的场景文件 +
 * 边两端出现的场景，去重后每个场景文件一个节点。主标题优先章节的中文标题，没有就退回文件名（面板单行显示）。
 * 边：大纲声明的分支（章节 → 章节，按各自场景解析）+ 剧本里实际的 choose: / changeScene: 跳转（choose 保留选项文案作边标签，
 * changeScene 标签为 "→"；choose 目标没有 .txt 后缀是本文件内的 label 跳转，不算场景边）。目标不是现有场景文件的边标 broken。
 * 剧本边带 line（语句的物理行号）；同一对 from→to 的多条边共用一条 lane：一种路线色、一条连线、首个有文案的标签做胶囊，
 * lane.scene / lane.sourceLine 指向源文件与跳转所在行，面板点连线就跳到那一行。
 * 状态：role = start / branch（出度 ≥ 2）/ ending（入口可达且出度 0）/ orphan（入口不可达）/ normal；parents / children 是直接上下游。
 * 路线分色：入口、主干、汇合节点（入度 ≠ 1）用板岩蓝；分支节点的各条出边依次取 6 色板，并沿「入度 1 的独占下游」继承传播。
 * 布局（左 → 右）：去掉 DFS 回边后按最长路径分层（X 轴 = 剧情推进），层内 2 轮重心排序减少交叉（Y 轴 = 并行轨道），每列垂直居中，
 * 孤立节点排在主干之后。连线：相邻层是水平三次贝塞尔；跨 ≥ 2 层的边经中间列的空隙或外侧绕行；回边 / 同层边从列间空隙绕到图下方
 * 再回来——四点连线的两个控制段都在列间空隙里，横段只走空隙，永不穿过卡片。所有坐标都是最终 SVG 坐标（四周留 PAD）。
 *
 * @param statements lintScene 的全工程语句（每条带 scene 字段）
 * @param sceneFiles game/scene 下的 .txt 文件名列表
 * @param story story.json（可选；没有大纲时只有场景文件与剧本跳转）
 */
export const ROUTE_COLORS = ['#2563EB', '#0D9488', '#E11D48', '#D97706', '#7C3AED', '#0284C7'];
export const TRUNK_COLOR = '#475569';
export const NODE_W = 172;
export const NODE_H = 52;
export const GAP_X = 96;
export const GAP_Y = 20;
export const PAD = 16;
const LANE_MARGIN = 6;
const LOOP_GAP = 18;
const LOOP_STEP = 10;
const BEND = 40;
const round = (v) => Math.round(v * 10) / 10;

export function buildStoryGraph(statements, sceneFiles, story = null) {
  const chapters = Array.isArray(story?.chapters) ? story.chapters : [];
  const sceneOf = (ch) => normalize(ch.scene || ch.file || ch.id);
  // 「存在」= 磁盘上有，或大纲章节用 scene / file 声明了它（只靠 id 占位的章节不算存在，否则分支永远不会标断链）
  const existing = new Set([...sceneFiles, ...chapters.filter((ch) => ch.scene || ch.file).map(sceneOf)]);
  const titleOf = new Map();
  for (const ch of chapters) {
    const key = sceneOf(ch);
    // 同一场景被多个章节引用时保留第一个标题
    if (!titleOf.has(key)) titleOf.set(key, ch.title || ch.id);
  }
  const edges = [];
  const seen = new Set();
  /** line：剧本跳转所在语句的物理行号（1-based），大纲分支没有行（null）；面板点连线时据此跳到 choose: / changeScene: 那一行 */
  const push = (from, to, label, source, hasText, line = null) => {
    const key = `${from}\u0000${to}\u0000${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, label, source, hasText, line, broken: !existing.has(to) });
  };
  for (const ch of chapters) {
    for (const b of ch.branches ?? []) {
      const target = chapters.find((c) => c.id === b.to);
      if (!target) { push(sceneOf(ch), normalize(b.to), b.label || b.to, 'story', !!b.label); continue; }
      push(sceneOf(ch), sceneOf(target), b.label || b.to, 'story', !!b.label);
    }
  }
  // 剧本里的实际跳转：changeScene 一定是场景；choose 的目标没有 .txt 后缀是本文件内的 label 跳转（linter 同样按 jumpLabel 处理）
  for (const s of statements) {
    if (s.kind !== 'command') continue;
    if (s.command === 'changeScene') { if (s.content) push(s.scene, normalize(s.content), '→', 'script', false, s.line); continue; }
    if (s.command === 'choose') {
      for (const option of parseOptions(s.content)) {
        if (option.target && /\.txt$/i.test(option.target.trim())) push(s.scene, normalize(option.target), option.text || option.target, 'script', !!option.text && option.text !== option.target, s.line);
      }
    }
  }
  // 节点：磁盘文件 ∪ 边的两端 ∪ 章节场景（含占位），按文件名排序
  const nodeKeys = new Set([...existing, ...titleOf.keys(), ...edges.flatMap((e) => [e.from, e.to])]);
  const nodes = [...nodeKeys].sort().map((file) => ({ id: file, file, title: titleOf.get(file) ?? file.replace(/\.txt$/i, ''), exists: sceneFiles.includes(file), isStart: false, isEnding: false, isOrphan: false }));
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const pair = (from, to) => `${from}\u0000${to}`;
  // 简单邻接：同一对 from→to 的未断边合并成一条 link
  const links = [];
  const linkOf = new Map();
  for (const e of edges) {
    if (e.broken || !byId[e.from] || !byId[e.to]) continue;
    const key = pair(e.from, e.to);
    if (!linkOf.has(key)) { const link = { from: e.from, to: e.to, edges: [] }; linkOf.set(key, link); links.push(link); }
    linkOf.get(key).edges.push(e);
  }
  const out = Object.fromEntries(nodes.map((n) => [n.id, []]));
  const inn = Object.fromEntries(nodes.map((n) => [n.id, []]));
  for (const link of links) { out[link.from].push(link); inn[link.to].push(link); }
  // 入口：start.txt，否则首个没有入边的章节，否则第一个节点
  const start = byId['start.txt'] ? 'start.txt' : (chapters.map(sceneOf).find((key) => byId[key] && inn[key].length === 0) ?? nodes[0]?.id ?? null);
  const reachable = new Set();
  if (start) {
    reachable.add(start);
    const queue = [start];
    while (queue.length > 0) { const u = queue.shift(); for (const link of out[u]) if (!reachable.has(link.to)) { reachable.add(link.to); queue.push(link.to); } }
  }
  for (const n of nodes) {
    n.isStart = n.id === start;
    n.isOrphan = !reachable.has(n.id);
    n.outDegree = out[n.id].length;
    n.parents = inn[n.id].map((link) => link.from).sort();
    n.children = out[n.id].map((link) => link.to).sort();
    n.isEnding = reachable.has(n.id) && n.outDegree === 0;
    n.isBranch = n.outDegree >= 2;
    n.role = n.isOrphan ? 'orphan' : n.isStart ? 'start' : n.isBranch ? 'branch' : n.isEnding ? 'ending' : 'normal';
  }
  // 路线色：入度 1 的节点继承唯一上游（上游是分支节点 → 该出边的分配色，否则上游的颜色）；入口、汇合（入度 ≥ 2）、根（入度 0）是主干色。
  // 递归沿 parent 回溯，visiting 挡住环（环上互相继承的节点都落回主干色）。
  const colorMemo = new Map();
  const visiting = new Set();
  const colorOf = (id) => {
    if (colorMemo.has(id)) return colorMemo.get(id);
    const n = byId[id];
    let color = TRUNK_COLOR;
    if (n && !n.isStart && inn[id].length === 1 && !visiting.has(id)) {
      visiting.add(id);
      const link = inn[id][0];
      color = byId[link.from].isBranch ? ROUTE_COLORS[out[link.from].indexOf(link) % ROUTE_COLORS.length] : colorOf(link.from);
      visiting.delete(id);
    }
    colorMemo.set(id, color);
    return color;
  };
  // 连线色：分支节点的出边取自己的分配色；独占路线上的下游边继承上游的路线色；主干上的边跟随目标（汇合后回主干色）
  const linkColor = (link) => {
    const u = byId[link.from];
    if (u.isBranch) return ROUTE_COLORS[out[link.from].indexOf(link) % ROUTE_COLORS.length];
    return u.isStart || colorOf(u.id) === TRUNK_COLOR ? colorOf(link.to) : colorOf(u.id);
  };
  for (const n of nodes) n.color = colorOf(n.id);
  // 分层：DFS 标出回边（指向栈上节点的边）——任何环都至少含一条回边，去掉后就是 DAG；再按最长路径分层（Kahn 拓扑序）
  const back = new Set();
  const state = new Map();
  for (const root of [start, ...nodes.map((n) => n.id)]) {
    if (!root || state.has(root)) continue;
    const stack = [[root, 0]];
    state.set(root, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const outs = out[top[0]];
      if (top[1] >= outs.length) { state.set(top[0], 2); stack.pop(); continue; }
      const link = outs[top[1]];
      top[1] += 1;
      const seenState = state.get(link.to);
      if (seenState === undefined) { state.set(link.to, 1); stack.push([link.to, 0]); }
      else if (seenState === 1) back.add(pair(link.from, link.to));
    }
  }
  const layer = new Map();
  const layerSubset = (ids, base) => {
    const inSet = new Set(ids);
    const indegree = new Map(ids.map((id) => [id, 0]));
    for (const link of links) if (!back.has(pair(link.from, link.to)) && inSet.has(link.from) && inSet.has(link.to)) indegree.set(link.to, indegree.get(link.to) + 1);
    for (const id of ids) layer.set(id, base);
    const queue = ids.filter((id) => indegree.get(id) === 0);
    while (queue.length > 0) {
      const u = queue.shift();
      for (const link of out[u]) {
        if (back.has(pair(u, link.to)) || !inSet.has(link.to)) continue;
        if (layer.get(link.to) < layer.get(u) + 1) layer.set(link.to, layer.get(u) + 1);
        indegree.set(link.to, indegree.get(link.to) - 1);
        if (indegree.get(link.to) === 0) queue.push(link.to);
      }
    }
  };
  const mainIds = [...reachable];
  const orphanIds = nodes.filter((n) => n.isOrphan).map((n) => n.id);
  layerSubset(mainIds, 0);
  layerSubset(orphanIds, mainIds.reduce((deepest, id) => Math.max(deepest, layer.get(id)), -1) + 1);
  const depth = nodes.reduce((d, n) => Math.max(d, layer.get(n.id)), -1);
  const layers = Array.from({ length: depth + 1 }, () => []);
  for (const n of nodes) layers[layer.get(n.id)].push(n.id);
  // 重心排序（Sugiyama）：向下扫描按上一层邻居的平均位置排，向上扫描按下一层邻居排，2 轮；没有可参照邻居的保持原位，同重心按文件名，保证确定性
  const position = new Map(layers.flatMap((ids) => ids.map((id, index) => [id, index])));
  const sweep = (level, from) => {
    const weight = (id) => {
      let sum = 0;
      let count = 0;
      for (const link of [...inn[id], ...out[id]]) {
        const other = link.from === id ? link.to : link.from;
        if (layer.get(other) === level + from) { sum += position.get(other); count += 1; }
      }
      return count === 0 ? position.get(id) : sum / count;
    };
    const weighted = layers[level].map((id) => [weight(id), id]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    layers[level] = weighted.map(([, id]) => id);
    layers[level].forEach((id, index) => position.set(id, index));
  };
  for (let round = 0; round < 2; round += 1) {
    for (let level = 1; level < layers.length; level += 1) sweep(level, -1);
    for (let level = layers.length - 2; level >= 0; level -= 1) sweep(level, 1);
  }
  // 坐标：X = 层，Y = 轨道；每列在自己的高度内垂直居中，小图对称、大图规整
  const columnHeight = layers.map((ids) => ids.length * NODE_H + (ids.length - 1) * GAP_Y);
  const tallest = Math.max(0, ...columnHeight);
  const columnX = layers.map((_, level) => PAD + level * (NODE_W + GAP_X));
  layers.forEach((ids, level) => {
    const offset = (tallest - columnHeight[level]) / 2;
    ids.forEach((id, index) => { const n = byId[id]; n.layer = level; n.column = index; n.x = columnX[level]; n.y = PAD + offset + index * (NODE_H + GAP_Y); });
  });
  // 连线几何：curve = 相邻层的水平贝塞尔；route = 跨层绕行（经中间列空隙或外侧）；loop = 回边 / 同层边绕到图下方
  const centreY = (n) => n.y + NODE_H / 2;
  // 列间空隙的中心 x：第 level 列左侧 / 右侧（最后一列的右侧也有，回边从那里绕下去）
  const gapX = (level) => columnX[level] - GAP_X / 2;
  const gapRight = (level) => columnX[level] + NODE_W + GAP_X / 2;
  const bottom = PAD + tallest;
  let loops = 0;
  const laneY = (a, b) => {
    const target = centreY(b);
    const columns = [];
    for (let level = a.layer + 1; level < b.layer; level += 1) columns.push(layers[level].map((id) => byId[id].y));
    const blocked = (y) => columns.some((tops) => tops.some((top) => y > top - LANE_MARGIN && y < top + NODE_H + LANE_MARGIN));
    if (!blocked(target)) return target;
    const tops = columns.flat();
    const highest = Math.min(...tops) - LANE_MARGIN;
    const lowest = Math.max(...tops) + NODE_H + LANE_MARGIN;
    const candidates = [highest - 24, lowest + 24];
    const cuts = [...new Set(tops.flatMap((top) => [top, top + NODE_H]))].sort((p, q) => p - q);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const middle = (cuts[i] + cuts[i + 1]) / 2;
      if (middle > highest && middle < lowest && !blocked(middle)) candidates.push(middle);
    }
    // 离目标最近的走廊；同距离取上方
    return candidates.sort((p, q) => Math.abs(p - target) - Math.abs(q - target) || p - q)[0];
  };
  const lanes = [];
  const laneOfEdge = new Map();
  const addLane = (laneEdges, broken) => {
    const [{ from, to }] = laneEdges;
    const a = byId[from];
    const b = byId[to];
    let kind;
    let points;
    if (b.layer > a.layer && b.layer - a.layer === 1) {
      kind = 'curve';
      points = [{ x: a.x + NODE_W, y: centreY(a) }, { x: b.x, y: centreY(b) }];
    } else if (b.layer > a.layer) {
      const y = laneY(a, b);
      kind = 'route';
      points = [{ x: a.x + NODE_W, y: centreY(a) }, { x: gapRight(a.layer), y }, { x: gapX(b.layer), y }, { x: b.x, y: centreY(b) }];
    } else {
      const y = bottom + LOOP_GAP + LOOP_STEP * loops;
      loops += 1;
      kind = 'loop';
      points = [{ x: a.x + NODE_W, y: centreY(a) }, { x: gapRight(a.layer), y }, { x: gapX(b.layer), y }, { x: b.x, y: centreY(b) }];
    }
    const link = broken ? null : linkOf.get(pair(from, to));
    // scene / sourceLine：连线对应的源文件与行（同一对节点的多条边取第一条有行号的——大纲分支没有行，剧本跳转有）
    const lane = { from, to, broken, kind, points, color: link ? linkColor(link) : null, labels: laneEdges.filter((e) => e.hasText).map((e) => e.label), scene: from, sourceLine: laneEdges.find((e) => e.line != null)?.line ?? null };
    for (const e of laneEdges) laneOfEdge.set(e, lanes.length);
    lanes.push(lane);
  };
  for (const link of links) addLane(link.edges, false);
  for (const e of edges) if (e.broken) addLane([e], true);
  for (const e of edges) { e.lane = laneOfEdge.get(e); e.color = lanes[e.lane].color; }
  // 画布尺寸：节点与连线控制点的包围盒四周留 PAD，整体平移到 (PAD, PAD) 起；坐标保留一位小数（列居中的偏移可能是 .5）。
  // 四点连线的中段托着标签胶囊，上下各多留 10px
  const xs = [...nodes.flatMap((n) => [n.x, n.x + NODE_W]), ...lanes.flatMap((l) => l.points.map((p) => p.x))];
  const ys = [...nodes.flatMap((n) => [n.y, n.y + NODE_H]), ...lanes.flatMap((l) => l.points.flatMap((p, i) => (l.points.length === 4 && (i === 1 || i === 2) ? [p.y - 10, p.y + 10] : [p.y])))];
  const minX = Math.min(PAD, ...xs);
  const minY = Math.min(PAD, ...ys);
  const maxX = Math.max(PAD, ...xs);
  const maxY = Math.max(PAD, ...ys);
  const dx = PAD - minX;
  const dy = PAD - minY;
  for (const n of nodes) { n.x = round(n.x + dx); n.y = round(n.y + dy); }
  for (const lane of lanes) for (const p of lane.points) { p.x = round(p.x + dx); p.y = round(p.y + dy); }
  const width = round(maxX - minX + PAD * 2);
  const height = round(maxY - minY + PAD * 2);
  return { nodes, edges, lanes, start, layers, width, height, nodeWidth: NODE_W, nodeHeight: NODE_H, gapX: GAP_X, gapY: GAP_Y, pad: PAD, colors: ROUTE_COLORS, trunkColor: TRUNK_COLOR };
}

/** 整线溯源：沿 parents 回溯全部祖先、沿 children 下探全部后代（都不含自身），排序后返回；面板 hover 时用它高亮整条剧情线。 */
export function traceLine(graph, id) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const walk = (field) => {
    const seen = new Set();
    const queue = [...(byId.get(id)?.[field] ?? [])];
    while (queue.length > 0) {
      const current = queue.shift();
      if (seen.has(current)) continue;
      seen.add(current);
      queue.push(...(byId.get(current)?.[field] ?? []));
    }
    seen.delete(id);
    return [...seen].sort();
  };
  return { ancestors: walk('parents'), descendants: walk('children') };
}

/**
 * 连线的 SVG 路径：两点 = 水平三次贝塞尔（源右中 → 目标左中，控制点在中线两侧）；四点 = 三段，两个控制段仍是水平切线
 * （在列间空隙里上下过渡），中间一段是横穿走廊的直线。与 client.js 的同名拷贝逐字等价（test 做一致性比对）。
 */
export function edgePath(points, curve = GAP_X / 2, bend = BEND) {
  const [p0, p1, p2, p3] = points;
  if (points.length === 2) return `M${p0.x},${p0.y} C${p0.x + curve},${p0.y} ${p1.x - curve},${p1.y} ${p1.x},${p1.y}`;
  return `M${p0.x},${p0.y} C${p0.x + bend},${p0.y} ${p1.x - bend},${p1.y} ${p1.x},${p1.y} L${p2.x},${p2.y} C${p2.x + bend},${p2.y} ${p3.x - bend},${p3.y} ${p3.x},${p3.y}`;
}

/** 边标签胶囊的位置：两点取贝塞尔中点，四点取中间横段的中点（都在卡片之外的空隙里）。 */
export function labelPoint(points) {
  const [p0, p1, p2] = points;
  return points.length === 2 ? { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 } : { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
}

/** changeScene 目标 / 章节 scene 写法归一：去掉 ./ 、反斜杠与 scene/ 目录前缀，没有 .txt 后缀的补上（引擎会自动补）。 */
function normalize(target) {
  const clean = String(target).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^(game\/)?scene\//, '').replace(/^\.\//, '');
  return /\.txt$/i.test(clean) ? clean : `${clean}.txt`;
}

/** choose 选项：`文案:目标|文案:目标`，目标可带条件前缀（忽略）。与 parser.js 的 parseChooseOptions 同形，这里内联避免循环依赖。 */
function parseOptions(content) {
  return String(content).split(/(?<!\\)\|/).map((raw) => {
    const colon = raw.indexOf(':');
    if (colon < 0) return { text: raw.trim(), target: '' };
    let text = raw.slice(0, colon).trim();
    const target = raw.slice(colon + 1).trim();
    const arrow = text.lastIndexOf('->');
    if (arrow >= 0) text = text.slice(arrow + 2).trim();
    return { text, target };
  });
}
