// 用工作区的 devDependency React 模拟浏览器 loader 环境：假 window.__ModuleLoader__ + 真实 React，
// 执行 client.js 的 factory，再用记录型假 ctx 调 apply，确认注册调用与 inject 回调形状。
// 只覆盖服务端渲染；主题、布局与交互要在 DSH 页面里查看。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseScene } from '../src/parser.js';
import { buildStoryGraph, edgePath as hostEdgePath, labelPoint as hostLabelPoint, traceLine as hostTraceLine } from '../src/story_graph.js';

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
  // 关联服务键按 Cordis 的 ":" 写法（DSH 0.4.0-alpha.1 起）；旧的 "." 键名只是静默兼容，不再声明
  assert.deepEqual(mod.inject, ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote:workspaceFiles', 'remote:commands', 'fileUpload']);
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
  assert.equal(type.title(), 'WebGAL', 'tab title is the bare name so the tab strip never truncates it');
  assert.equal(type.guide[0].title(), 'WebGAL 工程', 'the guide entry keeps the descriptive name');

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

const RUNNING = {
  title: '爱素糖', story: { title: '爱素糖', characters: [{ id: 'soyo', name: '祥子', figure: 'soyo.png' }, { id: 'anon', name: '爱音', figure: 'figure/anon.png' }, { id: 'ghost', name: '幻影', figure: 'missing.png' }], chapters: [{ id: 'ch1', title: '放学后', scene: 'chapter1.txt', branches: [{ label: '去天台', to: 'ch2' }] }, { id: 'ch2', title: '文化祭', scene: '' }] },
  scenes: ['chapter1.txt', 'start.txt'], sceneLines: { 'chapter1.txt': 24, 'start.txt': 0 }, assets: { background: ['sunset_sky.jpg'], figure: ['anon.png', 'soyo.png'], scene: ['chapter1.txt', 'start.txt'] }, assetSources: { 'background/sunset_sky.jpg': 'placeholder' },
  assetDescriptions: { 'background/sunset_sky.jpg': 'OpenGameArt 的黄昏天空' }, assetRefs: { 'background/sunset_sky.jpg': [{ scene: 'chapter1.txt', line: 4 }, { scene: 'start.txt', line: 2 }] },
  assetMtimes: { 'background/sunset_sky.jpg': 't1', 'figure/soyo.png': 't2', 'figure/anon.png': 't2' },
  diagnostics: [{ file: 'chapter1.txt', line: 3, severity: 'error', code: 'ASSET_NOT_FOUND', message: 'missing' }], diagnosticsTruncated: 0,
  summary: { files: 2, errors: 1, warnings: 0 }, preview: 'http://127.0.0.1:7904/', previewRuntime: '4.6.7', previewScene: null, previewSync: true, updatedAt: '2026-12-01T00:00:00.000Z',
};

test('the overview shows one compact top bar: lint pill, running preview as ● :port + stop, tabs, refresh', () => {
  const html = renderLoaded(RUNNING, { 0: { status: RUNNING, path: 'examples/ansugar/.webgal-status.json' } });
  assert.match(html, /title="1 个错误, 0 个警告"[^>]*><span[^>]*><svg[^>]*>.*?<\/svg>1<\/span>/, 'lint pill shows the error count');
  assert.match(html, /<a href="http:\/\/127\.0\.0\.1:7904\/"[^>]*title="WebGAL 4\.6\.7 · http:\/\/127\.0\.0\.1:7904\/ · 在浏览器新标签页打开预览"[^>]*><span[^>]*><\/span>:7904<\/a>/,
    'a running preview is a ● :port link that opens a new tab; version and url live in its tooltip');
  assert.match(html, /title="停止预览"/, 'and a stop button');
  assert.doesNotMatch(html, /启动预览/, 'no start button while the preview runs');
  assert.match(html, /role="tablist"/);
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>总览</, 'overview is the selected tab');
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>大纲</);
  assert.match(html, /position:sticky/, 'the top bar sticks');
  assert.match(html, /title="刷新 · 最后更新 /, 'the snapshot time lives in the refresh tooltip');
  assert.doesNotMatch(html, />最后更新/, 'no footer timestamp');
});

