import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { listAssets, scanAssetDirs } from './asset-scanner.js';
import { hashText } from './hash.js';
import { lintScene } from './linter.js';
import { readGameName } from './project.js';
import { readStory } from './story.js';
import { buildStoryGraph } from './story_graph.js';

/** 面板读取的状态快照，放在工程根目录；每次工具或 /webgal 命令执行后刷新。 */
export const STATUS_FILE = '.webgal-status.json';

/** 快照里保留的诊断条数上限；summary 始终是全量计数，面板按 summary 显示、按 diagnostics 列前几条。 */
export const MAX_DIAGNOSTICS = 200;

/**
 * 收集工程当前状态并写入 .webgal-status.json：大纲、场景列表与内容指纹、资源文件名与来源、lint 结果。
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
  // 每个脚本读一次：指纹（面板判断“我打开/编辑期间 Agent 是否改过文件”）+ 行数（空文件为 0，面板显示「n 行」/「空」）
  const sceneHashes = {};
  const sceneLines = {};
  for (const scene of lint.files) {
    const text = readFileSync(path.join(projectDir, 'game', 'scene', scene), 'utf8');
    sceneHashes[scene] = hashText(text);
    sceneLines[scene] = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
  }
  const status = {
    projectDir,
    title: story.title || readGameName(projectDir) || path.basename(projectDir),
    story,
    hasStory: exists,
    storyHash: exists ? hashText(JSON.stringify(story)) : null,
    scenes: lint.files,
    sceneHashes,
    sceneLines,
    assets: Object.fromEntries(Object.entries(assets).filter(([, files]) => files.length > 0)),
    // 每个素材文件的 mtime（ISO）：面板给缩略图 / 音频 URL 附 ?v=<mtime>，替换后浏览器不会继续用旧缓存
    assetMtimes: Object.fromEntries(Object.entries(assets).flatMap(([dir, files]) => files.map((file) => [`${dir}/${file}`, new Date(statSync(path.join(projectDir, 'game', dir, file)).mtimeMs).toISOString()]))),
    // 资源来源（assets_meta.json 的 source）：占位素材卡片可被拖放替换
    assetSources: Object.fromEntries(listAssets(projectDir).assets.flatMap((a) => (a.meta?.source ? [[`${a.dir}/${a.path}`, a.meta.source]] : []))),
    // assets_meta.json 的描述，面板在条目第二行显示
    assetDescriptions: Object.fromEntries(listAssets(projectDir).assets.flatMap((a) => (a.meta?.description ? [[`${a.dir}/${a.path}`, a.meta.description]] : []))),
    // 每个资源被哪些语句引用：{ "<dir>/<file>": [{ scene, line }] }（与 linter 同一套 ASSET_COMMANDS 规则）：
    // 面板显示「n 处引用 / 未使用」，点击跳到对应场景行，清理未用素材时按长度为 0 判定
    assetRefs: lint.assetRefs,
    // 只读剧情分支图（节点 / 边 / 分层坐标 / 路线色 / 连线控制点 / 断链），Host 算好下发，浏览器半侧不重复实现；
    // 必须带上 story.json：章节的中文标题与大纲声明的分支只在快照这一层拿得到
    storyGraph: buildStoryGraph(lint.statements, lint.sceneFiles, story),
    diagnostics: lint.diagnostics.slice(0, MAX_DIAGNOSTICS),
    diagnosticsTruncated: Math.max(0, lint.diagnostics.length - MAX_DIAGNOSTICS),
    summary: lint.summary,
    preview: previewState?.running ? previewState.url : null,
    previewRuntime: previewState?.running ? previewState.runtime ?? null : null,
    // 「从此幕试玩」钉住的开场场景（预览服务对 start.txt 的请求改回 changeScene），null 表示从头开始；syncConnected：预览页是否已通过编辑器同步连上
    previewScene: previewState?.running ? previewState.startScene ?? null : null,
    previewSync: previewState?.running ? previewState.syncConnected > 0 : false,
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
