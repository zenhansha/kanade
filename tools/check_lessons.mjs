// レッスンを、見本の動きで最後まで通して確かめる（書きまちがい・アプリの変更で動かなくなった手順を見つける）
//   node tools/check_lessons.mjs [レッスンid …] [--w=1080 --h=676] [--speed=8] [--pref=ribbonStyle:classic]
import { serve, open, lessonIds, args } from './lib_browser.mjs';

const { ids, opt } = args(), list = await lessonIds(ids), sv = await serve();
const { p, errs, close } = await open(sv.url, { w: +(opt.w || 1080), h: +(opt.h || 676) });
if (opt.pref) await p.evaluate(([k, v]) => window.kanade.prefs.set(k, v), opt.pref.split(':'));
let bad = 0;
for (const id of list) {
  const r = await p.evaluate(async (id, speed) => {
    const a = window.kanade, m = await import('/js/learn/lessons.js');
    a.guide.fails = [];
    const ok = await a.guide.demo(m.LESSON[id], { rec: true, speed, title: false });
    a.guide.leave();
    return { ok, fails: a.guide.fails };
  }, id, +(opt.speed || 8));
  if (!r.ok) { bad++; console.log('✗', id, r.fails.join(' / ')); } else if (opt.v) console.log('✓', id);
}
console.log(`${list.length - bad} / ${list.length} 本が最後まで通りました`, errs.length ? [...new Set(errs)].slice(0, 5) : '');
await close(); sv.close();
process.exitCode = bad ? 1 : 0;
