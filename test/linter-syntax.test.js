import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScene } from '../src/parser.js';
import { checkSyntax, editDistance1 } from '../src/linter-syntax.js';

const lint = text => checkSyntax('start.txt', text, parseScene(text));
const codes = diags => diags.map(d => [d.line, d.severity, d.code]);

test('a clean script produces no diagnostics', () => {
  const text = [
    '; opening',
    'changeBg:bg/room.jpg -next;',
    'changeFigure:hero/smile.png -left -id=hero;',
    'Hachiman:Just arrived -V3.ogg;',
    'choose:Go to the shop:chapter2.txt|(hasTicket==true)->Show ticket:ticket|Stay home:home;',
    'label:home;',
    'jumpLabel:end;',
    'label:end;',
    'changeScene:chapter2.txt;',
    '',
  ].join('\n');
  assert.deepEqual(lint(text), []);
});

test('flags Markdown and code fence residue on exact lines', () => {
  const diags = lint('```webgal\n# Chapter 1\n<!-- note -->\n// narration\nWebGAL:fine;\n* bullet\n  - indented bullet\n');
  assert.deepEqual(codes(diags), [
    [1, 'error', 'MARKDOWN_FENCE'],
    [2, 'error', 'MARKDOWN_HEADING'],
    [3, 'error', 'HTML_COMMENT'],
    [4, 'error', 'C_STYLE_COMMENT'],
    [6, 'warning', 'MARKDOWN_LIST'],
    [7, 'warning', 'MARKDOWN_LIST'],
  ]);
});

test('a command written without a colon is an error because the engine shows it as dialogue', () => {
  const diags = lint('changeBg bg.png\nsetVar a=1\njumpLabel loop\nsay hello there\n');
  assert.deepEqual(codes(diags), [[1, 'error', 'COMMAND_MISSING_COLON'], [2, 'error', 'COMMAND_MISSING_COLON']]);
});

test('a space before the colon turns a command into a speaker name', () => {
  const diags = lint('changeBg :bg.png;');
  assert.deepEqual(codes(diags), [[1, 'error', 'COMMAND_SPACE_BEFORE_COLON']]);
});

test('case mismatch and near-miss command names are warnings, plain speakers are not flagged', () => {
  const diags = lint("ChangeBg:bg.png;\nchangeFigre:a.png;\nYukino:You're here early.;\nMrs. Smith:Hello.;\n");
  assert.deepEqual(codes(diags), [[1, 'warning', 'COMMAND_CASE'], [2, 'warning', 'COMMAND_TYPO']]);
});

test('changeFigure: unknown -flag is a warning, valid positions pass, none/empty content allowed', () => {
  const diags = lint('changeFigure:a.png -center;\nchangeFigureDiff:a.png -middle -id=hero;\nchangeFigure:none -left -clear -next;\nchangeFigure:a.png -left13 -right14 -id=x -when=a==b;\nchangeFigure:;\n');
  assert.deepEqual(codes(diags), [[1, 'warning', 'INVALID_ARGUMENT'], [2, 'warning', 'INVALID_ARGUMENT']]);
  assert.match(diags[0].message, /-center/);
});

test('label checks: empty label, duplicate label', () => {
  const diags = lint('label:;\njumpLabel:;\nlabel:home;\nlabel:home;\n');
  assert.deepEqual(codes(diags), [[1, 'error', 'LABEL_EMPTY'], [2, 'error', 'LABEL_EMPTY'], [4, 'error', 'DUPLICATE_LABEL']]);
});

test('changeScene without .txt is a warning (lenient) and empty target is an error', () => {
  const diags = lint('changeScene:chapter2;\ncallScene:;\nchangeScene:chapter3.txt;');
  assert.deepEqual(codes(diags), [[1, 'warning', 'SCENE_EXT_REQUIRED'], [2, 'error', 'SCENE_TARGET_EMPTY']]);
});

test('choose syntax errors are reported per option on the statement line', () => {
  const diags = lint('choose:;\nchoose:A:a.txt|broken|also broken\nchoose:Ok:home;');
  assert.deepEqual(codes(diags), [[1, 'error', 'CHOOSE_SYNTAX'], [2, 'error', 'CHOOSE_SYNTAX'], [2, 'error', 'CHOOSE_SYNTAX']]);
  assert.match(diags[1].message, /option 2 "broken"/);
  assert.match(diags[2].message, /option 3 "also broken"/);
});

test('editDistance1 covers substitution, insertion and deletion', () => {
  assert.equal(editDistance1('abc', 'abd'), true);
  assert.equal(editDistance1('abc', 'abdc'), true);
  assert.equal(editDistance1('abdc', 'abc'), true);
  assert.equal(editDistance1('abc', 'abc'), false);
  assert.equal(editDistance1('abc', 'axy'), false);
  assert.equal(editDistance1('abc', 'abcde'), false);
});
