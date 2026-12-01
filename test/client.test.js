// 用工作区的 devDependency React 模拟浏览器 loader 环境：假 window.__ModuleLoader__ + 真实 React，
// 执行 client.js 的 factory，再用记录型假 ctx 调 apply，确认注册调用与 inject 回调形状。
// 不能替代真实浏览器渲染。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const SOURCE = new URL('../client.js', import.meta.url);
const requireReact = (id) => { if (id === 'react') return React; throw new Error(`unexpected require: ${id}`); };

/** 执行 client.js 并返回它向 __ModuleLoader__ 注册的 { id, factory }。 */
function loadClientSpec() {
  let spec;
  globalThis.window = { __ModuleLoader__: { load: (s) => { spec = s; } }, open: () => {}, confirm: () => true };
  new Function('window', 'require', readFileSync(SOURCE, 'utf8'))(globalThis.window, requireReact);
  return spec;
}

/** 记录型 ctx：收集 effect、slot 与 tab 注册；写入通道都是可断言的占位函数。 */
function fakeCtx() {
  const calls = { effects: [], tabTypes: [], slotRegisters: [], slotInjects: [] };
  const ctx = {
    locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
    remote: {
      workspaceFiles: { search: async () => ({ ok: true, value: { matches: [] } }), read: async () => ({ ok: false, error: new Error('x') }) },
      commands: { execute: async () => ({ ok: true, value: { result: { kind: 'success', text: 'done' } } }) },
    },
    fileUpload: { upload: async () => ({ ok: false, error: new Error('no upload') }) },
    sidebarRight: { float() {}, dock() {} },
    effect: (fn) => fn(),
    sidebarRightTabs: { register: (def) => { calls.tabTypes.push(def); return () => {}; } },
    slots: {
      inject: (name, cb) => { calls.slotInjects.push(name); return cb(); },
      register: (opts, Component) => { calls.slotRegisters.push({ opts, Component }); return () => {}; },
    },
  };
  return { ctx, calls };
}