test('the overview renders the game frame, diagnostics, chapter rows, orphan scenes, characters and asset zones', () => {
  const html = renderLoaded(RUNNING, { 0: { status: RUNNING, path: 'examples/ansugar/.webgal-status.json' } });
  assert.match(html, /<iframe[^>]+src="http:\/\/127\.0\.0\.1:7904\/"[^>]+aspect-ratio:16 ?\/ ?9/, 'game frame is embedded at 16:9');
  assert.match(html, /<button type="button" title="弹出独立窗口（横屏面板）"[^>]*><svg[^>]*><path d="M12\.5 6\.5v-2[^"]*"><\/path><\/svg><\/button>/, 'the pop-out button is a picture-in-picture glyph');
  assert.match(html, /<a href="[^"]+"[^>]*title="在浏览器新标签页打开预览"[^>]*><svg[^>]*><path d="M6 2\.5H3\.5[^"]*"><\/path><\/svg><\/a>/, 'the browser link keeps the box-with-arrow glyph, so the two exits are told apart');
  assert.doesNotMatch(html, /侧栏太窄|16:9 横屏/, 'no narrow-sidebar hint under the frame any more');
  assert.match(html, /chapter1\.txt:3/, 'diagnostics render with file:line');
  assert.match(html, /title="打开脚本 chapter1\.txt"[\s\S]*?<strong[^>]*>放学后/, 'chapter rows open the script editor');
  assert.match(html, /title="打开脚本 ch2\.txt"[\s\S]*?<strong[^>]*>文化祭/, 'a chapter without a scene falls back to <id>.txt');
  assert.match(html, /未写/, 'and is marked unwritten');
  assert.match(html, /去天台 → 文化祭/, 'branches render as chips that name the target chapter');
  // 分支胶囊可点（打开目标章节的脚本），hover 高亮由父级 state 完成；目标不存在的分支仍是纯文本
  assert.match(html, /<button type="button" title="打开脚本 ch2\.txt"[^>]*>去天台 → 文化祭<\/button>/, 'a branch is a button that opens the target chapter');
  // 行级联动：hover 浮现「从此幕试玩」；文件名旁「n 行」/「空」与 Lint 圆点；两张卡片各有 +
  assert.equal((html.match(/title="从此幕试玩"/g) ?? []).length, 3, 'every chapter and other-scene row has a play-from-here button');
  assert.match(html, /24 行/, 'line count next to the scene file');
  assert.match(html, /style="[^"]*var\(--wg-warn\)[^"]*">空</, 'an empty scene is flagged 空');
  assert.match(html, /<span title="1 个错误, 0 个警告" aria-label="1 个错误, 0 个警告" style="[^"]*var\(--wg-danger\)/, 'a red dot carries the lint counts for the file');
  assert.match(html, /title="新建章节"/);
  assert.match(html, /title="新建场景"/);
  // 页面已连上编辑器同步：预览卡片挂「已连接」胶囊，▶ 走 WebSocket 跳幕（不钉、不重载），重新加载按钮保持普通语义
  assert.match(html, /已连接 · ▶ 直接跳幕/, 'a connected page shows the sync chip');
  assert.doesNotMatch(html, /▶ 从 chapter2\.txt 开始|title="从头重新加载"/, 'nothing is pinned while the page is connected');
  assert.match(html, /title="重新加载游戏画面"/);
  assert.doesNotMatch(html, /title="从此幕试玩" disabled=""/, '▶ is enabled when idle');
  assert.doesNotMatch(html, /<li/, 'lists are row cards, not bullets');
  // 没登记到大纲的场景文件（start.txt）单独一块，照样能点进脚本编辑
  assert.match(html, /其他场景 · 1/);
  assert.match(html, /title="打开脚本 start\.txt"[\s\S]*?<code[^>]*>start\.txt</);
  assert.match(html, /title="打开脚本 start\.txt"[^>]*><div style="flex:1;min-width:0;[^"]*"><code/, 'other-scene rows stretch their content so the arrow sits at the far right like chapter rows');
  // 资源区：空的分类居中一句拖拽提示；有文件的分类只在标题栏给一个 +，条目是替换目标
  assert.equal((html.match(/拖到这里，或点击选择文件/g) ?? []).length, 2, 'one drag hint per empty kind only (bgm, vocal)');
  assert.match(html, /title="添加文件 · background"/);
  assert.match(html, /title="添加文件 · figure"/);
  assert.match(html, /sunset_sky\.jpg/);
  assert.match(html, />占位</, 'placeholder assets carry an amber badge');
  assert.match(html, /title="拖到这里替换: background\/sunset_sky\.jpg"/, 'existing assets are drop targets for same-name replacement');
  assert.match(html, /src="http:\/\/127\.0\.0\.1:7904\/game\/background\/sunset_sky\.jpg\?v=t1"/, 'image assets show a thumbnail served by the preview, versioned by mtime');
  // 资源条目第二行：描述 · n 处引用（n 是 Host 下发的引用位置数）；多处引用是可点按钮，浮层逐条列出 scene : L行
  assert.match(html, /OpenGameArt 的黄昏天空/, 'description fills the second line');
  assert.match(html, /<button type="button" title="2 处引用，点击跳转" aria-expanded="false"[^>]*>2 处引用<\/button>/, 'multi-site reference is a button that opens a popover');
  // 缩略图：背景 16:9 可点击放大（不与替换 / 删除冲突：各自 stopPropagation），立绘带棋盘格底纹
  assert.match(html, /<button type="button" title="放大预览 · sunset_sky\.jpg"[^>]*><img[^>]*src="http:\/\/127\.0\.0\.1:7904\/game\/background\/sunset_sky\.jpg\?v=t1"/, 'background thumbnails are enlarge buttons');
  assert.match(html, /width:64px;height:36px/, 'background thumbnails are 16:9');
  assert.match(html, /<img src="http:\/\/127\.0\.0\.1:7904\/game\/figure\/soyo\.png\?v=t2" alt="" title="soyo\.png" loading="lazy" style="[^"]*conic-gradient/, 'figure thumbnails sit on a checkerboard');
  assert.match(html, /title="放大预览 · soyo\.png"/);
  // 人物行立绘：无论大纲写的是 "soyo.png" 还是 "figure/anon.png"，都走与 figure 资源区相同的 game/figure/<file> 路径；文件不在 figure/ 下就显示路径文本而不是裂图
  assert.equal((html.match(/src="http:\/\/127\.0\.0\.1:7904\/game\/figure\/soyo\.png\?v=t2"/g) ?? []).length, 2, 'figure zone and character row share one URL');
  assert.match(html, /src="http:\/\/127\.0\.0\.1:7904\/game\/figure\/anon\.png\?v=t2"/);
  assert.doesNotMatch(html, /game\/soyo\.png|game\/figure\/figure\//, 'bare and prefixed references never double a path segment');
  assert.match(html, /<code[^>]*>missing\.png</, 'an unknown figure falls back to its path text');
  // 来源标签：只有占位才显示；上传的普通素材不加标签
  assert.doesNotMatch(html, />上传</, 'no upload tag on regular assets');
  assert.doesNotMatch(html, /title="替换"[^>]*accept="/, 'replace inputs carry no accept filter: a .wav placeholder may be replaced by an .mp3/.ogg');
  // 布局：根容器填满宿主 tab body 成 flex 列，顶栏固定，主区自己滚动
  assert.match(html, /display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0;/, 'root is a flex column filling the host tab body');
  assert.match(html, /flex:1 1 auto;min-width:0;min-height:0;overflow-y:auto;padding:0 12px 12px/, 'main area is the scroll container');
  assert.match(html, /position:sticky;top:0;[^"]*margin:0 -12px 10px;padding:8px 12px/, 'bar sticks to the scroll area and keeps 12px side padding');
  assert.doesNotMatch(html, /grid-template-columns/, 'narrow container stays single-column (width unmeasured)');
});

test('without a running preview the top bar offers start, thumbnails and audio fall back to disabled placeholders', () => {
  const status = { ...RUNNING, preview: null, previewRuntime: null, previewSync: false, sceneLines: undefined, summary: { files: 2, errors: 0, warnings: 1 }, assets: { ...RUNNING.assets, bgm: ['summer.mp3'] }, assetSources: { ...RUNNING.assetSources, 'bgm/summer.mp3': 'placeholder' }, assetRefs: { 'bgm/summer.mp3': [] }, diagnostics: [], updatedAt: null };
  const html = renderLoaded(status, { 0: { status, path: 'examples/ansugar/.webgal-status.json' } });
  assert.match(html, /启动预览/);
  assert.match(html, /<svg[^>]*>.*?M3 8\.5l3 3 7-7.*?<\/svg>0<\/span>/, 'zero errors render as a green ✓ 0');
  assert.match(html, /title="0 个错误, 1 个警告"[^>]*><span[^>]*><svg.*?<\/svg>0<\/span><span[^>]*><svg.*?<\/svg>1<\/span>/, 'warnings ride along in amber');
  assert.match(html, /title="启动预览后可用"[^>]*disabled=""/, 'audio and thumbnails wait for the preview server');
  // 音频条目：占位标签与文件名同行（紧随其后），引用为 0 显示淡灰「未使用」
  assert.match(html, /<code[^>]*>summer\.mp3<\/code><span style="[^"]*var\(--wg-warn\)[^"]*">占位<\/span>/, 'the placeholder tag sits next to the file name on the same line');
  assert.match(html, /未使用/, 'a zero-site reference shows 未使用');
  assert.match(html, /<span style="color:var\(--wg-text-3\)">未使用<\/span>/, 'as a muted badge');
  // 有未使用素材时资源卡标题栏出现「清理未用 (N)」：本例 sunset_sky / soyo / anon / summer 都没有引用位置 → 4
  assert.match(html, /title="清理未使用的素材"[^>]*><svg.*?<\/svg> 清理未用 \(4\)<\/button>/, 'the clean-unused button counts unreferenced assets');
  assert.doesNotMatch(html, /诊断 · /, 'no diagnostics card when there is nothing to report');
  assert.doesNotMatch(html, /title="刷新 · /, 'refresh tooltip has no timestamp before the first snapshot');
});

test('the overview layout has three widths: a height-capped single column below 1080, and a sticky preview column beside a 440–520px management column above it', () => {
  const noPreview = { ...RUNNING, preview: null, previewRuntime: null, previewSync: false };
  const render = (status, width) => renderLoaded(status, { 0: { status, path: 'examples/ansugar/.webgal-status.json' }, 8: width });
  for (const width of [500, 850]) {
    const html = render(RUNNING, width);
    assert.doesNotMatch(html, /grid-template-columns/, `${width}px: single column`);
    assert.match(html, /background:var\(--wg-theatre\);max-height:clamp\(220px, 42vh, 400px\);overflow:hidden/, `${width}px: the preview theatre is capped at clamp(220px, 42vh, 400px)`);
    assert.match(html, /<iframe[^>]*style="width:100%;max-width:calc\(\(clamp\(220px, 42vh, 400px\) - 12px\) \* 16 \/ 9\);aspect-ratio:16 ?\/ ?9/, `${width}px: the frame is bounded by the cap × 16/9, so a mid-width sidebar never grows a half-screen block`);
    assert.match(html, /<code style="[^"]*white-space:nowrap;min-width:auto;[^"]*flex:none[^"]*">soyo<\/code>/, `${width}px: the character id tag never shrinks`);
  }
  const wide = render(RUNNING, 1400);
  assert.match(wide, /grid-template-columns:minmax\(0, 1fr\) minmax\(440px, 520px\)/, '1400px with a running preview: two columns, right column 440–520px');
  assert.doesNotMatch(wide, /position:sticky;top:54px/, 'the preview column is in natural flow, so it never covers the chapter card while scrolling');
  assert.match(wide, /max-height:calc\(100vh - 220px\)/, 'and its theatre may grow with the viewport height');
  // 双栏归属：左 = 预览 → 章节 → 诊断，右 = 其他场景 → 人物 → 资源（按 <h4> 标题出现顺序）
  const titles = (html) => [...html.matchAll(/<h4 style="[^"]*">([^<]*)<\/h4>/g)].map((m) => m[1].replace(/ · .*$/, '').replace(/WebGAL.*/, 'WebGAL'));
  assert.deepEqual(titles(wide), ['WebGAL', '章节', '诊断', '其他场景', '人物', '资源'], 'wide: chapters move under the preview on the left; the right column stacks other scenes, characters and assets');
  assert.match(wide, /<div style="display:grid;grid-template-columns:1fr;gap:8px">/, 'in the narrow right column every asset category stacks on a single column');
  const idle = render(noPreview, 1400);
  assert.doesNotMatch(idle, /grid-template-columns|position:sticky;top:54px/, '1400px without a running preview stays single-column (nothing to put beside)');
  assert.deepEqual(titles(render(RUNNING, 500)), ['WebGAL', '诊断', '章节', '其他场景', '人物', '资源'], 'narrow: preview → diagnostics → chapters → other scenes → characters → assets, unchanged');
  assert.match(render(RUNNING, 500), /<div style="display:flex;flex-wrap:wrap;gap:8px">/, 'single column keeps the wrapping two-per-row asset grid');
});

test('asset reference sites jump to the scene line, unused assets get a cleanup popover, and the story graph renders as an LR route canvas', () => {
  // 分支图用真实的 Host 推导（与快照同形）：start → chapter1（终幕，唯一出边断链）、chapter2 → chapter1 是回边（大纲分支）、chapter1 → nowhere 断链
  const statementsOf = (scenes) => Object.entries(scenes).flatMap(([scene, text]) => parseScene(text).map((s) => ({ ...s, scene })));
  const story = { title: 'T', characters: [], chapters: [{ id: 'ch1', title: '放学后', scene: 'chapter1.txt' }, { id: 'ch2', title: '文化祭', scene: 'chapter2.txt', branches: [{ label: '去天台', to: 'ch1' }] }] };
  const storyGraph = buildStoryGraph(statementsOf({ 'start.txt': 'changeScene:chapter1.txt;', 'chapter1.txt': 'choose:走:nowhere.txt|留:home;', 'chapter2.txt': 'WebGAL:完;' }), ['start.txt', 'chapter1.txt', 'chapter2.txt'], story);
  const status = {
    title: 'T', story, scenes: ['chapter1.txt', 'chapter2.txt', 'start.txt'], assets: { background: ['night_sky.jpg'], figure: ['soyo.png', 'anon.png'], bgm: [], vocal: [] },
    assetSources: { 'figure/anon.png': 'placeholder' }, assetMtimes: {},
    assetRefs: { 'background/night_sky.jpg': [{ scene: 'chapter1.txt', line: 4 }], 'figure/soyo.png': [{ scene: 'chapter2.txt', line: 2 }, { scene: 'start.txt', line: 1 }] },
    storyGraph, diagnostics: [{ file: 'chapter1.txt', line: 2, severity: 'warning', code: 'ORPHAN_SCENE', message: 'x' }], sceneLines: { 'chapter1.txt': 22, 'start.txt': 5 }, summary: { errors: 0, warnings: 1 }, preview: null, updatedAt: null,
  };
  const html = renderLoaded(status, { 0: { status, path: '.webgal-status.json' } });
  // 1 处引用：主色链接，title 指向 scene : L行；多处引用：按钮 + aria-expanded；0 处：淡灰 未使用
  assert.match(html, /<button type="button" title="chapter1\.txt : L4"[^>]*>1 处引用<\/button>/, 'a single site is a direct link naming scene : line');
  assert.match(html, /<button type="button" title="2 处引用，点击跳转" aria-expanded="false"[^>]*>2 处引用<\/button>/, 'multiple sites open a popover');
  assert.equal((html.match(/>未使用</g) ?? []).length, 1, 'anon.png has no sites → 未使用');
  // 清理未用 (1)：anon.png 没有引用；点击展开确认浮层
  assert.match(html, /清理未用 \(1\)<\/button>/, 'the clean-unused button counts unreferenced assets');
  const open = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 12: true });
  assert.match(open, /role="dialog" aria-label="清理未使用的素材"/, 'the cleanup popover opens from the title bar');
  assert.match(open, /<input type="checkbox" style="[^"]*" checked=""\/><span style="[^"]*">figure<\/span><span style="[^"]*">anon\.png<\/span><span style="[^"]*var\(--wg-warn\)[^"]*">占位<\/span>/, 'lists kind + file, checked by default, with the placeholder tag');
  assert.match(open, /删除选中的 1 个文件/, 'confirm names the picked count');
  // 画布：固定 280px 的点阵工程画布 + 工具栏（搜索 / 全部·仅异常 / 缩放 / 适应 / 全屏）+ 视口（首帧 1:1 停在 PAD，量到尺寸后再适应）
  assert.match(html, /<div data-graph="canvas" style="display:flex;flex-direction:column;height:280px;[^"]*border-radius:12px;border:1px solid #E2E8F0;background:#F8FAFC;overflow:hidden">/, 'the canvas is a fixed-height rounded container on the dot grid background');
  assert.match(html, /<input type="search" placeholder="搜索节点…" aria-label="搜索节点…"/, 'the toolbar starts with the node search box');
  assert.match(html, /<button type="button" aria-pressed="true" title="全部"[^>]*>全部<\/button><button type="button" aria-pressed="false" title="仅异常"[^>]*>仅异常<\/button>/, 'all / issues-only is a segmented toggle');
  for (const label of ['缩小', '放大', '适应画布（完整显示，不超过 100%）', '全屏展开（Esc 关闭）']) assert.match(html, new RegExp(`title="${label}" aria-label="${label}"`), `toolbar offers ${label}`);
  // 适应画布 = 画框套小框；全屏 = 向外双箭头——两个图标不同
  const glyph = (label) => { const k = html.indexOf(`title="${label}"`); return /<path d="([^"]+)"/.exec(html.slice(k, html.indexOf('</button>', k)))[1]; };
  assert.match(glyph('适应画布（完整显示，不超过 100%）'), /^M3 4\.5A1\.5 1\.5 0 0 1 4\.5 3h7.*zM5\.5 5\.5h5v5h-5z$/, 'fit-to-canvas draws a frame with an inner box');
  assert.match(glyph('全屏展开（Esc 关闭）'), /^M9\.5 2\.5h4v4M13\.5 2\.5 9 7/, 'fullscreen draws outward arrows');
  assert.match(html, /title="实际大小（100%，聚焦入口）"[^>]*>100%<\/button>/, 'the zoom readout doubles as the actual-size button');
  assert.match(html, /<div data-graph="viewport" role="group" aria-label="剧情分支图" style="position:relative;[^"]*cursor:grab;touch-action:none;overflow:hidden">/, 'the viewport pans (grab cursor) and owns its touch gestures');
  assert.match(html, /<svg width="100%" height="100%" style="position:absolute;inset:0;display:block;user-select:none"><g transform="translate\(16 16\) scale\(1\)">/, 'the SVG fills the viewport and only the inner <g> carries the pan / zoom transform (first frame rests at PAD, 1:1)');
  assert.match(html, /title="拖拽平移 · Ctrl \+ 滚轮缩放 · 点节点打开脚本 · 点连线 \/ 选项胶囊跳到那一行 · 节点上 ▶ 从此幕试玩" aria-label="[^"]*"[^>]*><svg[^>]*><path d="M6 6a2 2 0 1 1 3 1\.7/, 'the pan / zoom hint lives in the ? tooltip, not on the canvas');
  assert.doesNotMatch(html, /<span style="position:absolute;left:8;bottom:6px/, 'no hint text pressed into the canvas corner');
  // 连线：每种颜色一个箭头 marker；可点（role=link、cursor:pointer、透明 12px 命中线），tooltip 写明跳到哪一行；主干板岩蓝 1.75px 微透；
  // 回边 chapter2 → chapter1 是大纲分支（没有行号）绕到图下方的 loop，胶囊显示大纲文案；断链红色虚线
  assert.match(html, /<marker id="webgal-arrow-0-wg1"[^>]*><path d="M0 0L10 5L0 10z" fill="#475569"><\/path><\/marker>/, 'one arrowhead marker per lane colour');
  assert.match(html, /<filter id="webgal-node-shadow-wg1"[^>]*><feDropShadow[^>]*flood-color="#0F172A" flood-opacity="0\.12">/, 'node cards carry a soft drop shadow');
  const lane = (from, to) => { const k = html.indexOf(`data-from="${from}" data-to="${to}"`); return html.slice(k, html.indexOf('</g>', k)); };
  const trunk = lane('start.txt', 'chapter1.txt');
  assert.match(trunk, /role="link" tabindex="0" aria-label="→  \(start\.txt → chapter1\.txt\) · 跳到 start\.txt:1" style="[^"]*cursor:pointer">/, 'a script lane is a focusable link naming the scene:line it jumps to (sourceLine from the Host)');
  assert.match(trunk, /stroke="#475569" stroke-width="1\.75" stroke-opacity="0\.75" marker-end="url\(#webgal-arrow-0-wg1\)"/, 'the trunk lane is slate, 1.75px, slightly translucent');
  assert.match(trunk, /stroke="transparent" stroke-width="12" style="pointer-events:stroke"/, 'a 12px transparent hit path makes the thin lane clickable');
  const loop = lane('chapter2.txt', 'chapter1.txt');
  assert.match(loop, /aria-label="去天台  \(chapter2\.txt → chapter1\.txt\) · 打开脚本 chapter2\.txt"/, 'the lane tooltip lists every label on it; an outline-only lane just opens the source scene');
  assert.match(loop, /d="M[^"]*C[^"]*L[^"]*C[^"]*"/, 'a backward edge is routed in three segments around the cards');
  assert.match(html, /role="link" tabindex="0" aria-label="去天台  \(chapter2\.txt → chapter1\.txt\) · 打开脚本 chapter2\.txt" style="[^"]*cursor:pointer"><rect[^>]*height="16" rx="8" ry="8" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1"><\/rect><text[^>]*font-size="9\.5" font-weight="500" fill="#475569" text-anchor="middle" style="pointer-events:none">去天台<\/text>/, 'choose copy sits in a white capsule that is itself a link to the line');
  const broken = lane('chapter1.txt', 'nowhere.txt');
  assert.match(broken, /stroke="#DC2626" stroke-width="1\.75"[^>]*stroke-dasharray="4 3" marker-end="url\(#webgal-arrow-1-wg1\)"/, 'broken edges are red dashed (palette hex, no var() in SVG attributes) with their own arrowhead');
  // 节点卡：固定 172×52、左 3.5px 路线色条、12.5px 加粗标题 + 10.5px 等宽文件名、右上角微标；孤立琥珀虚线、缺失灰虚线
  const node = (file) => { const k = html.indexOf(`data-node="${file}"`); const next = html.indexOf('data-node="', k + 1); return html.slice(k, next < 0 ? html.indexOf('</svg>', k) : next); };
  assert.match(node('start.txt'), /data-role="start"[\s\S]*<rect x="16" y="[\d.]+" width="172" height="52" rx="10" ry="10" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1" filter="url\(#webgal-node-shadow-wg1\)"><\/rect><rect x="17" y="[\d.]+" width="3\.5" height="32" rx="1\.75" ry="1\.75" fill="#475569"><\/rect><text x="30" y="[\d.]+" font-size="12\.5" font-weight="700" fill="#1E293B"[^>]*>start\.txt<\/text>/, 'the entry has no outline title, so it shows the file name on one line over a slate bar');
  assert.match(node('start.txt'), /fill="#1E293B"[^>]*>start\.txt<\/text><text x="[\d.]+" y="[\d.]+" font-size="10\.5" fill="#94A3B8"[^>]*> · 5 行<\/text>/, 'the line count follows the file name lightly');
  assert.match(node('start.txt'), /font-size="9" font-weight="600" fill="#475569" text-anchor="middle">▶ 入口<\/text>/, '▶ 入口 badge');
  assert.match(node('chapter1.txt'), /data-role="ending"[\s\S]*font-weight="700" fill="#1E293B"[^>]*>放学后<\/text><text[^>]*font-size="10\.5" fill="#94A3B8" font-family="[^"]*"[^>]*>chapter1\.txt · 22 行<\/text>[\s\S]*font-size="9" font-weight="600" fill="#475569" text-anchor="middle">★ 终幕/, 'an outline chapter shows the Chinese title over the mono file name + line count and the ★ 终幕 badge');
  assert.match(node('chapter1.txt'), /<title>0 个错误, 1 个警告<\/title><circle[^>]*r="3\.5" fill="#D97706"/, 'a scene with a lint warning gets an amber status dot whose title lists the counts');
  assert.match(node('chapter1.txt'), /<title>放学后 · chapter1\.txt · 22 行 · 0 个错误, 1 个警告<\/title>/, 'the node tooltip carries lines and lint counts too');
  assert.doesNotMatch(node('chapter2.txt'), /<circle[^>]*r="3\.5"/, 'a clean scene shows no status dot');
  assert.match(node('chapter2.txt'), /data-role="orphan"[\s\S]*stroke="#D97706" stroke-width="1" stroke-dasharray="4 3"[\s\S]*>⚠ 孤立<\/text>/, 'an orphan node is amber dashed with the ⚠ badge');
  assert.match(node('nowhere.txt'), /stroke="#94A3B8" stroke-width="1" stroke-dasharray="4 3"[\s\S]*font-weight="700" fill="#94A3B8"[^>]*>nowhere\.txt/, 'a missing node is grey dashed with de-emphasised text');
  assert.match(html, /aria-label="打开脚本 chapter1\.txt"[^>]*style="cursor:pointer/, 'nodes are keyboard-focusable buttons that open the script');
  // 折叠：记忆为关时只留展开按钮
  const collapsed = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 13: false });
  assert.doesNotMatch(collapsed, /data-graph="canvas"/, 'collapsed: no canvas');
  assert.match(collapsed, /title="分支图"/, 'collapsed: a toggle brings it back');
  // 没有大纲 / 没有图：不渲染画布也不给折叠按钮
  const emptyStatus = { ...status, storyGraph: { nodes: [], edges: [], lanes: [], layers: [], start: null, width: 0, height: 0, nodeWidth: 172, nodeHeight: 52, gapX: 96, gapY: 20 } };
  const none = renderLoaded(status, { 0: { status: emptyStatus, path: '.webgal-status.json' } });
  assert.doesNotMatch(none, /data-graph="canvas"|title="分支图"/);
  // 跳转链路：引用链接 / 图节点 / 连线胶囊都走 openScript(scene, { jumpLine })，编辑器把目标行滚到视口中央；节点 ▶ 走 playFrom(scene, 1)
  const src = readFileSync(SOURCE, 'utf8');
  assert.match(src, /const jumpToRef = \(\{ scene, line \}\) => \{ if \(scene\) openScript\(scene, \{ jumpLine: line \?\? null \}\); \};/, 'a reference site opens the scene at that line');
  assert.match(src, /onJump: jumpToRef, onPlay: \(scene\) => playFrom\(scene, 1\)/, 'lanes / capsules reuse the reference-site jump; the node ▶ plays the scene from line 1 (starts the preview when needed)');
  assert.match(src, /el\.scrollTop = Math\.max\(0, 10 \+ \(line - 1\) \* LINE_HEIGHT - \(el\.clientHeight - LINE_HEIGHT\) \/ 2\);/, 'jumpTo centres the target line in the viewport');
  assert.match(src, /await bridge\.run\(\{ a: 'asset', dir, cleanup: rels \}\)/, 'cleanup goes through the command channel as one batch');
  // 交互静态守卫：非左键 / data-no-pan 控件上不开始手势；按下时只记起点、不捕获、不 preventDefault；6px 死区后才进入拖拽态并在常驻容器上捕获；
  // 结束统一走 finishDrag（视口 pointerup + window 的 pointerup / mouseup / pointercancel / blur），move 阶段 buttons === 0 自愈；
  // 节点在 pointerup 上激活（不依赖 click）；▶ 按钮是控件：data-no-pan 且 pointerdown / mousedown / click / pointerup 都不冒泡；Ctrl + 滚轮用原生非被动监听
  assert.match(src, /const DRAG_THRESHOLD = 6;/, 'the drag dead zone is 6px');
  assert.match(src, /if \(!d\.moved && Math\.hypot\(dx, dy\) < DRAG_THRESHOLD\) return;/, 'pending gestures never update the translate inside the dead zone');
  assert.match(src, /if \(!d\.moved\) \{ d\.moved = true; movedRef\.current = true; setDragging\(true\); interactedRef\.current = true; d\.el\.setPointerCapture\?\.\(d\.id\); \}/, 'pointer capture starts only once the drag is real');
  assert.match(src, /dragRef\.current = \{ x: e\.clientX, y: e\.clientY, ox: viewRef\.current\.x, oy: viewRef\.current\.y, moved: false, id: e\.pointerId, el: e\.currentTarget \};/, 'capture is bound to the persistent viewport (e.currentTarget), never to e.target');
  assert.doesNotMatch(src, /setPointerCapture\([^)]*e\.target/, 'capture is never bound to the event target');
  assert.doesNotMatch(src, /const onPointerDown = \(e\) => \{[^}]*?e\.preventDefault\(/, 'pointerdown never prevents default (that would eat the activation)');
  assert.match(src, /if \(e\.button !== 0 \|\| e\.target\?\.closest\?\.\('\[data-no-pan="true"\]'\)\) return;/, 'non-left buttons and data-no-pan controls never start a gesture');
  assert.match(src, /if \(e\.buttons === 0\) \{ finishDrag\(e\); return; \}/, 'a move with no button pressed ends the gesture instead of becoming a phantom drag');
  assert.match(src, /const events = \['pointerup', 'mouseup', 'pointercancel', 'blur'\];\s*for \(const type of events\) window\.addEventListener\(type, end\);/, 'window-level release hooks cover pointerup / mouseup / pointercancel / blur');
  assert.match(src, /releaseRef\.current = \(\) => \{ for \(const type of events\) window\.removeEventListener\(type, end\); \};/, 'and unbind themselves');
  assert.match(src, /releaseCapture\(d\?\.id \?\? e\?\.pointerId\);/, 'capture is released on every gesture end, not only after a real drag');
  assert.match(src, /if \(el && id !== undefined && el\.hasPointerCapture\?\.\(id\)\) el\.releasePointerCapture\(id\);/, 'release is guarded by hasPointerCapture so stale ids never throw');
  assert.match(src, /onPointerUp: activate\(\(\) => onOpen\(n\.file\)\),/, 'nodes activate on pointerup, gated by movedRef through activate()');
  assert.match(src, /const activate = \(fn\) => \(e\) => \{ if \(e\.button === 0 && !movedRef\.current\) fn\(\); \};/, 'a gesture that dragged never activates what it ends on');
  assert.match(src, /'data-no-pan': 'true'[\s\S]{0,200}onPointerDown: \(e\) => e\.stopPropagation\(\), onMouseDown: \(e\) => e\.stopPropagation\(\), onClick: \(e\) => e\.stopPropagation\(\),\s*onPointerUp: \(e\) => \{ e\.stopPropagation\(\); activate\(\(\) => onPlay\(n\.file\)\)\(e\); \}/, 'the hover ▶ is a control: no pan, every pointer / mouse / click event stopped, only the play action fires');
  assert.match(src, /backgroundPosition: `\$\{view\.x\}px \$\{view\.y\}px`/, 'the dot grid follows the pan so nodes do not slide over a static backdrop');
  assert.match(html, /data-graph="viewport"[^>]*style="[^"]*background-position:16px 16px;[^"]*cursor:grab/, 'the viewport background position mirrors the <g> translate');
  assert.match(src, /el\.addEventListener\('wheel', onWheel, \{ passive: false \}\);/, 'Ctrl + wheel zoom needs a non-passive listener to preventDefault');
  assert.match(src, /if \(!e\.ctrlKey\) return;/, 'plain wheel events are left to the page');
});

test('story graph view helpers: fit never exceeds 1:1, zoom keeps the pointer fixed, focus lifts to 1:1, visibility traces the whole line', () => {
  const mod = loadClientSpec().factory(requireReact);
  const fitted = mod.fitView(888, 156, 1200, 700);
  assert.deepEqual([fitted.scale, fitted.x, fitted.y], [1, 156, 272], 'a graph smaller than the viewport is shown at 1:1, centred');
  const shrunk = mod.fitView(888, 156, 376, 240);
  assert.ok(shrunk.scale > 0.39 && shrunk.scale < 0.41, `a graph wider than the viewport is scaled down to fit (${shrunk.scale})`);
  assert.ok(Math.abs((376 - 888 * shrunk.scale) / 2 - shrunk.x) < 1e-9 && Math.abs((240 - 156 * shrunk.scale) / 2 - shrunk.y) < 1e-9, 'and centred');
  const zoomed = mod.zoomView({ scale: 1, x: 10, y: 20 }, 2, 100, 50);
  assert.deepEqual(zoomed, { scale: 2, x: -80, y: -10 }, 'zooming doubles the scale around the pointer (100,50 stays put)');
  assert.equal(mod.zoomView({ scale: 2.9, x: 0, y: 0 }, 10, 0, 0).scale, 3, 'zoom is clamped to 3×');
  assert.equal(mod.zoomView({ scale: 0.25, x: 0, y: 0 }, 0.1, 0, 0).scale, 0.2, 'and to 0.2×');
  const focused = mod.focusView({ scale: 0.45, x: 0, y: 0 }, 500, 100, 400, 280);
  assert.deepEqual(focused, { scale: 1, x: -300, y: 40 }, 'focusing a node lifts the scale to at least 1:1 and centres it');
  assert.deepEqual(mod.focusView({ scale: 2, x: 0, y: 0 }, 500, 100, 400, 280), { scale: 2, x: -800, y: -60 }, 'but never shrinks a zoomed-in view');
  const graph = {
    nodes: [
      { id: 'start.txt', file: 'start.txt', exists: true, isOrphan: false, color: '#475569', parents: [], children: ['a.txt'] },
      { id: 'a.txt', file: 'a.txt', exists: true, isOrphan: false, color: '#2563EB', parents: ['start.txt'], children: ['end.txt', 'x.txt'] },
      { id: 'end.txt', file: 'end.txt', exists: true, isOrphan: false, color: '#475569', parents: ['a.txt'], children: [] },
      { id: 'x.txt', file: 'x.txt', exists: true, isOrphan: false, color: '#0D9488', parents: ['a.txt'], children: [] },
      { id: 'lost.txt', file: 'lost.txt', exists: true, isOrphan: true, color: '#475569', parents: [], children: ['start.txt'] },
      { id: 'ghost.txt', file: 'ghost.txt', exists: false, isOrphan: true, color: '#475569', parents: [], children: [] },
    ],
    lanes: [
      { from: 'start.txt', to: 'a.txt', broken: false }, { from: 'a.txt', to: 'end.txt', broken: false }, { from: 'a.txt', to: 'x.txt', broken: false },
      { from: 'lost.txt', to: 'start.txt', broken: false }, { from: 'x.txt', to: 'ghost.txt', broken: true },
    ],
  };
  const line = mod.traceLine(graph, 'a.txt');
  assert.deepEqual(line, { ancestors: ['start.txt'], descendants: ['end.txt', 'x.txt'] }, 'traceLine walks parents and children without the node itself');
  const plain = mod.graphVisibility(graph.nodes, graph.lanes, {});
  assert.deepEqual([...plain.nodes.values()], [1, 1, 1, 1, 1, 1], 'nothing hovered: every node is fully visible');
  assert.deepEqual([...plain.lanes.values()], [0.7, 0.7, 0.7, 0.7, 0.7], 'lanes rest slightly translucent');
  assert.equal(plain.hot.size, 0);
  const traced = mod.graphVisibility(graph.nodes, graph.lanes, { trace: { nodes: new Set(['start.txt', 'a.txt', 'end.txt', 'x.txt']) } });
  assert.deepEqual([...traced.nodes.values()], [1, 1, 1, 1, 0.18, 0.18], 'hovering a.txt keeps its whole line and dims everything else to 0.18');
  assert.deepEqual([...traced.lanes.values()], [1, 1, 1, 0.18, 0.18], 'lanes with both ends on the line go solid, the rest fade');
  assert.deepEqual([...traced.hot].sort(), [0, 1, 2], 'the solid lanes are marked hot for the thicker stroke');
  const issues = mod.graphVisibility(graph.nodes, graph.lanes, { issuesOnly: true });
  assert.deepEqual([...issues.nodes.values()], [0.18, 0.18, 0.18, 0.18, 1, 1], 'issues only: orphan and missing nodes stay, the rest fade');
  assert.deepEqual([...issues.lanes.values()], [0.18, 0.18, 0.18, 0.18, 0.7], 'and only broken lanes stay visible');
  // 有 Lint 问题的节点也算异常：仅异常时和孤立 / 缺失节点一起留下
  const withIssues = mod.graphVisibility(graph.nodes, graph.lanes, { issuesOnly: true, issues: { 'x.txt': { errors: 1, warnings: 0 }, 'end.txt': { errors: 0, warnings: 2 } } });
  assert.deepEqual([...withIssues.nodes.values()], [0.18, 0.18, 1, 1, 1, 1], 'scenes with lint errors or warnings stay visible under 仅异常');
  // 字宽估算：CJK 按 1em、ASCII 按 0.56em，超宽截断加省略号
  assert.deepEqual(mod.fitText('放学后的天台', 100, 12.5), { text: '放学后的天台', width: 75 }, 'six CJK characters at 12.5px are 75px wide');
  assert.equal(mod.fitText('chapter2_soyo', 60, 10.5).text, 'chapter2…', 'ASCII is estimated at 0.56em and truncated with an ellipsis');
  assert.equal(mod.fitText('', 10, 12).text, '', 'empty text stays empty');
});

test('the browser copies of traceLine / edgePath / labelPoint match the Host functions on a real graph', () => {
  const mod = loadClientSpec().factory(requireReact);
  const statementsOf = (scenes) => Object.entries(scenes).flatMap(([scene, text]) => parseScene(text).map((s) => ({ ...s, scene })));
  const scenes = { 'start.txt': 'choose:直达:ending.txt|绕路:a.txt;', 'a.txt': 'changeScene:b.txt;', 'b.txt': 'changeScene:ending.txt;\nchangeScene:start.txt;', 'ending.txt': 'WebGAL:完;', 'island.txt': 'changeScene:nowhere.txt;' };
  const graph = buildStoryGraph(statementsOf(scenes), Object.keys(scenes));
  for (const n of graph.nodes) assert.deepEqual(mod.traceLine(graph, n.id), hostTraceLine(graph, n.id), `traceLine(${n.id})`);
  assert.ok(graph.lanes.some((l) => l.kind === 'loop') && graph.lanes.some((l) => l.kind === 'route') && graph.lanes.some((l) => l.kind === 'curve'), 'the fixture exercises all three lane shapes');
  for (const lane of graph.lanes) {
    assert.equal(mod.edgePath(lane.points), hostEdgePath(lane.points), `edgePath ${lane.from} → ${lane.to}`);
    assert.deepEqual(mod.labelPoint(lane.points), hostLabelPoint(lane.points), `labelPoint ${lane.from} → ${lane.to}`);
  }
  assert.match(hostEdgePath(graph.lanes.find((l) => l.kind === 'route').points), /^M[\d.,-]+ C[\d.,-]+ [\d.,-]+ [\d.,-]+ L[\d.,-]+ C[\d.,-]+ [\d.,-]+ [\d.,-]+$/, 'a route is two bezier segments joined by a line');
});

test('character rows open the outline at that entry and the + seeds a new character', () => {
  const html = renderLoaded(RUNNING, { 0: { status: RUNNING, path: 'examples/ansugar/.webgal-status.json' } });
  assert.match(html, /title="编辑人物 祥子"[\s\S]*?<code[^>]*>soyo<\/code>/, 'a character row is clickable and names the entry');
  assert.match(html, /title="添加人物"/, 'the characters card has a + that seeds the outline');
  // 大纲：点人物行 → seed.characterId 定位到已有条目（不抢焦点）；+ → 追加一条空人物并聚焦 id 框
  const located = renderLoaded(RUNNING, { 0: { status: RUNNING, path: '.webgal-status.json' }, 2: 'outline', 10: { characterId: 'anon' } });
  assert.match(located, /人物 · 3/, 'no character is appended when locating an existing one');
  assert.doesNotMatch(located, /autofocus/, 'locating does not steal focus');
  const seeded = renderLoaded(RUNNING, { 0: { status: RUNNING, path: '.webgal-status.json' }, 2: 'outline', 10: { addCharacter: true } });
  assert.match(seeded, /人物 · 4/, 'a fourth character is appended to the draft');
  assert.equal((seeded.match(/autofocus=""/g) ?? []).length, 1, 'its id input is focused');
});

test('the outline editor renders the work card plus character and chapter sub-cards, and the script editor shows the dirty state and per-file diagnostics', () => {
  const status = {
    title: 'T', story: { title: 'T', premise: 'P', notes: 'N', characters: [{ id: 'soyo', name: '祥子', role: '主角', figure: 'figure/soyo.png' }], chapters: [{ id: 'ch1', title: '放学后', scene: 'chapter1.txt', summary: 'S', branches: [{ label: '去天台', to: 'ch2' }] }, { id: 'ch2' }] },
    scenes: ['chapter1.txt', 'start.txt'], assets: { figure: ['soyo.png', 'other.png'], background: ['night_sky.jpg'], bgm: ['after_school.wav'], vocal: ['V3.ogg'] }, assetMtimes: { 'figure/soyo.png': 't2' }, diagnostics: [{ file: 'chapter1.txt', line: 2, severity: 'warning', code: 'ORPHAN_SCENE', message: 'orphan' }],
    diagnosticsTruncated: 0, summary: { files: 1, errors: 0, warnings: 1 }, preview: 'http://127.0.0.1:7904/', updatedAt: null,
  };
  const outline = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'outline' });
  assert.match(outline, /编辑大纲/);
  for (const text of ['作品信息', '故事前提', '设定笔记', '添加人物', '添加章节', '去天台', '— 去向 —', '<option value="ch2" selected="">ch2</option>']) assert.match(outline, new RegExp(text), text);
  // 人物子卡片：次级底 + 细边框；头部 = 名字回显 + #序号 + 删除整个人物；主体左 48×48 立绘预览（棋盘底纹、预览地址带版本），右两行字段
  assert.match(outline, /<div data-character="soyo" style="background:var\(--wg-row\);border:1px solid var\(--wg-border\);border-radius:10px;padding:8px;min-width:0">/, 'each character is its own bordered sub-card on the secondary surface');
  assert.match(outline, /<strong style="[^"]*">祥子<\/strong><span style="[^"]*">#1<\/span><button type="button" title="删除人物"/, 'the card header shows the name echo, the index and a single delete-character button at the right edge');
  assert.match(outline, /<img src="http:\/\/127\.0\.0\.1:7904\/game\/figure\/soyo\.png\?v=t2" alt="" title="figure\/soyo\.png" style="width:48px;height:48px;border-radius:8px;[^"]*conic-gradient/, 'a 48×48 checker-backed portrait preview, versioned by mtime');
  assert.match(outline, /名字<\/span><input/, 'name field');
  assert.match(outline, /id<\/span><input[^>]*style="[^"]*font-family:ui-monospace[^"]*"/, 'id is a narrow monospace field');
  assert.match(outline, /<select style="[^"]*font-family:ui-monospace[^"]*" aria-label="立绘"><option value="">— 无立绘 —<\/option><option value="figure\/soyo\.png" selected="">soyo\.png<\/option><option value="figure\/other\.png">other\.png<\/option><\/select>/, 'figure is a dropdown of the existing figure/ files (option text is the bare file name; the current value is the selected option)');
  assert.match(outline, /定位<\/span><input[^>]*value="主角"/, 'role gets its own full-width row under the first line');
  // 原值不在资源列表里 → 作为「自定义」项保留，不丢数据
  const custom = renderLoaded(RUNNING, { 0: { status: RUNNING, path: '.webgal-status.json' }, 2: 'outline' });
  assert.match(custom, /<option value="missing\.png" selected="">missing\.png · 自定义<\/option>/, 'a figure value that is not an existing file survives as a custom option');
  // 章节子卡片：头部 #1 标题回显 + 等宽场景文件标签 + ↑ ↓ / 折叠 / 删除；主体一行 标题 / id / 场景文件（datalist 联想工程已有 .txt），简介，分支组
  assert.match(outline, /<div data-chapter="ch1" style="background:var\(--wg-row\);border:1px solid var\(--wg-border\);border-radius:10px;padding:8px;min-width:0">/, 'each chapter is a bordered sub-card');
  assert.match(outline, /#1<\/span><strong style="[^"]*">放学后<\/strong><code style="[^"]*">chapter1\.txt<\/code>/, 'the chapter header echoes the title next to a monospace scene tag');
  assert.match(outline, /title="上移"[^>]*disabled=""/, 'the first chapter cannot move up');
  assert.match(outline, /title="下移"[^>]*><svg/, 'chapters can be reordered');
  assert.match(outline, /title="折叠本章" aria-label="折叠本章" aria-expanded="true"/, 'chapters start expanded and can be collapsed');
  assert.match(outline, /title="全部折叠"/, 'the chapters card offers collapse-all');
  assert.match(outline, /<datalist id="webgal-scenes"><option value="chapter1\.txt"><\/option><option value="start\.txt"><\/option><\/datalist>/, 'scene files feed the 场景文件 suggestions');
  assert.match(outline, /<input[^>]*list="webgal-scenes"[^>]*value="chapter1\.txt"/, 'the scene field keeps its typed value and gets suggestions');
  assert.match(outline, /简介<\/span><textarea[^>]*rows="2"/, 'chapter summary textarea is a compact 2 rows with a label');
  assert.match(outline, /placeholder="选项文案"[^>]*value="去天台"/, 'branch option text sits on one row');
  assert.match(outline, /<div style="border-top:1px solid var\(--wg-border\);padding-top:6px;margin-top:2px"><div style="[^"]*">分支<\/div>/, 'branches are grouped under a faint divider');
  assert.match(outline, /position:sticky/, 'the back / cancel / save bar sticks');
  assert.doesNotMatch(outline, /启动预览|停止预览|诊断 · |资源/, 'secondary views hide preview, diagnostics and assets');

  const script = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content: 'WebGAL:Hi;\n', saved: 'WebGAL:Hi;\njumpLabel:end;\n', jumpLine: 2, chapterId: null } });
  assert.match(script, /aria-label="脚本编辑"[^>]*title="chapter1\.txt"/, 'the file name is a scene picker');
  assert.match(script, /<option value="chapter1\.txt" selected="">chapter1\.txt<\/option><option value="start\.txt">start\.txt<\/option>/, 'listing every scene file');
  assert.match(script, /WebGAL:Hi;&#x27;|WebGAL:Hi;/, 'textarea shows the scene text');
  assert.match(script, /title="保存 · Ctrl\+S · 有未保存的修改"/, 'Ctrl+S and the dirty state live in the save tooltip');
  assert.doesNotMatch(script, /每条语句以分号结尾，资源写/, 'no teaching copy under the editor');
  assert.match(script, /title="语法速查"/, 'the syntax cheat sheet sits behind a ? icon');
  // Lint 胶囊只算当前文件，带单位，是展开 / 收起诊断列表的开关；列表默认展开
  assert.match(script, /<button type="button" title="0 个错误, 1 个警告" aria-expanded="true"[^>]*><span[^>]*><svg.*?<\/svg>0<\/span><span[^>]*><svg.*?<\/svg>1 个警告<\/span><\/button>/);
  assert.match(script, /chapter1\.txt:2/, 'diagnostics filtered to the open scene');
  assert.match(script, /title="收起"/, 'the list can be collapsed');
  // 行号槽：与 textarea 同行高；第 2 行有警告 → 标黄
  assert.match(script, /aria-hidden="true" style="[^"]*line-height:20px[^"]*"><div style="[^"]*">1<\/div><div style="[^"]*var\(--wg-warn\)[^"]*">2<\/div><\/div>/, 'gutter numbers with the warning line tinted');
  // 快捷插入条（加号是图标，title 说明用途）与预览
  for (const label of ['背景', '立绘', 'BGM', '语音', '分支']) assert.match(script, new RegExp(`title="插入 · ${label}"[^>]*><svg.*?</svg> ${label}</button>`), label);
  assert.match(script, /<a href="http:\/\/127\.0\.0\.1:7904\/" target="_blank"[^>]*>.*?预览<\/a>/, 'a running preview is one click away from the editor');
  // 全高度布局：主区不滚，编辑器吃掉剩余高度
  assert.match(script, /display:flex;flex-direction:column;flex:0 0 auto;min-height:100%;min-width:0;overflow-x:hidden;overflow-y:auto/, 'narrow script view: the workspace scrolls vertically (clips horizontally) so the editor is never squashed in a short window');
  assert.match(script, /flex-direction:column;flex:0 0 auto;min-height:100%;min-width:0;overflow-x:hidden;overflow-y:auto[^"]*"><div style="position:sticky[\s\S]*?<div style="display:flex;flex:1 1 auto;min-width:0;min-height:180px;overflow:hidden[^"]*"><div aria-hidden="true"/, 'narrow container: stacked layout, stage hidden, editor takes full width with the gutter on the left; every level clips');
  assert.match(script, /title="显示舞台"/, 'the stage toggle sits in the bar and offers to show it when the panel is narrow');
  // 编辑区：关软换行，每条逻辑行 1 行高；透明 textarea 叠在着色层上——两者的排版参数逐项相同（CJK 回退也在字体栈里，防重影）
  assert.match(script, /<textarea[^>]*wrap="off"[^>]*white-space:pre/, 'soft wrap is off so gutter numbers stay 1:1 with logical lines');
  const preStyle = /<pre aria-hidden="true" style="([^"]*)"/.exec(script)?.[1] ?? '';
  const taStyle = /<textarea[^>]*style="([^"]*)"/.exec(script)?.[1] ?? '';
  const EXPECTED_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, &#x27;PingFang SC&#x27;, &#x27;Microsoft YaHei&#x27;, monospace";
  for (const [name, style] of [['pre', preStyle], ['textarea', taStyle]]) {
    assert.ok(style.includes(`font-family:${EXPECTED_FONT}`), `${name}: explicit monospace + CJK font stack`);
    assert.match(style, /(^|;)font-size:12px/, `${name}: font-size 12`);
    assert.match(style, /(^|;)line-height:20px/, `${name}: line-height 20`);
    assert.match(style, /(^|;)letter-spacing:0/, `${name}: letter-spacing 0`);
    assert.match(style, /font-variant-ligatures:none/, `${name}: ligatures off`);
    assert.match(style, /tab-size:2/, `${name}: tab-size 2`);
    assert.match(style, /padding:10px 16px 10px 8px/, `${name}: shared padding`);
    assert.match(style, /scrollbar-gutter:stable/, `${name}: stable scrollbar gutter (no width jump when the scrollbar appears)`);
  }
  assert.match(taStyle, /box-sizing:border-box/, 'textarea: border-box');
  assert.match(script, /<textarea[^>]*style="[^"]*background:transparent;color:transparent;[^"]*"/, 'textarea text is transparent (the layer shows through)');
  assert.match(script, /<textarea[^>]*style="[^"]*caret-color:var\(--wg-text-1\)[^"]*"/, 'caret stays visible');
  // 语法着色：说话人琥珀加粗（本用例的 WebGAL:Hi 是对话）；注释斜体见舞台用例
  assert.match(script, /<span data-tok="speaker" style="color:var\(--wg-tok-speaker-(a|b|c)\);font-weight:700">WebGAL<\/span>/, 'a speaker prefix is one of three bold hues');
  assert.match(script, /<div data-line="1" data-kind="dialogue" style="height:20px;background:var\(--wg-current-line\);border-radius:4px">/, 'the current line has a soft accent bar in the layer');
  assert.match(script, /<div style="[^"]*color:var\(--wg-accent\);font-weight:700;[^"]*">1<\/div>/, 'the gutter emphasises the current line number');
  assert.doesNotMatch(script, /Agent 改了这个文件/, 'no conflict banner without a conflict');
  assert.doesNotMatch(script, /启动预览|停止预览/, 'no overview controls leak into the editor');

  const conflict = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content: 'WebGAL:mine;\n', saved: 'WebGAL:Hi;\n', hash: 'x', conflict: true } });
  assert.match(conflict, /Agent 改了这个文件/);
  assert.match(conflict, /重新加载（丢弃我的修改）/);
  assert.match(conflict, /仍然覆盖/);
});

