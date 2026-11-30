import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { scanAssetDirs } from './asset-scanner.js';
import { lintScene } from './linter.js';
import { readGameName } from './project.js';
import { readStory } from './story.js';

/** 面板读取的状态快照，放在工程根目录；每次工具执行后刷新。 */
export const STATUS_FILE = '.webgal-status.json';

/** 快照里保留的诊断条数上限；summary 始终是全量计数，面板按 summary 显示、按 diagnostics 列前几条。 */
export const MAX_DIAGNOSTICS = 200;

/**
 * 收集工程当前状态并写入 .webgal-status.json：大纲、场景列表、各资源目录的文件名、lint 结果。
 * preview 字段从 preview.status(root) 取真值，所以不会被后续工具调用抹掉。
 * 工程不是 WebGAL 工程（缺 game/scene）时返回 null 且不写文件。
 */
export function refreshStatus(projectDir, { preview } = {}) {
  projectDir = path.resolve(projectDir);
  let lint;
  try {
    lint = lintScene(projectDir);
  } catch {
    return null;
  }
  const { exists, story } = readStory(projectDir);
  const assets = scanAssetDirs(projectDir);
  const previewState = preview?.status(projectDir);
  const status = {
    projectDir,
    title: story.title || readGameName(projectDir) || path.basename(projectDir),
    story,
    hasStory: exists,
    scenes: lint.files,
    assets: Object.fromEntries(Object.entries(assets).filter(([, files]) => files.length > 0)),
    diagnostics: lint.diagnostics.slice(0, MAX_DIAGNOSTICS),
    diagnosticsTruncated: Math.max(0, lint.diagnostics.length - MAX_DIAGNOSTICS),
    summary: lint.summary,
    preview: previewState?.running ? previewState.url : null,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(projectDir, STATUS_FILE), JSON.stringify(status, null, 2) + '\n');
  return status;
}

/** 读回快照；不存在返回 null。给测试和面板侧的契约文档用。 */
export function readStatus(projectDir) {
  const file = path.join(projectDir, STATUS_FILE);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}
