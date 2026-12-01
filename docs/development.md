# 开发

## 目录

```
index.js              插件入口：apply() 注册工具与 /webgal 命令，卸载时停止预览服务
client.js             浏览器半侧：右侧边栏「WebGAL」页签，读状态、写工程、嵌预览（手写 loader-factory，无构建）
tools.js              八个 ToolDefinition：参数校验、工作目录解析、输出渲染
commands.js           面板的写入通道：一条 /webgal 命令，五个动作，复用 src/ 的同一批函数
src/
  args.js             工具参数校验（DSH 支持的 JSON Schema 子集）
  parser.js           WebGAL 脚本 → 语句列表
  asset-scanner.js    递归扫描 game/ 子目录，合并 assets_meta.json
  linter-syntax.js    语法层
  linter-assets.js    资源引用层
  linter-control-flow.js  控制流层
  linter.js           lintScene：编排三层，单文件 / 全量模式
  project.js          webgal_init 的工程初始化；readGameName 读 config.txt 标题
  scene-writer.js     webgal_write_scene 的写入与自动 lint
  preview-server.js   node:http 静态服务；可把运行时目录与工程目录合并托管；/api/webgalsync 上的编辑器同步 hub（跳幕）
  websocket.js       最小 RFC 6455 服务端（握手 + 文本帧 + ping/pong，只用 node:crypto）
  stage.js           deriveStageState(script, cursorLine)：光标跟随舞台的纯函数推导（背景 / 立绘槽位 / BGM / 当前行类型）
  story_graph.js     buildStoryGraph：只读剧情分支图——左 → 右分层（DFS 回边 + 最长路径）、层内重心排序、路线分色、连线控制点（curve / route / loop），边带物理行号 line、lane 汇总 scene + sourceLine 供面板跳行，随快照下发；traceLine 整线溯源。浏览器只画 SVG
  runtime.js          零依赖 zip 读取；安装 / 列出 / 解析 WebGAL 运行时版本
  status.js           面板快照 .webgal-status.json：每个会改动工程的工具或命令执行后刷新（分支图在这里带上 story.json 一起算）
  story.js            game/story.json 的校验、读写与渲染
  placeholder.js      零依赖位图编码（PNG / WAV）与占位素材生成
  asset-provider.js   provider 注册表：生成 → 写入 game/ → 更新 assets_meta.json；importFile 落盘拖入的现成文件
test/                 node:test 测试与 fixture
docs/                 按功能划分的文档
```

`src/` 不依赖 DSH，可以单独测试。

## 浏览器半侧

`client.js` 走 DSH 的 loader-factory 协议：`window.__ModuleLoader__.load({ id: 包名, factory(require) })`，`require('react')` 由浏览器模块表提供。它用 `ctx.sidebarRightTabs.register` 声明页签类型，`ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id })` 挂页面。

读：`ctx.remote.workspaceFiles` 读 Host 写的 `.webgal-status.json` 和 `game/scene/*.txt` 原文（按行分页读完）。写：`ctx.remote.commands.execute(sessionId, '/webgal <json>', attachments)`，拖进来的文件先经 `ctx.fileUpload.upload` 拿回执再作为附件提交。面板不在浏览器侧重复任何校验逻辑——校验在 Host，错误原文显示在红色横幅里。预览是 `iframe`，`aspect-ratio: 16 / 9` 等比缩放；「弹出横屏窗口」调 `ctx.sidebarRight.float(tabId, rect)`。

没有构建步骤，改 `client.js` 后 toggle 插件即可。`test/client.test.js` 用 devDependency 的 React 模拟 loader 环境，注入状态做服务端渲染，覆盖概览、大纲、脚本三个视图的渲染和写入通道的调用形状，但**不能替代真实浏览器渲染**——主题、布局、slot 注入、拖放的实际表现要在 DSH 页面里看。浏览器半侧的 loader 只注入 `react`，不能 import `src/` 的 ESM：需要共享的纯逻辑（如 `deriveStageState`）在 `client.js` 里保留一份逐字拷贝，并有一条单测用同一组输入比对两边输出。

