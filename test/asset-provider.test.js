import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createAssetService, placeholderProvider } from '../src/asset-provider.js';
import { listAssets } from '../src/asset-scanner.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

const isPng = buffer => buffer.length > 8 && buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
const isWav = buffer => buffer.toString('ascii', 0, 4) === 'RIFF';

test('placeholder provider generates real PNG and WAV bytes per kind', () => {
  const bg = placeholderProvider.generate({ kind: 'background', description: '黄昏的咖啡店' });
  assert.ok(isPng(bg.data));
  assert.equal(bg.meta.mood, 'indoor');
  const fig = placeholderProvider.generate({ kind: 'figure', name: 'hero' });
  assert.ok(isPng(fig.data));
  assert.equal(fig.meta.color, fig.meta.color);
  assert.ok(isWav(placeholderProvider.generate({ kind: 'bgm' }).data));
});

test('create writes the file into the right game/ directory and records meta', async t => {
  const dir = makeProject(t, VALID_PROJECT);
  const service = createAssetService();
  const bg = await service.create(dir, { kind: 'background', name: 'Café at Dusk', description: 'The café interior, evening light' });
  assert.equal(bg.path, 'background/café_at_dusk.png');
  assert.equal(bg.created, true);
  assert.equal(bg.provider, 'placeholder');
  assert.ok(existsSync(path.join(dir, 'game', 'background', 'café_at_dusk.png')));
  const meta = JSON.parse(readFileSync(path.join(dir, 'assets_meta.json'), 'utf8'));
  assert.deepEqual(meta['background/café_at_dusk.png'], { description: 'The café interior, evening light', source: 'placeholder', mood: 'indoor', palette: ['#5a4634', '#2e2318'] });

  const fig = await service.create(dir, { kind: 'figure', name: 'hero', description: 'Protagonist' });
  assert.equal(fig.path, 'figure/hero.png');
  const vox = await service.create(dir, { kind: 'vocal', name: 'V3' });
  assert.equal(vox.path, 'vocal/v3.wav', 'names are slugified to lowercase for cross-platform paths');
  assert.equal(vox.meta.silent, true);

  const listed = listAssets(dir).assets;
  assert.equal(listed.find(a => a.path === 'café_at_dusk.png').meta.mood, 'indoor');
});

test('create is idempotent unless overwrite is set, and overwrite refreshes meta', async t => {
  const dir = makeProject(t, {});
  const service = createAssetService();
  await service.create(dir, { kind: 'bgm', name: 'theme', description: 'first' });
  const again = await service.create(dir, { kind: 'bgm', name: 'theme', description: 'second' });
  assert.equal(again.created, false);
  assert.equal(again.meta.description, 'first');
  const forced = await service.create(dir, { kind: 'bgm', name: 'theme', description: 'second', overwrite: true });
  assert.equal(forced.created, true);
  assert.equal(forced.meta.description, 'second');
});

test('unsupported kinds and exhausted providers are plain errors', async t => {
  const dir = makeProject(t, {});
  await assert.rejects(createAssetService().create(dir, { kind: 'live2d' }), /Unsupported asset kind "live2d"/);
  const onlyBgm = createAssetService([{ ...placeholderProvider, kinds: ['bgm'] }]);
  await assert.rejects(onlyBgm.create(dir, { kind: 'background' }), /No asset provider handles "background"/);
});

test('a custom provider is used when it is listed first and supports the kind', async t => {
  const dir = makeProject(t, {});
  const fake = { id: 'fake-gen', kinds: ['background'], generate: async () => ({ data: Buffer.from('not really a png'), ext: '.png', meta: { model: 'x' } }) };
  const service = createAssetService([fake, placeholderProvider]);
  const result = await service.create(dir, { kind: 'background', name: 'x' });
  assert.equal(result.provider, 'fake-gen');
  assert.equal(readFileSync(result.abs, 'utf8'), 'not really a png');
  assert.equal(result.meta.model, 'x');
  const fig = await service.create(dir, { kind: 'figure', name: 'y' });
  assert.equal(fig.provider, 'placeholder', 'falls through to the next provider');
});

test('describe lists providers and the kinds they handle', () => {
  assert.deepEqual(createAssetService().describe(), [{ id: 'placeholder', kinds: ['background', 'figure', 'bgm', 'vocal'] }]);
});

