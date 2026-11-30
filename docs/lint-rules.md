# Lint 规则

`webgal_lint_scene` 和 `webgal_write_scene` 对 `game/scene/*.txt` 做三层静态检查。每条诊断是：

```json
{ "file": "chapter1.txt", "line": 7, "severity": "error", "code": "SCENE_NOT_FOUND", "message": "…" }
```

`line` 是物理行号；续行语句取首行行号。工程级诊断（孤立剧本、缺少入口）的 `line` 为 0。

所有检查都是纯函数，只读文件，不调用模型。

## 语法层

| Code | 级别 | 触发条件 |
|---|---|---|
| `MARKDOWN_FENCE` | error | 行首 ```` ``` ```` |
| `MARKDOWN_HEADING` | error | 行首 `#` 到 `######` 后跟空格 |
| `HTML_COMMENT` | error | `<!--` 或 `-->` 开头 |
| `C_STYLE_COMMENT` | error | `//` 开头；引擎会把它当对白显示 |
| `MARKDOWN_LIST` | warning | `* item` 或 `- item`；引擎会当对白显示，或缩进时被当作续行吞进上一条语句 |
| `COMMAND_MISSING_COLON` | error | 没有冒号、首个词是已知指令且余文像参数（`changeBg bg.png`、`setVar a=1`） |
| `COMMAND_SPACE_BEFORE_COLON` | error | 冒号前的词含空格且去空格后是指令（`changeBg :bg.png`） |
| `COMMAND_CASE` | warning | 大小写不一致的指令名（`ChangeBg`）；指令名区分大小写，引擎会把它当说话人 |
| `COMMAND_TYPO` | warning | 与某个指令名编辑距离为 1（`changeFigre`） |
| `INVALID_ARGUMENT` | warning | `changeFigure` / `changeFigureDiff` 的未知 `-flag` |
| `LABEL_EMPTY` | error | `label:` 或 `jumpLabel:` 后为空 |
| `DUPLICATE_LABEL` | error | 同一文件内重复的 `label` |
| `CHOOSE_SYNTAX` | error | `choose` 没有选项，或某个选项缺少 `文本:目标` |
| `SCENE_TARGET_EMPTY` | error | `changeScene` / `callScene` 后为空 |
| `SCENE_EXT_REQUIRED` | warning | `changeScene` / `callScene` 的目标没有 `.txt` 后缀 |

`changeFigure` 的已知 flag 列在 `src/linter-syntax.js` 的 `FIGURE_FLAGS`。未知 flag 只告警，便于兼容新版本引擎。

## 资源引用层

| Code | 级别 | 触发条件 |
|---|---|---|
| `ASSET_NOT_FOUND` | error | 引用的文件不在对应目录 |

指令到目录的映射：

| 指令 | 目录 |
|---|---|
| `changeBg` | `game/background` |
| `changeFigure`、`changeFigureDiff`、`miniAvatar`、`unlockCg` | `game/figure` |
| `character:<name>` | `game/figure/<name>/figure.json` |
| `bgm`、`unlockBgm` | `game/bgm` |
| `playEffect` | `game/vocal` |
| 对白的 `-xxx.ogg` 等音频参数 | `game/vocal` |

- 路径做精确字符串匹配，不看文件系统的大小写规则，所以 Windows 和 Linux 上结果一致。
- 大小写不一致时报错，并在消息里给出真实文件名。
- 消息附带该目录现有文件（最多 8 个）或说明目录为空，末尾提示可用 `webgal_asset` 生成的 kind（`background` / `figure` / `bgm` / `vocal` 四个目录都可以）。
- 内容为空或 `none` 时跳过；`?type=spine` 这类查询串和开头的 `./` 会被剥掉再匹配。

## 控制流层

| Code | 级别 | 触发条件 |
|---|---|---|
| `SCENE_NOT_FOUND` | error | `changeScene`、`callScene`、`choose` 的 `.txt` 目标不存在 |
| `LABEL_NOT_FOUND` | error | `jumpLabel` 的目标，或 `choose` 的非 `.txt` 目标，不是当前文件内定义的 `label` |
| `SCENE_CASE_MISMATCH` | warning | 场景目标仅大小写与磁盘上的文件不同 |
| `START_SCENE_MISSING` | error | 没有 `game/scene/start.txt` |
| `ORPHAN_SCENE` | warning | 从 `start.txt` 沿 `changeScene` / `callScene` / `choose` 的场景跳转不可达 |

- `choose` 的目标以 `.txt` 结尾按场景文件处理，否则按当前文件内的 `label` 处理。
- 场景目标缺 `.txt` 时按补全后的名字查找（语法层同时给出 `SCENE_EXT_REQUIRED`）。
- 缺少 `start.txt` 时只报 `START_SCENE_MISSING`，不再给每个场景加孤立警告。
