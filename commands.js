import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { hashText } from './src/hash.js';
import { initProject } from './src/project.js';
import { DEFAULT_PORT } from './src/preview-server.js';
import { resolveRuntimeDir } from './src/runtime.js';
import { writeScene } from './src/scene-writer.js';
import { rewriteAssetReferences } from './src/asset-provider.js';
import { parseScene } from './src/parser.js';
import { refreshStatus } from './src/status.js';
import { readStory, writeStory } from './src/story.js';

/**
 * 面板 → Host 的写入通道：一条 /webgal 命令（dsh-commands），面板用 remote.commands.execute 调用，
 * 不经过模型。所有动作都复用 src/ 里工具也在用的同一批函数，所以面板写入与 Agent 写入走完全相同的校验。
 *
 * 语法：/webgal <json>，rawInput 是一个 JSON 对象，a 选动作：
 *   init    { a, dir, title? }                       同 webgal_init
 *   story   { a, dir, patch, expectedHash? }         同 webgal_story write
 *   write   { a, dir, scene, content, expectedHash? }  同 webgal_write_scene：先落盘再 lint，诊断不阻止写入
 *   asset   { a, dir, kind, name?, overwrite?, replace? }   文件来自 attachments[0]（FileBlock，面板先经 fileUpload 上传）
 *   preview { a, dir, action: 'start'|'stop'|'restart', port? }
 * dir 相对会话工作区。expectedHash 是面板打开文件时的内容指纹（src/hash.js）：文件在此期间被 Agent 改过就拒绝写入，
 * 返回以 "CONFLICT:" 开头的错误，面板据此让用户选择重新加载或强制覆盖。replace 是要同名替换的现有素材路径。
 *
 * 载荷是 JSON 字符串，整段放在 rawInput 里：dsh-commands 的 parseCommand 只匹配 "/名字" 和其后的分隔符，
 * 其余字节原样传给 handler；wire 上 line 是 z.string()，走 WebSocket，帧上限是 ws 默认的 100 MiB。
 * recordInput=false，脚本正文不重复进会话日志。
 */

const conflict = (what, expected, actual) => `CONFLICT: ${what} changed on disk since it was opened (${actual} now, ${expected} when opened). Reload it before saving, or save again without expectedHash to overwrite.`;

