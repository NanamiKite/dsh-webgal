import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { initProject } from '../src/project.js';
import { resolveScenePath, writeScene } from '../src/scene-writer.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

test('writeScene creates nested scene files and returns a lint of exactly that file', t => {
  const dir = makeProject(t, VALID_PROJECT);
  const result = writeScene(dir, 'chapter1/intro.txt', 'changeBg:bg/room.jpg;\nchangeScene:missing.txt;');
  assert.equal(result.created, true);
  assert.equal(result.sceneFile, 'chapter1/intro.txt');
  assert.equal(result.path, path.join(dir, 'game/scene/chapter1/intro.txt'));
  assert.equal(readFileSync(result.path, 'utf8'), 'changeBg:bg/room.jpg;\nchangeScene:missing.txt;');
  assert.deepEqual(result.lint.files, ['chapter1/intro.txt']);
  // 工程级分析仍然生效：新剧本尚未从 start.txt 链接，所以同时得到孤立警告
  assert.deepEqual(result.lint.diagnostics.map(d => [d.line, d.code]), [[0, 'ORPHAN_SCENE'], [2, 'SCENE_NOT_FOUND']]);
});

test('writeScene overwrites an existing file and reports created=false with a clean lint', t => {
  const dir = makeProject(t, VALID_PROJECT);
  const result = writeScene(dir, 'game/scene/start.txt', 'WebGAL:Hello;\n');
  assert.equal(result.created, false);
  assert.equal(result.sceneFile, 'start.txt');
  assert.deepEqual(result.lint.diagnostics, []);
  assert.deepEqual(result.lint.summary, { files: 1, errors: 0, warnings: 0 });
});

test('writeScene works on a freshly initialized project', t => {
  const dir = initProject(makeProject(t, {})).projectDir;
  const result = writeScene(dir, 'start.txt', 'WebGAL:Hi;\n');
  assert.equal(result.created, false);
  assert.deepEqual(result.lint.diagnostics, []);
});

test('scene paths are normalized and unsafe ones are rejected', t => {
  const dir = makeProject(t, {});
  assert.equal(resolveScenePath(dir, 'game\\scene\\a\\b.txt').rel, 'a/b.txt');
  for (const bad of ['../evil.txt', 'scene/../../x.txt', 'notes.md', '', '/abs.txt']) {
    assert.throws(() => resolveScenePath(dir, bad), /Invalid scene file/, bad);
  }
});
