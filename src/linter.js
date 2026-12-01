import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { listFilesRecursive, scanAssetDirs } from './asset-scanner.js';
import { parseScene } from './parser.js';
import { checkSyntax } from './linter-syntax.js';
import { checkAssets, assetRefSites } from './linter-assets.js';
import { checkControlFlow } from './linter-control-flow.js';
import { buildStoryGraph } from './story_graph.js';

const sceneDirOf = projectDir => path.join(projectDir, 'game', 'scene');

/** game/scene 下全部 .txt，/ 分隔、相对路径、排序。 */
export function listSceneFiles(projectDir) {
  return listFilesRecursive(sceneDirOf(projectDir)).filter(file => /\.txt$/i.test(file)).sort();
}

/** 接受 start.txt / scene/start.txt / game/scene/start.txt / 反斜杠，归一为相对 game/scene 的路径。 */
export function normalizeSceneFile(input) {
  return input.replace(/\\/g, '/').replace(/^(game\/)?scene\//, '').replace(/^\.\//, '');
}

/**
 * 对指定或全部 game/scene/*.txt 执行三层检查，返回按文件、行号排序的诊断列表。
 * 指定单个文件时，可达性等工程级分析仍在整个工程上计算，但只返回该文件的诊断。
 */
export function lintScene(projectDir, sceneFile) {
  const sceneDir = sceneDirOf(projectDir);
  if (!existsSync(sceneDir)) throw new Error(`Not a WebGAL project: ${sceneDir} does not exist.`);
  const sceneFiles = listSceneFiles(projectDir);
  const target = sceneFile === undefined ? null : normalizeSceneFile(sceneFile);
  if (target !== null && !sceneFiles.includes(target)) {
    throw new Error(`Scene "${target}" not found under game/scene/. Scenes: ${sceneFiles.join(', ') || '(none)'}`);
  }
  const assets = scanAssetDirs(projectDir);
  const parsed = new Map();
  let diagnostics = [];
  let statements = [];
  for (const file of sceneFiles) {
    const text = readFileSync(path.join(sceneDir, file), 'utf8');
    const parsedScene = parseScene(text).map((s) => ({ ...s, scene: file }));
    parsed.set(file, parsedScene);
    statements.push(...parsedScene);
    diagnostics.push(...checkSyntax(file, text, parsedScene), ...checkAssets(file, parsedScene, assets));
  }
  diagnostics.push(...checkControlFlow(parsed, sceneFiles));
  diagnostics.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  if (target !== null) diagnostics = diagnostics.filter(d => d.file === target);
  const count = severity => diagnostics.filter(d => d.severity === severity).length;
  return {
    projectDir,
    sceneFile: target,
    files: target === null ? sceneFiles : [target],
    diagnostics,
    // 全工程的语句（不受单文件过滤影响，每条带 scene 字段）和资源引用位置：面板显示「n 处引用」并可点开跳行
    statements,
    assetRefs: assetRefSites(statements),
    storyGraph: buildStoryGraph(statements, sceneFiles),
    summary: { files: target === null ? sceneFiles.length : 1, errors: count('error'), warnings: count('warning') },
  };
}
