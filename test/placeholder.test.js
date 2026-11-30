import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { test } from 'node:test';
import { MOODS, encodePng, gradientPixels, guessMood, hexToRgb, mix, silhouettePixels, silentWav } from '../src/placeholder.js';

/** 解析 PNG 结构并返回 { width, height, channels, pixels }，用 inflate 逆推以验证编码正确。 */
function decodePng(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  let offset = 8;
  let header;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9] };
    if (type === 'IDAT') idat.push(data);
    if (type === 'IEND') break;
    offset += 12 + length;
  }
  const channels = header.color === 2 ? 3 : 4;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = header.width * channels;
  const pixels = new Uint8Array(header.width * header.height * channels);
  for (let y = 0; y < header.height; y++) {
    assert.equal(raw[y * (stride + 1)], 0, 'filter byte');
    pixels.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
  }
  return { ...header, channels, pixels };
}

test('encodePng round-trips RGB pixels through a valid PNG structure', () => {
  const w = 4;
  const h = 3;
  const pixels = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);
  const png = encodePng(w, h, pixels);
  const decoded = decodePng(png);
  assert.deepEqual([decoded.width, decoded.height, decoded.channels, decoded.depth], [w, h, 3, 8]);
  assert.deepEqual([...decoded.pixels], [...pixels]);
});

test('encodePng round-trips RGBA pixels', () => {
  const pixels = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 0, 7, 8, 9, 128, 10, 11, 12, 255]);
  const decoded = decodePng(encodePng(2, 2, pixels, 4));
  assert.equal(decoded.channels, 4);
  assert.deepEqual([...decoded.pixels], [...pixels]);
  assert.throws(() => encodePng(1, 1, pixels, 2), /channels must be 3 or 4/);
});

test('gradientPixels interpolates top to bottom and applies vignette symmetrically', () => {
  const w = 5;
  const h = 5;
  const p = gradientPixels(w, h, '#000000', '#ffffff');
  const at = (x, y) => [...p.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)];
  assert.deepEqual(at(2, 0), [0, 0, 0]);
  assert.deepEqual(at(2, 4), [255, 255, 255]);
  assert.deepEqual(at(2, 2), [128, 128, 128]);
  // 边缘比中心暗（vignette），左右对称
  assert.ok(at(0, 2)[0] < at(2, 2)[0]);
  assert.deepEqual(at(0, 2), at(4, 2));
});

test('a horizon glow lightens the band around its position', () => {
  const plain = gradientPixels(3, 11, '#000000', '#000000');
  const glow = gradientPixels(3, 11, '#000000', '#000000', { horizon: 0.5, horizonColor: '#ffffff' });
  const mid = [...glow.subarray((5 * 3 + 1) * 3, (5 * 3 + 1) * 3 + 3)];
  assert.ok(mid[0] > 100, 'center row glows');
  assert.deepEqual([...plain.subarray((5 * 3 + 1) * 3, (5 * 3 + 1) * 3 + 3)], [0, 0, 0]);
  assert.deepEqual([...glow.subarray(0, 3)], [0, 0, 0], 'top row untouched');
});

test('silhouettePixels is transparent outside the figure and opaque inside head and body', () => {
  const w = 100;
  const h = 200;
  const p = silhouettePixels(w, h, '#336699', { accent: '#ffffff' });
  const alpha = (x, y) => p[(y * w + x) * 4 + 3];
  const rgb = (x, y) => [...p.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)];
  assert.equal(alpha(2, 2), 0, 'corner transparent');
  assert.equal(alpha(50, 20), 255, 'head centre opaque');
  assert.equal(alpha(50, 150), 255, 'body opaque');
  assert.equal(alpha(5, 150), 0, 'beside body transparent');
  // 头部（unit*0.2=20 为圆心）用 accent 色，肩部以下用主色
  assert.deepEqual(rgb(50, 20), [255, 255, 255]);
  assert.deepEqual(rgb(50, 150), [51, 102, 153]);
});

test('silentWav has a valid RIFF header and the right sample count', () => {
  const wav = silentWav(0.5, 8000);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(4), 36 + 8000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 8000);
  assert.equal(wav.readUInt32LE(40), 8000);
  assert.ok(wav.subarray(44).every(b => b === 0));
});

test('color helpers parse, mix and reject', () => {
  assert.deepEqual(hexToRgb('#ff8000'), [255, 128, 0]);
  assert.deepEqual(hexToRgb('FF8000'), [255, 128, 0]);
  assert.throws(() => hexToRgb('red'), /Invalid color/);
  assert.throws(() => hexToRgb('#fff'), /Invalid color/);
  assert.deepEqual(mix([0, 0, 0], [10, 20, 30], 0.5), [5, 10, 15]);
});

test('guessMood maps Chinese and English descriptions to presets and falls back to neutral', () => {
  assert.equal(guessMood('黄昏时的咖啡店'), 'indoor', 'place beats time of day');
  assert.equal(guessMood('黄昏'), 'sunset');
  assert.equal(guessMood('A rainy night on the street'), 'rain', 'weather beats time of day');
  assert.equal(guessMood('深夜的教室'), 'indoor');
  assert.equal(guessMood('snowy morning'), 'snow');
  assert.equal(guessMood(''), 'neutral');
  assert.equal(guessMood(undefined), 'neutral');
  for (const mood of Object.keys(MOODS)) {
    for (const key of ['top', 'bottom', 'glow']) if (MOODS[mood][key]) assert.doesNotThrow(() => hexToRgb(MOODS[mood][key]), `${mood}.${key}`);
  }
});
