import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSET_DIRS, listAssets, scanAssetDirs } from '../src/asset-scanner.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

test('lists nested files per resource dir with forward slashes, sorted, missing dirs empty', t => {
  const dir = makeProject(t, VALID_PROJECT);
  const scanned = scanAssetDirs(dir);
  assert.deepEqual(Object.keys(scanned), [...ASSET_DIRS]);
  assert.deepEqual(scanned.background, ['bg/room.jpg']);
  assert.deepEqual(scanned.figure, ['hero/figure.json', 'hero/smile.png']);
  assert.deepEqual(scanned.scene, ['chapter2.txt', 'start.txt']);
  assert.deepEqual(scanned.animation, []);
  assert.deepEqual(scanned.vocal, ['V3.ogg', 'rain.wav']);
});

test('listAssets flattens every dir into entries and merges assets_meta.json by "<dir>/<path>"', t => {
  const dir = makeProject(t, {
    ...VALID_PROJECT,
    'assets_meta.json': JSON.stringify({
      'background/bg/room.jpg': { description: 'Hero bedroom, night', tags: ['indoor'] },
      'bgm/summer.mp3': { description: 'Calm afternoon theme' },
      'figure/missing.png': { description: 'dangling meta is ignored' },
    }),
  });
  const { assets } = listAssets(dir);
  const room = assets.find(a => a.dir === 'background' && a.path === 'bg/room.jpg');
  assert.deepEqual(room.meta, { description: 'Hero bedroom, night', tags: ['indoor'] });
  const summer = assets.find(a => a.path === 'summer.mp3');
  assert.deepEqual(summer.meta, { description: 'Calm afternoon theme' });
  assert.equal(assets.find(a => a.path === 'hero/smile.png').meta, undefined);
  assert.equal(assets.some(a => a.path === 'missing.png'), false);
});

test('listAssets works without assets_meta.json', t => {
  const { assets } = listAssets(makeProject(t, VALID_PROJECT));
  assert.ok(assets.every(a => a.meta === undefined));
  assert.ok(assets.some(a => a.dir === 'scene' && a.path === 'start.txt'));
});

test('a malformed assets_meta.json is reported instead of silently ignored', t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'assets_meta.json': '{ not json' });
  assert.throws(() => listAssets(dir), /not valid JSON/);
  const list = makeProject(t, { ...VALID_PROJECT, 'assets_meta.json': '[]' });
  assert.throws(() => listAssets(list), /must be an object/);
});
