import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { scanAssetDirs } from './asset-scanner.js';
import { lintScene } from './linter.js';
import { readStory } from './story.js';

/** 面板读取的状态快照，放在工程根目录；每次工具执行后刷新。 */
export const STATUS_FILE = '.webgal-status.json';

/**
 * 收集工程当前状态并写入 .webgal-status.json：大纲、场景列表、资源计数、完整 lint 结果。
 * 工程不是 WebGAL 工程（缺 game/scene）时返回 null 且不写文件。
 */
export function refreshStatus(projectDir, extra = {}) {
  projectDir = path.resolve(projectDir);
  let lint;
  try {
    lint = lintScene(projectDir);
  } catch {
    return null;
  }
  const { exists, story } = readStory(projectDir);
  const assets = scanAssetDirs(projectDir);
  const status = {
    projectDir,
    title: story.title || path.basename(projectDir),
    story,
    hasStory: exists,
    scenes: lint.files,
    assets: Object.fromEntries(Object.entries(assets).filter(([, files]) => files.length > 0).map(([dir, files]) => [dir, files.length])),
    diagnostics: lint.diagnostics,
    summary: lint.summary,
    ...extra,
  };
  writeFileSync(path.join(projectDir, STATUS_FILE), JSON.stringify(status, null, 2) + '\n');
  return status;
}