test('client.js registers under the bundle id and exports the required services', () => {
  const spec = loadClientSpec();
  assert.equal(spec.id, '@local/dsh-webgal');
  const mod = spec.factory(requireReact);
  assert.deepEqual(mod.inject, ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote.workspaceFiles', 'remote.commands', 'fileUpload']);
  assert.equal(typeof mod.apply, 'function');
});

test('apply registers a webgal tab type with a guide entry and a keyed pane body under the same id', () => {
  const mod = loadClientSpec().factory(requireReact);
  const { ctx, calls } = fakeCtx();
  mod.apply(ctx);

  assert.equal(calls.tabTypes.length, 1);
  const type = calls.tabTypes[0];
  assert.equal(type.id, '@local/dsh-webgal');
  assert.equal(type.kind, 'webgal');
  assert.equal(type.priority, 'extension');
  assert.equal(type.title(), 'WebGAL 工程', 'zh locale');
  assert.equal(type.guide[0].title(), 'WebGAL 工程');

  assert.deepEqual(calls.slotInjects, ['sidebar.right.pane.tab']);
  assert.equal(calls.slotRegisters.length, 1);
  const body = calls.slotRegisters[0];
  assert.equal(body.opts.name, 'sidebar.right.pane.tab');
  assert.equal(body.opts.key, type.id, 'body key equals type id');
  assert.equal(typeof body.Component, 'function');

  const props = body.opts.inject('session-1');
  assert.equal(props.sessionId, 'session-1');
  assert.equal(props.files, ctx.remote.workspaceFiles, 'reads go through remote.workspaceFiles');
  assert.equal(props.commands, ctx.remote.commands, 'writes go through remote.commands');
  assert.equal(props.fileUpload, ctx.fileUpload, 'dropped files are staged through ctx.fileUpload');
  assert.equal(props.sidebarRight, ctx.sidebarRight, 'pop-out uses the sidebar face');
  assert.equal(props.locale, 'zh-CN');
});

test('the panel renders localized loading and no-project states through React', async () => {
  const mod = loadClientSpec().factory(requireReact);
  const { ctx, calls } = fakeCtx();
  mod.apply(ctx);
  const Panel = calls.slotRegisters[0].Component;
  const { files, commands, fileUpload } = ctx.remote;
  const props = { sessionId: 's', files, commands, fileUpload, sidebarRight: ctx.sidebarRight };

  // 服务端渲染不跑 useEffect，所以只能看到初始 loading 态；它验证了组件能无错渲染并按 locale 取词。
  assert.match(renderToStaticMarkup(React.createElement(Panel, { ...props, locale: 'zh-CN' })), /正在读取工程状态/);
  assert.match(renderToStaticMarkup(React.createElement(Panel, { ...props, locale: 'en' })), /Reading project status/);
});

test('a loaded project renders the overview: preview frame, chapters, diagnostics, asset zones and pop-out', () => {
  const status = {
    title: '爱素糖', story: { title: '爱素糖', characters: [{ id: 'soyo', name: '祥子' }], chapters: [{ id: 'ch1', title: '放学后', scene: 'chapter1.txt', branches: [{ label: '去天台', to: 'ch2' }] }, { id: 'ch2', title: '文化祭', scene: '' }] },
    scenes: ['chapter1.txt', 'start.txt'], assets: { background: ['sunset_sky.jpg'], scene: ['chapter1.txt', 'start.txt'] }, assetSources: { 'background/sunset_sky.jpg': 'placeholder' },
    diagnostics: [{ file: 'chapter1.txt', line: 3, severity: 'error', code: 'ASSET_NOT_FOUND', message: 'missing' }], diagnosticsTruncated: 0,
    summary: { files: 2, errors: 1, warnings: 0 }, preview: 'http://127.0.0.1:7904/', updatedAt: '2026-12-01T00:00:00.000Z',
  };
  const html = renderLoaded(status, { 0: { status, path: 'examples/ansugar/.webgal-status.json' } });
  assert.match(html, /<iframe[^>]+src="http:\/\/127\.0\.0\.1:7904\/"[^>]+aspect-ratio:16 ?\/ ?9/, 'game frame is embedded at 16:9');
  assert.match(html, /弹出横屏窗口/);
  assert.match(html, /放学后/, 'chapter titles render');
  assert.match(html, /title="打开脚本 ch2\.txt"[^>]*><strong>文化祭/, 'a chapter without a scene falls back to <id>.txt');
  assert.match(html, /未写/, 'and is marked unwritten');
  assert.match(html, /去天台→ch2/, 'branches render');
  assert.match(html, /chapter1\.txt:3/, 'diagnostics render with file:line');
  assert.match(html, /background/, 'asset zones render');
  assert.match(html, /sunset_sky\.jpg/);
  assert.match(html, />占位</, 'placeholder assets carry a badge');
  assert.match(html, /title="拖到这里替换: background\/sunset_sky\.jpg"/, 'existing assets are drop targets for same-name replacement');
  assert.match(html, /1 个错误需要修复/);
  assert.doesNotMatch(html, /grid-template-columns/, 'narrow container stays single-column (width unmeasured)');
});

test('the outline editor renders every story field and the script editor shows the dirty state and per-file diagnostics', () => {
  const status = {
    title: 'T', story: { title: 'T', premise: 'P', notes: 'N', characters: [{ id: 'soyo', name: '祥子', role: '主角', figure: 'figure/soyo.png' }], chapters: [{ id: 'ch1', title: '放学后', scene: 'chapter1.txt', summary: 'S', branches: [{ label: '去天台', to: 'ch2' }] }, { id: 'ch2' }] },
    scenes: ['chapter1.txt'], assets: {}, diagnostics: [{ file: 'chapter1.txt', line: 2, severity: 'warning', code: 'ORPHAN_SCENE', message: 'orphan' }],
    diagnosticsTruncated: 0, summary: { files: 1, errors: 0, warnings: 1 }, preview: null, updatedAt: null,
  };
  const outline = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'outline' });
  assert.match(outline, /编辑大纲/);
  for (const text of ['故事前提', '设定笔记', '添加人物', '添加章节', 'figure\/soyo\.png', '去天台', '— 去向 —', '<option value="ch2" selected="">ch2</option>']) assert.match(outline, new RegExp(text), text);
  assert.match(outline, /启动预览/, 'preview can be started from any view');

  const script = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content: 'WebGAL:Hi;\n', saved: 'WebGAL:Hi;\njumpLabel:end;\n', jumpLine: 2, chapterId: null } });
  assert.match(script, /脚本编辑/);
  assert.match(script, /有未保存的修改/);
  assert.match(script, /WebGAL:Hi;&#x27;|WebGAL:Hi;/, 'textarea shows the scene text');
  assert.match(script, /chapter1\.txt:2/, 'diagnostics filtered to the open scene');
  assert.match(script, /Ctrl\+S/, 'save hint');
  assert.doesNotMatch(script, /Agent 改了这个文件/, 'no conflict banner without a conflict');

  const conflict = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content: 'WebGAL:mine;\n', saved: 'WebGAL:Hi;\n', hash: 'x', conflict: true } });
  assert.match(conflict, /Agent 改了这个文件/);
  assert.match(conflict, /重新加载（丢弃我的修改）/);
  assert.match(conflict, /仍然覆盖/);
});

