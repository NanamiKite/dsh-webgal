/** Host half of the WebGAL toolchain bundle: registers the five model-facing tools. */
import z from '@deepseek-ai/schemastery';
import { createTools } from './tools.js';
import { createPreviewManager } from './src/preview-server.js';

/** Stable Loader identity. */
export const name = 'webgal';

export const inject = ['tools', 'workingDirectory'];

export const Config = z.object({
  runtimeTemplate: z.string().description('Directory of a prebuilt WebGAL runtime (index.html and assets). webgal_init copies it into new projects; empty disables.').default(''),
});

export function apply(ctx, config) {
  const preview = createPreviewManager();
  ctx.effect(() => () => preview.stopAll(), 'webgal preview servers');
  for (const tool of createTools({ ctx, config, preview })) ctx.tools.register(tool);
}
