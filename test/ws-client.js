// 测试用的极简 RFC 6455 客户端：模拟 WebGAL 的「编辑器同步 V1」页面。握手 → send(JSON) → next() 取下一条文本消息。
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { SYNC_PATH, SYNC_SUBPROTOCOL, decodeFrames, encodeFrame } from '../src/websocket.js';

export function connectSync(baseUrl) {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(baseUrl);
    const key = randomBytes(16).toString('base64');
    const req = http.request({ host: hostname, port, path: SYNC_PATH, headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Protocol': SYNC_SUBPROTOCOL,
    } });
    req.on('upgrade', (res, socket, head) => {
      const expected = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
      const queue = [];
      let waiter = null;
      const pump = () => { if (waiter && queue.length) { const w = waiter; waiter = null; w(queue.shift()); } };
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        for (;;) {
          const { frames, rest } = decodeFrames(buffer);
          buffer = rest;
          if (frames.length === 0) break;
          for (const frame of frames) if (frame.opcode === 0x1 && frame.fin) queue.push(JSON.parse(frame.payload.toString('utf8')));
        }
        pump();
      });
      socket.on('error', () => {});
      resolve({
        accept: res.headers['sec-websocket-accept'],
        acceptOk: res.headers['sec-websocket-accept'] === expected,
        protocol: res.headers['sec-websocket-protocol'],
        send: (message) => socket.write(encodeFrame(0x1, JSON.stringify(message))),
        next: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((done) => { waiter = done; pump(); })),
        close: () => new Promise((done) => { socket.once('close', done); socket.write(encodeFrame(0x8)); setTimeout(() => { socket.destroy(); done(); }, 500); }),
      });
    });
    req.on('response', (res) => reject(new Error(`no upgrade: ${res.statusCode}`)));
    req.on('error', reject);
    req.end();
  });
}
