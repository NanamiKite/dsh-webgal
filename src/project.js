import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** webgal_init 必建的标准目录（其余 WebGAL 目录如 animation/video/tex 可按需添加）。 */
export const PROJECT_DIRS = ['scene', 'background', 'figure', 'bgm', 'vocal'];

/** 清理标题中会破坏 config.txt 的字符。 */
const cleanTitle = title => title.replace(/[;\r\n]/g, ' ').trim() || 'WebGAL';

/** 由标题生成确定的 8 位十六进制 Game_key（官方要求 6–10 字符）。 */
export function gameKey(title) {
  let hash = 0x811c9dc5;
  for (const ch of cleanTitle(title)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** 最小可用的 game/config.txt（格式见 docs.openwebgal.com/en/config.html）。 */
export function defaultConfig(title) {
  const name = cleanTitle(title);
  return [
    `Game_name:${name};`,
    `Game_key:${gameKey(name)};`,
    'Title_img:;',
    'Title_bgm:;',
    'Game_Logo:;',
    '',
  ].join('\n');
}

/** 读 game/config.txt 里的 Game_name（WebGAL 自己的标题）；文件或字段缺失时返回 null。 */
export function readGameName(projectDir) {
  const file = path.join(projectDir, 'game', 'config.txt');
  if (!existsSync(file)) return null;
  const match = readFileSync(file, 'utf8').match(/^Game_name:(.*);/m);
  return match ? match[1].trim() || null : null;
}

/** 通过 lint 的最小入口场景。 */
export function startSceneTemplate(title) {
  return [
    `; ${cleanTitle(title)} —— 入口场景，WebGAL 从 start.txt 开始运行。`,
    '; 每条语句以分号结尾；资源放在 game/background、game/figure、game/bgm、game/vocal。',
    'changeBg:none;',
    `WebGAL:${cleanTitle(title)};`,
    'WebGAL:故事从这里开始。',
    '',
  ].join('\n');
}

/**
 * 初始化标准 WebGAL 工程目录。幂等：只补缺失的目录与文件，不覆盖已有内容。
 * @param runtimeTemplate 可选的预编译 WebGAL 静态运行时目录；存在时复制其顶层内容到工程根目录（跳过它自带的 game/）。
 */
export function initProject(projectDir, { title = 'WebGAL', runtimeTemplate } = {}) {
  projectDir = path.resolve(projectDir);
  const gameDir = path.join(projectDir, 'game');
  mkdirSync(gameDir, { recursive: true });
  const created = [];
  for (const dir of PROJECT_DIRS) {
    const full = path.join(gameDir, dir);
    if (!existsSync(full)) { mkdirSync(full, { recursive: true }); created.push(`game/${dir}/`); }
  }
  const files = { 'game/config.txt': defaultConfig(title), 'game/scene/start.txt': startSceneTemplate(title) };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(projectDir, rel);
    if (existsSync(full)) continue;
    writeFileSync(full, content);
    created.push(rel);
  }
  let runtime = null;
  if (runtimeTemplate) {
    if (!existsSync(runtimeTemplate)) throw new Error(`runtimeTemplate does not exist: ${runtimeTemplate}`);
    for (const entry of readdirSync(runtimeTemplate, { withFileTypes: true })) {
      if (entry.name === 'game') continue;
      cpSync(path.join(runtimeTemplate, entry.name), path.join(projectDir, entry.name), { recursive: true, force: false });
    }
    runtime = path.resolve(runtimeTemplate);
  }
  return { projectDir, created, runtimeTemplate: runtime };
}
