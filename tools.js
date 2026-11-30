import path from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { listAssets } from './src/asset-scanner.js';
import { lintScene } from './src/linter.js';
import { initProject } from './src/project.js';
import { DEFAULT_PORT } from './src/preview-server.js';
import { writeScene } from './src/scene-writer.js';

/** 渲染到模型面前的诊断/资源条目上限；完整值仍在规范化输出里。 */
const MAX_RENDERED = 200;
const MAX_ASSETS_PER_DIR = 50;

const PROJECT_DIR = {
  type: 'string', required: true,
  description: 'WebGAL project root: the directory that holds game/. Relative paths resolve against the session working directory.',
};

const DIAGNOSTIC = {
  type: 'object', additionalProperties: false,
  properties: {
    file: { type: 'string', required: true },
    line: { type: 'integer', required: true },
    severity: { type: 'string', required: true, enum: ['error', 'warning'] },
    code: { type: 'string', required: true },
    message: { type: 'string', required: true },
  },
};

const LINT_OUTPUT = {
  schema: {
    type: 'object', additionalProperties: false,
    properties: {
      files: { type: 'array', required: true, items: { type: 'string' } },
      errors: { type: 'integer', required: true },
      warnings: { type: 'integer', required: true },
      diagnostics: { type: 'array', required: true, items: DIAGNOSTIC },
    },
  },
  render: (_args, value) => [{ type: 'text', text: renderLint(value) }],
};

function renderLint(lint) {
  if (lint.diagnostics.length === 0) return `No issues found in ${lint.files.length} scene file(s).`;
  const lines = lint.diagnostics.slice(0, MAX_RENDERED).map(d => `${d.file}:${d.line} ${d.severity} ${d.code}: ${d.message}`);
  if (lint.diagnostics.length > MAX_RENDERED) lines.push(`(+${lint.diagnostics.length - MAX_RENDERED} more not shown)`);
  return lines.join('\n');
}

function renderAssets(assets) {
  if (assets.length === 0) return 'No files found under game/. Add resources before referencing them.';
  const byDir = new Map();
  for (const asset of assets) {
    if (!byDir.has(asset.dir)) byDir.set(asset.dir, []);
    byDir.get(asset.dir).push(asset);
  }
  const lines = [];
  for (const [dir, items] of byDir) {
    lines.push(`${dir}/ (${items.length})`);
    for (const asset of items.slice(0, MAX_ASSETS_PER_DIR)) {
      lines.push(`  ${asset.path}${asset.meta ? ` — ${truncate(JSON.stringify(asset.meta), 120)}` : ''}`);
    }
    if (items.length > MAX_ASSETS_PER_DIR) lines.push(`  (+${items.length - MAX_ASSETS_PER_DIR} more)`);
  }
  return lines.join('\n');
}

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * 五个 WebGAL 工具的定义。核心逻辑都在 src/ 的纯函数里，这里只负责参数校验、工作目录解析和输出渲染。
 * @param deps.ctx 插件上下文（tools、workingDirectory）
 * @param deps.config 插件配置（runtimeTemplate）
 * @param deps.preview createPreviewManager() 实例
 */
