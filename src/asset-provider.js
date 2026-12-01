import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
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

/** 用户拖进面板的现成文件可用的扩展名（PIXI 纹理只认 png/jpg/webp；WebGAL 音频走 Howler，认 mp3/ogg/wav）。 */
export const IMPORT_EXTS = {
  background: ['.png', '.jpg', '.jpeg', '.webp'],
  figure: ['.png', '.jpg', '.jpeg', '.webp'],
  bgm: ['.mp3', '.ogg', '.wav'],
  vocal: ['.mp3', '.ogg', '.wav'],
};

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
  /** 已存在且未要求覆盖时直接返回现有元数据；否则调 produce() 生成字节，tmp → rename 落盘，再把语义元数据写进 assets_meta.json。 */
  const commit = async (projectDir, { kind, dir, rel, abs, provider, description, overwrite }, produce) => {
    const meta = readMeta(projectDir);
    if (existsSync(abs) && !overwrite) return { path: rel, abs, kind, dir, provider, created: false, meta: meta[rel] ?? null };
    const { data, extraMeta = {} } = await produce();
    mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, abs);
    meta[rel] = { description: description ?? '', source: provider, ...extraMeta };
    writeMeta(projectDir, meta);
    return { path: rel, abs, kind, dir, provider, created: true, meta: meta[rel] };
  };

  return {
    /** 列出 provider 们能处理的 kind 与自身 id，供工具返回“可用的素材来源”。 */
    describe() {
      return providers.map(p => ({ id: p.id, kinds: p.kinds ?? Object.keys(ASSET_KINDS) }));
    },

    /**
     * 生成并写入一个素材。
     * @returns {{ path, abs, kind, dir, provider, created, meta }}；已存在且未指定 overwrite 时 created=false 且不重写（也不会调用 provider）
     */
    async create(projectDir, spec) {
      const kind = ASSET_KINDS[spec.kind];
      if (!kind) throw new Error(`Unsupported asset kind "${spec.kind}"; expected one of ${Object.keys(ASSET_KINDS).join(', ')}`);
      const provider = providers.find(p => (p.kinds ?? Object.keys(ASSET_KINDS)).includes(spec.kind));
      if (!provider) throw new Error(`No asset provider handles "${spec.kind}"`);
      const base = slug(spec.name);
      return commit(projectDir, {
        kind: spec.kind, dir: kind.dir, rel: `${kind.dir}/${base}${kind.ext}`, abs: path.join(projectDir, 'game', kind.dir, `${base}${kind.ext}`),
        provider: provider.id, description: spec.description, overwrite: spec.overwrite,
      }, async () => {
        const result = await provider.generate(spec);
        return { data: result.data, extraMeta: result.meta };
      });
    },

    /**
     * 把现成文件（面板拖进来的素材）原样写进 game/<dir>/<name><ext>，保留原扩展名与字节。
     * path 给出时（相对 game/，如 background/bg/room.jpg）原样使用——同名替换必须保持路径不变，剧本引用才不会断。
     * @returns 与 create 同形；provider 固定为 "upload"
     */
    async importFile(projectDir, { kind, name, path: rel, ext, data, description, overwrite }) {
      const kindDef = ASSET_KINDS[kind];
      if (!kindDef) throw new Error(`Unsupported asset kind "${kind}"; expected one of ${Object.keys(ASSET_KINDS).join(', ')}`);
      const lowered = String(ext ?? '').toLowerCase();
      if (!IMPORT_EXTS[kind].includes(lowered)) throw new Error(`"${ext}" is not a ${kind} format WebGAL can load; expected ${IMPORT_EXTS[kind].join(', ')}`);
      let target = `${kindDef.dir}/${slug(name)}${lowered}`;
      if (rel) {
        target = String(rel).replace(/\\/g, '/');
        if (!target.startsWith(`${kindDef.dir}/`) || target.split('/').includes('..')) throw new Error(`Invalid asset path "${rel}": expected a file under game/${kindDef.dir}/.`);
      }
      return commit(projectDir, {
        kind, dir: kindDef.dir, rel: target, abs: path.join(projectDir, 'game', target), provider: 'upload', description, overwrite,
      }, () => ({ data }));
    },

    /** 列出工程现有素材（透传 asset-scanner，便于工具层一次调用）。 */
    list(projectDir) {
      return listAssets(projectDir);
    },

    /** 删除 game/<kind dir>/<path> 及其在 assets_meta.json 里的条目；path 必须在该 kind 的目录下。引用它的脚本会由 lint 报 ASSET_NOT_FOUND。 */
    remove(projectDir, { kind, path: rel }) {
      const kindDef = ASSET_KINDS[kind];
      if (!kindDef) throw new Error(`Unsupported asset kind "${kind}"; expected one of ${Object.keys(ASSET_KINDS).join(', ')}`);
      const target = String(rel).replace(/\\/g, '/');
      if (!target.startsWith(`${kindDef.dir}/`) || target.split('/').includes('..')) throw new Error(`Invalid asset path "${rel}": expected a file under game/${kindDef.dir}/.`);
      const abs = path.join(projectDir, 'game', target);
      if (!existsSync(abs)) throw new Error(`Cannot delete game/${target}: it does not exist.`);
      unlinkSync(abs);
      const metaFile = assetsMetaPath(projectDir);
      if (existsSync(metaFile)) {
        const meta = readMeta(projectDir);
        delete meta[target];
        writeMeta(projectDir, meta);
      }
      return { path: target };
    },
  };
}
