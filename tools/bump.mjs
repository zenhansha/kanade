// 版を1つ上げて、変えたことを記録する（js/version.js・sw.js・js/changelog.js を一緒に直す）
//   こまかな直し・作業の区切り： node tools/bump.mjs patch "直したこと" ["もう1つ" …]
//   新しい機能：               node tools/bump.mjs minor --title "見出し" --new "名前|説明|レッスンid" [--better "名前|説明|レッスンid"] [--fix "直したこと"]
//   大きな変更：               node tools/bump.mjs major --title … （書き方は同じ）
// 新しい機能を足したら：js/learn/course.js か more.js にレッスンを書く → node tools/record_lessons.mjs <レッスンid> で動画を撮る
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root), 'utf8'), write = (f, s) => fs.writeFileSync(new URL(f, root), s);
const [kind, ...rest] = process.argv.slice(2);
if (!['patch', 'minor', 'major'].includes(kind)) { console.error('使い方： node tools/bump.mjs patch|minor|major …（くわしくはこのファイルの頭）'); process.exit(1); }
const items = [];
let title = null;
const item = (k, s) => { const [ja, desc, lesson] = s.split('|').map(x => x.trim()); items.push({ kind: k, ja, ...(desc ? { desc } : {}), ...(lesson ? { lesson } : {}) }); };
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === '--title') title = rest[++i]; else if (a === '--new') item('new', rest[++i]); else if (a === '--better') item('better', rest[++i]); else if (a === '--fix') item('fix', rest[++i]); else item(kind === 'patch' ? 'fix' : 'better', a);
}
if (!items.length) { console.error('変えたことを書いてください'); process.exit(1); }
if (kind !== 'patch' && !title) { console.error('--title "見出し" を付けてください'); process.exit(1); }

const ver = read('js/version.js'), old = ver.match(/VERSION = '(\d+)\.(\d+)\.(\d+)'/).slice(1).map(Number);
const v = (kind === 'major' ? [old[0] + 1, 0, 0] : kind === 'minor' ? [old[0], old[1] + 1, 0] : [old[0], old[1], old[2] + 1]).join('.');
const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const entry = `  { v: '${v}', date: '${date}',${kind === 'patch' ? '' : ` title: ${q(title)},`} items: [\n${items.map(it => `    { ${Object.entries(it).map(([k, x]) => `${k}: ${q(x)}`).join(', ')} },\n`).join('')}  ] },\n`;
const log = read('js/changelog.js'), head = 'export const RELEASES = [\n';
if (log.split(head).length !== 2) throw new Error('changelog.js の形が違います');
write('js/changelog.js', log.replace(head, () => head + entry));
write('js/version.js', ver.replace(/VERSION = '[\d.]+'/, `VERSION = '${v}'`).replace(/DATE = '[\d-]+'/, `DATE = '${date}'`));
write('sw.js', read('sw.js').replace(/kanade-app-v[\d.]+'/, `kanade-app-v${v}'`));
console.log(`${old.join('.')} → ${v}`);
for (const it of items) if (it.kind === 'new' && !it.lesson) console.log(`※「${it.ja}」にレッスンがありません（はじめてコースか、やりたいことから探すに足す）`);