test('insertStatement keeps the inserted statement on its own line without splitting the current line', () => {
  const { insertStatement } = loadClientSpec().factory(requireReact);
  // 光标在非空行中间：挪到行尾另起一行，当前行原样保留，光标落在新行末尾
  assert.deepEqual(insertStatement('a;b;c', 2, 2, 'X;'), { content: 'a;b;c\nX;', caret: 8 }, 'mid-line: the line is not split');
  assert.deepEqual(insertStatement('祥子:今天天气真好;', 5, 5, 'changeBg:a.jpg -next;'), { content: '祥子:今天天气真好;\nchangeBg:a.jpg -next;', caret: 32 }, 'a dialogue line is never cut in half');
  // 替换选区（跨行或同行）仍按普通替换处理，前后按需补换行
  assert.deepEqual(insertStatement('a;OLD;b;', 2, 5, 'X;'), { content: 'a;\nX;\n;b;', caret: 5 });
  // 行首 / 行尾 / 空行 / 文末 / 空文本：原地写入，不补多余的换行
  assert.deepEqual(insertStatement('\nfoo;', 0, 0, 'X;'), { content: 'X;\nfoo;', caret: 2 });
  assert.deepEqual(insertStatement('a;', 2, 2, 'X;'), { content: 'a;\nX;', caret: 5 });
  assert.deepEqual(insertStatement('a;\n\nb;', 3, 3, 'X;'), { content: 'a;\nX;\nb;', caret: 5 }, 'an empty line is used in place');
  assert.deepEqual(insertStatement('', 0, 0, 'X;'), { content: 'X;', caret: 2 });
});

