import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { lintScene } from '../src/linter.js';
import { PROJECT_DIRS, defaultConfig, gameKey, initProject, readGameName, startSceneTemplate } from '../src/project.js';
import { makeProject } from './helpers.js';

test('init creates the standard layout, a valid config and a lint-clean start scene', t => {
  const root = makeProject(t, {});
  const result = initProject(path.join(root, 'my-game'), { title: 'Starlight Café' });
  assert.deepEqual(result.created, [...PROJECT_DIRS.map(d => `game/${d}/`), 'game/config.txt', 'game/scene/start.txt']);
  for (const dir of PROJECT_DIRS) assert.ok(existsSync(path.join(root, 'my-game', 'game', dir)), dir);
  const config = readFileSync(path.join(root, 'my-game', 'game', 'config.txt'), 'utf8');
  assert.match(config, /^Game_name:Starlight Café;\nGame_key:[0-9a-f]{8};\n/m);
  assert.deepEqual(lintScene(result.projectDir).diagnostics, []);
});

test('init is idempotent and never overwrites existing files', t => {
  const dir = makeProject(t, { 'game/scene/start.txt': 'custom;\n', 'game/bgm/x.mp3': '' });
  const result = initProject(dir, { title: 'Again' });
  assert.equal(result.created.includes('game/scene/start.txt'), false);
  assert.equal(result.created.includes('game/bgm/'), false);
  assert.ok(result.created.includes('game/figure/'));
  assert.equal(readFileSync(path.join(dir, 'game/scene/start.txt'), 'utf8'), 'custom;\n');
  assert.equal(initProject(dir).created.length, 0);
});

test('readGameName returns Game_name from config.txt, else null', t => {
  const dir = makeProject(t, { 'game/config.txt': 'Game_key:abcdef12;\nGame_name: Starlight ;\n' });
  assert.equal(readGameName(dir), 'Starlight');
  assert.equal(readGameName(makeProject(t, {})), null, 'no config.txt');
  assert.equal(readGameName(makeProject(t, { 'game/config.txt': 'Game_name:;\n' })), null, 'empty name');
});

test('a runtime template is copied to the project root without touching game/', t => {
  const root = makeProject(t, {
    'shell/index.html': '<html>WebGAL</html>',
    'shell/assets/main.js': '',
    'shell/game/scene/default.txt': 'should not be copied',
  });
  const project = path.join(root, 'proj');
  const result = initProject(project, { runtimeTemplate: path.join(root, 'shell') });
  assert.equal(result.runtimeTemplate, path.join(root, 'shell'));
  assert.equal(readFileSync(path.join(project, 'index.html'), 'utf8'), '<html>WebGAL</html>');
  assert.ok(existsSync(path.join(project, 'assets/main.js')));
  assert.equal(existsSync(path.join(project, 'game/scene/default.txt')), false);
  assert.equal(readFileSync(path.join(project, 'game/scene/start.txt'), 'utf8'), startSceneTemplate('WebGAL'));
  assert.throws(() => initProject(project, { runtimeTemplate: path.join(root, 'nope') }), /runtimeTemplate does not exist/);
});

test('template files do not clobber project files that already exist', t => {
  const root = makeProject(t, { 'shell/index.html': 'template' });
  const project = path.join(root, 'proj');
  initProject(project);
  writeFileSync(path.join(project, 'index.html'), 'mine');
  initProject(project, { runtimeTemplate: path.join(root, 'shell') });
  assert.equal(readFileSync(path.join(project, 'index.html'), 'utf8'), 'mine');
});

test('gameKey is deterministic, 6-10 chars, and sanitizes titles', () => {
  assert.equal(gameKey('Starlight Café'), gameKey('Starlight Café'));
  assert.match(gameKey('anything'), /^[0-9a-f]{8}$/);
  assert.notEqual(gameKey('a'), gameKey('b'));
  assert.equal(defaultConfig('Bad;Title\n').split('\n')[0], 'Game_name:Bad Title;');
  assert.equal(gameKey(''), gameKey('WebGAL'));
});