/** 读回一个已入附件库的文件（FileAttachmentRef）的全部字节。 */
async function readAttachment(ctx, ref) {
  const store = ctx.get('attachments');
  if (!store) throw new Error('No attachment store is composed, so uploaded files cannot be read.');
  const chunks = [];
  for await (const chunk of store.readFileStream(ref)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const stem = file => path.basename(file).replace(/\.[^.]*$/, '');
const extOf = file => path.extname(file).toLowerCase();

/** 脚本行号（1-based）→ 引擎 sentenceId：解析场景，取第一条 startLine >= line 的语句下标；没有则 0。文件不存在 / 解析失败也回 0。 */
export function sentenceIdAtLine(projectDir, scene, line) {
  if (!line) return 0;
  const full = path.join(projectDir, 'game', 'scene', scene);
  if (!existsSync(full)) return 0;
  const statements = parseScene(readFileSync(full, 'utf8'));
  const index = statements.findIndex(s => s.line >= line);
  return index < 0 ? 0 : index;
}

/**
 * @param deps.ctx 插件上下文（workingDirectory、attachments）
 * @param deps.config 插件配置（runtimeTemplate、runtimeDir）
 * @param deps.preview createPreviewManager() 实例
 * @param deps.assets createAssetService() 实例
 * @returns CommandDefinition 数组，交给 ctx.commands.register
 */
export function createCommands({ ctx, config, preview, assets }) {
  const refresh = root => refreshStatus(root, { preview });
  /** 大纲冲突检测：面板打开时记下 JSON 指纹，保存时不一致就拒绝。 */
  function readStoryOrThrow(root, expectedHash) {
    const current = readStory(root);
    const actual = current.exists ? hashText(JSON.stringify(current.story)) : null;
    if (expectedHash && actual !== null && actual !== expectedHash) throw new Error(conflict('game/story.json', expectedHash, actual));
    return current;
  }
  const actions = {
    init({ title }, root) {
      const { created } = initProject(root, { title, runtimeTemplate: config.runtimeTemplate || undefined });
      refresh(root);
      return `Initialized ${root}. Created: ${created.length ? created.join(', ') : 'nothing new'}`;
    },
    story({ patch, expectedHash }, root) {
      readStoryOrThrow(root, expectedHash);
      writeStory(root, patch);
      const next = readStory(root).story;
      refresh(root);
      return `Story updated: ${next.chapters.length} chapters, ${next.characters.length} characters.`;
    },
    write({ scene, content, expectedHash }, root) {
      const full = path.join(root, 'game', 'scene', scene);
      // 先落盘再 lint：草稿允许带错，诊断只是反馈。唯一拒绝写入的情况是“我打开后 Agent 改过这个文件”
      if (expectedHash && existsSync(full)) {
        const current = hashText(readFileSync(full, 'utf8'));
        if (current !== expectedHash) throw new Error(conflict(`game/scene/${scene}`, expectedHash, current));
      }
      const { sceneFile, lint } = writeScene(root, scene, content);
      refresh(root);
      const summary = lint.diagnostics.length === 0 ? 'no issues' : `${lint.summary.errors} errors, ${lint.summary.warnings} warnings`;
      return `Wrote game/scene/${sceneFile}: ${summary}.`;
    },
    async asset({ kind, name, overwrite, replace, delete: target, cleanup }, root, attachments) {
      if (target) {
        // 删除素材（面板卡片上的垃圾桶）；不需要附件
        await assets.remove(root, { kind, path: target });
        refresh(root);
        return `Deleted game/${target}.`;
      }
      if (Array.isArray(cleanup)) {
        // 批量清理未用素材（面板「清理未用」）：每个路径自带头目录（background/x.jpg），kind 由目录推出来；不需要附件。
        // 一个失败不回滚前面的（文件系统操作，逐个报）；返回成功 / 失败清单
        const done = [];
        const failed = [];
        for (const rel of cleanup) {
          const [dir] = String(rel).split('/');
          try { await assets.remove(root, { kind: dir, path: rel }); done.push(rel); } catch (error) { failed.push(`${rel}: ${error.message}`); }
        }
        refresh(root);
        return `Deleted ${done.length} unused asset${done.length === 1 ? '' : 's'}${done.length ? `: ${done.join(', ')}` : ''}.${failed.length ? ` Failed: ${failed.join('; ')}` : ''}`;
      }
      const block = attachments.find(a => a.type === 'file');
      if (!block) throw new Error('webgal asset needs one uploaded file attachment.');
      const data = await readAttachment(ctx, block.attachment);
      const ext = extOf(block.attachment.name);
      let spec = { kind, name: name ?? stem(block.attachment.name), ext, data, description: block.attachment.name, overwrite };
      if (replace) {
        // 同名替换：路径保持不变，剧本里的引用不会断；后缀不同（占位 .wav → 用户上传 .mp3）时换后缀落盘、删旧文件、改写引用
        const target = path.join(root, 'game', replace);
        if (!existsSync(target)) throw new Error(`Cannot replace game/${replace}: it does not exist.`);
        if (extOf(replace) !== ext) {
          const { from, to } = assets.replaceWithExtension(root, { kind, path: replace, ext, data, description: block.attachment.name });
          const rewritten = rewriteAssetReferences(root, from, to);
          refresh(root);
          return `Replaced game/${from} with game/${to} (placeholder cleared). References updated in: ${rewritten.length ? rewritten.join(', ') : 'nothing'}.`;
        }
        spec = { kind, path: replace, ext, data, description: block.attachment.name, overwrite: true };
      }
      const result = await assets.importFile(root, spec);
      refresh(root);
      const verb = replace ? 'Replaced' : result.created ? 'Imported' : 'Kept existing';
      return `${verb} game/${result.path}${result.created ? '' : ' (set overwrite to replace it)'}. Reference it as: ${result.path}`;
    },
    async preview({ action = 'start', port, scene, line }, root) {
      if (action === 'stop') {
        await preview.stop(root);
        refresh(root);
        return 'Preview stopped.';
      }
      // jump：预览页已经打开着——通过编辑器同步 WebSocket 直接切到 scene 的第 line 行（1-based，缺省 1），不重载、不改 start.txt。
      // 引擎的 sentenceId 是解析后语句列表的下标（注释 / 空行不算），所以用 parseScene 把行号换成第一条 startLine >= line 的语句下标。
      if (action === 'jump') {
        if (!scene) throw new Error('webgal preview jump needs "scene".');
        const state = await preview.start(root, port ?? DEFAULT_PORT, { runtimeDir: resolveRuntimeDir(config.runtimeDir)?.dir ?? null, runtimeVersion: resolveRuntimeDir(config.runtimeDir)?.version ?? null });
        const sentenceId = sentenceIdAtLine(root, scene, line);
        preview.jump(root, scene, sentenceId);
        refresh(root);
        return `Jumped to ${scene}${line ? ` line ${line}` : ''}${state.syncConnected ? '' : ' (will apply once the preview page connects)'}.`;
      }
      if (action === 'restart') await preview.stop(root);
      const runtime = resolveRuntimeDir(config.runtimeDir);
      // scene：钉住开场场景——预览服务对 start.txt 的请求改回 changeScene:<scene>;；不带 scene 的一切 start 都从头开始
      const state = await preview.start(root, port ?? DEFAULT_PORT, { runtimeDir: runtime?.dir ?? null, runtimeVersion: runtime?.version ?? null, startScene: scene ?? null });
      refresh(root);
      return `Preview running at ${state.url} (WebGAL ${runtime ? runtime.version : 'runtime not installed: project files only'})${state.startScene ? `, starting from ${state.startScene}` : ''}.`;
    },
  };

  return [{
    name: 'webgal',
    description: 'WebGAL panel actions: {"a":"init|story|write|asset|preview","dir":"<project>"}',
    input: { hint: '<json>', attachments: true },
    recordInput: false,
    async handler({ agent, rawInput, attachments, signal }) {
      try {
        const req = JSON.parse(rawInput);
        const run = actions[req?.a];
        if (!run) throw new Error(`Unknown webgal action "${req?.a}"`);
        if (typeof req.dir !== 'string') throw new Error('webgal needs "dir": the project directory relative to the session workspace.');
        if (req.a !== 'asset' && attachments.length > 0) throw new Error(`webgal ${req.a} does not use attachments.`);
        const root = path.resolve(await ctx.workingDirectory.ensure(agent, signal), req.dir);
        return { kind: 'success', text: await run(req, root, attachments) };
      } catch (error) {
        return { kind: 'error', text: error.message };
      }
    },
  }];
}