export function createTools({ ctx, config, preview }) {
  const sessionCwd = exec => (exec.agent ? ctx.workingDirectory.ensure(exec.agent, exec.signal) : process.cwd());
  const projectRoot = async (dir, exec) => path.resolve(await sessionCwd(exec), dir);
  const lintValue = lint => ({ files: lint.files, errors: lint.summary.errors, warnings: lint.summary.warnings, diagnostics: lint.diagnostics });

  return [
    defineTool({
      name: 'webgal_init',
      description: 'Create the WebGAL visual novel project layout at a directory: game/config.txt, game/scene/start.txt, '
        + 'game/background, game/figure, game/bgm and game/vocal. Existing files are never overwritten, so calling it again is safe. '
        + 'If a runtime template is configured, its prebuilt WebGAL shell is copied into the project root for preview.',
      parameters: {
        project_dir: PROJECT_DIR,
        title: { type: 'string', description: 'Game title written to Game_name in game/config.txt. Defaults to "WebGAL".' },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            project_dir: { type: 'string', required: true },
            created: { type: 'array', required: true, items: { type: 'string' } },
            runtime_template: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: `Initialized ${value.project_dir}\nCreated: ${value.created.length ? value.created.join(', ') : 'nothing (already present)'}`
            + `\nRuntime shell: ${value.runtime_template ?? 'none (configure the plugin runtimeTemplate to mount a prebuilt WebGAL runtime)'}`,
        }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        const { created, runtimeTemplate } = initProject(root, { title: args.title, runtimeTemplate: config.runtimeTemplate || undefined });
        return { project_dir: root, created, runtime_template: runtimeTemplate };
      },
    }),

    defineTool({
      name: 'webgal_list_assets',
      description: 'List the files that really exist under a WebGAL project\'s game/ subdirectories (background, figure, bgm, vocal, scene, …) '
        + 'so scripts only reference real assets. Entries of an optional assets_meta.json in the project root are attached as meta.',
      parameters: { project_dir: PROJECT_DIR },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            assets: {
              type: 'array', required: true,
              items: { type: 'object', additionalProperties: false, properties: { dir: { type: 'string', required: true }, path: { type: 'string', required: true }, meta: { type: 'json' } } },
            },
          },
        },
        render: (_args, value) => [{ type: 'text', text: renderAssets(value.assets) }],
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        return listAssets(await projectRoot(args.project_dir, exec));
      },
    }),

    defineTool({
      name: 'webgal_lint_scene',
      description: 'Run deterministic static checks on WebGAL scene scripts and report every issue with file and line: '
        + 'syntax (Markdown residue, malformed commands), asset references (ASSET_NOT_FOUND), and control flow '
        + '(missing scene targets, undefined labels, orphan scenes). Run it after writing scripts and fix errors before previewing.',
      parameters: {
        project_dir: PROJECT_DIR,
        scene_file: { type: 'string', description: 'One scene under game/scene, for example start.txt or chapter1/intro.txt. Omit to lint every scene.' },
      },
      output: LINT_OUTPUT,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        return lintValue(lintScene(await projectRoot(args.project_dir, exec), args.scene_file));
      },
    }),

    defineTool({
      name: 'webgal_write_scene',
      description: 'Write a WebGAL scene script to game/scene/<scene_file> and lint it in the same call. '
        + 'The result says whether the file was created or overwritten and lists every diagnostic, so a broken script is visible immediately.',
      parameters: {
        project_dir: PROJECT_DIR,
        scene_file: { type: 'string', required: true, description: 'Target file under game/scene ending in .txt; subdirectories are created.' },
        content: { type: 'string', required: true, description: 'Full WebGAL script text: one statement per line, each ending with ";".' },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            scene_file: { type: 'string', required: true },
            created: { type: 'boolean', required: true },
            lint: LINT_OUTPUT.schema,
          },
        },
        render: (_args, value) => [{ type: 'text', text: `${value.created ? 'Created' : 'Overwrote'} game/scene/${value.scene_file}\n${renderLint(value.lint)}` }],
      },
      async execute(args, exec) {
        const { sceneFile, created, lint } = writeScene(await projectRoot(args.project_dir, exec), args.scene_file, args.content);
        return { scene_file: sceneFile, created, lint: lintValue(lint) };
      },
    }),

    defineTool({
      name: 'webgal_preview',
      description: 'Serve a WebGAL project directory over a local static HTTP server for browser preview. '
        + 'The project root should hold the prebuilt WebGAL runtime (index.html) next to game/.',
      parameters: {
        project_dir: PROJECT_DIR,
        action: { type: 'string', required: true, enum: ['start', 'stop', 'status'], description: 'start launches the server or returns the running one; stop shuts it down; status reports whether it is running.' },
        port: { type: 'integer', description: `Port for start; 0 picks a free port. Defaults to ${DEFAULT_PORT}.` },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: { running: { type: 'boolean', required: true }, url: { type: 'string' }, port: { type: 'integer' } },
        },
        render: (_args, value) => [{ type: 'text', text: value.running ? `Preview running at ${value.url} (port ${value.port})` : 'Preview is not running.' }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        if (args.action === 'stop') return preview.stop(root);
        if (args.action === 'status') return preview.status(root);
        return preview.start(root, args.port ?? DEFAULT_PORT);
      },
    }),
  ];
}
