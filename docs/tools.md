# 工具（Tools）

插件向 Agent 注册八个工具。每个工具的参数校验、路径解析和输出渲染在 `tools.js`，核心逻辑是 `src/` 里的纯函数。

相对 `project_dir` 基于 Session 工作目录解析，绝对路径原样使用。

## 推荐工作流

```
webgal_init                建工程
webgal_runtime_install     一次性：安装 WebGAL 引擎（list 可查看已装版本）
webgal_story write         定大纲：人物、章节、分支
webgal_write_scene         逐章写剧本；每次写入自动 lint
webgal_asset               按 lint 的 ASSET_NOT_FOUND 提示补齐素材
webgal_lint_scene          全工程复查，直到零诊断
webgal_preview             启动本地预览，在浏览器试玩真实游戏
```

跨会话继续时先 `webgal_story read`，再写下一章。右侧边栏的「WebGAL」面板会随每次工具调用自动刷新。

## webgal_init

```
webgal_init(project_dir, title?)
```

创建标准工程布局：

```
game/
├── config.txt
├── scene/start.txt
├── background/
├── figure/
├── bgm/
└── vocal/
```

- 幂等：只补缺失的目录和文件，不覆盖已有内容。
- `title` 写入 `config.txt` 的 `Game_name`，并用来生成 8 位十六进制的 `Game_key`（官方要求 6–10 字符）。缺省为 `WebGAL`。
- `start.txt` 是一段能通过 lint 的最小入口场景。
- 插件配置了 `runtimeTemplate` 时，把该目录的顶层内容复制到工程根目录（跳过它自带的 `game/`），已有文件不覆盖。

返回 `{ project_dir, created: string[], runtime_template: string | null }`。

## webgal_list_assets

```
webgal_list_assets(project_dir)
```

列出 `game/` 下每个资源目录里真实存在的文件：`{ assets: [{ dir, path, meta? }] }`。

- `dir` 是 `game/` 下的子目录名，`path` 是相对该目录、以 `/` 分隔的路径。
- 工程根目录存在 `assets_meta.json` 时，按 `"<dir>/<path>"` 键把条目挂到 `meta` 上；JSON 非法或不是对象会报错。

## webgal_lint_scene

```
webgal_lint_scene(project_dir, scene_file?)
```

对指定或全部 `game/scene/*.txt` 执行三层检查，返回 `{ files, errors, warnings, diagnostics }`，`diagnostics` 按文件、行号排序。规则见 [lint 规则](lint-rules.md)。

- 省略 `scene_file` 时检查全部场景。
- 指定单个文件时，可达性等工程级分析仍在整个工程上计算，但只返回该文件的诊断。
- `game/scene/` 不存在或 `scene_file` 不存在时直接报错。

## webgal_write_scene

```
webgal_write_scene(project_dir, scene_file, content)
```

写入 `game/scene/<scene_file>` 并立即对它 lint，返回 `{ scene_file, created, lint }`。

- `scene_file` 必须是 `game/scene` 下以 `.txt` 结尾的相对路径；子目录自动创建；拒绝绝对路径和 `..`。
- 刚写入、尚未从 `start.txt` 链接的场景会得到一条 `ORPHAN_SCENE` 警告。

## webgal_preview

```
webgal_preview(project_dir, action, port?, scene?)
```

管理一个进程内的本地静态服务，绑定 `127.0.0.1`，托管整个工程目录。返回 `{ running, url?, port?, runtime?, scene? }`。

| action | 行为 |
|---|---|
| `start` | 启动；该工程已有服务则直接返回它。不带 `scene` 的一切 `start` 都从头开始 |
| `stop` | 停止该工程的服务 |
| `status` | 报告是否在运行及地址、钉住的开场场景、已连接的预览页数 |
| `jump` | 让已经打开的预览页切到 `scene` 第 1 行：走 WebGAL 自带的编辑器同步 WebSocket（`/api/webgalsync`），不重载、不改磁盘。页面还没连上就排队，连上即推；预览没跑会先启动 |