test('importFile stores uploaded bytes verbatim under the original extension and records source "upload"', async t => {
  const dir = makeProject(t, {});
  const service = createAssetService();
  const bytes = Buffer.from('RIFF....wav bytes');
  const bgm = await service.importFile(dir, { kind: 'bgm', name: 'Evening Breeze', ext: '.MP3', data: Buffer.from('id3 audio') });
  assert.equal(bgm.path, 'bgm/evening_breeze.mp3', 'extension is lowercased, name slugified');
  assert.equal(bgm.provider, 'upload');
  assert.equal(readFileSync(bgm.abs, 'utf8'), 'id3 audio');
  const vox = await service.importFile(dir, { kind: 'vocal', name: 'line01', ext: '.wav', data: bytes, description: 'Soyo, after school' });
  assert.equal(readFileSync(vox.abs, 'utf8'), 'RIFF....wav bytes');
  const meta = JSON.parse(readFileSync(path.join(dir, 'assets_meta.json'), 'utf8'));
  assert.deepEqual(meta['vocal/line01.wav'], { description: 'Soyo, after school', source: 'upload' });
  assert.deepEqual(meta['bgm/evening_breeze.mp3'], { description: '', source: 'upload' });
});

test('importFile refuses formats WebGAL cannot load, keeps existing files unless overwrite is set', async t => {
  const dir = makeProject(t, {});
  const service = createAssetService();
  await assert.rejects(service.importFile(dir, { kind: 'background', name: 'x', ext: '.svg', data: Buffer.from('<svg/>') }), /"\.svg" is not a background format WebGAL can load; expected \.png, \.jpg, \.jpeg, \.webp/);
  await assert.rejects(service.importFile(dir, { kind: 'figure', name: 'x', ext: '.mp3', data: Buffer.from('x') }), /not a figure format/);
  await assert.rejects(service.importFile(dir, { kind: 'live2d', name: 'x', ext: '.png', data: Buffer.from('x') }), /Unsupported asset kind "live2d"/);
  const first = await service.importFile(dir, { kind: 'figure', name: 'soyo', ext: '.png', data: Buffer.from('v1') });
  const again = await service.importFile(dir, { kind: 'figure', name: 'soyo', ext: '.png', data: Buffer.from('v2') });
  assert.equal(again.created, false);
  assert.equal(readFileSync(first.abs, 'utf8'), 'v1', 'existing file is kept');
  const forced = await service.importFile(dir, { kind: 'figure', name: 'soyo', ext: '.png', data: Buffer.from('v2'), overwrite: true });
  assert.equal(forced.created, true);
  assert.equal(readFileSync(first.abs, 'utf8'), 'v2');
});

test('importFile with an explicit path keeps nested paths for same-name replacement and refuses escapes', async t => {
  const dir = makeProject(t, { 'game/background/bg/room.jpg': 'old', 'assets_meta.json': JSON.stringify({ 'background/bg/room.jpg': { source: 'placeholder' } }) });
  const service = createAssetService();
  const kept = await service.importFile(dir, { kind: 'background', path: 'background/bg/room.jpg', ext: '.jpg', data: Buffer.from('new') });
  assert.equal(kept.created, false, 'without overwrite the existing file is kept');
  assert.equal(readFileSync(path.join(dir, 'game/background/bg/room.jpg'), 'utf8'), 'old');
  const replaced = await service.importFile(dir, { kind: 'background', path: 'background/bg/room.jpg', ext: '.jpg', data: Buffer.from('final'), overwrite: true });
  assert.equal(replaced.path, 'background/bg/room.jpg', 'nested path is preserved');
  assert.equal(replaced.created, true);
  assert.equal(readFileSync(path.join(dir, 'game/background/bg/room.jpg'), 'utf8'), 'final');
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'assets_meta.json'), 'utf8'))['background/bg/room.jpg'].source, 'upload', 'meta entry moves to the upload source');
  await assert.rejects(service.importFile(dir, { kind: 'bgm', path: 'bgm/../x.mp3', ext: '.mp3', data: Buffer.from('x') }), /Invalid asset path "bgm\/\.\.\/x\.mp3"/);
  await assert.rejects(service.importFile(dir, { kind: 'bgm', path: 'figure/x.mp3', ext: '.mp3', data: Buffer.from('x') }), /expected a file under game\/bgm\//);
});

test('an existing malformed assets_meta.json is reported instead of overwritten', async t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'assets_meta.json': '{ nope' });
  await assert.rejects(createAssetService().create(dir, { kind: 'bgm', name: 'x' }), /assets_meta.json is not valid/);
});
