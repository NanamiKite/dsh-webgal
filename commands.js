import path from 'node:path';
import { initProject } from './src/project.js';
import { DEFAULT_PORT } from './src/preview-server.js';
import { resolveRuntimeDir } from './src/runtime.js';
import { writeScene } from './src/scene-writer.js';
import { refreshStatus } from './src/status.js';
import { writeStory } from './src/story.js';

/**
 * 面板 → Host 的写入通道：一条 /webgal 命令（dsh-commands），面板用 remote.commands.execute 调用，
 * 不经过模型。所有动作都复用 src/ 里工具也在用的同一批函数，所以面板写入与 Agent 写入走完全相同的校验。
 *
 * 语法：/webgal <json>，rawInput 是一个 JSON 对象，a 选动作：
 *   init    { a, dir, title? }                       同 webgal_init
 *   story   { a, dir, patch }                        同 webgal_story write
 *   write   { a, dir, scene, content }               同 webgal_write_scene
 *   asset   { a, dir, kind, name?, overwrite? }      文件来自 attachments[0]（FileBlock，面板先经 fileUpload 上传）
 *   preview { a, dir, action: 'start'|'stop'|'restart', port? }
 * dir 相对会话工作区。recordInput=false：脚本正文不重复进会话日志。
 */

/** 读回一个已入附件库的文件（FileAttachmentRef）的全部字节。 */
async function readAttachment(ctx, ref) {
  const store = ctx.get('attachments');
  if (!store) throw new Error('No attachment store is composed, so uploaded files cannot be read.');
  const chunks = [];
  for await (const chunk of store.readFileStream(ref)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const stem = file => path.basename(file).replace(/\.[^.]*$/, '');
const extOf = file => path.extname(file);

/**
 * @param deps.ctx 插件上下文（workingDirectory、attachments）
 * @param deps.config 插件配置（runtimeTemplate、runtimeDir）
 * @param deps.preview createPreviewManager() 实例
 * @param deps.assets createAssetService() 实例
 * @returns CommandDefinition 数组，交给 ctx.commands.register
 */
export function createCommands({ ctx, config, preview, assets }) {
  const refresh = root => refreshStatus(root, { preview });
  const actions = {
    init({ title }, root) {
      const { created } = initProject(root, { title, runtimeTemplate: config.runtimeTemplate || undefined });
      refresh(root);
      return `Initialized ${root}. Created: ${created.length ? created.join(', ') : 'nothing new'}`;
    },
    story({ patch }, root) {
      const story = writeStory(root, patch);
      refresh(root);
      return `Story updated: ${story.chapters.length} chapters, ${story.characters.length} characters.`;
    },
    write({ scene, content }, root) {
      const { sceneFile, lint } = writeScene(root, scene, content);
      refresh(root);
      const summary = lint.diagnostics.length === 0 ? 'no issues' : `${lint.summary.errors} errors, ${lint.summary.warnings} warnings`;
      return `Wrote game/scene/${sceneFile}: ${summary}.`;
    },
    async asset({ kind, name, overwrite }, root, attachments) {
      const block = attachments.find(a => a.type === 'file');
      if (!block) throw new Error('webgal asset needs one uploaded file attachment.');
      const data = await readAttachment(ctx, block.attachment);
      const result = await assets.importFile(root, { kind, name: name ?? stem(block.attachment.name), ext: extOf(block.attachment.name), data, description: block.attachment.name, overwrite });
      refresh(root);
      return `${result.created ? 'Imported' : 'Kept existing'} game/${result.path}${result.created ? '' : ' (set overwrite to replace it)'}. Reference it as: ${result.path}`;
    },
    async preview({ action = 'start', port }, root) {
      if (action === 'stop') {
        await preview.stop(root);
        refresh(root);
        return 'Preview stopped.';
      }
      if (action === 'restart') await preview.stop(root);
      const runtime = resolveRuntimeDir(config.runtimeDir);
      const state = await preview.start(root, port ?? DEFAULT_PORT, { runtimeDir: runtime?.dir ?? null });
      refresh(root);
      return `Preview running at ${state.url} (WebGAL ${runtime ? runtime.version : 'runtime not installed: project files only'}).`;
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
