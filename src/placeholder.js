import { deflateSync } from 'node:zlib';

/**
 * 零依赖的位图编码器。WebGAL 用 PIXI 加载纹理，背景与立绘只接受 png / jpg / webp，
 * 所以占位素材必须是真实位图；这里实现最小的 PNG（8 位 RGB，无过滤）和 PCM 静音 WAV。
 */

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** 把像素编码为 PNG。channels 为 3（RGB）或 4（RGBA）；pixels 长度必须是 width*height*channels。 */
export function encodePng(width, height, pixels, channels = 3) {
  if (channels !== 3 && channels !== 4) throw new Error('channels must be 3 or 4');
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;              // bit depth
  ihdr[9] = channels === 3 ? 2 : 6; // color type: truecolor / truecolor+alpha
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    Buffer.from(pixels.buffer, pixels.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** 生成 n 秒静音 WAV（16 位单声道）。 */
export function silentWav(seconds, sampleRate = 22050) {
  const samples = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);   // PCM
  header.writeUInt16LE(1, 22);   // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** 把 #rrggbb 解析为 [r, g, b]。 */
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Invalid color "${hex}"; expected #rrggbb`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 两个 RGB 颜色按 t（0–1）线性插值。 */
export function mix(a, b, t) {
  return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t));
}

/**
 * 竖直渐变背景：上 topColor、下 bottomColor，中间可叠加一层柔和的地平线光带。
 * 返回 RGB 像素的 Uint8Array。
 */
export function gradientPixels(width, height, topColor, bottomColor, { horizon = null, horizonColor = null } = {}) {
  const top = hexToRgb(topColor);
  const bottom = hexToRgb(bottomColor);
  const glow = horizonColor ? hexToRgb(horizonColor) : null;
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    let row = mix(top, bottom, t);
    if (glow && horizon !== null) {
      const d = Math.abs(t - horizon) / 0.18;
      if (d < 1) row = mix(row, glow, (1 - d) * 0.55);
    }
    for (let x = 0; x < width; x++) {
      const vignette = 1 - 0.25 * Math.pow(Math.abs(x / (width - 1) - 0.5) * 2, 3);
      const i = (y * width + x) * 3;
      pixels[i] = Math.round(row[0] * vignette);
      pixels[i + 1] = Math.round(row[1] * vignette);
      pixels[i + 2] = Math.round(row[2] * vignette);
    }
  }
  return pixels;
}

/**
 * 人物立绘剪影：透明画布上一个由头、肩、躯干组成的简化人形，用单一颜色填充。
 * PNG 需要带 alpha，这里输出 RGBA 并通过 encodePngRgba 编码。
 */
export function silhouettePixels(width, height, color, { accent = null } = {}) {
  const [r, g, b] = hexToRgb(color);
  const [ar, ag, ab] = accent ? hexToRgb(accent) : [r, g, b];
  const pixels = new Uint8Array(width * height * 4);
  const cx = width / 2;
  const unit = Math.min(width, height);
  const inside = (px, py) => {
    const headR = unit * 0.11;
    const headCy = unit * 0.2;
    if ((px - cx) ** 2 + (py - headCy) ** 2 < headR ** 2) return 'accent';
    const shoulderY = unit * 0.33;
    const bodyTop = unit * 0.31;
    const bodyBottom = height;
    if (py > bodyTop && py < bodyBottom) {
      const halfWidth = py < shoulderY + unit * 0.08
        ? unit * 0.22 * Math.min(1, (py - bodyTop) / (unit * 0.1))
        : unit * 0.22 + (py - shoulderY - unit * 0.08) * 0.05;
      if (Math.abs(px - cx) < halfWidth) return py < shoulderY + unit * 0.06 ? 'accent' : 'body';
    }
    return null;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const part = inside(x, y);
      if (!part) continue;
      const i = (y * width + x) * 4;
      const edge = inside(x + 1, y) !== part || inside(x - 1, y) !== part || inside(x, y + 1) !== part || inside(x, y - 1) !== part;
      const shade = edge ? 0.7 : 1;
      if (part === 'accent') { pixels[i] = Math.round(ar * shade); pixels[i + 1] = Math.round(ag * shade); pixels[i + 2] = Math.round(ab * shade); }
      else { pixels[i] = Math.round(r * shade); pixels[i + 1] = Math.round(g * shade); pixels[i + 2] = Math.round(b * shade); }
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

/** 氛围预设：名称 → 两端颜色与地平线光带。用于把剧本里的场景描述映射到一致的色调。 */
export const MOODS = {
  day:        { top: '#7fb3e6', bottom: '#e8d8b0', horizon: 0.62, glow: '#fff4d6' },
  sunset:     { top: '#4b3a6e', bottom: '#e07a4a', horizon: 0.6, glow: '#ffc98a' },
  night:      { top: '#0b1230', bottom: '#1f2a52', horizon: 0.7, glow: '#3a4a8a' },
  indoor:     { top: '#5a4634', bottom: '#2e2318', horizon: 0.55, glow: '#a07a4a' },
  rain:       { top: '#4a5560', bottom: '#2b333a', horizon: null, glow: null },
  snow:       { top: '#c9d6e2', bottom: '#f2f5f8', horizon: 0.5, glow: '#ffffff' },
  forest:     { top: '#2f5a3a', bottom: '#132a1a', horizon: 0.6, glow: '#5a8a5a' },
  sea:        { top: '#3a7ab0', bottom: '#1a3a5a', horizon: 0.55, glow: '#9fd0e8' },
  city:       { top: '#2a2f45', bottom: '#121526', horizon: 0.65, glow: '#6a5acd' },
  dark:       { top: '#141414', bottom: '#000000', horizon: null, glow: null },
  neutral:    { top: '#4a5568', bottom: '#2d3748', horizon: 0.6, glow: '#718096' },
};

/** 天气与场所优先于时段：\"a rainy night\" 更该是雨，而不是夜。 */
const KEYWORDS = [
  [['rain', 'storm', '雨', '暴'], 'rain'],
  [['snow', 'winter', '雪', '冬'], 'snow'],
  [['forest', 'wood', '林', '森'], 'forest'],
  [['sea', 'ocean', 'beach', '海', '滩'], 'sea'],
  [['city', 'street', 'urban', '城', '街'], 'city'],
  [['indoor', 'interior', 'room', 'cafe', 'classroom', 'school', 'office', '室内', '房', '咖啡', '教室', '办公室', '礼堂', '图书馆'], 'indoor'],
  [['sunset', 'dusk', '黄昏', '夕阳', '傍晚'], 'sunset'],
  [['night', 'midnight', '夜', '深夜'], 'night'],
  [['dark', 'black', 'darkness', '黑', '暗'], 'dark'],
  [['day', 'morning', 'noon', '白', '晨', '午'], 'day'],
];

/** 根据文本描述猜氛围；猜不到时返回 neutral。比较前把字母去重音并转小写，所以 café / cafe 都能命中。 */
export function guessMood(text) {
  const lower = (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  for (const [words, mood] of KEYWORDS) {
    if (words.some(w => lower.includes(w))) return mood;
  }
  return 'neutral';
}

export const MOOD_NAMES = [...Object.keys(MOODS), 'neutral'];