test('appendVoice attaches -file to the current dialogue line before its semicolon, or starts a statement', () => {
  const { appendVoice } = loadClientSpec().factory(requireReact);
  assert.deepEqual(appendVoice('WebGAL:Hi;\nnext;', 5, 5, 'v.ogg'), { content: 'WebGAL:Hi -v.ogg;\nnext;', caret: 16 });
  assert.deepEqual(appendVoice('WebGAL:Hi ;', 0, 0, 'v.ogg'), { content: 'WebGAL:Hi  -v.ogg;', caret: 17 }, 'semicolon after trailing spaces still marks the insertion point');
  assert.deepEqual(appendVoice('label:x\n', 7, 7, 'v.ogg'), { content: 'label:x\n-v.ogg;\n', caret: 15 }, 'a line without a semicolon gets a standalone statement');
});

test('marksFrom lets an error win over a warning on the same line', () => {
  const { marksFrom } = loadClientSpec().factory(requireReact);
  assert.deepEqual(marksFrom([{ line: 3, severity: 'warning' }, { line: 3, severity: 'error' }, { line: 5, severity: 'warning' }]), { 3: 'error', 5: 'warning' });
  assert.deepEqual(marksFrom([{ line: 1, severity: 'error' }, { line: 1, severity: 'warning' }]), { 1: 'error' });
});

