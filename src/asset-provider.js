import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { listAssets } from './asset-scanner.js';
import { MOODS, encodePng, gradientPixels, guessMood, silhouettePixels, silentWav } from './placeholder.js';

/** 资源种类 → 目录与可被 WebGAL 纹理加载接受的扩展名。 */
export const ASSET_KINDS = {
  background: { dir: 'background', ext: '.png' },
  figure: { dir: 'figure', ext: '.png' },
  bgm: { dir: 'bgm', ext: '.wav' },
  vocal: { dir: 'vocal', ext: '.wav' },
};

const MAX_NAME = 64;
const slug = text => (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, MAX_NAME) || 'asset';

/**
 * 默认 provider：零依赖的程序化占位素材。
 * - background：按 description 猜氛围，生成竖直渐变 + 地平线光带（2560×1440）
 * - figure：带 accent 色头部的人形剪影（1200×2000，透明背景）
 * - bgm / vocal：2 秒静音 WAV
 */
export const placeholderProvider = {
  id: 'placeholder',
  generate(spec) {
    if (spec.kind === 'background') {
      const mood = MOODS[spec.mood] ?? MOODS[guessMood(spec.description)] ?? MOODS.neutral;
      const pixels = gradientPixels(2560, 1440, mood.top, mood.bottom, { horizon: mood.horizon, glow: mood.glow });
      return { data: encodePng(2560, 1440, pixels), ext: '.png', meta: { mood: spec.mood in MOODS ? spec.mood : guessMood(spec.description), palette: [mood.top, mood.bottom] } };
    }
    if (spec.kind === 'figure') {
      const palette = ['#336699', '#993366', '#339966', '#8a6d3b', '#555599', '#996633'];
      const color = spec.color ?? palette[[...slug(spec.name)].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length];
      const pixels = silhouettePixels(1200, 2000, color, { accent: '#f0e0d0' });
      return { data: encodePng(1200, 2000, pixels, 4), ext: '.png', meta: { color } };
    }
    return { data: silentWav(2), ext: '.wav', meta: { silent: true } };
  },
};

/**
 * 素材服务：按 spec 调用 provider，写入 game/<dir>/<name>.<ext>，并把语义元数据写进 assets_meta.json。
 * @param providers 按优先级排列的 provider 列表；第一个支持该 kind 的生效
 */
export function createAssetService(providers = [placeholderProvider]) {
  const assetsMetaPath = projectDir => path.join(projectDir, 'assets_meta.json');
  const readMeta = projectDir => {
    const file = assetsMetaPath(projectDir);
    if (!existsSync(file)) return {};
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed;
    } catch (error) {
      throw new Error(`assets_meta.json is not valid: ${error.message}`);
    }
  };
  const writeMeta = (projectDir, meta) => writeFileSync(assetsMetaPath(projectDir), JSON.stringify(meta, null, 2) + '\n');

  return {
    /** 列出 provider 们能处理的 kind 与自身 id，供工具返回“可用的素材来源”。 */
    describe() {
      return providers.map(p => ({ id: p.id, kinds: p.kinds ?? Object.keys(ASSET_KINDS) }));
    },

    /**
     * 生成并写入一个素材。
     * @returns {{ path, abs, kind, dir, provider, created, meta }}；已存在且未指定 overwrite 时 created=false 且不重写
     */
    async create(projectDir, spec) {
      const kind = ASSET_KINDS[spec.kind];
      if (!kind) throw new Error(`Unsupported asset kind "${spec.kind}"; expected one of ${Object.keys(ASSET_KINDS).join(', ')}`);
      const provider = providers.find(p => (p.kinds ?? Object.keys(ASSET_KINDS)).includes(spec.kind));
      if (!provider) throw new Error(`No asset provider handles "${spec.kind}"`);
      const name = slug(spec.name);
      const rel = `${kind.dir}/${name}${kind.ext}`;
      const abs = path.join(projectDir, 'game', rel);
      if (existsSync(abs) && !spec.overwrite) {
        const meta = readMeta(projectDir);
        return { path: rel, abs, kind: spec.kind, dir: kind.dir, provider: provider.id, created: false, meta: meta[rel] ?? null };
      }
      const result = await provider.generate(spec);
      mkdirSync(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp`;
      writeFileSync(tmp, result.data);
      renameSync(tmp, abs);
      const meta = readMeta(projectDir);
      meta[rel] = {
        description: spec.description ?? '',
        source: provider.id,
        ...result.meta,
      };
      writeMeta(projectDir, meta);
      return { path: rel, abs, kind: spec.kind, dir: kind.dir, provider: provider.id, created: true, meta: meta[rel] };
    },

    /** 列出工程现有素材（透传 asset-scanner，便于工具层一次调用）。 */
    list(projectDir) {
      return listAssets(projectDir);
    },
  };
}
