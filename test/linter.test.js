import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lintScene, listSceneFiles, normalizeSceneFile } from '../src/linter.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

const codes = result => result.diagnostics.map(d => [d.file, d.line, d.severity, d.code]);

test('a valid project lints clean with every scene covered', t => {
  const dir = makeProject(t, VALID_PROJECT);
  const result = lintScene(dir);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.summary, { files: 2, errors: 0, warnings: 0 });
  assert.deepEqual(result.files, ['chapter2.txt', 'start.txt']);
  assert.equal(result.sceneFile, null);
});

test('every layer reports on a broken project, sorted by file then line, with exact line numbers', t => {
  const dir = makeProject(t, {
    ...VALID_PROJECT,
    'game/scene/start.txt': [
      '# Chapter 1',
      'changeBg:classroom.jpg;',
      'changeFigure:hero/smile.png -center;',
      'jumpLabel:nowhere;',
      'changeScene:ghost.txt;',
      'label:end;',
      'label:end;',
      'changeScene:chapter2.txt;',
      '',
    ].join('\n'),
    'game/scene/island.txt': 'WebGAL:Nobody links here.;\n',
    'game/scene/notes.md': 'not a scene',
  });
  const result = lintScene(dir);
  assert.deepEqual(codes(result), [
    ['island.txt', 0, 'warning', 'ORPHAN_SCENE'],
    ['start.txt', 1, 'error', 'MARKDOWN_HEADING'],
    ['start.txt', 2, 'error', 'ASSET_NOT_FOUND'],
    ['start.txt', 3, 'warning', 'INVALID_ARGUMENT'],
    ['start.txt', 4, 'error', 'LABEL_NOT_FOUND'],
    ['start.txt', 5, 'error', 'SCENE_NOT_FOUND'],
    ['start.txt', 7, 'error', 'DUPLICATE_LABEL'],
  ]);
  assert.deepEqual(result.summary, { files: 3, errors: 5, warnings: 2 });
});

test('single-file mode keeps project-level analysis but only returns that file\'s diagnostics', t => {
  const dir = makeProject(t, {
    ...VALID_PROJECT,
    'game/scene/start.txt': 'changeBg:missing.jpg;\nchangeScene:chapter2.txt;',
    'game/scene/chapter2.txt': 'changeScene:nowhere.txt;',
  });
  const result = lintScene(dir, 'game\\scene\\start.txt');
  assert.equal(result.sceneFile, 'start.txt');
  assert.deepEqual(result.files, ['start.txt']);
  assert.deepEqual(codes(result), [['start.txt', 1, 'error', 'ASSET_NOT_FOUND']]);
  assert.deepEqual(result.summary, { files: 1, errors: 1, warnings: 0 });
});

test('a missing scene directory or unknown scene file is a clear error', t => {
  const empty = makeProject(t, {});
  assert.throws(() => lintScene(empty), /Not a WebGAL project/);
  const dir = makeProject(t, VALID_PROJECT);
  assert.throws(() => lintScene(dir, 'nope.txt'), /Scene "nope.txt" not found.*chapter2\.txt, start\.txt/);
});

test('a project without start.txt reports only the missing entry and real dead links, not orphan noise', t => {
  const dir = makeProject(t, { ...VALID_PROJECT, 'game/scene/start.txt': undefined });
  const result = lintScene(dir);
  assert.deepEqual(codes(result), [
    ['chapter2.txt', 2, 'error', 'SCENE_NOT_FOUND'],
    ['start.txt', 0, 'error', 'START_SCENE_MISSING'],
  ]);
});

test('helpers normalize scene paths and list only .txt recursively', t => {
  assert.equal(normalizeSceneFile('game/scene/a/b.txt'), 'a/b.txt');
  assert.equal(normalizeSceneFile('scene\\start.txt'), 'start.txt');
  const dir = makeProject(t, { ...VALID_PROJECT, 'game/scene/chapter1/c.txt': ';', 'game/scene/readme.md': '' });
  assert.deepEqual(listSceneFiles(dir), ['chapter1/c.txt', 'chapter2.txt', 'start.txt']);
});
