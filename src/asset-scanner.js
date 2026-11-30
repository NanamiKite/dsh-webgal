import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** WebGAL 标准 game/ 子目录（docs.openwebgal.com/en/resources.html）。 */
export const ASSET_DIRS = ['animation', 'background', 'bgm', 'figure', 'scene', 'tex', 'video', 'vocal'];

/** 递归列出 dir 下所有普通文件，返回以 / 分隔、相对 dir 的路径。目录不存在时返回空数组。 */
export function listFilesRecursive(dir, base = dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFilesRecursive(full, base));
    else if (entry.isFile()) files.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return files;
}

/** 扫描 game/ 下每个资源目录，返回 { <dir>: [排序后的相对路径] }。linter 用它做精确字符串匹配，保证跨平台确定性。 */
export function scanAssetDirs(projectDir) {
  const result = {};
  for (const dir of ASSET_DIRS) result[dir] = listFilesRecursive(path.join(projectDir, 'game', dir)).sort();
  return result;
}

/**
 * 列出工程全部资源：{ assets: [{ dir, path, meta? }] }。若根目录存在可选的 assets_meta.json
 * （{ "<目录>/<相对路径>": { ...语义元数据 } }），把对应条目挂到 meta 上。
 */
export function listAssets(projectDir) {
  const dirs = scanAssetDirs(projectDir);
  const metaPath = path.join(projectDir, 'assets_meta.json');
  const meta = existsSync(metaPath) ? readAssetsMeta(metaPath) : {};
  const assets = [];
  for (const [dir, files] of Object.entries(dirs)) {
    for (const file of files) {
      const entry = { dir, path: file };
      if (meta[`${dir}/${file}`] !== undefined) entry.meta = meta[`${dir}/${file}`];
      assets.push(entry);
    }
  }
  return { assets };
}

function readAssetsMeta(metaPath) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(metaPath, 'utf8'));
  } catch (error) {
    throw new Error(`assets_meta.json is not valid JSON: ${error.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('assets_meta.json must be an object keyed by "<dir>/<path>"');
  }
  return parsed;
}
