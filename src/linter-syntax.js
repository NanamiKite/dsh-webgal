import { KNOWN_COMMANDS, parseChooseOptions } from './parser.js';

/**
 * changeFigure / changeFigureDiff 的已知参数（docs.openwebgal.com changeFigure + global）。
 * 未知 -flag 只告警，不报错，以便兼容新版本引擎新增的参数。
 */
export const FIGURE_FLAGS = new Set([
  'left', 'right', 'left13', 'right13', 'left14', 'right14', 'id', 'clear', 'next', 'when', 'continue',
  'transform', 'enter', 'exit', 'ignoreDefault', 'duration', 'ease', 'enterDuration', 'exitDuration',
  'zIndex', 'blendMode', 'animationFlag', 'mouthOpen', 'mouthHalfOpen', 'mouthClose', 'eyesOpen',
  'eyesClose', 'motion', 'skin', 'expression', 'bounds', 'blink', 'focus',
]);

/** 缺冒号检测只对“像参数的余文”触发，避免把含指令名的旁白误报。 */
const ARG_LIKE = /(\.(png|jpe?g|webp|gif|txt|mp3|ogg|wav|m4a|json|skel)\b|=)/i;

/**
 * 第一层：词法/语法检查，纯函数。
 * @param file 场景文件相对路径（仅用于诊断定位）
 * @param text 场景全文（用于逐物理行检测 Markdown 残留）
 * @param statements parseScene(text) 的结果
 */
export function checkSyntax(file, text, statements) {
  const diagnostics = [];
  const add = (line, severity, code, message) => diagnostics.push({ file, line, severity, code, message });

  // Markdown / 代码块残留按物理行检测：缩进的列表项会被引擎当作续行吞进上一条语句，语句级检测看不到它。
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (/^```/.test(trimmed)) add(line, 'error', 'MARKDOWN_FENCE', 'Markdown code fence; WebGAL has no code blocks. Remove the ``` lines.');
    else if (/^#{1,6}\s/.test(trimmed)) add(line, 'error', 'MARKDOWN_HEADING', 'Markdown heading; use a ";" comment or remove the line.');
    else if (/^(<!--|-->)/.test(trimmed)) add(line, 'error', 'HTML_COMMENT', 'HTML comment; WebGAL comments start with ";".');
    else if (/^\/\//.test(trimmed)) add(line, 'error', 'C_STYLE_COMMENT', '"//" is not a WebGAL comment and will be shown as dialogue; use ";".');
    else if (/^[ \t]*[*-]\s+\S/.test(raw)) add(line, 'warning', 'MARKDOWN_LIST', 'Looks like a Markdown list item; the engine shows it as dialogue or appends it to the previous statement.');
  });

  const labels = new Set();
  for (const statement of statements) {
    if (statement.kind === 'command') checkCommand(statement);
    else if (statement.kind === 'dialogue') checkDialogue(statement);
  }
  return diagnostics;

  function checkCommand(s) {
    if (s.command === 'label' || s.command === 'jumpLabel') {
      if (s.content === '') { add(s.line, 'error', 'LABEL_EMPTY', `${s.command} needs a label name.`); return; }
      if (s.command === 'label') {
        if (labels.has(s.content)) add(s.line, 'error', 'DUPLICATE_LABEL', `Label "${s.content}" is already defined earlier in this scene.`);
        labels.add(s.content);
      }
      return;
    }
    if (s.command === 'changeScene' || s.command === 'callScene') {
      if (s.content === '') add(s.line, 'error', 'SCENE_TARGET_EMPTY', `${s.command} needs a target scene file.`);
      else if (!/\.txt$/i.test(s.content)) add(s.line, 'warning', 'SCENE_EXT_REQUIRED', `${s.command} target "${s.content}" has no .txt extension; the engine requests game/scene/${s.content}.txt.`);
      return;
    }
    if (s.command === 'choose') {
      if (s.content === '') { add(s.line, 'error', 'CHOOSE_SYNTAX', 'choose needs at least one "text:target" option.'); return; }
      parseChooseOptions(s.content).forEach((option, index) => {
        if (option.target === '') add(s.line, 'error', 'CHOOSE_SYNTAX', `choose option ${index + 1} "${option.raw}" lacks a "text:target" pair.`);
      });
      return;
    }
    if (s.command === 'changeFigure' || s.command === 'changeFigureDiff') {
      for (const arg of s.args) {
        if (arg.length < 2 || arg[0] !== '-') continue;
        const name = arg.slice(1).split('=')[0];
        if (!FIGURE_FLAGS.has(name)) add(s.line, 'warning', 'INVALID_ARGUMENT', `Unknown ${s.command} argument "-${name}"; positions are -left -right -left13 -right13 -left14 -right14.`);
      }
    }
  }

  function checkDialogue(s) {
    const speaker = s.speaker.trim();
    if (speaker === '') {
      const match = /^([A-Za-z]+)\s+(\S.*)$/.exec(s.content);
      if (match && KNOWN_COMMANDS.has(match[1]) && ARG_LIKE.test(match[2])) {
        add(s.line, 'error', 'COMMAND_MISSING_COLON', `"${match[1]}" is a command but this line has no ":"; the engine shows it as dialogue. Write ${match[1]}:${match[2]};`);
      }
      return;
    }
    if (KNOWN_COMMANDS.has(speaker)) { add(s.line, 'error', 'COMMAND_SPACE_BEFORE_COLON', `"${s.speaker}" is treated as a speaker name because of the space before ":"; write ${speaker}:…`); return; }
    const lower = speaker.toLowerCase();
    const cased = [...KNOWN_COMMANDS].find(c => c.toLowerCase() === lower);
    if (cased) { add(s.line, 'warning', 'COMMAND_CASE', `"${speaker}" is treated as a speaker name; command names are case-sensitive. Use "${cased}".`); return; }
    if (speaker.length >= 5) {
      const typo = [...KNOWN_COMMANDS].find(c => c.length >= 6 && editDistance1(c, speaker));
      if (typo) add(s.line, 'warning', 'COMMAND_TYPO', `"${speaker}" is treated as a speaker name; did you mean the command "${typo}"?`);
    }
  }
}

/** 两词编辑距离是否恰为 1（一次替换、插入或删除）。 */
export function editDistance1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < long.length && j < short.length) {
    if (long[i] === short[j]) { i++; j++; continue; }
    if (skipped) return false;
    skipped = true;
    i++;
  }
  return true;
}
