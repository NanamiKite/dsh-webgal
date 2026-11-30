import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { STORY_FILE, emptyStory, readStory, renderStory, validateStory, writeStory } from '../src/story.js';
import { makeProject } from './helpers.js';

const OUTLINE = {
  title: 'Starlight Café',
  premise: 'A café that only opens after sunset.',
  characters: [{ id: 'hero', name: 'Hachiman', role: 'protagonist', figure: 'hero/smile.png' }],
  chapters: [
    { id: 'ch1', title: 'Arrival', scene: 'chapter1.txt', summary: 'Hero arrives.', branches: [{ label: 'Stay home', to: 'ch2' }] },
    { id: 'ch2', title: 'Home', scene: 'chapter2.txt' },
  ],
  notes: 'Keep it short.',
};

test('a project without story.json reads as empty and non-existent', t => {
  const dir = makeProject(t, {});
  const result = readStory(dir);
  assert.equal(result.exists, false);
  assert.deepEqual(result.story, emptyStory());
});

test('writeStory merges a patch over the existing story and persists it', t => {
  const dir = makeProject(t, {});
  writeStory(dir, { title: 'Draft', characters: [{ id: 'a' }] });
  const next = writeStory(dir, { premise: 'p', characters: [{ id: 'a' }, { id: 'b', name: 'B' }] });
  assert.equal(next.title, 'Draft');
  assert.equal(next.characters.length, 2);
  const onDisk = JSON.parse(readFileSync(path.join(dir, STORY_FILE), 'utf8'));
  assert.deepEqual(onDisk, next);
  assert.equal(readStory(dir).exists, true);
});

test('invalid patches are rejected without touching the file', t => {
  const dir = makeProject(t, {});
  assert.throws(() => writeStory(dir, { chapters: [{ title: 'no id' }] }), /chapters\[0\] needs a non-empty string id/);
  assert.throws(() => writeStory(dir, { chapters: [{ id: 'a' }, { id: 'a' }] }), /duplicate id "a"/);
  assert.throws(() => writeStory(dir, { chapters: [{ id: 'a', branches: [{ to: 'ghost' }] }] }), /branches\[0\]\.to must reference an existing chapter id/);
  assert.throws(() => writeStory(dir, { chapters: [{ id: 'a', scene: 'intro' }] }), /scene must be a \.txt path/);
  assert.throws(() => writeStory(dir, { nope: 1 }), /Unknown story field "nope"/);
  assert.throws(() => writeStory(dir, { title: 42 }), /title must be a string/);
  assert.equal(readStory(dir).exists, false);
});

test('a malformed story.json on disk is reported, not silently replaced', t => {
  const dir = makeProject(t, { [STORY_FILE]: '{ broken' });
  assert.throws(() => readStory(dir), /not valid JSON/);
  const bad = makeProject(t, { [STORY_FILE]: JSON.stringify({ chapters: 'nope' }) });
  assert.throws(() => readStory(bad), /chapters must be an array/);
});

test('validateStory accepts sparse stories and flags structural problems', () => {
  assert.deepEqual(validateStory({}), []);
  assert.deepEqual(validateStory(emptyStory()), []);
  assert.deepEqual(validateStory(null), ['story must be an object']);
  assert.deepEqual(validateStory({ characters: [{}] }), ['characters[0] needs a non-empty string id']);
});

test('renderStory produces a compact outline with branches', () => {
  const text = renderStory(OUTLINE);
  assert.match(text, /^# Starlight Café\nA café that only opens after sunset\./);
  assert.match(text, /- hero \(Hachiman\) — protagonist \[hero\/smile\.png\]/);
  assert.match(text, /- ch1: Arrival \[chapter1\.txt\]\n  Hero arrives\.\n  branches: Stay home→ch2/);
  assert.match(text, /- ch2: Home \[chapter2\.txt\]/);
  assert.match(text, /Notes:\nKeep it short\./);
  assert.equal(renderStory(emptyStory()), '');
});