test('normalizeSceneName turns a typed title into a safe game/scene file name', () => {
  const { normalizeSceneName } = loadClientSpec().factory(requireReact);
  assert.equal(normalizeSceneName('Chapter 3'), 'Chapter_3.txt');
  assert.equal(normalizeSceneName('夏天！'), '夏天.txt', 'only letters, digits, _ - and the extension dot survive');
  assert.equal(normalizeSceneName('  intro.TXT '), 'intro.TXT', 'an explicit extension is kept as typed');
  assert.equal(normalizeSceneName('a/b.txt'), null, 'path separators are refused');
  assert.equal(normalizeSceneName('..'), null);
  assert.equal(normalizeSceneName('   '), null);
});

test('the outline editor seeded with addChapter appends an empty chapter and focuses its title', () => {
  const status = { title: 'T', story: { title: 'T', characters: [], chapters: [{ id: 'ch1', title: '放学后', scene: 'chapter1.txt' }, { id: 'ch2', title: '文化祭' }] }, scenes: ['chapter1.txt'], assets: {}, diagnostics: [], summary: { errors: 0, warnings: 0 }, preview: null, updatedAt: null };
  const html = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'outline', 10: { addChapter: true } });
  assert.match(html, /章节 · 3/, 'a third chapter is appended to the draft');
  assert.match(html, /autofocus=""[^>]*placeholder=""|placeholder=""[^>]*autofocus=""|<input[^>]*autofocus=""[^>]*value=""/, 'its title input is focused');
  assert.equal((html.match(/autofocus=""/g) ?? []).length, 1, 'only the seeded chapter is focused');
});

