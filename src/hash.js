import { Buffer } from 'node:buffer';

/**
 * 轻量内容指纹：UTF-8 字节的 FNV-1a 32 位 + 字节长度，形如 "1a2b3c4d.400"。
 * 用途是冲突检测（面板 textarea 与 Agent 互相覆盖），不要求密码学强度；client.js 里有一份逐字等价的浏览器实现，test/hash.test.js 保证两边一致。
 */
export function hashText(text) {
  const bytes = Buffer.from(text, 'utf8');
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, '0')}.${bytes.length.toString(16)}`;
}
