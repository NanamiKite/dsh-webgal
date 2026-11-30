# 开发

## 目录

```
index.js              插件入口：apply() 注册工具，卸载时停止预览服务
tools.js              七个 ToolDefinition：参数校验、工作目录解析、输出渲染
src/
  args.js             工具参数校验（DSH 支持的 JSON Schema 子集）
  parser.js           WebGAL 脚本 → 语句列表
  asset-scanner.js    递归扫描 game/ 子目录，合并 assets_meta.json
  linter-syntax.js    语法层
  linter-assets.js    资源引用层
  linter-control-flow.js  控制流层
  linter.js           lintScene：编排三层，单文件 / 全量模式
  project.js          webgal_init 的工程初始化
  scene-writer.js     webgal_write_scene 的写入与自动 lint
  preview-server.js   node:http 静态服务与按工程的管理器
  story.js            game/story.json 的校验、读写与渲染
  placeholder.js      零依赖位图编码（PNG / WAV）与占位素材生成
  asset-provider.js   provider 注册表：生成 → 写入 game/ → 更新 assets_meta.json
test/                 node:test 测试与 fixture
docs/                 按功能划分的文档
```

`src/` 不依赖 DSH，可以单独测试。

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
npm test           纯逻辑：参数校验、解析器、扫描器、三层 lint、初始化、写入、预览、大纲、占位素材、provider
npm run test:dsh   工具层，在 DSH 自带的 Electron 运行时下用真实的 dsh-tools 校验 schema
```

`test:dsh` 需要 `DSH_INSTALL_DIR` 和 `DSH_NODE_EXECUTABLE`，DSH 会话内的 shell 自带这两个变量。它通过 `test/dsh-hooks.mjs` 把 `@deepseek-ai/*` 的解析起点改到 DSH 安装目录，从 `app.asar` 里加载真实的 `assertSupportedJsonSchema` 和 `validateJsonSchemaValue`，用来确认工具的 schema 能被 registry 接受，且本地参数校验与 DSH 的判定一致。

## 约束

- `index.js` 和 `tools.js` 不 import 任何 `@deepseek-ai/*` 包。链接安装的本地 bundle 从自身目录解析裸包名，找不到 DSH 安装目录里的包。
- 工具以 `ctx.tools.register()` 接受的 `ToolDefinition` 形状直接构造，参数校验由 `src/args.js` 承担。
- 校验逻辑保持纯函数，不引入文件系统以外的副作用。

## 语法依据

指令集合和参数规则来自 WebGAL 官方文档：

- [Basic](https://docs.openwebgal.com/en/webgal-script/base.html)：注释、续行、转义、`none`、`-next`
- [Commands](https://docs.openwebgal.com/en/script-reference/commands/)：`changeFigure`、`choose`、`playEffect` 等
- [Audio](https://docs.openwebgal.com/en/webgal-script/audio.html)：`bgm`、`playEffect`、语音参数
- [Manage game resources](https://docs.openwebgal.com/en/resources.html)：`game/` 目录结构
- [Edit Game Configuration](https://docs.openwebgal.com/en/config.html)：`config.txt` 格式

引擎版本更新后，先核对上述页面再调整 `src/parser.js` 的 `KNOWN_COMMANDS` 和 `src/linter-syntax.js` 的 `FIGURE_FLAGS`。
