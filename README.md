# @local/dsh-webgal

A DeepSeek Harness (DSH) Host-only bundle that gives the agent a **local, dependency-free WebGAL toolchain**:
the agent writes the script, the plugin keeps resources honest, syntax clean and branches linked, and serves a one-click preview.

All checks are deterministic pure functions over the project's files. No model calls, no network services, no build step.

## Tools

| Tool | What it does |
|---|---|
| `webgal_init(project_dir, title?)` | Creates the standard layout: `game/config.txt`, `game/scene/start.txt`, `game/background/`, `game/figure/`, `game/bgm/`, `game/vocal/`. Idempotent — existing files are never overwritten. If `runtimeTemplate` is configured, its prebuilt WebGAL shell is copied into the project root. |
| `webgal_list_assets(project_dir)` | Lists every file that really exists under `game/*`, grouped by directory. Entries of an optional root `assets_meta.json` (`{ "<dir>/<path>": { ...meta } }`) are attached as `meta`. |
| `webgal_lint_scene(project_dir, scene_file?)` | Three-layer static check with `file:line` diagnostics; one scene or all of them. |
| `webgal_write_scene(project_dir, scene_file, content)` | Writes `game/scene/<scene_file>` and lints it in the same call, returning `created | overwritten` plus the diagnostics. |
| `webgal_preview(project_dir, action, port?)` | `start` / `stop` / `status` of an in-process static server bound to `127.0.0.1` (default port 8089, `0` picks a free port). |

Relative `project_dir` paths resolve against the session working directory.

## Lint rules

Diagnostics are `{ file, line, severity, code, message }`, sorted by file then line.

| Layer | Code | Severity | Meaning |
|---|---|---|---|
| Syntax | `MARKDOWN_FENCE` `MARKDOWN_HEADING` `HTML_COMMENT` `C_STYLE_COMMENT` | error | Markdown / code-fence residue from generated text |
| Syntax | `MARKDOWN_LIST` | warning | `* item` or `- item` lines, which the engine shows as dialogue or swallows as a continuation |
| Syntax | `COMMAND_MISSING_COLON` `COMMAND_SPACE_BEFORE_COLON` | error | `changeBg bg.png;` — the engine shows it as dialogue |
| Syntax | `COMMAND_CASE` `COMMAND_TYPO` | warning | `ChangeBg:` / `changeFigre:` are treated as speaker names |
| Syntax | `INVALID_ARGUMENT` | warning | Unknown `changeFigure` `-flag` (lenient on purpose for newer engines) |
| Syntax | `LABEL_EMPTY` `DUPLICATE_LABEL` `CHOOSE_SYNTAX` `SCENE_TARGET_EMPTY` | error | Malformed `label` / `jumpLabel` / `choose` / `changeScene` |
| Syntax | `SCENE_EXT_REQUIRED` | warning | `changeScene` target without `.txt`; the target is still checked as `<name>.txt` |
| Assets | `ASSET_NOT_FOUND` | error | `changeBg` → `background`, `changeFigure`/`changeFigureDiff`/`miniAvatar`/`unlockCg` → `figure`, `bgm`/`unlockBgm` → `bgm`, `playEffect` → `vocal`, dialogue `-voice.ogg` → `vocal`, `character` → `figure/<name>/figure.json`. Exact path match; a case mismatch names the real file. |
| Control flow | `SCENE_NOT_FOUND` `LABEL_NOT_FOUND` | error | Dead `changeScene` / `callScene` / `choose` / `jumpLabel` targets |
| Control flow | `SCENE_CASE_MISMATCH` | warning | Scene target differs only by case from the file on disk |
| Control flow | `START_SCENE_MISSING` | error | No `game/scene/start.txt` |
| Control flow | `ORPHAN_SCENE` | warning | Not reachable from `start.txt` through scene jumps |

Single-file linting still analyses the whole project (reachability), but only reports the requested file.

## Configuration

Plugin config in the bundle row (`cordis.patch.yml`):

| Field | Default | Meaning |
|---|---|---|
| `runtimeTemplate` | `""` | Directory of a prebuilt WebGAL runtime (`index.html` + assets). `webgal_init` copies it into new projects so `webgal_preview` has something to serve. |

## Development

```
npm test        # pure logic: parser, scanner, three lint layers, init, writer, preview (node:test, no deps)
npm run test:dsh  # tool layer under the real DSH runtime (defineTool + schema validation); needs DSH_INSTALL_DIR and DSH_NODE_EXECUTABLE
```

Install into the running profile with `plugin_manager` → `install_bundle` and the absolute path of this directory, or **Plugins › Add plugin** in the Web GUI.

Layout: `index.js` is the plugin entry, `tools.js` the five `defineTool` adapters, `src/` the pure functions, `test/` the suites.
