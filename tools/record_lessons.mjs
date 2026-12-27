// レッスンの動画を撮る：見本の動き（guide.demo）を画面のない Chrome で録画して、videos/<id>.mp4 と videos/<id>.jpg にする
//   node tools/record_lessons.mjs <レッスンid …>     指定したものを撮る
//   node tools/record_lessons.mjs --missing           まだ動画のないものだけ
//   node tools/record_lessons.mjs --all [--jobs=2]    全部撮り直す（ほぼ動画の長さだけ時間がかかる）
// 要るもの：Google Chrome と ffmpeg
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { serve, open, lessonIds, args, ROOT } from './lib_browser.mjs';

const { ids, opt } = args(), OUT = path.join(ROOT, 'videos');
if (!ids.length && !opt.all && !opt.missing) { console.log('レッスンの id か、--missing か --all を付けてください'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
let list = await lessonIds(ids);
if (opt.missing) list = list.filter(id => !['mp4', 'jpg'].every(x => fs.existsSync(path.join(OUT, `${id}.${x}`))));
const W = 1080, H = 676, SCALE = +(opt.scale || 1.5), sv = await serve(), bad = [];

const FPS = 20;
const ffmpeg = (a, pipe = null) => new Promise((done, ng) => {
  const c = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { stdio: [pipe ? 'pipe' : 'ignore', 'inherit', 'inherit'] });
  if (pipe) (async () => { let last = null, buf = null; for (const f of pipe) { if (f !== last) buf = Buffer.from((last = f).d, 'base64'); if (!c.stdin.write(buf)) await new Promise(r => c.stdin.once('drain', r)); } c.stdin.end(); })().catch(ng);
  try { os.setPriority(c.pid, os.constants.priority.PRIORITY_LOW); } catch (e) { /* なくてもよい */ }
  c.on('error', ng); c.on('close', k => (k ? ng(new Error('ffmpeg ' + k)) : done()));
});
async function record(id, tries = 2) {
  const { p, close } = await open(sv.url, { w: W, h: H, scale: SCALE, docs: true });
  const cdp = await p.createCDPSession(), fr = [];
  try {
    // すぐ返事をしないと次の絵が届かないので、撮っている間はメモリーにためるだけにする
    cdp.on('Page.screencastFrame', (f) => { cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); fr.push({ d: f.data, t: f.metadata.timestamp }); });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92 });
    const r = await p.evaluate(async (id) => {
      const a = window.kanade, m = await import('/js/learn/lessons.js');
      a.guide.fails = [];
      const t0 = Date.now(), ok = await a.guide.demo(m.LESSON[id], { rec: true });
      return { ok, fails: a.guide.fails, t0: t0 / 1000, t1: Date.now() / 1000 };
    }, id);
    await cdp.send('Page.stopScreencast');
    if (!r.ok) throw new Error(r.fails.join(' / '));
    // 絵は変わったときだけ届くので、1/FPS 秒ごとに「そのとき見えていた絵」を並べて渡す
    fr.sort((x, y) => x.t - y.t); // 届く順番は、撮れた順番と入れ替わることがある
    const from = r.t0 + 0.25, frames = [];
    for (let k = 0, j = 0; from + k / FPS < r.t1; k++) { while (fr[j + 1] && fr[j + 1].t <= from + k / FPS) j++; frames.push(fr[j]); }
    // パソコンが混んでいると絵がとぎれる。1秒あたりの枚数が少なすぎたら撮り直す
    const rate = fr.length / (r.t1 - r.t0);
    if (rate < 9 && tries > 0) { console.log('…', id, `絵が少ない（1秒 ${rate.toFixed(0)} 枚）ので撮り直します`); return record(id, tries - 1); }
    const mp4 = path.join(OUT, id + '.mp4');
    await ffmpeg(['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', opt.crf || '30', '-tune', 'animation', '-threads', '1', '-g', '200', '-movflags', '+faststart', '-an', mp4], frames);
    await ffmpeg(['-ss', '0.9', '-i', mp4, '-frames:v', '1', '-vf', 'scale=880:-2', '-q:v', '6', path.join(OUT, id + '.jpg')]);
    console.log('✓', id, `${(r.t1 - r.t0).toFixed(0)} 秒`, `${(fs.statSync(mp4).size / 1024).toFixed(0)} KB`, `1秒 ${rate.toFixed(0)} 枚`);
  } finally { await close(); }
}
const queue = [...list];
await Promise.all(Array.from({ length: Math.min(3, +(opt.jobs || 1)) }, async () => {
  while (queue.length) { const id = queue.shift(); try { await record(id); } catch (e) { try { await record(id); } catch (e2) { bad.push(id); console.log('✗', id, e2.message); } } }
}));
sv.close();
console.log(`${list.length - bad.length} / ${list.length} 本を撮りました`, bad.length ? '失敗：' + bad.join(' ') : '');
process.exitCode = bad.length ? 1 : 0;
