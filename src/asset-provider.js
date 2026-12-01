import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { listAssets } from './asset-scanner.js';
import { ASSET_COMMANDS } from './linter-assets.js';
import { MOODS, encodePng, gradientPixels, guessMood, silhouettePixels, silentWav } from './placeholder.js';

/**
 * 把工程里对某个素材的引用从 from 改成 to（都是相对 game/ 的 "<dir>/<file>"）：
 * - game/story.json 的 characters[].figure（裸文件名或 figure/x 都按 figure/x 比对）
 * - game/scene/*.txt 中以该路径为内容的语句（changeBg / changeFigure / bgm / playEffect / unlockBgm / miniAvatar / unlockCg）
 * 精确匹配整个 content（去掉 -参数 与空白后），不做子串替换，避免 a.png 误伤 ba.png。返回改动的文件数。
 */
export function rewriteAssetReferences(projectDir, from, to) {
  const changed = [];
  const storyFile = path.join(projectDir, 'game', 'story.json');
  if (existsSync(storyFile)) {
    const story = JSON.parse(readFileSync(storyFile, 'utf8'));
    let touched = false;
    for (const c of story.characters ?? []) {
      if (typeof c.figure !== 'string') continue;
      if (normalizeSceneRef(c.figure, 'figure') === from) { c.figure = to.replace(/^figure\//, ''); touched = true; }
    }
    if (touched) { writeFileSync(storyFile, JSON.stringify(story, null, 2) + '\n'); changed.push('game/story.json'); }
  }
  const sceneDir = path.join(projectDir, 'game', 'scene');
  if (!existsSync(sceneDir)) return changed;
  for (const scene of readdirSync(sceneDir)) {
    if (!/\.txt$/i.test(scene)) continue;
    const full = path.join(sceneDir, scene);
    const text = readFileSync(full, 'utf8');
    const next = text.split('\n').map((line) => {
      const m = /^(\s*)([A-Za-z]+)\s*:\s*([^;\n]*?)(\s+-[^;\n]*)?;(.*)$/.exec(line);
      if (!m || !ASSET_COMMANDS[m[2]]) return line;
      if (normalizeSceneRef(m[3], ASSET_COMMANDS[m[2]]) !== from) return line;
      // 引用写法保持原样：原引用带目录前缀（changeFigure:figure/x.png 或 bgm:bgm/x）就写新路径，
      // 原引用是裸文件名（bgm:x.mp3）或只带子目录（changeBg:bg/room.jpg）就只替换文件名部分
      const written = m[3].trim().replace(/^\.\//, '').replace(/^game\//, '');
      const dirPrefix = `${ASSET_COMMANDS[m[2]]}/`;
      const replacement = written.startsWith(dirPrefix) ? to : written.includes('/') ? `${written.slice(0, written.lastIndexOf('/') + 1)}${to.slice(to.lastIndexOf('/') + 1)}` : to.slice(to.lastIndexOf('/') + 1);
      return `${m[1]}${m[2]}:${replacement}${m[4] ?? ''};${m[5]}`;
    });
    if (next.join('\n') !== text) { writeFileSync(full, next.join('\n')); changed.push(`game/scene/${scene}`); }
  }
  return changed;
}

/** 脚本 / 大纲里的资源写法 → "<dir>/<file>"：去掉 ./、game/ 与资源目录前缀（bgm/x 与 x 等价），裸文件名补目录。 */
function normalizeSceneRef(ref, dir) {
  const clean = String(ref).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^game\//, '');
  const [head, ...rest] = clean.split('/');
  const known = ['animation', 'background', 'bgm', 'figure', 'scene', 'tex', 'video', 'vocal'];
  if (clean.includes('/') && !known.includes(head)) return `${dir}/${clean}`;
  if (head === dir) return clean;
  return `${dir}/${clean}`;
}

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

    /**
     * 同名替换的跨后缀版本：新文件后缀与原文件不同（占位 after_school.wav → 用户上传 after_school.mp3）时，
     * 保持主文件名、换用新后缀落盘，删除旧文件，把 assets_meta.json 的条目搬到新键并把 source 改成 upload。
     * 返回 { from, to }（相对 game/ 的路径）；由调用方改写 story.json / 场景脚本里的引用。
     */
    replaceWithExtension(projectDir, { kind, path: rel, ext, data, description }) {
      const kindDef = ASSET_KINDS[kind];
      if (!kindDef) throw new Error(`Unsupported asset kind "${kind}"; expected one of ${Object.keys(ASSET_KINDS).join(', ')}`);
      const from = String(rel).replace(/\\/g, '/');
      const lowered = String(ext ?? '').toLowerCase();
      if (!IMPORT_EXTS[kind].includes(lowered)) throw new Error(`"${ext}" is not a ${kind} format WebGAL can load; expected ${IMPORT_EXTS[kind].join(', ')}`);
      if (!from.startsWith(`${kindDef.dir}/`) || from.split('/').includes('..')) throw new Error(`Invalid asset path "${rel}": expected a file under game/${kindDef.dir}/.`);
      const base = from.replace(/\.[^./]*$/, '');
      const to = `${base}${lowered}`;
      if (to === from) throw new Error('replaceWithExtension needs a different extension; use importFile with overwrite for a same-extension replacement.');
      const abs = path.join(projectDir, 'game', to);
      if (existsSync(abs)) throw new Error(`Cannot replace game/${from}: game/${to} already exists.`);
      mkdirSync(path.dirname(abs), { recursive: true });
      const tmp = `${abs}.tmp`;
      writeFileSync(tmp, data);
      renameSync(tmp, abs);
      unlinkSync(path.join(projectDir, 'game', from));
      const meta = readMeta(projectDir);
      delete meta[from];
      meta[to] = { description: description ?? '', source: 'upload' };
      writeMeta(projectDir, meta);
      return { from, to };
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
