/**
 * 只读剧情分支图：纯函数，Host 算好随状态快照下发，浏览器半侧只负责画 SVG。
 *
 * 节点来源：story.json 的章节（按 scene 文件归并；没写 scene 的章节用 <id>.txt 占位）+ game/scene/*.txt 里
 * 被 choose: / changeScene: 跳到的或磁盘上存在的场景文件，去重后每个场景文件一个节点。
 * 边来源：story.json 声明的分支（章节 → 章节，按各自 scene 解析）+ 剧本里实际的 choose: / changeScene: 跳转
 * （choose 保留选项文案作边标签，changeScene 标签为 "→"）。目标不是现有场景文件的边标 broken: true。
 * 状态：isStart（start.txt，否则首个无入边的章节）、isEnding（出度为 0 且从入口可达）、isOrphan（从入口不可达）。
 * 布局：自入口 BFS 分层（visited 防环），(layer, column) → SVG 坐标；孤立节点排在最后一层。
 *
 * @param statements lintScene 的全工程语句（每条带 scene 字段）
 * @param sceneFiles game/scene 下的 .txt 文件名列表
 * @param story story.json（可选；没有大纲时只有场景文件与剧本跳转）
 */
export function buildStoryGraph(statements, sceneFiles, story = null) {
  const chapters = story?.chapters ?? [];
  const sceneOf = (ch) => ch.scene || `${ch.id}.txt`;
  // 「存在」= 磁盘上有，或大纲章节声明了它（没写 scene 的章节占位 <id>.txt 不算存在，否则分支永远不会标断链）
  const existing = new Set([...sceneFiles, ...chapters.filter((ch) => ch.scene).map((ch) => ch.scene)]);
  const titleOf = new Map();
  for (const ch of chapters) {
    const key = sceneOf(ch);
    // 同一场景被多个章节引用时保留第一个标题
    if (!titleOf.has(key)) titleOf.set(key, ch.title || ch.id);
  }
  // 大纲声明的分支：章节 → 章节，解析到场景文件；没写 scene 的章节用占位键（可能 broken）
  const edges = [];
  const seen = new Set();
  const push = (from, to, label, source) => {
    const key = `${from}\u0000${to}\u0000${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, label, source, broken: !existing.has(to) });
  };
  for (const ch of chapters) {
    for (const b of ch.branches ?? []) {
      const target = chapters.find((c) => c.id === b.to);
      if (!target) { push(sceneOf(ch), `${b.to}.txt`, b.label || b.to, 'story'); continue; }
      push(sceneOf(ch), sceneOf(target), b.label || b.to, 'story');
    }
  }
  // 剧本里的实际跳转：changeScene 一定是场景；choose 的目标没有 .txt 后缀是本文件内的 label 跳转（linter 同样按 jumpLabel 处理），不构成场景边
  for (const s of statements) {
    if (s.kind !== 'command') continue;
    if (s.command === 'changeScene') { if (s.content) push(s.scene, normalize(s.content), '→', 'script'); continue; }
    if (s.command === 'choose') {
      for (const option of parseOptions(s.content)) if (option.target && /\.txt$/i.test(option.target.trim())) push(s.scene, normalize(option.target), option.text || option.target, 'script');
    }
  }
  // 节点：磁盘文件 ∪ 边的两端 ∪ 章节场景（含占位）
  const nodeKeys = new Set([...existing, ...[...titleOf.keys()], ...edges.flatMap((e) => [e.from, e.to])]);
  const nodes = [...nodeKeys].sort().map((file) => ({ id: file, file, title: titleOf.get(file) ?? file.replace(/\.txt$/i, ''), exists: existing.has(file), isStart: false, isEnding: false, isOrphan: false }));
  // 真正在磁盘上的才算存在（大纲声明但磁盘没有的要显示为「缺失」而不是「存在」）
  for (const n of nodes) n.exists = sceneFiles.includes(n.file);
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  // 入边只算未断的（断链的 to 可能根本不存在）
  const inbound = Object.fromEntries(nodes.map((n) => [n.id, 0]));
  for (const e of edges) if (byId[e.to] && !e.broken) inbound[e.to] += 1;
  const start = byId['start.txt'] ? 'start.txt' : (chapters.map(sceneOf).find((key) => byId[key] && inbound[key] === 0) ?? nodes[0]?.id ?? null);
  if (start) byId[start].isStart = true;
  // 从入口 BFS：可达集合 + 分层
  const outgoing = Object.fromEntries(nodes.map((n) => [n.id, []]));
  for (const e of edges) if (!e.broken) outgoing[e.from]?.push(e.to);
  const layerOf = {};
  if (start) {
    const queue = [[start, 0]];
    const visited = new Set([start]);
    while (queue.length > 0) {
      const [id, depth] = queue.shift();
      // 已有更浅的层就保留（BFS 首次到达即最浅，但环回边可能再次到达，用 visited 挡住）
      layerOf[id] ??= depth;
      for (const next of outgoing[id] ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push([next, depth + 1]);
      }
    }
    for (const n of nodes) if (!visited.has(n.id)) n.isOrphan = true;
    for (const n of nodes) if (visited.has(n.id) && (outgoing[n.id]?.length ?? 0) === 0) n.isEnding = true;
  } else {
    for (const n of nodes) n.isOrphan = true;
  }
  // 分层：可达节点按 BFS 深度；孤立节点统一放到最深层之后
  const maxLayer = Math.max(-1, ...Object.values(layerOf));
  for (const n of nodes) if (n.isOrphan) layerOf[n.id] = maxLayer + 1;
  const layers = [];
  for (const n of nodes) (layers[layerOf[n.id]] ??= []).push(n.id);
  layers.forEach((ids, depth) => ids.sort().forEach((id, column) => { byId[id].layer = depth; byId[id].column = column; }));
  // 布局尺寸（节点 150×44，横间距 24，层间距 64）
  const NODE_W = 150;
  const NODE_H = 44;
  const GAP_X = 24;
  const GAP_Y = 64;
  const width = Math.max(1, ...layers.map((ids) => ids.length)) * (NODE_W + GAP_X) - GAP_X;
  const height = layers.length * (NODE_H + GAP_Y) - GAP_Y + 16;
  return { nodes, edges, start, layers, width, height, nodeWidth: NODE_W, nodeHeight: NODE_H, gapX: GAP_X, gapY: GAP_Y };
}

/** changeScene 目标写法归一：去掉 ./ 与反斜杠，没有 .txt 后缀的补上（linter 对缺后缀只给 warning，引擎会自动补）。 */
function normalize(target) {
  const clean = String(target).trim().replace(/\\/g, '/').replace(/^\.\//, '');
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
