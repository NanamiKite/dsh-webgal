/** Host half of the WebGAL toolchain bundle: registers the model-facing tools. */
import { createTools } from './tools.js';
import { createAssetService } from './src/asset-provider.js';
import { createPreviewManager } from './src/preview-server.js';

/** Stable Loader identity. */
export const name = 'webgal';

export const inject = ['tools', 'workingDirectory'];

/**
 * 不声明 Config schema：行配置原样传入。
 * runtimeTemplate：预编译 WebGAL 运行时目录，缺省为空。
 */
export function apply(ctx, config = {}) {
  const preview = createPreviewManager();
  const assets = createAssetService();
  ctx.effect(() => () => preview.stopAll(), 'webgal preview servers');
  for (const definition of createTools({ ctx, config: { runtimeTemplate: config.runtimeTemplate ?? '' }, preview, assets })) ctx.tools.register(definition);
}
