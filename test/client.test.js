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
  globalThis.window = { __ModuleLoader__: { load: (s) => { spec = s; } }, open: () => {} };
  new Function('window', 'require', readFileSync(SOURCE, 'utf8'))(globalThis.window, requireReact);
  return spec;
}

/** 记录型 ctx：收集 effect、slot 与 tab 注册。 */
function fakeCtx() {
  const calls = { effects: [], tabTypes: [], slotRegisters: [], slotInjects: [] };
  const ctx = {
    locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
    remote: { workspaceFiles: { search: async () => ({ ok: true, value: { matches: [] } }), read: async () => ({ ok: false, error: new Error('x') }) } },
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
  assert.deepEqual(mod.inject, ['slots', 'locale', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles']);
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
  assert.equal(typeof props.files.search, 'function');
  assert.equal(typeof props.files.read, 'function');
  assert.equal(props.locale, 'zh-CN');
});

test('the panel renders localized loading and no-project states through React', async () => {
  const mod = loadClientSpec().factory(requireReact);
  const { ctx, calls } = fakeCtx();
  mod.apply(ctx);
  const Panel = calls.slotRegisters[0].Component;
  const files = ctx.remote.workspaceFiles;

  // 服务端渲染不跑 useEffect，所以只能看到初始 loading 态；它验证了组件能无错渲染并按 locale 取词。
  assert.match(renderToStaticMarkup(React.createElement(Panel, { sessionId: 's', files, locale: 'zh-CN' })), /正在读取工程状态/);
  assert.match(renderToStaticMarkup(React.createElement(Panel, { sessionId: 's', files, locale: 'en' })), /Reading project status/);
});

test('static review guards: theme tokens exist, layout is single-column, no tool-parameter syntax in copy', () => {
  const src = readFileSync(SOURCE, 'utf8');
  // 只用宿主 design-platform.css 里真实存在的 token（已逐一核实），不再有 danger/warning/accent 等不存在的名字
  const used = [...new Set([...src.matchAll(/var\((--dsw-alias-[a-z0-9-]+)\)/g)].map((m) => m[1]))];
  for (const token of used) assert.ok(/--dsw-alias-(state-error-primary|state-warn-label|button-primary-fill|button-primary-hover|label-on-color|border-l1|label-secondary|label-tertiary|interactive-bg-hover)$/.test(token), `unexpected token ${token}`);
  assert.ok(!/--dsw-alias-color-/.test(src), 'no made-up --dsw-alias-color-* names');
  assert.ok(!/gridTemplateColumns/.test(src), 'single column layout');
  assert.ok(!/action: start/.test(src), 'copy does not leak tool argument syntax');
  assert.match(src, /respectGitignore: false/, 'status file is found even when gitignored');
  assert.match(src, /excludedPaths: \[\]/, 'search request carries every required wire field');
  assert.match(src, /mode: 'no-cors'/, 'preview liveness probe does not trip CORS');
});
