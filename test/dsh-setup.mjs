// 让 tools.test.js 在 DSH 的 Electron 运行时下把 @deepseek-ai/* 解析到 dsh 安装目录，
// 从而用真实的 defineTool 与 JSON Schema 校验来测工具层。用法见 test/dsh-tests.ps1。
import { register } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.env.DSH_INSTALL_DIR) throw new Error('DSH_INSTALL_DIR is required (run through test/dsh-tests.ps1)');
register(pathToFileURL(path.join(import.meta.dirname, 'dsh-hooks.mjs')));
