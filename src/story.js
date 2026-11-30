import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const STORY_FILE = 'game/story.json';

/** story.json 的结构：人物、章节、分支关系、设定笔记。全部字段可选，便于 Agent 增量完善。 */
export function emptyStory() {
  return { title: '', premise: '', characters: [], chapters: [], notes: '' };
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 校验 story.json 形状；返回违反项列表，空表示合法。 */
export function validateStory(story) {
  if (!isPlainObject(story)) return ['story must be an object'];
  const out = [];
  for (const key of ['title', 'premise', 'notes']) if (story[key] !== undefined && typeof story[key] !== 'string') out.push(`${key} must be a string`);
  for (const key of ['characters', 'chapters']) {
    if (story[key] !== undefined && !Array.isArray(story[key])) out.push(`${key} must be an array`);
  }
  if (out.length > 0) return out;
  const characters = story.characters ?? [];
  const chapters = story.chapters ?? [];
  characters.forEach((c, i) => {
    if (!isPlainObject(c) || typeof c.id !== 'string' || c.id === '') out.push(`characters[${i}] needs a non-empty string id`);
    else if (c.name !== undefined && typeof c.name !== 'string') out.push(`characters[${i}].name must be a string`);
  });
  const ids = new Set();
  chapters.forEach((ch, i) => {
    if (!isPlainObject(ch) || typeof ch.id !== 'string' || ch.id === '') { out.push(`chapters[${i}] needs a non-empty string id`); return; }
    if (ids.has(ch.id)) out.push(`chapters[${i}] duplicate id "${ch.id}"`);
    ids.add(ch.id);
    if (ch.scene !== undefined && (typeof ch.scene !== 'string' || !/\.txt$/.test(ch.scene))) out.push(`chapters[${i}].scene must be a .txt path`);
    if (ch.branches !== undefined && !Array.isArray(ch.branches)) { out.push(`chapters[${i}].branches must be an array`); return; }
  });
  if (out.length > 0) return out;
  const chapterIds = new Set(chapters.map(ch => ch.id));
  chapters.forEach((ch, i) => (ch.branches ?? []).forEach((b, j) => {
    if (!isPlainObject(b) || typeof b.to !== 'string' || !chapterIds.has(b.to)) out.push(`chapters[${i}].branches[${j}].to must reference an existing chapter id`);
  }));
  return out;
}

function storyPath(projectDir) {
  return path.join(projectDir, STORY_FILE);
}

export function readStory(projectDir) {
  const file = storyPath(projectDir);
  if (!existsSync(file)) return { exists: false, story: emptyStory(), file };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${STORY_FILE} is not valid JSON: ${error.message}`);
  }
  const violations = validateStory(parsed);
  if (violations.length > 0) throw new Error(`${STORY_FILE} is invalid: ${violations.join('; ')}`);
  // 字段全部可选：缺的补成空串/空数组，调用方不必处处判空
  return { exists: true, story: { ...emptyStory(), ...parsed }, file };
}

/**
 * 深合并 patch 到 story.json（数组整体替换，不做按元素合并）。
 * 校验失败时不写文件，直接抛错。
 */
export function writeStory(projectDir, patch) {
  const { story, file } = readStory(projectDir);
  const next = { ...story };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in emptyStory())) throw new Error(`Unknown story field "${key}"`);
    next[key] = value;
  }
  const violations = validateStory(next);
  if (violations.length > 0) throw new Error(`Story is invalid: ${violations.join('; ')}`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  return next;
}

/** 渲染成紧凑文本，给模型当上下文。 */
export function renderStory(story) {
  const lines = [];
  if (story.title) lines.push(`# ${story.title}`);
  if (story.premise) lines.push(story.premise);
  if (story.characters.length > 0) {
    lines.push('', 'Characters:');
    for (const c of story.characters) lines.push(`- ${c.id}${c.name ? ` (${c.name})` : ''}${c.role ? ` — ${c.role}` : ''}${c.figure ? ` [${c.figure}]` : ''}`);
  }
  if (story.chapters.length > 0) {
    lines.push('', 'Chapters:');
    for (const ch of story.chapters) {
      const branches = (ch.branches ?? []).map(b => `${b.label ?? b.to}→${b.to}`).join(', ');
      lines.push(`- ${ch.id}${ch.title ? `: ${ch.title}` : ''}${ch.scene ? ` [${ch.scene}]` : ''}${ch.summary ? `\n  ${ch.summary}` : ''}${branches ? `\n  branches: ${branches}` : ''}`);
    }
  }
  if (story.notes) lines.push('', 'Notes:', story.notes);
  return lines.join('\n');
}
