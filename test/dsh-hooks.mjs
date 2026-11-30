// Node 模块解析钩子：把裸包名 @deepseek-ai/* 的解析起点改到 dsh 安装目录内。
// 需要 ELECTRON_RUN_AS_NODE=1，由 Electron 提供 ASAR 内的文件读取。
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// DSH_INSTALL_DIR = <dsh>/node_modules/@deepseek-ai/dsh → 上三级是 CLI 包根目录
const parentURL = pathToFileURL(path.resolve(process.env.DSH_INSTALL_DIR, '..', '..', '..', 'package.json')).href;

export async function resolve(specifier, context, nextResolve) {
  // 链接安装的本地 bundle 从自身目录解析不到 DSH 安装目录内的包：把 DSH 包重定向到安装根。
  if (specifier.startsWith('@deepseek-ai/')) return nextResolve(specifier, { ...context, parentURL });
  return nextResolve(specifier, context);
}
