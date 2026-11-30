import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { refreshStatus } from '../src/status.js';
import { makeProject, VALID_PROJECT } from './helpers.js';

test('refreshStatus writes a snapshot with story, scenes, assets and diagnostics', t => {
  const dir = makeProject(t, {
    ...VALID_PROJECT,
    'game/story.json': JSON.stringify({ title: 'Starlight', chapters: [{ id: 'ch1', scene: 'start.txt' }] }),
    'game/scene/orphan.txt': 'WebGAL:lost;\n',
  });
  const status = refreshStatus(dir, { preview: 'http://127.0.0.1:1234/' });
  assert.equal(status.title, 'Starlight');
  assert.equal(status.hasStory, true);
  assert.equal(status.story.chapters[0].id, 'ch1');
  assert.deepEqual(status.scenes, ['chapter2.txt', 'orphan.txt', 'start.txt']);
  assert.deepEqual(status.assets, { background: 1, figure: 2, bgm: 1, scene: 3, vocal: 2 });
  assert.deepEqual(status.summary, { files: 3, errors: 0, warnings: 1 });
  assert.equal(status.diagnostics[0].code, 'ORPHAN_SCENE');
  assert.equal(status.preview, 'http://127.0.0.1:1234/');
  const onDisk = JSON.parse(readFileSync(path.join(dir, '.webgal-status.json'), 'utf8'));
  assert.deepEqual(onDisk, status);
});

test('refreshStatus returns null without writing for a non-project directory', t => {
  const dir = makeProject(t, { 'readme.md': 'x' });
  assert.equal(refreshStatus(dir), null);
  assert.equal(existsSync(path.join(dir, '.webgal-status.json')), false);
});

test('refreshStatus on a fresh project reports an empty story and a clean lint', t => {
  const dir = makeProject(t, {});
  mkdirSync(path.join(dir, 'game/scene'), { recursive: true });
  writeFileSync(path.join(dir, 'game/scene/start.txt'), 'WebGAL:Hi;\n');
  const status = refreshStatus(dir);
  assert.equal(status.hasStory, false);
  assert.equal(status.title, path.basename(dir));
  assert.deepEqual(status.assets, { scene: 1 });
  assert.deepEqual(status.summary, { files: 1, errors: 0, warnings: 0 });
});