主题分两层：组件只引用面板自己的语义变量 `--wg-*`（`client.js` 的 `T` 表），`WG` 表给每个变量定义明 / 暗两份值并写进根元素 `.webgal-root` 上的 `<style>`；浅色值映射到宿主 `design-platform.css` 里实际存在的 `--dsw-alias-*` token（加新 token 前先在那个文件里确认名字存在），深色值是单独调过的高对比配色。深色判定 `readTheme` 跟随宿主标记（`body[data-ds-dark-theme]` 等），没有标记时按背景亮度推断，`@media (prefers-color-scheme: dark)` 只兜底；`test/client.test.js` 的静态守卫要求 hex 字面值只住在 `WG` / `GRAPH_COLORS` 表或 `var()` fallback 里（固定的深色舞台另列白名单）。

## 素材 provider

`createAssetService(providers)` 接受按优先级排列的 provider 列表，每个 provider：

```js
{
  id: 'my-provider',
  kinds: ['background', 'figure'],   // 省略则支持全部 kind
  async generate(spec) {
    // spec: { kind, name, description, mood, color }
    return { data: Buffer, ext: '.png', meta: { ... } };  // meta 合并进 assets_meta.json
  }
}
```

第一个支持该 `kind` 的 provider 生效，其余作为回退。默认只有 `placeholder`。接入生成式 API 时，在 `index.js` 里把它放进列表首位即可；这是唯一需要引入第三方依赖的地方，`src/` 其余部分保持零依赖。

## 测试

```
npm test           纯逻辑：参数校验、解析器、扫描器、三层 lint、初始化、写入、预览、运行时安装、快照、/webgal 命令、面板渲染（Node 可跑）
npm run test:dsh   工具层，在 DSH 自带的 Electron 运行时下用真实的 dsh-tools 校验 schema；需要 DSH_INSTALL_DIR 和 DSH_NODE_EXECUTABLE
```

`react` / `react-dom` 是 devDependencies，只给 `test/client.test.js` 模拟浏览器 loader 环境用，运行时零依赖（浏览器侧的 React 来自 DSH 模块表）。

`test:dsh` 需要 `DSH_INSTALL_DIR` 和 `DSH_NODE_EXECUTABLE`，DSH 会话内的 shell 自带这两个变量。它通过 `test/dsh-hooks.mjs` 把 `@deepseek-ai/*` 的解析起点改到 DSH 安装目录，从 `app.asar` 里加载真实的 `assertSupportedJsonSchema` 和 `validateJsonSchemaValue`，用来确认工具的 schema 能被 registry 接受，且本地参数校验与 DSH 的判定一致。

## 约束

- `index.js`、`tools.js`、`commands.js` 不 import 任何 `@deepseek-ai/*` 包。链接安装的本地 bundle 从自身目录解析裸包名，找不到 DSH 安装目录里的包。
- 工具以 `ctx.tools.register()` 接受的 `ToolDefinition` 形状直接构造，参数校验由 `src/args.js` 承担；命令以 `ctx.commands.register()` 接受的 `CommandDefinition` 形状直接构造，JSON 载荷在 handler 里解析。
- 面板能做的每个写操作都同时有对应的工具（`init` ↔ `webgal_init`，`story` ↔ `webgal_story`，`write` ↔ `webgal_write_scene`，`asset` ↔ `webgal_asset` 的导入版，`preview` ↔ `webgal_preview`），两边调同一个函数，不要在一侧单独加逻辑。
- 校验逻辑保持纯函数，不引入文件系统以外的副作用。

## 语法依据

指令集合和参数规则来自 WebGAL 官方文档：

- [Basic](https://docs.openwebgal.com/en/webgal-script/base.html)：注释、续行、转义、`none`、`-next`
- [Commands](https://docs.openwebgal.com/en/script-reference/commands/)：`changeFigure`、`choose`、`playEffect` 等
- [Audio](https://docs.openwebgal.com/en/webgal-script/audio.html)：`bgm`、`playEffect`、语音参数
- [Manage game resources](https://docs.openwebgal.com/en/resources.html)：`game/` 目录结构
- [Edit Game Configuration](https://docs.openwebgal.com/en/config.html)：`config.txt` 格式

引擎版本更新后，先核对上述页面再调整 `src/parser.js` 的 `KNOWN_COMMANDS` 和 `src/linter-syntax.js` 的 `FIGURE_FLAGS`。
