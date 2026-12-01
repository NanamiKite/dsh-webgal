/**
 * 最小 RFC 6455 服务端：只做握手 + 收发文本帧 + 应答 ping，够 WebGAL 的「编辑器同步 V1」用。
 * 不处理分片、二进制、扩展；客户端（引擎）只用小 JSON 文本帧。约 60 行，零依赖。
 */
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const SUBPROTOCOL = 'webgal-editor-preview-sync.v1';

/** 帧编码：payload 长度 ≤125 一字节、≤65535 两字节、否则八字节；掩码位留给客户端用，服务端不掩码。 */
export function encodeFrame(opcode, payload = '') {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const header = Buffer.alloc(data.length < 126 ? 2 : data.length < 65536 ? 4 : 10);
  header[0] = 0x80 | opcode;
  if (data.length < 126) header[1] = data.length;
  else if (data.length < 65536) { header[1] = 126; header.writeUInt16BE(data.length, 2); }
  else { header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2); }
  return Buffer.concat([header, data]);
}

/**
 * 帧解码：只接受完整落在 buffer 里的帧；返回 { frames, rest }。客户端帧带掩码（RFC 要求），按 mask 还原。
 * 忽略分片（FIN=0 的续帧直接丢），本服务端用不到。
 */
export function decodeFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const fin = (buffer[offset] & 0x80) !== 0;
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let length = buffer[offset + 1] & 0x7f;
    let cursor = offset + 2;
    if (length === 126) { if (cursor + 2 > buffer.length) break; length = buffer.readUInt16BE(cursor); cursor += 2; }
    else if (length === 127) { if (cursor + 8 > buffer.length) break; length = Number(buffer.readBigUInt64BE(cursor)); cursor += 8; }
    let mask = null;
    if (masked) { if (cursor + 4 > buffer.length) break; mask = buffer.subarray(cursor, cursor + 4); cursor += 4; }
    if (cursor + length > buffer.length) break;
    const payload = Buffer.from(buffer.subarray(cursor, cursor + length));
    if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    frames.push({ fin, opcode, payload });
    offset = cursor + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

/**
 * 把一个已 upgrade 的 socket 变成 WebSocket 连接。onMessage(text) 收文本帧；返回 { send(text), close(), state() }。
 * ping（0x9）回 pong（0xA）；close（0x8）回 close 并关 socket。
 */
export function attachWebSocket(socket, head, { onMessage, onClose } = {}) {
  const state = { open: true };
  let rest = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  const send = (text) => { if (state.open) socket.write(encodeFrame(0x1, text)); };
  const handle = (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    const { frames, rest: remaining } = decodeFrames(rest);
    rest = remaining;
    for (const frame of frames) {
      if (frame.opcode === 0x8) { close(); return; }
      if (frame.opcode === 0x9) { if (state.open) socket.write(encodeFrame(0xA, frame.payload)); continue; }
      if (frame.opcode === 0x1 && frame.fin) onMessage?.(frame.payload.toString('utf8'));
    }
  };
  const close = () => {
    if (!state.open) return;
    state.open = false;
    try { socket.write(encodeFrame(0x8)); } catch { /* socket 已断 */ }
    socket.end();
    onClose?.();
  };
  // 升级握手后 head 里可能已经带着第一帧（客户端紧接着发的）；先挂监听再处理 head，避免竞态
  socket.on('data', handle);
  socket.on('close', () => { if (state.open) { state.open = false; onClose?.(); } });
  socket.on('error', () => { if (state.open) { state.open = false; onClose?.(); } });
  if (rest.length) handle(Buffer.alloc(0));
  return { send, close, state: () => (state.open ? 'open' : 'closed') };
}

/** 升级握手：校验路径与 Upgrade 头，算 Sec-WebSocket-Accept，回 101 并带子协议。失败回 400。 */
export function acceptUpgrade(req, socket, head, { path = '/api/webgalsync', onConnection } = {}) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const key = req.headers['sec-websocket-key'];
  const upgrade = String(req.headers.upgrade ?? '').toLowerCase();
  if (pathname !== path || upgrade !== 'websocket' || !key) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  const protocols = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
  const negotiated = protocols.includes(SUBPROTOCOL) ? `Sec-WebSocket-Protocol: ${SUBPROTOCOL}\r\n` : '';
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${negotiated}\r\n`);
  socket.setNoDelay(true);
  return onConnection ? onConnection(socket, head) : null;
}

export const SYNC_PATH = '/api/webgalsync';
export const SYNC_SUBPROTOCOL = SUBPROTOCOL;
