import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveStageState } from '../src/stage.js';

const at = (text, line) => deriveStageState(text, line);
const figures = (state) => Object.fromEntries(Object.entries(state.figures).map(([k, v]) => [k, v.file]));

test('background and bgm accumulate, none clears, unknown flags are ignored', () => {
  const script = [
    '; 注释',
    'changeBg:bg/room.jpg -next;',
    'bgm:summer.mp3 -volume=40;',
    'changeBg:none;',
    'bgm:none;',
  ].join('\n');
  let s = at(script, 1);
  assert.equal(s.line, 2);
  assert.equal(s.background, 'background/bg/room.jpg', '-next does not break parsing');
  assert.equal(s.bgm, null);
  s = at(script, 2);
  assert.equal(s.bgm, 'bgm/summer.mp3', '-volume=40 is ignored');
  assert.equal(s.speaker, undefined, 'a pure performance line shows no dialogue box');
  s = at(script, 3);
  assert.equal(s.background, null, 'changeBg:none clears');
  assert.equal(s.bgm, 'bgm/summer.mp3', 'bgm survives');
  s = at(script, 4);
  assert.equal(s.bgm, null);
  assert.deepEqual(at(script, 0).background, null, 'comment lines carry no state');
  assert.equal(at(script, 99).line, 5, 'cursor is clamped to the last line');
});

test('figures are keyed by -id or slot, removed by none, and slots resolve from -left/-right', () => {
  const script = [
    'changeFigure:hero/smile.png -left;',
    'changeFigure:anon/neutral.png -right -id=anon;',
    'changeFigure:hero/angry.png -left;',
    'changeFigure:none -id=anon;',
    'changeFigure:none -left;',
  ].join('\n');
  let s = at(script, 0);
  assert.deepEqual(figures(s), { left: 'figure/hero/smile.png' });
  assert.equal(s.figures.left.slot, 'left');
  s = at(script, 1);
  assert.deepEqual(figures(s), { left: 'figure/hero/smile.png', anon: 'figure/anon/neutral.png' }, '-id overrides the slot as key');
  assert.equal(s.figures.anon.slot, 'right');
  s = at(script, 2);
  assert.deepEqual(figures(s), { left: 'figure/hero/angry.png', anon: 'figure/anon/neutral.png' }, 'same slot (no id) replaces the left figure');
  s = at(script, 3);
  assert.deepEqual(figures(s), { left: 'figure/hero/angry.png' }, 'none with -id removes that figure only');
  s = at(script, 4);
  assert.deepEqual(figures(s), {}, 'none without id clears the slot figure');
  // 默认槽位 center
  assert.deepEqual(at('changeFigure:x.png;', 0).figures, { center: { file: 'figure/x.png', slot: 'center' } });
});

test('dialogue and narration strip the semicolon and trailing flags; comments and blanks show no box', () => {
  const s = at('祥子:今天天气真好 -notend;\n:只是旁白而已 -v.ogg;\n; 纯注释\n\nWebGAL:Hello|World;', 0);
  assert.equal(s.speaker, '祥子');
  assert.equal(s.text, '今天天气真好', '-notend stripped');
  const n = at('祥子:今天天气真好 -notend;\n:只是旁白而已 -v.ogg;', 1);
  assert.equal(n.speaker, '', 'narration has an empty speaker');
  assert.equal(n.text, '只是旁白而已', '-v.ogg stripped');
  const c = at('; 纯注释\nchangeBg:a.png;', 0);
  assert.equal(c.speaker, undefined, 'comment lines render no dialogue box');
  assert.equal(c.text, undefined);
  const e = at('a:b;\n\n', 1);
  assert.equal(e.text, undefined, 'blank lines render no dialogue box');
  assert.equal(at('WebGAL:Hello|World;', 0).text, 'Hello|World', 'the | separator belongs to the text, not the args');
});

test('choose, intro and changeScene expose their structured payload on the current line', () => {
  const script = 'choose:去天台:chapter2.txt|留在教室:chapter3.txt;\nintro:第一行|第二行|第三行;\nchangeScene:chapter2_soyo.txt;';
  const choose = at(script, 0);
  assert.deepEqual(choose.choices.map((c) => [c.text, c.target]), [['去天台', 'chapter2.txt'], ['留在教室', 'chapter3.txt']]);
  assert.equal(choose.text, undefined);
  const intro = at(script, 1);
  assert.deepEqual(intro.introLines, ['第一行', '第二行', '第三行']);
  const jump = at(script, 2);
  assert.equal(jump.nextScene, 'chapter2_soyo.txt');
  // 带条件前缀的选项与缺少冒号的选项都能解析
  assert.deepEqual(at('choose:[flag]->A:x.txt|B;', 0).choices.map((c) => c.text), ['A', 'B']);
});

test('cursor on a pure performance command keeps the accumulated state and shows no dialogue', () => {
  const script = 'changeBg:a.jpg;\n祥子:第一句;\nlabel:home;\nchangeFigure:x.png -left;';
  const s = at(script, 3);
  assert.equal(s.background, 'background/a.jpg');
  assert.equal(s.speaker, undefined, 'label / changeFigure lines show no dialogue box so the composition stays visible');
  assert.deepEqual(figures(s), { left: 'figure/x.png' });
});
