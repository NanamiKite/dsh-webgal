/**
 * WebGAL 脚本解析器：把脚本文本拆成带行号的语句，供三层 linter 共用。纯函数，不触碰文件系统。
 *
 * 语法依据（docs.openwebgal.com/webgal-script/base）：
 * - 每行只解析第一个分号前的内容，其后为注释；以分号开头的行是注释行。
 * - 续行以空白开头且首个非空白字符为 `-` 或 `|`，行尾反斜杠强制续行，空行终止多行语句。
 * - 冒号前不是已知指令的行是对白（说话人:文本）；没有冒号的行是无说话人对白。
 * - 从内容中第一个以 `-` 开头的词起，后面的词都是参数。
 */

/** 官方 Commands 目录与教程页中出现的指令。冒号前不在此集合内的词按引擎语义视为说话人。 */
export const KNOWN_COMMANDS = new Set([
  'applyStyle', 'bgm', 'callScene', 'callSteam', 'changeBg', 'changeFigure', 'changeFigureDiff',
  'changeScene', 'character', 'choose', 'filmMode', 'getUserInput', 'intro', 'jumpLabel', 'label',
  'miniAvatar', 'pixiInit', 'pixiPerform', 'playEffect', 'playVideo', 'say', 'setAnimation',
  'setTempAnimation', 'setTextbox', 'setTransform', 'setTransition', 'setVar', 'unlockBgm', 'unlockCg',
  'wait',
]);

/** 找到第一个未被反斜杠转义的 target 字符；不存在返回 -1。 */
export function indexOfUnescaped(text, targets, from = 0) {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') { i += 1; continue; }
    if (targets.includes(text[i])) return i;
  }
  return -1;
}

/** 按未转义的 sep 切分。 */
export function splitUnescaped(text, sep) {
  const parts = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === sep) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * 解析 choose 内容：选项以未转义的 `|` 分隔，每个选项为 `[条件前缀->]文本:目标`。
 * 缺少冒号时 target 为空字符串，由调用方报告。
 */
export function parseChooseOptions(content) {
  return splitUnescaped(content, '|').map(raw => {
    const colon = indexOfUnescaped(raw, ':');
    if (colon < 0) return { raw: raw.trim(), text: raw.trim(), target: '' };
    let text = raw.slice(0, colon).trim();
    const target = raw.slice(colon + 1).trim();
    const arrow = text.lastIndexOf('->');
    if (arrow >= 0) text = text.slice(arrow + 2).trim();
    return { raw: raw.trim(), text, target };
  });
}

/**
 * 把脚本文本解析为语句列表。
 * 每条语句：{ line, endLine, raw, text, kind: 'comment'|'command'|'dialogue', command, speaker, content, args }
 * line/endLine 为物理行号（1 起）；续行拼接到首行。
 */
export function parseScene(text) {
  const physical = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const statements = [];
  let open = null;
  const flush = () => {
    if (open) { statements.push(build(open)); open = null; }
  };
  physical.forEach((raw, index) => {
    if (raw.trim() === '') { flush(); return; }
    const force = /\\$/.test(raw);
    const part = raw.trim().replace(/\\$/, '');
    if (open && (open.force || /^[ \t]+[-|]/.test(raw))) {
      open.parts.push(part);
      open.end = index + 1;
    } else {
      flush();
      open = { start: index + 1, end: index + 1, raw, parts: [part] };
    }
    open.force = force;
    if (!force && indexOfUnescaped(part, ';') >= 0) flush();
  });
  flush();
  return statements;
}

/** 把一条逻辑行切成 command/speaker、content 与 args。 */
function build({ start, end, raw, parts }) {
  const joined = parts.join(' ');
  const semi = indexOfUnescaped(joined, ';');
  const text = (semi < 0 ? joined : joined.slice(0, semi)).trim();
  const statement = { line: start, endLine: end, raw: raw.trim(), text, kind: 'comment', command: '', speaker: '', content: '', args: [] };
  if (text === '') return statement;
  const colon = indexOfUnescaped(text, ':');
  const head = colon < 0 ? '' : text.slice(0, colon);
  const rest = colon < 0 ? text : text.slice(colon + 1);
  const { content, args } = splitContentArgs(rest);
  if (KNOWN_COMMANDS.has(head)) return { ...statement, kind: 'command', command: head, content, args };
  return { ...statement, kind: 'dialogue', speaker: head, content, args };
}

/** 内容中第一个以 `-` 开头的词起视为参数，之前的词用单空格拼成 content。 */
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
