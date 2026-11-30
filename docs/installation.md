# 安装与配置

## 安装

**Web GUI**：在 **Plugins** 页选择 **Add plugin**，填本仓库目录。

**Agent**：让 DSH 执行 `plugin_manager` 的 `install_bundle`，`target` 填本仓库的绝对路径。

安装后 profile 的 `package.json` 多一条 `link:` 依赖，Loader 行 `webgal` 指向 `@local/dsh-webgal`。五个工具对所有使用该 profile 的 Session 生效。

## 更新代码

链接安装的 bundle 读取的是仓库文件，但已加载的模块不会因为文件变化而重新读取。改完代码后重启 DSH；在 **Plugins** 页把 bundle 关掉再打开只重新执行已加载的模块。

## 配置

Loader 行 `webgal` 的 `config` 只有一个字段：

| 字段 | 缺省 | 含义 |
|---|---|---|
| `runtimeTemplate` | `""` | 预编译 WebGAL 运行时目录（含 `index.html` 和资源）。`webgal_init` 会把它复制进新工程，`webgal_preview` 才有页面可托管 |

不配置时只创建 `game/` 目录，`webgal_preview` 只能直接访问 `game/` 下的文件。

## 运行环境

- 工具在 DSH Host 进程内运行，读写不受 Session 的文件沙箱限制。
- 预览服务只监听 `127.0.0.1`，本机可访问。
- 关闭插件会移除五个工具并停止运行中的预览服务。
