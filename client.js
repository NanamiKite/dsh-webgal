/**
 * dsh-webgal 浏览器半侧（手写 loader-factory，无构建步骤）。
 *
 * 协议：window.__ModuleLoader__.load({ id: <裸包名>, factory(require) => module.exports })，
 * id 必须等于 Loader 行的包名。factory 的 require 由模块表注入，这里只用 react。
 *
 * 职责：右侧边栏「WebGAL 工程」页签。读：宿主 remote.workspaceFiles 读 Host 写在工程根目录的
 * .webgal-status.json（src/status.js）与 game/scene/*.txt 原文；写：一条 /webgal 命令
 * （commands.js），经 remote.commands.execute 直达 Host，不经过模型。面板与 Agent 工具走同一个
 * Host 函数，所以面板保存的脚本与 Agent 写的受同一套 lint 校验。
 *
 * 拖进来的素材：先经宿主 ctx.fileUpload.upload 拿到回执，再作为命令附件交给 Host 原样落盘。
 *
 * 横屏：WebGAL 是 16:9。游戏帧始终按 16:9 等比放进可用宽度（不拉伸）；窄栏里用「弹出横屏窗口」
 * 把整个页签浮动成一个横向面板（宿主 sidebarRight.float），容器宽 ≥ 960px 时自动切成左右两栏。
 *
 * 主题：只用宿主 design-platform.css 里实际存在的 --dsw-alias-* token。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-webgal',
  factory: (require) => {
    const React = require('react');
    const { useCallback, useEffect, useRef, useState } = React;

    const ID = '@local/dsh-webgal';
    const KIND = 'webgal';
    const NS = 'webgalPanel';
    const STATUS_FILE = '.webgal-status.json';
    const MAX_SHOWN_DIAGNOSTICS = 50;
    const READ_PAGE_LINES = 2000;
    const WIDE_WIDTH = 960;
    const ASSET_KINDS = ['background', 'figure', 'bgm', 'vocal'];
    const ACCEPT = { background: '.png,.jpg,.jpeg,.webp', figure: '.png,.jpg,.jpeg,.webp', bgm: '.mp3,.ogg,.wav', vocal: '.mp3,.ogg,.wav' };

    const STRINGS = {
      zh: {
        tabTitle: 'WebGAL 工程', guideTitle: 'WebGAL 工程', guideDescription: '剧本大纲、脚本编辑、素材拖放与本地预览',
        loading: '正在读取工程状态…', updating: '更新中…', busy: '处理中…',
        noProject: '当前会话的工作区内还没有 WebGAL 工程。可以直接在这里创建一个：',
        createDir: '工程目录（相对工作区）', createTitle: '游戏标题', create: '创建工程',
        readFailed: '读取工程状态失败：', noChannel: '面板缺少写入通道：需要 DSH 的 commands 与 fileUpload 服务。',
        noOutline: '还没有大纲。点「编辑大纲」添加人物和章节。',
        characters: '人物', chapters: '章节', assets: '资源', scenes: '场景', diagnostics: '诊断',
        needsFix: '个错误需要修复', clean: '检查通过，没有问题。',
        noPreview: '预览尚未启动。', startPreview: '启动预览', stopPreview: '停止预览', restartPreview: '重启预览', reloadFrame: '重新加载游戏画面',
        openPreview: '在浏览器打开', popOut: '弹出横屏窗口', dockBack: '停靠回侧栏',
        narrowHint: '游戏是 16:9 横屏；侧栏太窄时点「弹出横屏窗口」，或用页签条上的全屏按钮。',
        error: '错误', warning: '警告', errors: '个错误', warnings: '个警告',
        more: (n) => `还有 ${n} 条，完整列表见 Agent 输出。`,
        branch: '分支', unwritten: '未写', lastUpdated: '最后更新',
        editOutline: '编辑大纲', back: '返回',
        noticeOk: '已完成', noticeFail: '操作失败：', dismiss: '关闭',
        storyTitle: '标题', premise: '故事前提', notes: '设定笔记',
        id: 'id', name: '名字', role: '定位', figure: '立绘', title: '标题', summary: '梗概', sceneFile: '场景文件',
        addCharacter: '添加人物', addChapter: '添加章节', remove: '删除', addBranch: '添加分支', target: '去向',
        save: '保存', cancel: '取消', unsaved: '有未保存的修改',
        deleteChapter: '删除章节',
        scriptEditor: '脚本编辑', saveHint: 'Ctrl+S 保存；每条语句以分号结尾，资源写 game/ 下的相对路径。',
        template: (name) => `; ${name}\n; 每条语句以分号结尾；资源放在 game/background、game/figure、game/bgm、game/vocal。\n`,
        dropHint: '拖到这里，或点击选择文件', dropActive: '松开即导入', replaceHint: '拖到这里替换', placeholder: '占位', uploaded: '上传',
        overwriteAsk: (name) => `${name} 已存在，覆盖它？`,
        conflictTitle: 'Agent 改了这个文件', conflictBody: '你的修改还在编辑区。重新加载会丢弃它们；仍然覆盖会丢掉 Agent 的改动。',
        reloadDiscard: '重新加载（丢弃我的修改）', overwriteAnyway: '仍然覆盖',
        openScene: (name) => `打开脚本 ${name}`,
      },
      en: {
        tabTitle: 'WebGAL project', guideTitle: 'WebGAL project', guideDescription: 'Story outline, script editing, drag-and-drop assets and local preview',
        loading: 'Reading project status…', updating: 'Updating…', busy: 'Working…',
        noProject: 'No WebGAL project in this session\'s workspace yet. Create one right here:',
        createDir: 'Project directory (relative to the workspace)', createTitle: 'Game title', create: 'Create project',
        readFailed: 'Failed to read project status: ', noChannel: 'The panel has no write channel: the DSH commands and fileUpload services are required.',
        noOutline: 'No outline yet. Click "Edit outline" to add characters and chapters.',
        characters: 'Characters', chapters: 'Chapters', assets: 'Assets', scenes: 'scenes', diagnostics: 'Diagnostics',
        needsFix: 'errors need fixing', clean: 'All checks passed.',
        noPreview: 'Preview is not running.', startPreview: 'Start preview', stopPreview: 'Stop preview', restartPreview: 'Restart preview', reloadFrame: 'Reload game frame',
        openPreview: 'Open in browser', popOut: 'Pop out landscape', dockBack: 'Dock back to sidebar',
        narrowHint: 'The game is 16:9. In a narrow sidebar use "Pop out landscape" or the fullscreen button in the tab strip.',
        error: 'error', warning: 'warning', errors: 'errors', warnings: 'warnings',
        more: (n) => `${n} more; see the agent output for the full list.`,
        branch: 'branches', unwritten: 'unwritten', lastUpdated: 'Updated',
        editOutline: 'Edit outline', back: 'Back',
        noticeOk: 'Done', noticeFail: 'Operation failed: ', dismiss: 'Dismiss',
        storyTitle: 'Title', premise: 'Premise', notes: 'Notes',
        id: 'id', name: 'Name', role: 'Role', figure: 'Figure', title: 'Title', summary: 'Summary', sceneFile: 'Scene file',
        addCharacter: 'Add character', addChapter: 'Add chapter', remove: 'Remove', addBranch: 'Add branch', target: 'To',
        save: 'Save', cancel: 'Cancel', unsaved: 'Unsaved changes',
        deleteChapter: 'Delete chapter',
        scriptEditor: 'Script editor', saveHint: 'Ctrl+S saves; every statement ends with a semicolon; resources are paths under game/.',
        template: (name) => `; ${name}\n; One statement per line, each ending with ";"; resources live under game/background, game/figure, game/bgm, game/vocal.\n`,
        dropHint: 'Drop files here or click to pick', dropActive: 'Drop to import', replaceHint: 'Drop here to replace', placeholder: 'placeholder', uploaded: 'uploaded',
        overwriteAsk: (name) => `${name} already exists. Overwrite it?`,
        conflictTitle: 'The agent changed this file', conflictBody: 'Your edits are still in the editor. Reloading discards them; overwriting discards the agent\'s changes.',
        reloadDiscard: 'Reload (discard my edits)', overwriteAnyway: 'Overwrite anyway',
        openScene: (name) => `Open script ${name}`,
      },
    };
    const zh = (locale) => String(locale ?? '').toLowerCase().startsWith('zh');
    const strings = (locale) => (zh(locale) ? STRINGS.zh : STRINGS.en);
    const slug = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'chapter';

    // 主题 token：全部来自宿主 design-platform.css 的 --dsw-alias-* 层（Theme inspect 可查）。
    // 对比度取舍：正文继承宿主颜色；输入框和次级按钮用 bg-layer-1 填充 + border-l2，和面板底色拉开；
    // 说明文字用 label-secondary，只有页脚时间戳用 label-tertiary。
    const T = {
      error: 'var(--dsw-alias-state-error-primary)',
      warn: 'var(--dsw-alias-state-warn-label)',
      warnStrong: 'var(--dsw-alias-state-warn-primary)',
      primaryFill: 'var(--dsw-alias-button-primary-fill)',
      primaryHover: 'var(--dsw-alias-button-primary-hover)',
      onColor: 'var(--dsw-alias-label-on-color)',
      layer1: 'var(--dsw-alias-bg-layer-1)',
      border: 'var(--dsw-alias-border-l2)',
      label1: 'var(--dsw-alias-label-primary)',
      label2: 'var(--dsw-alias-label-secondary)',
      label3: 'var(--dsw-alias-label-tertiary)',
      hover: 'var(--dsw-alias-interactive-bg-hover)',
    };

    const describe = (error) => error?.message ?? String(error);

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

    /** 分页读完一个文本文件（WorkspaceFileRead 按行分页，text 不带末尾换行）。 */
    async function readText(files, sessionId, rel) {
      const parts = [];
      let offset = 1;
      for (;;) {
        const page = await files.read(sessionId, rel, { offset, limit: READ_PAGE_LINES });
        if (!page.ok) return { error: describe(page.error) };
        parts.push(page.value.text);
        if (page.value.eof || page.value.lines === 0) break;
        offset += page.value.lines;
      }
      return { value: parts.join('\n') };
    }

    /** 工程相对会话工作区的路径（"." 表示工作区根本身）→ game/scene 下某个脚本文件的相对路径。 */
    const scenePath = (dir, scene) => `${dir === '.' ? '' : `${dir}/`}game/scene/${scene}`;

    /**
     * 订阅状态文件变化，返回 stop()。
     * workspaceFiles.changes 返回的是 Follower（AsyncIterable）：只有 dispose() 方法，没有 unsubscribe，
     * 而 dispose 依赖 this——必须绑定在对象上调用。曾经把它当裸函数存进清理函数，卸载时 this 为 undefined，
     * 在 React 清理阶段抛 "reading 'disposed'"，被 rightbar.session 的错误边界吃掉，整块侧栏内容消失。
     */
    function subscribeChanges(files, sessionId, onChange) {
      let changes;
      let stopped = false;
      (async () => {
        try {
          changes = await files.changes(sessionId, STATUS_FILE);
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

    /** 在会话工作区内定位状态文件并读取；返回 { status, path } 或 { none } 或 { error }。 */
    async function loadStatus(files, sessionId) {
      // WorkspaceFileSearchRequest 的三个字段在 wire 上都是必填（Typert 边界校验会拒绝缺字段）。
      // respectGitignore: false —— 生成文件常被写进 .gitignore，面板必须仍能找到它。
      const found = await files.search(sessionId, { query: STATUS_FILE, excludedPaths: [], includeHidden: true, respectGitignore: false });
      if (!found.ok) return { error: describe(found.error) };
      const hits = found.value.matches.filter((m) => m.path === STATUS_FILE || m.path.endsWith(`/${STATUS_FILE}`));
      if (hits.length === 0) return { none: true };
      // 多个工程时取路径最短的（最靠近工作区根），并把路径显示出来让用户知道看的是哪个
      const rel = hits.map((m) => m.path).sort((a, b) => a.length - b.length)[0];
      const text = await readText(files, sessionId, rel);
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
      h4: { margin: 0, fontSize: 12, color: T.label2, fontWeight: 600, letterSpacing: 0.02, textTransform: 'uppercase' },
      ul: { margin: 0, padding: '0 0 0 16px' },
      code: { fontSize: 11, color: T.label2, overflowWrap: 'anywhere' },
      muted: { color: T.label2 },
      section: { marginBottom: 16, minWidth: 0 },
      row: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
      field: { flex: 1, minWidth: 0, padding: '4px 8px', borderRadius: 6, border: `1px solid ${T.border}`, background: T.layer1, color: T.label1, font: 'inherit', fontSize: 12 },
      textarea: { width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 6, border: `1px solid ${T.border}`, background: T.layer1, color: T.label1, font: 'inherit', fontSize: 12, lineHeight: 1.5, resize: 'vertical' },
      label: { fontSize: 11, color: T.label2, marginBottom: 2 },
    };

    function Button({ primary, onClick, disabled, title, children }) {
      const fill = primary ? T.primaryFill : T.layer1;
      const hoverFill = primary ? T.primaryHover : T.hover;
      return React.createElement('button', {
        type: 'button', title, disabled, onClick,
        style: {
          padding: '5px 10px', borderRadius: 8, fontSize: 12, cursor: disabled ? 'default' : 'pointer', border: primary ? 'none' : `1px solid ${T.border}`,
          background: fill, color: primary ? T.onColor : T.label1, opacity: disabled ? 0.6 : 1, whiteSpace: 'nowrap',
        },
        onMouseEnter: (e) => { if (!disabled) e.currentTarget.style.background = hoverFill; },
        onMouseLeave: (e) => { e.currentTarget.style.background = fill; },
      }, children);
    }

    function Section({ title, actions, children }) {
      return React.createElement('section', { style: style.section },
        React.createElement('div', { style: { ...style.row, marginBottom: 6 } },
          React.createElement('h4', { style: { ...style.h4, flex: 1 } }, title), actions),
        children);
    }

    function Diagnostic({ d, t, onOpen }) {
      const clickable = typeof onOpen === 'function';
      return React.createElement('div', { role: clickable ? 'button' : undefined, tabIndex: clickable ? 0 : undefined, onClick: () => onOpen?.(d), onKeyDown: (e) => { if (e.key === 'Enter') onOpen?.(d); },
        style: { fontSize: 13, lineHeight: 1.5, padding: '6px 0', borderBottom: `1px solid ${T.border}`, cursor: clickable ? 'pointer' : 'default' } },
        React.createElement('div', null,
          React.createElement('span', { style: { color: d.severity === 'error' ? T.error : T.warn, fontWeight: 600 } }, d.severity === 'error' ? t.error : t.warning),
          ' ', React.createElement('code', { style: style.code }, `${d.file}:${d.line}`),
          ' ', React.createElement('span', { style: style.muted }, d.code)),
        React.createElement('div', { style: { color: T.label2, marginTop: 2 } }, d.message));
    }

    /** 28×28 工具钮，与宿主侧栏页面的工具钮一致。 */
    function IconButton({ label, onClick, disabled, children }) {
      return React.createElement('button', {
        type: 'button', title: label, 'aria-label': label, onClick, disabled,
        style: {
          width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
          borderRadius: 6, cursor: disabled ? 'default' : 'pointer', border: 'none', background: 'transparent', color: 'inherit', padding: 0, opacity: disabled ? 0.6 : 1,
        },
        onMouseEnter: (e) => { if (!disabled) e.currentTarget.style.background = T.hover; },
        onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
      }, children);
    }

    const icon = (d, extra) => React.createElement('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...extra },
      React.createElement('path', { d }));
    const ICONS = {
      refresh: icon('M13 8a5 5 0 1 1-1.5-3.5M13 2v3h-3'),
      play: icon('M5 3.5v9l7-4.5z', { fill: 'currentColor' }),
      stop: icon('M4.5 4.5h7v7h-7z', { fill: 'currentColor' }),
      restart: icon('M2.5 8a5.5 5.5 0 1 0 1.6-3.9M4 1.5v3h3'),
      popOut: icon('M6 2.5H3.5a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1V9.5M9.5 2.5h4v4M13.5 2.5 7.5 8.5'),
      dock: icon('M13.5 6V3.5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2.5M9 9.5l4.5 4.5M13.5 9.5v4.5H9'),
      external: icon('M6 2.5H3.5a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1V9.5M9 2.5h4.5V7M13.5 2.5 7.5 8.5'),
      close: icon('M4 4l8 8M12 4l-8 8'),
      plus: icon('M8 3v10M3 8h10'),
      trash: icon('M3 4.5h10M6.5 4.5v-1a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1M4.5 4.5l.6 8a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8'),
      edit: icon('M3 13h10M4 10.5 10.5 4a1.2 1.2 0 0 1 1.7 1.7L5.7 12.2 3.5 12.7z'),
      back: icon('M10 3 5 8l5 5'),
    };

    /** 16:9 游戏帧：宽度跟随容器、不超出视口高度；窄栏里等比缩小，绝不拉伸。 */
    function GameFrame({ url, reloadKey }) {
      return React.createElement('iframe', {
        key: reloadKey, src: url, title: 'WebGAL', allow: 'autoplay',
        style: { width: '100%', maxWidth: 'calc((100vh - 220px) * 16 / 9)', aspectRatio: '16 / 9', margin: '0 auto', border: 0, borderRadius: 8, display: 'block', background: '#000', colorScheme: 'dark' },
      });
    }

    function Notice({ notice, t, onDismiss }) {
      if (!notice) return null;
      const failed = notice.kind === 'error';
      return React.createElement('div', { role: failed ? 'alert' : 'status', style: { ...style.row, alignItems: 'flex-start', margin: '0 0 10px', padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.5, border: `1px solid ${failed ? T.error : T.border}`, color: failed ? T.error : 'inherit' } },
        React.createElement('span', { style: { flex: 1, minWidth: 0, whiteSpace: 'pre-wrap' } }, `${failed ? t.noticeFail : t.noticeOk} ${notice.text}`),
        React.createElement(IconButton, { label: t.dismiss, onClick: onDismiss }, ICONS.close));
    }

    function Field({ label, value, onChange, placeholder, multiline, rows }) {
      const props = { value: value ?? '', placeholder, onChange: (e) => onChange(e.target.value), 'aria-label': label, style: multiline ? { ...style.textarea, minHeight: 56 } : style.field };
      return React.createElement('label', { style: { display: 'block', marginBottom: 8, minWidth: 0 } },
        React.createElement('div', { style: style.label }, label),
        multiline ? React.createElement('textarea', { ...props, rows: rows ?? 3 }) : React.createElement('input', { ...props, type: 'text' }));
    }

    /** 没有工程：直接在工作区里创建一个（/webgal init），不用找 Agent。 */
    function CreateProject({ t, busy, create }) {
      const [dirName, setDirName] = useState('webgal-game');
      const [title, setTitle] = useState('');
      return React.createElement('div', { style: { padding: 12, fontSize: 13, lineHeight: 1.6 } },
        React.createElement('p', { style: { margin: '0 0 10px' } }, t.noProject),
        React.createElement(Field, { label: t.createDir, value: dirName, onChange: setDirName }),
        React.createElement(Field, { label: t.createTitle, value: title, onChange: setTitle }),
        React.createElement(Button, { primary: true, disabled: busy, onClick: () => create(dirName.trim() || 'webgal-game', title.trim()) }, t.create));
    }

    /** 一个素材投放区：拖入或点选文件即新增；拖到已有素材卡片上则同名替换（路径不变，剧本引用不断）。 */
    function AssetZone({ kind, files, sources, accept, busy, t, onImport }) {
      const [over, setOver] = useState(false);
      const inputRef = useRef(null);
      return React.createElement('div', { role: 'button', tabIndex: 0, 'aria-label': kind,
        onDragOver: (e) => { e.preventDefault(); setOver(true); }, onDragLeave: () => setOver(false),
        onDrop: (e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) onImport(kind, e.dataTransfer.files); },
        onClick: () => inputRef.current?.click(), onKeyDown: (e) => { if (e.key === 'Enter') inputRef.current?.click(); },
        style: { flex: '1 1 45%', minWidth: 0, padding: 8, borderRadius: 8, border: `1px dashed ${over ? T.primaryFill : T.border}`, background: over ? T.hover : 'transparent', cursor: 'pointer', fontSize: 12 } },
        React.createElement('input', { ref: inputRef, type: 'file', multiple: true, accept, disabled: busy, style: { display: 'none' },
          onChange: (e) => { if (e.target.files.length) onImport(kind, e.target.files); e.target.value = ''; } }),
        React.createElement('div', { style: style.row }, React.createElement('strong', null, kind), React.createElement('span', { style: style.muted }, `· ${files.length}`)),
        React.createElement('div', { style: { color: T.label2, marginTop: 2 } }, over ? t.dropActive : t.dropHint),
        files.map((file) => React.createElement(AssetCard, { key: file, rel: `${kind}/${file}`, source: sources[`${kind}/${file}`], t, disabled: busy, onReplace: (rel, list) => onImport(kind, list, rel) })));
    }

    /** 已有素材卡片：显示来源；接收拖放做同名替换。 */
    function AssetCard({ rel, source, t, disabled, onReplace }) {
      const [over, setOver] = useState(false);
      const badge = (text, color) => React.createElement('span', { style: { fontSize: 11, color, border: `1px solid ${color}`, borderRadius: 4, padding: '0 5px', flex: 'none', fontWeight: 600 } }, text);
      return React.createElement('div', { role: 'button', tabIndex: 0, title: `${t.replaceHint}: ${rel}`, 'aria-label': rel,
        onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); if (!disabled) setOver(true); }, onDragLeave: () => setOver(false),
        onDrop: (e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) onReplace(rel, e.dataTransfer.files); },
        onClick: (e) => e.stopPropagation(),
        style: { ...style.row, marginTop: 4, padding: '4px 6px', borderRadius: 6, border: `1px dashed ${over ? T.primaryFill : T.border}`, background: over ? T.hover : T.layer1, cursor: 'pointer', opacity: disabled ? 0.6 : 1 } },
        React.createElement('code', { style: { ...style.code, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: T.label1 } }, rel.replace(/^[^/]+\//, '')),
        source === 'placeholder' && badge(t.placeholder, T.warnStrong),
        source === 'upload' && badge(t.uploaded, T.label2));
    }

    /** 大纲编辑：整个 story 作为一次 patch 提交（数组整体替换，与 webgal_story 的语义一致）。 */
    function OutlineEditor({ t, story, busy, onSave, onClose }) {
      const [draft, setDraft] = useState(() => ({ title: '', premise: '', notes: '', characters: [], chapters: [], ...story }));
      // 打开时的大纲指纹：保存时带上，Agent 在此期间改过 story.json 就由 Host 拒绝
      const [openedHash] = useState(() => hashText(JSON.stringify(story)));
      const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
      const patchItem = (list, index, patch) => list.map((item, i) => (i === index ? { ...item, ...patch } : item));
      const removeItem = (list, index) => list.filter((_, i) => i !== index);
      const rowStyle = { padding: '6px 0', borderBottom: `1px solid ${T.border}` };
      const tag = (text, basis) => React.createElement('span', { style: { ...style.label, margin: 0, flex: `0 0 ${basis}px` } }, text);
      const input = (value, onChange, basis, placeholder) => React.createElement('input', { style: { ...style.field, flex: `${basis} 1 60px` }, value, placeholder, onChange: (e) => onChange(e.target.value) });
      const trash = (label, onClick) => React.createElement(IconButton, { label, onClick }, ICONS.trash);
      const save = () => onSave({
        title: draft.title, premise: draft.premise, notes: draft.notes,
        characters: draft.characters.map(({ id, name, role, figure }) => ({ id, ...(name ? { name } : {}), ...(role ? { role } : {}), ...(figure ? { figure } : {}) })),
        chapters: draft.chapters.map((ch) => ({ id: ch.id, ...(ch.title ? { title: ch.title } : {}), ...(ch.scene ? { scene: ch.scene } : {}), ...(ch.summary ? { summary: ch.summary } : {}),
          ...(ch.branches?.length ? { branches: ch.branches.map((b) => ({ ...(b.label ? { label: b.label } : {}), to: b.to })) } : {}) })),
      }, openedHash);

      const header = React.createElement('div', { style: { ...style.row, marginBottom: 8 } },
        React.createElement(IconButton, { label: t.back, onClick: onClose }, ICONS.back),
        React.createElement('span', { style: { flex: 1, fontWeight: 600 } }, t.editOutline),
        React.createElement(Button, { onClick: onClose }, t.cancel),
        React.createElement(Button, { primary: true, disabled: busy, onClick: save }, t.save));
      const characterRows = draft.characters.map((c, i) => React.createElement('div', { key: i, style: { ...style.row, ...rowStyle, flexWrap: 'wrap' } },
        tag(t.id, 20), input(c.id, (v) => set('characters', patchItem(draft.characters, i, { id: v })), 1),
        tag(t.name, 28), input(c.name, (v) => set('characters', patchItem(draft.characters, i, { name: v })), 1),
        tag(t.role, 28), input(c.role, (v) => set('characters', patchItem(draft.characters, i, { role: v })), 1),
        tag(t.figure, 28), input(c.figure, (v) => set('characters', patchItem(draft.characters, i, { figure: v })), 1, 'figure/soyo.png'),
        trash(t.remove, () => set('characters', removeItem(draft.characters, i)))));
      const chapterRows = draft.chapters.map((ch, i) => {
        const others = draft.chapters.filter((_, j) => j !== i);
        const patchChapter = (patch) => set('chapters', patchItem(draft.chapters, i, patch));
        const removeChapter = () => {
          // 删除章节时一并移除指向它的分支，否则 Host 会以“去向不存在”拒绝整次保存
          const gone = ch.id;
          setDraft((d) => ({ ...d, chapters: removeItem(d.chapters, i).map((c) => ({ ...c, branches: (c.branches ?? []).filter((b) => b.to !== gone) })) }));
        };
        const branchRows = (ch.branches ?? []).map((b, j) => React.createElement('div', { key: j, style: { ...style.row, marginTop: 4 } },
          tag(`${t.branch} ${j + 1}`, 56),
          input(b.label, (v) => patchChapter({ branches: patchItem(ch.branches, j, { label: v }) }), 1, t.name),
          React.createElement('span', { style: style.muted }, '→'),
          React.createElement('select', { style: style.field, value: b.to, 'aria-label': t.target, onChange: (e) => patchChapter({ branches: patchItem(ch.branches, j, { to: e.target.value }) }) },
            React.createElement('option', { value: '' }, `— ${t.target} —`),
            others.map((o) => React.createElement('option', { key: o.id, value: o.id }, o.title || o.id))),
          trash(t.remove, () => patchChapter({ branches: removeItem(ch.branches, j) }))));
        const addBranch = React.createElement('div', { style: { marginTop: 4 } },
          React.createElement(Button, { onClick: () => patchChapter({ branches: [...(ch.branches ?? []), { label: '', to: '' }] }) }, ICONS.plus, ' ', t.addBranch));
        return React.createElement('div', { key: i, style: { ...rowStyle, padding: '8px 0' } },
          React.createElement('div', { style: { ...style.row, flexWrap: 'wrap' } },
            tag(t.id, 20), input(ch.id, (v) => patchChapter({ id: v }), 1),
            tag(t.title, 28), input(ch.title, (v) => patchChapter({ title: v }), 2),
            trash(t.deleteChapter, removeChapter)),
          React.createElement('div', { style: { ...style.row, marginTop: 4 } },
            tag(t.sceneFile, 56), input(ch.scene, (v) => patchChapter({ scene: v }), 1, `${slug(ch.id)}.txt`)),
          React.createElement('textarea', { style: { ...style.textarea, minHeight: 44, marginTop: 4 }, rows: 2, placeholder: t.summary, 'aria-label': t.summary, value: ch.summary ?? '', onChange: (e) => patchChapter({ summary: e.target.value }) }),
          ...branchRows,
          addBranch);
      });
      const addCharacter = React.createElement(Button, { onClick: () => set('characters', [...draft.characters, { id: `char${draft.characters.length + 1}`, name: '', role: '', figure: '' }]) }, ICONS.plus, ' ', t.addCharacter);
      const addChapter = React.createElement(Button, { onClick: () => set('chapters', [...draft.chapters, { id: `chapter${draft.chapters.length + 1}`, title: '', scene: '', summary: '', branches: [] }]) }, ICONS.plus, ' ', t.addChapter);

      return React.createElement('div', null,
        header,
        React.createElement(Field, { label: t.storyTitle, value: draft.title, onChange: (v) => set('title', v) }),
        React.createElement(Field, { label: t.premise, value: draft.premise, onChange: (v) => set('premise', v), multiline: true }),
        React.createElement(Field, { label: t.notes, value: draft.notes, onChange: (v) => set('notes', v), multiline: true, rows: 4 }),
        React.createElement(Section, { title: `${t.characters} · ${draft.characters.length}`, actions: addCharacter }, characterRows),
        React.createElement(Section, { title: `${t.chapters} · ${draft.chapters.length}`, actions: addChapter }, chapterRows));
    }

    /**
     * 脚本编辑：textarea 原文编辑，保存走 /webgal write（与 webgal_write_scene 同一函数：先落盘再 lint，带错也能存草稿）。
     * isDirty 由内容与已保存内容比较得出；target.conflict 为真表示 Agent 在我打开后改过这个文件，给“重新加载 / 仍然覆盖”两个出口。
     */
    function ScriptEditor({ t, target, setTarget, diagnostics, busy, onSave, onReload, onClose }) {
      const ref = useRef(null);
      const isDirty = target.content !== target.saved;
      const mine = diagnostics.filter((d) => d.file === target.scene);
      // 从诊断跳转进来：选中那一行
      useEffect(() => {
        const el = ref.current;
        if (!el || !target.jumpLine) return;
        const lines = target.content.split('\n');
        const start = lines.slice(0, target.jumpLine - 1).reduce((n, l) => n + l.length + 1, 0);
        el.focus();
        el.setSelectionRange(start, start + (lines[target.jumpLine - 1]?.length ?? 0));
        el.scrollTop = Math.max(0, (target.jumpLine - 3) * 20);
      }, []);
      return React.createElement('div', null,
        React.createElement('div', { style: { ...style.row, marginBottom: 8 } },
          React.createElement(IconButton, { label: t.back, onClick: () => { if (!isDirty || window.confirm(t.unsaved)) onClose(); } }, ICONS.back),
          React.createElement('span', { style: { flex: 1, minWidth: 0 } }, t.scriptEditor, ' ', React.createElement('code', { style: style.code }, target.scene)),
          isDirty && React.createElement('span', { style: { fontSize: 11, color: T.warn } }, t.unsaved),
          React.createElement(Button, { primary: true, disabled: busy || !isDirty, onClick: () => onSave(false) }, t.save)),
        target.conflict && React.createElement('div', { role: 'alert', style: { margin: '0 0 8px', padding: '6px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.5, border: `1px solid ${T.error}`, color: T.error } },
          React.createElement('div', { style: { fontWeight: 600 } }, t.conflictTitle),
          React.createElement('div', { style: { color: T.label2 } }, t.conflictBody),
          React.createElement('div', { style: { ...style.row, marginTop: 6 } },
            React.createElement(Button, { onClick: onReload }, t.reloadDiscard),
            React.createElement(Button, { primary: true, disabled: busy, onClick: () => onSave(true) }, t.overwriteAnyway))),
        React.createElement('textarea', { ref, spellCheck: false, 'aria-label': target.scene,
          style: { ...style.textarea, minHeight: 360, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, lineHeight: '20px' },
          value: target.content, onChange: (e) => setTarget((cur) => ({ ...cur, content: e.target.value })),
          onKeyDown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (isDirty && !busy) onSave(false); } } }),
        React.createElement('div', { style: { fontSize: 11, color: T.label2, margin: '4px 0 8px' } }, t.saveHint),
        React.createElement(Section, { title: `${t.diagnostics} · ${target.scene}` },
          mine.length === 0 ? React.createElement('span', { style: style.muted }, t.clean)
            : mine.map((d, i) => React.createElement(Diagnostic, { key: i, d, t, onOpen: (diag) => {
              const el = ref.current;
              if (!el) return;
              const lines = target.content.split('\n');
              const start = lines.slice(0, diag.line - 1).reduce((n, l) => n + l.length + 1, 0);
              el.focus();
              el.setSelectionRange(start, start + (lines[diag.line - 1]?.length ?? 0));
              el.scrollTop = Math.max(0, (diag.line - 3) * 20);
            } }))));
    }

    function Panel({ sessionId, files, locale, commands, fileUpload, sidebarRight, useTabInfo }) {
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
      const rootRef = useRef(null);
      // 宿主框架注入的 useTabInfo() 返回当前页签记录；tab.actions.bindCommands 把刷新挂到 page.refresh 快捷键
      const tabInfo = useTabInfo?.();
      const bindCommands = tabInfo?.tab?.actions?.bindCommands;
      const tabVisible = tabInfo?.tab?.visible;
      const bridge = createBridge({ sessionId, commands, fileUpload });

      const load = useCallback((quiet) => {
        if (quiet) setUpdating(true); else setState({ phase: 'loading' });
        return loadStatus(files, sessionId).then((r) => {
          setState(r);
          setUpdating(false);
        }, (e) => { setState({ error: e.message }); setUpdating(false); });
      }, [files, sessionId]);

      useEffect(() => {
        let alive = true;
        let revision = 0;
        const run = (quiet) => { const n = ++revision; load(quiet).then(() => { if (alive && n === revision) setUpdating(false); }); };
        run(false);
        // 订阅状态文件变化：Host 每次工具或面板写入后重写它，面板自动重读
        const stop = subscribeChanges(files, sessionId, () => { if (alive) run(true); });
        return () => { alive = false; stop(); };
      }, [load, files, sessionId]);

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
      // 我没改动 → 静默重读；我有未保存修改 → 亮冲突横幅，让用户选重新加载或仍然覆盖。
      const dir = state.path ? state.path.replace(/\/?\.webgal-status\.json$/, '').replace(/^\.\//, '') || '.' : null;
      const snapshotHash = view === 'script' && target ? state.status?.sceneHashes?.[target.scene] : undefined;
      useEffect(() => {
        if (snapshotHash === undefined || snapshotHash === target?.hash || snapshotHash === hashText(target?.content ?? '')) return;
        if (target.content !== target.saved) { setTarget((cur) => (cur ? { ...cur, conflict: true } : cur)); return; }
        let alive = true;
        readText(files, sessionId, scenePath(dir, target.scene)).then((read) => {
          if (alive && !read.error) setTarget((cur) => (cur && cur.content === cur.saved ? { ...cur, content: read.value, saved: read.value, hash: hashText(read.value) } : cur));
        });
        return () => { alive = false; };
      }, [snapshotHash]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在快照指纹变化时跑

      /** 所有面板写入共用：busy 标记 + 失败进通知条；ignore 命中的错误由调用方自己处理（如冲突横幅）。 */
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
        content = React.createElement('p', { style: { fontSize: 13, color: T.label2, padding: 12 } }, t.loading);
      } else if (state.none) {
        content = React.createElement(CreateProject, { t, busy, create: (dirName, title) => guarded(async () => {
          setNotice({ kind: 'ok', text: await bridge.run({ a: 'init', dir: dirName, ...(title ? { title } : {}) }) });
          load(true); // 状态文件刚被创建，不一定触发 watch，主动重读
        }) });
      } else if (state.error) {
        content = React.createElement('p', { style: { fontSize: 13, padding: 12, color: T.error } }, t.readFailed + state.error);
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
        const updated = s.updatedAt ? new Date(s.updatedAt) : null;

        const restartPreview = () => guarded(async () => { setNotice({ kind: 'ok', text: await bridge.run({ a: 'preview', dir, action: 'restart' }) }); setFrameKey((k) => k + 1); });
        /** 打开脚本编辑：已有文件读原文，没有的用模板；chapterId 记住“这个场景还没登记到大纲”。 */
        const openScript = (scene, { jumpLine, chapterId, title } = {}) => guarded(async () => {
          let content = t.template(title ?? scene);
          if (sceneSet.has(scene)) {
            const read = await readText(files, sessionId, scenePath(dir, scene));
            if (read.error) throw new Error(read.error);
            content = read.value;
          }
          setTarget({ scene, content, saved: content, hash: hashText(content), conflict: false, jumpLine, chapterId: chapterId ?? null });
          setView('script');
        });
        const openChapter = (ch) => openScript(ch.scene || `${slug(ch.id)}.txt`, { chapterId: ch.scene ? null : ch.id, title: ch.title || ch.id });
        const CONFLICT = /^CONFLICT:/;
        /** force=false 带打开时记下的指纹，Host 发现文件变了就拒绝并转到冲突横幅；force=true 明知改了也要覆盖。 */
        const saveScript = (force) => guarded(async () => {
          if (!target) return;
          try {
            let text = await bridge.run({ a: 'write', dir, scene: target.scene, content: target.content, ...(force ? {} : { expectedHash: target.hash }) });
            // 章节还没登记场景文件时，首次保存顺手补进大纲
            if (target.chapterId) text += `\n${await bridge.run({ a: 'story', dir, patch: { chapters: chapters.map((c) => (c.id === target.chapterId ? { ...c, scene: target.scene } : c)) } })}`;
            setTarget((cur) => (cur ? { ...cur, saved: cur.content, hash: hashText(cur.content), conflict: false, chapterId: null } : cur));
            setNotice({ kind: 'ok', text });
            setFrameKey((k) => k + 1);
          } catch (error) {
            if (CONFLICT.test(error.message)) setTarget((cur) => (cur ? { ...cur, conflict: true } : cur));
            throw error;
          }
        }, CONFLICT);
        const importAssets = (kind, fileList, replace) => guarded(async () => {
          const lines = [];
          for (const blob of fileList) {
            const text = await bridge.run({ a: 'asset', dir, kind, ...(replace ? { replace } : {}) }, [blob]);
            // Host 不覆盖同名文件；用户确认后再提交一次覆盖。替换（replace）由 Host 强制覆盖，路径不变
            const kept = text.match(/^Kept existing game\/(\S+)/);
            lines.push(kept && window.confirm(t.overwriteAsk(kept[1])) ? await bridge.run({ a: 'asset', dir, kind, overwrite: true }, [blob]) : text);
          }
          setNotice({ kind: 'ok', text: lines.join('\n') });
        });
        const popOut = () => {
          if (!sidebarRight || !tabInfo?.tab?.id) return;
          const w = Math.min(1360, window.innerWidth - 80);
          const h = Math.min(860, window.innerHeight - 80);
          sidebarRight.float(tabInfo.tab.id, { x: Math.max(0, (window.innerWidth - w) / 2), y: Math.max(0, (window.innerHeight - h) / 2), width: w, height: h });
        };
        const dockBack = () => { if (sidebarRight && tabInfo?.panel?.id) sidebarRight.dock(tabInfo.panel.id); };

        const toolbar = React.createElement('div', { style: { ...style.row, minHeight: 38, borderBottom: `1px solid ${T.border}`, marginBottom: 10 } },
          React.createElement('div', { style: { flex: 1, minWidth: 0 } },
            React.createElement('strong', { style: { fontSize: 14, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.title),
            React.createElement('code', { style: { ...style.code, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, dir)),
          busy ? React.createElement('span', { style: { fontSize: 11, color: T.label2 } }, t.busy)
            : updating && React.createElement('span', { style: { fontSize: 11, color: T.label2 } }, t.updating),
          errors > 0 && React.createElement('span', { role: 'alert', style: { fontSize: 12, color: T.error, fontWeight: 600 } }, `${errors} ${t.needsFix}`),
          React.createElement(IconButton, { label: t.refresh, onClick: () => load(true) }, ICONS.refresh));

        const preview = s.preview
          ? React.createElement(Section, { title: 'WebGAL', actions: React.createElement('div', { style: style.row },
              React.createElement(IconButton, { label: t.reloadFrame, onClick: () => setFrameKey((k) => k + 1) }, ICONS.restart),
              tabInfo?.panel?.isFloating
                ? React.createElement(IconButton, { label: t.dockBack, onClick: dockBack }, ICONS.dock)
                : React.createElement(IconButton, { label: t.popOut, onClick: popOut, disabled: !sidebarRight }, ICONS.popOut),
              React.createElement(IconButton, { label: t.restartPreview, onClick: restartPreview }, ICONS.restart),
              React.createElement(IconButton, { label: t.stopPreview, onClick: () => guarded(async () => setNotice({ kind: 'ok', text: await bridge.run({ a: 'preview', dir, action: 'stop' }) })) }, ICONS.stop),
              React.createElement('a', { href: s.preview, target: '_blank', rel: 'noopener noreferrer', title: t.openPreview, 'aria-label': t.openPreview,
                style: { color: 'inherit', display: 'inline-flex', width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 6, flex: 'none' },
                onMouseEnter: (e) => { e.currentTarget.style.background = T.hover; }, onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; } }, ICONS.external)) },
            React.createElement(GameFrame, { url: s.preview, reloadKey: frameKey }),
            width > 0 && width < 720 && !tabInfo?.panel?.isFloating && React.createElement('p', { style: { margin: '6px 0 0', fontSize: 11, color: T.label2 } }, t.narrowHint))
          : React.createElement('p', { style: { margin: '0 0 16px', ...style.row } },
              React.createElement(Button, { primary: true, disabled: busy, onClick: () => guarded(async () => { setNotice({ kind: 'ok', text: await bridge.run({ a: 'preview', dir, action: 'start' }) }); setFrameKey((k) => k + 1); }) }, t.startPreview),
              React.createElement('span', { style: { fontSize: 12, color: T.label2 } }, t.noPreview));

        const diagnosticsSection = React.createElement(Section, { title: `${t.diagnostics} · ${errors} ${t.errors}, ${warnings} ${t.warnings}` },
          diagnostics.length === 0 ? React.createElement('span', { style: style.muted }, t.clean)
            : React.createElement('div', null,
              diagnostics.slice(0, MAX_SHOWN_DIAGNOSTICS).map((d, i) => React.createElement(Diagnostic, { key: i, d, t, onOpen: (diag) => openScript(diag.file, { jumpLine: diag.line }) })),
              hidden > 0 && React.createElement('div', { style: { fontSize: 12, color: T.label2, padding: '6px 0' } }, t.more(hidden))));

        const chapterButton = (label, scene, onClick) => React.createElement('button', { type: 'button', title: t.openScene(scene), onClick,
          style: { flex: 1, minWidth: 0, textAlign: 'left', padding: 0, border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label);
        const overview = React.createElement(React.Fragment, null,
          React.createElement(Section, { title: `${t.chapters} · ${(s.scenes ?? []).length} ${t.scenes}`,
            actions: React.createElement(Button, { onClick: () => { setOutlineKey((k) => k + 1); setView('outline'); } }, ICONS.edit, ' ', t.editOutline) },
            chapters.length === 0 ? React.createElement('span', { style: style.muted }, t.noOutline)
              : React.createElement('ul', { style: style.ul }, chapters.map((ch) => {
                const scene = ch.scene || `${slug(ch.id)}.txt`;
                return React.createElement('li', { key: ch.id, style: { marginBottom: 8 } },
                  React.createElement('div', { style: style.row },
                    chapterButton(React.createElement(React.Fragment, null, React.createElement('strong', null, ch.title || ch.id), ' ', React.createElement('code', { style: style.code }, scene)), scene, () => openChapter(ch)),
                    !sceneSet.has(scene) && React.createElement('span', { style: { fontSize: 11, color: T.warn } }, t.unwritten)),
                  ch.summary && React.createElement('div', { style: { color: T.label2, fontSize: 12, marginTop: 2 } }, ch.summary),
                  (ch.branches ?? []).length > 0 && React.createElement('div', { style: { fontSize: 11, color: T.label2, marginTop: 2 } },
                    `${t.branch}: ${ch.branches.map((b) => `${b.label ?? b.to}→${b.to}`).join(', ')}`));
              }))),
          React.createElement(Section, { title: `${t.characters} · ${characters.length}` },
            characters.length === 0 ? React.createElement('span', { style: style.muted }, '—')
              : React.createElement('ul', { style: style.ul }, characters.map((c) => React.createElement('li', { key: c.id }, c.name || c.id, c.role && React.createElement('span', { style: style.muted }, ` — ${c.role}`), c.figure && React.createElement('span', { style: style.muted }, ` [${c.figure}]`))))),
          React.createElement(Section, { title: t.assets },
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
              ASSET_KINDS.map((kind) => React.createElement(AssetZone, { key: kind, kind, files: assetFiles(kind), sources: s.assetSources ?? {}, accept: ACCEPT[kind], busy, t, onImport: importAssets })))));

        const body = view === 'script' && target
          ? React.createElement(ScriptEditor, { t, target, setTarget, diagnostics, busy, onSave: saveScript,
              onReload: () => guarded(async () => {
                const read = await readText(files, sessionId, scenePath(dir, target.scene));
                if (read.error) throw new Error(read.error);
                setTarget((cur) => (cur ? { ...cur, content: read.value, saved: read.value, hash: hashText(read.value), conflict: false } : cur));
              }),
              onClose: () => { setView('overview'); setTarget(null); } })
          : view === 'outline'
            ? React.createElement(OutlineEditor, { key: outlineKey, t, story, busy, onClose: () => setView('overview'),
                onSave: (patch, expectedHash) => guarded(async () => { setNotice({ kind: 'ok', text: await bridge.run({ a: 'story', dir, patch, expectedHash }) }); setView('overview'); load(true); }) })
            : overview;

        // 宽容器（弹出横屏/全屏）且在概览：游戏帧 + 诊断居左，其余居右；其他情况单列
        const wide = width >= WIDE_WIDTH && view === 'overview';
        content = React.createElement(React.Fragment, null,
          toolbar,
          React.createElement(Notice, { notice, t, onDismiss: () => setNotice(null) }),
          React.createElement('div', { style: wide ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 400px', gap: 20, alignItems: 'start' } : undefined },
            React.createElement('div', { style: { minWidth: 0 } }, preview, diagnosticsSection),
            React.createElement('div', { style: { minWidth: 0 } }, wide ? overview : body)),
          updated && React.createElement('div', { style: { fontSize: 11, color: T.label3, marginTop: 4 } }, `${t.lastUpdated} ${updated.toLocaleTimeString()}`));
      }

      return React.createElement('div', { ref: rootRef, style: { padding: '4px 12px 12px', fontSize: 13, lineHeight: 1.5, minWidth: 0 } }, content);
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote.workspaceFiles', 'remote.commands', 'fileUpload'],
      // 测试用：与 src/hash.js 做一致性比对；subscribeChanges 单测“卸载时 dispose 必须绑定调用”
      hashText,
      subscribeChanges,
      apply(ctx) {
        // 在 apply 时把要用的服务都取出来绑好，之后的回调不再碰 ctx：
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
