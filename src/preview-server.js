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

/**
 * 合并两个目录的解析器：先在工程目录找，找不到再到运行时目录找。
 * game/ 下永远只从工程读（工程覆盖引擎自带的示例游戏），所以运行时目录里的 game/ 不可达。
 */
export function createMergedResolver(root, runtimeDir) {
  return (urlPath) => {
    const own = resolveRequestPath(root, urlPath);
    if (own !== null) return own;
    const normalized = path.posix.normalize('/' + (safeDecode(urlPath) ?? ''));
    if (normalized === '/game' || normalized.startsWith('/game/')) return null;
    return resolveRequestPath(runtimeDir, urlPath);
  };
}

function safeDecode(urlPath) {
  try { return decodeURIComponent(urlPath); } catch { return null; }
}

/**
 * 处理一次静态请求：GET/HEAD 返回文件，其他方法 405，找不到或越界 404。
 * startSceneRef.current 有值时（面板「从此幕试玩」），对 game/scene/start.txt 的请求改回一段
 * `changeScene:<scene>;`——引擎固定从 start.txt 开场，这样就能从任意一幕开始试玩而不用改磁盘上的 start.txt。
 * 其他场景文件照常；startSceneRef 清空后恢复真实文件。
 */
export function createStaticHandler(root, runtimeDir = null, { startSceneRef = null } = {}) {
  const resolve = runtimeDir ? createMergedResolver(root, runtimeDir) : (urlPath) => resolveRequestPath(root, urlPath);
  const sendText = (req, res, text) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : text);
  };
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const pinned = startSceneRef?.current;
    if (pinned && (safeDecode(pathname) ?? '').toLowerCase() === '/game/scene/start.txt') { sendText(req, res, `changeScene:${pinned};`); return; }
    const file = resolve(pathname);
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

/** 启动静态服务；port 为 0 时由系统分配。runtimeDir 存在时与工程目录合并托管。 */
export function startPreview(root, { port = DEFAULT_PORT, host = DEFAULT_HOST, runtimeDir = null, startSceneRef = null } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer(createStaticHandler(root, runtimeDir, { startSceneRef }));
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = server.address().port;
      resolve({
        root: path.resolve(root),
        runtimeDir: runtimeDir ? path.resolve(runtimeDir) : null,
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
    return session ? { running: true, url: session.url, port: session.port, runtimeDir: session.runtimeDir, runtime: session.runtime, startScene: session.startSceneRef.current } : { running: false };
  };
  const stop = async root => {
    const session = running.get(root);
    if (session) { await session.close(); running.delete(root); }
    return { running: false };
  };
  return {
    /**
     * runtimeDir：已安装的 WebGAL 运行时目录（可选）。给了就与工程目录合并托管；runtimeVersion 只用于状态展示。
     * startScene：钉住开场场景（面板「从此幕试玩」）；每次 start 都会重新设置——不带就是从头开始。
     */
    async start(root, port, { runtimeDir = null, runtimeVersion = null, startScene = null } = {}) {
      if (!running.has(root)) {
        const startSceneRef = { current: null };
        running.set(root, { ...await startPreview(root, { port, runtimeDir, startSceneRef }), runtime: runtimeVersion, startSceneRef });
      }
      running.get(root).startSceneRef.current = startScene;
      return status(root);
    },
    stop,
    status,
    stopAll: () => Promise.all([...running.keys()].map(stop)),
  };
}
