import path from 'node:path';
import { ArgsError, validateArgs } from './src/args.js';
import { listAssets } from './src/asset-scanner.js';
import { lintScene } from './src/linter.js';
import { initProject } from './src/project.js';
import { DEFAULT_PORT } from './src/preview-server.js';
import { writeScene } from './src/scene-writer.js';
import { installRuntime, listRuntimes, resolveRuntimeDir } from './src/runtime.js';
import { refreshStatus } from './src/status.js';
import { STORY_FILE, readStory, renderStory, writeStory } from './src/story.js';
import { MOOD_NAMES } from './src/placeholder.js';

/**
 * 不 import 任何 @deepseek-ai/* 包：链接安装的本地 bundle 从自身目录解析裸包名，找不到 DSH 安装目录里的包。
 * 这里按 ctx.tools.register 接受的 ToolDefinition 形状直接构造，参数校验由 src/args.js 承担。
 */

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
    file: { type: 'string' },
    line: { type: 'integer' },
    severity: { type: 'string', enum: ['error', 'warning'] },
    code: { type: 'string' },
    message: { type: 'string' },
  },
  required: ['file', 'line', 'severity', 'code', 'message'],
};

const LINT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    files: { type: 'array', items: { type: 'string' } },
    errors: { type: 'integer' },
    warnings: { type: 'integer' },
    diagnostics: { type: 'array', items: DIAGNOSTIC },
  },
  required: ['files', 'errors', 'warnings', 'diagnostics'],
};

const lintRender = (_args, lint) => [{ type: 'text', text: renderLint(lint) }];
const lintValue = lint => ({ files: lint.files, errors: lint.summary.errors, warnings: lint.summary.warnings, diagnostics: lint.diagnostics });

const STORY_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    title: { type: 'string' },
    premise: { type: 'string' },
    notes: { type: 'string' },
    characters: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, figure: { type: 'string' } }, required: ['id'] } },
    chapters: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, scene: { type: 'string' }, summary: { type: 'string' }, branches: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, to: { type: 'string' } }, required: ['to'] } } }, required: ['id'] } },
  },
  required: ['title', 'premise', 'notes', 'characters', 'chapters'],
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

/** 参数用 `required: true` 标注必填，编译成原生 JSON Schema 的对象级 required 数组。 */
function compileParameters(spec) {
  const properties = {};
  const required = [];
  for (const [key, { required: isRequired, ...node }] of Object.entries(spec)) {
    properties[key] = node;
    if (isRequired === true) required.push(key);
  }
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}) };
}

/** 构造 ToolDefinition：执行前先按 parameters 校验参数。 */
function tool({ name, description, parameters, output, execute, concurrencySafe = false }) {
  const schema = compileParameters(parameters);
  const valid = args => validateArgs(schema, args).length === 0;
  return {
    name,
    description,
    parameters: schema,
    output: { schema: output.schema, render: output.render },
    isConcurrencySafe: args => concurrencySafe && valid(args),
    async execute(args, exec) {
      const violations = validateArgs(schema, args);
      if (violations.length > 0) throw new ArgsError(violations);
      return execute(args, exec);
    },
  };
}

/**
 * 七个 WebGAL 工具的定义。核心逻辑都在 src/ 的纯函数里，这里只负责参数校验、工作目录解析和输出渲染。
 * @param deps.ctx 插件上下文（tools、workingDirectory）
 * @param deps.config 插件配置（runtimeTemplate）
 * @param deps.preview createPreviewManager() 实例
 * @param deps.assets createAssetService() 实例
 */
