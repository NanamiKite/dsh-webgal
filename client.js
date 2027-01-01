/**
 * dsh-webgal 浏览器半侧（手写 loader-factory，无构建步骤）。
 *
 * 协议：window.__ModuleLoader__.load({ id: <裸包名>, factory(require) => module.exports })，
 * id 必须等于 Loader 行的包名。factory 的 require 由模块表注入，这里只用 react。
 *
 * 职责：右侧边栏「WebGAL」页签。读：宿主 remote.workspaceFiles 读 Host 写在工程根目录的
 * .webgal-status.json（src/status.js）与 game/scene/*.txt 原文；写：一条 /webgal 命令
 * （commands.js），经 remote.commands.execute 直达 Host，不经过模型。面板与 Agent 工具走同一个
 * Host 函数，所以面板保存的脚本与 Agent 写的受同一套 lint 校验。
 *
 * 寻址：workspaceFiles 的六个 RPC 都以 WorkspaceLocation（{ path, hostId? }，绝对路径）寻址（DSH 0.4.0-alpha.2 起），
 * 面板从槽位标准 props 取会话工作区坐标（cwd / hostId），把工程相对路径接成绝对路径再去读；
 * /webgal 命令的 dir 仍相对会话工作区，由 Host 解析。
 *
 * 拖进来的素材：先经宿主 ctx.fileUpload.upload 拿到回执，再作为命令附件交给 Host 原样落盘。
 *
 * 横屏：WebGAL 是 16:9。游戏帧始终按 16:9 等比放进可用宽度与预览区限高（单栏 clamp(220px, 42vh, 400px)，不拉伸）；
 * 「弹出独立窗口」把整个页签浮动成一个横向面板（宿主 sidebarRight.float）；预览在跑且容器宽 ≥ 1080px 时总览切成左右两栏。
 *
 * 视觉：画布极浅灰、区块纯白圆角卡片；颜色全部走面板自己的语义变量 --wg-*（THEME_CSS 按明 / 暗各定义一份：浅色映射到宿主
 * --dsw-alias-* token，深色是单独调过的高对比配色），var() 的 fallback 是浅色主题下的设计稿值。深色跟随宿主标记
 * （body[data-ds-dark-theme] 等），否则按背景亮度 / prefers-color-scheme 推断。只用四种语义色：
 * 主色 = 可点击（脚本文件名、分支标签、主保存按钮）；成功 = 预览在跑 / lint 0 错误；
 * 警告 = 占位标签 / 警告数；危险 = 错误数 / 删除图标 hover。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-webgal',
  factory: (require) => {
    const React = require('react');
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const ID = '@local/dsh-webgal';
    const KIND = 'webgal';
    const NS = 'webgalPanel';
    const STATUS_FILE = '.webgal-status.json';
    const MAX_SHOWN_DIAGNOSTICS = 50;
    const READ_PAGE_LINES = 2000;
    const WIDE_WIDTH = 960;
    /** 总览双栏的门槛：预览在跑且容器 ≥ 1080 才分左右两栏（右栏 440~520px 的管理卡片）。 */
    const TWO_COLUMN_WIDTH = 1080;
    // 脚本编辑器的等宽字体与行高：行号槽和 textarea 必须逐像素一致，否则滚到底会漂
    const LINE_HEIGHT = 20;
    /**
     * 编辑面字体栈：textarea 与着色 <pre> 必须逐字相同，否则中英文混排的长行会重影——
     * 浏览器给 <textarea> 和 <pre> 的 CJK 回退字体可能不同，所以把中文回退显式写进同一栈，
     * 并连同 font-size / line-height / letter-spacing / ligatures / tab-size 一起统一（EDITOR_TEXT）。
     */
    const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'PingFang SC', 'Microsoft YaHei', monospace";
    /** textarea 与着色层共用的排版参数：任何一项不一致都会让光标与着色错位。 */
    const EDITOR_TEXT = { fontFamily: MONO, fontSize: 12, lineHeight: `${LINE_HEIGHT}px`, letterSpacing: '0', fontVariantLigatures: 'none', tabSize: 2, boxSizing: 'border-box' };
    const ASSET_KINDS = ['background', 'figure', 'bgm', 'vocal'];
    const ACCEPT = { background: '.png,.jpg,.jpeg,.webp', figure: '.png,.jpg,.jpeg,.webp', bgm: '.mp3,.ogg,.wav', vocal: '.mp3,.ogg,.wav' };

    const STRINGS = {
      zh: {
        tabTitle: 'WebGAL', guideTitle: 'WebGAL 工程', guideDescription: '剧本大纲、脚本编辑、素材拖放与本地预览',
        loading: '正在读取工程状态…', updating: '更新中…', busy: '处理中…', refresh: '刷新',
        noProject: '当前会话的工作区内还没有 WebGAL 工程。可以直接在这里创建一个：',
        createDir: '工程目录（相对工作区）', createTitle: '游戏标题', create: '创建工程',
        readFailed: '读取工程状态失败：', noChannel: '面板缺少写入通道：需要 DSH 的 commands 与 fileUpload 服务。',
        noOutline: '还没有大纲。切到「大纲」页签添加人物和章节。',
        overviewTab: '总览', outlineTab: '大纲',
        characters: '人物', chapters: '章节', otherScenes: '其他场景', assets: '资源', diagnostics: '诊断',
        errors: '个错误', warnings: '个警告',
        startPreview: '启动预览', stopPreview: '停止预览', restartPreview: '重启预览服务', reloadFrame: '重新加载游戏画面',
        openPreview: '在浏览器新标签页打开预览', popOut: '弹出独立窗口（横屏面板）', dockBack: '停靠回侧栏',
        error: '错误', warning: '警告',
        more: (n) => `还有 ${n} 条，完整列表见 Agent 输出。`,
        branch: '分支', unwritten: '未写', lastUpdated: '最后更新',
        playFrom: '从此幕试玩', startFrom: (scene) => `从 ${scene} 开始`, reloadFromStart: '从头重新加载', syncConnected: '已连接 · ▶ 直接跳幕',
        newChapter: '新建章节', newScene: '新建场景', sceneNameHint: '文件名，如 chapter3.txt', invalidSceneName: '文件名只能是字母、数字、_ 和 -，会自动补 .txt',
        editCharacter: (name) => `编辑人物 ${name}`,
        lines: (n) => `${n} 行`, emptyScene: '空',
        editOutline: '编辑大纲', back: '返回',
        noticeFail: '操作失败：', dismiss: '关闭',
        workInfo: '作品信息', storyTitle: '标题', premise: '故事前提', notes: '设定笔记',
        id: 'id', name: '名字', role: '定位', figure: '立绘', figureNone: '— 无立绘 —', customOption: '自定义', noFigure: '无立绘', title: '标题', summary: '简介', sceneFile: '场景文件',
        addCharacter: '添加人物', addChapter: '添加章节', remove: '删除', addBranch: '添加分支', target: '去向', branchLabel: '选项文案',
        moveUp: '上移', moveDown: '下移', collapseChapter: '折叠本章', expandChapter: '展开本章', collapseAll: '全部折叠', expandAll: '全部展开',
        save: '保存', cancel: '取消', unsaved: '有未保存的修改',
        deleteChapter: '删除章节', deleteCharacter: '删除人物',
        scriptEditor: '脚本编辑', preview: '预览', help: '语法速查', collapse: '收起',
        showStage: '显示舞台', hideStage: '收起舞台', stageLabel: (line) => `第 ${line} 行的舞台`, noBackground: '无背景',
        missingAsset: (file) => `缺图 ${file}`, jumpTo: (target) => `跳到 ${target}`, noTarget: '未指定去向',
        refsTitle: (n) => `${n} 处引用，点击跳转`, refsLine: (scene, line) => `${scene} : L${line}`,
        cleanupUnused: (n) => `清理未用 (${n})`, cleanupTitle: '清理未使用的素材', cleanupBody: '以下素材没有被任何剧本引用，删除后可随时重新上传。默认全选，可取消勾选保留。', cleanupConfirm: (n) => `删除选中的 ${n} 个文件`, cleanupNone: '没有未使用的素材',
        graphLabel: '剧情分支图', graphToggle: '分支图', graphOrphan: '孤立：从入口不可达', graphMissing: '缺失：磁盘上没有这个文件', graphEnding: '终幕',
        graphStartShort: '入口', graphBranchShort: '分支', graphOrphanShort: '孤立',
        graphSearch: '搜索节点…', graphNoMatch: '无匹配', graphAll: '全部', graphIssues: '仅异常',
        graphZoomOut: '缩小', graphZoomIn: '放大', graphZoomActual: '实际大小（100%，聚焦入口）', graphZoomFit: '适应画布（完整显示，不超过 100%）',
        graphFullscreen: '全屏展开（Esc 关闭）', graphFullscreenClose: '退出全屏（Esc）', graphHint: '拖拽平移 · Ctrl + 滚轮缩放 · 点节点打开脚本 · 点连线 / 选项胶囊跳到那一行 · 节点上 ▶ 从此幕试玩',
        prevLine: '上一行', nextLine: '下一行', playFrom: '从此幕试玩', playFromLineLabel: '从此行试玩', playFromLine: (line) => `从第 ${line} 行开始试玩`, audioTab: '音频', slot: '槽位',
        dragPreview: '拖动调整预览高度 · 双击恢复默认',
        branchLabels: '本文件的 label', branchScenes: '其他场景', noLabels: '还没有 label: 行',
        // 语法速查浮层：[语句, 说明]。全部是 docs.openwebgal.com 与 linter 都认的写法
        helpLines: () => [
          ['说话人:文本;', '对话；每条语句以分号结尾，资源写 game/ 下的相对路径'],
          ['changeBg:background/x.jpg -next;', '换背景，-next 立即执行下一句'],
          ['changeFigure:figure/x.png -left;', '立绘：-left / -right / -id=…'],
          ['bgm:bgm/x.ogg;', '播放 BGM'],
          ['说话人:文本 -x.ogg;', '配音：文件放 game/vocal，加在对话行末尾'],
          ['choose:选项:scene.txt|选项:scene.txt;', '分支选择，每个选项指向一个场景'],
          ['changeScene:scene.txt;', '跳转场景'],
        ],
        insert: '插入', background: '背景', bgm: 'BGM', vocal: '语音', option: '选项',
        noFiles: (dir) => `game/${dir}/ 下还没有文件，去总览页的资源区上传。`, noScenes: '没有其他场景可作分支去向。',
        template: (name) => `; ${name}\n; 每条语句以分号结尾；资源放在 game/background、game/figure、game/bgm、game/vocal。\n`,
        dropHint: '拖到这里，或点击选择文件', dropActive: '松开即导入', replaceHint: '拖到这里替换', replace: '替换', deleteAsset: '删除',
        deleteAsk: (rel) => `删除 game/${rel}？引用它的脚本会报错。`,
        placeholder: '占位', addFile: '添加文件',
        play: '试听', pause: '停止', needPreview: '启动预览后可用',
        refs: (n) => `${n} 处引用`, unused: '未使用', enlarge: '放大预览', closePreview: '关闭预览',
        deleteAskRef: (rel, n) => `删除 game/${rel}？有 ${n} 处剧本引用它，删掉会报 ASSET_NOT_FOUND。`,
        overwriteAsk: (name) => `${name} 已存在，覆盖它？`,
        conflictTitle: 'Agent 改了这个文件', conflictBody: '你的修改还在编辑区。重新加载会丢弃它们；仍然覆盖会丢掉 Agent 的改动。',
        reloadDiscard: '重新加载（丢弃我的修改）', overwriteAnyway: '仍然覆盖',
        openScene: (name) => `打开脚本 ${name}`,
      },
      en: {
        tabTitle: 'WebGAL', guideTitle: 'WebGAL project', guideDescription: 'Story outline, script editing, drag-and-drop assets and local preview',
        loading: 'Reading project status…', updating: 'Updating…', busy: 'Working…', refresh: 'Refresh',
        noProject: 'No WebGAL project in this session\'s workspace yet. Create one right here:',
        createDir: 'Project directory (relative to the workspace)', createTitle: 'Game title', create: 'Create project',
        readFailed: 'Failed to read project status: ', noChannel: 'The panel has no write channel: the DSH commands and fileUpload services are required.',
        noOutline: 'No outline yet. Open the "Outline" tab to add characters and chapters.',
        overviewTab: 'Overview', outlineTab: 'Outline',
        characters: 'Characters', chapters: 'Chapters', otherScenes: 'Other scenes', assets: 'Assets', diagnostics: 'Diagnostics',
        errors: 'errors', warnings: 'warnings',
        startPreview: 'Start preview', stopPreview: 'Stop preview', restartPreview: 'Restart preview server', reloadFrame: 'Reload game frame',
        openPreview: 'Open the preview in a new browser tab', popOut: 'Pop out into a floating landscape window', dockBack: 'Dock back to sidebar',
        error: 'error', warning: 'warning',
        more: (n) => `${n} more; see the agent output for the full list.`,
        branch: 'Branch', unwritten: 'unwritten', lastUpdated: 'Updated',
        playFrom: 'Play from this scene', startFrom: (scene) => `from ${scene}`, reloadFromStart: 'Reload from the start', syncConnected: 'Connected · ▶ jumps in place',
        newChapter: 'New chapter', newScene: 'New scene', sceneNameHint: 'File name, e.g. chapter3.txt', invalidSceneName: 'Use letters, digits, _ and - only; ".txt" is added for you',
        editCharacter: (name) => `Edit character ${name}`,
        lines: (n) => `${n} lines`, emptyScene: 'empty',
        editOutline: 'Edit outline', back: 'Back',
        noticeFail: 'Operation failed: ', dismiss: 'Dismiss',
        workInfo: 'Work info', storyTitle: 'Title', premise: 'Premise', notes: 'Notes',
        id: 'id', name: 'Name', role: 'Role', figure: 'Figure', figureNone: '— No figure —', customOption: 'custom', noFigure: 'No figure', title: 'Title', summary: 'Summary', sceneFile: 'Scene file',
        addCharacter: 'Add character', addChapter: 'Add chapter', remove: 'Remove', addBranch: 'Add branch', target: 'To', branchLabel: 'Option text',
        moveUp: 'Move up', moveDown: 'Move down', collapseChapter: 'Collapse chapter', expandChapter: 'Expand chapter', collapseAll: 'Collapse all', expandAll: 'Expand all',
        save: 'Save', cancel: 'Cancel', unsaved: 'Unsaved changes',
        deleteChapter: 'Delete chapter', deleteCharacter: 'Delete character',
        scriptEditor: 'Script editor', preview: 'Preview', help: 'Syntax cheat sheet', collapse: 'Collapse',
        showStage: 'Show stage', hideStage: 'Hide stage', stageLabel: (line) => `Stage at line ${line}`, noBackground: 'No background',
        missingAsset: (file) => `Missing ${file}`, jumpTo: (target) => `Go to ${target}`, noTarget: 'No target',
        refsTitle: (n) => `${n} references — click to jump`, refsLine: (scene, line) => `${scene} : L${line}`,
        cleanupUnused: (n) => `Clean unused (${n})`, cleanupTitle: 'Clean unused assets', cleanupBody: 'These assets are not referenced by any script; you can upload them again any time. All selected by default — untick to keep one.', cleanupConfirm: (n) => `Delete ${n} selected`, cleanupNone: 'No unused assets',
        graphLabel: 'Story branch graph', graphToggle: 'Graph', graphOrphan: 'orphan: unreachable from the entry', graphMissing: 'missing: not on disk', graphEnding: 'end',
        graphStartShort: 'start', graphBranchShort: 'branch', graphOrphanShort: 'orphan',
        graphSearch: 'Find a node…', graphNoMatch: 'no match', graphAll: 'All', graphIssues: 'Issues only',
        graphZoomOut: 'Zoom out', graphZoomIn: 'Zoom in', graphZoomActual: 'Actual size (100%, focus the entry)', graphZoomFit: 'Fit to canvas (whole graph, never above 100%)',
        graphFullscreen: 'Expand fullscreen (Esc closes)', graphFullscreenClose: 'Exit fullscreen (Esc)', graphHint: 'Drag to pan · Ctrl + wheel to zoom · click a node to open it · click a lane or option capsule to jump to its line · ▶ on a node plays from that scene',
        prevLine: 'Previous line', nextLine: 'Next line', playFrom: 'Play from this scene', playFromLineLabel: 'Play from this line', playFromLine: (line) => `Play from line ${line}`, audioTab: 'Audio', slot: 'Slot',
        dragPreview: 'Drag to resize the preview · double-click to reset',
        branchLabels: 'Labels in this file', branchScenes: 'Other scenes', noLabels: 'No label: lines yet',
        helpLines: () => [
          ['Speaker:Text;', 'dialogue; every statement ends with a semicolon, assets are paths under game/'],
          ['changeBg:background/x.jpg -next;', 'background; -next runs the next statement at once'],
          ['changeFigure:figure/x.png -left;', 'figure: -left / -right / -id=…'],
          ['bgm:bgm/x.ogg;', 'play BGM'],
          ['Speaker:Text -x.ogg;', 'voice: files live in game/vocal, the argument goes at the end of the dialogue line'],
          ['choose:Option:scene.txt|Option:scene.txt;', 'branch; every option targets a scene'],
          ['changeScene:scene.txt;', 'jump to a scene'],
        ],
        insert: 'Insert', background: 'Background', bgm: 'BGM', vocal: 'Voice', option: 'Option',
        noFiles: (dir) => `game/${dir}/ is empty. Upload files from the overview.`, noScenes: 'No other scene to branch to.',
        template: (name) => `; ${name}\n; One statement per line, each ending with ";"; resources live under game/background, game/figure, game/bgm, game/vocal.\n`,
        dropHint: 'Drop files here or click to pick', dropActive: 'Drop to import', replaceHint: 'Drop here to replace', replace: 'Replace', deleteAsset: 'Delete',
        deleteAsk: (rel) => `Delete game/${rel}? Scripts that reference it will report an error.`,
        placeholder: 'placeholder', addFile: 'Add file',
        play: 'Play', pause: 'Stop', needPreview: 'Available once the preview is running',
        refs: (n) => `${n} reference${n === 1 ? '' : 's'}`, unused: 'unused', enlarge: 'Enlarge', closePreview: 'Close preview',
        deleteAskRef: (rel, n) => `Delete game/${rel}? ${n} script reference${n === 1 ? '' : 's'} will report ASSET_NOT_FOUND.`,
        overwriteAsk: (name) => `${name} already exists. Overwrite it?`,
        conflictTitle: 'The agent changed this file', conflictBody: 'Your edits are still in the editor. Reloading discards them; overwriting discards the agent\'s changes.',
        reloadDiscard: 'Reload (discard my edits)', overwriteAnyway: 'Overwrite anyway',
        openScene: (name) => `Open script ${name}`,
      },
    };
    const zh = (locale) => String(locale ?? '').toLowerCase().startsWith('zh');
    const strings = (locale) => (zh(locale) ? STRINGS.zh : STRINGS.en);
    const slug = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_$/g, '').slice(0, 64) || 'chapter';

    /**
     * 主题变量：面板自己的语义 CSS 变量（--wg-*）在根元素上按明 / 暗各定义一份（THEME_CSS），组件只引用变量名（下面的 T）。
     * 浅色值映射到宿主 design-platform.css 的 --dsw-alias-* 层，fallback 是浅色设计稿值；
     * 暗色值是给深色底单独调过的高对比配色——宿主深色下品牌色是近白，所以 --wg-on-accent 换成深色，主按钮 / 胶囊才不会白底白字。
     * 深色判定见 readTheme：宿主的 body[data-ds-dark-theme]（DSH ThemePresenter）/ html[data-ds-theme-source] / .dark / data-theme="dark" /
     * color-scheme 任一命中即跟随；都没有时按宿主背景亮度推断并给根元素打 data-wg-dark / data-wg-light；@media (prefers-color-scheme: dark) 只作兜底。
     */
    const WG = {
      light: {
        '--wg-canvas': 'var(--dsw-alias-bg-layer-2, #F7F8FA)',
        '--wg-card': 'var(--dsw-alias-bg-layer-1, #FFFFFF)',
        '--wg-row': 'var(--dsw-alias-bg-layer-2, #F8FAFC)',
        '--wg-hover': 'var(--dsw-alias-interactive-bg-hover, #F3F4F6)',
        '--wg-border': 'var(--dsw-alias-border-l2, #E5E7EB)',
        '--wg-text-1': 'var(--dsw-alias-label-primary, #111827)',
        '--wg-text-2': 'var(--dsw-alias-label-secondary, #6B7280)',
        '--wg-text-3': 'var(--dsw-alias-label-tertiary, #9CA3AF)',
        '--wg-accent': 'var(--dsw-alias-brand-primary, #4F46E5)',
        '--wg-accent-hover': 'var(--dsw-alias-button-primary-hover, #4338CA)',
        '--wg-on-accent': '#FFFFFF',
        '--wg-disabled-bg': '#E5E7EB',
        '--wg-disabled-text': '#9CA3AF',
        '--wg-ok': 'var(--dsw-alias-state-success-primary, #059669)',
        '--wg-warn': 'var(--dsw-alias-state-warn-primary, #D97706)',
        '--wg-danger': 'var(--dsw-alias-state-error-primary, #DC2626)',
        '--wg-theatre': '#F1F5F9',
        // 语法着色（浅色）：指令深蓝加粗、目标紫罗兰、flag 青蓝、说话人三种沉稳色相、台词正文近黑、旁白板岩灰、结构符 / 注释浅灰
        '--wg-tok-command': '#2563EB',
        '--wg-tok-target': '#7C3AED',
        '--wg-tok-flag': '#0284C7',
        '--wg-tok-speaker-a': '#0F766E',
        '--wg-tok-speaker-b': '#1D4ED8',
        '--wg-tok-speaker-c': '#9D174D',
        '--wg-tok-text': '#0F172A',
        '--wg-tok-narration': '#475569',
        '--wg-tok-struct': '#94A3B8',
        '--wg-tint-media': 'rgba(37, 99, 235, 0.045)',
        '--wg-tint-flow': 'rgba(124, 58, 237, 0.05)',
        '--wg-current-line': 'color-mix(in srgb, var(--dsw-alias-brand-primary, #4F46E5) 10%, transparent)',
      },
      dark: {
        '--wg-canvas': 'var(--dsw-alias-bg-layer-2, #2C2C2E)',
        '--wg-card': 'var(--dsw-alias-bg-layer-1, #232324)',
        '--wg-row': 'var(--dsw-alias-bg-layer-2, #2C2C2E)',
        '--wg-hover': 'var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08))',
        '--wg-border': 'var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12))',
        '--wg-text-1': 'var(--dsw-alias-label-primary, #F9FAFB)',
        '--wg-text-2': 'var(--dsw-alias-label-secondary, #CFD3D6)',
        '--wg-text-3': 'var(--dsw-alias-label-tertiary, #ADB2B8)',
        '--wg-accent': 'var(--dsw-alias-brand-primary, #F9FAFB)',
        '--wg-accent-hover': 'var(--dsw-alias-button-primary-hover, #EBEEF2)',
        '--wg-on-accent': '#0F1115',
        '--wg-disabled-bg': '#2C2C2E',
        '--wg-disabled-text': '#7C8596',
        '--wg-ok': 'var(--dsw-alias-state-success-primary, #22C55E)',
        '--wg-warn': 'var(--dsw-alias-state-warn-primary, #F59E0B)',
        '--wg-danger': 'var(--dsw-alias-state-error-primary, #F25A5A)',
        '--wg-theatre': '#111318',
        // 语法着色（深色）：台词正文亮白、旁白柔和亮灰、说话人三种高对比柔和亮色、指令亮蓝加粗、目标亮紫、flag 亮青、结构符 / 注释中灰
        '--wg-tok-command': '#60A5FA',
        '--wg-tok-target': '#C084FC',
        '--wg-tok-flag': '#38BDF8',
        '--wg-tok-speaker-a': '#2DD4BF',
        '--wg-tok-speaker-b': '#60A5FA',
        '--wg-tok-speaker-c': '#F472B6',
        '--wg-tok-text': '#F1F5F9',
        '--wg-tok-narration': '#94A3B8',
        '--wg-tok-struct': '#64748B',
        // 行级微底色与当前行：暗底上用半透明提亮叠加，不遮文字
        '--wg-tint-media': 'rgba(96, 165, 250, 0.09)',
        '--wg-tint-flow': 'rgba(192, 132, 252, 0.10)',
        '--wg-current-line': 'rgba(255, 255, 255, 0.08)',
      },
    };
    const cssVars = (vars) => Object.entries(vars).map(([name, value]) => `${name}:${value}`).join(';');
    /** 深色命中：宿主的任一标记，或根元素上由 readTheme 推断写出的 data-wg-dark。 */
    const DARK_SELECTOR = ['body[data-ds-dark-theme] .webgal-root', 'html.dark .webgal-root', 'body.dark .webgal-root', 'html[data-theme="dark"] .webgal-root', 'body[data-theme="dark"] .webgal-root', '.webgal-root[data-wg-dark]'].join(',');
    /**
     * 根元素上的变量表 + 两条舞台尺寸规则（挂在根元素里的 <style>）：
     * - .wg-stage-frame 默认撑满宽度；支持容器查询单位的浏览器里按「剩余高度的 16:9」与「可用宽度」取小，舞台永远等比、永不顶出底部控制条；
     * - @media (prefers-color-scheme: dark) 只在宿主没有显式浅色标记、根元素也没被打成浅色时生效（最后兜底）。
     */
    const THEME_CSS = `
.webgal-root{${cssVars(WG.light)}}
${DARK_SELECTOR}{${cssVars(WG.dark)}}
@media (prefers-color-scheme:dark){html:not([data-ds-theme-source="light"]) body:not([data-ds-dark-theme]) .webgal-root:not([data-wg-light]){${cssVars(WG.dark)}}}
.wg-stage-frame{width:100%}
@supports (width:1cqw){.wg-stage-frame{width:min(100cqw,calc(100cqh * 16 / 9))}}
`;
    // 调色板：只引用 --wg-* 变量名。画布（凹陷）/ 卡片（抬起）/ 行底、三种正文灰、主色与其上的文字、语义三色、剧场衬底、
    // 行级底色与当前行；label3 只给静止态的垃圾桶图标。
    const T = {
      canvas: 'var(--wg-canvas)',
      card: 'var(--wg-card)',
      border: 'var(--wg-border)',
      row: 'var(--wg-row)',
      hover: 'var(--wg-hover)',
      label1: 'var(--wg-text-1)',
      label2: 'var(--wg-text-2)',
      label3: 'var(--wg-text-3)',
      accent: 'var(--wg-accent)',
      accentHover: 'var(--wg-accent-hover)',
      onColor: 'var(--wg-on-accent)',
      disabledBg: 'var(--wg-disabled-bg)',
      disabledText: 'var(--wg-disabled-text)',
      theatre: 'var(--wg-theatre)',
      tokCommand: 'var(--wg-tok-command)',
      tokTarget: 'var(--wg-tok-target)',
      tokFlag: 'var(--wg-tok-flag)',
      tokSpeakerA: 'var(--wg-tok-speaker-a)',
      tokSpeakerB: 'var(--wg-tok-speaker-b)',
      tokSpeakerC: 'var(--wg-tok-speaker-c)',
      tokText: 'var(--wg-tok-text)',
      tokNarration: 'var(--wg-tok-narration)',
      tokStruct: 'var(--wg-tok-struct)',
      tintMedia: 'var(--wg-tint-media)',
      tintFlow: 'var(--wg-tint-flow)',
      currentLine: 'var(--wg-current-line)',
      ok: 'var(--wg-ok)',
      warn: 'var(--wg-warn)',
      danger: 'var(--wg-danger)',
    };

    /** 相对亮度（0 黑 ~ 1 白）：解析 rgb()/rgba()，其它写法返回 null。 */
    function luminance(color) {
      const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(String(color ?? '').trim());
      if (!m) return null;
      const lin = (v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * lin(m[1]) + 0.7152 * lin(m[2]) + 0.0722 * lin(m[3]);
    }

    /**
     * 深色判定（纯函数）：宿主标记优先——body[data-ds-dark-theme]、html[data-ds-theme-source]、html/body 的 .dark、data-theme、
     * html 的 color-scheme；都没有时按宿主背景亮度推断（< 0.4 算深色），再退到 prefers-color-scheme。
     * 返回 { dark, explicit }：explicit=false 表示是推断值，根元素要打 data-wg-dark / data-wg-light 让 CSS 变量跟上。
     */
    function themeFromMarkers({ bodyDark = false, source = null, htmlDark = false, bodyDarkClass = false, dataTheme = null, colorScheme = null, bgLuminance = null, mediaDark = false }) {
      if (bodyDark || source === 'dark' || htmlDark || bodyDarkClass || dataTheme === 'dark' || colorScheme === 'dark') return { dark: true, explicit: true };
      if (source === 'light' || dataTheme === 'light' || colorScheme === 'light') return { dark: false, explicit: true };
      if (bgLuminance !== null && bgLuminance !== undefined) return { dark: bgLuminance < 0.4, explicit: false };
      return { dark: mediaDark, explicit: false };
    }

    /** 从真实 DOM 读一遍标记；body 背景透明时再看 html。 */
    function readTheme() {
      if (typeof document === 'undefined') return { dark: false, explicit: true };
      const html = document.documentElement;
      const body = document.body;
      const bgOf = (el) => { const c = el && getComputedStyle(el).backgroundColor; return c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent' ? luminance(c) : null; };
      return themeFromMarkers({
        bodyDark: !!body?.hasAttribute('data-ds-dark-theme'),
        source: html.getAttribute('data-ds-theme-source'),
        htmlDark: html.classList.contains('dark'),
        bodyDarkClass: !!body?.classList.contains('dark'),
        dataTheme: html.getAttribute('data-theme') ?? body?.getAttribute('data-theme') ?? null,
        colorScheme: getComputedStyle(html).colorScheme || null,
        bgLuminance: bgOf(body) ?? bgOf(html),
        mediaDark: typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches,
      });
    }

    /** 监听 html / body 的属性变化（宿主切主题时只改属性与内联变量）和系统媒体查询，返回当前 { dark, explicit }。 */
    function useDarkTheme() {
      const [theme, setTheme] = useState(readTheme);
      useEffect(() => {
        if (typeof document === 'undefined') return;
        const update = () => setTheme((prev) => { const next = readTheme(); return prev.dark === next.dark && prev.explicit === next.explicit ? prev : next; });
        update();
        const observer = new MutationObserver(update);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ds-theme-source', 'data-theme', 'class', 'style'] });
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-theme', 'class', 'style'] });
        const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
        media?.addEventListener?.('change', update);
        return () => { observer.disconnect(); media?.removeEventListener?.('change', update); };
      }, []);
      return theme;
    }

    const describe = (error) => error?.message ?? String(error);

    /**
     * 光标跟随舞台的状态推导。与 src/stage.js 的 deriveStageState 同源：浏览器半侧的 loader 只注入 react，
     * 不能 import 宿主的 ESM 模块，所以这里保留一份逐字拷贝（KNOWN_COMMANDS / parseChooseOptions 也按 parser.js 内联）；
     * test/client.test.js 用同一组用例比对两边的输出。
     */
    const STAGE_COMMANDS = new Set(['applyStyle', 'bgm', 'callScene', 'callSteam', 'changeBg', 'changeFigure', 'changeFigureDiff',
      'changeScene', 'character', 'choose', 'filmMode', 'getUserInput', 'intro', 'jumpLabel', 'label',
      'miniAvatar', 'pixiInit', 'pixiPerform', 'playEffect', 'playVideo', 'say', 'setAnimation',
      'setTempAnimation', 'setTextbox', 'setTransform', 'setTransition', 'setVar', 'unlockBgm', 'unlockCg', 'wait']);
    const DIR_OF = { changeBg: 'background', changeFigure: 'figure', bgm: 'bgm' };
    const stageIndexOf = (text, targets, from = 0) => { for (let i = from; i < text.length; i += 1) { if (text[i] === '\\') { i += 1; continue; } if (targets.includes(text[i])) return i; } return -1; };
    const stageSplit = (rest) => { const content = []; const args = []; let inArgs = false; for (const token of rest.trim().split(/\s+/)) { if (token === '') continue; if (!inArgs && token.length > 1 && token.startsWith('-')) inArgs = true; (inArgs ? args : content).push(token); } return { content: content.join(' '), args }; };
    const stageParseLine = (raw, index) => {
      const text = raw.trim();
      if (text === '' || text.startsWith(';') || text.startsWith('//')) return null;
      const semi = stageIndexOf(text, [';']);
      const body = (semi < 0 ? text : text.slice(0, semi)).trim();
      if (body === '') return null;
      const colon = stageIndexOf(body, [':']);
      const head = colon < 0 ? '' : body.slice(0, colon).trim();
      const rest = colon < 0 ? body : body.slice(colon + 1);
      const { content, args } = stageSplit(rest);
      const base = { line: index + 1, raw: text };
      if (STAGE_COMMANDS.has(head)) return { ...base, kind: 'command', command: head, content, args };
      return { ...base, kind: 'dialogue', speaker: head, content, args };
    };
    const stageFlags = (args) => Object.fromEntries(args.filter((a) => a.startsWith('-')).map((a) => { const eq = a.indexOf('='); return eq < 0 ? [a.slice(1), true] : [a.slice(1, eq), a.slice(eq + 1)]; }));
    const stageChoose = (content) => content.split(/(?<!\\)\|/).map((raw) => { const colon = stageIndexOf(raw, [':']); if (colon < 0) return { raw: raw.trim(), text: raw.trim(), target: '' }; let text = raw.slice(0, colon).trim(); const target = raw.slice(colon + 1).trim(); const arrow = text.lastIndexOf('->'); if (arrow >= 0) text = text.slice(arrow + 2).trim(); return { raw: raw.trim(), text, target }; });
    function deriveStageState(scriptText, cursorLine) {
      const lines = String(scriptText ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
      const current = Math.max(0, Math.min(cursorLine ?? 0, lines.length - 1));
      let background = null;
      let bgm = null;
      const figures = new Map();
      let now = null;
      for (let i = 0; i <= current; i += 1) {
        const s = stageParseLine(lines[i], i);
        if (!s) continue;
        if (s.kind === 'command') {
          const flags = stageFlags(s.args);
          if (s.command === 'changeBg') background = s.content === '' || s.content === 'none' ? null : `${DIR_OF.changeBg}/${s.content}`;
          else if (s.command === 'bgm') bgm = s.content === '' || s.content === 'none' ? null : `${DIR_OF.bgm}/${s.content}`;
          else if (s.command === 'changeFigure') {
            const slot = flags.left ? 'left' : flags.right ? 'right' : 'center';
            const key = typeof flags.id === 'string' && flags.id !== '' ? flags.id : slot;
            if (s.content === '' || s.content === 'none') figures.delete(key); else figures.set(key, { file: `${DIR_OF.changeFigure}/${s.content}`, slot });
          }
          if (i !== current) continue;
        } else if (i !== current) continue;
        now = s;
      }
      const line = current + 1;
      const cur = now && now.line === line ? now : null;
      const base = { line, background, figures: Object.fromEntries(figures), bgm };
      if (!cur) return base;
      if (cur.kind === 'command') {
        if (cur.command === 'choose') return { ...base, choices: stageChoose(cur.content) };
        if (cur.command === 'intro') return { ...base, introLines: cur.content.split('|').map((s) => s.trim()).filter(Boolean) };
        if (cur.command === 'changeScene') return { ...base, nextScene: cur.content };
        return base;
      }
      return { ...base, speaker: cur.speaker, text: cur.content };
    }

    /**
     * 内容指纹，与 Host 的 src/hash.js 逐字等价（UTF-8 字节的 FNV-1a 32 位 + 字节长度）。
     * 打开脚本时记下指纹，保存时带上；Host 发现文件在此期间变了就拒绝，避免 textarea 和 Agent 互相静默覆盖。
     */
    function hashText(text) {
      const bytes = new TextEncoder().encode(text);
      let hash = 0x811c9dc5;
      for (const byte of bytes) {
        hash ^= byte;
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      return `${hash.toString(16).padStart(8, '0')}.${bytes.length.toString(16)}`;
    }

    /**
     * 预览服务跑在插件进程里，插件重载或 DSH 重启后快照里的地址会失效。
     * 用一次 no-cors HEAD 探活：服务在 → resolve（opaque）；不在 → reject。
     */
    function previewAlive(url) {
      return new Promise((resolve) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => { ctrl.abort(); resolve(false); }, 2500);
        fetch(url, { method: 'HEAD', mode: 'no-cors', signal: ctrl.signal })
          .then(() => resolve(true), () => resolve(false))
          .finally(() => clearTimeout(timer));
      });
    }

    /** 绝对路径判定，与宿主 isAbsoluteWorkspacePath 同义：POSIX、Windows 盘符或 UNC 前缀。 */
    const isAbsolutePath = (p) => p.startsWith('/') || /^[A-Za-z]:[/\\]/.test(p) || p.startsWith('\\');

    /**
     * 把工作区相对路径接到会话工作区的绝对路径上（绝对路径原样返回；空或 "." 就是根本身）。
     * 分隔符跟随 cwd 的写法，与宿主 resolveWorkspacePath 一致——Host 按它收到的拼写做授权根包含检查。
     */
    function workspaceJoin(cwd, rel) {
      // 先判绝对再剥前导 "./"：UNC 路径以 "\\" 开头，剥分隔符会吃掉它的双反斜杠前缀
      if (isAbsolutePath(String(rel ?? ''))) return rel;
      const clean = String(rel ?? '').replace(/^(?:\.?[/\\])+/, '');
      const base = String(cwd ?? '').replace(/[/\\]+$/, '');
      if (clean === '' || clean === '.') return base;
      const separator = /^[A-Za-z]:[\\/]/.test(base) && base.includes('\\') ? '\\' : '/';
      return `${base}${separator}${clean}`;
    }

    /** workspaceFiles RPC 的第二参数（WorkspaceLocation）：hostId 省略即本机文件系统。 */
    const locate = (cwd, rel, hostId) => (hostId === undefined ? { path: workspaceJoin(cwd, rel) } : { hostId, path: workspaceJoin(cwd, rel) });

    /** 分页读完一个文本文件（WorkspaceFileRead 按行分页，text 不带末尾换行）。location 是 WorkspaceLocation。 */
    async function readText(files, sessionId, location) {
      const parts = [];
      let offset = 1;
      for (;;) {
        const page = await files.read(sessionId, location, { offset, limit: READ_PAGE_LINES });
        if (!page.ok) return { error: describe(page.error) };
        parts.push(page.value.text);
        if (page.value.eof || page.value.lines === 0) break;
        offset += page.value.lines;
      }
      return { value: parts.join('\n') };
    }

    /** 工程相对会话工作区的路径（"." 表示工作区根本身）→ game/scene 下某个脚本文件的工作区相对路径。 */
    const scenePath = (dir, scene) => `${dir === '.' ? '' : `${dir}/`}game/scene/${scene}`;

    /**
     * 订阅状态文件变化（location 是状态文件的 WorkspaceLocation），返回 stop()。
     * workspaceFiles.changes 返回的是 Follower（AsyncIterable）：只有 dispose() 方法，没有 unsubscribe，
     * 而 dispose 依赖 this，必须绑定在对象上调用；裸函数调用会在 React 清理阶段抛 "reading 'disposed'"，
     * 被侧栏的错误边界吃掉后整块侧栏内容消失。
     */
    function subscribeChanges(files, sessionId, location, onChange) {
      let changes;
      let stopped = false;
      (async () => {
        try {
          changes = await files.changes(sessionId, location);
          if (stopped) { changes.dispose?.(); return; }
          for await (const frame of changes) {
            if (stopped) break;
            // 契约（WorkspaceFileWatchFrame）：先 { kind: 'ready' }，之后每次文件失效 { kind: 'change', change }
            if (frame?.kind === 'change') onChange();
          }
        } catch { /* 流不可用：调用方退回手动刷新 */ }
      })();
      return () => { stopped = true; changes?.dispose?.(); };
    }

    /**
     * 在会话工作区内定位状态文件并读取；cwd / hostId 是会话工作区坐标。返回 { status, path } 或 { none } 或 { error }。
     * 命中路径相对搜索目录（即工作区根），所以 path 就是工程相对路径。
     */
    async function loadStatus(files, sessionId, cwd, hostId) {
      // WorkspaceFileSearchRequest 的三个字段在 wire 上都是必填（Typert 边界校验会拒绝缺字段）。
      // respectGitignore: false —— 生成文件常被写进 .gitignore，面板必须仍能找到它。
      const found = await files.search(sessionId, locate(cwd, '.', hostId), { query: STATUS_FILE, excludedPaths: [], includeHidden: true, respectGitignore: false });
      if (!found.ok) return { error: describe(found.error) };
      const hits = found.value.matches.filter((m) => m.path === STATUS_FILE || m.path.endsWith(`/${STATUS_FILE}`));
      if (hits.length === 0) return { none: true };
      // 多个工程时取路径最短的（最靠近工作区根），并把路径显示出来让用户知道看的是哪个
      const rel = hits.map((m) => m.path).sort((a, b) => a.length - b.length)[0];
      const text = await readText(files, sessionId, locate(cwd, rel, hostId));
      if (text.error) return { error: text.error };
      try {
        const status = JSON.parse(text.value);
        // 快照说有预览，但服务可能已经随插件重载停了：探活，不通就不显示按钮
        if (status.preview && !(await previewAlive(status.preview))) status.preview = null;
        return { status, path: rel };
      } catch (error) {
        return { error: error.message };
      }
    }

    /** 面板 → Host：/webgal <json>；文件先经 fileUpload 拿回执，再作为命令附件提交。返回 Host 的结果文本。 */
    function createBridge({ sessionId, commands, fileUpload }) {
      return {
        async run(req, blobs = []) {
          if (!commands || (blobs.length > 0 && !fileUpload)) throw new Error('no write channel');
          const attachments = [];
          for (const blob of blobs) {
            const uploaded = await fileUpload.upload(sessionId, blob, blob.name);
            if (!uploaded.ok) throw new Error(describe(uploaded.error));
            attachments.push({ type: 'file', receiptId: uploaded.value.receiptId });
          }
          const executed = await commands.execute(sessionId, `/webgal ${JSON.stringify(req)}`, attachments);
          if (!executed.ok) throw new Error(describe(executed.error));
          const result = executed.value?.result;
          if (!result) throw new Error('/webgal is not registered');
          if (result.kind === 'error') throw new Error(result.text);
          return result.text ?? '';
        },
      };
    }

    const style = {
      card: { background: T.card, border: `1px solid ${T.border}`, borderRadius: 10, padding: 10, marginBottom: 10, minWidth: 0 },
      cardTitle: { margin: 0, fontSize: 12, color: T.label2, fontWeight: 600, letterSpacing: 0.02 },
      ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
      code: { fontSize: 11, color: T.label2, overflowWrap: 'anywhere' },
      muted: { color: T.label2 },
      row: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
      field: { width: '100%', boxSizing: 'border-box', padding: '4px 8px', borderRadius: 6, border: `1px solid ${T.border}`, background: T.card, color: T.label1, font: 'inherit', fontSize: 12 },
      textarea: { width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 6, border: `1px solid ${T.border}`, background: T.card, color: T.label1, font: 'inherit', fontSize: 12, lineHeight: 1.5, resize: 'vertical' },
      label: { fontSize: 11, color: T.label2 },
    };
    const ICON_BUTTON = { width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', borderRadius: 6, border: 'none', padding: 0 };
    const THUMB = { width: 40, height: 40, borderRadius: 6, background: T.card, flex: 'none', objectFit: 'cover' };
    /** 立绘缩略图的棋盘格底纹（两段 conic-gradient 拼出 8px 格子），透明底的 PNG 不会和卡片糊在一起。 */
    const CHECKER = { backgroundColor: T.card, backgroundImage: `conic-gradient(${T.row} 25%, transparent 0 50%, ${T.row} 0 75%, transparent 0)`, backgroundSize: '8px 8px' };
    /** 背景缩略图 16:9（object-fit: cover），立绘缩略图带棋盘格底纹。 */
    const THUMB_BG = { ...THUMB, width: 64, height: 36 };
    const THUMB_FIGURE = { ...THUMB, width: 40, height: 40, ...CHECKER };

    /**
     * 吸顶栏：宿主的 .tabBody 是 overflow:hidden 的 flex 列，不滚动，面板自己管滚动——根容器是 flex 列，
     * 顶栏在上、主区（flex:1; min-height:0; overflow-y:auto）在下。栏放在主区里用 sticky 钉在滚动口顶部；
     * 负的左右外边距吃掉主区的 12px 内边距让它通栏，自己的 8px 12px 内边距再和下方卡片左缘对齐。
     * 上方不能有负外边距（sticky 约束的是 margin box，否则会留出一条缝），所以主区没有上内边距。
     * 根容器圆角 12，栏的顶角跟着圆。
     */
    const BAR = { position: 'sticky', top: 0, zIndex: 2, display: 'flex', alignItems: 'center', gap: 6, margin: '0 -12px 10px', padding: '8px 12px', minWidth: 0, background: T.card, borderBottom: `1px solid ${T.border}`, borderRadius: '12px 12px 0 0' };
    const MAIN = { flex: '1 1 auto', minWidth: 0, minHeight: 0, overflowY: 'auto', padding: '0 12px 12px' };
    /** 脚本编辑页的主区：不滚，当 flex 列让编辑器吃掉除顶栏外的全部高度，textarea 自己滚。 */
    /** 脚本页主区：自己滚（窗口较矮时整页上下滚，上方预览卡随之滚走），编辑器卡内部另有独立的双向滚动。 */
    const SCRIPT_MAIN = { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0, minHeight: 0, overflowX: 'hidden', overflowY: 'auto', padding: '0 12px 12px', width: '100%', maxWidth: '100%', boxSizing: 'border-box' };

    function Button({ primary, onClick, disabled, title, children }) {
      const [hover, setHover] = useState(false);
      const fill = primary ? T.accent : T.card;
      // 禁用态用显式的禁用底 / 字而不是降透明度：深色下品牌底近白，半透明叠在卡片上会变成灰底灰字
      return React.createElement('button', {
        type: 'button', title, disabled, onClick, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        style: {
          padding: '4px 10px', borderRadius: 8, font: 'inherit', fontSize: 12, cursor: disabled ? 'default' : 'pointer', border: primary || disabled ? 'none' : `1px solid ${T.border}`, flex: 'none',
          background: disabled ? T.disabledBg : hover ? (primary ? T.accentHover : T.hover) : fill, color: disabled ? T.disabledText : primary ? T.onColor : T.label1, whiteSpace: 'nowrap',
        },
      }, children);
    }

    /** 28×28 工具钮，与宿主侧栏页面的工具钮一致；tone="danger" 时平时淡灰、hover 变红（删除）。 */
    function IconButton({ label, onClick, disabled, tone, className, style: extra, expanded, children }) {
      const [hover, setHover] = useState(false);
      const danger = tone === 'danger';
      return React.createElement('button', {
        type: 'button', title: label, 'aria-label': label, ...(expanded === undefined ? {} : { 'aria-expanded': expanded }), onClick, disabled, className,
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        style: { ...ICON_BUTTON, cursor: disabled ? 'default' : 'pointer', background: hover && !disabled ? T.hover : 'transparent', color: danger ? (hover ? T.danger : T.label3) : 'inherit', opacity: disabled ? 0.6 : 1, transition: 'color .12s', ...extra },
      }, children);
    }

    const icon = (d, extra) => React.createElement('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...extra },
      React.createElement('path', { d }));
    const small = { width: 12, height: 12, strokeWidth: 2 };
    const ICONS = {
      refresh: icon('M13 8a5 5 0 1 1-1.5-3.5M13 2v3h-3'),
      play: icon('M5 3.5v9l7-4.5z', { fill: 'currentColor' }),
      pause: icon('M5 3.5h2.5v9H5zM8.5 3.5H11v9H8.5z', { fill: 'currentColor' }),
      stop: icon('M4.5 4.5h7v7h-7z', { fill: 'currentColor' }),
      restart: icon('M2.5 8a5.5 5.5 0 1 0 1.6-3.9M4 1.5v3h3'),
      popOut: icon('M12.5 6.5v-2a1 1 0 0 0-1-1h-8a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h4.5M8.5 8.5h5v4h-5z'),
      dock: icon('M13.5 6V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2.5M9 9.5l4.5 4.5M13.5 9.5v4.5H9'),
      external: icon('M6 2.5H3.5a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1V9.5M9 2.5h4.5V7M13.5 2.5 7.5 8.5'),
      close: icon('M4 4l8 8M12 4l-8 8'),
      plus: icon('M8 3v10M3 8h10'),
      trash: icon('M3 4.5h10M6.5 4.5v-1a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1M4.5 4.5l.6 8a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8'),
      swap: icon('M2.5 5.5h9M9 2.5l3 3-3 3M13.5 10.5h-9M7 7.5l-3 3 3 3'),
      image: icon('M2.5 3.5h11v9h-11zM2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5'),
      back: icon('M10 3 5 8l5 5'),
      forward: icon('M6 3l5 5-5 5'),
      up: icon('M4 10l4-4 4 4'),
      down: icon('M4 6l4 4 4-4'),
      help: icon('M6 6a2 2 0 1 1 3 1.7c-.6.4-1 .8-1 1.5M8 11.6v.2'),
      stage: icon('M2.5 3.5h11v7h-11zM5 13h6'),
      check: icon('M3 8.5l3 3 7-7', small),
      cross: icon('M4.5 4.5l7 7M11.5 4.5l-7 7', small),
      warn: icon('M8 2.5 14.5 13.5h-13zM8 7v3.5M8 12.2v.3', small),
      minus: icon('M3 8h10'),
      // 适应画布 = 画框里套一个小框（缩到完整显示）；全屏展开 = 向外的双箭头。两个图标一眼能分
      fit: icon('M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v7a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 11.5zM5.5 5.5h5v5h-5z'),
      expand: icon('M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9'),
    };

    const Tag = (text, color) => React.createElement('span', { style: { fontSize: 11, lineHeight: '16px', color, border: `1px solid ${color}`, borderRadius: 999, padding: '0 6px', flex: 'none', fontWeight: 600, whiteSpace: 'nowrap' } }, text);
    const Chip = (text) => React.createElement('span', { style: { fontSize: 11, lineHeight: '18px', color: T.accent, background: T.row, borderRadius: 999, padding: '0 8px', whiteSpace: 'nowrap' } }, text);
    const Code = (text, extra) => React.createElement('code', { style: { ...style.code, ...style.ellipsis, ...extra } }, text);

    /**
     * 在选区 [start, end) 处插入一条独占一行的语句，不劈断当前行：
     * - 光标在行中间（该行前后都有非换行内容）→ 把插入点挪到当前行行尾，另起一行写入，光标落在新行末尾；
     * - 光标在空行 / 行首 / 行尾 → 原地写入，前后按需补换行保证语句独占一行。
     * 返回新文本和插入文本之后的光标位置（末尾补的换行不算在内），调用方据此恢复光标与焦点。
     */
    function insertStatement(content, start, end, text) {
      // 选区覆盖多行时按普通替换处理；只保护「单行中间」的情形
      const midLine = start === end && start > 0 && start < content.length && content[start - 1] !== '\n' && content[start] !== '\n';
      let at = start;
      let before = content.slice(0, start);
      let after = content.slice(end);
      if (midLine) {
        const eol = content.indexOf('\n', start);
        at = eol < 0 ? content.length : eol;
        before = content.slice(0, at);
        after = content.slice(at);
      }
      const nlBefore = before.length > 0 && !before.endsWith('\n');
      const nlAfter = after.length > 0 && !after.startsWith('\n');
      const inserted = `${nlBefore ? '\n' : ''}${text}${nlAfter ? '\n' : ''}`;
      return { content: before + inserted + after, caret: at + (nlBefore ? 1 : 0) + text.length };
    }

    /**
     * 配音不是独立指令（`vocal:` 不是 WebGAL 命令，引擎会当成说话人为 "vocal" 的对话），而是对话行末尾的
     * `-文件名` 参数。当前光标所在行以分号结尾就插在分号前；否则当作独立语句另起一行，让用户自己补台词。
     */
    function appendVoice(content, start, end, file) {
      const lineStart = content.lastIndexOf('\n', start - 1) + 1;
      const nl = content.indexOf('\n', start);
      const lineEnd = nl === -1 ? content.length : nl;
      const semi = /;[ \t]*$/.exec(content.slice(lineStart, lineEnd));
      if (!semi) return insertStatement(content, start, end, `-${file};`);
      const at = lineStart + semi.index;
      return { content: `${content.slice(0, at)} -${file}${content.slice(at)}`, caret: at + 2 + file.length };
    }

    /** 诊断 → 行号槽标记 { 行号: 'error' | 'warning' }；同一行既有错误又有警告时错误优先。 */
    function marksFrom(diagnostics) {
      return diagnostics.reduce((marks, d) => {
        if (marks[d.line] !== 'error') marks[d.line] = d.severity === 'error' ? 'error' : 'warning';
        return marks;
      }, {});
    }

    /** choose 的选项文字里不能有分隔符 `:` 和 `|`。 */
    const chooseLabel = (text) => String(text).replace(/[|:]/g, ' ').trim();

    /** 白色圆角卡片区块。 */
    function Card({ title, actions, children }) {
      return React.createElement('section', { style: style.card },
        React.createElement('div', { style: { ...style.row, marginBottom: 6 } },
          React.createElement('h4', { style: { ...style.cardTitle, flex: 1, ...style.ellipsis } }, title), actions),
        children);
    }

    /** 行卡片：hover 浅灰底；给了 onClick 就是可点的（role=button）。actions 默认隐藏、hover 浮现（▶ 从此幕试玩），
     *  trailing 是右侧的 → 提示，hover 时加深；highlighted 用于被别处（分支胶囊）指向时高亮。 */
    function Row({ onClick, title, style: extra, actions, trailing, highlighted, children }) {
      const [hover, setHover] = useState(false);
      const clickable = typeof onClick === 'function';
      return React.createElement('div', {
        ...(clickable ? { role: 'button', tabIndex: 0, onClick, onKeyDown: (e) => { if (e.key === 'Enter') onClick(); } } : {}),
        title, 'aria-label': clickable ? title : undefined,
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 8, cursor: clickable ? 'pointer' : 'default', minWidth: 0,
          background: hover || highlighted ? T.hover : 'transparent', ...(highlighted ? { boxShadow: `0 0 0 2px color-mix(in srgb, ${T.accent} 35%, transparent)` } : {}), ...extra },
      }, children,
      actions && React.createElement('span', { style: { display: 'inline-flex', gap: 2, flex: 'none', opacity: hover ? 1 : 0, pointerEvents: hover ? 'auto' : 'none', transition: 'opacity .12s' } }, actions),
      trailing && React.createElement('span', { 'aria-hidden': true, style: { color: T.accent, flex: 'none', opacity: hover ? 1 : 0.4, transition: 'opacity .12s' } }, trailing));
    }

    /** 行内的快捷钮不能触发整行的点击。 */
    const stopPropagation = (fn) => (e) => { e.stopPropagation(); fn(e); };

    /** 分支胶囊：浅灰底主色字，hover 变主色实底；有 onClick 时点它打开目标章节（不冒泡），hover 时通知父级高亮目标行。 */
    function ChipButton({ onClick, onEnter, onLeave, title, children }) {
      const [hover, setHover] = useState(false);
      return React.createElement('button', { type: 'button', title, disabled: !onClick,
        onClick: onClick ? stopPropagation(onClick) : undefined,
        onMouseEnter: () => { setHover(true); onEnter?.(); }, onMouseLeave: () => { setHover(false); onLeave?.(); },
        style: { font: 'inherit', fontSize: 11, lineHeight: '18px', fontWeight: 500, color: hover && onClick ? T.onColor : T.accent, background: hover && onClick ? T.accent : T.row,
          border: 'none', borderRadius: 999, padding: '0 8px', whiteSpace: 'nowrap', cursor: onClick ? 'pointer' : 'default' } }, children);
    }

    /** 语义色小圆点（Lint 健康度），说明放 title。 */
    const Dot = (color, title) => React.createElement('span', { title, 'aria-label': title, style: { width: 6, height: 6, borderRadius: '50%', background: color, flex: 'none', display: 'inline-block' } });

    /** 文件名旁的微反馈：极淡的「n 行」（空文件标「空」），有诊断时加红 / 橙圆点；无报错不加噪音。 */
    function SceneMeta({ lines, issues, t }) {
      return React.createElement(React.Fragment, null,
        lines !== undefined && React.createElement('span', { style: { fontSize: 11, color: lines === 0 ? T.warn : T.label2, flex: 'none' } }, lines === 0 ? t.emptyScene : t.lines(lines)),
        issues && (issues.errors > 0
          ? Dot(T.danger, `${issues.errors} ${t.errors}, ${issues.warnings} ${t.warnings}`)
          : issues.warnings > 0 ? Dot(T.warn, `0 ${t.errors}, ${issues.warnings} ${t.warnings}`) : null));
    }

    /** 「其他场景」卡片：行右侧有 hover 浮现的 ▶，标题栏的 + 展开一个行内表单，输入文件名即建空文件并进入编辑器。 */
    function OtherScenesCard({ t, scenes, lines, issues, busy, onOpen, onPlay, onCreate }) {
      const [creating, setCreating] = useState(false);
      const [name, setName] = useState('');
      const [invalid, setInvalid] = useState(false);
      const submit = () => {
        const file = normalizeSceneName(name);
        if (!file) { setInvalid(true); return; }
        setCreating(false);
        setName('');
        onCreate(file);
      };
      return React.createElement(Card, { title: `${t.otherScenes} · ${scenes.length}`, actions: React.createElement(IconButton, { label: t.newScene, onClick: () => { setCreating((v) => !v); setInvalid(false); } }, ICONS.plus) },
        creating && React.createElement('div', { style: { ...style.row, marginBottom: 6 } },
          React.createElement('input', { value: name, autoFocus: true, 'aria-label': t.newScene, placeholder: t.sceneNameHint, title: invalid ? t.invalidSceneName : undefined,
            onChange: (e) => { setName(e.target.value); setInvalid(false); },
            onKeyDown: (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setCreating(false); },
            style: { ...style.field, borderColor: invalid ? T.danger : undefined } }),
          React.createElement(Button, { primary: true, disabled: busy || !name.trim(), onClick: submit }, t.create)),
        scenes.length === 0 ? null : scenes.map((scene) => React.createElement(Row, { key: scene, title: t.openScene(scene), onClick: () => onOpen(scene), trailing: '→',
          actions: React.createElement(IconButton, { label: t.playFrom, disabled: busy, onClick: stopPropagation(() => onPlay(scene)) }, ICONS.play) },
          React.createElement('div', { style: { flex: 1, minWidth: 0, ...style.row } },
            Code(scene, { color: T.accent }),
            React.createElement(SceneMeta, { lines: lines?.[scene], issues: issues?.[scene], t })))));
    }

    /** 新建场景的文件名：空白转下划线，只留字母数字 _ - 和扩展名里的点，自动补 .txt；空串、带路径分隔符或以点开头的返回 null。 */
    function normalizeSceneName(input) {
      const cleaned = String(input ?? '').trim().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_\-.]+/gu, '');
      if (!cleaned || cleaned.startsWith('.') || /[\\/]/.test(String(input))) return null;
      return /\.txt$/i.test(cleaned) ? cleaned : `${cleaned}.txt`;
    }

    /**
     * Lint 胶囊：0 错误 → 绿 ✓ 0；有错 → 红 ✕ n；有警告 → 追加琥珀 ⚠ n。完整计数放 title。
     * words=true 时数字带单位（"2 错误"），给脚本编辑器用；给了 onClick 就渲染成按钮（展开 / 收起诊断列表）。
     */
    function LintPill({ errors, warnings, t, words = false, onClick, expanded }) {
      const pill = (color, glyph, text) => React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, lineHeight: '18px', fontWeight: 600, color, border: `1px solid ${color}`, borderRadius: 999, padding: '0 7px', whiteSpace: 'nowrap' } }, glyph, text);
      const ok = pill(errors > 0 ? T.danger : T.ok, errors > 0 ? ICONS.cross : ICONS.check, errors > 0 && words ? `${errors} ${t.errors}` : errors);
      const warn = warnings > 0 && pill(T.warn, ICONS.warn, words ? `${warnings} ${t.warnings}` : warnings);
      const title = `${errors} ${t.errors}, ${warnings} ${t.warnings}`;
      const style = { display: 'inline-flex', alignItems: 'center', gap: 4, flex: 'none', padding: 0, border: 'none', background: 'transparent', font: 'inherit', color: 'inherit' };
      return onClick
        ? React.createElement('button', { type: 'button', title, 'aria-expanded': !!expanded, onClick, style: { ...style, cursor: 'pointer' } }, ok, warn)
        : React.createElement('div', { role: 'status', title, style }, ok, warn);
    }

    const LINK_BUTTON = { display: 'inline-flex', alignItems: 'center', gap: 5, height: 26, padding: '0 8px', borderRadius: 8, border: `1px solid ${T.border}`, background: T.card, color: T.label1, fontSize: 12, textDecoration: 'none', whiteSpace: 'nowrap', flex: 'none' };
    const POPOVER_SHADOW = '0 8px 24px rgba(0, 0, 0, 0.18)';

    /** 页签：总览 / 大纲。选中项灰底加粗，不用主色——主色只给“可点击的脚本”和主保存按钮。 */
    function Tabs({ view, t, onTab }) {
      return React.createElement('div', { role: 'tablist', style: { display: 'inline-flex', border: `1px solid ${T.border}`, borderRadius: 8, overflow: 'hidden', background: T.card, flex: 'none' } },
        [['overview', t.overviewTab], ['outline', t.outlineTab]].map(([key, label]) => {
          const active = view === key;
          return React.createElement('button', { key, type: 'button', role: 'tab', 'aria-selected': active, onClick: () => onTab(key),
            style: { padding: '4px 10px', font: 'inherit', fontSize: 12, border: 'none', cursor: 'pointer', background: active ? T.row : 'transparent', color: active ? T.label1 : T.label2, fontWeight: active ? 600 : 400 } }, label);
        }));
    }

    function Diagnostic({ d, t, onOpen }) {
      return React.createElement(Row, { onClick: () => onOpen(d), style: { padding: '6px 8px', alignItems: 'flex-start', borderBottom: `1px solid ${T.border}`, borderRadius: 0 } },
        React.createElement('div', { style: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.5 } },
          React.createElement('div', { style: style.row },
            React.createElement('span', { style: { color: d.severity === 'error' ? T.danger : T.warn, fontWeight: 600, flex: 'none' } }, d.severity === 'error' ? t.error : t.warning),
            Code(`${d.file}:${d.line}`, { color: T.label1 }),
            React.createElement('span', { style: style.muted }, d.code)),
          React.createElement('div', { style: { color: T.label2, marginTop: 2 } }, d.message)),
        React.createElement('span', { 'aria-hidden': true, style: { color: T.accent, opacity: 0.4 } }, '→'));
    }

    /**
     * 预览剧场：随主题的剧场衬底包着 16:9 的游戏帧，水平居中。单栏下预览区限高 clamp(220px, 42vh, 400px)，中宽屏下画面不占半屏；
     * 帧宽按「可用宽度」与「限高 × 16/9」取小（宽度上限直接由 vh 算出，不依赖容器查询）；宽屏双栏（tall）改用视口高度上限，画面可以更大。
     */
    function GameFrame({ url, reloadKey, tall = false }) {
      const cap = tall ? 'calc(100vh - 220px)' : 'clamp(220px, 42vh, 400px)';
      return React.createElement('div', { style: { display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 6, borderRadius: 8, background: T.theatre, maxHeight: cap, overflow: 'hidden' } },
        React.createElement('iframe', {
          key: reloadKey, src: url, title: 'WebGAL', allow: 'autoplay',
          style: { width: '100%', maxWidth: `calc((${cap} - 12px) * 16 / 9)`, aspectRatio: '16 / 9', margin: '0 auto', border: 0, borderRadius: 6, display: 'block', background: '#000', colorScheme: 'dark' },
        }));
    }

    /** 只报告失败；成功不弹横幅——结果直接体现在重读后的列表、胶囊和预览按钮上。 */
    function ErrorBanner({ notice, t, onDismiss }) {
      if (!notice || notice.kind !== 'error') return null;
      return React.createElement('div', { role: 'alert', style: { ...style.row, alignItems: 'flex-start', margin: '0 0 10px', padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.5, border: `1px solid ${T.danger}`, background: T.card, color: T.danger } },
        React.createElement('span', { style: { flex: 1, minWidth: 0, whiteSpace: 'pre-wrap' } }, `${t.noticeFail}${notice.text}`),
        React.createElement(IconButton, { label: t.dismiss, onClick: onDismiss }, ICONS.close));
    }

    /** 紧凑的多行文本：默认 2 行，随内容微增到 maxHeight 后内部滚动（field-sizing 不支持时退回手动拉伸）。 */
    const AREA_COMPACT = { minHeight: 44, maxHeight: 180, overflowY: 'auto', fieldSizing: 'content' };
    /** 表单字段：标签在上、控件在下。多行文本默认 2 行，随内容微增（AREA_COMPACT），去掉过大的底部留白。 */
    function Field({ label, value, onChange, placeholder, multiline, rows }) {
      const props = { value: value ?? '', placeholder, onChange: (e) => onChange(e.target.value), 'aria-label': label, style: multiline ? { ...style.textarea, ...AREA_COMPACT } : style.field };
      return React.createElement('label', { style: { display: 'block', marginBottom: 8, minWidth: 0 } },
        React.createElement('div', { style: { ...style.label, marginBottom: 2 } }, label),
        multiline ? React.createElement('textarea', { ...props, rows: rows ?? 2 }) : React.createElement('input', { ...props, type: 'text' }));
    }

    /** 没有工程：直接在工作区里创建一个（/webgal init），不用找 Agent。 */
    function CreateProject({ t, busy, create }) {
      const [dirName, setDirName] = useState('webgal-game');
      const [title, setTitle] = useState('');
      return React.createElement(Card, { title: 'WebGAL' },
        React.createElement('p', { style: { margin: '0 0 10px', fontSize: 13 } }, t.noProject),
        React.createElement(Field, { label: t.createDir, value: dirName, onChange: setDirName }),
        React.createElement(Field, { label: t.createTitle, value: title, onChange: setTitle }),
        React.createElement(Button, { primary: true, disabled: busy, onClick: () => create(dirName.trim() || 'webgal-game', title.trim()) }, t.create));
    }

    /**
     * 试听：一个 <audio> 对应一个按钮；没有预览服务就没有 URL，按钮禁用并提示。
     * 同一时间只放一条：AudioButton 都在模块级 currentAudio 上登记自己，播放前先暂停上一个；按钮在播放中变 ■ 停止态，下面一条细进度条走 audio 的 timeupdate。
     */
    const currentAudio = { el: null, stop: null };
    function AudioButton({ url, t, compact }) {
      const ref = useRef(null);
      const [playing, setPlaying] = useState(false);
      const [progress, setProgress] = useState(0);
      useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const sync = () => setPlaying(!el.paused && !el.ended);
        const tick = () => setProgress(el.duration ? el.currentTime / el.duration : 0);
        el.addEventListener('play', sync); el.addEventListener('pause', sync); el.addEventListener('ended', sync); el.addEventListener('timeupdate', tick);
        return () => {
          el.pause();
          el.removeEventListener('play', sync); el.removeEventListener('pause', sync); el.removeEventListener('ended', sync); el.removeEventListener('timeupdate', tick);
          if (currentAudio.el === el) currentAudio.el = null;
        };
      }, []);
      // url 变化（替换 / 跨后缀改名后 ?v= 更新）：先停再换源，否则浏览器会继续播旧的缓冲
      useEffect(() => {
        const el = ref.current;
        if (!el || el.currentSrc === '' || !el.src) return;
        if (!el.paused) el.pause();
        el.load();
      }, [url]);
      const toggle = () => {
        const el = ref.current;
        if (!el) return;
        if (el.paused) {
          if (currentAudio.el && currentAudio.el !== el) currentAudio.el.pause();
          currentAudio.el = el;
          el.play().catch(() => {});
        } else el.pause();
      };
      if (compact) {
        return React.createElement('span', { style: { ...THUMB, width: 40, height: 40, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } },
          React.createElement('audio', { ref, src: url ?? undefined, preload: 'none' }),
          React.createElement(IconButton, { label: url ? (playing ? t.pause : t.play) : t.needPreview, disabled: !url, onClick: toggle }, playing ? ICONS.stop : ICONS.play));
      }
      return React.createElement('span', { style: { ...THUMB, width: 40, height: 40, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', position: 'relative' } },
        React.createElement('audio', { ref, src: url ?? undefined, preload: 'none' }),
        React.createElement(IconButton, { label: url ? (playing ? t.pause : t.play) : t.needPreview, disabled: !url, onClick: toggle }, playing ? ICONS.stop : ICONS.play),
        playing && React.createElement('span', { 'aria-hidden': true, style: { position: 'absolute', left: 6, right: 6, bottom: 4, height: 2, borderRadius: 1, background: T.accent, transformOrigin: 'left', transform: `scaleX(${progress})`, transition: 'transform .2s linear' } }));
    }

    /** 预览服务提供的素材 URL（game/ 由工程目录托管）；服务没跑时为 null，缩略图与试听退回禁用态。
     *  version 给出时附 ?v=<mtime>：同名替换 / 跨后缀替换后浏览器不会继续用缓存的旧缩略图、旧音频。 */
    const assetUrl = (baseUrl, rel, version) => (baseUrl ? `${baseUrl}game/${rel.split('/').map(encodeURIComponent).join('/')}${version ? `?v=${encodeURIComponent(version)}` : ''}` : null);
    /** 大纲里的 figure 引用（"soyo.png" / "figure/soyo.png" / "game/figure/soyo.png"）→ 与 figure 资源区同形的 "<dir>/<file>" 相对路径。 */
    const figureRel = (ref) => `figure/${String(ref).replace(/^game\//, '').replace(/^figure\//, '')}`;
    const leaveWhenOutside = (setOver) => (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); };

    /** 人物行的立绘缩略图：路径与 figure 资源区完全一致（figure/<file> → game/figure/<file>）；文件不存在或加载失败就退回显示路径文本。 */
    function FigureThumb({ url, name }) {
      const [failed, setFailed] = useState(false);
      return url && !failed
        ? React.createElement('img', { src: url, alt: '', title: name, loading: 'lazy', style: { ...THUMB_FIGURE, width: 24, height: 24, borderRadius: 4, backgroundSize: '6px 6px' }, onError: () => setFailed(true) })
        : Code(name);
    }

    /** 大图预览遮罩：点空白处或 Esc 关闭；figure 用棋盘格底，背景用深色底。图片来自预览服务，没跑就没有 URL。 */
    function Lightbox({ url, kind, name, t, onClose }) {
      useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);
      return React.createElement('div', { role: 'dialog', 'aria-label': t.enlarge, onClick: onClose, tabIndex: -1,
        style: { position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0, 0, 0, 0.72)', cursor: 'zoom-out' } },
        React.createElement('div', { onClick: (e) => e.stopPropagation(), style: { position: 'relative', maxWidth: '92vw', maxHeight: '92vh', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 } },
          React.createElement('img', { src: url, alt: name, style: { maxWidth: '92vw', maxHeight: '86vh', objectFit: 'contain', borderRadius: 8, ...(kind === 'figure' ? { ...CHECKER, backgroundSize: '16px 16px' } : { background: '#111' }) } }),
          React.createElement('div', { style: { ...style.row, color: 'rgba(255, 255, 255, 0.85)', fontSize: 12, textShadow: '0 1px 2px rgba(0,0,0,.8)' } },
            Code(name, { color: 'inherit' }), React.createElement('span', null, ' · '), React.createElement('span', null, t.closePreview))));
    }

    /**
     * 已有素材条目：浅灰实底、无虚线边框；拖文件到条目上 = 同名替换（路径不变，剧本引用不断）；
     * hover 浮现「替换 / 删除」。第一行：缩略图（背景 16:9、立绘棋盘格；点击放大）或试听钮、文件名、来源标签同行；
     * 第二行吃掉右侧空白：assets_meta.json 的描述 + 引用次数（未使用淡灰），超长省略号。音频的 占位 标签与文件名同行。
     */
    /**
     * 资源引用入口（refs 是 Host 下发的 [{ scene, line }]，缺省 / 空数组表示未使用）：
     * 0 → 淡灰「未使用」；1 → 主色链接「1 处引用」，点开对应场景并把光标放到那一行（舞台随之停在该帧）；
     * N → 按钮「N 处引用」弹出浮层逐条列出 `scene : L行`（附该行精简指令），点一条跳过去；点外面 / Esc 关闭。
     */
    function RefLinks({ sites, previews, t, onJump }) {
      const [open, setOpen] = useState(false);
      const ref = useRef(null);
      const n = sites?.length ?? 0;
      useEffect(() => {
        if (!open || typeof document === 'undefined') return;
        const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
      }, [open]);
      if (n === 0) return React.createElement('span', { style: { color: T.label3 } }, t.unused);
      if (n === 1) return React.createElement('button', { type: 'button', title: `${sites[0].scene} : L${sites[0].line}`, onClick: (e) => { e.stopPropagation(); onJump(sites[0]); }, style: LINK_INLINE }, t.refs(1));
      return React.createElement('span', { ref, style: { position: 'relative', display: 'inline-flex' }, onKeyDown: (e) => { if (e.key === 'Escape') setOpen(false); } },
        React.createElement('button', { type: 'button', title: t.refsTitle(n), 'aria-expanded': open, onClick: (e) => { e.stopPropagation(); setOpen((v) => !v); }, style: LINK_INLINE }, t.refs(n)),
        open && React.createElement('div', { role: 'menu', 'aria-label': t.refsTitle(n),
          style: { position: 'absolute', top: '100%', left: 0, right: 'auto', zIndex: 3, marginTop: 4, minWidth: 220, maxWidth: 280, maxHeight: 200, overflowY: 'auto', padding: 4, background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, boxShadow: POPOVER_SHADOW } },
          sites.map((site, i) => React.createElement(MenuItem, { key: `${site.scene}:${site.line}`, onClick: () => { setOpen(false); onJump(site); } },
            React.createElement('span', { style: { fontFamily: MONO, fontSize: 11 } }, `${site.scene} : L${site.line}`),
            previews?.[`${site.scene}:${site.line}`] && React.createElement('span', { style: { color: T.label2, marginLeft: 6, fontSize: 11 } }, previews[`${site.scene}:${site.line}`])))));
    }
    const LINK_INLINE = { font: 'inherit', fontSize: 11, border: 'none', background: 'transparent', color: T.accent, cursor: 'pointer', padding: 0, textDecoration: 'none', whiteSpace: 'nowrap' };

    function AssetCard({ kind, file, source, description, refs, previews, t, disabled, baseUrl, version, onReplace, onDelete, onEnlarge, onJumpRef }) {
      const rel = `${kind}/${file}`;
      const [over, setOver] = useState(false);
      const [hover, setHover] = useState(false);
      const inputRef = useRef(null);
      const url = assetUrl(baseUrl, rel, version);
      const image = kind === 'background' || kind === 'figure';
      const thumbStyle = kind === 'background' ? THUMB_BG : THUMB_FIGURE;
      const placeholderThumb = React.createElement('span', { title: t.needPreview, style: { ...thumbStyle, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: T.label3 } }, ICONS.image);
      const preview = image
        ? (url
          ? React.createElement('button', { type: 'button', title: `${t.enlarge} · ${file}`, 'aria-label': `${t.enlarge} ${file}`, onClick: (e) => { e.stopPropagation(); onEnlarge({ url, kind, name: file }); },
              style: { ...thumbStyle, padding: 0, border: 'none', cursor: 'zoom-in', display: 'block', overflow: 'hidden', flex: 'none' } },
            React.createElement('img', { src: url, alt: '', loading: 'lazy', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' }, onError: (e) => { e.currentTarget.style.visibility = 'hidden'; } }))
          : placeholderThumb)
        : React.createElement(AudioButton, { url, t });
      const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
      const n = refs?.length ?? 0;
      return React.createElement('div', { role: 'button', tabIndex: 0, title: `${t.replaceHint}: ${rel}`, 'aria-label': rel,
        onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); if (!disabled) setOver(true); }, onDragLeave: leaveWhenOutside(setOver),
        onDrop: (e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) onReplace(rel, e.dataTransfer.files); },
        onClick: (e) => e.stopPropagation(),
        onKeyDown: (e) => { if (e.key === 'Enter' && !disabled) inputRef.current?.click(); },
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        style: { ...style.row, gap: 8, marginTop: 4, padding: '4px 6px', borderRadius: 6, background: over ? T.hover : T.row, outline: over ? `1px dashed ${T.accent}` : 'none', cursor: 'pointer', opacity: disabled ? 0.6 : 1 } },
        preview,
        React.createElement('div', { style: { flex: 1, minWidth: 0 } },
          React.createElement('div', { style: { ...style.row, gap: 6 } },
            Code(file, { color: T.label1 }),
            source === 'placeholder' && Tag(t.placeholder, T.warn)),
          (description || refs) && React.createElement('div', { style: { ...style.row, gap: 4, fontSize: 11, marginTop: 1, minWidth: 0 } },
            description && React.createElement('span', { title: description, style: { ...style.ellipsis, color: T.label2 } }, description),
            description && n !== 0 && React.createElement('span', { style: { color: T.label2 } }, '·'),
            React.createElement(RefLinks, { sites: refs, previews, t, onJump: onJumpRef }))),
        React.createElement('div', { style: { ...style.row, gap: 2, flex: 'none', opacity: hover || over ? 1 : 0, pointerEvents: hover ? 'auto' : 'none' } },
          React.createElement(IconButton, { label: t.replace, disabled, onClick: stop(() => inputRef.current?.click()) }, ICONS.swap),
          React.createElement(IconButton, { label: t.deleteAsset, tone: 'danger', disabled, onClick: stop(() => onDelete(rel)) }, ICONS.trash)),
        React.createElement('input', { ref: inputRef, type: 'file', disabled, style: { display: 'none' },
          // 替换不按 accept 过滤：占位 .wav 换成 .mp3/.ogg 是合法的，Host 会按新后缀落盘并改写引用
          onChange: (e) => { const picked = Array.from(e.target.files ?? []); e.target.value = ''; if (picked.length) onReplace(rel, picked); } }));
    }

    /**
     * 一个素材分类：空的时候整块是投放区（居中一句拖拽提示，点一下选文件）；
     * 有文件时外框细实线、只在拖拽经过时变蓝色虚线，标题栏右侧一个紧凑的「+」。
     */
    function AssetZone({ kind, files, sources, descriptions, refs, previews, mtimes, accept, busy, t, onImport, baseUrl, onDelete, onEnlarge, onJumpRef }) {
      const [over, setOver] = useState(false);
      const inputRef = useRef(null);
      const empty = files.length === 0;
      const pick = () => inputRef.current?.click();
      return React.createElement('div', {
        'aria-label': kind,
        ...(empty ? { role: 'button', tabIndex: 0, onClick: pick, onKeyDown: (e) => { if (e.key === 'Enter') pick(); } } : {}),
        onDragOver: (e) => { e.preventDefault(); if (!busy) setOver(true); }, onDragLeave: leaveWhenOutside(setOver),
        onDrop: (e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) onImport(kind, e.dataTransfer.files); },
        style: { flex: '1 1 45%', minWidth: 0, padding: empty ? 14 : 8, borderRadius: 8, fontSize: 12, cursor: empty ? 'pointer' : 'default', background: over ? T.hover : 'transparent',
          border: `1px ${empty || over ? 'dashed' : 'solid'} ${over ? T.accent : T.border}` } },
        React.createElement('input', { ref: inputRef, type: 'file', multiple: true, accept, disabled: busy, style: { display: 'none' },
          onChange: (e) => { if (e.target.files.length) onImport(kind, e.target.files); e.target.value = ''; } }),
        empty
          ? React.createElement('div', { style: { textAlign: 'center' } },
              React.createElement('div', { style: { fontWeight: 600, color: T.label1 } }, kind),
              React.createElement('div', { style: { color: over ? T.accent : T.label2, marginTop: 2 } }, over ? t.dropActive : t.dropHint))
          : React.createElement(React.Fragment, null,
              React.createElement('div', { style: { ...style.row, marginBottom: 4 } },
                React.createElement('strong', null, kind), React.createElement('span', { style: style.muted }, `· ${files.length}`),
                React.createElement('span', { style: { flex: 1 } }),
                React.createElement(IconButton, { label: `${t.addFile} · ${kind}`, onClick: pick, disabled: busy }, ICONS.plus)),
              files.map((file) => React.createElement(AssetCard, { key: file, kind, file, source: sources[`${kind}/${file}`], description: descriptions?.[`${kind}/${file}`], refs: refs?.[`${kind}/${file}`] ?? [], previews, t, disabled: busy, baseUrl, version: mtimes?.[`${kind}/${file}`],
                onReplace: (rel, list) => onImport(kind, list, rel), onDelete, onEnlarge, onJumpRef }))));
    }

    /** 大纲编辑：整个 story 作为一次 patch 提交（数组整体替换，与 webgal_story 的语义一致）。 */
    /** 内嵌子卡片：人物与章节各一张——次级底色 + 1px 细边框 + 圆角，条目之间有清晰边界。 */
    const SUBCARD = { background: T.row, border: `1px solid ${T.border}`, borderRadius: 10, padding: 8, minWidth: 0 };
    const SCENE_LIST_ID = 'webgal-scenes';
    const AVATAR = { width: 48, height: 48, borderRadius: 8, ...CHECKER, flex: 'none' };
    const NARROW_ID = '0 0 92px';

    function OutlineEditor({ t, story, figures, scenes, baseUrl, mtimes, busy, notice, seed, onDismiss, onSave, onClose }) {
      // seed.addChapter（总览「新建章节」）：草稿末尾追加一章，标题框自动聚焦——保存才落盘，取消就丢弃
      const seeded = seed?.addChapter ? { id: `chapter${(story.chapters?.length ?? 0) + 1}`, title: '', scene: '', summary: '', branches: [] } : null;
      // seed.addCharacter（总览「添加人物」）：追加一条空人物并聚焦；seed.characterId（点人物行）：滚到已有条目，不抢输入焦点
      const seededCharacter = seed?.addCharacter ? { id: `char${(story.characters?.length ?? 0) + 1}`, name: '', role: '', figure: '' } : null;
      const focusCharacter = seededCharacter ? (story.characters?.length ?? 0) : (story.characters ?? []).findIndex((c) => c.id === seed?.characterId);
      const [draft, setDraft] = useState(() => ({ title: '', premise: '', notes: '', characters: [], chapters: [], ...story,
        ...(seeded ? { chapters: [...(story.chapters ?? []), seeded] } : {}), ...(seededCharacter ? { characters: [...(story.characters ?? []), seededCharacter] } : {}) }));
      // 打开时的大纲指纹：保存时带上，Agent 在此期间改过 story.json 就由 Host 拒绝
      const [openedHash] = useState(() => hashText(JSON.stringify(story)));
      const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
      const patchItem = (list, index, patch) => list.map((item, i) => (i === index ? { ...item, ...patch } : item));
      const removeItem = (list, index) => list.filter((_, i) => i !== index);
      // 字段单元：标签在上、控件在下；flex 为数字时按比例分宽，字符串原样作为 flex 值；minWidth 0 让窄栏里也能收缩不溢出
      const cell = (label, control, flex = 1) => React.createElement('label', { style: { display: 'flex', flexDirection: 'column', gap: 2, flex: typeof flex === 'number' ? `${flex} 1 0` : flex, minWidth: 0 } },
        React.createElement('span', { style: style.label }, label), control);
      const input = (value, onChange, placeholder, extra = {}) => React.createElement('input', { style: style.field, value: value ?? '', placeholder, onChange: (e) => onChange(e.target.value), ...extra });
      const idInput = (value, onChange, extra = {}) => input(value, onChange, undefined, { style: { ...style.field, fontFamily: MONO }, ...extra });
      const save = () => onSave({
        title: draft.title, premise: draft.premise, notes: draft.notes,
        characters: draft.characters.map(({ id, name, role, figure }) => ({ id, ...(name ? { name } : {}), ...(role ? { role } : {}), ...(figure ? { figure } : {}) })),
        chapters: draft.chapters.map((ch) => ({ id: ch.id, ...(ch.title ? { title: ch.title } : {}), ...(ch.scene ? { scene: ch.scene } : {}), ...(ch.summary ? { summary: ch.summary } : {}),
          ...(ch.branches?.length ? { branches: ch.branches.map((b) => ({ ...(b.label ? { label: b.label } : {}), to: b.to })) } : {}) })),
      }, openedHash);
      // 人物表单的挂载点：seed 指定的条目滚进视野（已有条目不抢输入焦点，用户只是想看它）
      const focusRef = useRef(null);
      useEffect(() => { focusRef.current?.scrollIntoView?.({ block: 'center' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- 只在打开时跑
      // 章节折叠：按下标记，默认全部展开（新追加的章节自然展开）；调序时下标跟着换位
      const [collapsed, setCollapsed] = useState(() => new Set());
      const toggleCollapsed = (i) => setCollapsed((cur) => { const next = new Set(cur); if (next.has(i)) next.delete(i); else next.add(i); return next; });
      const allCollapsed = draft.chapters.length > 0 && draft.chapters.every((_, i) => collapsed.has(i));
      const toggleAll = () => setCollapsed(allCollapsed ? new Set() : new Set(draft.chapters.map((_, i) => i)));
      const moveChapter = (i, delta) => {
        const j = i + delta;
        if (j < 0 || j >= draft.chapters.length) return;
        setDraft((d) => { const next = [...d.chapters]; [next[i], next[j]] = [next[j], next[i]]; return { ...d, chapters: next }; });
        setCollapsed((cur) => { const next = new Set(cur); const a = cur.has(i); const b = cur.has(j); next.delete(i); next.delete(j); if (a) next.add(j); if (b) next.add(i); return next; });
      };

      // 人物子卡片：头部 = 名字回显 + 序号 + 删除整个人物；主体 = 左 48×48 立绘预览，右两行字段（名字 / id / 立绘下拉，定位全宽）
      const figureOptions = figures.map((f) => `figure/${f}`);
      const figureFiles = new Set(figures);
      const characterRows = draft.characters.map((c, i) => {
        const patch = (p) => set('characters', patchItem(draft.characters, i, p));
        // 下拉只列工程里已有的 figure 资源；原值能归一到其中之一就显示那一项，否则作为「自定义」项保留，数据不丢
        const rel = c.figure ? figureRel(c.figure) : null;
        const custom = c.figure && !figureOptions.includes(rel) ? c.figure : null;
        const selectValue = custom ?? rel ?? '';
        const thumbUrl = rel && figureFiles.has(rel.slice('figure/'.length)) ? assetUrl(baseUrl, rel, mtimes?.[rel]) : null;
        return React.createElement('div', { key: i, ref: i === focusCharacter ? focusRef : undefined, 'data-character': c.id, style: SUBCARD },
          React.createElement('div', { style: { ...style.row, gap: 6 } },
            React.createElement('strong', { style: { flex: 1, minWidth: 0, fontSize: 12, ...style.ellipsis } }, c.name || c.id || `${t.characters} ${i + 1}`),
            React.createElement('span', { style: { ...style.muted, fontSize: 11, fontFamily: MONO, flex: 'none' } }, `#${i + 1}`),
            React.createElement(IconButton, { label: t.deleteCharacter, tone: 'danger', onClick: () => set('characters', removeItem(draft.characters, i)) }, ICONS.trash)),
          React.createElement('div', { style: { display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 8 } },
            thumbUrl
              ? React.createElement('img', { src: thumbUrl, alt: '', title: rel, style: { ...AVATAR, objectFit: 'cover' }, onError: (e) => { e.currentTarget.style.visibility = 'hidden'; } })
              : React.createElement('span', { role: 'img', 'aria-label': t.noFigure, title: t.noFigure, style: { ...AVATAR, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: T.label3 } }, ICONS.image),
            React.createElement('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 } },
              React.createElement('div', { style: style.row },
                cell(t.name, input(c.name, (v) => patch({ name: v })), 2),
                cell(t.id, idInput(c.id, (v) => patch({ id: v }), seededCharacter && i === focusCharacter ? { autoFocus: true } : {}), NARROW_ID),
                cell(t.figure, React.createElement('select', { style: { ...style.field, fontFamily: MONO }, value: selectValue, 'aria-label': t.figure, onChange: (e) => patch({ figure: e.target.value }) },
                  React.createElement('option', { value: '' }, t.figureNone),
                  custom && React.createElement('option', { value: custom }, `${custom} · ${t.customOption}`),
                  figureOptions.map((o) => React.createElement('option', { key: o, value: o }, o.slice('figure/'.length)))), 1.3)),
              cell(t.role, input(c.role, (v) => patch({ role: v })), 1))));
      });

      // 章节子卡片：头部 = #序号 标题回显 + 等宽场景文件标签 + ↑ ↓ / 折叠 / 删除；主体 = 标题 / id / 场景文件一行，简介，分支组
      const chapterRows = draft.chapters.map((ch, i) => {
        const others = draft.chapters.filter((_, j) => j !== i);
        const patchChapter = (patch) => set('chapters', patchItem(draft.chapters, i, patch));
        const removeChapter = () => {
          // 删除章节时一并移除指向它的分支，否则 Host 会以“去向不存在”拒绝整次保存
          const gone = ch.id;
          setDraft((d) => ({ ...d, chapters: removeItem(d.chapters, i).map((c) => ({ ...c, branches: (c.branches ?? []).filter((b) => b.to !== gone) })) }));
        };
        const open = !collapsed.has(i);
        const last = draft.chapters.length - 1;
        const branchRows = (ch.branches ?? []).map((b, j) => React.createElement('div', { key: j, style: { ...style.row, gap: 6, marginTop: j === 0 ? 0 : 6 } },
          React.createElement('input', { style: style.field, value: b.label ?? '', placeholder: t.branchLabel, 'aria-label': t.branchLabel, onChange: (e) => patchChapter({ branches: patchItem(ch.branches, j, { label: e.target.value }) }) }),
          React.createElement('span', { style: { color: T.label3, flex: 'none' }, 'aria-hidden': true }, '→'),
          React.createElement('select', { style: style.field, value: b.to ?? '', 'aria-label': t.target, onChange: (e) => patchChapter({ branches: patchItem(ch.branches, j, { to: e.target.value }) }) },
            React.createElement('option', { value: '' }, `— ${t.target} —`),
            others.map((o) => React.createElement('option', { key: o.id, value: o.id }, o.title || o.id))),
          React.createElement(IconButton, { label: t.remove, tone: 'danger', onClick: () => patchChapter({ branches: removeItem(ch.branches, j) }) }, ICONS.trash)));
        const addBranch = React.createElement('div', { style: { marginTop: 6 } },
          React.createElement(Button, { onClick: () => patchChapter({ branches: [...(ch.branches ?? []), { label: '', to: '' }] }) }, ICONS.plus, ' ', t.addBranch));
        return React.createElement('div', { key: i, 'data-chapter': ch.id, style: SUBCARD },
          React.createElement('div', { style: style.row },
            React.createElement('span', { style: { flex: 1, minWidth: 0, ...style.row } },
              React.createElement('span', { style: { color: T.label3, fontFamily: MONO, fontSize: 11, flex: 'none' } }, `#${i + 1}`),
              React.createElement('strong', { style: { fontSize: 12, ...style.ellipsis } }, ch.title || ch.id || `${t.chapters} ${i + 1}`),
              React.createElement('code', { style: { ...style.code, ...style.ellipsis, fontFamily: MONO, fontSize: 10.5, color: T.label3, flex: '0 1 auto', maxWidth: '46%' } }, ch.scene || `${slug(ch.id)}.txt`)),
            React.createElement(IconButton, { label: t.moveUp, disabled: i === 0, onClick: () => moveChapter(i, -1) }, ICONS.up),
            React.createElement(IconButton, { label: t.moveDown, disabled: i === last, onClick: () => moveChapter(i, 1) }, ICONS.down),
            React.createElement(IconButton, { label: open ? t.collapseChapter : t.expandChapter, expanded: open, onClick: () => toggleCollapsed(i) }, open ? ICONS.up : ICONS.down),
            React.createElement(IconButton, { label: t.deleteChapter, tone: 'danger', onClick: removeChapter }, ICONS.trash)),
          open && React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 } },
            React.createElement('div', { style: style.row },
              cell(t.title, input(ch.title, (v) => patchChapter({ title: v }), undefined, seeded && i === (story.chapters?.length ?? 0) ? { autoFocus: true } : {}), 2),
              cell(t.id, idInput(ch.id, (v) => patchChapter({ id: v })), NARROW_ID),
              cell(t.sceneFile, input(ch.scene, (v) => patchChapter({ scene: v }), `${slug(ch.id)}.txt`, { list: SCENE_LIST_ID }), 1.3)),
            cell(t.summary, React.createElement('textarea', { style: { ...style.textarea, ...AREA_COMPACT }, rows: 2, value: ch.summary ?? '', onChange: (e) => patchChapter({ summary: e.target.value }) }), 1),
            React.createElement('div', { style: { borderTop: `1px solid ${T.border}`, paddingTop: 6, marginTop: 2 } },
              React.createElement('div', { style: { ...style.label, marginBottom: 4 } }, t.branch),
              React.createElement('div', { style: { display: 'flex', flexDirection: 'column' } }, ...branchRows),
              addBranch)));
      });
      const addCharacter = React.createElement(Button, { onClick: () => set('characters', [...draft.characters, { id: `char${draft.characters.length + 1}`, name: '', role: '', figure: '' }]) }, ICONS.plus, ' ', t.addCharacter);
      const addChapter = React.createElement(Button, { onClick: () => set('chapters', [...draft.chapters, { id: `chapter${draft.chapters.length + 1}`, title: '', scene: '', summary: '', branches: [] }]) }, ICONS.plus, ' ', t.addChapter);

      return React.createElement('div', null,
        React.createElement('div', { style: BAR },
          React.createElement(IconButton, { label: t.back, onClick: onClose }, ICONS.back),
          React.createElement('span', { style: { flex: 1, minWidth: 0, fontWeight: 600, ...style.ellipsis } }, t.editOutline),
          React.createElement(Button, { onClick: onClose }, t.cancel),
          React.createElement(Button, { primary: true, disabled: busy, onClick: save }, t.save)),
        React.createElement(ErrorBanner, { notice, t, onDismiss }),
        React.createElement('datalist', { id: SCENE_LIST_ID }, scenes.map((s) => React.createElement('option', { key: s, value: s }))),
        React.createElement(Card, { title: t.workInfo },
          React.createElement(Field, { label: t.storyTitle, value: draft.title, onChange: (v) => set('title', v) }),
          React.createElement(Field, { label: t.premise, value: draft.premise, onChange: (v) => set('premise', v), multiline: true }),
          React.createElement(Field, { label: t.notes, value: draft.notes, onChange: (v) => set('notes', v), multiline: true })),
        React.createElement(Card, { title: `${t.characters} · ${draft.characters.length}`, actions: addCharacter },
          React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, characterRows)),
        React.createElement(Card, { title: `${t.chapters} · ${draft.chapters.length}`, actions: React.createElement('span', { style: style.row },
            draft.chapters.length > 0 && React.createElement(IconButton, { label: allCollapsed ? t.expandAll : t.collapseAll, onClick: toggleAll }, allCollapsed ? ICONS.down : ICONS.up),
            addChapter) },
          React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, chapterRows)));
    }

    /** 浮层里的一个选项：整行可点，hover 浅灰底。 */
    function MenuItem({ onClick, children }) {
      const [hover, setHover] = useState(false);
      return React.createElement('button', { type: 'button', role: 'menuitem', onClick, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false),
        style: { display: 'block', width: '100%', textAlign: 'left', padding: '5px 8px', border: 'none', borderRadius: 6, background: hover ? T.hover : 'transparent', color: T.label1, font: 'inherit', fontSize: 12, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, children);
    }

    /**
     * 快捷插入菜单：按钮 + 贴在按钮下方的轻量列表。点外面 / Escape 关掉。
     * 浮层一律左对齐（left: 0; right: auto）且 maxWidth 280，按钮本身贴着工具条左起排布，不会向左溢出屏幕遮住行号和正文。
     * 列表为空时显示一句空提示而不是禁用按钮，告诉用户去哪补文件。
     */
    function InsertMenu({ t, label, title, items, empty, align, disabled, onPick }) {
      const [open, setOpen] = useState(false);
      const ref = useRef(null);
      useEffect(() => {
        if (!open || typeof document === 'undefined') return;
        const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
      }, [open]);
      return React.createElement('span', { ref, style: { position: 'relative', display: 'inline-flex', flex: 'none' }, onKeyDown: (e) => { if (e.key === 'Escape') setOpen(false); } },
        React.createElement(Button, { disabled, title, onClick: () => setOpen((v) => !v) }, ICONS.plus, ' ', label),
        open && React.createElement('div', { role: 'menu', 'aria-label': label,
          style: { position: 'absolute', top: '100%', left: 0, right: 'auto', zIndex: 3, marginTop: 4, minWidth: 200, maxWidth: 280, maxHeight: 240, overflowY: 'auto', padding: 4, background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, boxShadow: POPOVER_SHADOW } },
          items.length === 0
            ? React.createElement('div', { style: { ...style.muted, padding: '5px 8px', fontSize: 12 } }, empty)
            : items.map((item) => React.createElement(MenuItem, { key: item.value, onClick: () => { setOpen(false); onPick(item); } }, item.label))));
    }

    /**
     * 行号槽：和 textarea 同字体、同行高、同上内边距、同 1px 边框，所以第 n 行数字和第 n 行文字永远对齐
     * （textarea 关了软换行，每条逻辑行严格 1 行高）。它自己不滚动：父组件把 textarea 的 scrollTop 原样赋给它。
     * 当前行号加粗主色；有诊断的行整行变色（错误红、警告琥珀）；点行号即跳到那一行。
     */
    function LineGutter({ lines, marks, current, onJump, gutterRef }) {
      return React.createElement('div', { ref: gutterRef, 'aria-hidden': true,
        style: { flex: 'none', width: 44, boxSizing: 'border-box', overflow: 'hidden', padding: '10px 0', border: `1px solid ${T.border}`, borderRight: 0, borderRadius: '8px 0 0 8px', background: T.row, color: T.label3, fontFamily: MONO, fontSize: 12, lineHeight: `${LINE_HEIGHT}px`, textAlign: 'right', userSelect: 'none' } },
        Array.from({ length: lines }, (_, i) => {
          const n = i + 1;
          const color = marks[n] === 'error' ? T.danger : marks[n] === 'warning' ? T.warn : n === current ? T.accent : undefined;
          return React.createElement('div', { key: n, onClick: () => onJump(n),
            style: { height: LINE_HEIGHT, padding: '0 8px 0 4px', cursor: 'pointer', color, fontWeight: n === current ? 700 : undefined,
              background: color ? `color-mix(in srgb, ${color} ${marks[n] ? 18 : 12}%, transparent)` : undefined } }, n);
        }));
    }

    /**
     * Token 级语法着色：把一行按语义切成互不重叠的片段，**所有片段拼回去必须逐字等于原行**（等宽字体下每个字符宽度不变，
     * 着色层才能和透明 textarea 的光标严格重合）。返回 { kind, text } 列表，由 highlightLine 映射成 span。
     *  - comment：`;` / `//` 开头的整行
     *  - command：冒号前的已知指令名 · target：**仅**资源文件名 / 场景跳转文件 / label 名 / choose 的每个 :target（紫罗兰只给这些）
     *  - flag：第一个 `-xxx` 起的参数（到分号或行尾） · structure：旁白的 `:`、分隔符 `:` `|`、行尾 `;`
     *  - speaker：对话行冒号前有名字的说话人 · text：台词正文（纯黑）/ 旁白与 intro 正文（板岩灰）/ choose 选项文案
     * 行级分类 lineKind：media（changeBg / changeFigure / bgm / vocal…）→ 极淡冷蓝底；flow（choose / label / changeScene / jumpLabel…）→ 极淡暖紫底。
     */
    const TOKEN_KINDS = ['comment', 'command', 'target', 'flag', 'speaker', 'structure', 'text', 'narration'];
    const MEDIA_COMMANDS = new Set(['changeBg', 'changeFigure', 'changeFigureDiff', 'bgm', 'playEffect', 'setAnimation', 'setTempAnimation', 'miniAvatar', 'unlockBgm', 'unlockCg', 'playVideo', 'setTransition', 'setTextbox', 'setTransform', 'applyStyle', 'filmMode', 'pixiInit', 'pixiPerform']);
    const FLOW_COMMANDS = new Set(['choose', 'label', 'changeScene', 'jumpLabel', 'callScene', 'getUserInput', 'setVar', 'wait', 'intro']);
    /** 资源 / 去向类指令：内容整段是 target（文件名 / label 名）。choose 单独处理（文案:target）。 */
    const TARGET_COMMANDS = new Set(['changeBg', 'changeFigure', 'changeFigureDiff', 'bgm', 'playEffect', 'miniAvatar', 'unlockBgm', 'unlockCg', 'label', 'changeScene', 'jumpLabel', 'callScene', 'playVideo', 'setAnimation', 'setTempAnimation']);
    /** 行级分类（给着色层铺底色用）。 */
    function lineKind(line) {
      if (/^\s*[;]/.test(line) || /^\s*\/\//.test(line)) return 'comment';
      const colon = stageIndexOf(line, [':']);
      if (colon < 0) return 'text';
      const head = line.slice(0, colon).trim();
      if (!STAGE_COMMANDS.has(head)) return head === '' ? 'narration' : 'dialogue';
      if (MEDIA_COMMANDS.has(head)) return 'media';
      if (FLOW_COMMANDS.has(head)) return 'flow';
      return 'command';
    }
    /** 说话人 → 2~3 种沉稳色相之一（按名字哈希，确定性）。 */
    function speakerColor(name) {
      let hash = 0;
      for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
      return [T.tokSpeakerA, T.tokSpeakerB, T.tokSpeakerC][hash % 3];
    }
    function tokenizeLine(line) {
      if (/^\s*[;]/.test(line) || /^\s*\/\//.test(line)) return [{ kind: 'comment', text: line }];
      const colon = stageIndexOf(line, [':']);
      if (colon < 0) return [{ kind: 'text', text: line }];
      const head = line.slice(0, colon);
      const headName = head.trim();
      const isCommand = STAGE_COMMANDS.has(headName);
      const rest = line.slice(colon + 1);
      const semi = stageIndexOf(rest, [';']);
      const body = semi < 0 ? rest : rest.slice(0, semi);
      const tail = semi < 0 ? '' : rest.slice(semi);
      const tokens = [];
      // 行首空白归 text，让说话人 / 指令名从第一个非空白字符开始染
      const lead = /^\s*/.exec(head)[0];
      const name = head.slice(lead.length);
      if (lead) tokens.push({ kind: 'text', text: lead });
      if (name) tokens.push({ kind: isCommand ? 'command' : 'speaker', text: name });
      tokens.push({ kind: 'structure', text: ':' });
      // 内容：到第一个 -flag 为止；指令行的这一段是「目标」（文件名 / label / choose 列表），对话行的是台词正文
      const flagAt = body.search(/\s-\S/);
      const content = flagAt < 0 ? body : body.slice(0, flagAt);
      const flags = flagAt < 0 ? '' : body.slice(flagAt);
      const isChoose = headName === 'choose';
      const isIntro = headName === 'intro';
      // intro 的正文是独白（板岩灰），`|` 是分隔符；旁白（无说话人）正文也用板岩灰
      const bodyKind = !isCommand && headName === '' ? 'narration' : isIntro ? 'narration' : 'text';
      if (isCommand && (TARGET_COMMANDS.has(headName) || isChoose)) {
        // choose 的「文案:target」：只有 content 内部的 `:` 才切换到 target；命令名后那个 `:` 不算
        let inOptionTarget = false;
        let i = 0;
        while (i < content.length) {
          const ch = content[i];
          if (ch === '|' || (ch === ':' && isChoose)) {
            tokens.push({ kind: 'structure', text: ch });
            if (ch === ':') inOptionTarget = true; else inOptionTarget = false;
            i += 1; continue;
          }
          let j = i;
          while (j < content.length && content[j] !== '|' && !(content[j] === ':' && isChoose)) j += 1;
          const piece = content.slice(i, j);
          // 非.choose 指令：整段是目标（文件名 / label）；choose：`文案:target` 里的文案归 text，:target 归 target
          tokens.push({ kind: isChoose && !inOptionTarget ? 'text' : 'target', text: piece });
          i = j;
        }
      } else if (content) {
        // intro：正文按 `|` 切段，分隔符弱化、正文板岩灰；其他（对话 / 旁白 / setVar 等）正文整段
        if (isIntro) {
          let i = 0;
          while (i < content.length) {
            const bar = content.indexOf('|', i);
            if (bar < 0) { tokens.push({ kind: 'narration', text: content.slice(i) }); break; }
            if (bar > i) tokens.push({ kind: 'narration', text: content.slice(i, bar) });
            tokens.push({ kind: 'structure', text: '|' });
            i = bar + 1;
          }
        } else {
          tokens.push({ kind: bodyKind, text: content });
        }
      }
      if (flags) tokens.push({ kind: 'flag', text: flags });
      if (tail) tokens.push({ kind: 'structure', text: tail });
      return tokens;
    }

    /** Token → span；颜色见 T.tok*。台词正文纯黑是视觉焦点，旁白 / intro 正文板岩灰拉开明暗，紫罗兰只给 target。 */
    function highlightLine(line) {
      return tokenizeLine(line).map(({ kind, text }, i) => {
        let style = null;
        if (kind === 'comment') style = { color: T.tokStruct, fontStyle: 'italic' };
        else if (kind === 'command') style = { color: T.tokCommand, fontWeight: 700 };
        else if (kind === 'target') style = { color: T.tokTarget };
        else if (kind === 'flag') style = { color: T.tokFlag };
        else if (kind === 'speaker') style = { color: speakerColor(text), fontWeight: 700 };
        else if (kind === 'structure') style = { color: T.tokStruct };
        else if (kind === 'narration') style = { color: T.tokNarration };
        else if (kind === 'text') style = { color: T.tokText };
        return style ? React.createElement('span', { key: i, 'data-tok': kind, style }, text) : text;
      });
    }

    /** 编辑面的内边距：textarea 与着色层共用。右内边距 16px：长行横向滚到底时不贴右边框。 */
    const EDITOR_PAD = '10px 16px 10px 8px';
    /** 行级底色：演出 / 媒体指令极淡冷蓝，流程 / 分支控制极淡暖紫；当前行再叠一层极淡主色。 */
    /** 行级微底色：演出行（媒体指令）冷蓝、流程行（choose / label / 跳转）暖紫；深色下是半透明提亮叠加（见 WG）。 */
    const LINE_TINT = { media: T.tintMedia, flow: T.tintFlow };

    /** 着色层：与 textarea 完全相同的字体 / 字号 / 行高 / 内边距 / white-space: pre，放在它下面同步滚动。每行先铺行级底色，再做词法着色。 */
    function HighlightLayer({ text, current, currentColor, layerRef }) {
      const lines = text.split('\n');
      return React.createElement('pre', { ref: layerRef, 'aria-hidden': true,
        style: { position: 'absolute', inset: 0, margin: 0, padding: EDITOR_PAD, ...EDITOR_TEXT, whiteSpace: 'pre', overflow: 'hidden', scrollbarGutter: 'stable', color: T.label1, pointerEvents: 'none' } },
        lines.map((line, i) => {
          const kind = lineKind(line);
          const tint = LINE_TINT[kind];
          return React.createElement('div', { key: i, 'data-line': i + 1, 'data-kind': kind,
            style: { height: LINE_HEIGHT, background: i === current ? currentColor : tint, boxShadow: tint && i === current ? `inset 0 0 0 999px ${tint}` : undefined, borderRadius: 4 } },
            line === '' ? '\u00a0' : highlightLine(line));
        }));
    }

    /**
     * 脚本编辑页：全高度 flex 列——吸顶栏（返回 · 场景下拉 · ? 速查 · Lint 胶囊 · ▶ 预览 · 保存）、快捷插入条、
     * 冲突横幅 / 错误横幅、编辑区（行号槽 + textarea，flex:1 吃掉剩余高度，自己滚动）、可收起的诊断列表。
     * 保存走 /webgal write（与 webgal_write_scene 同一函数：先落盘再 lint，带错也能存草稿）；isDirty 由内容与已保存内容比较得出；
     * target.conflict 为真表示 Agent 在我打开后改过这个文件，给“重新加载 / 仍然覆盖”两个出口。
     */
    function ScriptEditor({ t, target, setTarget, diagnostics, scenes, assets, sceneLabel, busy, preview, previewRuntime, mtimes, stageWidth, notice, onDismiss, onSave, onReload, onSwitch, onPlayFrom, onStartPreview, onClose }) {
      const ref = useRef(null);
      const gutterRef = useRef(null);
      const layerRef = useRef(null);
      const everFocused = useRef(false);
      const previewRef = useRef(null); // 窄栏上方预览卡（分隔条拖动时量高度）
      const jumpRef = useRef(() => {});
      const [showDiag, setShowDiag] = useState(true);
      const [helpOpen, setHelpOpen] = useState(false);
      const [cursorLine, setCursorLine] = useState(0);
      // 下面两个 state 没有消费者，保留以保持 hook 顺序稳定（SSR 测试按索引注入状态）；它们常量为初值、永不 set
      const [trayTab] = useState('background');
      const [figureSlot] = useState('left');
      const [stageManual, setStageManual] = useState(null);
      const [previewH, setPreviewH] = useState(null); // 分隔条拖出的预览高度（px）；null = 自适应默认
      const [focused, setFocused] = useState(false); // 编辑面聚焦：1px 细边框高亮代替刺眼的 outline
      // 布局全尺寸统一：上下两张卡片 + 可拖拽分隔条。
      // 宽容器（≥ 960）默认展开舞台、预览卡默认 300px；窄侧栏默认收起、展开后 220px；分隔条拖动范围 160~560，双击恢复默认。
      // stageManual 是用户在顶栏的手动选择，优先于宽度默认值。
      const wide = stageWidth >= WIDE_WIDTH;
      const stageOn = stageManual ?? wide;
      const previewDefault = wide ? 300 : 220;
      const previewHeight = Math.max(160, Math.min(560, previewH ?? previewDefault));
      const isDirty = target.content !== target.saved;
      const mine = diagnostics.filter((d) => d.file === target.scene);
      const errors = mine.filter((d) => d.severity === 'error').length;
      const warnings = mine.length - errors;
      const lineCount = target.content.split('\n').length;
      const marksKey = mine.map((d) => `${d.line}${d.severity[0]}`).sort().join(',');
      const marks = marksFrom(mine);
      // 光标所在行 → 舞台快照。内容或光标变了才重算；上下方向键连续浏览时同一行的快照对象引用不变，不触发舞台重渲染
      const stage = useMemo(() => deriveStageState(target.content, cursorLine), [target.content, cursorLine]);
      /** 光标位置 → 行号（0-based）。监听 click / keyup / input / select：只读 selectionStart，不改 DOM。 */
      const syncCursor = () => {
        const el = ref.current;
        if (!el) return;
        const line = target.content.slice(0, el.selectionStart ?? 0).split('\n').length - 1;
        setCursorLine((cur) => (cur === line ? cur : line));
      };

      /** 光标选中整行，并把 textarea 和行号槽一起滚到那一行居中（上下各留半屏，长文件里也一眼能看到上下文）。 */
      const jumpTo = (line) => {
        const el = ref.current;
        if (!el) return;
        const lines = target.content.split('\n');
        const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
        el.focus();
        el.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
        // 10px 上内边距 + 该行顶部位置 - 可视高度的一半 + 半行，让目标行落在视口中央；滚不动时钳到 0
        el.scrollTop = Math.max(0, 10 + (line - 1) * LINE_HEIGHT - (el.clientHeight - LINE_HEIGHT) / 2);
        if (gutterRef.current) gutterRef.current.scrollTop = el.scrollTop;
        if (layerRef.current) layerRef.current.scrollTop = el.scrollTop;
      };
      jumpRef.current = jumpTo;
      // 从诊断跳转进来：选中那一行
      useEffect(() => { if (target.jumpLine) jumpTo(target.jumpLine); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- 只在打开时跑

      // 行号槽只在行数或标记变化时重建：几千行的脚本敲字不该每个键重画几千个 div
      const gutter = useMemo(() => React.createElement(LineGutter, { lines: lineCount, marks, current: cursorLine + 1, gutterRef, onJump: (n) => jumpRef.current(n) }), [lineCount, marksKey, cursorLine]); // eslint-disable-line react-hooks/exhaustive-deps -- marks 由 marksKey 代表

      /** 快捷插入：改内容后把光标放到插入文本末尾并保持焦点；等一帧让受控 textarea 先拿到新值，再同步一次光标行给舞台。 */
      const applyInsertion = ({ content, caret }) => {
        setTarget((cur) => (cur ? { ...cur, content } : cur));
        requestAnimationFrame(() => {
          const el = ref.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(caret, caret);
          setCursorLine(content.slice(0, caret).split('\n').length - 1);
        });
      };
      /** 插入点：textarea 里最近的选区；从没聚焦过就追加到文末。 */
      const selection = () => {
        const el = ref.current;
        if (el && (everFocused.current || el.selectionStart !== el.selectionEnd)) return [el.selectionStart, el.selectionEnd];
        return [target.content.length, target.content.length];
      };
      const others = scenes.filter((scene) => scene !== target.scene);
      // 资源列表里的文件已是相对各自目录的路径（anon.png / hero/smile.png）；WebGAL 指令内容也相对目录，直接写它，不加 figure/ bgm/ 前缀
      const menus = [
        { key: 'background', label: t.background, items: (assets.background ?? []).map((f) => ({ value: f, label: f })), statement: (f) => `changeBg:${f} -next;` },
        { key: 'figure', label: t.figure, items: (assets.figure ?? []).map((f) => ({ value: f, label: f })), statement: (f) => `changeFigure:${f} -left;` },
        { key: 'bgm', label: t.bgm, items: (assets.bgm ?? []).map((f) => ({ value: f, label: f })), statement: (f) => `bgm:${f};` },
        { key: 'vocal', label: t.vocal, items: (assets.vocal ?? []).map((f) => ({ value: f, label: f })), voice: true },
        { key: 'branch', label: t.branch, items: others.map((scene, index) => ({ value: scene, index, label: `${sceneLabel(scene)} · ${scene}` })), choose: true },
      ];
      const pick = (menu, item) => {
        const [start, end] = selection();
        if (menu.voice) return applyInsertion(appendVoice(target.content, start, end, item.value));
        if (menu.choose) {
          // 第一个去向是选中的场景，第二个去向顺延取列表里的下一个；选项文字用章节标题，用户按需改
          const next = others[(item.index + 1) % others.length];
          const option = (scene) => `${chooseLabel(sceneLabel(scene) || t.option)}:${scene}`;
          return applyInsertion(insertStatement(target.content, start, end, others.length > 1 ? `choose:${option(item.value)}|${option(next)};` : `choose:${option(item.value)};`));
        }
        applyInsertion(insertStatement(target.content, start, end, menu.statement(item.value)));
      };
      /** 步进：把光标移到 target 行首并同步滚动（上下方向键浏览时 textarea 自己也会滚，这里只管点按钮的情况）。 */
      const stepTo = (line) => {
        const el = ref.current;
        if (!el) return;
        const lines = target.content.split('\n');
        const next = Math.max(0, Math.min(line, lines.length - 1));
        const start = lines.slice(0, next).reduce((n, l) => n + l.length + 1, 0);
        el.focus();
        el.setSelectionRange(start, start);
        setCursorLine(next);
        el.scrollTop = Math.max(0, (next - 3) * LINE_HEIGHT);
      };

      const sceneOptions = scenes.includes(target.scene) ? scenes : [target.scene, ...scenes];
      /** 切换场景：有未保存修改先确认；取消时把下拉拨回当前文件（非受控 select，要手动复位）。 */
      const switchScene = (e) => {
        const next = e.target.value;
        if (next === target.scene) return;
        if (isDirty && !window.confirm(t.unsaved)) { e.target.value = target.scene; return; }
        onSwitch(next);
      };
      const bar = React.createElement('div', { style: { ...BAR, flexWrap: 'wrap', rowGap: 6 } },
        React.createElement(IconButton, { label: t.back, onClick: () => { if (!isDirty || window.confirm(t.unsaved)) onClose(); } }, ICONS.back),
        React.createElement('select', { key: target.scene, defaultValue: target.scene, 'aria-label': t.scriptEditor, title: target.scene, onChange: switchScene,
          style: { ...style.field, width: 'auto', maxWidth: 200, minWidth: 0, flex: '0 1 auto', padding: '3px 6px', fontWeight: 600 } },
          sceneOptions.map((scene) => React.createElement('option', { key: scene, value: scene }, scene))),
        React.createElement(IconButton, { label: t.help, onClick: () => setHelpOpen((v) => !v) }, ICONS.help),
        React.createElement(IconButton, { label: stageOn ? t.hideStage : t.showStage, onClick: () => setStageManual(!stageOn) }, ICONS.stage),
        React.createElement(LintPill, { errors, warnings, t, words: true, expanded: showDiag && mine.length > 0, onClick: () => setShowDiag((v) => !v) }),
        React.createElement('span', { style: { flex: 1 } }),
        preview
          ? React.createElement('a', { href: preview, target: '_blank', rel: 'noopener noreferrer', title: [previewRuntime && `WebGAL ${previewRuntime}`, preview, t.openPreview].filter(Boolean).join(' · '), style: LINK_BUTTON }, ICONS.play, ' ', t.preview)
          : React.createElement(Button, { title: t.startPreview, disabled: busy, onClick: onStartPreview }, ICONS.play, ' ', t.preview),
        React.createElement(Button, { primary: true, disabled: busy || !isDirty, title: `${t.save} · Ctrl+S${isDirty ? ` · ${t.unsaved}` : ''}`, onClick: () => onSave(false) },
          isDirty && React.createElement('span', { 'aria-hidden': true, style: { width: 6, height: 6, borderRadius: '50%', background: T.onColor, flex: 'none' } }), t.save),
        helpOpen && React.createElement('div', { role: 'dialog', 'aria-label': t.help,
          style: { position: 'absolute', top: '100%', left: 12, right: 12, zIndex: 3, marginTop: 4, padding: '4px 10px', background: T.card, border: `1px solid ${T.border}`, borderRadius: 10, boxShadow: POPOVER_SHADOW } },
          t.helpLines().map(([code, desc]) => React.createElement('div', { key: code, style: { padding: '5px 0', borderBottom: `1px solid ${T.border}` } },
            React.createElement('code', { style: { display: 'block', fontFamily: MONO, fontSize: 11, color: T.accent, overflowWrap: 'anywhere' } }, code),
            React.createElement('div', { style: { fontSize: 11, color: T.label2, marginTop: 1 } }, desc)))));
      // 编辑区：行号槽 + （着色层 + 透明 textarea 叠放）。textarea 关软换行（wrap=off / white-space: pre），每条逻辑行严格 1 行高，
      // 行号、着色层、当前行高亮三者与文本 1:1 对齐；三者的 scrollTop 都跟 textarea 同步。
      // 横向溢出：white-space: pre 的长行会把 flex 子项的 min-content 撑宽，所以编辑区根、左右两栏、编辑器滚动包装层全部
      // min-width: 0 + overflow: hidden——长行只在 textarea / 着色层内部横向滚动，绝不撑宽外层。
      // 右内边距 16px：长行横向滚到底时不贴右边框（EDITOR_PAD 同时给 textarea 与着色层）。
      const PAD = EDITOR_PAD;
      const chooseOrJump = {
        onChoose: (choice) => {
          // 目标是本文件内的 label:行 → 光标跳过去；是别的 .txt → 切场景（有未保存修改先确认）
          if (!choice.target) return;
          const labelLine = target.content.split('\n').findIndex((l) => l.trim().startsWith('label:') && l.trim().slice(6).replace(/;.*$/, '').trim() === choice.target);
          if (labelLine >= 0) jumpTo(labelLine + 1); else onSwitch(choice.target);
        },
        onJump: (scene) => onSwitch(scene),
      };
      // 编辑面：聚焦时用 1px 细边框高亮（textarea 自身 outline 关掉）
      const editorBody = React.createElement('div', { style: { display: 'flex', flex: '1 1 auto', minWidth: 0, minHeight: 180, overflow: 'hidden', borderRadius: '0 8px 8px 0', boxShadow: focused ? `inset 0 0 0 1px ${T.accent}` : undefined } },
        gutter,
        React.createElement('div', { style: { position: 'relative', flex: '1 1 0', minWidth: 0, minHeight: 0, overflow: 'hidden' } },
          React.createElement(HighlightLayer, { text: target.content, current: cursorLine, currentColor: T.currentLine, layerRef }),
          React.createElement('textarea', { ref, spellCheck: false, wrap: 'off', 'aria-label': target.scene,
            style: { ...style.textarea, position: 'absolute', inset: 0, width: '100%', height: '100%', padding: PAD, borderRadius: '0 8px 8px 0', ...EDITOR_TEXT, resize: 'none', overflow: 'auto', whiteSpace: 'pre', minWidth: 0, maxWidth: '100%', scrollbarGutter: 'stable',
              // 文字透明：看到的是底下着色层；背景透明让当前行高亮透出来；caret 保持可见
              background: 'transparent', color: 'transparent', caretColor: T.label1, WebkitTextFillColor: 'transparent', outline: 'none' },
            value: target.content,
            onFocus: () => { everFocused.current = true; setFocused(true); syncCursor(); },
            onBlur: () => setFocused(false),
            onChange: (e) => { setTarget((cur) => ({ ...cur, content: e.target.value })); },
            onClick: syncCursor, onKeyUp: syncCursor, onSelect: syncCursor,
            onScroll: (e) => {
              const top = e.currentTarget.scrollTop;
              const left = e.currentTarget.scrollLeft;
              if (gutterRef.current) gutterRef.current.scrollTop = top;
              if (layerRef.current) { layerRef.current.scrollTop = top; layerRef.current.scrollLeft = left; }
            },
            onKeyDown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (isDirty && !busy) onSave(false); } } })));
      // 分隔条：上下拖动实时调预览卡高度（160~560），双击恢复宽度默认（宽 300 / 窄 220）
      const splitter = React.createElement('div', { role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': t.dragPreview, title: t.dragPreview, tabIndex: -1,
        onDoubleClick: () => setPreviewH(null),
        onMouseDown: (e) => {
          e.preventDefault();
          const startY = e.clientY;
          const startH = previewRef.current?.getBoundingClientRect().height ?? previewHeight;
          const onMove = (ev) => setPreviewH(Math.max(160, Math.min(560, startH + ev.clientY - startY)));
          const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
          window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
        },
        style: { flex: 'none', height: 8, cursor: 'row-resize', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'none' } },
        React.createElement('span', { style: { width: 36, height: 3, borderRadius: 2, background: T.border } }));
      // 统一上下两张卡片：上方预览卡（卡片底色 + 剧场衬底，高度由分隔条控制），下方编辑器卡占剩余高度并保留自己的双向滚动。
      // 剧场是 flex 列：舞台占位（flex:1 + min-height:0，尺寸容器）吃掉控制条之外的全部高度，步进条 / 资源胶囊 flex-shrink:0——
      // 16:9 舞台只在剩余空间里等比缩放，无论怎么拖分隔条，底部控制条都完整可见、绝不溢出底边。
      const editor = React.createElement('div', { style: { display: 'flex', flexDirection: 'column', flex: '1 1 0', minWidth: 0, minHeight: 0, gap: 4 } },
        stageOn && React.createElement('div', { ref: previewRef, style: { flex: 'none', height: previewHeight, display: 'flex', flexDirection: 'column', padding: 10, borderRadius: 12, background: T.card, boxShadow: `0 0 0 1px ${T.border}`, minWidth: 0, overflow: 'hidden' } },
          React.createElement('div', { style: { flex: '1 1 auto', minHeight: 0, borderRadius: 8, padding: 6, background: T.theatre, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 0, overflow: 'hidden' } },
            React.createElement(StagePanel, { t, stage, baseUrl: preview, assets, mtimes,
              onStep: (delta) => stepTo(cursorLine + delta),
              onPlay: () => (onPlayFrom ? onPlayFrom(target.scene, stage.line) : onStartPreview()),
              ...chooseOrJump }))),
        stageOn && splitter,
        React.createElement('div', { style: { display: 'flex', flex: '1 1 0', minWidth: 0, minHeight: 220, overflow: 'hidden' } }, editorBody));

      // 工作区：上下卡片结构整体可纵向滚动（窗口较矮时下方编辑器不被压扁；预览卡随之滚走，编辑器卡内部自己滚），顶栏吸顶仍在。
      return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', flex: '0 0 auto', minHeight: '100%', minWidth: 0, overflowX: 'hidden', overflowY: 'auto', width: '100%', maxWidth: '100%', boxSizing: 'border-box' } },
        bar,
        React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, flex: 'none' } },
          // 顶部插入条：全尺寸始终显示完整 5 个按钮
          menus.map((menu) => React.createElement(InsertMenu, { key: menu.key, t, label: menu.label, title: `${t.insert} · ${menu.label}`, items: menu.items, disabled: busy,
            empty: menu.choose ? t.noScenes : t.noFiles(menu.key), onPick: (item) => pick(menu, item) }))),
        target.conflict && React.createElement('div', { role: 'alert', style: { flex: 'none', margin: '8px 0 0', padding: '8px 10px', borderRadius: 10, fontSize: 12, lineHeight: 1.5, border: `1px solid ${T.danger}`, background: T.card, color: T.danger } },
          React.createElement('div', { style: { fontWeight: 600 } }, t.conflictTitle),
          React.createElement('div', { style: { color: T.label2 } }, t.conflictBody),
          React.createElement('div', { style: { ...style.row, marginTop: 6 } },
            React.createElement(Button, { onClick: onReload }, t.reloadDiscard),
            React.createElement(Button, { primary: true, disabled: busy, onClick: () => onSave(true) }, t.overwriteAnyway))),
        React.createElement(ErrorBanner, { notice, t, onDismiss }),
        editor,
        mine.length > 0 && showDiag && React.createElement('div', { style: { flex: 'none', maxHeight: 160, overflowY: 'auto', marginTop: 8, padding: '6px 10px', border: `1px solid ${T.border}`, borderRadius: 10, background: T.card } },
          React.createElement('div', { style: { ...style.row, marginBottom: 4 } },
            React.createElement('span', { style: { flex: 1, ...style.cardTitle } }, `${t.diagnostics} · ${target.scene}`),
            React.createElement(IconButton, { label: t.collapse, onClick: () => setShowDiag(false) }, ICONS.up)),
          mine.map((d, i) => React.createElement(Diagnostic, { key: i, d, t, onOpen: (diag) => jumpTo(diag.line) }))));
    }

    /** 舞台角落 / 状态条用的深色胶囊：rgba(15,23,42,.72) 底 + 浅白字，压在亮背景上也看得清。 */
    const PILL_DARK = { padding: '1px 7px', borderRadius: 999, background: 'rgba(15, 23, 42, 0.72)', color: 'rgba(255, 255, 255, 0.92)', fontSize: 10, lineHeight: '16px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 };
    /** 对话框里的角色名胶囊：固定的浅色底 + 深色字（舞台是不随主题变化的深色剧场）。 */
    const SPEAKER_PILL = { alignSelf: 'flex-start', padding: '0 7px', borderRadius: 999, background: 'rgba(248, 250, 252, 0.94)', color: '#0F172A', boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.08)', fontSize: 11, fontWeight: 600, lineHeight: '16px' };
    const slotName = { left: '左', center: '中', right: '右' };

    /**
     * 光标跟随舞台（纯 HTML/CSS，16:9，不嵌 iframe）。stage 是 deriveStageState 的结果；assetUrl 复用总览资源区同一套 URL 拼接。
     * 防闪烁：背景 / 立绘的 <img> 用固定槽位 key（bg / 立绘的 id），换图时 React 只换 src，不卸载重挂载。
     * 缺图：文件不在 assets 列表里（或预览没跑）时显示轻量占位标签，不出现浏览器破图图标。
     * 下方：步进条（‹ 上一行 / 下一行 › / ▶ 从此幕试玩）与生效资源状态条（BG / 左 / 中 / 右 / BGM 胶囊）。
     */
    function StagePanel({ t, stage, baseUrl, assets, mtimes, onChoose, onJump, onStep, onPlay }) {
      const resolve = (rel) => {
        if (!rel || !baseUrl) return null;
        const [dir, ...rest] = rel.split('/');
        const name = rest.join('/');
        return assets[dir]?.includes(name) ? assetUrl(baseUrl, rel, mtimes?.[rel]) : null;
      };
      const bg = resolve(stage.background);
      const slots = { left: null, center: null, right: null };
      for (const [key, fig] of Object.entries(stage.figures)) {
        const url = resolve(fig.file);
        slots[fig.slot] = { key, url, file: fig.file };
      }
      const hasText = stage.text !== undefined;
      const overlay = stage.choices ? 'choose' : stage.introLines ? 'intro' : stage.nextScene ? 'jump' : null;
      const figureEntries = Object.values(stage.figures);
      // 舞台占位：flex:1 + min-height:0 的尺寸容器（container-type:size），舞台 .wg-stage-frame 用容器单位取
      // min(可用宽度, 剩余高度 × 16/9)——永远 16:9、永远在控制条上方；舞台本体是固定的深色剧场，不随主题变化
      const frame = React.createElement('div', { style: { flex: '1 1 0', minHeight: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', containerType: 'size', overflow: 'hidden' } },
        React.createElement('div', { role: 'img', 'aria-label': t.stageLabel(stage.line), className: 'wg-stage-frame',
          style: { position: 'relative', aspectRatio: '16 / 9', borderRadius: 8, overflow: 'hidden', background: '#111722', flex: 'none' } },
          // 背景层：固定 key=bg，URL 变化只换 src
          bg && React.createElement('img', { key: 'bg', src: bg, alt: '', style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } }),
          !bg && React.createElement('div', { key: 'bg-empty', style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'rgba(255,255,255,0.25)', fontSize: 11 } }, stage.background ? t.missingAsset(stage.background) : t.noBackground),
          // 立绘层：三槽位底部对齐，key 用立绘 id（没有 id 时就是槽位名）
          ...['left', 'center', 'right'].map((slot) => {
            const fig = slots[slot];
            if (!fig) return null;
            const pos = slot === 'left' ? { left: '4%' } : slot === 'right' ? { right: '4%' } : { left: '50%', transform: 'translateX(-50%)' };
            return React.createElement('div', { key: `slot-${slot}`, style: { position: 'absolute', bottom: 0, height: '92%', aspectRatio: '3 / 4', maxWidth: '34%', ...pos, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' } },
              fig.url
                ? React.createElement('img', { key: fig.key, src: fig.url, alt: fig.file, style: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', objectPosition: 'bottom', filter: 'drop-shadow(0 2px 6px rgba(0,0,0,.45))' } })
                : React.createElement('span', { style: { ...PILL_DARK, maxWidth: '100%', fontSize: 10 } }, t.missingAsset(fig.file)));
          }),
          // 角落微标：行号 + BGM，深色胶囊
          React.createElement('div', { style: { position: 'absolute', top: 6, left: 8, display: 'flex', gap: 4, alignItems: 'center' } },
            React.createElement('span', { style: { ...PILL_DARK, fontFamily: MONO } }, `L${stage.line}`),
            stage.bgm && React.createElement('span', { style: PILL_DARK, title: stage.bgm }, `♪ ${stage.bgm.split('/').pop()}`)),
          // 前景层
          overlay === 'choose' && React.createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, background: 'rgba(0,0,0,.35)' } },
            stage.choices.map((choice, i) => React.createElement('button', { key: i, type: 'button', title: choice.target ? t.jumpTo(choice.target) : t.noTarget, disabled: !choice.target,
              onClick: () => onChoose(choice), style: { minWidth: '46%', maxWidth: '80%', padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,.5)', background: 'rgba(20,24,36,.85)', color: '#fff', font: 'inherit', fontSize: 12, cursor: choice.target ? 'pointer' : 'default', textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              choice.text || choice.target))),
          overlay === 'intro' && React.createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.78)', color: '#eee', fontSize: 13, lineHeight: 1.8, textAlign: 'center', padding: '6%' } },
            React.createElement('div', null, stage.introLines.map((l, i) => React.createElement('div', { key: i }, l)))),
          overlay === 'jump' && React.createElement('div', { style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.35)' } },
            React.createElement('button', { type: 'button', onClick: () => onJump(stage.nextScene), title: t.jumpTo(stage.nextScene),
              style: { padding: '6px 12px', borderRadius: 999, border: '1px solid rgba(255,255,255,.5)', background: 'rgba(20,24,36,.85)', color: '#fff', font: 'inherit', fontSize: 12, cursor: 'pointer' } }, `→ ${stage.nextScene}`)),
          hasText && React.createElement('div', { style: { position: 'absolute', left: '3%', right: '3%', bottom: '4%', padding: '8px 10px', borderRadius: 8, background: 'rgba(10,12,20,.72)', color: '#f5f5f5', fontSize: 12, lineHeight: 1.5, display: 'flex', flexDirection: 'column', gap: 3 } },
            // 角色名胶囊锁定配对色（浅色胶囊 + 显式深字），不跟主题变量走——舞台是固定的深色剧场，主题的「主色底 + 反色字」在深色下会白底白字
            stage.speaker && React.createElement('span', { style: { ...SPEAKER_PILL } }, stage.speaker),
            React.createElement('span', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '3.1em', overflow: 'hidden' } }, stage.text))));
      const stepBar = onStep && React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flex: 'none' } },
        React.createElement(IconButton, { label: t.prevLine, onClick: () => onStep(-1) }, ICONS.back),
        React.createElement(IconButton, { label: t.nextLine, onClick: () => onStep(1) }, ICONS.forward),
        onPlay && React.createElement(Button, { title: t.playFromLine(stage.line), onClick: onPlay, style: { flex: 1 } }, ICONS.play, ' ', t.playFromLineLabel));
      const pills = React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 4, fontSize: 11, flex: 'none' } },
        React.createElement('span', { style: { ...PILL_SOFT, color: stage.background ? T.label1 : T.label3 } }, `BG ${stage.background ? stage.background.split('/').pop() : t.noBackground}`),
        ...figureEntries.map((f) => React.createElement('span', { key: `${f.slot}:${f.file}`, style: PILL_SOFT, title: f.file }, `${slotName[f.slot] ?? f.slot} ${f.file.split('/').pop()}`)),
        stage.bgm && React.createElement('span', { style: PILL_SOFT }, `BGM ${stage.bgm.split('/').pop()}`));
      // 预览卡内部：舞台按可用高度反向定尺寸（height: 100% + 16:9 + max-width: 100%，横向居中），
      // 步进条与资源胶囊在舞台正下方居中、与舞台同宽（宽度跟随舞台的实际尺寸）
      return React.createElement(React.Fragment, null, frame, stepBar, pills);
    }

    /** 状态条的浅灰圆角胶囊（无硬边框）。 */
    const PILL_SOFT = { padding: '1px 8px', borderRadius: 999, background: T.row, color: T.label1, fontSize: 11, lineHeight: '16px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 180 };

// New story-graph block for client.js (LR route canvas). Spliced in by .tools/splice-graph2.mjs.
    /**
     * 分支图画布的固定设计值，按明 / 暗各一份：像一张印出来的蓝图，浅色是白卡片 + 深灰字，深色是近黑点阵 + 浅灰字；
     * 路线色由 Host 下发（同一套沉稳色板在两种底色上都可辨）。SVG 属性里放不了 var()，所以按 readTheme 的结果选表。
     */
    const GRAPH_COLORS = {
      light: { canvas: '#F8FAFC', dot: '#CBD5E1', card: '#FFFFFF', border: '#E2E8F0', title: '#1E293B', sub: '#94A3B8', pill: '#F1F5F9', pillText: '#475569', trunk: '#475569', shadow: '#0F172A', backdrop: 'rgba(15, 23, 42, 0.6)', accent: '#0F1115', warn: '#D97706', danger: '#DC2626' },
      dark: { canvas: '#0F1115', dot: '#2B3140', card: '#1B1E25', border: '#30363F', title: '#E5E9F0', sub: '#7C8596', pill: '#262B33', pillText: '#A8B1C0', trunk: '#475569', shadow: '#000000', backdrop: 'rgba(0, 0, 0, 0.7)', accent: '#F9FAFB', warn: '#F59E0B', danger: '#F25A5A' },
    };
    const graphPalette = (dark) => GRAPH_COLORS[dark ? 'dark' : 'light'];
    const graphDots = (P) => ({ background: `radial-gradient(${P.dot} 0.8px, transparent 0.9px) 0 0 / 12px 12px ${P.canvas}` });
    const GRAPH_HEIGHT = 280;
    const DRAG_THRESHOLD = 6;
    const ZOOM_MIN = 0.2;
    const ZOOM_MAX = 3;
    const clampZoom = (scale) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));

    /** 适应画布：整体放进视口并居中，但绝不放大超过 1:1（小图就按原尺寸居中）。 */
    function fitView(width, height, vw, vh, margin = 12) {
      const scale = clampZoom(Math.min(1, (vw - margin * 2) / width, (vh - margin * 2) / height));
      return { scale, x: (vw - width * scale) / 2, y: (vh - height * scale) / 2 };
    }
    /** 以视口里的某点为中心缩放（该点在缩放前后不动）。 */
    function zoomView(view, factor, mx, my) {
      const scale = clampZoom(view.scale * factor);
      return { scale, x: mx - (mx - view.x) * (scale / view.scale), y: my - (my - view.y) * (scale / view.scale) };
    }
    /** 聚焦一个点：居中显示，比例至少 1:1（搜索定位时别停在看不清的缩略图上）。 */
    function focusView(view, cx, cy, vw, vh) {
      const scale = Math.max(view.scale, 1);
      return { scale, x: vw / 2 - cx * scale, y: vh / 2 - cy * scale };
    }

    /**
     * 整线溯源：沿 parents 回溯全部祖先、沿 children 下探全部后代（都不含自身），排序后返回。
     * 与 Host 的 src/story_graph.js 的 traceLine 逐字等价（test 做一致性比对）——浏览器半侧不能 import 宿主 ESM。
     */
    function traceLine(graph, id) {
      const byId = new Map(graph.nodes.map((n) => [n.id, n]));
      const walk = (field) => {
        const seen = new Set();
        const queue = [...(byId.get(id)?.[field] ?? [])];
        while (queue.length > 0) {
          const current = queue.shift();
          if (seen.has(current)) continue;
          seen.add(current);
          queue.push(...(byId.get(current)?.[field] ?? []));
        }
        seen.delete(id);
        return [...seen].sort();
      };
      return { ancestors: walk('parents'), descendants: walk('children') };
    }

    /**
     * 连线的 SVG 路径：两点 = 水平三次贝塞尔（源右中 → 目标左中，控制点在中线两侧）；四点 = 三段，两个控制段仍是水平切线
     * （在列间空隙里上下过渡），中间一段是横穿走廊的直线。与 src/story_graph.js 的 edgePath 逐字等价（curve = GAP_X / 2）。
     */
    function edgePath(points, curve = 48, bend = 40) {
      const [p0, p1, p2, p3] = points;
      if (points.length === 2) return `M${p0.x},${p0.y} C${p0.x + curve},${p0.y} ${p1.x - curve},${p1.y} ${p1.x},${p1.y}`;
      return `M${p0.x},${p0.y} C${p0.x + bend},${p0.y} ${p1.x - bend},${p1.y} ${p1.x},${p1.y} L${p2.x},${p2.y} C${p2.x + bend},${p2.y} ${p3.x - bend},${p3.y} ${p3.x},${p3.y}`;
    }

    /** 边标签胶囊的位置：两点取贝塞尔中点，四点取中间横段的中点（都在卡片之外的空隙里）。与 Host 同名函数等价。 */
    function labelPoint(points) {
      const [p0, p1, p2] = points;
      return points.length === 2 ? { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 } : { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    }

    /**
     * 节点 / 连线的可见度。trace = 整条剧情线（hover 节点的祖先 + 自身 + 后代）：线上的节点全亮、两端都在线上的连线实色加粗（hot），
     * 其余降到 0.18。issuesOnly（「仅异常」）：缺失 / 孤立 / 有 Lint 问题的节点（issues = { 文件: { errors, warnings } }）与断链保持可见，
     * 其余降到 0.18。没有 hover 时连线默认微透（0.7）。
     */
    function graphVisibility(nodes, lanes, { trace = null, issuesOnly = false, issues = null } = {}) {
      const inLine = (id) => !trace || trace.nodes.has(id);
      const issueCount = (id) => { const i = issues?.[id]; return i ? i.errors + i.warnings : 0; };
      const abnormal = (n) => !n.exists || n.isOrphan || issueCount(n.id) > 0;
      const nodeOpacity = (n) => ((trace && !inLine(n.id)) || (issuesOnly && !abnormal(n)) ? 0.18 : 1);
      const hot = (lane) => !!trace && inLine(lane.from) && inLine(lane.to);
      const laneOpacity = (lane) => ((trace && !hot(lane)) || (issuesOnly && !lane.broken) ? 0.18 : hot(lane) ? 1 : 0.7);
      return {
        nodes: new Map(nodes.map((n) => [n.id, nodeOpacity(n)])),
        lanes: new Map(lanes.map((lane, i) => [i, laneOpacity(lane)])),
        hot: new Set(lanes.flatMap((lane, i) => (hot(lane) ? [i] : []))),
      };
    }

    /** 按字宽估算截断（CJK 全角 1em、其余 0.56em），返回 { text, width }：SVG 里没有 CSS 省略号，宽度要算出来给胶囊 / 徽标留位。 */
    function fitText(text, maxPx, fontSize) {
      const wide = /[\u3000-\u303f\uff01-\uff5e\u2014\u2018-\u201d\u2026]|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
      const widthOf = (s) => [...s].reduce((w, ch) => w + (wide.test(ch) ? 1 : 0.56) * fontSize, 0);
      let out = String(text ?? '');
      if (widthOf(out) <= maxPx) return { text: out, width: widthOf(out) };
      while (out.length > 0 && widthOf(`${out}…`) > maxPx) out = out.slice(0, -1);
      out = `${out}…`;
      return { text: out, width: widthOf(out) };
    }

    /**
     * 只读剧情分支图：左 → 右的路线轨道画布（原生 SVG，无图布局库）。图由 Host 的 buildStoryGraph 算好：节点带 x / y / 路线色 / 角色，
     * 连线带控制点（curve 相邻层贝塞尔 / route 跨层绕行 / loop 回边绕到图下方）。
     * 画布：固定高度（嵌入 280px，全屏 88vh）的点阵工程画布，拖拽平移、Ctrl + 滚轮缩放；首次「适应画布」对齐且不超过 1:1。
     * 节点固定 172×52：卡片 + 柔和阴影 + 左侧 3.5px 路线色条，12.5px 加粗标题（超长省略）+ 10.5px 等宽文件名（没有中文标题就单行），
     * 右上角微标 ▶ 入口 / ⑂ 分支 / ★ 终幕 / ⚠ 孤立（孤立琥珀虚线框、缺失灰虚线框）。连线 1.75px 继承路线色，默认微透；
     * choose 文案在曲线中段以白底胶囊显示；断链红色虚线。Hover 节点：整条剧情线高亮，其余降到 0.18，右上角浮出 ▶ 从此幕试玩。
     * 点节点进入脚本；点连线或胶囊跳到源文件的 choose: / changeScene: 行（复用引用跳转的 jumpToRef 链路）。
     * 节点副标题带行数，有 Lint 问题时行末给红 / 琥珀状态点（title 列计数），「仅异常」把它们一起留下。
     * 工具栏：搜索定位（Enter 下一个）、全部 / 仅异常、- / 100% / + / 适应画布、⤢ 全屏展开（Esc 关闭）、? 操作提示。
     * issues = { 文件: { errors, warnings } }，lines = { 文件: 行数 }，都来自快照。
     */
    function StoryGraph({ graph, t, onOpen, onJump, onPlay, issues, lines }) {
      const [full, setFull] = useState(false);
      if (!graph || graph.nodes.length === 0) return null;
      const open = (file) => { setFull(false); onOpen(file); };
      const jump = (site) => { setFull(false); onJump?.(site); };
      const canvas = (extra) => React.createElement(StoryGraphCanvas, { graph, t, issues, lines, onOpen: open, onJump: jump, onPlay, ...extra });
      return React.createElement(React.Fragment, null,
        canvas({ onFullscreen: () => setFull(true) }),
        full && React.createElement(GraphOverlay, { t, onClose: () => setFull(false) }, canvas({ onClose: () => setFull(false), height: '100%' })));
    }

    /** 全屏画布弹层：覆盖视口的遮罩 + 92vw × 88vh 的画布，Esc 或点遮罩关闭。 */
    function GraphOverlay({ t, onClose, children }) {
      const P = graphPalette(useDarkTheme().dark);
      useEffect(() => {
        if (typeof document === 'undefined') return;
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);
      return React.createElement('div', { role: 'dialog', 'aria-modal': true, 'aria-label': t.graphFullscreen, onClick: onClose, tabIndex: -1,
        style: { position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', background: P.backdrop } },
        React.createElement('div', { onClick: (e) => e.stopPropagation(), style: { width: '92vw', height: '88vh', display: 'flex', flexDirection: 'column', borderRadius: 14, overflow: 'hidden', boxShadow: '0 24px 64px rgba(15, 23, 42, 0.35)' } }, children));
    }

    let graphSeq = 0;
    /** 每个画布实例一组独立的 SVG 资源 id：嵌入画布与全屏弹层同时存在时，filter / marker 不会引用到对方（引用隐藏那份会让卡片整个消失）。 */
    function useGraphId() {
      const ref = useRef(null);
      if (ref.current === null) ref.current = `wg${(graphSeq += 1)}`;
      return ref.current;
    }
    /** 量尺寸 / 适应画布要在绘制前完成（否则第一帧是 1:1 的左上角再跳到居中）：服务端渲染没有布局，退回 useEffect。 */
    const useIsomorphicLayoutEffect = typeof document === 'undefined' ? useEffect : React.useLayoutEffect;

    function StoryGraphCanvas({ graph, t, onOpen, onJump, onPlay, issues, lines, onFullscreen, onClose, height = GRAPH_HEIGHT }) {
      const { nodes, width: W, height: H, nodeWidth: NW, nodeHeight: NH } = graph;
      const lanes = graph.lanes ?? [];
      const pad = graph.pad ?? 16;
      const uid = useGraphId();
      const [view, setView] = useState({ scale: 1, x: pad, y: pad });
      const [size, setSize] = useState({ w: 0, h: 0 });
      const [hover, setHover] = useState(null);
      const [hoverLane, setHoverLane] = useState(null);
      const [query, setQuery] = useState('');
      const [matchIndex, setMatchIndex] = useState(0);
      const [issuesOnly, setIssuesOnly] = useState(false);
      const [dragging, setDragging] = useState(false);
      // 画布配色随主题：SVG 属性里放不了 var()，按 readTheme 选表；切主题时 MutationObserver 触发重渲染
      const P = graphPalette(useDarkTheme().dark);
      const dots = graphDots(P);
      const viewportRef = useRef(null);
      const viewRef = useRef(view);
      viewRef.current = view;
      const dragRef = useRef(null);
      // moved：这次手势（从 pointerdown 到 pointerup）是否拖动过。拖动结束后的那个 pointerup / click 不激活节点；
      // 下一次 pointerdown 先清零，所以不存在「拖过一次之后节点永远点不开」的卡死态
      const movedRef = useRef(false);
      // interacted：用户拖过 / 缩过 / 定位过之后，视口尺寸变化不触发自动适应；layoutKey 变了（图真的变了）才重新接管
      const interactedRef = useRef(false);
      const layoutRef = useRef(null);
      // 量视口（ResizeObserver）：侧栏拖宽、窄 / 双栏切换、全屏弹层都会改变视口尺寸。只要用户没漫游过，每次尺寸变化都重新
      // 「适应画布」居中——页签在隐藏状态下挂载时量到的是 0，等它可见尺寸到了再算，始终按当前视口居中
      useIsomorphicLayoutEffect(() => {
        const el = viewportRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const measure = () => { const rect = el.getBoundingClientRect(); setSize({ w: rect.width, h: rect.height }); };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
      }, []);
      const layoutKey = `${nodes.length}/${lanes.length}/${W}x${H}`;
      useIsomorphicLayoutEffect(() => {
        if (size.w <= 0 || size.h <= 0) return;
        const relaid = layoutRef.current !== layoutKey;
        if (!relaid && interactedRef.current) return;
        layoutRef.current = layoutKey;
        interactedRef.current = false;
        setView(fitView(W, H, size.w, size.h));
      }, [size.w, size.h, layoutKey, W, H]);
      // Ctrl + 滚轮缩放（触控板双指捏合也走 ctrlKey）：React 的 onWheel 是被动监听、preventDefault 无效，必须原生非被动挂；普通滚轮不拦
      useEffect(() => {
        const el = viewportRef.current;
        if (!el) return;
        const onWheel = (e) => {
          if (!e.ctrlKey) return;
          e.preventDefault();
          interactedRef.current = true;
          const rect = el.getBoundingClientRect();
          setView((v) => zoomView(v, Math.exp(-e.deltaY * 0.0025), e.clientX - rect.left, e.clientY - rect.top));
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
      }, []);
      // 手势状态机：pointerdown → pending（只记起点，绝不更新 translate）→ 位移超过 6px 才进入 drag 并捕获指针。
      // 捕获只绑在常驻的视口容器（d.el = e.currentTarget）上，绝不绑在 e.target（▶ 按钮只在 hover 时存在，绑它会让释放永远找不到目标）。
      // 结束统一走 finishDrag：视口的 pointerup、window 上的 pointerup / mouseup / pointercancel / blur 都会调用它（预览 iframe 抢焦点、
      // 鼠标移出窗口松手时视口收不到 up），move 阶段发现主键已松开（buttons === 0）也自愈——不存在「松手后节点还粘着鼠标」的状态
      const releaseRef = useRef(null);
      useEffect(() => () => { releaseRef.current?.(); releaseRef.current = null; }, []);
      const releaseCapture = (id) => {
        const el = viewportRef.current;
        if (el && id !== undefined && el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
      };
      const finishDrag = (e) => {
        const d = dragRef.current;
        dragRef.current = null;
        setDragging(false);
        releaseCapture(d?.id ?? e?.pointerId);
        releaseRef.current?.();
        releaseRef.current = null;
        // movedRef 不在这里清：拖拽结束时的 pointerup 不该激活节点；下一次 pointerdown 会清零
      };
      const onPointerDown = (e) => {
        // 非左键、或落在标了 data-no-pan 的控件（节点上的 ▶）上：不开始手势
        if (e.button !== 0 || e.target?.closest?.('[data-no-pan="true"]')) return;
        movedRef.current = false;
        setDragging(false);
        dragRef.current = { x: e.clientX, y: e.clientY, ox: viewRef.current.x, oy: viewRef.current.y, moved: false, id: e.pointerId, el: e.currentTarget };
        // 按下时不捕获、不 preventDefault（捕获会把手势里的 click / pointerup 重定向到视口，节点就点不开了）；
        // 但 window 级的兜底监听现在就挂上，丢在窗口外的松手也能结束手势
        const end = (ev) => finishDrag(ev);
        const events = ['pointerup', 'mouseup', 'pointercancel', 'blur'];
        for (const type of events) window.addEventListener(type, end);
        releaseRef.current = () => { for (const type of events) window.removeEventListener(type, end); };
      };
      const onPointerMove = (e) => {
        const d = dragRef.current;
        if (!d) return;
        // 主键已经松开（up 事件丢在了 iframe / 窗口外）：立刻复位，绝不让 hover 移动变成幽灵拖拽
        if (e.buttons === 0) { finishDrag(e); return; }
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        // 6px 死区：没超过就还是点击 / pending，不更新 translate
        if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        if (!d.moved) { d.moved = true; movedRef.current = true; setDragging(true); interactedRef.current = true; d.el.setPointerCapture?.(d.id); }
        setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
      };
      const onPointerUp = finishDrag;
      const trace = useMemo(() => {
        if (!hover) return null;
        const line = traceLine(graph, hover);
        return { nodes: new Set([...line.ancestors, hover, ...line.descendants]) };
      }, [graph, hover]);
      const vis = graphVisibility(nodes, lanes, { trace, issuesOnly, issues });
      const findMatches = (value) => { const q = value.trim().toLowerCase(); return q ? nodes.filter((n) => n.file.toLowerCase().includes(q) || String(n.title).toLowerCase().includes(q)) : []; };
      const matches = findMatches(query);
      const matched = new Set(matches.map((n) => n.id));
      const centreOf = (n) => ({ x: n.x + NW / 2, y: n.y + NH / 2 });
      const focusNode = (n) => { if (n && size.w > 0) { interactedRef.current = true; const c = centreOf(n); setView((v) => focusView(v, c.x, c.y, size.w, size.h)); } };
      const focusMatch = (step) => {
        if (matches.length === 0) return;
        const next = (matchIndex + step + matches.length) % matches.length;
        setMatchIndex(next);
        focusNode(matches[next]);
      };
      const onQuery = (value) => { setQuery(value); setMatchIndex(0); focusNode(findMatches(value)[0]); };
      const zoomBy = (factor) => { interactedRef.current = true; setView((v) => zoomView(v, factor, size.w / 2, size.h / 2)); };
      // 「适应画布」把控制权交回自动适应：之后视口尺寸再变（拖侧栏、切双栏）会重新居中
      const fit = () => { interactedRef.current = false; setView(fitView(W, H, size.w, size.h)); };
      // 「100%」：实际大小并聚焦入口（没有入口就聚焦第一个节点），从起点开始漫游
      const actual = () => {
        interactedRef.current = true;
        const entry = nodes.find((n) => n.id === graph.start) ?? nodes[0];
        if (!entry || size.w <= 0) { setView({ scale: 1, x: (size.w - W) / 2, y: (size.h - H) / 2 }); return; }
        const c = centreOf(entry);
        setView({ scale: 1, x: size.w / 2 - c.x, y: size.h / 2 - c.y });
      };
      // 工具栏：搜索定位 + 匹配计数 | 全部 / 仅异常 | − 实际大小 + 适应画布 ⤢
      const tool = { height: 24, minWidth: 24, padding: '0 5px', borderRadius: 6, border: 'none', background: 'transparent', color: P.pillText, font: 'inherit', fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', whiteSpace: 'nowrap' };
      const segmented = (active, label, onClick) => React.createElement('button', { type: 'button', 'aria-pressed': active, title: label, onClick,
        style: { ...tool, borderRadius: 5, fontWeight: active ? 600 : 400, color: active ? P.title : P.pillText, background: active ? P.border : 'transparent' } }, label);
      const iconStyle = { color: P.pillText, height: 24, width: 24 };
      const toolbar = React.createElement('div', { 'data-graph': 'toolbar', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, padding: '6px 8px', borderBottom: `1px solid ${P.border}`, background: P.card } },
        React.createElement('input', { type: 'search', value: query, placeholder: t.graphSearch, 'aria-label': t.graphSearch, onChange: (e) => onQuery(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); focusMatch(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') onQuery(''); },
          style: { flex: '1 1 100px', minWidth: 72, width: 100, height: 24, boxSizing: 'border-box', padding: '0 8px', borderRadius: 6, border: `1px solid ${P.border}`, background: P.canvas, color: P.title, font: 'inherit', fontSize: 11, outline: 'none' } }),
        query.trim() && React.createElement('span', { style: { fontSize: 10, color: P.sub, minWidth: 28, textAlign: 'center', flex: 'none' } }, matches.length ? `${matchIndex + 1}/${matches.length}` : t.graphNoMatch),
        React.createElement('span', { style: { display: 'inline-flex', border: `1px solid ${P.border}`, borderRadius: 7, overflow: 'hidden', flex: 'none' } },
          segmented(!issuesOnly, t.graphAll, () => setIssuesOnly(false)), segmented(issuesOnly, t.graphIssues, () => setIssuesOnly(true))),
        React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 2, marginLeft: 'auto', flex: 'none' } },
          React.createElement(IconButton, { label: t.graphZoomOut, style: iconStyle, onClick: () => zoomBy(1 / 1.25) }, ICONS.minus),
          React.createElement('button', { type: 'button', title: t.graphZoomActual, onClick: actual, style: { ...tool, minWidth: 40 } }, `${Math.round(view.scale * 100)}%`),
          React.createElement(IconButton, { label: t.graphZoomIn, style: iconStyle, onClick: () => zoomBy(1.25) }, ICONS.plus),
          React.createElement(IconButton, { label: t.graphZoomFit, style: iconStyle, onClick: fit }, ICONS.fit),
          onFullscreen && React.createElement(IconButton, { label: t.graphFullscreen, style: iconStyle, onClick: onFullscreen }, ICONS.expand),
          onClose && React.createElement(IconButton, { label: t.graphFullscreenClose, style: iconStyle, onClick: onClose }, ICONS.close),
          // 操作提示收进 ? 的 tooltip，不占画布
          React.createElement(IconButton, { label: onClose ? `${t.graphHint} · ${t.graphFullscreenClose}` : t.graphHint, style: iconStyle }, ICONS.help)));
      // SVG：每种路线色一个箭头 marker；节点卡片的柔和一个 feDropShadow。状态色取 P 表（SVG 属性里用 hex，不依赖 var()）
      const colourOf = (lane) => (lane.broken ? P.danger : lane.color ?? P.trunk);
      const colours = [...new Set(lanes.map(colourOf))];
      const defs = React.createElement('defs', { key: 'defs' },
        React.createElement('filter', { id: `webgal-node-shadow-${uid}`, x: '-10%', y: '-20%', width: '120%', height: '150%' },
          React.createElement('feDropShadow', { dx: 0, dy: 1, stdDeviation: 1, floodColor: P.shadow, floodOpacity: 0.12 })),
        colours.map((color, i) => React.createElement('marker', { key: color, id: `webgal-arrow-${i}-${uid}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
          React.createElement('path', { d: 'M0 0L10 5L0 10z', fill: color }))));
      // 连线可点：跳到源文件里对应的 choose: / changeScene: 行（lane.scene / lane.sourceLine 由 Host 下发）。路径本体很细难点中，
      // 下面垫一条 12px 透明的命中线（pointer-events: stroke）；hover / 整线溯源时加粗实色，光标 pointer
      const laneJump = (lane) => ({ scene: lane.scene ?? lane.from, line: lane.sourceLine ?? null });
      const laneTitle = (lane) => `${lane.labels.join(' / ') || '→'}  (${lane.from} → ${lane.to}) · ${lane.sourceLine ? t.jumpTo(`${lane.from}:${lane.sourceLine}`) : t.openScene(lane.from)}`;
      const activate = (fn) => (e) => { if (e.button === 0 && !movedRef.current) fn(); };
      const lanePaths = lanes.map((lane, i) => {
        const color = colourOf(lane);
        const hot = vis.hot.has(i) || hoverLane === i;
        return React.createElement('g', { key: `lane-${i}`, 'data-from': lane.from, 'data-to': lane.to, role: 'link', tabIndex: 0, 'aria-label': laneTitle(lane),
          onPointerUp: activate(() => onJump(laneJump(lane))), onKeyDown: (e) => { if (e.key === 'Enter') onJump(laneJump(lane)); },
          onMouseEnter: () => setHoverLane(i), onMouseLeave: () => setHoverLane(null),
          style: { opacity: vis.lanes.get(i), transition: 'opacity .12s', cursor: 'pointer' } },
          React.createElement('path', { d: edgePath(lane.points), fill: 'none', stroke: color, strokeWidth: hot ? 2.5 : 1.75, strokeOpacity: hot ? 1 : 0.75, strokeDasharray: lane.broken ? '4 3' : undefined, markerEnd: `url(#webgal-arrow-${colours.indexOf(color)}-${uid})`, style: { pointerEvents: 'none' } }),
          React.createElement('path', { d: edgePath(lane.points), fill: 'none', stroke: 'transparent', strokeWidth: 12, style: { pointerEvents: 'stroke' } }),
          React.createElement('title', null, laneTitle(lane)));
      });
      // 标签胶囊：常驻的画在连线上、节点下——曲线上的按列间距截断（整段落在空隙里，不会被卡片盖住），
      // 绕行 / 回边的横段本来就在卡片外，给足宽度；hover 高亮时在线上再叠一枚完整文案（最上层）。胶囊本身也可点，跳到那一行
      const capsule = (key, at, text, ink, opacity, lane, index) => React.createElement('g', { key, role: 'link', tabIndex: 0, 'aria-label': laneTitle(lane),
        onPointerUp: (e) => { e.stopPropagation(); activate(() => onJump(laneJump(lane)))(e); }, onKeyDown: (e) => { if (e.key === 'Enter') { e.stopPropagation(); onJump(laneJump(lane)); } },
        onMouseEnter: () => setHoverLane(index), onMouseLeave: () => setHoverLane(null),
        style: { opacity, cursor: 'pointer' } },
        React.createElement('rect', { x: at.x - text.width / 2 - 6, y: at.y - 8, width: text.width + 12, height: 16, rx: 8, ry: 8, fill: P.card, stroke: hoverLane === index ? ink : P.border, strokeWidth: hoverLane === index ? 1.25 : 1 }),
        React.createElement('text', { x: at.x, y: at.y + 3.5, fontSize: 9.5, fontWeight: hoverLane === index ? 600 : 500, fill: ink, textAnchor: 'middle', style: { pointerEvents: 'none' } }, text.text));
      const labelled = lanes.flatMap((lane, index) => (lane.labels.length === 0 ? [] : [{ lane, index, at: labelPoint(lane.points), label: lane.labels[0], ink: colourOf(lane), hot: vis.hot.has(index), opacity: vis.lanes.get(index), roomy: lane.points.length === 4 }]));
      const capsules = labelled.map((c, i) => capsule(`label-${i}`, c.at, fitText(c.label, c.roomy ? 200 : (graph.gapX ?? 96) - 12, 9.5), c.ink, c.opacity < 0.5 ? c.opacity : 0.9, c.lane, c.index));
      const hotLabels = labelled.filter((c) => c.hot).map((c, i) => capsule(`hot-label-${i}`, c.at, fitText(c.label, 260, 9.5), c.ink, 1, c.lane, c.index));
      const BADGE_W = 40;
      // 节点：pointerup 激活（不依赖 click——宿主 / 拖拽捕获都可能改写 click 的目标），只要这次手势没有拖过（movedRef）就打开脚本；
      // hover 浮出 ▶ 从此幕试玩（替换右上角徽标的位置，stopPropagation）；副标题带行数，有 Lint 问题时在行末给红 / 琥珀状态点
      const cards = nodes.map((n) => {
        const colour = n.color ?? P.trunk;
        const hovered = hover === n.id;
        const badges = [
          ...(n.isOrphan ? [['⚠', t.graphOrphanShort, P.warn]] : []),
          ...(n.isBranch ? [['⑂', t.graphBranchShort, colour]] : []),
          ...(n.isStart ? [['▶', t.graphStartShort, colour]] : []),
          ...(n.isEnding ? [['★', t.graphEnding, P.pillText]] : []),
        ].slice(0, 2);
        const badgeWidth = badges.length * BADGE_W + (badges.length - 1) * 4;
        const issue = issues?.[n.id];
        const issueCount = issue ? issue.errors + issue.warnings : 0;
        const lineCount = lines?.[n.id];
        const count = lineCount === undefined ? '' : t.lines(lineCount);
        // 有中文标题才两行（标题 + 等宽文件名）；入口 / 终幕这类只有文件名的节点单行显示文件名，免得重复。行数轻量跟在文件名旁。
        // 单行时标题行（基线 y+31）与右上角徽标（y+5~18）不在同一高度，不必给徽标让位
        const titled = n.title !== n.file.replace(/\.txt$/i, '');
        const titleBudget = NW - 14 - 10 - 6 - (titled ? badgeWidth : 0);
        const title = fitText(titled ? n.title : n.file, titleBudget, 12.5);
        const sub = titled ? fitText(count ? `${n.file} · ${count}` : n.file, NW - 24 - (issueCount ? 12 : 0), 10.5) : null;
        const countText = !titled && count ? fitText(` · ${count}`, titleBudget - title.width, 10.5) : null;
        const active = matched.has(n.id) || hovered;
        const stroke = matched.has(n.id) ? P.accent : hovered ? colour : !n.exists ? P.sub : n.isOrphan ? P.warn : P.border;
        const px = n.x + NW - 16;
        const py = n.y + 12;
        // ▶ 是控件不是画布：按下 / 点击都不冒泡到视口（否则视口会记下一个永远收不到 pointerup 的 pending 手势），
        // data-no-pan 让视口的 onPointerDown 也直接忽略它
        const play = hovered && onPlay && n.exists && React.createElement('g', { key: 'play', role: 'button', tabIndex: -1, 'data-no-pan': 'true', 'aria-label': `${t.playFrom} · ${t.playFromLine(1)}`,
          onPointerDown: (e) => e.stopPropagation(), onMouseDown: (e) => e.stopPropagation(), onClick: (e) => e.stopPropagation(),
          onPointerUp: (e) => { e.stopPropagation(); activate(() => onPlay(n.file))(e); }, style: { cursor: 'pointer' } },
          React.createElement('title', null, `${t.playFrom} · ${t.playFromLine(1)}`),
          React.createElement('circle', { cx: px, cy: py, r: 8, fill: colour, stroke: P.card, strokeWidth: 1.5 }),
          React.createElement('path', { d: `M${px - 2.5},${py - 3.5} L${px + 4},${py} L${px - 2.5},${py + 3.5} Z`, fill: '#fff' }));
        return React.createElement('g', { key: n.id, role: 'button', tabIndex: 0, 'aria-label': t.openScene(n.file), 'data-node': n.file, 'data-role': n.role ?? '',
          onPointerUp: activate(() => onOpen(n.file)),
          onKeyDown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(n.file); } },
          onMouseEnter: () => setHover(n.id), onMouseLeave: () => setHover(null),
          style: { cursor: 'pointer', opacity: vis.nodes.get(n.id), transition: 'opacity .12s' } },
          React.createElement('title', null, `${n.title} · ${n.file}${lineCount !== undefined ? ` · ${count}` : ''}${issueCount ? ` · ${issue.errors} ${t.errors}, ${issue.warnings} ${t.warnings}` : ''}${n.isOrphan ? ` · ${t.graphOrphan}` : ''}${!n.exists ? ` · ${t.graphMissing}` : ''}`),
          React.createElement('rect', { x: n.x, y: n.y, width: NW, height: NH, rx: 10, ry: 10, fill: P.card, stroke, strokeWidth: active ? 1.5 : 1, strokeDasharray: !n.exists || n.isOrphan ? '4 3' : undefined, filter: `url(#webgal-node-shadow-${uid})` }),
          hovered && React.createElement('rect', { x: n.x - 2, y: n.y - 2, width: NW + 4, height: NH + 4, rx: 12, ry: 12, fill: 'none', stroke: colour, strokeOpacity: 0.22, strokeWidth: 3, style: { pointerEvents: 'none' } }),
          React.createElement('rect', { x: n.x + 1, y: n.y + 10, width: 3.5, height: NH - 20, rx: 1.75, ry: 1.75, fill: colour }),
          React.createElement('text', { x: n.x + 14, y: n.y + (titled ? 21 : 31), fontSize: 12.5, fontWeight: 700, fill: n.exists ? P.title : P.sub, style: { pointerEvents: 'none' } }, title.text),
          sub && React.createElement('text', { x: n.x + 14, y: n.y + 38, fontSize: 10.5, fill: P.sub, fontFamily: MONO, style: { pointerEvents: 'none' } }, sub.text),
          countText && React.createElement('text', { x: n.x + 14 + title.width, y: n.y + 31, fontSize: 10.5, fill: P.sub, fontFamily: MONO, style: { pointerEvents: 'none' } }, countText.text),
          issueCount > 0 && React.createElement('g', null,
            React.createElement('title', null, `${issue.errors} ${t.errors}, ${issue.warnings} ${t.warnings}`),
            React.createElement('circle', { cx: n.x + NW - 12, cy: n.y + (titled ? 34 : 42), r: 3.5, fill: issue.errors > 0 ? P.danger : P.warn, stroke: P.card, strokeWidth: 1 })),
          hovered ? play : badges.map(([glyph, label, ink], i) => {
            const bx = n.x + NW - 8 - badgeWidth + i * (BADGE_W + 4);
            return React.createElement('g', { key: label, style: { pointerEvents: 'none' } },
              React.createElement('rect', { x: bx, y: n.y + 5, width: BADGE_W, height: 13, rx: 6.5, ry: 6.5, fill: P.pill }),
              React.createElement('text', { x: bx + BADGE_W / 2, y: n.y + 15, fontSize: 9, fontWeight: 600, fill: ink, textAnchor: 'middle' }, `${glyph} ${label}`));
          }));
      });
      return React.createElement('div', { 'data-graph': 'canvas', style: { display: 'flex', flexDirection: 'column', height, minHeight: 0, margin: '0 0 8px', borderRadius: 12, border: `1px solid ${P.border}`, background: P.canvas, overflow: 'hidden' } },
        toolbar,
        React.createElement('div', { ref: viewportRef, 'data-graph': 'viewport', role: 'group', 'aria-label': t.graphLabel,
          onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp,
          // 点阵底纹的 background-position 跟随 <g> 的平移：拖动画布时网格和节点一起走，不再是「底图不动、节点在飘」
          style: { position: 'relative', flex: '1 1 auto', minHeight: 0, ...dots, backgroundPosition: `${view.x}px ${view.y}px`, cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', overflow: 'hidden' } },
          // SVG 本身铺满视口容器，平移 / 缩放只作用在内部 <g>：根 <svg> 的盒子（UA 默认 overflow:hidden）不会裁掉节点，
          // 画布边缘卡片的投影也不会被 svg 边界切掉
          React.createElement('svg', { width: '100%', height: '100%', style: { position: 'absolute', inset: 0, display: 'block', userSelect: 'none' } },
            React.createElement('g', { transform: `translate(${view.x} ${view.y}) scale(${view.scale})` }, defs, ...lanePaths, ...capsules, ...cards, ...hotLabels))));
    }

    /** 「清理未用」确认浮层：列出未引用的文件（分类 + 是否占位），默认全选可取消；确认后批量删除。点外面 / Esc 关闭。 */
    function CleanupPopover({ items, t, busy, onConfirm, onClose }) {
      const [picked, setPicked] = useState(() => new Set(items.map((i) => i.rel)));
      const ref = useRef(null);
      useEffect(() => {
        if (typeof document === 'undefined') return;
        const onDown = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
      }, [onClose]);
      const toggle = (rel) => setPicked((cur) => { const next = new Set(cur); if (next.has(rel)) next.delete(rel); else next.add(rel); return next; });
      return React.createElement('div', { ref, role: 'dialog', 'aria-label': t.cleanupTitle, onKeyDown: (e) => { if (e.key === 'Escape') onClose(); },
        style: { position: 'absolute', top: '100%', right: 0, zIndex: 3, marginTop: 4, width: 'min(320px, 90vw)', padding: 10, background: T.card, border: `1px solid ${T.border}`, borderRadius: 10, boxShadow: POPOVER_SHADOW } },
        React.createElement('div', { style: { fontWeight: 600, fontSize: 12 } }, t.cleanupTitle),
        React.createElement('div', { style: { fontSize: 11, color: T.label2, margin: '4px 0 8px', lineHeight: 1.5 } }, t.cleanupBody),
        items.length === 0
          ? React.createElement('div', { style: style.muted }, t.cleanupNone)
          : React.createElement('div', { style: { maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 } },
              items.map((item) => React.createElement('label', { key: item.rel, style: { display: 'flex', alignItems: 'center', gap: 6, padding: '3px 4px', borderRadius: 6, fontSize: 11, cursor: 'pointer', minWidth: 0 } },
                React.createElement('input', { type: 'checkbox', checked: picked.has(item.rel), onChange: () => toggle(item.rel), style: { flex: 'none' } }),
                React.createElement('span', { style: { color: T.label3, width: 64, flex: 'none' } }, item.kind),
                React.createElement('span', { style: { ...style.ellipsis, color: T.label1 } }, item.file),
                item.placeholder && Tag(t.placeholder, T.warn)))),
        React.createElement('div', { style: { ...style.row, marginTop: 8, justifyContent: 'flex-end' } },
          React.createElement(Button, { onClick: onClose }, t.cancel),
          React.createElement(Button, { primary: true, disabled: busy || picked.size === 0, onClick: () => onConfirm(items.filter((i) => picked.has(i.rel)).map((i) => i.rel)) }, t.cleanupConfirm(picked.size))));
    }

    function Panel({ sessionId, files, locale, commands, fileUpload, sidebarRight, useTabInfo, useProjection, useSession }) {
      const t = strings(locale);
      const [state, setState] = useState({ phase: 'loading' });
      const [updating, setUpdating] = useState(false);
      const [view, setView] = useState('overview');
      const [target, setTarget] = useState(null);
      const [outlineKey, setOutlineKey] = useState(0);
      const [notice, setNotice] = useState(null);
      const [busy, setBusy] = useState(false);
      const [frameKey, setFrameKey] = useState(0);
      const [width, setWidth] = useState(0);
      const [highlight, setHighlight] = useState(null); // 被分支胶囊 hover 指向的章节行
      const [outlineSeed, setOutlineSeed] = useState(null); // 「新建章节 / 添加人物」：大纲编辑器初始草稿追加一条并聚焦
      const [lightbox, setLightbox] = useState(null); // 大图预览：{ url, kind, name }
      const [cleanupOpen, setCleanupOpen] = useState(false); // 「清理未用」确认浮层
      const [graphOpen, setGraphOpen] = useState(null); // 剧情分支图折叠状态：null = 默认（节点 ≥ 2 展开）
      const rootRef = useRef(null);
      // 宿主框架注入的标准 props：useTabInfo() 返回当前页签记录（tab.actions.bindCommands 把刷新挂到 page.refresh 快捷键）；
      // useProjection / useSession 给出会话工作区坐标——与宿主侧栏文件页同一算法：远程执行主机的投影优先，
      // 否则 workingDirectory 投影，最后回退到会话摘要里的原始目录。workspaceFiles 的 RPC 以它为绝对坐标
      const tabInfo = useTabInfo?.();
      const bindCommands = tabInfo?.tab?.actions?.bindCommands;
      const tabVisible = tabInfo?.tab?.visible;
      const execHost = useProjection?.('workingDirectoryHost') ?? undefined;
      const projectedCwd = useProjection?.('workingDirectory');
      const sessionCwd = useSession?.((s) => s.cwd);
      const hostId = execHost?.id;
      const cwd = execHost?.cwd ?? (typeof projectedCwd === 'string' ? projectedCwd : sessionCwd);
      const bridge = createBridge({ sessionId, commands, fileUpload });
      // 主题兜底：把 readTheme 的结论写到根元素（data-wg-dark / data-wg-light），THEME_CSS 的变量表据此切换——宿主没给标记时靠
      // 背景亮度 / 媒体查询推断，宿主显式浅色时 data-wg-light 还能压掉 @media 兜底。只改 DOM 不进 state，组件全靠 CSS 变量取色。
      useEffect(() => {
        const el = rootRef.current;
        if (!el || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
        const apply = () => { const { dark } = readTheme(); el.toggleAttribute('data-wg-dark', dark); el.toggleAttribute('data-wg-light', !dark); };
        apply();
        const observer = new MutationObserver(apply);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ds-theme-source', 'data-theme', 'class', 'style'] });
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-theme', 'class', 'style'] });
        const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
        media?.addEventListener?.('change', apply);
        return () => { observer.disconnect(); media?.removeEventListener?.('change', apply); };
      }, []);

      const load = useCallback((quiet) => {
        if (quiet) setUpdating(true); else setState({ phase: 'loading' });
        return loadStatus(files, sessionId, cwd, hostId).then((r) => {
          setState(r);
          setUpdating(false);
        }, (e) => { setState({ error: e.message }); setUpdating(false); });
      }, [files, sessionId, cwd, hostId]);

      useEffect(() => {
        // 工作区坐标还没到（会话摘要未就绪）或根本没有：没有可搜索的根，保持当前状态，等坐标变化后这个 effect 重跑
        if (cwd === undefined || cwd === '') return;
        let alive = true;
        let revision = 0;
        const run = (quiet) => { const n = ++revision; load(quiet).then(() => { if (alive && n === revision) setUpdating(false); }); };
        run(false);
        // 订阅状态文件变化：Host 每次工具或面板写入后重写它，面板自动重读
        const stop = subscribeChanges(files, sessionId, locate(cwd, STATUS_FILE, hostId), () => { if (alive) run(true); });
        return () => { alive = false; stop(); };
      }, [load, files, sessionId, cwd, hostId]);

      // 量容器宽度：宽面板（弹出/全屏）时概览切左右两栏
      useEffect(() => {
        const el = rootRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        observer.observe(el);
        return () => observer.disconnect();
      }, []);

      // 页签重新可见时重读（后台时不更新），刷新命令绑定到宿主快捷键
      useEffect(() => { if (tabVisible) load(true); }, [tabVisible, load]);
      useEffect(() => { if (!bindCommands) return; return bindCommands({ refresh: () => load(true) }); }, [bindCommands, load]);

      // 冲突防护：编辑器打开时，快照里这个文件的指纹变了，说明 Agent 改过它。
      // 面板端没有改动 → 静默重读；面板端有未保存修改 → 亮冲突横幅，让用户选重新加载或仍然覆盖。
      const dir = state.path ? state.path.replace(/\/?\.webgal-status\.json$/, '').replace(/^\.\//, '') || '.' : null;
      const snapshotHash = view === 'script' && target ? state.status?.sceneHashes?.[target.scene] : undefined;
      useEffect(() => {
        if (snapshotHash === undefined || snapshotHash === target?.hash || snapshotHash === hashText(target?.content ?? '')) return;
        if (target.content !== target.saved) { setTarget((cur) => (cur ? { ...cur, conflict: true } : cur)); return; }
        let alive = true;
        readText(files, sessionId, locate(cwd, scenePath(dir, target.scene), hostId)).then((read) => {
          if (alive && !read.error) setTarget((cur) => (cur && cur.content === cur.saved ? { ...cur, content: read.value, saved: read.value, hash: hashText(read.value) } : cur));
        });
        return () => { alive = false; };
      }, [snapshotHash]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在快照指纹变化时跑

      /** 所有面板写入共用：busy 标记 + 失败进错误横幅；ignore 命中的错误由调用方自己处理（如冲突横幅）。 */
      const guarded = async (work, ignore) => {
        setBusy(true);
        try {
          await work();
        } catch (error) {
          if (!(ignore && ignore.test(error.message))) setNotice({ kind: 'error', text: error.message === 'no write channel' ? t.noChannel : describe(error) });
        } finally {
          setBusy(false);
        }
      };

      let content;
      if (state.phase === 'loading') {
        content = React.createElement('p', { style: { fontSize: 13, color: T.label2, padding: '12px 0', margin: 0 } }, t.loading);
      } else if (state.none) {
        content = React.createElement(CreateProject, { t, busy, create: (dirName, title) => guarded(async () => {
          await bridge.run({ a: 'init', dir: dirName, ...(title ? { title } : {}) });
          await load(true); // 状态文件刚被创建，不一定触发 watch，主动重读
        }) });
      } else if (state.error) {
        content = React.createElement('p', { style: { fontSize: 13, padding: '12px 0', margin: 0, color: T.danger } }, t.readFailed + state.error);
      } else {
        const s = state.status;
        const story = s.story ?? {};
        const characters = story.characters ?? [];
        const chapters = story.chapters ?? [];
        const summary = s.summary ?? { errors: 0, warnings: 0 };
        const errors = summary.errors;
        const warnings = summary.warnings;
        // 错误置顶，再按文件/行；只展示前 N 条，计数用 summary（Host 侧全量）
        const diagnostics = [...(s.diagnostics ?? [])].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
        const hidden = (s.diagnosticsTruncated ?? 0) + Math.max(0, diagnostics.length - MAX_SHOWN_DIAGNOSTICS);
        const assetFiles = (kind) => s.assets?.[kind] ?? [];
        const sceneSet = new Set(s.scenes ?? []);
        const chapterScenes = new Set(chapters.map((ch) => ch.scene || `${slug(ch.id)}.txt`));
        // 没登记到大纲的场景文件：单独一块，保证每个脚本都能点进去
        const otherScenes = (s.scenes ?? []).filter((scene) => !chapterScenes.has(scene));
        // 每个脚本的诊断计数（复用快照里的 lint 结果）：文件名旁的红 / 橙圆点
        const issues = {};
        for (const d of s.diagnostics ?? []) {
          const entry = (issues[d.file] ??= { errors: 0, warnings: 0 });
          if (d.severity === 'error') entry.errors += 1; else entry.warnings += 1;
        }
        const chapterTitle = (id) => chapters.find((c) => c.id === id)?.title || id;
        // 资源引用位置（快照 assetRefs：{ "<dir>/<file>": [{ scene, line }] }）。兼容纯计数形式：数字视为 n 处但无位置
        const assetRefs = Object.fromEntries(Object.entries(s.assetRefs ?? {}).map(([key, value]) => [key, Array.isArray(value) ? value : (typeof value === 'number' && value > 0 ? Array.from({ length: value }, () => ({ scene: null, line: null })) : [])]));
        const refCount = (rel) => assetRefs[rel]?.length ?? 0;
        // 未使用素材：有文件、0 处引用；「清理未用」按钮 / 确认浮层按分类列出，默认全选
        const unusedAssets = ASSET_KINDS.flatMap((kind) => assetFiles(kind).map((file) => ({ rel: `${kind}/${file}`, kind, file, placeholder: (s.assetSources ?? {})[`${kind}/${file}`] === 'placeholder' })).filter(({ rel }) => refCount(rel) === 0));
        const refSitesOf = (rel) => assetRefs[rel] ?? [];
        const assetDescriptions = s.assetDescriptions ?? {};
        /** 场景文件 → 人话标签（快捷插入分支时的选项文字）：登记在大纲里的用章节标题，否则用文件名。 */
        const sceneLabel = (scene) => chapters.find((c) => c.scene === scene)?.title || chapters.find((c) => (c.scene || `${slug(c.id)}.txt`) === scene)?.title || scene.replace(/\.txt$/i, '');
        const updated = s.updatedAt ? new Date(s.updatedAt) : null;

        /** 预览动作：命令返回时 Host 已重写状态文件，立刻重读——不等 watch 流，顶栏按钮才会同步切到「运行中」。
         *  start+scene：钉住开场场景（预览服务对 start.txt 的请求改回 changeScene），用于预览页还没打开时；jump：预览页已连上编辑器同步，
         *  直接推 preview.command.sync-scene，不重载画面、不改磁盘；line（1-based）透传成 sentenceId，直接停在那一行。面板只在需要重载时递增 frameKey。 */
        const runPreview = (action, scene, { reload = true, line = null } = {}) => guarded(async () => {
          await bridge.run({ a: 'preview', dir, action, ...(scene ? { scene } : {}), ...(line ? { line } : {}) });
          if (reload) setFrameKey((k) => k + 1);
          await load(true);
        });
        /** 从此幕试玩：预览页已连上 → jump（画面不动，line 给出时连 sentenceId 一起推）；没连上 → 钉住开场并重载画面。 */
        const playFrom = (scene, line = null) => (s.previewSync ? runPreview('jump', scene, { reload: false, line }) : runPreview('start', scene));
        /** 打开脚本编辑：已有文件读原文，没有的用模板；chapterId 记住“这个场景还没登记到大纲”。 */
        const openScript = (scene, { jumpLine, chapterId, title } = {}) => guarded(async () => {
          let text = t.template(title ?? scene);
          if (sceneSet.has(scene)) {
            const read = await readText(files, sessionId, locate(cwd, scenePath(dir, scene), hostId));
            if (read.error) throw new Error(read.error);
            text = read.value;
          }
          setTarget({ scene, content: text, saved: text, hash: hashText(text), conflict: false, jumpLine, chapterId: chapterId ?? null });
          setView('script');
        });
        const openChapter = (ch) => openScript(ch.scene || `${slug(ch.id)}.txt`, { chapterId: ch.scene ? null : ch.id, title: ch.title || ch.id });
        const CONFLICT = /^CONFLICT:/;
        /** force=false 带打开时记下的指纹，Host 发现文件变了就拒绝并转到冲突横幅；force=true 明知改了也要覆盖。 */
        const saveScript = (force) => guarded(async () => {
          if (!target) return;
          try {
            await bridge.run({ a: 'write', dir, scene: target.scene, content: target.content, ...(force ? {} : { expectedHash: target.hash }) });
            // 章节还没登记场景文件时，首次保存顺手补进大纲
            if (target.chapterId) await bridge.run({ a: 'story', dir, patch: { chapters: chapters.map((c) => (c.id === target.chapterId ? { ...c, scene: target.scene } : c)) } });
            setTarget((cur) => (cur ? { ...cur, saved: cur.content, hash: hashText(cur.content), conflict: false, chapterId: null } : cur));
            setFrameKey((k) => k + 1);
            await load(true);
          } catch (error) {
            if (CONFLICT.test(error.message)) setTarget((cur) => (cur ? { ...cur, conflict: true } : cur));
            throw error;
          }
        }, CONFLICT);
        const importAssets = (kind, fileList, replace) => guarded(async () => {
          const files = Array.from(fileList ?? []);
          if (files.length === 0) return;
          // 替换：第一个文件落到目标路径（Host 处理同名覆盖 / 换后缀并改写引用），其余文件按新增导入
          for (const [index, blob] of files.entries()) {
            const target = index === 0 ? replace : undefined;
            const text = await bridge.run({ a: 'asset', dir, kind, ...(target ? { replace: target } : {}) }, [blob]);
            // Host 不覆盖同名文件；用户确认后再提交一次覆盖。替换（replace）由 Host 强制覆盖，路径不变
            const kept = text.match(/^Kept existing game\/(\S+)/);
            if (kept && window.confirm(t.overwriteAsk(kept[1]))) await bridge.run({ a: 'asset', dir, kind, overwrite: true }, [blob]);
          }
          await load(true);
        }, /^CONFLICT:/);
        /** 删除素材：被剧本引用时确认框直接说出有几处（删了会报 ASSET_NOT_FOUND），没引用就是普通确认。 */
        const deleteAsset = (kind, rel) => {
          const n = refCount(rel);
          if (window.confirm(n > 0 ? t.deleteAskRef(rel, n) : t.deleteAsk(rel))) guarded(async () => { await bridge.run({ a: 'asset', dir, kind, delete: rel }); await load(true); });
        };
        /** 批量清理未用素材（确认浮层勾选后的路径列表）：一条 cleanup 命令，Host 逐个删并回报。 */
        const cleanupUnused = (rels) => guarded(async () => { await bridge.run({ a: 'asset', dir, cleanup: rels }); setCleanupOpen(false); await load(true); });
        /** 资源引用跳转：打开对应场景的脚本编辑并把光标放到那一行（编辑器会把目标行滚到视口中央，舞台随之停在该帧）。 */
        const jumpToRef = ({ scene, line }) => { if (scene) openScript(scene, { jumpLine: line ?? null }); };
        const popOut = () => {
          if (!sidebarRight || !tabInfo?.tab?.id) return;
          const w = Math.min(1360, window.innerWidth - 80);
          const h = Math.min(860, window.innerHeight - 80);
          sidebarRight.float(tabInfo.tab.id, { x: Math.max(0, (window.innerWidth - w) / 2), y: Math.max(0, (window.innerHeight - h) / 2), width: w, height: h });
        };
        const dockBack = () => { if (sidebarRight && tabInfo?.panel?.id) sidebarRight.dock(tabInfo.panel.id); };
        /** 顶栏页签：大纲 → 打开编辑器（重新取一份 story；seed.addChapter 时顺手追加一章并聚焦）；总览 → 关掉二级视图，脚本有未保存修改先确认。 */
        const switchTab = (key, seed = null) => {
          if (key === 'outline') { setOutlineSeed(seed); setOutlineKey((k) => k + 1); setView('outline'); return; }
          if (view === 'script' && target && target.content !== target.saved && !window.confirm(t.unsaved)) return;
          setView('overview');
          setTarget(null);
        };
        /** 「其他场景」的 +：建一个空 .txt，然后直接进编辑器（内容为空、指纹与 Host 对空文件的算法一致）。 */
        const createScene = (scene) => guarded(async () => {
          await bridge.run({ a: 'write', dir, scene, content: '' });
          await load(true);
          setTarget({ scene, content: '', saved: '', hash: hashText(''), conflict: false, jumpLine: null, chapterId: null });
          setView('script');
        });

        // ── 顶栏：项目 / Lint 胶囊 / 预览控制 / 页签 / 刷新，窄栏自动换行 ──────────────────────
        const previewControls = s.preview
          ? React.createElement('span', { style: style.row },
              React.createElement('a', { href: s.preview, target: '_blank', rel: 'noopener noreferrer',
                title: [s.previewRuntime && `WebGAL ${s.previewRuntime}`, s.preview, t.openPreview].filter(Boolean).join(' · '),
                style: LINK_BUTTON },
                React.createElement('span', { 'aria-hidden': true, style: { width: 8, height: 8, borderRadius: '50%', background: T.ok, flex: 'none' } }),
                `:${new URL(s.preview).port}`),
              React.createElement(IconButton, { label: t.stopPreview, onClick: () => runPreview('stop') }, ICONS.stop))
          : React.createElement(Button, { disabled: busy, onClick: () => runPreview('start') }, ICONS.play, ' ', t.startPreview);
        const topBar = React.createElement('div', { style: { ...BAR, flexWrap: 'wrap', rowGap: 6 } },
          React.createElement('div', { style: { flex: '1 1 140px', minWidth: 0 } },
            React.createElement('strong', { title: s.title, style: { fontSize: 13, display: 'block', ...style.ellipsis } }, s.title),
            Code(dir, { display: 'block' })),
          React.createElement(LintPill, { errors, warnings, t }),
          previewControls,
          React.createElement(Tabs, { view, t, onTab: switchTab }),
          busy ? React.createElement('span', { style: { fontSize: 11, color: T.label2, flex: 'none' } }, t.busy) : null,
          React.createElement(IconButton, { label: updated ? `${t.refresh} · ${updating ? t.updating : `${t.lastUpdated} ${updated.toLocaleTimeString()}`}` : t.refresh, className: updating ? 'webgal-spin' : undefined, onClick: () => load(true) }, ICONS.refresh));

        // ── 概览区块 ─────────────────────────────────────────────────────────────────
        // 总览布局：预览在跑且容器 ≥ 1080 才分两栏——左栏预览 + 诊断，右栏管理卡片固定 440~520px（章节卡 / 分支图 / 资源条目有足够宽度），
        // 左栏 sticky 跟随滚动（顶栏 44px 吸顶 + 10px 间距），右侧长列表滚动时左侧始终可见；其余情况单栏。二级视图只渲染自己的吸顶栏。
        const wide = width >= TWO_COLUMN_WIDTH && view === 'overview' && !!s.preview;
        // 钉住了开场场景（预览页还没连上时的兜底）标题旁挂一枚胶囊提示，重新加载按钮改为「从头重新加载」（顺带解除钉住）。
        // 编辑器同步已连上时 ▶ 走 WebSocket 跳幕，不钉不重载，只显示「已连接」。
        const previewCard = s.preview
          ? React.createElement(Card, { title: s.previewRuntime ? `WebGAL ${s.previewRuntime}` : 'WebGAL',
              actions: React.createElement('div', { style: style.row },
                s.previewScene ? Chip(`▶ ${t.startFrom(s.previewScene)}`) : (s.previewSync && Chip(t.syncConnected)),
                s.previewScene
                  ? React.createElement(IconButton, { label: t.reloadFromStart, onClick: () => runPreview('start') }, ICONS.refresh)
                  : React.createElement(IconButton, { label: t.reloadFrame, onClick: () => setFrameKey((k) => k + 1) }, ICONS.refresh),
                React.createElement(IconButton, { label: t.restartPreview, onClick: () => runPreview('restart') }, ICONS.restart),
                // 两个出口图标不同：画中画式 = 弹成独立浮动窗口；方框箭头 = 浏览器新标签页
                tabInfo?.panel?.isFloating
                  ? React.createElement(IconButton, { label: t.dockBack, onClick: dockBack }, ICONS.dock)
                  : React.createElement(IconButton, { label: t.popOut, onClick: popOut, disabled: !sidebarRight }, ICONS.popOut),
                React.createElement('a', { href: s.preview, target: '_blank', rel: 'noopener noreferrer', title: t.openPreview, 'aria-label': t.openPreview,
                  style: { ...ICON_BUTTON, color: 'inherit', textDecoration: 'none' }, onMouseEnter: (e) => { e.currentTarget.style.background = T.hover; }, onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; } }, ICONS.external)) },
            React.createElement(GameFrame, { url: s.preview, reloadKey: frameKey, tall: wide }))
          : null;
        const diagnosticsCard = diagnostics.length > 0
          ? React.createElement(Card, { title: `${t.diagnostics} · ${errors} ${t.errors}, ${warnings} ${t.warnings}` },
              diagnostics.slice(0, MAX_SHOWN_DIAGNOSTICS).map((d, i) => React.createElement(Diagnostic, { key: i, d, t, onOpen: (diag) => openScript(diag.file, { jumpLine: diag.line }) })),
              hidden > 0 && React.createElement('div', { style: { fontSize: 12, color: T.label2, padding: '6px 8px' } }, t.more(hidden)))
          : null;
        // 章节行：文件名旁「n 行」与 Lint 圆点；分支是可点胶囊（打开目标章节，hover 高亮目标行）；hover 浮现「▶ 从此幕试玩」
        const chapterRows = chapters.length === 0
          ? React.createElement('span', { style: style.muted }, t.noOutline)
          : chapters.map((ch) => {
              const scene = ch.scene || `${slug(ch.id)}.txt`;
              const branches = (ch.branches ?? []).map((b) => {
                const target = chapters.find((c) => c.id === b.to);
                const label = `${b.label || b.to} → ${chapterTitle(b.to)}`;
                return target
                  ? React.createElement(ChipButton, { key: b.label + b.to, title: t.openScene(target.scene || `${slug(target.id)}.txt`), onClick: () => openChapter(target), onEnter: () => setHighlight(target.id), onLeave: () => setHighlight(null) }, label)
                  : Chip(label);
              });
              return React.createElement(Row, { key: ch.id, title: t.openScene(scene), onClick: () => openChapter(ch), trailing: '→', highlighted: highlight === ch.id, style: { alignItems: 'flex-start' },
                  actions: React.createElement(IconButton, { label: t.playFrom, disabled: busy, onClick: stopPropagation(() => playFrom(scene)) }, ICONS.play) },
                React.createElement('div', { style: { flex: 1, minWidth: 0 } },
                  React.createElement('div', { style: style.row },
                    React.createElement('strong', { style: { color: T.accent, ...style.ellipsis } }, ch.title || ch.id),
                    Code(scene),
                    !sceneSet.has(scene) ? Tag(t.unwritten, T.warn) : React.createElement(SceneMeta, { lines: s.sceneLines?.[scene], issues: issues[scene], t })),
                  ch.summary && React.createElement('div', { style: { color: T.label2, fontSize: 12, marginTop: 2 } }, ch.summary),
                  branches.length > 0 && React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 } }, branches)));
            });
        // 剧情分支图：Host 下发的 storyGraph；折叠状态记忆（null = 默认：节点 ≥ 2 展开）
        const graph = s.storyGraph ?? null;
        const graphShown = graph && (graphOpen ?? graph.nodes.length >= 2);
        const chapterCard = React.createElement(Card, { title: `${t.chapters} · ${chapters.length}`, actions: React.createElement('div', { style: style.row },
            graph && graph.nodes.length > 0 && React.createElement(IconButton, { label: graphShown ? t.collapse : t.graphToggle, onClick: () => setGraphOpen(!graphShown) }, graphShown ? ICONS.up : ICONS.stage),
            React.createElement(IconButton, { label: t.newChapter, onClick: () => switchTab('outline', { addChapter: true }) }, ICONS.plus)) },
          graphShown && React.createElement(StoryGraph, { graph, t, issues, lines: s.sceneLines ?? {}, onOpen: (file) => openScript(file), onJump: jumpToRef, onPlay: (scene) => playFrom(scene, 1) }),
          chapterRows);
        const otherCard = React.createElement(OtherScenesCard, { t, scenes: otherScenes, lines: s.sceneLines, issues, busy, onOpen: (scene) => openScript(scene), onPlay: playFrom, onCreate: createScene });
        const figureFiles = new Set(assetFiles('figure'));
        // 人物卡片：行可点 → 大纲页并滚到该条目；标题栏 + → 大纲页追加一条空人物并聚焦
        const characterRows = characters.length === 0
          ? React.createElement('span', { style: style.muted }, '—')
          : characters.map((c) => {
              const rel = c.figure ? figureRel(c.figure) : null;
              return React.createElement(Row, { key: c.id, title: t.editCharacter(c.name || c.id), onClick: () => switchTab('outline', { characterId: c.id }), trailing: '→' },
                React.createElement('strong', { style: { ...style.ellipsis, flex: 'none' } }, c.name || c.id),
                // id 标签绝不参与压缩：flex: none + min-width: auto，任何宽度下都是完整的 soyo / anon，不会被省略成 s… / a…
                c.name ? Code(c.id, { flex: 'none', minWidth: 'auto', overflow: 'visible' }) : null,
                c.role && React.createElement('span', { style: { ...style.muted, ...style.ellipsis } }, c.role),
                React.createElement('span', { style: { flex: 1 } }),
                rel && React.createElement(FigureThumb, { name: c.figure, url: figureFiles.has(rel.slice('figure/'.length)) ? assetUrl(s.preview, rel, s.assetMtimes?.[rel]) : null }));
            });
        const characterCard = React.createElement(Card, { title: `${t.characters} · ${characters.length}`, actions: React.createElement(IconButton, { label: t.addCharacter, onClick: () => switchTab('outline', { addCharacter: true }) }, ICONS.plus) }, characterRows);
        // 资源卡：有未使用素材时标题栏给「清理未用 (N)」；确认浮层挂在标题栏下方。
        // 双栏时它在右侧窄栏里：分类强制单列纵向（grid 1fr），文件名 / 描述 / N 处引用完整可读；单栏下保持按宽度自动换行的双列
        const assetsCard = React.createElement(Card, { title: t.assets, actions:
            unusedAssets.length > 0
              ? React.createElement('span', { style: { position: 'relative', display: 'inline-flex' } },
                  React.createElement(Button, { title: t.cleanupTitle, onClick: () => setCleanupOpen((v) => !v) }, ICONS.trash, ' ', t.cleanupUnused(unusedAssets.length)),
                  cleanupOpen && React.createElement(CleanupPopover, { items: unusedAssets, t, busy, onConfirm: cleanupUnused, onClose: () => setCleanupOpen(false) }))
              : null },
          React.createElement('div', { style: wide ? { display: 'grid', gridTemplateColumns: '1fr', gap: 8 } : { display: 'flex', flexWrap: 'wrap', gap: 8 } },
            ASSET_KINDS.map((kind) => React.createElement(AssetZone, { key: kind, kind, files: assetFiles(kind), sources: s.assetSources ?? {}, descriptions: assetDescriptions, refs: assetRefs, mtimes: s.assetMtimes ?? {}, accept: ACCEPT[kind], busy, t, baseUrl: s.preview, onImport: importAssets, onDelete: (rel) => deleteAsset(kind, rel), onEnlarge: setLightbox, onJumpRef: jumpToRef }))));

        const body = view === 'script' && target
          ? React.createElement(ScriptEditor, { t, target, setTarget, diagnostics, scenes: s.scenes ?? [],
              assets: { background: assetFiles('background'), figure: assetFiles('figure'), bgm: assetFiles('bgm'), vocal: assetFiles('vocal') },
              sceneLabel, busy, preview: s.preview, previewRuntime: s.previewRuntime, mtimes: s.assetMtimes, stageWidth: width, notice, onDismiss: () => setNotice(null),
              onSave: saveScript, onSwitch: (scene) => openScript(scene), onPlayFrom: playFrom, onStartPreview: () => runPreview('start'),
              onReload: () => guarded(async () => {
                const read = await readText(files, sessionId, locate(cwd, scenePath(dir, target.scene), hostId));
                if (read.error) throw new Error(read.error);
                setTarget((cur) => (cur ? { ...cur, content: read.value, saved: read.value, hash: hashText(read.value), conflict: false } : cur));
              }),
              onClose: () => switchTab('overview') })
          : view === 'outline'
            ? React.createElement(OutlineEditor, { key: outlineKey, t, story, figures: assetFiles('figure'), scenes: s.scenes ?? [], baseUrl: s.preview, mtimes: s.assetMtimes, busy, notice, seed: outlineSeed, onDismiss: () => setNotice(null), onClose: () => switchTab('overview'),
                onSave: (patch, expectedHash) => guarded(async () => { await bridge.run({ a: 'story', dir, patch, expectedHash }); setView('overview'); await load(true); }) })
            : null;

        content = body
          ? body
          : React.createElement(React.Fragment, null,
              topBar,
              React.createElement(ErrorBanner, { notice, t, onDismiss: () => setNotice(null) }),
              // 单栏：预览 → 章节 → 其他场景 → 人物 → 资源。双栏（预览在跑且 ≥ 1080）：左 = 预览 → 章节（含分支图）→ 诊断，自然文档流不吸顶，
              // 分支图在宽列里以更大比例适应；右 = 其他场景 → 人物 → 资源，两栏高度更均衡
              React.createElement('div', { style: wide ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(440px, 520px)', gap: 10, alignItems: 'start' } : undefined },
                React.createElement('div', { style: { minWidth: 0 } }, previewCard, ...(wide ? [chapterCard, diagnosticsCard] : [diagnosticsCard, chapterCard, otherCard, characterCard, assetsCard])),
                wide && React.createElement('div', { style: { minWidth: 0 } }, otherCard, characterCard, assetsCard)));
      }

      // 刷新中的旋转动画：inline style 写不了 @keyframes；主题变量表（.webgal-root 上的 --wg-*）和舞台尺寸规则也只能住在 <style> 里，整个面板就挂这一个
      const STYLE = React.createElement('style', { key: 'webgal-style' }, `${THEME_CSS}@keyframes webgal-spin{to{transform:rotate(360deg)}}.webgal-spin{animation:webgal-spin 1s linear infinite}`);
      // 根容器填满宿主的 .tabBody（flex 列、overflow hidden、不滚动）：顶栏固定，主区自己滚；脚本编辑页反过来——主区不滚，编辑器撑满。
      // .webgal-root 是主题变量的作用域（THEME_CSS 按 data-wg-dark / 宿主标记切换）
      return React.createElement('div', { ref: rootRef, className: 'webgal-root', style: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0, minHeight: 0, fontSize: 13, lineHeight: 1.5, background: T.canvas, borderRadius: 12 } },
        STYLE,
        React.createElement('div', { style: view === 'script' && target ? SCRIPT_MAIN : MAIN }, content),
        lightbox && React.createElement(Lightbox, { ...lightbox, t, onClose: () => setLightbox(null) }));
    }

    return {
      // 关联服务键用 ":"（Cordis 关联子服务，DSH 0.4.0-alpha.1 起）；ctx.remote.xxx 的属性访问写法不变
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote:workspaceFiles', 'remote:commands', 'fileUpload'],
      // 测试用：与 src/hash.js 做一致性比对；subscribeChanges 单测“卸载时 dispose 必须绑定调用”；
      // 快捷插入与行号标记是纯函数，单测光标位置与错误优先；locate / workspaceJoin / loadStatus 单测 WorkspaceLocation 的拼法
      hashText,
      subscribeChanges,
      locate,
      workspaceJoin,
      loadStatus,
      insertStatement,
      appendVoice,
      marksFrom,
      normalizeSceneName,
      deriveStageState,
      tokenizeLine,
      lineKind,
      speakerColor,
      // 分支图：traceLine / edgePath / labelPoint 与 src/story_graph.js 做一致性比对；视口计算与可见度是纯函数直接单测
      traceLine,
      edgePath,
      labelPoint,
      graphVisibility,
      fitView,
      zoomView,
      focusView,
      fitText,
      // 主题：变量表（明 / 暗）、深色判定纯函数与亮度解析，单测直接比对
      WG,
      THEME_CSS,
      graphPalette,
      themeFromMarkers,
      luminance,
      apply(ctx) {
        // 在 apply 时把要用的服务都取出来绑好，之后的回调不碰 ctx：
        // Cordis 上下文一旦失活，ctx.xxx 会抛 "cannot get required service in inactive context"，
        // 而这些回调是右侧栏渲染指南页时调用的——抛错会被侧栏的错误边界吃掉，整个侧栏内容消失。
        const getLocale = ctx.locale.getSnapshot.bind(ctx.locale);
        const remote = ctx.remote;
        const fileUpload = ctx.fileUpload;
        const sidebarRight = ctx.sidebarRight;
        const t = (key) => strings(getLocale().active)[key] ?? key;
        // 面板交给宿主的回调绝不能抛；真出错就写进窗口标题，不开 DevTools 也看得见
        const safe = (key) => () => { try { return t(key); } catch (error) { document.title = `⚠ webgal: ${error.message}`; return 'WebGAL'; } };
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID, kind: KIND, priority: 'extension',
          title: safe('tabTitle'),
          // 不传 icon：宿主会画默认的立方体图标，少一个跨模块渲染的组件就少一种崩法
          guide: [{ id: 'project', order: 30, title: safe('guideTitle'), description: safe('guideDescription') }],
        }), 'webgal: tab type');

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: ID, locale: NS,
          inject: (sessionId) => ({ sessionId, files: remote.workspaceFiles, commands: remote.commands, fileUpload, sidebarRight, locale: getLocale().active }),
        }, Panel)), 'webgal: panel body');
      },
    };
  },
});
