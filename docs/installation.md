# 安装与配置

## 安装

**Web GUI**：在 **Plugins** 页选择 **Add plugin**，填本仓库目录。

**Agent**：让 DSH 执行 `plugin_manager` 的 `install_bundle`，`target` 填本仓库的绝对路径。

安装后 profile 的 `package.json` 多一条 `link:` 依赖，Loader 行 `webgal` 指向 `@local/dsh-webgal`。八个工具对所有使用该 profile 的 Session 生效；浏览器半侧会在右侧边栏注册一个「WebGAL 工程」页签。

## 更新代码

链接安装的 bundle 读取的是仓库文件。改完代码后，在 **Plugins** 页把 bundle 关掉再打开，Loader 会重新导入模块；如果新代码没有生效，重启 DSH。

## 侧边栏面板

右侧边栏的「WebGAL 工程」页签显示当前会话工作区内工程的大纲、章节、资源计数、lint 诊断和预览按钮。

- 工程定位：面板用 DSH 的 `remote.workspaceFiles.search` 在会话工作区内找 `.webgal-status.json`——每个会改动工程的工具执行后都会重写这个文件。工程可以在工作区任意深度；有多个时取路径最短的，并把路径显示在标题下方。
- 自动刷新：面板订阅该文件的 `changes()` 流，Agent 每次调用工具后面板自动更新，不需要手动点刷新。
- 没有工程时显示三步引导。

## 安装 WebGAL 引擎

预览要显示真实游戏画面，需要一份预编译的 WebGAL 引擎。从 [官方 Releases](https://github.com/OpenWebGAL/WebGAL/releases) 下载 `WebGAL-<version>-web.zip`（约 52 MB），然后让 Agent 调用：

```
webgal_runtime_install(action: "install", zip_path: "<zip 路径>")
```

引擎解压到 `runtimeDir`（缺省 `~/.dsh/webgal-runtime/<version>`），所有工程共用，不复制进工程。`webgal_preview` 启动时自动取最新已安装版本与工程目录合并托管：引擎文件来自运行时，`game/` 来自工程，所以工程里的剧本和素材会覆盖引擎自带的示例游戏。

不装引擎时 `webgal_preview` 只托管工程文件，浏览器打开只能看到文件列表。

## 配置

Loader 行 `webgal` 的 `config` 有两个字段：

| 字段 | 缺省 | 含义 |
|---|---|---|
| `runtimeDir` | `~/.dsh/webgal-runtime` | `webgal_runtime_install` 的安装目录；`webgal_preview` 从这里取运行时 |
| `runtimeTemplate` | `""` | 旧路径：`webgal_init` 时把一个预编译运行时目录复制进新工程。新工程用 `runtimeDir` 即可，这个字段留给需要每个工程自带引擎副本的场景 |

## 运行环境

- 工具在 DSH Host 进程内运行，读写不受 Session 的文件沙箱限制。
- 预览服务只监听 `127.0.0.1`，本机可访问。
- 关闭插件会移除八个工具、卸载侧边栏页签并停止运行中的预览服务；已安装的引擎保留在 `runtimeDir`。
