// 冲突检测依赖 Host 与浏览器两边算出同一个指纹：src/hash.js（Buffer）与 client.js 里的 TextEncoder 版本必须逐字等价。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { hashText } from '../src/hash.js';

const clientHash = (() => {
  let spec;
  globalThis.window = { __ModuleLoader__: { load: (s) => { spec = s; } } };
  new Function('window', 'require', readFileSync(new URL('../client.js', import.meta.url), 'utf8'))(globalThis.window, (id) => { if (id === 'react') return React; throw new Error(id); });
  return spec.factory((id) => { if (id === 'react') return React; throw new Error(id); }).hashText;
})();

test('hashText is deterministic, length-tagged, and distinguishes edits', () => {
  assert.equal(hashText(''), '811c9dc5.0');
  assert.equal(hashText('WebGAL:Hi;\n'), hashText('WebGAL:Hi;\n'));
  assert.notEqual(hashText('WebGAL:Hi;\n'), hashText('WebGAL:Hi;\r\n'), 'CRLF vs LF differ');
  assert.notEqual(hashText('a'), hashText('aa'));
  assert.match(hashText('祥子:放学后；'), /^[0-9a-f]{8}\.[0-9a-f]+$/);
  assert.ok(hashText('祥子').endsWith('.6'), 'length counts UTF-8 bytes, not characters');
});

test('the browser copy in client.js produces identical fingerprints', () => {
  for (const text of ['', 'WebGAL:Hi;\n', 'a', 'aa', '祥子:放学后；', 'emoji 🎨 and "quotes" \\ backslash ; semi', 'line1\nline2\r\nline3\ttab']) {
    assert.equal(clientHash(text), hashText(text), JSON.stringify(text));
  }
});
