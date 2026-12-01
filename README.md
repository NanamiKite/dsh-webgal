# dsh-webgal

给 DeepSeek Harness（DSH）Agent 用的 WebGAL 视觉小说制作工具链。Agent 定大纲、写剧本、补素材，插件用确定性的静态检查管住资源幻觉、语法错误和分支死链；右侧边栏的面板让你亲手编辑大纲和脚本、拖入素材，并在本机起一个跑着真实引擎的横屏预览。

纯本地、零第三方运行时依赖：所有检查都是只读文件的纯函数；默认的素材 provider 用程序化方式生成 PNG / WAV，不调用模型，不访问网络。

## 快速开始

1. 在 DSH 的 **Plugins** 页选择 **Add plugin**，填本仓库目录。
2. 从 [WebGAL Releases](https://github.com/OpenWebGAL/WebGAL/releases) 下载 `WebGAL-<version>-web.zip`，让 Agent 调用 `webgal_runtime_install` 装上（一次性）。
3. 新开一个会话，让 Agent 用 `webgal_init` 建工程，`webgal_story` 定人物和章节——或者直接在右侧边栏的「WebGAL」页签里点「创建工程」。
4. Agent 逐章用 `webgal_write_scene` 写剧本，每次写入都返回带文件和行号的诊断；你也可以在面板里点章节自己写，保存走同一条校验。
5. 诊断里的 `ASSET_NOT_FOUND` 会指明用 `webgal_asset` 生成哪个素材；把现成的图片、音频拖进面板的投放区也行。
6. 面板里点「启动预览」就能看到真实游戏画面；游戏是 16:9 横屏，「弹出独立窗口」把页签浮成一个横向面板，预览在跑且侧栏够宽（≥ 1080px）时总览自动分左右两栏。

## 工具

| 工具 | 用途 |
|---|---|
| `webgal_init` | 建 `game/config.txt`、`game/scene/start.txt` 和 `background` / `figure` / `bgm` / `vocal` 目录，幂等 |
| `webgal_runtime_install` | 安装官方预编译的 WebGAL 引擎，供预览托管 |
| `webgal_story` | 读写 `game/story.json`：人物、章节、分支，跨会话保持剧情一致 |
| `webgal_write_scene` | 写入场景并立即 lint |
| `webgal_asset` | 生成素材写入 `game/`，登记到 `assets_meta.json` |
| `webgal_list_assets` | 列出 `game/` 下真实存在的文件及其元数据 |
| `webgal_lint_scene` | 三层静态检查：语法、资源引用、控制流 |
| `webgal_preview` | `start` / `stop` / `status` 本地预览服务 |

参数与返回值见 [docs/tools.md](docs/tools.md)。

## 文档

- [工具参考](docs/tools.md)：八个工具的参数、返回值和推荐工作流
- [Lint 规则](docs/lint-rules.md)：全部诊断代码、触发条件和资源目录映射
- [侧边栏面板](docs/panel.md)：编辑大纲与脚本、拖放素材、横屏预览、`/webgal` 写入通道
- [安装与配置](docs/installation.md)：安装、侧边栏面板、引擎安装、配置
- [开发](docs/development.md)：目录结构、浏览器半侧、素材 provider 接口、测试命令

## 已知限制

- 默认素材是程序化占位：渐变背景、剪影立绘、静音音频，用来跑通流程和试玩分支，不是成品美术。生成式素材通过 provider 接口接入，需要第三方 API；现成文件可以直接拖进面板。
- 预览服务只监听 `127.0.0.1`；没装引擎时只能直接访问 `game/` 下的文件。
- 工具和面板的写入都在 DSH Host 进程内运行，不受 Session 文件沙箱限制。
- 指令集合按 WebGAL 官方文档整理；引擎新增指令或参数时需要同步 `src/parser.js` 和 `src/linter-syntax.js`。

## License

GPL-3.0-or-later，见 [LICENSE](LICENSE)。