test('the script editor shows a cursor-following stage beside the editor when the panel is wide', () => {
  const src = readFileSync(SOURCE, 'utf8');
  const status = {
    title: 'T', story: { title: 'T', characters: [], chapters: [] }, scenes: ['chapter1.txt', 'start.txt'], assetMtimes: {},
    assets: { background: ['night_sky.jpg'], figure: ['soyo.png', 'anon.png'], bgm: ['after_school.wav'], vocal: [] }, diagnostics: [], summary: { errors: 0, warnings: 0 }, preview: 'http://127.0.0.1:7904/', updatedAt: null,
  };
  const content = [
    '; 注释',
    'changeBg:night_sky.jpg -next;',
    'changeFigure:soyo.png -left -id=soyo;',
    'changeFigure:anon.png -right;',
    'bgm:after_school.wav;',
    '祥子:今天天气真好。;',
    ':只是旁白;',
    'choose:去天台:label_a|留在教室:chapter2.txt;',
    'label:label_a;',
    'intro:第一行|第二行 -hold;',
    'changeScene:chapter2.txt;',
    'changeFigure:missing.png -left;',
    '',
  ].join('\n');
  // Panel 的 hook 顺序：0 state, 1 updating, 2 view, 3 target, 4 outlineKey, 5 notice, 6 busy, 7 frameKey, 8 width,
  // 9 highlight, 10 outlineSeed, 11 lightbox, 12 cleanupOpen, 13 graphOpen；ScriptEditor 接着：14 showDiag, 15 helpOpen, 16 cursorLine, 17 trayTab, 18 figureSlot, 19 stageManual, 20 previewH, 21 focused
  const render = (content, line) => renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content, saved: content }, 8: 1000, 14: true, 15: false, 16: line, 17: 'background', 18: 'left', 19: null });
  // 第 5 行：对话行。背景 + 左右立绘 + BGM + 对话框；img 以固定槽位 key（换图只换 src，不卸载重挂）
  const dialogue = render(content, 5);
  assert.match(dialogue, /aria-label="第 6 行的舞台"/, 'the stage names the line it renders');
  assert.match(dialogue, /aspect-ratio:16 ?\/ ?9/, 'the stage is 16:9');
  assert.match(dialogue, /<img src="http:\/\/127\.0\.0\.1:7904\/game\/background\/night_sky\.jpg" alt="" style="[^"]*object-fit:cover/, 'background fills the frame');
  assert.match(dialogue, /<img src="http:\/\/127\.0\.0\.1:7904\/game\/figure\/soyo\.png" alt="figure\/soyo\.png" style="[^"]*object-fit:contain;object-position:bottom/, 'left figure sits on the bottom edge');
  assert.match(dialogue, /<img src="http:\/\/127\.0\.0\.1:7904\/game\/figure\/anon\.png"/, 'the -right figure without id is rendered in its slot');
  assert.match(dialogue, /祥子<\/span><span style="[^"]*">今天天气真好。<\/span>/, 'speaker chip + line text in the dialogue box');
  // 角落微标：深色胶囊（rgba(15,23,42,.72)）+ 浅白字，行号与 BGM 各一枚
  assert.match(dialogue, /background:rgba\(15, 23, 42, 0\.72\)[^"]*font-family:ui-monospace[^"]*">L6<\/span>/, 'line marker is a dark pill');
  assert.match(dialogue, /<span style="[^"]*background:rgba\(15, 23, 42, 0\.72\)[^"]*" title="bgm\/after_school\.wav">♪ after_school\.wav<\/span>/, 'bgm marker is a dark pill');
  // 状态条：浅灰圆角胶囊 + 槽位前缀，无硬边框
  assert.match(dialogue, /background:var\(--wg-row\)[^"]*">BG night_sky\.jpg<\/span>/, 'status bar: BG prefix');
  // Token 级着色：指令深蓝加粗、目标（文件名 / label / choose 的 :target）紫罗兰、flag 青蓝、说话人按名字哈希取三色之一加粗、
  // 台词正文纯黑、旁白 / intro 正文板岩灰、结构符与注释浅灰；行级底色：演出冷蓝、流程暖紫
  assert.match(dialogue, /<span data-tok="command" style="color:var\(--wg-tok-command\);font-weight:700">changeBg<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">:<\/span><span data-tok="target" style="color:var\(--wg-tok-target\)">night_sky\.jpg<\/span>/, 'command / colon / asset name');
  assert.match(dialogue, /<span data-tok="flag" style="color:var\(--wg-tok-flag\)"> -next<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">;<\/span>/, 'flags cyan, semicolon grey');
  assert.match(dialogue, /<span data-tok="target" style="color:var\(--wg-tok-target\)">soyo\.png<\/span><span data-tok="flag" style="color:var\(--wg-tok-flag\)"> -left -id=soyo<\/span>/, '-id=… is a flag, the file name is a target');
  assert.match(dialogue, /<span data-tok="comment" style="color:var\(--wg-tok-struct\);font-style:italic">; 注释<\/span>/, 'comment lines are grey italics');
  assert.match(dialogue, /<span data-tok="speaker" style="color:var\(--wg-tok-speaker-(a|b|c)\);font-weight:700">祥子<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">:<\/span><span data-tok="text" style="color:var\(--wg-tok-text\)">今天天气真好。<\/span>/, 'a named speaker is one of three bold hues; its colon is grey; dialogue body is near-black');
  assert.match(dialogue, /data-tok="command" style="color:var\(--wg-tok-command\);font-weight:700">choose<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">:<\/span><span data-tok="text" style="color:var\(--wg-tok-text\)">去天台<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">:<\/span><span data-tok="target" style="color:var\(--wg-tok-target\)">label_a<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">\|<\/span><span data-tok="text" style="color:var\(--wg-tok-text\)">留在教室<\/span><span data-tok="structure" style="color:var\(--wg-tok-struct\)">:<\/span><span data-tok="target" style="color:var\(--wg-tok-target\)">chapter2\.txt<\/span>/, 'choose: option text plain, | and : grey, each :target violet');
  // 行级底色：changeBg 行冷蓝、choose / label 行暖紫；对话 / 旁白行无底色
  assert.match(dialogue, /data-kind="media" style="height:20px;background:var\(--wg-tint-media\)/, 'media lines get a cool-blue tint');
  assert.match(dialogue, /data-kind="flow" style="height:20px;background:(var\(--wg-current-line\)|var\(--wg-tint-flow\))/, 'flow lines get a warm-purple tint (or the current-line bar when the cursor is on them)');
  // 对话行本身无底色（本例里第 6 行正是光标行，所以看到的是当前行底条；旁白行第 7 行证明无 tint）
  assert.match(dialogue, /data-kind="narration" style="height:20px;border-radius:4px">/, 'narration lines carry no tint');
  assert.doesNotMatch(dialogue, /data-kind="dialogue" style="[^"]*rgba\(37, 99, 235/, 'dialogue lines never get the media tint');
  assert.match(dialogue, /title="figure\/soyo\.png"[^>]*>左 soyo\.png<\/span>/, 'status bar: 左 slot prefix');
  assert.match(dialogue, /<span style="[^"]*"[^>]*>右 anon\.png<\/span>/, 'status bar: 右 slot prefix');
  assert.match(dialogue, /<span style="[^"]*">BGM after_school\.wav<\/span>/, 'status bar: BGM prefix');
  // 步进条 + 从此行试玩（行号透传给 jump 的 sentenceId）
  assert.match(dialogue, /title="上一行"/);
  assert.match(dialogue, /title="下一行"/);
  assert.match(dialogue, /title="从第 6 行开始试玩"[^>]*>.*?从此行试玩<\/button>/, 'play-from-line button under the stage names the line');
  // 插入路径写相对资源目录的裸路径（不带 figure/ bgm/ 目录前缀）
  assert.match(src, /statement: \(f\) => `changeBg:\$\{f\} -next;`/, 'background insert is a bare dir-relative path');
  assert.match(src, /statement: \(f\) => `changeFigure:\$\{f\} -left;`/, 'figure insert is a bare dir-relative path');
  assert.match(src, /statement: \(f\) => `bgm:\$\{f\};`/, 'bgm insert is a bare dir-relative path');
  assert.doesNotMatch(src, /changeBg:background\/\$\{f\}|changeFigure:figure\/\$\{file\}|bgm:bgm\/\$\{f\}/, 'no doubled directory prefix in inserted statements');
  // 全尺寸统一上下双卡片：编辑器里没有 role="tab"，顶部始终保留完整 5 个插入按钮
  assert.doesNotMatch(dialogue, /role="tab"/, 'no tab strip inside the editor');
  assert.doesNotMatch(src, /function AssetTray\(/, 'no tray component in the editor');
  for (const label of ['背景', '立绘', 'BGM', '语音', '分支']) assert.match(dialogue, new RegExp(`title="插入 · ${label}"`), `top strip keeps + ${label} at 1000px`);
  // 第 7 行：choose → 选项按钮；目标是本文件 label → 点它跳行，目标是别的 .txt → 切场景
  const choose = render(content, 7);
  assert.match(choose, /<button type="button" title="跳到 label_a"[^>]*>去天台<\/button>/, 'a label target is clickable in place');
  assert.match(choose, /<button type="button" title="跳到 chapter2\.txt"[^>]*>留在教室<\/button>/, 'a scene target is clickable too');
  assert.doesNotMatch(choose, /<span style="white-space:pre-wrap[^"]*">今天天气真好/, 'no dialogue box on a choose line');
  // 第 8 行：label → 纯演出，无对话框，构图可见
  assert.doesNotMatch(render(content, 8), /<span style="white-space:pre-wrap[^"]*">今天天气真好|title="跳到 label_a"/, 'a label line shows the composition only');
  // 第 9 行：intro
  assert.match(render(content, 9), /第一行<\/div><div>第二行/, 'intro lines render centred on a dark overlay');
  // 第 10 行：changeScene
  assert.match(render(content, 10), /→ chapter2\.txt/, 'a jump hint names the next scene');
  // 第 11 行：引用不存在的立绘 → 缺图占位，不是破图
  const missing = render(content, 11);
  assert.doesNotMatch(missing, /src="[^"]*missing\.png"/, 'no broken <img> for a missing file');
  assert.match(missing, /缺图 figure\/missing\.png/, 'a lightweight placeholder names the missing file');
  assert.doesNotMatch(missing, /src="[^"]*soyo\.png"/, 'the left slot was replaced by the missing figure');
  // 浮层左对齐不溢出
  assert.match(src, /position: 'absolute', top: '100%', left: 0, right: 'auto', zIndex: 3/, 'insert popovers are left-aligned and never spill to the left');
  // 横向溢出防护：工作区 / 编辑器卡 / 编辑面 / 滚动包装层 / textarea 全部 min-width:0 + 裁切
  assert.match(src, /display: 'flex', flex: '1 1 auto', minWidth: 0, minHeight: 180, overflow: 'hidden', borderRadius: '0 8px 8px 0', boxShadow: focused \? `inset 0 0 0 1px \$\{T\.accent\}` : undefined \} \},\s*gutter,/, 'editor body wrapper clips (and carries the focus ring)');
  assert.match(src, /position: 'relative', flex: '1 1 0', minWidth: 0, minHeight: 0, overflow: 'hidden' \}/, 'editor scroll wrapper clips');
  assert.match(src, /whiteSpace: 'pre', minWidth: 0, maxWidth: '100%', scrollbarGutter: 'stable',/, 'textarea itself is capped at 100%');
  assert.match(src, /const EDITOR_PAD = '10px 16px 10px 8px';/, 'editor keeps a 16px right padding so long lines never touch the border');
  assert.match(src, /const EDITOR_TEXT = \{ fontFamily: MONO, fontSize: 12, lineHeight: `\$\{LINE_HEIGHT\}px`, letterSpacing: '0', fontVariantLigatures: 'none', tabSize: 2, boxSizing: 'border-box' \}/, 'one shared text-metrics object feeds both layers');
  assert.match(src, /const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'PingFang SC', 'Microsoft YaHei', monospace";/, 'the font stack carries explicit CJK fallbacks so <textarea> and <pre> never diverge on Chinese glyphs');
  // 统一上下双卡片：上方预览卡（白底圆角 + 剧场衬底，高度由分隔条控制），舞台按高度反向定尺寸（height:100% + 16:9 + max-width:100%，居中），
  // 控件与资源胶囊在舞台正下方居中；下方编辑器卡 flex:1、min-height 220，保留自己的滚动
  const CARD = '<div style="[^"]*flex:none;[^"]*border-radius:12px;[^"]*background:var\\(--wg-card\\)[^"]*"><div style="[^"]*border-radius:8px;[^"]*background:var\\(--wg-theatre\\)[^"]*gap:4px[^"]*"><div style="[^"]*flex:1 1 0;min-height:0;[^"]*container-type:size[^"]*"><div role="img" aria-label="第 6 行的舞台" class="wg-stage-frame" style="position:relative;aspect-ratio:16 ?\\/ ?9;';
  const stacked = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content, saved: content }, 8: 500, 14: true, 15: false, 16: 5, 17: 'background', 18: 'left', 19: true, 20: null, 21: false });
  assert.match(stacked, new RegExp(CARD), 'narrow: card-coloured preview card + theatre backdrop; the stage sits in a size container so it is sized from the height left over by the control row');
  assert.match(stacked, /flex:none;height:220px;display:flex;flex-direction:column/, 'narrow default preview height is 220px');
  assert.match(stacked, /justify-content:center;gap:4px;font-size:11px;flex:none"><span style="[^"]*">BG night_sky\.jpg<\/span>/, 'effective-asset pills are centred under the stage');
  assert.match(stacked, /title="上一行"/);
  assert.match(stacked, /title="从第 6 行开始试玩"[^>]*>.*?从此行试玩/, 'play-from-line button in the centred control row');
  assert.match(stacked, /role="separator" aria-orientation="horizontal" aria-label="拖动调整预览高度 · 双击恢复默认"[^>]*cursor:row-resize/, 'a draggable splitter sits between the two cards');
  assert.match(stacked, /<div style="display:flex;flex:1 1 0;min-width:0;min-height:220px;overflow:hidden"><div style="display:flex;flex:1 1 auto;min-width:0;min-height:180px;overflow:hidden/, 'editor card takes the remaining height (min 220) and keeps its own scroll');
  for (const label of ['背景', '立绘', 'BGM', '语音', '分支']) assert.match(stacked, new RegExp(`title="插入 · ${label}"`), `narrow: top strip + ${label} is present`);
  assert.match(stacked, /title="收起舞台"/, 'manual toggle wins over the width default');
  // 宽容器（1000 / 1400）也是同一套上下卡片：不切左右分栏；默认高度 300；顶部 5 个按钮在
  const wideStacked = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content, saved: content }, 8: 1400, 14: true, 15: false, 16: 5, 17: 'background', 18: 'left', 19: null, 20: null, 21: false });
  assert.match(wideStacked, new RegExp(CARD), '1400px: same stacked cards');
  assert.match(wideStacked, /flex:none;height:300px;display:flex;flex-direction:column/, 'wide default preview height is 300px');
  assert.doesNotMatch(wideStacked, /flex: '1 1 55%'|maxWidth: 'min\(420px/, 'no side-by-side column any more');
  for (const label of ['背景', '立绘', 'BGM', '语音', '分支']) assert.match(wideStacked, new RegExp(`title="插入 · ${label}"`), `wide: top strip keeps + ${label}`);
  // 拖出的高度直接成为卡片高度；超出范围被钳制到 160~560；双击恢复默认
  const dragged = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content, saved: content }, 8: 500, 14: true, 15: false, 16: 5, 17: 'background', 18: 'left', 19: true, 20: 333, 21: false });
  assert.match(dragged, /flex:none;height:333px;display:flex;flex-direction:column/, 'a dragged height becomes the card height');
  const clamped = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content, saved: content }, 8: 500, 14: true, 15: false, 16: 5, 17: 'background', 18: 'left', 19: true, 20: 9999, 21: false });
  assert.match(clamped, /flex:none;height:560px;display:flex;flex-direction:column/, 'the height is clamped to 560');
  // 收起舞台：预览卡与分隔条一起消失，编辑器占满
  const collapsed = renderLoaded(status, { 0: { status, path: '.webgal-status.json' }, 2: 'script', 3: { scene: 'chapter1.txt', content, saved: content }, 8: 1400, 14: true, 15: false, 16: 5, 17: 'background', 18: 'left', 19: false, 20: null, 21: false });
  assert.doesNotMatch(collapsed, /role="img" aria-label="第 6 行的舞台"|role="separator"/, 'collapsed: no preview card, no splitter');
  assert.match(collapsed, /title="显示舞台"/);
  // 聚焦：textarea 关 outline，编辑面用 1px 细边框高亮（这里是未聚焦态：没有 inset box-shadow）
  assert.match(stacked, /outline:none/, 'textarea outline is off');
  assert.match(src, /onDoubleClick: \(\) => setPreviewH\(null\)/, 'double-click on the splitter resets the preview height');
  assert.match(src, /boxShadow: focused \? `inset 0 0 0 1px \$\{T\.accent\}` : undefined/, 'focus shows as a 1px accent ring on the editor face, not a thick outline');
  assert.match(src, /Math\.max\(160, Math\.min\(560, startH \+ ev\.clientY - startY\)\)/, 'the splitter clamps the preview height to 160–560');
});

