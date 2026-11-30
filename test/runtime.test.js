import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { extractZip, installRuntime, listRuntimes, readZipEntries, resolveRuntimeDir } from '../src/runtime.js';
import { makeProject } from './helpers.js';

/** 用最简 zip 格式（store 或 deflate）打包 { name: content }，用于测试，不依赖外部工具。 */
function buildZip(files, { deflate = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc32 = (buf) => { let crc = -1; for (const b of buf) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8); return (crc ^ -1) >>> 0; };
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.from(content, 'utf8');
    const data = deflate ? deflateRawSync(raw) : raw;
    const method = deflate ? 8 : 0;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    // central directory: sig(4) versionMadeBy(2@4) versionNeeded(2@6) flags(2@8) method(2@10) time(2@12) date(2@14)
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

test('readZipEntries and extractZip handle stored and deflated entries with nested paths', t => {
  const dir = makeProject(t, {});
  const zip = path.join(dir, 't.zip');
  writeFileSync(zip, buildZip({ 'index.html': '<h1>WebGAL</h1>', 'assets/main.js': 'console.log(1)', 'game/scene/start.txt': 'sample', 'empty/': '' }, { deflate: true }));
  const entries = readZipEntries(readFileSync(zip));
  assert.deepEqual(entries.map((e) => e.name), ['index.html', 'assets/main.js', 'game/scene/start.txt', 'empty/']);
  const out = path.join(dir, 'out');
  const result = extractZip(zip, out);
  assert.equal(result.files, 3, 'directory entries are skipped');
  assert.equal(readFileSync(path.join(out, 'index.html'), 'utf8'), '<h1>WebGAL</h1>');
  assert.equal(readFileSync(path.join(out, 'assets/main.js'), 'utf8'), 'console.log(1)');
  assert.equal(readFileSync(path.join(out, 'game/scene/start.txt'), 'utf8'), 'sample');
});

test('extractZip refuses entries that escape the destination', t => {
  const dir = makeProject(t, {});
  const zip = path.join(dir, 'evil.zip');
  writeFileSync(zip, buildZip({ '../escape.txt': 'x' }));
  assert.throws(() => extractZip(zip, path.join(dir, 'out')), /escapes destination/);
  assert.equal(existsSync(path.join(dir, 'escape.txt')), false, 'nothing written outside the destination');
});

test('installRuntime unpacks a versioned runtime once and lists it', t => {
  const dir = makeProject(t, {});
  const zip = path.join(dir, 'WebGAL-4.6.7-web.zip');
  writeFileSync(zip, buildZip({ 'index.html': '<h1>WebGAL 4.6.7</h1>', 'main.js': 'x' }));
  const runtimeDir = path.join(dir, 'runtime');
  const first = installRuntime(zip, runtimeDir);
  assert.deepEqual([first.version, first.files, first.alreadyInstalled], ['4.6.7', 2, false]);
  assert.equal(readFileSync(path.join(first.dir, 'index.html'), 'utf8'), '<h1>WebGAL 4.6.7</h1>');
  const second = installRuntime(zip, runtimeDir);
  assert.equal(second.alreadyInstalled, true);
  assert.equal(second.dir, first.dir);
  assert.deepEqual(listRuntimes(runtimeDir), ['4.6.7']);
  assert.deepEqual(resolveRuntimeDir(runtimeDir), { dir: first.dir, version: '4.6.7' });
  assert.deepEqual(resolveRuntimeDir(runtimeDir, '4.6.7'), { dir: first.dir, version: '4.6.7' });
  assert.equal(resolveRuntimeDir(runtimeDir, '9.9.9'), null);
  assert.equal(resolveRuntimeDir(path.join(dir, 'none'), undefined), null);
});

test('installRuntime handles a zip with one wrapping directory and an explicit version', t => {
  const dir = makeProject(t, {});
  const zip = path.join(dir, 'download.zip');
  writeFileSync(zip, buildZip({ 'WebGAL-4.6.7-web/index.html': '<h1>wrapped</h1>', 'WebGAL-4.6.7-web/main.js': 'y' }));
  const result = installRuntime(zip, path.join(dir, 'rt'), { version: '4.6.7' });
  assert.equal(result.files, 2);
  assert.equal(readFileSync(path.join(result.dir, 'index.html'), 'utf8'), '<h1>wrapped</h1>');
  assert.equal(path.basename(result.dir), 'WebGAL-4.6.7-web');
  assert.deepEqual(listRuntimes(path.join(dir, 'rt')), ['4.6.7'], 'wrapped directory still counts as installed');
});

test('installRuntime reports a missing zip and an uninferrable version', t => {
  const dir = makeProject(t, {});
  assert.throws(() => installRuntime(path.join(dir, 'nope.zip'), path.join(dir, 'rt')), /Runtime zip not found/);
  const zip = path.join(dir, 'engine.zip');
  writeFileSync(zip, buildZip({ 'index.html': 'x' }));
  assert.throws(() => installRuntime(zip, path.join(dir, 'rt')), /Cannot infer runtime version/);
  mkdirSync(path.join(dir, 'rt'), { recursive: true });
});
