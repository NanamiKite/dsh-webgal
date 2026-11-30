/** Host half of the WebGAL toolchain bundle: registers the model-facing tools. */
import os from 'node:os';
import path from 'node:path';
import { createTools } from './tools.js';
import { createAssetService } from './src/asset-provider.js';
import { createPreviewManager } from './src/preview-server.js';

/** Stable Loader identity. */
export const name = 'webgal';

export const inject = ['tools', 'workingDirectory'];

/** 已安装 WebGAL 运行时的存放目录：DSH_HOME 下，缺省 ~/.dsh。 */
export const defaultRuntimeDir = () => path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'webgal-runtime');

/**
 * 不声明 Config schema：行配置原样传入。
 * runtimeTemplate：预编译 WebGAL 运行时目录，webgal_init 时复制进工程（旧路径，仍支持）。
 * runtimeDir：webgal_runtime_install 的安装目录，webgal_preview 自动取其中最新版本合并托管。
 */
export function apply(ctx, config = {}) {
  const preview = createPreviewManager();
  const assets = createAssetService();
  const runtimeDir = config.runtimeDir || defaultRuntimeDir();
  ctx.effect(() => () => preview.stopAll(), 'webgal preview servers');
  const pluginConfig = { runtimeTemplate: config.runtimeTemplate ?? '', runtimeDir };
  for (const definition of createTools({ ctx, config: pluginConfig, preview, assets })) ctx.tools.register(definition);
}
