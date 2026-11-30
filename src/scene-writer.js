import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lintScene, normalizeSceneFile } from './linter.js';

/** 把用户给的 scene_file 归一为 game/scene 下的安全相对路径；拒绝绝对路径与 ..。 */
export function resolveScenePath(projectDir, sceneFile) {
  const rel = normalizeSceneFile(sceneFile).replace(/\/+$/, '');
  if (rel === '' || !/\.txt$/i.test(rel) || path.isAbsolute(sceneFile) || rel.split('/').includes('..')) {
    throw new Error(`Invalid scene file "${sceneFile}": expected a .txt path under game/scene.`);
  }
  return { rel, full: path.join(projectDir, 'game', 'scene', rel) };
}

/** 写入 game/scene/<scene_file> 后自动 lint 该文件，返回写入状态与校验结果。 */
export function writeScene(projectDir, sceneFile, content) {
  const { rel, full } = resolveScenePath(projectDir, sceneFile);
  const created = !existsSync(full);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
  return { sceneFile: rel, path: full, created, lint: lintScene(projectDir, rel) };
}
