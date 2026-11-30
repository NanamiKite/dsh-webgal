import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KNOWN_COMMANDS, parseChooseOptions, parseScene, splitUnescaped } from '../src/parser.js';

test('splits statements, strips comments, and keeps 1-based line numbers', () => {
  const s = parseScene('WebGAL:Hello!; comment\n; full comment\nchangeBg:bg.png -next;\n\nlabel:home;\n');
  assert.deepEqual(s.map(x => [x.line, x.kind]), [[1, 'dialogue'], [2, 'comment'], [3, 'command'], [5, 'command']]);
  assert.equal(s[0].speaker, 'WebGAL');
  assert.equal(s[0].content, 'Hello!');
  assert.equal(s[2].command, 'changeBg');
  assert.equal(s[2].content, 'bg.png');
  assert.deepEqual(s[2].args, ['-next']);
  assert.equal(s[3].content, 'home');
});

test('joins continuation lines into one statement', () => {
  const s = parseScene('changeFigure:stand.webp\n  -left\n  -id=fig1\n  -next;\nWebGAL:after;');
  assert.equal(s.length, 2);
  assert.equal(s[0].line, 1);
  assert.equal(s[0].endLine, 4);
  assert.equal(s[0].content, 'stand.webp');
  assert.deepEqual(s[0].args, ['-left', '-id=fig1', '-next']);
  assert.equal(s[1].line, 5);
});

test('backslash forces continuation and a semicolon closes the statement', () => {
  const s = parseScene('intro:First \\\n|Second \\\n|Third -hold;\n  -orphan;');
  assert.equal(s.length, 2);
  assert.equal(s[0].endLine, 3);
  assert.equal(s[0].content, 'First |Second |Third');
  assert.deepEqual(s[0].args, ['-hold']);
  assert.equal(s[1].line, 4);
  assert.equal(s[1].kind, 'dialogue');
});

test('respects escaped separators', () => {
  const s = parseScene('intro:I will display \\: \\; just look -hold;');
  assert.equal(s[0].text, 'intro:I will display \\: \\; just look -hold');
  assert.equal(s[0].content, 'I will display \\: \\; just look');
  assert.equal(splitUnescaped('a\\|b|c', '|').length, 2);
});

test('treats unknown colon heads as speakers and bare lines as narrator dialogue', () => {
  const [a, b] = parseScene('Mystery:hi;\nplain narration;');
  assert.equal(a.kind, 'dialogue');
  assert.equal(a.speaker, 'Mystery');
  assert.equal(a.content, 'hi');
  assert.equal(b.speaker, '');
  assert.equal(b.content, 'plain narration');
});

test('keeps spaces in command content and separates trailing args', () => {
  const [c] = parseScene('choose:Go to the shop:shop.txt|Stay home:home -defaultChoose=2;');
  assert.equal(c.command, 'choose');
  assert.equal(c.content, 'Go to the shop:shop.txt|Stay home:home');
  assert.deepEqual(c.args, ['-defaultChoose=2']);
});

test('a lone dash inside dialogue text is not an argument', () => {
  const [d] = parseScene('WebGAL:Well - I think so;');
  assert.equal(d.content, 'Well - I think so');
  assert.deepEqual(d.args, []);
});

test('parses choose options with condition prefixes and escapes', () => {
  const options = parseChooseOptions('(hasTicket==true)->Show ticket:ticket|Stay\\: home:home|broken');
  assert.deepEqual(options.map(o => [o.text, o.target]), [['Show ticket', 'ticket'], ['Stay\\: home', 'home'], ['broken', '']]);
});

test('handles BOM and CRLF', () => {
  const s = parseScene('\uFEFFlabel:a;\r\nlabel:b;\r\n');
  assert.deepEqual(s.map(x => x.content), ['a', 'b']);
});

test('known commands are the ones the engine treats as commands', () => {
  for (const name of ['changeBg', 'changeFigure', 'choose', 'changeScene', 'jumpLabel', 'label', 'bgm', 'playEffect']) {
    assert.ok(KNOWN_COMMANDS.has(name), name);
  }
});