/** 用状态注入做服务端渲染：第 n 个 useState（Panel 自己的 hook 顺序）用 overrides[n] 替代初值。 */
function renderLoaded(status, overrides) {
  let index = 0;
  const ShimReact = { ...React, useState: (init) => { const r = React.useState(init); const value = overrides[index++]; return value === undefined ? r : [value, r[1]]; } };
  const spec = loadClientSpec();
  const mod = spec.factory((id) => { if (id === 'react') return ShimReact; throw new Error(`unexpected require: ${id}`); });
  const { ctx, calls } = fakeCtx();
  mod.apply(ctx);
  return renderToStaticMarkup(React.createElement(calls.slotRegisters[0].Component, {
    sessionId: 's', files: ctx.remote.workspaceFiles, commands: ctx.remote.commands, fileUpload: ctx.fileUpload, sidebarRight: ctx.sidebarRight, locale: 'zh-CN',
  }));
}

test('subscribeChanges stops the follower through a bound dispose and survives a late or failing stream', async () => {
  const mod = loadClientSpec().factory(requireReact);
  // workspaceFiles.changes 返回的 Follower 的真实形状：只有 dispose()（依赖 this），没有 unsubscribe
  const makeFollower = () => ({
    disposed: 0,
    dispose() { if (this === undefined || this.disposed === undefined) throw new TypeError("Cannot read properties of undefined (reading 'disposed')"); this.disposed += 1; },
    async *[Symbol.asyncIterator]() { yield { kind: 'ready' }; yield { kind: 'change' }; await new Promise(() => {}); },
  });
  const follower = makeFollower();
  const seen = [];
  const stop = mod.subscribeChanges({ changes: async () => follower }, 's', () => seen.push('change'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(seen, ['change'], 'change frames reach the callback');
  assert.doesNotThrow(() => stop(), 'cleanup must call dispose on the follower, never unbound');
  assert.ok(follower.disposed >= 1, 'the follower was disposed');
  // 卸载发生在流就绪之前：晚到的 follower 也要被 dispose，不能泄漏
  const late = makeFollower();
  let resolveChanges;
  const stopLate = mod.subscribeChanges({ changes: () => new Promise((resolve) => { resolveChanges = resolve; }) }, 's', () => {});
  stopLate();
  resolveChanges(late);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(late.disposed, 1);
  // 流本身不可用：吞掉，面板退回手动刷新
  assert.doesNotThrow(() => mod.subscribeChanges({ changes: async () => { throw new Error('no watch'); } }, 's', () => {})());
});

test('static review guards: theme tokens exist, two-column grid only in the wide branch, write channel shapes', () => {  const src = readFileSync(SOURCE, 'utf8');
  // 只用宿主 design-platform.css / Theme inspect 里真实存在的 token（已逐一核实），不再有 danger/warning/accent 等不存在的名字
  const used = [...new Set([...src.matchAll(/var\((--dsw-alias-[a-z0-9-]+)\)/g)].map((m) => m[1]))];
  for (const token of used) assert.ok(/--dsw-alias-(state-error-primary|state-warn-label|state-warn-primary|button-primary-fill|button-primary-hover|label-on-color|label-primary|bg-layer-1|border-l2|label-secondary|label-tertiary|interactive-bg-hover)$/.test(token), `unexpected token ${token}`);
  assert.ok(!/--dsw-alias-color-/.test(src), 'no made-up --dsw-alias-color-* names');
  // 对比度：输入框与次级按钮用 layer-1 填充和 border-l2，不再透明贴底
  assert.match(src, /field: \{.*background: T\.layer1/);
  assert.match(src, /textarea: \{.*background: T\.layer1/);
  assert.match(src, /const fill = primary \? T\.primaryFill : T\.layer1/);
  assert.equal(src.split('\n').filter((l) => l.includes('T.label3')).length, 1, 'tertiary label only on the footer timestamp');
  // 单列是默认布局；唯一的 grid 出现在“宽容器且在概览”的分支里
  const grids = src.split('\n').filter((line) => /gridTemplateColumns/.test(line));
  assert.equal(grids.length, 1);
  assert.match(grids[0], /wide \? \{/);
  assert.match(src, /const wide = width >= WIDE_WIDTH && view === 'overview'/);
  assert.match(src, /aspectRatio: '16 \/ 9'/, 'game frame keeps the 16:9 aspect instead of stretching');
  assert.ok(!/action: start/.test(src), 'copy does not leak tool argument syntax');
  assert.match(src, /respectGitignore: false/, 'status file is found even when gitignored');
  assert.match(src, /excludedPaths: \[\]/, 'search request carries every required wire field');
  assert.match(src, /mode: 'no-cors'/, 'preview liveness probe does not trip CORS');
  // 写入通道：命令行 + 文件回执附件（dsh-commands CommandSubmitAttachment 的 file 变体）
  assert.match(src, /`\/webgal \$\{JSON\.stringify\(req\)\}`/);
  assert.match(src, /\{ type: 'file', receiptId: uploaded\.value\.receiptId \}/);
  assert.match(src, /commands\.execute\(sessionId, /);
});
