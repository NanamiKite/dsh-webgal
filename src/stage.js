/**
 * 光标跟随舞台的状态推导（纯函数，面板右侧实时预览用）。
 *
 * 从第 1 行顺序扫描到 cursorLine（0-based），把持续状态累积下来，再单独看光标所在行：
 * - 持续：changeBg（背景）、changeFigure（按 -left/-right/-id 维护在场立绘表）、bgm；
 *   none / 空清空；-next、-volume=40 之类未知参数安全忽略。
 * - 当前行：对话 / 旁白 → { speaker, text }；choose → choices；intro → introLines；changeScene → nextScene；
 *   纯演出指令（changeBg / changeFigure / bgm / label / 小写注释 / 空行）→ 不显示对话框，让用户看清构图。
 *
 * 解析只认每行第一条以分号结束的语句，忽略注释行（以 ; 开头）与空白行；与 parser.js 一样区分
 * 指令与对话（冒号前的词在 KNOWN_COMMANDS 里才算指令）。
 */
import { KNOWN_COMMANDS, parseChooseOptions } from './parser.js';

/** 指令 → 资源目录（与 linter-assets.js 的 ASSET_COMMANDS 同源，这里只列舞台用得到的）。 */
const DIR_OF = { changeBg: 'background', changeFigure: 'figure', bgm: 'bgm' };

/** 一行切出 { line, kind, command, speaker, content, args }；注释行 / 空行返回 null。 */
function parseLine(raw, index) {
  const text = raw.trim();
  if (text === '' || text.startsWith(';') || text.startsWith('//')) return null;
  const semi = indexOfUnescaped(text, ';');
  const body = (semi < 0 ? text : text.slice(0, semi)).trim();
  if (body === '') return null;
  const colon = indexOfUnescaped(body, ':');
  const head = colon < 0 ? '' : body.slice(0, colon).trim();
  const rest = colon < 0 ? body : body.slice(colon + 1);
  const { content, args } = splitContentArgs(rest);
  const base = { line: index + 1, raw: text };
  if (KNOWN_COMMANDS.has(head)) return { ...base, kind: 'command', command: head, content, args };
  return { ...base, kind: 'dialogue', speaker: head, content, args };
}

/** 与 parser.js 相同的「第一个 - 开头的词起算参数」规则。 */
function splitContentArgs(rest) {
  const content = [];
  const args = [];
  let inArgs = false;
  for (const token of rest.trim().split(/\s+/)) {
    if (token === '') continue;
    if (!inArgs && token.length > 1 && token.startsWith('-')) inArgs = true;
    (inArgs ? args : content).push(token);
  }
  return { content: content.join(' '), args };
}

function indexOfUnescaped(text, targets, from = 0) {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (targets.includes(text[i])) return i;
  }
  return -1;
}

/** 把 -left / -right / -id=xxx 之类的参数切成 { flag: value|true }。 */
const parseFlags = (args) => Object.fromEntries(args.filter((a) => a.startsWith('-')).map((a) => {
  const eq = a.indexOf('=');
  return eq < 0 ? [a.slice(1), true] : [a.slice(1, eq), a.slice(eq + 1)];
}));

/** changeFigure 的槽位：-left / -right 显式指定，缺省 center；-id 另算。 */
function figureSlot(flags) {
  if (flags.left) return 'left';
  if (flags.right) return 'right';
  return 'center';
}

/**
 * 推导光标所在行的舞台快照。
 * @returns { line, background, figures: { key: { file, slot } }, bgm, speaker, text, choices, introLines, nextScene }
 *   background / bgm 为 null 时表示无；figures 的 key 是 -id（无 id 时用槽位名）。
 */
export function deriveStageState(scriptText, cursorLine) {
  const lines = String(scriptText ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const current = Math.max(0, Math.min(cursorLine ?? 0, lines.length - 1));
  let background = null;
  let bgm = null;
  const figures = new Map();
  let now = null;
  for (let i = 0; i <= current; i += 1) {
    const s = parseLine(lines[i], i);
    if (!s) continue;
    if (s.kind === 'command') {
      const flags = parseFlags(s.args);
      if (s.command === 'changeBg') background = s.content === '' || s.content === 'none' ? null : `${DIR_OF.changeBg}/${s.content}`;
      else if (s.command === 'bgm') bgm = s.content === '' || s.content === 'none' ? null : `${DIR_OF.bgm}/${s.content}`;
      else if (s.command === 'changeFigure') {
        const slot = figureSlot(flags);
        const key = typeof flags.id === 'string' && flags.id !== '' ? flags.id : slot;
        if (s.content === '' || s.content === 'none') figures.delete(key); else figures.set(key, { file: `${DIR_OF.changeFigure}/${s.content}`, slot });
      }
      if (i !== current) continue;
    } else if (i !== current) {
      // 当前行之前的对话不保留：只累积持续状态
      continue;
    }
    now = s;
  }
  // 当前行是持续指令或注释：没有对话内容
  const line = current + 1;
  const isCurrentCommand = now !== null && now.line === line && now.kind === 'command';
  const cur = now && now.line === line ? now : null;
  if (!cur) return { line, background, figures: Object.fromEntries(figures), bgm };
  if (isCurrentCommand) {
    if (cur.command === 'choose') return { line, background, figures: Object.fromEntries(figures), bgm, choices: parseChooseOptions(cur.content) };
    if (cur.command === 'intro') return { line, background, figures: Object.fromEntries(figures), bgm, introLines: cur.content.split('|').map((s) => s.trim()).filter(Boolean) };
    if (cur.command === 'changeScene') return { line, background, figures: Object.fromEntries(figures), bgm, nextScene: cur.content };
    return { line, background, figures: Object.fromEntries(figures), bgm };
  }
  return { line, background, figures: Object.fromEntries(figures), bgm, speaker: cur.speaker, text: cur.content };
}
