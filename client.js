/**
 * dsh-webgal 浏览器半侧（手写 loader-factory，无构建步骤）。
 *
 * 协议：window.__ModuleLoader__.load({ id: <裸包名>, factory(require) => module.exports })，
 * id 必须等于 Loader 行的包名。factory 的 require 由模块表注入，这里只用 react。
 *
 * 职责：往右侧边栏注册一个「WebGAL 工程」页签类型，显示当前工程的剧本大纲、
 * 场景与资源计数、lint 诊断，并提供「打开预览」按钮。
 *
 * 数据来源：Host 侧每个工具执行后写在工程根目录的 .webgal-status.json（src/status.js）。
 * 面板只读这一个文件，不重复任何校验逻辑。定位方式：用 DSH 自带的
 * remote.workspaceFiles.search 在会话工作区内找状态文件，再 read 读取——
 * 相对路径由 Host 按会话工作区根解析，浏览器侧不需要知道绝对路径。
 * 文件变化通过 remote.workspaceFiles.changes 订阅，Agent 每次调用工具后面板自动更新。
 *
 * 主题：只用宿主 design-platform.css 里实际存在的 --dsw-alias-* token。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-webgal',
  factory: (require) => {
    const React = require('react');
    const { useEffect, useState } = React;

    const ID = '@local/dsh-webgal';
    const KIND = 'webgal';
    const NS = 'webgalPanel';
    const STATUS_FILE = '.webgal-status.json';
    const MAX_SHOWN_DIAGNOSTICS = 50;

    const STRINGS = {
      zh: {
        tabTitle: 'WebGAL 工程', guideTitle: 'WebGAL 工程', guideDescription: '剧本大纲、场景状态与本地预览',
        loading: '正在读取工程状态…', updating: '更新中…',
        noProject: '当前会话的工作区内还没有 WebGAL 工程。',
        noProjectSteps: ['让 Agent 调用 webgal_init 创建工程', '用 webgal_story 写人物和章节', '逐章用 webgal_write_scene 写剧本'],
        readFailed: '读取工程状态失败：',
        noOutline: '还没有大纲。让 Agent 调用 webgal_story 写人物和章节。',
        characters: '人物', chapters: '章节', assets: '资源', scenes: '场景', diagnostics: '诊断',
        needsFix: '个错误需要修复', clean: '检查通过，没有问题。',
        noPreview: '预览尚未启动。让 Agent 启动 webgal_preview 后这里会出现打开按钮。',
        openPreview: '打开预览', refresh: '刷新',
        error: '错误', warning: '警告', errors: '个错误', warnings: '个警告',
        more: (n) => `还有 ${n} 条，完整列表见 Agent 输出。`,
        branch: '分支', unwritten: '未写', lastUpdated: '最后更新',
      },
      en: {
        tabTitle: 'WebGAL project', guideTitle: 'WebGAL project', guideDescription: 'Story outline, scene status and local preview',
        loading: 'Reading project status…', updating: 'Updating…',
        noProject: 'No WebGAL project in this session\'s workspace yet.',
        noProjectSteps: ['Ask the agent to run webgal_init', 'Add characters and chapters with webgal_story', 'Write each chapter with webgal_write_scene'],
        readFailed: 'Failed to read project status: ',
        noOutline: 'No outline yet. Ask the agent to run webgal_story to add characters and chapters.',
        characters: 'Characters', chapters: 'Chapters', assets: 'Assets', scenes: 'scenes', diagnostics: 'Diagnostics',
        needsFix: 'errors need fixing', clean: 'All checks passed.',
        noPreview: 'Preview is not running. Once the agent starts webgal_preview, an open button appears here.',
        openPreview: 'Open preview', refresh: 'Refresh',
        error: 'error', warning: 'warning', errors: 'errors', warnings: 'warnings',
        more: (n) => `${n} more; see the agent output for the full list.`,
        branch: 'branches', unwritten: 'unwritten', lastUpdated: 'Updated',
      },
    };
    const zh = (locale) => String(locale ?? '').toLowerCase().startsWith('zh');
    const strings = (locale) => (zh(locale) ? STRINGS.zh : STRINGS.en);

    // 主题 token：全部来自宿主 design-platform.css 的 --dsw-alias-* 层。
    const T = {
      error: 'var(--dsw-alias-state-error-primary)',
      warn: 'var(--dsw-alias-state-warn-label)',
      primaryFill: 'var(--dsw-alias-button-primary-fill)',
      primaryHover: 'var(--dsw-alias-button-primary-hover)',
      onColor: 'var(--dsw-alias-label-on-color)',
      border: 'var(--dsw-alias-border-l1)',
      label2: 'var(--dsw-alias-label-secondary)',
      label3: 'var(--dsw-alias-label-tertiary)',
      hover: 'var(--dsw-alias-interactive-bg-hover)',
    };

    const describe = (error) => error?.message ?? String(error);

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
      const page = await files.read(sessionId, rel, { offset: 1, limit: 4000 });
      if (!page.ok) return { error: describe(page.error) };
      if (!page.value.eof) return { error: 'status file exceeds one page' };
      try {
        const status = JSON.parse(page.value.text);
        // 快照说有预览，但服务可能已经随插件重载停了：探活，不通就不显示按钮
        if (status.preview && !(await previewAlive(status.preview))) status.preview = null;
        return { status, path: rel };
      } catch (error) {
        return { error: error.message };
      }
    }

    const style = {
      h4: { margin: '0 0 6px', fontSize: 12, color: T.label3, fontWeight: 600, letterSpacing: 0.02, textTransform: 'uppercase' },
      ul: { margin: 0, padding: '0 0 0 16px' },
      code: { fontSize: 11, color: T.label2, overflowWrap: 'anywhere' },
      muted: { color: T.label2 },
      section: { marginBottom: 16, minWidth: 0 },
    };

    function Section({ title, children }) {
      return React.createElement('section', { style: style.section },
        title && React.createElement('h4', { style: style.h4 }, title), children);
    }

    function Diagnostic({ d, t }) {
      return React.createElement('div', { style: { fontSize: 13, lineHeight: 1.5, padding: '6px 0', borderBottom: `1px solid ${T.border}` } },
        React.createElement('div', null,
          React.createElement('span', { style: { color: d.severity === 'error' ? T.error : T.warn, fontWeight: 600 } }, d.severity === 'error' ? t.error : t.warning),
          ' ', React.createElement('code', { style: style.code }, `${d.file}:${d.line}`),
          ' ', React.createElement('span', { style: style.muted }, d.code)),
        React.createElement('div', { style: { color: T.label2, marginTop: 2 } }, d.message));
    }

    /** 28×28 工具钮，与宿主侧栏页面的工具钮一致。 */
    function IconButton({ label, onClick, children }) {
      return React.createElement('button', {
        type: 'button', title: label, 'aria-label': label, onClick,
        style: {
          width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          borderRadius: 6, cursor: 'pointer', border: 'none', background: 'transparent', color: 'inherit', padding: 0,
        },
        onMouseEnter: (e) => { e.currentTarget.style.background = T.hover; },
        onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
      }, children);
    }

    const REFRESH_ICON = React.createElement('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
      React.createElement('path', { d: 'M13 8a5 5 0 1 1-1.5-3.5M13 2v3h-3', strokeLinecap: 'round', strokeLinejoin: 'round' }));

    function Panel({ sessionId, files, locale, useTabInfo }) {
      const t = strings(locale);
      const [state, setState] = useState({ phase: 'loading' });
      const [updating, setUpdating] = useState(false);
      // 宿主框架注入的 useTabInfo() 返回当前页签记录，tab.actions.bindCommands 把刷新挂到 page.refresh 快捷键
      const tabInfo = useTabInfo?.();
      const bindCommands = tabInfo?.tab?.actions?.bindCommands;
      const tabVisible = tabInfo?.tab?.visible;

      const load = React.useCallback((quiet) => {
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
        // 订阅状态文件变化：Agent 每次调用工具后 Host 重写它，面板自动重读
        let unsubscribe;
        (async () => {
          try {
            const changes = await files.changes(sessionId, STATUS_FILE);
            if (!alive) return;
            unsubscribe = changes.unsubscribe ?? changes.dispose;
            for await (const frame of changes) {
              if (!alive) break;
              // 契约（WorkspaceFileWatchFrame）：先 { kind: 'ready' }，之后每次文件失效 { kind: 'change', change }
              if (frame?.kind === 'change') run(true);
            }
          } catch { /* 流不可用：退回手动刷新 */ }
        })();
        return () => { alive = false; unsubscribe?.(); };
      }, [load, files, sessionId]);

      // 页签重新可见时重读（后台时不更新），刷新命令绑定到宿主快捷键
      useEffect(() => { if (tabVisible) load(true); }, [tabVisible, load]);
      useEffect(() => { if (!bindCommands) return; return bindCommands({ refresh: () => load(true) }); }, [bindCommands, load]);

      if (state.phase === 'loading') return React.createElement('p', { style: { fontSize: 13, color: T.label2, padding: 12 } }, t.loading);
      if (state.none) return React.createElement('div', { style: { padding: 12, fontSize: 13, lineHeight: 1.6 } },
        React.createElement('p', { style: { margin: '0 0 8px' } }, t.noProject),
        React.createElement('ol', { style: { margin: 0, padding: '0 0 0 18px', color: T.label2 } }, t.noProjectSteps.map((s) => React.createElement('li', { key: s }, s))));
      if (state.error) return React.createElement('p', { style: { fontSize: 13, padding: 12, color: T.error } }, t.readFailed + state.error);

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
      const assets = Object.entries(s.assets ?? {}).filter(([dir]) => dir !== 'scene');
      const sceneSet = new Set(s.scenes ?? []);
      const rel = state.path.replace(/\/?\.webgal-status\.json$/, '').replace(/^\.\//, '') || '.';
      const updated = s.updatedAt ? new Date(s.updatedAt) : null;

      return React.createElement('div', { style: { padding: '4px 12px 12px', fontSize: 13, lineHeight: 1.5 } },
        // 头部：标题 + 路径 + 刷新钮
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, borderBottom: `1px solid ${T.border}`, marginBottom: 10 } },
          React.createElement('div', { style: { flex: 1, minWidth: 0 } },
            React.createElement('strong', { style: { fontSize: 14, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.title),
            React.createElement('div', { style: { ...style.code, overflowWrap: 'anywhere' } }, rel)),
          updating && React.createElement('span', { style: { fontSize: 11, color: T.label3 } }, t.updating),
          React.createElement(IconButton, { label: t.refresh, onClick: () => load(true) }, REFRESH_ICON)),

        // 状态摘要：有错醒目，干净一行
        errors > 0
          ? React.createElement('div', { role: 'alert', style: { color: T.error, fontWeight: 600, margin: '0 0 10px' } }, `${errors} ${t.needsFix}`)
          : React.createElement('div', { style: { color: T.label2, margin: '0 0 10px' } }, t.clean),

        // 预览
        s.preview
          ? React.createElement('p', { style: { margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            React.createElement('a', { href: s.preview, target: '_blank', rel: 'noopener noreferrer',
              style: { padding: '6px 12px', borderRadius: 8, fontSize: 12, textDecoration: 'none', background: T.primaryFill, color: T.onColor } }, t.openPreview),
            React.createElement('code', { style: style.code }, s.preview))
          : React.createElement('p', { style: { margin: '0 0 12px', fontSize: 12, color: T.label2 } }, t.noPreview),

        // 单列：章节（主内容）在最前
        React.createElement(Section, { title: `${t.chapters} · ${(s.scenes ?? []).length} ${t.scenes}` },
          chapters.length === 0 ? React.createElement('span', { style: style.muted }, t.noOutline)
            : React.createElement('ul', { style: style.ul }, chapters.map((ch) => {
              const written = ch.scene ? sceneSet.has(ch.scene) : null;
              return React.createElement('li', { key: ch.id, style: { marginBottom: 8 } },
                React.createElement('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6 } },
                  React.createElement('span', null, React.createElement('strong', null, ch.title || ch.id), ' ', React.createElement('code', { style: style.code }, ch.scene ?? ch.id)),
                  written === false && React.createElement('span', { style: { fontSize: 11, color: T.warn } }, t.unwritten)),
                ch.summary && React.createElement('div', { style: { color: T.label2, fontSize: 12, marginTop: 2 } }, ch.summary),
                (ch.branches ?? []).length > 0 && React.createElement('div', { style: { fontSize: 11, color: T.label3, marginTop: 2 } },
                  `${t.branch}: ${ch.branches.map((b) => `${b.label ?? b.to}→${b.to}`).join(', ')}`));
            }))),

        React.createElement(Section, { title: `${t.characters} · ${characters.length}` },
          characters.length === 0 ? React.createElement('span', { style: style.muted }, '—')
            : React.createElement('ul', { style: style.ul }, characters.map((c) => React.createElement('li', { key: c.id }, c.name || c.id, c.role && React.createElement('span', { style: style.muted }, ` — ${c.role}`))))),

        React.createElement(Section, { title: `${t.assets} · ${assets.reduce((n, [, c]) => n + c, 0)}` },
          assets.length === 0 ? React.createElement('span', { style: style.muted }, '—')
            : React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 12px', fontSize: 12, color: T.label2 } },
              assets.map(([dir, n]) => React.createElement('span', { key: dir }, `${dir} `, React.createElement('strong', { style: { color: 'inherit' } }, n))))),

        React.createElement(Section, { title: `${t.diagnostics} · ${errors} ${t.errors}, ${warnings} ${t.warnings}` },
          diagnostics.length === 0 ? React.createElement('span', { style: style.muted }, t.clean)
            : React.createElement('div', null,
              diagnostics.slice(0, MAX_SHOWN_DIAGNOSTICS).map((d, i) => React.createElement(Diagnostic, { key: i, d, t })),
              hidden > 0 && React.createElement('div', { style: { fontSize: 12, color: T.label3, padding: '6px 0' } }, t.more(hidden)))),

        updated && React.createElement('div', { style: { fontSize: 11, color: T.label3, marginTop: 4 } }, `${t.lastUpdated} ${updated.toLocaleTimeString()}`));
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        const localeOf = () => ctx.locale.getSnapshot().active;
        const t = (key) => strings(localeOf())[key] ?? key;
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID, kind: KIND, priority: 'extension',
          title: () => t('tabTitle'),
          guide: [{
            id: 'project', order: 30, title: () => t('guideTitle'), description: () => t('guideDescription'),
            icon: () => React.createElement('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
              React.createElement('path', { d: 'M2 3.5h12a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H9l-3 2.5V11.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z', strokeLinejoin: 'round' })),
          }],
        }), 'webgal: tab type');

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: ID, locale: NS,
          inject: (sessionId) => ({ sessionId, files: ctx.remote.workspaceFiles, locale: localeOf() }),
        }, Panel)), 'webgal: panel body');
      },
    };
  },
});
