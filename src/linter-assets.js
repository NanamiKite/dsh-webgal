/** 指令 → 资源目录（docs.openwebgal.com 资源目录说明 + audio 页：playEffect 的音效放在 vocal）。 */
export const ASSET_COMMANDS = {
  bgm: 'bgm',
  changeBg: 'background',
  changeFigure: 'figure',
  changeFigureDiff: 'figure',
  miniAvatar: 'figure',
  playEffect: 'vocal',
  unlockBgm: 'bgm',
  unlockCg: 'figure',
};

/** 对白里 -xxx.ogg 这类参数是语音文件（audio 页：把配音放到 vocal 后在对话上加 -文件名）。 */
const AUDIO_EXT = /\.(ogg|mp3|wav|m4a|flac|opus)$/i;

/** 诊断里最多列出的可用文件数，避免大目录撑爆输出。 */
const MAX_SUGGESTIONS = 8;

/** webgal_asset 能生成的资源目录 → kind；缺失时在诊断里提示 Agent 直接补齐。 */
const GENERATABLE = { background: 'background', figure: 'figure', bgm: 'bgm', vocal: 'vocal' };
const canGenerate = dir => dir in GENERATABLE;

/** 去掉查询串（如 ?type=spine）、开头的 ./，统一为 / 分隔。 */
export function normalizeRef(ref) {
  return ref.replace(/[?#].*$/, '').replace(/^\.\//, '').replace(/\\/g, '/');
}

/**
 * 第二层：资源引用检查，纯函数。
 * @param file 场景文件相对路径
 * @param statements parseScene 结果
 * @param assets scanAssetDirs 结果：{ <dir>: [相对路径] }，做精确字符串匹配以保证跨平台确定性
 */
export function checkAssets(file, statements, assets) {
  const diagnostics = [];
  const report = (s, dir, ref, what) => {
    const files = assets[dir] ?? [];
    if (files.includes(ref)) return;
    const cased = files.find(f => f.toLowerCase() === ref.toLowerCase());
    const hint = cased
      ? ` Did you mean "${cased}"? Asset paths are case-sensitive.`
      : files.length
        ? ` Available in game/${dir}/: ${files.slice(0, MAX_SUGGESTIONS).join(', ')}${files.length > MAX_SUGGESTIONS ? ` (+${files.length - MAX_SUGGESTIONS} more)` : ''}.`
        : ` game/${dir}/ is empty.`;
    diagnostics.push({ file, line: s.line, severity: 'error', code: 'ASSET_NOT_FOUND', message: `${what} references game/${dir}/${ref}, which does not exist.${hint}${canGenerate(dir) ? ` Generate it with webgal_asset (kind "${GENERATABLE[dir]}").` : ''}` });
  };
  for (const s of statements) {
    if (s.kind === 'dialogue') {
      for (const arg of s.args) if (AUDIO_EXT.test(arg)) report(s, 'vocal', arg.slice(1), 'voice');
      continue;
    }
    if (s.kind !== 'command') continue;
    if (s.command === 'character') {
      const name = s.content.split('.')[0];
      if (name && name !== 'none') report(s, 'figure', `${name}/figure.json`, `character "${name}"`);
      continue;
    }
    const dir = ASSET_COMMANDS[s.command];
    if (!dir) continue;
    const ref = normalizeRef(s.content);
    if (ref === '' || ref === 'none') continue;
    report(s, dir, ref, s.command);
  }
  return diagnostics;
}
