import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { SYNC_PATH, SYNC_SUBPROTOCOL, decodeFrames, encodeFrame } from '../src/websocket.js';
import { createSyncHub } from '../src/preview-server.js';
import { connectSync } from './ws-client.js';

const server = () => new Promise((resolve) => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => resolve(s)); });
const message = (type, extra = {}) => ({ kind: 'request', type, requestId: `r-${Math.random()}`, payload: {}, ...extra });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('frame codec round-trips small, medium and large payloads with and without masking', () => {
  for (const text of ['hi', 'x'.repeat(125), 'y'.repeat(126), 'z'.repeat(70000), '中文'.repeat(3000)]) {
    const unmasked = encodeFrame(0x1, text);
    assert.equal(decodeFrames(unmasked).frames[0].payload.toString('utf8'), text);
    // 客户端帧必须带掩码：手工掩一遍再解
    const mask = Buffer.from([1, 2, 3, 4]);
    const payload = Buffer.from(text, 'utf8');
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    const header = Buffer.alloc(payload.length < 126 ? 2 : payload.length < 65536 ? 4 : 10);
    header[0] = 0x81;
    if (payload.length < 126) header[1] = 0x80 | payload.length;
    else if (payload.length < 65536) { header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
    else { header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
    const { frames, rest } = decodeFrames(Buffer.concat([header, mask, payload]));
    assert.equal(frames[0].payload.toString('utf8'), text);
    assert.equal(rest.length, 0);
  }
  // 分片帧：第一片 FIN=0 被丢，第二片 FIN=1 内容解出
  const first = encodeFrame(0x1, 'ab');
  first[0] = 0x01;
  const { frames } = decodeFrames(Buffer.concat([first, encodeFrame(0x1, 'cd')]));
  assert.equal(frames[0].fin, false);
  assert.equal(frames[1].payload.toString(), 'cd');
});

test('a jump queued before the page connects is delivered right after registration', async t => {
  const httpServer = await server();
  const hub = createSyncHub();
  hub.attach(httpServer);
  t.after(() => { httpServer.closeAllConnections?.(); httpServer.close(); });
  assert.equal(hub.connected, 0);
  assert.equal(hub.syncScene('chapter2.txt', 0), true, 'queued while nobody is connected');
  assert.ok(hub.pending, 'the jump waits');

  const client = await connectSync(`http://127.0.0.1:${httpServer.address().port}/`);
  assert.equal(client.acceptOk, true, 'RFC 6455 accept token');
  assert.equal(client.protocol, SYNC_SUBPROTOCOL, 'the engine asks for this subprotocol and checks it');
  const reply = client.next();
  client.send(message('session.register-preview'));
  const registered = await reply;
  assert.equal(registered?.kind, 'response', `first frame after register should be the register response, got ${JSON.stringify(registered)}`);
  assert.equal(registered.type, 'session.register-preview');
  assert.match(registered.requestId, /^r-/);
  await sleep(20);
  assert.equal(hub.connected, 1);
  assert.equal(hub.pending, null, 'flushed');
  const jump = await client.next();
  assert.equal(jump.kind, 'request');
  assert.equal(jump.type, 'preview.command.sync-scene');
  assert.deepEqual(jump.payload, { sceneName: 'chapter2.txt', sentenceId: 0 });

  // 已连接时再跳：立刻推
  const again = client.next();
  hub.syncScene('ending.txt', 3);
  assert.deepEqual((await again).payload, { sceneName: 'ending.txt', sentenceId: 3 });

  // 页面推送的快照被记下
  client.send({ kind: 'event', type: 'stage.snapshot.updated', payload: { sceneName: 'ending.txt', sentenceId: 3, stageState: {} } });
  await sleep(30);
  assert.deepEqual(hub.snapshot, { sceneName: 'ending.txt', sentenceId: 3 });

  // 关闭：服务端回 close 帧，客户端集合清空
  await client.close();
  await sleep(30);
  assert.equal(hub.connected, 0);
});

test('upgrade requests for other paths or without a websocket key are refused', async t => {
  const httpServer = await server();
  const hub = createSyncHub();
  hub.attach(httpServer);
  t.after(() => { httpServer.closeAllConnections?.(); httpServer.close(); });
  const port = httpServer.address().port;
  const attempt = (path, headers) => new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    req.on('upgrade', () => resolve(101));
    req.on('error', () => resolve(0));
    req.end();
  });
  assert.equal(await attempt('/api/other', { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': randomBytes(16).toString('base64') }), 0, 'other paths: socket destroyed');
  assert.equal(await attempt(SYNC_PATH, { Connection: 'Upgrade', Upgrade: 'websocket' }), 400, 'missing key: 400');
});
