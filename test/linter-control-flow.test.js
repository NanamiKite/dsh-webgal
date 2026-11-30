import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScene } from '../src/parser.js';
import { checkControlFlow } from '../src/linter-control-flow.js';

/** 从 { 文件: 脚本 } 构造 parsed Map 与 sceneFiles。 */
const project = scripts => ({
  parsed: new Map(Object.entries(scripts).map(([file, text]) => [file, parseScene(text)])),
  sceneFiles: Object.keys(scripts),
});
const codes = diags => diags.map(d => [d.file, d.line, d.severity, d.code]);

test('a reachable, well-linked project produces no diagnostics', () => {
  const { parsed, sceneFiles } = project({
    'start.txt': 'choose:Shop:shop.txt|Stay:home;\nlabel:home;\njumpLabel:end;\nlabel:end;\nchangeScene:shop.txt;',
    'shop.txt': 'callScene:ending.txt;\nchangeScene:start.txt;',
    'ending.txt': 'WebGAL:Fin.;',
  });
  assert.deepEqual(checkControlFlow(parsed, sceneFiles), []);
});

test('dead branches: missing scene targets and undefined labels point at the exact line', () => {
  const { parsed, sceneFiles } = project({
    'start.txt': 'jumpLabel:nowhere;\nchangeScene:missing.txt;\nchoose:Go:ghost.txt|Stay:nowhere;',
  });
  assert.deepEqual(codes(checkControlFlow(parsed, sceneFiles)), [
    ['start.txt', 1, 'error', 'LABEL_NOT_FOUND'],
    ['start.txt', 2, 'error', 'SCENE_NOT_FOUND'],
    ['start.txt', 3, 'error', 'SCENE_NOT_FOUND'],
    ['start.txt', 3, 'error', 'LABEL_NOT_FOUND'],
  ]);
});

test('a scene target without .txt is resolved by appending it; case mismatch is a warning', () => {
  const { parsed, sceneFiles } = project({
    'start.txt': 'changeScene:shop;\nchangeScene:Ending.TXT;',
    'shop.txt': ';', 'ending.txt': ';',
  });
  assert.deepEqual(codes(checkControlFlow(parsed, sceneFiles)), [
    ['start.txt', 2, 'warning', 'SCENE_CASE_MISMATCH'],
  ]);
});

test('orphan scenes are warnings reported on the orphan file itself; start.txt is the root', () => {
  const { parsed, sceneFiles } = project({
    'start.txt': 'changeScene:a.txt;',
    'a.txt': 'changeScene:b.txt;',
    'b.txt': ';',
    'island.txt': 'changeScene:rock.txt;',
    'rock.txt': ';',
  });
  assert.deepEqual(codes(checkControlFlow(parsed, sceneFiles)), [
    ['island.txt', 0, 'warning', 'ORPHAN_SCENE'],
    ['rock.txt', 0, 'warning', 'ORPHAN_SCENE'],
  ]);
});

test('choose targets without .txt are labels in the current scene, not scene files', () => {
  const { parsed, sceneFiles } = project({
    'start.txt': 'choose:Go:home;\nlabel:home;\nchangeScene:other.txt;',
    'other.txt': 'choose:Back:home;',
  });
  assert.deepEqual(codes(checkControlFlow(parsed, sceneFiles)), [
    ['other.txt', 1, 'error', 'LABEL_NOT_FOUND'],
  ]);
});

test('a missing start.txt is an error and skips reachability', () => {
  const { parsed, sceneFiles } = project({ 'chapter1.txt': ';' });
  assert.deepEqual(codes(checkControlFlow(parsed, sceneFiles)), [['start.txt', 0, 'error', 'START_SCENE_MISSING']]);
});

test('cycles and self-links terminate and count as reachable', () => {
  const { parsed, sceneFiles } = project({
    'start.txt': 'changeScene:start.txt;',
    'loop.txt': 'changeScene:loop.txt;',
  });
  assert.deepEqual(codes(checkControlFlow(parsed, sceneFiles)), [['loop.txt', 0, 'warning', 'ORPHAN_SCENE']]);
});
