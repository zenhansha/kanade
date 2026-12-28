// レッスンを書くための部品。手順は { t, m, at, act, done, info } の形（くわしくは guide.js の頭）
import * as E from '../core/edit.js';
import { midiOf } from '../core/music.js';

// ───────── 楽譜の中を見る ─────────
export const ev = (a, m, i, s = 0, p = 0, v = 0) => a.score.parts[p]?.staves[s]?.measures[m]?.voices[v]?.[i];
export const pitchAt = (a, m, i, k = 0, s = 0, p = 0) => { const n = ev(a, m, i, s, p)?.notes?.[k]; return n ? midiOf(n) : null; };
export const count = (a, m, s = 0, p = 0, v = 0) => (a.score.parts[p].staves[s].measures[m].voices[v] || []).filter(e => !e.rest).length;
export const isRest = (a, m, i, s = 0, p = 0) => !!ev(a, m, i, s, p)?.rest;
export const dirs = (a, k) => a.score.parts.flatMap(p => p.staves.flatMap(st => st.measures.flatMap(m => (m.dirs || []).filter(d => d.k === k))));
export const spans = (a, k) => a.score.parts.flatMap(p => p.staves.flatMap(st => st.measures.flatMap(m => (m.spans || []).filter(d => d.k === k))));
export const every = (a) => a.score.parts.flatMap(p => p.staves.flatMap(st => st.measures.flatMap(m => m.voices.flatMap(v => v || []))));

// ───────── できたかの判定（(app, 始まりの状態) => 真偽） ─────────
export const D = {
  changed: (a, b) => JSON.stringify(a.score) !== JSON.stringify(b.score),
  sel: (m, i, s = 0, p = 0) => (a) => a.state.sel?.kind === 'event' && a.state.sel.id === ev(a, m, i, s, p)?.id,
  selAny: (a) => a.state.sel?.kind === 'event',
  meas: (m1, m2 = m1) => (a) => a.state.sel?.kind === 'range' && a.state.sel.m1 === m1 && a.state.sel.m2 === m2,
  range: (a) => a.state.sel?.kind === 'range',
  mark: (type, what) => (a) => a.state.sel?.kind === 'mark' && (!type || a.state.sel.ref.type === type) && (!what || a.state.sel.ref.what === what),
  lasso: (a) => a.state.sel?.kind === 'lasso',
  mode: (m) => (a) => a.state.mode === m,
  dur: (t) => (a) => a.state.dur.type === t,
  menu: () => !!document.querySelector('.menu:not(.rgpop)'), // .rgpop = クラシックリボンの、まとまったグループの中身
  dlg: (t) => () => !!document.querySelector('.dialog header')?.textContent.includes(t),
  noDlg: () => !document.querySelector('.dialog'),
  tab: (id) => (a) => a.ribbon.tab === id,
  playing: (a) => a.player.playing,
  stopped: (a) => !a.player.playing,
  piano: (a) => !a.piano.el.hidden,
  val: (sel, v) => () => { const x = document.querySelector(sel); return !!x && (typeof v === 'function' ? v(x.value) : String(x.value) === String(v)); },
  on: (sel) => () => !!document.querySelector(sel)?.classList.contains('on'),
  both: (...f) => (a, b) => f.every(x => x(a, b)),
};

// ───────── よく使う手順 ─────────
const f = (o, more) => ({ ...o, ...more });
export const S = {
  // 読むだけ
  info: (t, m, at = null, more) => f({ t, m, at, info: true }, more),
  // リボンのボタン（別のタブにあれば、先にタブを案内する）
  cmd: (id, t, m, done, more) => f({ t, m, at: 'cmd:' + id, done }, more),
  // 記号の一覧から
  sym: (id, t, m, done = D.changed, more) => f({ t, m, at: 'sym:' + id, done }, more),
  // 音符を選ぶ・小節を選ぶ（i は小節の中の何番目か）
  note: (m, i, t, mm, more) => f({ t, m: mm, at: { note: [m, i] }, done: D.sel(m, i) }, more),
  meas: (m, t, mm, more) => f({ t, m: mm, at: { meas: [m] }, done: D.meas(m) }, more),
  meas2: (m1, m2, t, mm, more) => f({ t, m: mm, at: { meas: [m2] }, prep: (a) => { a.lastRangeTap = Infinity; }, done: D.meas(m1, m2) }, more),
  // 長押し（右クリック）のメニュー
  hold: (at, t, m, more) => f({ t, m, at, act: { hold: at }, done: D.menu }, more),
  menu: (label, t, m, done, more) => f({ t, m, at: 'menu:' + label, done }, more),
  btn: (label, t, m, done, more) => f({ t, m, at: 'txt:' + label, done }, more),
  // 選ぶ欄（select）
  pick: (sel, v, t, m, more) => f({ t, m, at: sel, act: { set: [sel, v] }, done: D.val(sel, v) }, more),
  check: (sel, t, m, on = true, more) => f({ t, m, at: { fn: (a, g) => { const el = document.querySelector(sel); return el ? g.target(sel) : null; } }, act: { set: [sel, on] }, done: () => document.querySelector(sel)?.checked === on }, more),
  type: (sel, text, t, m, ok, more) => f({ t, m, at: sel, act: { type: [sel, text] }, done: D.val(sel, ok || ((v) => v === text)) }, more),
  play: (t = '再生ボタンを{tap}して聞いてみます', m = '{key:play}') => ({ t, m, at: '#btnPlay', done: D.playing }),
  stop: (t = '止めるときも、同じボタンです', m = '', wait = 2600) => ({ t, m, at: '#btnPlay', done: D.stopped, act: async (a, g) => {
    // 少し聞かせてから止める（曲が先に終わったら、押さない）
    for (const end = Date.now() + wait / g.speed; a.player.playing && Date.now() < end;) await new Promise(r => setTimeout(r, 40));
    if (a.player.playing) await g.act({ tap: '#btnPlay' });
  } }),
  end: (t, m = '') => ({ t, m, info: true }),
};
// 始まりの状態を作るとき用
export const selNote = (m, i) => (a) => a.selectEvent(ev(a, m, i).id);
export const selMeas = (m1, m2 = m1) => (a) => a.selectMeasureAt(m1, 0, m2, 0);
export const inputAt = (m = 0, t = 0, s = 0) => (a) => { a.state.mode = 'input'; a.state.sel = null; a.state.caret = { p: 0, s, m, v: 0, t }; };
export { E };
