import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ArgsError, validateArgs } from '../src/args.js';

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    name: { type: 'string' },
    count: { type: 'integer' },
    ratio: { type: 'number' },
    on: { type: 'boolean' },
    nothing: { type: 'null' },
    tags: { type: 'array', items: { type: 'string' } },
    nested: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    action: { type: 'string', enum: ['start', 'stop'] },
    mode: { type: 'string', const: 'fast' },
    anything: {},
    nullable: { oneOf: [{ type: 'string' }, { type: 'null' }] },
  },
  required: ['name'],
};

const valid = value => validateArgs(SCHEMA, value).length === 0;

test('accepts a value that satisfies every keyword', () => {
  assert.equal(valid({ name: 'a', count: 1, ratio: 0.5, on: true, nothing: null, tags: ['x'], nested: { id: 2 }, action: 'start', mode: 'fast', anything: [1], nullable: null }), true);
  assert.equal(valid({ name: 'a' }), true);
});

test('reports missing, mistyped, unexpected and literal violations with their paths', () => {
  const violations = validateArgs(SCHEMA, { count: 1.5, tags: ['ok', 3], nested: {}, action: 'boom', mode: 'slow', nullable: 3, extra: 1 });
  assert.deepEqual(violations, [
    'arguments is missing required property "name"',
    'count must be of type integer',
    'tags[1] must be of type string',
    'nested is missing required property "id"',
    'action must be one of start, stop',
    'mode must be "fast"',
    'nullable must match exactly one of 2 schemas',
    'arguments has unexpected property "extra"',
  ]);
});

test('oneOf rejects values matching none or more than one branch', () => {
  const both = { oneOf: [{ type: 'string' }, { type: 'string', enum: ['a'] }] };
  assert.equal(validateArgs(both, 'a').length, 1);
  assert.equal(validateArgs(both, 'b').length, 0);
  const none = { oneOf: [{ type: 'string', enum: ['a'] }, { type: 'integer', enum: [1] }] };
  assert.equal(validateArgs(none, 'b').length, 1);
  assert.equal(validateArgs(none, 'a').length, 0);
  assert.equal(validateArgs(none, 1).length, 0);
});

test('ArgsError carries the violations in its message', () => {
  const error = new ArgsError(['"port" must be of type integer']);
  assert.equal(error.name, 'ToolArgsError');
  assert.equal(error.message, 'invalid arguments: "port" must be of type integer');
});