export function createTools({ ctx, config, preview, assets }) {
  const sessionCwd = exec => (exec.agent ? ctx.workingDirectory.ensure(exec.agent, exec.signal) : process.cwd());
  const projectRoot = async (dir, exec) => path.resolve(await sessionCwd(exec), dir);
  /** 工具改完工程后刷新面板快照；预览状态由 refreshStatus 从 preview manager 取真值，非工程目录静默跳过。 */
  const refresh = root => refreshStatus(root, { preview });
  const withStatus = async (root, run) => {
    const result = await run();
    refresh(root);
    return result;
  };

  return [
    tool({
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
            project_dir: { type: 'string' },
            created: { type: 'array', items: { type: 'string' } },
            runtime_template: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          },
          required: ['project_dir', 'created', 'runtime_template'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `Initialized ${value.project_dir}\nCreated: ${value.created.length ? value.created.join(', ') : 'nothing (already present)'}`
            + `\nRuntime shell: ${value.runtime_template ?? 'none (configure the plugin runtimeTemplate to mount a prebuilt WebGAL runtime)'}`,
        }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        return withStatus(root, () => {
          const { created, runtimeTemplate } = initProject(root, { title: args.title, runtimeTemplate: config.runtimeTemplate || undefined });
          return { project_dir: root, created, runtime_template: runtimeTemplate };
        });
      },
    }),

    tool({
      name: 'webgal_list_assets',
      description: 'List the files that really exist under a WebGAL project\'s game/ subdirectories (background, figure, bgm, vocal, scene, …) '
        + 'so scripts only reference real assets. Entries of an optional assets_meta.json in the project root are attached as meta.',
      parameters: { project_dir: PROJECT_DIR },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            assets: {
              type: 'array',
              items: {
                type: 'object', additionalProperties: false,
                properties: { dir: { type: 'string' }, path: { type: 'string' }, meta: {} },
                required: ['dir', 'path'],
              },
            },
          },
          required: ['assets'],
        },
        render: (_args, value) => [{ type: 'text', text: renderAssets(value.assets) }],
      },
      concurrencySafe: true,
      async execute(args, exec) {
        return listAssets(await projectRoot(args.project_dir, exec));
      },
    }),

    tool({
      name: 'webgal_lint_scene',
      description: 'Run deterministic static checks on WebGAL scene scripts and report every issue with file and line: '
        + 'syntax (Markdown residue, malformed commands), asset references (ASSET_NOT_FOUND), and control flow '
        + '(missing scene targets, undefined labels, orphan scenes). Run it after writing scripts and fix errors before previewing.',
      parameters: {
        project_dir: PROJECT_DIR,
        scene_file: { type: 'string', description: 'One scene under game/scene, for example start.txt or chapter1/intro.txt. Omit to lint every scene.' },
      },
      output: { schema: LINT_SCHEMA, render: lintRender },
      concurrencySafe: true,
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        // lint 只读，但用户常在面板上看结果，顺手刷新快照让面板与 Agent 看到同一份诊断
        return withStatus(root, () => lintValue(lintScene(root, args.scene_file)));
      },
    }),

    tool({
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
          properties: { scene_file: { type: 'string' }, created: { type: 'boolean' }, lint: LINT_SCHEMA },
          required: ['scene_file', 'created', 'lint'],
        },
        render: (_args, value) => [{ type: 'text', text: `${value.created ? 'Created' : 'Overwrote'} game/scene/${value.scene_file}\n${renderLint(value.lint)}` }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        return withStatus(root, () => {
          const { sceneFile, created, lint } = writeScene(root, args.scene_file, args.content);
          return { scene_file: sceneFile, created, lint: lintValue(lint) };
        });
      },
    }),

    tool({
      name: 'webgal_preview',
      description: 'Serve a WebGAL project over a local static HTTP server for browser preview. '
        + 'If a WebGAL runtime is installed (webgal_runtime_install), the engine is merged with the project so the browser shows the actual game; otherwise only the project files are served.',
      parameters: {
        project_dir: PROJECT_DIR,
        action: { type: 'string', required: true, enum: ['start', 'stop', 'status', 'jump'], description: 'start launches the server or returns the running one; stop shuts it down; status reports whether it is running; jump switches an open preview page to a scene over the editor-sync WebSocket.' },
        port: { type: 'integer', description: `Port for start; 0 picks a free port. Defaults to ${DEFAULT_PORT}.` },
        runtime: { type: 'string', description: 'Installed runtime version to serve with, for example 4.6.7. Defaults to the newest installed.' },
        scene: { type: 'string', description: 'Scene file, for example chapter2.txt. With start: the server answers requests for start.txt with changeScene:<scene>; until the next start without scene. With jump: the open preview page switches to it at once (queued until the page connects). The file on disk is never modified.' },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: { running: { type: 'boolean' }, url: { type: 'string' }, port: { type: 'integer' }, runtime: { type: 'string' }, scene: { type: 'string' } },
          required: ['running'],
        },
        render: (_args, value) => [{ type: 'text', text: value.running ? `Preview running at ${value.url} (port ${value.port}${value.runtime ? `, WebGAL ${value.runtime}` : ', no runtime installed: project files only'}${value.scene ? `, starting from ${value.scene}` : ''})` : 'Preview is not running.' }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        const runtime = resolveRuntimeDir(config.runtimeDir, args.runtime);
        const opts = { runtimeDir: runtime?.dir ?? null, runtimeVersion: runtime?.version ?? null };
        let result;
        if (args.action === 'stop') result = await preview.stop(root);
        else if (args.action === 'status') result = preview.status(root);
        else if (args.action === 'jump') {
          await preview.start(root, args.port ?? DEFAULT_PORT, { ...opts, startScene: null });
          result = preview.jump(root, args.scene, 0);
        } else result = await preview.start(root, args.port ?? DEFAULT_PORT, { ...opts, startScene: args.scene ?? null });
        refresh(root);
        const scene = result.startScene ?? (args.action === 'jump' ? args.scene : undefined);
        return { running: result.running, ...(result.url ? { url: result.url, port: result.port } : {}), ...(runtime ? { runtime: runtime.version } : {}), ...(scene ? { scene } : {}) };
      },
    }),

    tool({
      name: 'webgal_story',
      description: 'Read or update the story outline in game/story.json: title, premise, characters, chapters with scene files and branches, and notes. '
        + 'Read it before writing a scene so the plot stays consistent across sessions; write it after planning or when the outline changes. '
        + 'Chapter ids must be unique and branches must point at existing chapter ids.',
      parameters: {
        project_dir: PROJECT_DIR,
        action: { type: 'string', required: true, enum: ['read', 'write'], description: 'read returns the outline as text; write merges the patch into game/story.json.' },
        patch: {
          type: 'object',
          description: 'Fields to merge for write. Top-level keys: title, premise, notes (strings); characters ([{ id, name?, role?, figure? }]); chapters ([{ id, title?, scene?, summary?, branches?: [{ label?, to }] }]). Arrays replace the previous value.',
          properties: {
            title: { type: 'string' },
            premise: { type: 'string' },
            notes: { type: 'string' },
            characters: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' }, figure: { type: 'string' } }, required: ['id'] } },
            chapters: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, scene: { type: 'string' }, summary: { type: 'string' }, branches: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, to: { type: 'string' } }, required: ['to'] } } }, required: ['id'] } },
          },
          additionalProperties: false,
        },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: { action: { type: 'string' }, exists: { type: 'boolean' }, file: { type: 'string' }, outline: { type: 'string' }, story: STORY_SCHEMA },
          required: ['action', 'exists', 'file', 'outline'],
        },
        render: (_args, value) => [{ type: 'text', text: value.outline || `${value.file} does not exist yet; call webgal_story with action "write" to create it.` }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        if (args.action === 'read') {
          const { exists, story, file } = readStory(root);
          return { action: 'read', exists, file: path.relative(root, file).split(path.sep).join('/'), outline: renderStory(story), ...(exists ? { story } : {}) };
        }
        return withStatus(root, () => {
          const story = writeStory(root, args.patch);
          return { action: 'write', exists: true, file: STORY_FILE, outline: renderStory(story), story };
        });
      },
    }),

    tool({
      name: 'webgal_asset',
      description: `Create a game asset and register it so scripts can reference it. Writes game/<dir>/<name>.<ext> and records description and source in assets_meta.json. `
        + `Kinds: background (PNG), figure (PNG with alpha), bgm, vocal (WAV). The default provider makes procedural placeholders: gradient backgrounds by mood, silhouette figures, silent audio. `
        + `Use it after webgal_lint_scene reports ASSET_NOT_FOUND, then reference the returned path from the script.`
        + ` Available moods: ${MOOD_NAMES.join(', ')}.`,
      parameters: {
        project_dir: PROJECT_DIR,
        kind: { type: 'string', required: true, enum: ['background', 'figure', 'bgm', 'vocal'], description: 'Asset kind; decides the game/ subdirectory and file format.' },
        name: { type: 'string', required: true, description: 'File base name. Lowercased and slugified; becomes <dir>/<name>.<ext>. Use the same name the script references.' },
        description: { type: 'string', description: 'What the asset depicts or conveys; stored in assets_meta.json and used to pick the mood for backgrounds.' },
        mood: { type: 'string', enum: MOOD_NAMES, description: 'Background mood preset. Overrides the guess from description.' },
        color: { type: 'string', description: 'Figure colour as #rrggbb. Defaults to a palette pick derived from the name.' },
        overwrite: { type: 'boolean', description: 'Replace an existing file with the same name. Default false: an existing file is kept and its metadata returned.' },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            path: { type: 'string' }, kind: { type: 'string' }, provider: { type: 'string' }, created: { type: 'boolean' },
            meta: { type: 'object', properties: { description: { type: 'string' }, source: { type: 'string' }, mood: { type: 'string' }, palette: { type: 'array', items: { type: 'string' } }, color: { type: 'string' }, silent: { type: 'boolean' } } },
            providers: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, kinds: { type: 'array', items: { type: 'string' } } }, required: ['id', 'kinds'] } },
          },
          required: ['path', 'kind', 'provider', 'created', 'providers'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: `${value.created ? 'Created' : 'Already exists'} game/${value.path} via ${value.provider}${value.meta?.description ? ` — ${value.meta.description}` : ''}\nReference it as: ${value.path}`,
        }],
      },
      async execute(args, exec) {
        const root = await projectRoot(args.project_dir, exec);
        const result = await withStatus(root, () => assets.create(root, args));
        const { path: rel, kind, provider, created, meta } = result;
        return { path: rel, kind, provider, created, ...(meta ? { meta } : {}), providers: assets.describe() };
      },
    }),

    tool({
      name: 'webgal_runtime_install',
      description: 'Install a prebuilt WebGAL engine web package (WebGAL-<version>-web.zip from the official GitHub releases) so webgal_preview can show the real game. '
        + 'Installs once into the plugin runtimeDir; projects are not modified. Action "list" reports installed versions.',
      parameters: {
        action: { type: 'string', required: true, enum: ['install', 'list'], description: 'install unpacks a zip; list reports installed versions.' },
        zip_path: { type: 'string', description: 'Path to WebGAL-<version>-web.zip for install. Relative paths resolve against the session working directory.' },
        version: { type: 'string', description: 'Override the version label; otherwise parsed from the zip file name.' },
      },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            action: { type: 'string' },
            runtime_dir: { type: 'string' },
            version: { type: 'string' },
            files: { type: 'integer' },
            already_installed: { type: 'boolean' },
            installed: { type: 'array', items: { type: 'string' } },
          },
          required: ['action', 'runtime_dir', 'installed'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value.action === 'list'
            ? `Installed WebGAL runtimes in ${value.runtime_dir}: ${value.installed.length ? value.installed.join(', ') : '(none)'}`
            : `${value.already_installed ? 'Already installed' : 'Installed'} WebGAL ${value.version}${value.files !== undefined ? ` (${value.files} files)` : ''} into ${value.runtime_dir}`,
        }],
      },
      async execute(args, exec) {
        if (args.action === 'list') return { action: 'list', runtime_dir: config.runtimeDir, installed: listRuntimes(config.runtimeDir) };
        // zip_path 在 schema 层是可选的（list 不需要），所以缺它的 install 是业务错误而非参数错误
        if (!args.zip_path) throw new Error('webgal_runtime_install action "install" requires zip_path');
        const zipPath = path.resolve(await sessionCwd(exec), args.zip_path);
        const { version, files, alreadyInstalled } = installRuntime(zipPath, config.runtimeDir, { version: args.version });
        return { action: 'install', runtime_dir: config.runtimeDir, version, files, already_installed: alreadyInstalled, installed: listRuntimes(config.runtimeDir) };
      },
    }),
  ];
}