test('tokenizeLine splits a line into semantic tokens that concatenate back to the exact source', () => {
  const { tokenizeLine, lineKind, speakerColor } = loadClientSpec().factory(requireReact);
  const k = (line) => tokenizeLine(line).map((t) => `${t.kind}:${t.text}`);
  // 每种片段拼回去逐字等于原行——等宽字体下光标与着色层严格重合的前提
  for (const line of ['changeBg:sunset_sky.jpg -next;', '爱音:今天也要加油哦 -notend;', ':只是旁白;', 'choose:去天台:chapter2_soyo.txt|留在教室:label_a;', 'label:home;', 'changeScene:chapter2_anon.txt;', '; 注释行', '', '   ', 'bgm:none -volume=40 -fade=1000;']) {
    assert.equal(tokenizeLine(line).map((t) => t.text).join(''), line, JSON.stringify(line));
  }
  assert.deepEqual(k('changeBg:sunset_sky.jpg -next;'), ['command:changeBg', 'structure::', 'target:sunset_sky.jpg', 'flag: -next', 'structure:;']);
  assert.deepEqual(k('changeFigure:anon.png -left -id=anon;'), ['command:changeFigure', 'structure::', 'target:anon.png', 'flag: -left -id=anon', 'structure:;'], '-id=… is a flag, the file name is a target');
  assert.deepEqual(k('爱音:今天也要加油哦 -notend;'), ['speaker:爱音', 'structure::', 'text:今天也要加油哦', 'flag: -notend', 'structure:;'], 'a named speaker; body text plain');
  assert.deepEqual(k(':只是旁白;'), ['structure::', 'narration:只是旁白', 'structure:;'], 'a narration colon is structure and its body is slate-grey narration, not black dialogue');
  assert.deepEqual(k('intro:第一行|第二行 -hold;'), ['command:intro', 'structure::', 'narration:第一行', 'structure:|', 'narration:第二行', 'flag: -hold', 'structure:;'], 'intro body is narration (slate), | is grey structure, -hold is a cyan flag; never violet');
  assert.deepEqual(k('changeScene:ending.txt;'), ['command:changeScene', 'structure::', 'target:ending.txt', 'structure:;'], 'a scene jump file is violet');
  assert.deepEqual(k('jumpLabel:home;'), ['command:jumpLabel', 'structure::', 'target:home', 'structure:;'], 'a jumpLabel target is violet');
  assert.deepEqual(k('setVar:flag=1;'), ['command:setVar', 'structure::', 'text:flag=1', 'structure:;'], 'setVar content is plain text, not violet (not an asset / target)');
  // 行级分类：演出 → media、流程（含 setVar）→ flow、对话 / 旁白 / 注释
  assert.deepEqual(['changeBg:a.jpg;', 'choose:A:x;', 'label:x;', '爱音:你好;', ':旁白;', '; 注释', 'intro:一|二;', 'setVar:a=1;'].map(lineKind), ['media', 'flow', 'flow', 'dialogue', 'narration', 'comment', 'flow', 'flow']);
  // 说话人哈希：确定性且落在三种色相内
  const palette = new Set(['祥子', '爱音', '素世', 'WebGAL'].map((n) => speakerColor(n)));
  assert.ok(palette.size >= 2 && [...palette].every((c) => ['var(--wg-tok-speaker-a)', 'var(--wg-tok-speaker-b)', 'var(--wg-tok-speaker-c)'].includes(c)), 'different speakers spread over the three hues');
  assert.deepEqual(k('choose:去天台:chapter2_soyo.txt|留在教室:label_a;'), ['command:choose', 'structure::', 'text:去天台', 'structure::', 'target:chapter2_soyo.txt', 'structure:|', 'text:留在教室', 'structure::', 'target:label_a', 'structure:;'], 'choose: each :target violet, option text plain, | grey');
  assert.deepEqual(k('label:home;'), ['command:label', 'structure::', 'target:home', 'structure:;'], 'a label name is a target');
  assert.deepEqual(k('; 注释行'), ['comment:; 注释行']);
  assert.deepEqual(k('  爱音:你好;'), ['text:  ', 'speaker:爱音', 'structure::', 'text:你好', 'structure:;'], 'leading whitespace stays plain');
  assert.deepEqual(k('WebGAL:Hello|World;'), ['speaker:WebGAL', 'structure::', 'text:Hello|World', 'structure:;'], '| inside a dialogue body is text, not a separator');
});

