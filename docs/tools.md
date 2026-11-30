# 工具（Tools）

插件向 Agent 注册五个工具。每个工具的参数校验、路径解析和输出渲染在 `tools.js`，核心逻辑是 `src/` 里的纯函数。

相对 `project_dir` 基于 Session 工作目录解析，绝对路径原样使用。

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
webgal_preview(project_dir, action, port?)
```

管理一个进程内的本地静态服务，绑定 `127.0.0.1`，托管整个工程目录。返回 `{ running, url?, port? }`。

| action | 行为 |
|---|---|
| `start` | 启动；该工程已有服务则直接返回它 |
| `stop` | 停止该工程的服务 |
| `status` | 报告是否在运行及地址 |

- `port` 缺省 8089，`0` 由系统分配空闲端口。
- 目录请求默认取 `index.html`；越界路径、解码失败和不存在的文件都返回 404。
- 插件卸载时停止全部预览服务。

要预览完整的游戏画面，工程根目录需要有预编译的 WebGAL 运行时（`index.html` 及资源），通过[安装与配置](installation.md)的 `runtimeTemplate` 挂载。
