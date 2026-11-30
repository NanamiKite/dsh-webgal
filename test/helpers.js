import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 在临时目录构造一个 WebGAL 工程：键为相对路径（以 / 结尾表示目录），值为文件内容（undefined 表示不创建该文件）。测试结束后自动删除。 */
export function makeProject(t, files = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'webgal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    if (content === undefined) continue;
    const full = path.join(dir, rel);
    if (rel.endsWith('/')) mkdirSync(full, { recursive: true });
    else {
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
  }
  return dir;
}

/** 最小合法工程：start.txt 跳到 chapter2.txt，引用的资源都存在。 */
export const VALID_PROJECT = {
  'game/config.txt': 'Game_name:Test;\n',
  'game/scene/start.txt': [
    '; 开场',
    'changeBg:bg/room.jpg -next;',
    'changeFigure:hero/smile.png -left -id=hero;',
    'bgm:summer.mp3;',
    'Hachiman:Just arrived -V3.ogg;',
    'playEffect:rain.wav -id=rain;',
    'choose:Go to the shop:chapter2.txt|Stay home:home;',
    'label:home;',
    'jumpLabel:end;',
    'label:end;',
    'changeScene:chapter2.txt;',
    '',
  ].join('\n'),
  'game/scene/chapter2.txt': 'WebGAL:Chapter two;\nchangeScene:start.txt;\n',
  'game/background/bg/room.jpg': '',
  'game/figure/hero/smile.png': '',
  'game/figure/hero/figure.json': '{}',
  'game/bgm/summer.mp3': '',
  'game/vocal/V3.ogg': '',
  'game/vocal/rain.wav': '',
};
