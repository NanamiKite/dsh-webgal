import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

/**
 * WebGAL 引擎运行时管理。
 *
 * 官方每个 Release 附带 WebGAL-<version>-web.zip：预编译的静态站点（index.html + JS + 资源），
 * 加上它自带的示例 game/。这里把 zip 安装到 runtimeDir 下的一个版本目录，预览时把运行时目录
 * 和工程目录合并托管——运行时文件从 runtimeDir 读，game/ 从工程读，不把几十 MB 复制进每个工程。
 *
 * zip 解压只用 Node 内置 zlib 实现 store/deflate 条目的读取，零依赖。
 */

const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

/** 读取 zip 的中央目录，返回条目列表：{ name, compression, compressedSize, size, localOffset }。 */
export function readZipEntries(buffer) {
  // 从尾部找 End of Central Directory
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip archive: end of central directory not found');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_DIR_SIGNATURE) throw new Error(`Corrupt zip: bad central directory entry ${n}`);
    const compression = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.push({ name, compression, compressedSize, size, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** 把一个条目的数据解出来（store 或 deflate）。 */
export function extractEntry(buffer, entry) {
  const o = entry.localOffset;
  if (buffer.readUInt32LE(o) !== LOCAL_HEADER_SIGNATURE) throw new Error(`Corrupt zip: bad local header for ${entry.name}`);
  const nameLength = buffer.readUInt16LE(o + 26);
  const extraLength = buffer.readUInt16LE(o + 28);
  const start = o + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (entry.compression === 0) return data;
  if (entry.compression === 8) return inflateRawSync(data); // zip 的 deflate 条目是 raw 流，没有 zlib 头
  throw new Error(`Unsupported zip compression ${entry.compression} for ${entry.name}`);
}

/** 解压 zip 到 destDir；返回写入的文件数。拒绝路径穿越。 */
export function extractZip(zipPath, destDir) {
  mkdirSync(destDir, { recursive: true });
  const buffer = readFileSync(zipPath);
  const entries = readZipEntries(buffer);
  const root = path.resolve(destDir);
  let files = 0;
  for (const entry of entries) {
    if (entry.name.endsWith('/')) continue;
    const target = path.resolve(root, entry.name);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`Zip entry escapes destination: ${entry.name}`);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, extractEntry(buffer, entry));
    files++;
  }
  return { files, destDir: root };
}

/**
 * 安装 WebGAL 运行时 zip 到 runtimeDir/<version>。version 缺省从 zip 文件名解析（WebGAL-4.6.7-web.zip → 4.6.7）。
 * 已存在的版本目录不重复解压（幂等）。
 * @returns { version, dir, files, alreadyInstalled }
 */
export function installRuntime(zipPath, runtimeDir, { version } = {}) {
  if (!existsSync(zipPath)) throw new Error(`Runtime zip not found: ${zipPath}`);
  if (!statSync(zipPath).isFile()) throw new Error(`Runtime zip is not a file: ${zipPath}`);
  const resolved = version ?? /^WebGAL-(.+?)-web\.zip$/i.exec(path.basename(zipPath))?.[1] ?? null;
  if (!resolved) throw new Error(`Cannot infer runtime version from ${path.basename(zipPath)}; pass version explicitly`);
  const dir = path.join(path.resolve(runtimeDir), resolved);
  if (existsSync(path.join(dir, 'index.html'))) return { version: resolved, dir, files: 0, alreadyInstalled: true };
  const { files } = extractZip(zipPath, dir);
  if (!existsSync(path.join(dir, 'index.html'))) {
    // 有些发布包会再套一层目录
    const inner = readdirSync(dir).map((name) => path.join(dir, name)).find((p) => statSync(p).isDirectory() && existsSync(path.join(p, 'index.html')));
    if (inner) return { version: resolved, dir: inner, files, alreadyInstalled: false };
  }
  return { version: resolved, dir, files, alreadyInstalled: false };
}

/** 列出 runtimeDir 下已安装的运行时版本。 */
export function listRuntimes(runtimeDir) {
  if (!existsSync(runtimeDir)) return [];
  return readdirSync(runtimeDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((name) => {
      const dir = path.join(runtimeDir, name);
      return existsSync(path.join(dir, 'index.html')) || readdirSync(dir).some((n) => existsSync(path.join(dir, n, 'index.html')));
    })
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

/** 解析某个版本的实际目录（可能套了一层）。缺省取最新已安装版本。返回 { dir, version } 或 null。 */
export function resolveRuntimeDir(runtimeDir, version) {
  const installed = listRuntimes(runtimeDir);
  if (installed.length === 0) return null;
  const pick = version ? installed.find((v) => v === version) : installed[0];
  if (!pick) return null;
  const dir = path.join(runtimeDir, pick);
  if (existsSync(path.join(dir, 'index.html'))) return { dir, version: pick };
  const inner = readdirSync(dir).map((name) => path.join(dir, name)).find((p) => statSync(p).isDirectory() && existsSync(path.join(p, 'index.html')));
  return inner ? { dir: inner, version: pick } : null;
}
