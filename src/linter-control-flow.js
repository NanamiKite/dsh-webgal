import { parseChooseOptions } from './parser.js';

export const START_SCENE = 'start.txt';
const SCENE_COMMANDS = new Set(['changeScene', 'callScene']);
const MAX_SUGGESTIONS = 8;

/**
 * 第三层：控制流检查，纯函数。
 * - changeScene / callScene / choose 的 .txt 目标必须存在（缺 .txt 时按补全后检查，由语法层给出 warning）
 * - jumpLabel 与 choose 的非 .txt 目标必须是当前文件内定义的 label
 * - 从 start.txt 沿场景跳转边 BFS，不可达的剧本标记为孤立（warning）
 * @param parsed Map<场景文件相对路径, statements>
 * @param sceneFiles game/scene 下全部 .txt 相对路径
 */
export function checkControlFlow(parsed, sceneFiles) {
  const diagnostics = [];
  const add = (file, line, severity, code, message) => diagnostics.push({ file, line, severity, code, message });
  const edges = new Map();
  const link = (from, to) => {
    if (!edges.has(from)) edges.set(from, new Set());
    edges.get(from).add(to);
  };
  const sceneList = sceneFiles.slice(0, MAX_SUGGESTIONS).join(', ') + (sceneFiles.length > MAX_SUGGESTIONS ? ' …' : '');

  const checkSceneTarget = (file, line, target, what) => {
    const resolved = /\.txt$/i.test(target) ? target : `${target}.txt`;
    if (sceneFiles.includes(resolved)) { link(file, resolved); return; }
    const cased = sceneFiles.find(f => f.toLowerCase() === resolved.toLowerCase());
    if (cased) {
      link(file, cased);
      add(file, line, 'warning', 'SCENE_CASE_MISMATCH', `${what} targets "${resolved}" but the file is "${cased}"; scene paths are case-sensitive on the web.`);
      return;
    }
    add(file, line, 'error', 'SCENE_NOT_FOUND', `${what} targets game/scene/${resolved}, which does not exist. Scenes: ${sceneList || '(none)'}`);
  };

  for (const [file, statements] of parsed) {
    const labels = new Set(statements.filter(s => s.kind === 'command' && s.command === 'label' && s.content).map(s => s.content));
    for (const s of statements) {
      if (s.kind !== 'command' || s.content === '') continue;
      if (s.command === 'jumpLabel' && !labels.has(s.content)) {
        add(file, s.line, 'error', 'LABEL_NOT_FOUND', `jumpLabel "${s.content}" has no matching label in ${file}.`);
      }
      if (SCENE_COMMANDS.has(s.command)) checkSceneTarget(file, s.line, s.content, s.command);
      if (s.command === 'choose') {
        for (const option of parseChooseOptions(s.content)) {
          if (option.target === '') continue;
          if (/\.txt$/i.test(option.target)) checkSceneTarget(file, s.line, option.target, `choose option "${option.text}"`);
          else if (!labels.has(option.target)) {
            add(file, s.line, 'error', 'LABEL_NOT_FOUND', `choose option "${option.text}" targets label "${option.target}", which is not defined in ${file}.`);
          }
        }
      }
    }
  }

  // 缺入口时所有剧本都不可达，孤立警告只是噪音；只报入口缺失（死链已在上面报告）。
  if (!sceneFiles.includes(START_SCENE)) {
    add(START_SCENE, 0, 'error', 'START_SCENE_MISSING', `game/scene/${START_SCENE} is missing; WebGAL always starts there.`);
    return diagnostics;
  }
  const visited = new Set([START_SCENE]);
  const queue = [START_SCENE];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of edges.get(current) ?? []) {
      if (!visited.has(next)) { visited.add(next); queue.push(next); }
    }
  }
  for (const file of sceneFiles) {
    if (!visited.has(file)) add(file, 0, 'warning', 'ORPHAN_SCENE', `${file} is not reachable from ${START_SCENE} through changeScene or choose.`);
  }
  return diagnostics;
}
