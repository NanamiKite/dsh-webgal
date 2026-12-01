import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScene } from '../src/parser.js';
import { checkAssets, countAssetRefs, normalizeRef } from '../src/linter-assets.js';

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

test('countAssetRefs counts statements per "<dir>/<file>" with the same rules as checkAssets', () => {
  const refs = countAssetRefs(parseScene([
    'changeBg:bg/room.jpg -next;',
    'changeBg:bg/room.jpg -next;',
    'changeFigure:hero/smile.png -left;',
    'bgm:summer.mp3;',
    'bgm:none;',
    'Hachiman:Hi -V3.ogg;',
    'character:hero;',
    'changeFigure:nope.png;',
    'WebGAL:plain dialogue;',
    '',
  ].join('\n')));
  assert.deepEqual(refs, {
    'background/bg/room.jpg': 2, 'figure/hero/smile.png': 1, 'bgm/summer.mp3': 1, 'vocal/V3.ogg': 1, 'figure/hero/figure.json': 1,
    'figure/nope.png': 1, // 引用了不存在的文件也计数：面板只按现有资源列表显示，不会画出来
  });
  assert.deepEqual(countAssetRefs([]), {});
});
