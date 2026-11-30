import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

export const DEFAULT_PORT = 8089;
export const DEFAULT_HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', '.skel': 'application/octet-stream', '.atlas': 'text/plain; charset=utf-8',
};

/** 把 URL 路径映射到 root 内的文件：目录默认取 index.html；越界、解码失败或不存在返回 null。 */
export function resolveRequestPath(root, urlPath) {
  const base = path.resolve(root);
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  let target = path.resolve(base, '.' + path.posix.normalize('/' + decoded));
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  if (existsSync(target) && statSync(target).isDirectory()) target = path.join(target, 'index.html');
  return existsSync(target) ? target : null;
}

/** 处理一次静态请求：GET/HEAD 返回文件，其他方法 405，找不到或越界 404。 */
export function createStaticHandler(root) {
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const file = resolveRequestPath(root, new URL(req.url, 'http://localhost').pathname);
    if (file === null) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': statSync(file).size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).pipe(res);
  };
}

/** 启动静态服务；port 为 0 时由系统分配。 */
export function startPreview(root, { port = DEFAULT_PORT, host = DEFAULT_HOST } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer(createStaticHandler(root));
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = server.address().port;
      resolve({
        root: path.resolve(root),
        host,
        port: actual,
        url: `http://${host}:${actual}/`,
        close: () => new Promise(done => server.close(done)),
      });
    });
  });
}

/** 按工程目录管理预览服务：同一工程只跑一个实例；stopAll 供插件卸载时调用。 */
export function createPreviewManager() {
  const running = new Map();
  const status = root => {
    const session = running.get(root);
    return session ? { running: true, url: session.url, port: session.port } : { running: false };
  };
  const stop = async root => {
    const session = running.get(root);
    if (session) { await session.close(); running.delete(root); }
    return { running: false };
  };
  return {
    async start(root, port) {
      if (!running.has(root)) running.set(root, await startPreview(root, { port }));
      return status(root);
    },
    stop,
    status,
    stopAll: () => Promise.all([...running.keys()].map(stop)),
  };
}
