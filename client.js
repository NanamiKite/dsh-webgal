/**
 * dsh-webgal 浏览器半侧（手写 loader-factory，无构建步骤）。
 *
 * 协议：window.__ModuleLoader__.load({ id: <裸包名>, factory(require) => module.exports })，
 * id 必须等于 Loader 行的包名。factory 的 require 由模块表注入，这里只用 react。
 *
 * 职责：往右侧边栏注册一个「WebGAL」页签类型，显示当前工程的剧本大纲、
 * 场景与资源计数、lint 诊断，并提供「打开预览」按钮。
 *
 * 数据来源：Host 侧每个工具执行后写在工程根目录的 .webgal-status.json（src/status.js）。
 * 面板只读这一个文件，不重复任何校验逻辑。定位方式：用 DSH 自带的
 * remote.workspaceFiles.search 在会话工作区内找状态文件，再 read 读取——
 * 相对路径由 Host 按会话工作区根解析，浏览器侧不需要知道绝对路径。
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

    const STRINGS = {
      zh: {
        tabTitle: 'WebGAL 工程', guideTitle: 'WebGAL 工程', guideDescription: '剧本大纲、场景状态与本地预览',
        loading: '正在读取工程状态…',
        noProject: '当前会话的工作区内没有 WebGAL 工程。让 Agent 调用 webgal_init 创建一个。',
        readFailed: '读取工程状态失败：',
        empty: '工程还没有大纲。让 Agent 调用 webgal_story 写人物和章节。',
        characters: '人物', chapters: '章节', scenes: '场景', assets: '资源', diagnostics: '诊断',
        clean: '没有问题。', noPreview: '预览未启动。让 Agent 调用 webgal_preview（action: start）。',
        openPreview: '打开预览', refresh: '刷新', branch: '分支', errors: '错误', warnings: '警告',
      },
      en: {
        tabTitle: 'WebGAL project', guideTitle: 'WebGAL project', guideDescription: 'Story outline, scene status and local preview',
        loading: 'Reading project status…',
        noProject: 'No WebGAL project in this session\'s workspace. Ask the agent to run webgal_init.',
        readFailed: 'Failed to read project status: ',
        empty: 'No outline yet. Ask the agent to run webgal_story to add characters and chapters.',
        characters: 'Characters', chapters: 'Chapters', scenes: 'Scenes', assets: 'Assets', diagnostics: 'Diagnostics',
        clean: 'No issues.', noPreview: 'Preview is not running. Ask the agent to run webgal_preview (action: start).',
        openPreview: 'Open preview', refresh: 'Refresh', branch: 'branches', errors: 'errors', warnings: 'warnings',
      },
    };
    /** DSH LocaleSnapshot.active 是 'zh-CN' / 'en' 这类 id。 */
    const zh = (locale) => String(locale ?? '').toLowerCase().startsWith('zh');
    const strings = (locale) => (zh(locale) ? STRINGS.zh : STRINGS.en);

    /** 在会话工作区内定位状态文件并读取；返回 { status } 或 { error } 或 { none: true }。 */
    async function loadStatus(files, sessionId) {
      const found = await files.search(sessionId, { query: STATUS_FILE, includeHidden: true });
      if (!found.ok) return { error: describe(found.error) };
      const hits = found.value.matches.filter((m) => m.path === STATUS_FILE || m.path.endsWith(`/${STATUS_FILE}`));
      if (hits.length === 0) return { none: true };
      // 多个工程时取路径最短的（最靠近工作区根）
      const rel = hits.map((m) => m.path.split('/').join('/')).sort((a, b) => a.length - b.length)[0];
      const page = await files.read(sessionId, rel, { offset: 1, limit: 4000 });
      if (!page.ok) return { error: describe(page.error) };
      try {
        return { status: JSON.parse(page.value.text), path: rel };
      } catch (error) {
        return { error: error.message };
      }
    }

    const describe = (error) => error?.message ?? String(error);

    const style = {
      h4: { margin: '0 0 6px', fontSize: 12, opacity: 0.7, fontWeight: 600, letterSpacing: 0.02 },
      muted: { opacity: 0.65 },
      ul: { margin: 0, padding: '0 0 0 16px' },
      code: { fontSize: 11, opacity: 0.7 },
    };

    function Section({ title, children }) {
      return React.createElement('section', { style: { marginBottom: 14 } },
        title && React.createElement('h4', { style: style.h4 }, title), children);
    }

    function Diagnostic({ d, t }) {
      const color = d.severity === 'error' ? 'var(--dsw-alias-color-danger, #d64545)' : 'var(--dsw-alias-color-warning, #c98a1b)';
      return React.createElement('div', { style: { fontSize: 12, lineHeight: 1.5, padding: '4px 0', borderBottom: '1px solid var(--dsw-alias-color-border, rgba(127,127,127,0.2))' } },
        React.createElement('span', { style: { color, fontWeight: 600 } }, (d.severity === 'error' ? t.errors : t.warnings) + ' '),
        React.createElement('code', { style: style.code }, `${d.file}:${d.line}`),
        ' ', React.createElement('span', { style: style.muted }, d.code),
        React.createElement('div', { style: { opacity: 0.85, marginTop: 2 } }, d.message));
    }

    function Panel({ sessionId, files, locale }) {
      const t = strings(locale);
      const [state, setState] = useState({ phase: 'loading' });
      const [tick, setTick] = useState(0);
      useEffect(() => {
        let alive = true;
        setState({ phase: 'loading' });
        loadStatus(files, sessionId).then((r) => { if (alive) setState(r); }, (e) => { if (alive) setState({ error: e.message }); });
        return () => { alive = false; };
      }, [sessionId, files, tick]);

      const button = (label, onClick, primary) => React.createElement('button', {
        type: 'button', onClick,
        style: {
          padding: '6px 12px', borderRadius: 8, fontSize: 12, cursor: 'pointer',
          border: '1px solid var(--dsw-alias-color-border, rgba(127,127,127,0.35))',
          background: primary ? 'var(--dsw-alias-color-accent, #4c6ef5)' : 'transparent',
          color: primary ? '#fff' : 'inherit',
        },
      }, label);

      if (state.phase === 'loading') return React.createElement('p', { style: { fontSize: 13, ...style.muted, padding: 12 } }, t.loading);
      if (state.none) return React.createElement('p', { style: { fontSize: 13, opacity: 0.8, padding: 12 } }, t.noProject);
      if (state.error) return React.createElement('p', { style: { fontSize: 13, padding: 12, color: 'var(--dsw-alias-color-danger, #d64545)' } }, t.readFailed + state.error);

      const s = state.status;
      const story = s.story ?? {};
      const characters = story.characters ?? [];
      const chapters = story.chapters ?? [];
      const diagnostics = s.diagnostics ?? [];
      const assets = Object.entries(s.assets ?? {});
      const errors = diagnostics.filter((d) => d.severity === 'error').length;
      const warnings = diagnostics.filter((d) => d.severity === 'warning').length;

      return React.createElement('div', { style: { padding: 12, fontSize: 13, lineHeight: 1.5 } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 } },
          React.createElement('strong', { style: { fontSize: 15 } }, s.title),
          React.createElement('span', { style: { flex: 1 } }),
          button(t.refresh, () => setTick((n) => n + 1))),
        s.preview
          ? React.createElement('p', { style: { margin: '0 0 10px' } },
            button(t.openPreview, () => window.open(s.preview, '_blank'), true),
            React.createElement('code', { style: { ...style.code, marginLeft: 8 } }, s.preview))
          : React.createElement('p', { style: { margin: '0 0 10px', fontSize: 12, ...style.muted } }, t.noPreview),
        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
          React.createElement('div', null,
            React.createElement(Section, { title: t.characters },
              characters.length === 0 ? React.createElement('span', { style: style.muted }, '—')
                : React.createElement('ul', { style: style.ul }, characters.map((c) => React.createElement('li', { key: c.id }, c.name || c.id, c.role && React.createElement('span', { style: style.muted }, ` — ${c.role}`))))),
            React.createElement(Section, { title: `${t.assets} · ${t.scenes}` },
              React.createElement('div', { style: { fontSize: 12, opacity: 0.8 } }, assets.map(([dir, n]) => `${dir} ${n}`).join(' · ') || '—'),
              React.createElement('div', { style: { marginTop: 2, ...style.muted } }, `${(s.scenes ?? []).length} ${t.scenes}`))),
          React.createElement('div', null,
            React.createElement(Section, { title: t.chapters },
              chapters.length === 0 ? React.createElement('span', { style: style.muted }, t.empty)
                : React.createElement('ul', { style: style.ul }, chapters.map((ch) => React.createElement('li', { key: ch.id, style: { marginBottom: 6 } },
                  React.createElement('div', null, React.createElement('strong', null, ch.title || ch.id), ' ', React.createElement('code', { style: style.code }, ch.scene ?? ch.id)),
                  ch.summary && React.createElement('div', { style: { opacity: 0.75, fontSize: 12, marginTop: 2 } }, ch.summary),
                  (ch.branches ?? []).length > 0 && React.createElement('div', { style: { fontSize: 11, ...style.muted, marginTop: 2 } },
                    `${t.branch}: ${ch.branches.map((b) => `${b.label ?? b.to}→${b.to}`).join(', ')}`))))))),
        React.createElement(Section, { title: `${t.diagnostics} (${errors} ${t.errors}, ${warnings} ${t.warnings})` },
          diagnostics.length === 0 ? React.createElement('span', { style: { opacity: 0.7 } }, t.clean)
            : React.createElement('div', null, diagnostics.slice(0, 50).map((d, i) => React.createElement(Diagnostic, { key: i, d, t })))));
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        const localeOf = () => ctx.locale.getSnapshot().active;
        const t = (key) => strings(localeOf())[key] ?? key;
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID, kind: KIND, priority: 'extension',
          title: () => t('tabTitle'),
          guide: [{ id: 'project', order: 30, title: () => t('guideTitle'), description: () => t('guideDescription') }],
        }), 'webgal: tab type');

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: ID, locale: NS,
          inject: (sessionId) => ({ sessionId, files: ctx.remote.workspaceFiles, locale: localeOf() }),
        }, Panel)), 'webgal: panel body');
      },
    };
  },
});
