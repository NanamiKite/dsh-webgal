/** Host half of the WebGAL toolchain bundle: registers the model-facing tools and the panel's /webgal command. */
import os from 'node:os';
import path from 'node:path';
import { createCommands } from './commands.js';
import { createAssetService } from './src/asset-provider.js';
import { createPreviewManager } from './src/preview-server.js';
import { createTools } from './tools.js';

/** Stable Loader identity. */
export const name = 'webgal';

export const inject = ['tools', 'workingDirectory', 'commands'];

/** 已安装 WebGAL 运行时的存放目录：DSH_HOME 下，缺省 ~/.dsh。 */
export const defaultRuntimeDir = () => path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'webgal-runtime');

/**
 * 不声明 Config schema：行配置原样传入。
 * runtimeTemplate：可选，预编译 WebGAL 运行时目录，webgal_init 时复制进工程（需要每个工程自带引擎副本时使用）。
 * runtimeDir：webgal_runtime_install 的安装目录，webgal_preview 自动取其中最新版本合并托管。
 */
export function apply(ctx, config = {}) {
  const preview = createPreviewManager();
  const assets = createAssetService();
  const runtimeDir = config.runtimeDir || defaultRuntimeDir();
  ctx.effect(() => () => preview.stopAll(), 'webgal preview servers');
  const pluginConfig = { runtimeTemplate: config.runtimeTemplate ?? '', runtimeDir };
  const deps = { ctx, config: pluginConfig, preview, assets };
  for (const definition of createTools(deps)) ctx.tools.register(definition);
  // 面板的写入通道：一条命令，五个动作，与工具共用同一批函数
  for (const definition of createCommands(deps)) ctx.effect(() => ctx.commands.register(definition), `webgal command ${definition.name}`);
}
