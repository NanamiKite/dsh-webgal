import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScene } from '../src/parser.js';
import { checkAssets, assetRefSites, countAssetRefs, normalizeRef } from '../src/linter-assets.js';

const ASSETS = {
  background: ['bg/room.jpg', 'Title.png'],
  figure: ['hero/smile.png', 'hero/figure.json', 'model.json'],
  bgm: ['summer.mp3'],
  vocal: ['V3.ogg', 'rain.wav'],
  scene: ['start.txt'],
};
const lint = text => checkAssets('start.txt', parseScene(text), ASSETS);
const codes = diags => diags.map(d => [d.line, d.severity, d.code]);

test('existing references, nested paths, none and empty content produce no diagnostics', () => {
  const diags = lint([
    'changeBg:bg/room.jpg -next;',
    'changeFigure:hero/smile.png -left;',
    'changeFigureDiff:hero/smile.png -id=hero;',
    'character:hero.smile -left;',
    'character:none;',
    'miniAvatar:hero/smile.png;',
    'unlockCg:hero/smile.png;',
    'bgm:summer.mp3;',
    'unlockBgm:summer.mp3 -name=Summer;',
    'playEffect:rain.wav -id=rain;',
    'playEffect:none -id=rain;',
    'changeBg:none;',
    'changeFigure:;',
    'Hachiman:Just arrived -V3.ogg -volume=30;',
  ].join('\n'));
  assert.deepEqual(diags, []);
});

test('a missing asset is an error on the exact line, with available files as a hint and a webgal_asset pointer', () => {
  const diags = lint('WebGAL:hi;\nchangeBg:classroom.jpg;\nbgm:ghost.mp3;');
  assert.deepEqual(codes(diags), [[2, 'error', 'ASSET_NOT_FOUND'], [3, 'error', 'ASSET_NOT_FOUND']]);
  assert.match(diags[0].message, /game\/background\/classroom\.jpg.*Available in game\/background\/: bg\/room\.jpg, Title\.png.*Generate it with webgal_asset \(kind "background"\)/);
  assert.match(diags[1].message, /game\/bgm\/ghost\.mp3.*\(kind "bgm"\)/);
});

test('a case mismatch is still an error but names the real file', () => {
  const diags = lint('changeBg:title.png;');
  assert.equal(diags[0].code, 'ASSET_NOT_FOUND');
  assert.match(diags[0].message, /Did you mean "Title\.png"\?/);
});

test('voice, character and query-string references resolve to the right files', () => {
  const diags = lint('Hachiman:Just arrived -V9.ogg;\ncharacter:alice -left;\nchangeFigure:model.json?type=spine;\nchangeFigure:./hero/smile.png;');
  assert.deepEqual(codes(diags), [[1, 'error', 'ASSET_NOT_FOUND'], [2, 'error', 'ASSET_NOT_FOUND']]);
  assert.match(diags[0].message, /voice references game\/vocal\/V9\.ogg/);
  assert.match(diags[1].message, /character "alice" references game\/figure\/alice\/figure\.json/);
});

test('an empty resource directory yields a short hint', () => {
  const [diag] = checkAssets('start.txt', parseScene('playEffect:boom.wav;'), { ...ASSETS, vocal: [] });
  assert.match(diag.message, /game\/vocal\/ is empty\./);
});

test('the suggestion list is bounded', () => {
  const many = Array.from({ length: 12 }, (_, i) => `f${i}.png`);
  const [diag] = checkAssets('start.txt', parseScene('changeFigure:nope.png;'), { figure: many });
  assert.match(diag.message, /f0\.png.*f7\.png \(\+4 more\)/);
});

test('normalizeRef strips query strings, leading ./ and backslashes', () => {
  assert.equal(normalizeRef('./a/b.png?x=1'), 'a/b.png');
  assert.equal(normalizeRef('a\\b.png'), 'a/b.png');
});

test('assetRefSites lists every reference site (scene + 1-based line), skips comments, and countAssetRefs is its count view', () => {
  const tagged = (scene, text) => parseScene(text).map((s) => ({ ...s, scene }));
  const start = tagged('start.txt', [
    '; changeBg:bg/room.jpg 在注释里，不算',
    'changeBg:bg/room.jpg -next;',
    '',
    'changeFigure:hero/smile.png -left;',
    'bgm:summer.mp3;',
    'bgm:none;',
    'Hachiman:Hi -V3.ogg;',
    'character:hero;',
    'changeFigure:nope.png;',
    'WebGAL:plain dialogue;',
  ].join('\n'));
  const chapter2 = tagged('chapter2.txt', 'changeBg:bg/room.jpg -next;\nbgm:summer.mp3;\n');
  const sites = assetRefSites([...start, ...chapter2]);
  assert.deepEqual(sites['background/bg/room.jpg'], [{ scene: 'chapter2.txt', line: 1 }, { scene: 'start.txt', line: 2 }], 'sorted by scene then line; the comment line is not counted, the blank line still shifts the line number');
  assert.deepEqual(sites['figure/hero/smile.png'], [{ scene: 'start.txt', line: 4 }]);
  assert.deepEqual(sites['bgm/summer.mp3'], [{ scene: 'chapter2.txt', line: 2 }, { scene: 'start.txt', line: 5 }], 'cross-scene sites');
  assert.equal(sites['bgm/none'], undefined, 'none clears and is not a reference');
  assert.deepEqual(sites['vocal/V3.ogg'], [{ scene: 'start.txt', line: 7 }], 'dialogue -voice args are vocal references');
  assert.deepEqual(sites['figure/hero/figure.json'], [{ scene: 'start.txt', line: 8 }], 'character:x implies figure/x/figure.json');
  assert.deepEqual(sites['figure/nope.png'], [{ scene: 'start.txt', line: 9 }], 'references to missing files are listed too');
  assert.deepEqual(countAssetRefs([...start, ...chapter2]), Object.fromEntries(Object.entries(sites).map(([k, v]) => [k, v.length])), 'count view derives from the sites');
  assert.deepEqual(countAssetRefs([]), {});
  assert.deepEqual(assetRefSites([]), {});
});
