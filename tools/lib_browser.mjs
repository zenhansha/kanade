// レッスンの確認・撮影で使う、画面のない Chrome と小さなサーバー（公開するアプリには入らない）
// puppeteer-core がこのフォルダーになければ、となりのプロジェクト（../soranui）のものを使う
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const ROOT = path.normalize(fileURLToPath(new URL('../', import.meta.url)));
const TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png', jpg: 'image/jpeg', mp4: 'video/mp4', webmanifest: 'application/json' };
export function serve() {
  return new Promise((done) => {
    const s = http.createServer((q, r) => {
      const u = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.join(ROOT, u === '/' ? 'index.html' : u);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() }));
  });
}
function puppeteer() {
  for (const d of [ROOT, path.join(ROOT, '../soranui/')]) { try { return createRequire(path.join(d, 'package.json'))('puppeteer-core'); } catch (e) { /* 次へ */ } }
  throw new Error('puppeteer-core がありません（このフォルダーで npm i puppeteer-core）');
}
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(f => fs.existsSync(f));
export async function open(url, { w = 1080, h = 676, scale = 1, docs = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanade-chrome-'));
  const b = await puppeteer().launch({ executablePath: CHROME, headless: 'new', userDataDir: dir, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', `--force-device-scale-factor=${scale}`] });
  const p = (await b.pages())[0], errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.setViewport({ width: w, height: h, hasTouch: true, deviceScaleFactor: 0 }); // 0 = 上の --force-device-scale-factor のまま（録画もその細かさになる）
  // 画面のない Chrome は MIDI が使えないので、電子ピアノがつながっているふりをする（「許可されませんでした」と映らないように）
  if (docs) await p.evaluateOnNewDocument(() => {
    const pt = (type) => Object.assign(new EventTarget(), { id: type, name: '電子ピアノ', manufacturer: '', type, state: 'connected', connection: 'open', onmidimessage: null, send() {}, open: async () => {}, close: async () => {} });
    const acc = Object.assign(new EventTarget(), { inputs: new Map([['i', pt('input')]]), outputs: new Map([['o', pt('output')]]), onstatechange: null, sysexEnabled: false });
    navigator.requestMIDIAccess = async () => acc;
  });
  await p.goto(url);
  await p.waitForFunction(() => window.kanade?.L && window.kanade.home, { timeout: 20000 });
  await p.evaluate(async () => { const a = window.kanade; a.home.canBack = true; a.home.hide(); await document.fonts.ready; });
  // docs：ホームの「最近の楽譜」がからっぽに映らないように、見本の楽譜を置いておく
  if (docs) await p.evaluate(async () => {
    const { SAMPLES } = await import('/js/learn/samples.js'), { storage } = await import('/js/io/storage.js');
    for (const [i, [title, k]] of [['きらきら星', 'melody'], ['朝のワルツ', 'chords'], ['文化祭のバンド', 'band']].entries()) { const score = SAMPLES[k]({}); score.meta.title = title; await storage.put({ id: 'mihon-' + k, title, updated: Date.now() - (i + 1) * 864e5, score }); }
  });
  await new Promise(r => setTimeout(r, 500));
  return { p, errs, close: async () => { await b.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 使用中なら残る */ } } };
}
export async function lessonIds(only = []) {
  const { LESSONS } = await import('../js/learn/lessons.js');
  for (const id of only) if (!LESSONS.some(l => l.id === id)) throw new Error('レッスンがありません：' + id);
  return LESSONS.filter(l => !only.length || only.includes(l.id)).map(l => l.id);
}
export const args = () => { const a = process.argv.slice(2); return { ids: a.filter(x => !x.startsWith('--')), opt: Object.fromEntries(a.filter(x => x.startsWith('--')).map(x => { const [k, v = '1'] = x.slice(2).split('='); return [k, v]; })) }; };