test('the browser-side deriveStageState agrees with src/stage.js', async () => {
  const { deriveStageState } = loadClientSpec().factory(requireReact);
  const { deriveStageState: reference } = await import('../src/stage.js');
  const script = 'changeBg:a.jpg -next;\nchangeFigure:x.png -left -id=hero;\nbgm:none;\n祥子:你好 -notend;\nchoose:A:x.txt|B;\nintro:一|二;\nchangeScene:z.txt;\nchangeFigure:none -id=hero;\n';
  for (let line = 0; line <= 8; line += 1) assert.deepEqual(deriveStageState(script, line), reference(script, line), `line ${line}`);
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

test('workspaceJoin and locate build the WorkspaceLocation the workspaceFiles RPCs expect', () => {
  const mod = loadClientSpec().factory(requireReact);
  // POSIX 根：相对路径用 "/" 接上去；"." / 空 / "./" 都归约到根本身
  assert.equal(mod.workspaceJoin('/home/me/proj', 'examples/demo/.webgal-status.json'), '/home/me/proj/examples/demo/.webgal-status.json');
  assert.equal(mod.workspaceJoin('/home/me/proj/', '.'), '/home/me/proj');
  assert.equal(mod.workspaceJoin('/home/me/proj', ''), '/home/me/proj');
  assert.equal(mod.workspaceJoin('/home/me/proj', './game/scene/start.txt'), '/home/me/proj/game/scene/start.txt');
  // Windows 根写法用反斜杠时，根与相对段之间也用反斜杠；rel 内部的斜杠不改写（与宿主 resolveWorkspacePath 一致，Windows 接受混用）
  assert.equal(mod.workspaceJoin('D:\\ws\\proj', 'game/scene/start.txt'), 'D:\\ws\\proj\\game/scene/start.txt');
  // 盘符/UNC 绝对路径原样返回
  assert.equal(mod.workspaceJoin('D:\\ws\\proj', 'D:\\elsewhere\\x.txt'), 'D:\\elsewhere\\x.txt');
  assert.equal(mod.workspaceJoin('/ws', '\\\\server\\share\\x.txt'), '\\\\server\\share\\x.txt');
  assert.equal(mod.workspaceJoin('/ws', '/abs/x.txt'), '/abs/x.txt');
  // locate：hostId 省略即本机——键都不带；给了就带上（远程执行主机）
  assert.deepEqual(mod.locate('/ws', '.', undefined), { path: '/ws' });
  assert.deepEqual(mod.locate('D:\\ws', 'proj/.webgal-status.json'), { path: 'D:\\ws\\proj/.webgal-status.json' });
  assert.deepEqual(mod.locate('/ws', 'a.txt', 'dev-01'), { hostId: 'dev-01', path: '/ws/a.txt' });
});

test('loadStatus searches the session root with a WorkspaceLocation and reads the hit by absolute path', async () => {
  const mod = loadClientSpec().factory(requireReact);
  const calls = [];
  const page = (text, eof) => ({ ok: true, value: { text, lines: eof ? 1 : 2, eof, offset: 1, absolutePath: 'x', version: 'v' } });
  const files = {
    search: async (...args) => { calls.push(['search', ...args]); return { ok: true, value: { matches: [{ path: 'examples/deep/nested/.webgal-status.json' }, { path: 'assets/generated/demo/.webgal-status.json' }, { path: 'examples/demo/.webgal-status.json' }] } }; },
    read: async (...args) => { calls.push(['read', ...args]); return page(JSON.stringify({ title: 'Demo', projectDir: 'D:\\ws\\examples\\demo' }), true); },
  };
  // 三个 RPC 都是 (sessionId, location, …)：search 的 location 是工作区根本身，请求在第 3 位；命中按路径最短取
  const found = await mod.loadStatus(files, 's', 'D:\\ws', undefined);
  assert.equal(found.path, 'examples/demo/.webgal-status.json', 'the shortest hit wins');
  assert.equal(found.status.title, 'Demo');
  assert.deepEqual(calls[0].slice(0, 3), ['search', 's', { path: 'D:\\ws' }]);
  assert.deepEqual(calls[0][3], { query: '.webgal-status.json', excludedPaths: [], includeHidden: true, respectGitignore: false }, 'the search request moved to the 3rd business argument');
  assert.deepEqual(calls[1].slice(0, 3), ['read', 's', { path: 'D:\\ws\\examples/demo/.webgal-status.json' }], 'read addresses the hit by absolute path');
  assert.ok(calls[1][3].limit > 0, 'read still pages by lines');
  // 远程执行主机：hostId 原样进 location
  calls.length = 0;
  files.read = async (...args) => { calls.push(['read', ...args]); return page(JSON.stringify({ title: 'Remote' }), true); };
  await mod.loadStatus(files, 's', '/home/me/proj', 'dev-01');
  assert.deepEqual(calls[0].slice(0, 3), ['search', 's', { hostId: 'dev-01', path: '/home/me/proj' }]);
  assert.deepEqual(calls[1].slice(0, 3), ['read', 's', { hostId: 'dev-01', path: '/home/me/proj/examples/demo/.webgal-status.json' }]);
});

test('subscribeChanges watches the status file by WorkspaceLocation and stops the follower through a bound dispose', async () => {
  const mod = loadClientSpec().factory(requireReact);
  // workspaceFiles.changes 返回的 Follower 的真实形状：只有 dispose()（依赖 this），没有 unsubscribe
  const makeFollower = () => ({
    disposed: 0,
    dispose() { if (this === undefined || this.disposed === undefined) throw new TypeError("Cannot read properties of undefined (reading 'disposed')"); this.disposed += 1; },
    async *[Symbol.asyncIterator]() { yield { kind: 'ready' }; yield { kind: 'change' }; await new Promise(() => {}); },
  });
  const follower = makeFollower();
  const seen = [];
  const watched = [];
  const stop = mod.subscribeChanges({ changes: async (...args) => { watched.push(args); return follower; } }, 's', { path: '/ws/.webgal-status.json' }, () => seen.push('change'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(seen, ['change'], 'change frames reach the callback');
  assert.deepEqual(watched, [['s', { path: '/ws/.webgal-status.json' }]], 'changes receives (sessionId, location) — never a bare relative path');
  assert.doesNotThrow(() => stop(), 'cleanup must call dispose on the follower, never unbound');
  assert.ok(follower.disposed >= 1, 'the follower was disposed');
  // 卸载发生在流就绪之前：晚到的 follower 也要被 dispose，不能泄漏
  const late = makeFollower();
  let resolveChanges;
  const stopLate = mod.subscribeChanges({ changes: () => new Promise((resolve) => { resolveChanges = resolve; }) }, 's', { path: '/ws/.webgal-status.json' }, () => {});
  stopLate();
  resolveChanges(late);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(late.disposed, 1);
  // 流本身不可用：吞掉，面板退回手动刷新
  assert.doesNotThrow(() => mod.subscribeChanges({ changes: async () => { throw new Error('no watch'); } }, 's', { path: '/ws/.webgal-status.json' }, () => {})());
});

test('static review guards: theme tokens exist, one grid only in the wide branch, four semantic colors, state sync without banners', () => {
  const src = readFileSync(SOURCE, 'utf8');
  const THEATRE_HEX = new Set(['#fff', '#eee', '#f5f5f5', '#111722', '#111', '#0F172A', '#000']);
  // 只用宿主 design-platform.css 里真实存在的 token，fallback 是浅色设计稿值
  const used = [...new Set([...src.matchAll(/var\((--dsw-alias-[a-z0-9-]+)(?:,[^)]*)?\)/g)].map((m) => m[1]))];
  assert.ok(used.length >= 10);
  for (const token of used) assert.ok(/--dsw-alias-(state-error-primary|state-success-primary|state-warn-primary|button-primary-hover|label-on-color|label-primary|label-secondary|label-tertiary|bg-layer-1|bg-layer-2|border-l2|brand-primary|interactive-bg-hover)$/.test(token), `unexpected token ${token}`);
  assert.ok(!/--dsw-alias-color-/.test(src), 'no made-up --dsw-alias-color-* names');
  // hex 字面值只许住在三处：WG 变量表（明 / 暗）、分支图配色表 GRAPH_COLORS、var() fallback；
  // 舞台 / 灯箱 / 游戏帧是不随主题变化的固定深色剧场（角色名胶囊锁定浅底深字），另列白名单
  const stripped = src
    .replace(/const WG = \{[\s\S]*?\n    \};\n/, '')
    .replace(/const GRAPH_COLORS = \{[\s\S]*?\n    \};\n/, '')
    .replace(/var\([^)]*\)/g, '')
    .replace(/'(#[0-9a-fA-F]{3,8})'/g, (m, hex) => (THEATRE_HEX.has(hex) ? "''" : m));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(stripped), 'every other hex lives in the WG / GRAPH_COLORS tables or a var() fallback');
  // 画布 / 卡片：输入框和次级按钮用卡片底色 + border-l2；全部颜色只经 --wg-* 变量
  assert.match(src, /field: \{.*background: T\.card/);
  assert.match(src, /textarea: \{.*background: T\.card/);
  assert.match(src, /const fill = primary \? T\.accent : T\.card/);
  assert.match(src, /canvas: 'var\(--wg-canvas\)'/);
  assert.match(src, /card: 'var\(--wg-card\)'/);
  assert.doesNotMatch(src, /\bT = \{[^}]*--dsw-alias/, 'components never touch host tokens directly; only the WG tables do');
  assert.ok(src.split('\n').filter((l) => l.includes('T.label3')).length >= 4, 'tertiary label stays on de-emphasised things (idle trash, image placeholder, gutter numbers, comments, semicolons, tray kind prefix)');
  // 脚本编辑器：行号槽与 textarea 共用一个行高常量，滚动同步走 scrollTop，主区不滚；语音用 -file 参数而不是自造的 vocal: 指令
  assert.ok(!/saveHint/.test(src), 'no teaching copy under the editor');
  assert.ok((src.match(/lineHeight: `\$\{LINE_HEIGHT\}px`/g) ?? []).length >= 2, 'textarea and gutter share one line height');
  assert.match(src, /gutterRef\.current\.scrollTop = top;\s*if \(layerRef\.current\) \{ layerRef\.current\.scrollTop = top; layerRef\.current\.scrollLeft = left; \}/, 'the gutter and the highlight layer follow the textarea scroll (both axes for the layer)');
  assert.match(src, /const SCRIPT_MAIN = \{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0, minHeight: 0, overflowX: 'hidden', overflowY: 'auto'/, 'the script main area is the vertical scroll container (two-level scrolling)');
  assert.ok(!/vocal:\$\{/.test(src), 'voice is the -file parameter on a dialogue line, never a made-up vocal: command');
  // 插入语句写相对资源目录的裸路径（WebGAL 指令内容相对 game/<dir>/），不带 figure/ bgm/ 目录前缀
  assert.match(src, /statement: \(f\) => `changeBg:\$\{f\} -next;`/);
  assert.match(src, /statement: \(f\) => `changeFigure:\$\{f\} -left;`/);
  assert.match(src, /statement: \(f\) => `bgm:\$\{f\};`/);
  assert.doesNotMatch(src, /changeBg:background\/\$\{f\}|changeFigure:figure\/\$\{file\}|bgm:bgm\/\$\{f\}/, 'no doubled directory prefix');
  // 单列是默认布局；grid 只出现在「预览在跑且容器 ≥ 1080」的概览双栏分支里
  const grids = src.split('\n').filter((line) => /gridTemplateColumns/.test(line));
  assert.equal(grids.length, 2, 'two grids: the overview columns and the single-column asset stack in the right column');
  assert.ok(grids.every((line) => /wide \? \{/.test(line)), 'both grids exist only in the two-column branch');
  assert.match(src, /const wide = width >= TWO_COLUMN_WIDTH && view === 'overview' && !!s\.preview/, 'two columns only when the preview runs and the container is ≥ 1080');
  assert.match(src, /gridTemplateColumns: 'minmax\(0, 1fr\) minmax\(440px, 520px\)'/, 'the right column keeps 440–520px');
  assert.match(src, /gridTemplateColumns: '1fr', gap: 8 \}/, 'asset categories stack in a single column inside the right column');
  assert.doesNotMatch(src, /position: 'sticky', top: 54/, 'the preview column is not sticky: it scrolls in natural flow above the chapter card');
  assert.match(src, /maxHeight: cap, overflow: 'hidden'/, 'the single-column preview theatre is height-capped');
  assert.match(src, /const cap = tall \? 'calc\(100vh - 220px\)' : 'clamp\(220px, 42vh, 400px\)'/, 'clamp(220px, 42vh, 400px) in one column, viewport-bound in two');
  assert.match(src, /aspectRatio: '16 \/ 9'/, 'game frame keeps the 16:9 aspect instead of stretching');
  assert.ok(!/action: start/.test(src), 'copy does not leak tool argument syntax');
  assert.match(src, /respectGitignore: false/, 'status file is found even when gitignored');
  assert.match(src, /excludedPaths: \[\]/, 'search request carries every required wire field');
  assert.match(src, /mode: 'no-cors'/, 'preview liveness probe does not trip CORS');
  // 状态同步：预览 / 保存 / 导入都在命令返回后主动重读快照，不等 watch 流；成功不弹横幅
  assert.match(src, /const runPreview = [\s\S]*?await load\(true\);/, 'preview actions reload the status themselves');
  assert.ok(!/setNotice\(\{ kind: 'ok'/.test(src), 'successes never render a banner');
  for (const removed of ['noPreview', 'clean:', 'noticeOk', 'needsFix']) assert.ok(!src.includes(removed), `${removed} copy removed`);
  assert.match(src, /const figureRel = \(ref\) => `figure\//, 'character figures go through the same figure/<file> path as the asset zone');
  assert.match(src, /const MAIN = \{ flex: '1 1 auto', minWidth: 0, minHeight: 0, overflowY: 'auto', padding: '0 12px 12px' \}/, 'main area scrolls under the fixed bar');
  // 写入通道：命令行 + 文件回执附件（dsh-commands CommandSubmitAttachment 的 file 变体）
  assert.match(src, /`\/webgal \$\{JSON\.stringify\(req\)\}`/);
  assert.match(src, /\{ type: 'file', receiptId: uploaded\.value\.receiptId \}/);
  assert.match(src, /commands\.execute\(sessionId, /);
  assert.match(src, /\{ a: 'asset', dir, kind, delete: rel \}/, 'asset deletion goes through the same command channel');
  assert.match(src, /\{ a: 'preview', dir, action, \.\.\.\(scene \? \{ scene \} : \{\}\), \.\.\.\(line \? \{ line \} : \{\}\) \}/, 'preview actions go through the command channel (scene + optional line); disk is never edited');
  assert.match(src, /const playFrom = \(scene, line = null\) => \(s\.previewSync \? runPreview\('jump', scene, \{ reload: false, line \}\) : runPreview\('start', scene\)\);/, 'connected page → WebSocket jump with the cursor line as sentenceId; otherwise pin start.txt');
  assert.match(src, /\{ a: 'write', dir, scene, content: '' \}/, 'new scenes are created empty through the write channel');
  // 音频：同一时间只放一条（模块级 currentAudio），播放中是 ■ 停止态 + 进度条
  assert.match(src, /if \(currentAudio\.el && currentAudio\.el !== el\) currentAudio\.el\.pause\(\);/, 'starting a clip stops the previous one');
  assert.match(src, /playing \? ICONS\.stop : ICONS\.play/, 'the button shows ■ while playing');
  assert.match(src, /el\.addEventListener\('timeupdate', tick\)/, 'progress follows timeupdate');
  // 大图预览：Esc 与点空白关闭
  assert.match(src, /if \(e\.key === 'Escape'\) onClose\(\);/);
  assert.match(src, /onClick: onClose, tabIndex: -1/);
  // 替换：不吃 accept 过滤、FileList 先转数组（受控 input 重置 value 后 live FileList 会被清空）、错误进红色横幅
  assert.match(src, /const files = Array\.from\(fileList \?\? \[\]\);/, 'FileList is snapshotted before the input is reset');
  assert.doesNotMatch(src, /ref: inputRef, type: 'file', accept: ACCEPT\[kind\]/, 'replace inputs have no accept attribute');
  assert.match(src, /\}, \/\^CONFLICT:\/\);\s*\/\*\* 删除素材/, 'import failures are never swallowed: only CONFLICT is handled by the caller');
  // 缓存穿透：素材 URL 带 ?v=<mtime>；音频 url 变化先停再 load
  assert.match(src, /const assetUrl = \(baseUrl, rel, version\) =>/, 'asset URLs carry a version');
  assert.match(src, /if \(!el\.paused\) el\.pause\(\);\s*el\.load\(\);/, 'a replaced clip stops and reloads instead of finishing the old buffer');
});

test('theme: --wg-* variables flip with the host dark markers, dark syntax tokens are high-contrast, and the panel root scopes them', () => {
  const mod = loadClientSpec().factory(requireReact);
  const { WG, THEME_CSS: cssText, graphPalette, themeFromMarkers, luminance } = mod;
  const THEME_CSS = cssText.trim();
  const src = readFileSync(SOURCE, 'utf8');
  assert.deepEqual(Object.keys(WG.dark).sort(), Object.keys(WG.light).sort(), 'light and dark define the same variable set');
  for (const name of Object.keys(WG.light)) assert.ok(src.includes(`var(${name})`), `${name} is consumed through T`);
  // 深色语法高亮：台词正文亮白、旁白亮灰、说话人三种柔和亮色、指令亮蓝、目标亮紫、flag 亮青、结构符 / 注释中灰
  assert.deepEqual([WG.light['--wg-tok-text'], WG.dark['--wg-tok-text']], ['#0F172A', '#F1F5F9'], 'dialogue body: near-black on light, bright white on dark');
  assert.equal(WG.dark['--wg-tok-narration'], '#94A3B8');
  assert.deepEqual([WG.dark['--wg-tok-speaker-a'], WG.dark['--wg-tok-speaker-b'], WG.dark['--wg-tok-speaker-c']], ['#2DD4BF', '#60A5FA', '#F472B6']);
  assert.deepEqual([WG.dark['--wg-tok-command'], WG.dark['--wg-tok-target'], WG.dark['--wg-tok-flag'], WG.dark['--wg-tok-struct']], ['#60A5FA', '#C084FC', '#38BDF8', '#64748B']);
  assert.deepEqual([WG.light['--wg-tok-command'], WG.light['--wg-tok-text']], ['#2563EB', '#0F172A'], 'the light palette is unchanged');
  // 行级底色与当前行：深色下用半透明提亮叠加
  assert.deepEqual([WG.dark['--wg-tint-media'], WG.dark['--wg-tint-flow'], WG.dark['--wg-current-line']], ['rgba(96, 165, 250, 0.09)', 'rgba(192, 132, 252, 0.10)', 'rgba(255, 255, 255, 0.08)']);
  assert.deepEqual([WG.light['--wg-tint-media'], WG.light['--wg-tint-flow']], ['rgba(37, 99, 235, 0.045)', 'rgba(124, 58, 237, 0.05)']);
  // 配对色：深色下宿主品牌色近白，主按钮 / 胶囊上的字必须是深色；禁用态显式配色；剧场衬底随主题
  assert.deepEqual([WG.light['--wg-on-accent'], WG.dark['--wg-on-accent']], ['#FFFFFF', '#0F1115']);
  assert.deepEqual([WG.dark['--wg-disabled-bg'], WG.dark['--wg-disabled-text']], ['#2C2C2E', '#7C8596']);
  assert.deepEqual([WG.light['--wg-theatre'], WG.dark['--wg-theatre']], ['#F1F5F9', '#111318']);
  assert.match(WG.dark['--wg-accent'], /^var\(--dsw-alias-brand-primary/, 'surfaces and text still map to the host tokens, which already flip');
  // THEME_CSS：根作用域 + 六条宿主深色标记 + 媒体兜底（显式浅色 / data-wg-light 时让位）+ 舞台容器尺寸规则
  assert.match(THEME_CSS, /^\.webgal-root\{--wg-canvas:var\(--dsw-alias-bg-layer-2, #F7F8FA\);/);
  for (const selector of ['body[data-ds-dark-theme] .webgal-root', 'html.dark .webgal-root', 'body.dark .webgal-root', 'html[data-theme="dark"] .webgal-root', 'body[data-theme="dark"] .webgal-root', '.webgal-root[data-wg-dark]']) assert.ok(THEME_CSS.includes(selector), selector);
  assert.match(THEME_CSS, /@media \(prefers-color-scheme:dark\)\{html:not\(\[data-ds-theme-source="light"\]\) body:not\(\[data-ds-dark-theme\]\) \.webgal-root:not\(\[data-wg-light\]\)\{--wg-canvas:/);
  assert.match(THEME_CSS, /\.wg-stage-frame\{width:100%\}\s*@supports \(width:1cqw\)\{\.wg-stage-frame\{width:min\(100cqw,calc\(100cqh \* 16 \/ 9\)\)\}\}/);
  // 判定矩阵：宿主标记优先；显式浅色永不翻转；没有标记按背景亮度（< 0.4），再退到系统偏好
  assert.deepEqual(themeFromMarkers({ bodyDark: true, source: 'light' }), { dark: true, explicit: true }, 'the DSH body attribute wins');
  for (const markers of [{ source: 'dark' }, { htmlDark: true }, { bodyDarkClass: true }, { dataTheme: 'dark' }, { colorScheme: 'dark', mediaDark: false }]) assert.deepEqual(themeFromMarkers(markers), { dark: true, explicit: true }, JSON.stringify(markers));
  for (const markers of [{ source: 'light', mediaDark: true, bgLuminance: 0.02 }, { dataTheme: 'light' }, { colorScheme: 'light' }]) assert.deepEqual(themeFromMarkers(markers), { dark: false, explicit: true }, `explicit light never flips: ${JSON.stringify(markers)}`);
  assert.deepEqual(themeFromMarkers({ source: 'system', bgLuminance: 0.03 }), { dark: true, explicit: false }, 'no marker: judge by the host background luminance');
  assert.deepEqual(themeFromMarkers({ source: 'system', bgLuminance: 0.8 }), { dark: false, explicit: false });
  assert.deepEqual(themeFromMarkers({ mediaDark: true }), { dark: true, explicit: false }, 'last resort: the OS preference');
  assert.deepEqual(themeFromMarkers({}), { dark: false, explicit: false });
  assert.ok(Math.abs(luminance('rgb(35, 35, 36)') - 0.017) < 0.005, 'relative luminance of the dark card surface');
  assert.equal(luminance('rgb(255, 255, 255)'), 1);
  assert.equal(luminance('transparent'), null);
  // 分支图配色随主题：深色下点阵 / 卡片 / 文字换成深底浅字；路线主干色不变
  const light = graphPalette(false);
  const dark = graphPalette(true);
  assert.notEqual(light.card, dark.card);
  assert.equal(dark.title, '#E5E9F0');
  assert.equal(light.trunk, dark.trunk);
  // 根元素带 .webgal-root（变量作用域），<style> 里带着变量表
  const html = renderLoaded(RUNNING, { 0: { status: RUNNING, path: 'examples/ansugar/.webgal-status.json' } });
  assert.match(html, /<div class="webgal-root" style="/);
  assert.match(html, /<style>\n?\.webgal-root\{--wg-canvas:var\(--dsw-alias-bg-layer-2, #F7F8FA\);/, 'the variable table ships inside the panel <style>');
  // 舞台：角色名胶囊锁定浅底深字；舞台占位是尺寸容器，控制条 flex-shrink:0
  assert.match(src, /const SPEAKER_PILL = \{[^}]*background: 'rgba\(248, 250, 252, 0\.94\)', color: '#0F172A'/, 'the speaker pill pairs a light fill with an explicit dark text');
  assert.match(src, /flex: '1 1 0', minHeight: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', containerType: 'size', overflow: 'hidden' \}/, 'the stage holder is a size container that eats the height left over by the controls');
  assert.match(src, /className: 'wg-stage-frame',\s*style: \{ position: 'relative', aspectRatio: '16 \/ 9', borderRadius: 8, overflow: 'hidden', background: '#111722', flex: 'none' \}/, 'the stage frame keeps 16:9 and is sized by the container units');
  assert.ok((src.match(/\{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' \}|justifyContent: 'center', gap: 4, fontSize: 11, flex: 'none'/g) ?? []).length === 2, 'step bar and asset pills never shrink');
});