- `port` 缺省 8089，`0` 由系统分配空闲端口。
- `scene`（如 `chapter2.txt`）：配合 `jump` 是原地跳幕；配合 `start` 是兜底的「钉住开场场景」——预览服务对 `start.txt` 的请求改回一段 `changeScene:<scene>;`，其他场景照常，磁盘上的 `start.txt` 一个字节都不动，直到下一次不带 `scene` 的 `start`。
- 目录请求默认取 `index.html`；越界路径、解码失败和不存在的文件都返回 404。
- 插件卸载时停止全部预览服务。

装了运行时（见下面的 `webgal_runtime_install`）后，浏览器打开预览地址看到的就是真正的游戏画面：引擎文件来自已安装的运行时，`game/` 来自工程，工程目录本身不会被塞进引擎文件。没装运行时时只能直接访问 `game/` 下的文件。

## webgal_runtime_install

```
webgal_runtime_install(action, zip_path?, version?)
```

安装官方预编译的 WebGAL 引擎包，供 `webgal_preview` 合并托管。

| action | 行为 |
|---|---|
| `install` | 解压 `WebGAL-<version>-web.zip` 到插件的 `runtimeDir`（缺省 `~/.dsh/webgal-runtime`），版本号从文件名解析；已装过的版本不重复解压 |
| `list` | 列出已安装的版本 |

zip 来自 [WebGAL 官方 Releases](https://github.com/OpenWebGAL/WebGAL/releases)，每个版本都附带 `WebGAL-<version>-web.zip`。相对 `zip_path` 基于会话工作目录解析。安装一次即可，所有工程共用。

## webgal_story

```
webgal_story(project_dir, action, patch?)
```

读写 `game/story.json`——剧本大纲的单一事实来源。

| action | 行为 |
|---|---|
| `read` | 返回大纲文本；文件不存在时 `exists: false` |
| `write` | 把 `patch` 合并进 `story.json`，数组整体替换 |

`patch` 的顶层字段：

| 字段 | 类型 | 含义 |
|---|---|---|
| `title` / `premise` / `notes` | string | 标题、世界观、写作备注 |
| `characters` | `[{ id, name?, role?, figure? }]` | 人物；`figure` 是 `game/figure` 下的立绘路径 |
| `chapters` | `[{ id, title?, scene?, summary?, branches? }]` | 章节；`scene` 是 `.txt` 路径，`branches` 是 `[{ label?, to }]` |

约束：章节 `id` 唯一；`branches[].to` 必须指向已有的章节 `id`；非法 patch 不写文件，直接报错。

## webgal_asset

```
webgal_asset(project_dir, kind, name, description?, mood?, color?, overwrite?)
```

生成一个素材写入 `game/<dir>/<name>.<ext>`，并把描述和来源记到 `assets_meta.json`，之后 `webgal_list_assets` 会带出来。

| kind | 目录 | 格式 | 默认 provider 生成的内容 |
|---|---|---|---|
| `background` | `game/background` | PNG 2560×1440 | 按 `mood` 或从 `description` 猜的氛围，生成竖直渐变加地平线光带 |
| `figure` | `game/figure` | PNG 1200×2000 透明 | 带浅色头部的人形剪影，`color` 指定主色 |
| `bgm` | `game/bgm` | WAV | 2 秒静音 |
| `vocal` | `game/vocal` | WAV | 2 秒静音 |

- `name` 会被转小写并 slug 化，所以文件名跨平台一致；脚本里引用的路径要和返回的 `path` 一致。
- 同名文件已存在时不覆盖（`created: false`），设 `overwrite: true` 才替换。
- `mood` 可选值：`day` `sunset` `night` `indoor` `rain` `snow` `forest` `sea` `city` `dark` `neutral`。不传时按 `description` 里的关键词猜，天气和场所优先于时段。

`webgal_lint_scene` 报 `ASSET_NOT_FOUND` 时，消息末尾会直接写明用哪个 `kind` 生成，Agent 据此调用即可清零。

provider 是可替换的：`createAssetService([provider, ...])` 按优先级取第一个支持该 kind 的 provider。生成式 API 的接入点就是这个列表，见[开发](development.md)。
