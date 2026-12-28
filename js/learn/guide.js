// ガイド：レッスンの手順（steps）を、練習用の楽譜の上で1つずつ案内する
//   ・目印の輪と、矢印付きの小さい箱で「次はここ」を見せる。できたら自動で次へ進む
//   ・同じ手順を、指の絵が代わりにやって見せることもできる（demo）。レッスンの動画は、これを録画して作っている（tools/record_lessons.mjs）
//   ・練習用の楽譜（サンドボックス）は保存しない。終わると、開いていた楽譜・表示・設定が元どおりに戻る
//
// 手順の書き方（lessons.js）：{ t: 言うこと, m: くわしい説明, at: 目印の場所, act: 見本の動き, done: できたかの判定, info: 読むだけ }
//   at / act の場所は target() を見る。act を書かなければ「at をタップ」、done を書かなければ「at を押したら次へ」
import * as E from '../core/edit.js';
import { TPQ, diatonic } from '../core/music.js';
import { clefInfo, clefAtTick } from '../core/score.js';
import { tickToX } from '../engrave/layout.js';
import { History } from '../core/history.js';
import { prefs, showCombo } from '../prefs.js';
import { KEY_CMD, keyLabelOf } from '../ui/keys.js';
import { SAMPLES } from './samples.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clone = (o) => JSON.parse(JSON.stringify(o));
const shown = (el) => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden'; };

const PLAIN = new Set(['arrange', 'transposed', 'multiRest', 'rangeCheck', 'colorVoices', 'follow', 'followAt', 'followPos', 'followPause', 'playLine', 'playFrom', 'stopBack', 'speedStart', 'dragPitch', 'dblInput', 'lyricEnter', 'confirmDelete', 'newMeasures', 'durStart', 'statusbar', 'tbSearch', 'tbUndo', 'tbPlay', 'tbTempo', 'tbHelp', 'tbPrefs', 'zoomStart']);

export class Guide {
  constructor(app) {
    this.app = app;
    this.lesson = null;   // 今のレッスン
    this.keep = null;     // 練習の前の状態（楽譜・表示・設定）
    this.speed = 1;       // 見本の速さ
    this.fails = [];      // 見本がうまくいかなかった手順（自動の確認用）
    this.rec = false;     // 録画中（ボタンを出さない・言い方を両方の端末向けに）
    this.touch = matchMedia('(pointer: coarse)').matches;
    window.addEventListener('pointerdown', (e) => { if (e.isTrusted) this.touch = e.pointerType !== 'mouse'; }, true);
    const el = this.el = document.createElement('div');
    el.className = 'gd'; el.id = 'guide'; el.hidden = true;
    el.innerHTML = `<div class="gd-ring" hidden></div><div class="gd-ring two" hidden></div>
      <svg class="gd-line" hidden><defs><marker id="gdHead" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z"/></marker></defs><path marker-end="url(#gdHead)"/></svg>
      <div class="gd-tip" role="dialog" aria-live="polite" hidden><i class="gd-arw"></i><div class="gd-h"><b></b><span></span><button data-g="quit" title="練習をやめる" tabindex="-1">✕</button></div><p class="gd-t"></p><p class="gd-m"></p><div class="gd-b"></div></div>
      <div class="gd-card" hidden></div><div class="gd-key" hidden></div><div class="gd-finger" hidden></div>`;
    document.body.appendChild(el);
    const q = (s) => el.querySelector(s);
    this.ring = q('.gd-ring'); this.ring2 = q('.gd-ring.two'); this.lineEl = q('.gd-line'); this.tip = q('.gd-tip'); this.finger = q('.gd-finger'); this.card = q('.gd-card'); this.keyEl = q('.gd-key');
    // ガイドのボタンは、楽譜の入力欄などから文字の位置（フォーカス）を取らない
    this.tip.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    this.tip.addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) this.button(b.dataset.g); });
    window.addEventListener('click', (e) => this.onAnyClick(e), true);
    window.addEventListener('pointerup', (e) => this.onAnyClick(e), true);
  }
  get active() { return !!this.lesson; }

  // ───────── 練習用の楽譜に入る・元に戻る ─────────
  async enter(lesson) {
    const a = this.app;
    if (a.player.playing) a.player.stop();
    if (a.live?.active) a.live.stop();
    if (a.tools?.rec.active) a.tools.stopRec();
    if (a.textEd) a.closeEditor();
    a.dialogs.close();
    if (!this.keep) {
      if (a.pendingSave) { clearTimeout(a.saveTimer); a.pendingSave = false; await a.save(); }
      const sc = a.view.scroller;
      this.keep = {
        doc: { score: a.score, docId: a.docId, fileHandle: a.fileHandle, fileName: a.fileName, fileDirty: a.fileDirty, transient: a.transient, history: a.history },
        app: { loop: a.loop, speed: a.speed, rampLoop: a.rampLoop, clip: a.clip, playFrom: a.playFrom, lastStop: a.lastStop },
        state: { ...a.state }, view: { ...a.viewOpts }, prefs: clone(prefs.v), zoom: a.view.zoom, scroll: [sc.scrollLeft, sc.scrollTop],
        piano: !a.piano.el.hidden, base: a.piano.base, panel: a.ribbon.panelOpen, tab: a.ribbon.tab, collapsed: document.body.classList.contains('rb-collapsed'),
        lasso: a.lasso.on, home: a.home.visible ? { page: a.home.page, canBack: a.home.canBack } : null,
      };
      this.keep.recent = [...a.ribbon.recent];
      this.keep.learn = { tab: a.learn.tab, q: a.learn.q };
      a.learn.q = '';
      a.sandbox = true;
      prefs.hold = true; // 練習の中で変えた設定は、端末に残さない
      // 操作の意味が変わる設定は、練習の間だけ初めの値に（説明とずれないように）
      prefs.replace(Object.fromEntries(Object.entries(prefs.v).filter(([k]) => !PLAIN.has(k))));
    }
    this.lesson = lesson;
    document.body.classList.add('in-guide');
    this.el.hidden = false;
    this.setup(lesson);
  }
  // レッスンの最初の状態を作る
  setup(lesson) {
    const a = this.app, st = a.state;
    a.home.el.hidden = true; document.body.classList.remove('home-open');
    a.collab?.demoEnd(); a.cloud?.demoEnd();
    a.score = (SAMPLES[lesson.score] || SAMPLES.blank)(lesson.opt || {});
    E.dropRedundant(a.score);
    a.docId = 'guide'; a.fileHandle = a.fileName = null; a.fileDirty = false; a.transient = true;
    a.history = new History();
    a.resetDocState();
    Object.assign(st, { mode: 'select', rest: false, chord: false, grace: false, extend: false, verse: 0, dur: { type: 'quarter', dots: 0 } });
    Object.assign(a.viewOpts, { part: null, transposed: false, multiRest: true, rangeCheck: false, arrange: 'vertical' });
    document.getElementById('pages').dataset.arrange = 'vertical';
    a.loop = null; a.setSpeed(1); a.rampLoop = false; a.playFrom = null; a.lastStop = 0;
    if (a.lasso.on) a.lasso.toggle(false);
    a.ribbon.setCollapsed(false, false);
    if (a.ribbon.panelOpen) a.ribbon.togglePanel(false);
    a.ribbon.setTab(lesson.tab || 'home');
    a.piano.toggle(!!lesson.piano);
    // 五線が大きく見えるように、紙の幅を画面に合わせる（大きい画面では広げすぎない）
    a.relayout();
    this.fit();
    lesson.setup?.(a);
    a.relayout();
    a.view.scroller.scrollTo({ top: 0, left: 0 });
  }
  // 五線の間（1sp）が指で押しやすい大きさになるように、小さい画面では紙を細くする
  fit() {
    const a = this.app, v = a.view, room = Math.min(1240, v.scroller.clientWidth - 24), pg = a.score.settings.page, mm = a.score.settings.staffMm;
    if ((room * mm) / (pg.w * 4) < 8) { pg.w = Math.max(90, Math.round((room * mm) / 32)); a.score.settings.margin = { t: 10, b: 10, l: 9, r: 7 }; a.relayout(); }
    const w = v.wraps[0]?.getBoundingClientRect().width;
    if (w) v.setZoom(v.zoom * (room / w));
  }
  // 元の楽譜へ
  leave() {
    const a = this.app, k = this.keep;
    this.stop();
    if (!k) return;
    this.keep = null;
    a.collab?.demoEnd(); a.cloud?.demoEnd();
    if (a.player.playing) a.player.stop();
    if (a.live?.active) a.live.stop();
    if (a.tools?.rec.active) a.tools.stopRec();
    if (a.textEd) a.closeEditor();
    a.dialogs.close();
    if (a.lasso.on !== k.lasso) a.lasso.toggle(k.lasso);
    prefs.replace(k.prefs);
    prefs.hold = false;
    a.ribbon.recent = k.recent;
    Object.assign(a.learn, k.learn);
    Object.assign(a, k.app); a.setSpeed(k.app.speed);
    Object.assign(a, k.doc);
    a.sandbox = false;
    Object.assign(a.viewOpts, k.view);
    document.getElementById('pages').dataset.arrange = k.view.arrange;
    for (const x of Object.keys(a.state)) if (!(x in k.state)) delete a.state[x];
    Object.assign(a.state, k.state);
    a.piano.base = k.base; a.piano.build(); a.piano.chord.reset(); a.piano.toggle(k.piano);
    if (a.ribbon.panelOpen !== k.panel) a.ribbon.togglePanel(k.panel);
    a.ribbon.setCollapsed(k.collapsed, false); a.ribbon.setTab(k.tab);
    a.view.setZoom(k.zoom); a.relayout(); a.updateTitle(); a.updateSaveState();
    a.view.scroller.scrollTo({ left: k.scroll[0], top: k.scroll[1] });
    return k.home;
  }
  stop() {
    this.run = {}; // 動いている見本をやめる印
    clearInterval(this.timer);
    this.lesson = null;
    this.el.hidden = true; this.el.classList.remove('demo', 'ok', 'quiet', 'rec');
    for (const x of [this.ring, this.ring2, this.lineEl, this.tip, this.finger, this.card, this.keyEl]) x.hidden = true;
    this.tip.style.left = this.tip.style.top = '';
    document.body.classList.remove('in-guide');
  }

  // ───────── 自分でやってみる ─────────
  // onEnd(完了したか)
  async start(lesson, { step = 0, onEnd = null, onStep = null } = {}) {
    this.stop();
    await this.enter(lesson);
    this.onEnd = onEnd; this.onStep = onStep;
    this.speed = 1; this.rec = false;
    this.snaps = [];
    this.run = {};
    // 途中から：そこまでの手順を見えない速さで済ませる
    if (step > 0) await this.catchUp(step);
    this.show(Math.min(step, lesson.steps.length - 1));
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 90);
  }
  async catchUp(to) {
    const run = this.run;
    this.el.classList.add('quiet');
    this.speed = 40;
    for (let i = 0; i < to && this.run === run; i++) { this.begin(i); this.snaps[i] = this.snap(); await this.perform(this.lesson.steps[i]); }
    this.speed = 1;
    this.el.classList.remove('quiet');
  }
  snap() {
    const a = this.app, s = a.state;
    return { score: clone(a.score), state: clone({ ...s }), piano: !a.piano.el.hidden, tab: a.ribbon.tab, panel: a.ribbon.panelOpen, lasso: a.lasso.on, view: { ...a.viewOpts }, prefs: clone(prefs.v), loop: a.loop, speed: a.speed };
  }
  unsnap(x) {
    const a = this.app;
    if (a.player.playing) a.player.stop();
    if (a.textEd) a.closeEditor();
    a.dialogs.close();
    if (a.home.visible) { a.home.el.hidden = true; document.body.classList.remove('home-open'); }
    if (a.lasso.on !== x.lasso) a.lasso.toggle(x.lasso);
    prefs.replace(clone(x.prefs));
    a.score = clone(x.score); Object.assign(a.state, clone(x.state)); Object.assign(a.viewOpts, x.view);
    document.getElementById('pages').dataset.arrange = x.view.arrange;
    a.loop = x.loop; a.setSpeed(x.speed);
    if (a.ribbon.panelOpen !== x.panel) a.ribbon.togglePanel(x.panel);
    a.ribbon.setTab(x.tab); a.piano.toggle(x.piano); a.piano.chord.reset();
    a.relayout();
  }
  // i 番目の手順を始める準備（できたかの判定に使う「始まりの状態」を覚える）
  begin(i) {
    const s = this.step = this.lesson.steps[i], a = this.app;
    this.i = i; this.pressed = false; this.doneAt = 0; this.busy = false;
    s.prep?.(a);
    this.base = { score: clone(a.score), mode: a.state.mode, sel: clone(a.state.sel), dur: { ...a.state.dur }, prefs: clone(prefs.v), view: { ...a.viewOpts }, caret: { ...a.state.caret } };
  }
  show(i) {
    const n = this.lesson.steps.length;
    if (i >= n) return this.finish(true);
    this.begin(i);
    this.snaps[i] = this.snap();
    this.onStep?.(i);
    const s = this.step;
    this.tip.querySelector('.gd-h b').textContent = `${i + 1} / ${n}`;
    this.tip.querySelector('.gd-h span').textContent = this.lesson.title;
    this.say(s);
    this.tip.querySelector('.gd-b').innerHTML = `${i > 0 ? '<button data-g="back" tabindex="-1">← 戻る</button>' : ''}<span></span>${s.info ? `<button data-g="next" class="pri" tabindex="-1">${i === n - 1 ? 'できた！' : '次へ →'}</button>` : '<button data-g="demo" tabindex="-1">やって見せて</button><button data-g="skip" tabindex="-1">とばす →</button>'}`;
    this.tip.hidden = false;
    this.scrolled = 0;
    this.place(true);
  }
  // 文の中の {tap} {hold} {dbl} {key:操作} を、使っている端末の言い方に直す
  words(t) {
    if (!t) return '';
    const w = this.rec ? { tap: 'タップ', hold: '長押し', dbl: 'ダブルタップ' } : this.touch ? { tap: 'タップ', hold: '長押し', dbl: 'ダブルタップ' } : { tap: 'クリック', hold: '右クリック', dbl: 'ダブルクリック' };
    return t.replace(/\{(tap|hold|dbl)\}/g, (_, k) => w[k])
      .replace(/\{touch:([^|}]*)\|([^}]*)\}/g, (_, x, y) => (this.rec || this.touch ? x : y))
      .replace(/\{key:([\w]+)\}/g, (_, id) => { const k = keyLabelOf(id); return !k || (this.touch && !this.rec) ? '' : `（${this.rec ? 'PC は ' : ''}<kbd>${showCombo(k)}</kbd> キーでも）`; });
  }
  say(s, sub = '') {
    const t = sub || this.words(s.t), m = sub ? '' : this.words(s.m);
    const pt = this.tip.querySelector('.gd-t'), pm = this.tip.querySelector('.gd-m');
    if (pt.innerHTML !== t) pt.innerHTML = t;
    if (pm.innerHTML !== m) pm.innerHTML = m;
    pm.hidden = !m;
  }
  tick() {
    if (!this.lesson || !this.step) return;
    const found = this.place();
    if (this.step.info || this.busy) return;
    if (this.step.at && !found && !this.doneAt && this.i > 0 && !this.isDone()) {
      if (!this.lostAt) this.lostAt = Date.now();
      else if (Date.now() - this.lostAt > 1600) { this.lostAt = 0; this.unsnap(this.snaps[this.i - 1]); return this.show(this.i - 1); }
    } else this.lostAt = 0;
    if (this.isDone()) {
      if (!this.doneAt) { this.doneAt = Date.now(); this.el.classList.add('ok'); }
      else if (Date.now() - this.doneAt > (this.step.linger || 550)) { this.el.classList.remove('ok'); this.show(this.i + 1); }
    } else if (this.doneAt) { this.doneAt = 0; this.el.classList.remove('ok'); }
  }
  isDone() {
    const s = this.step;
    try { return s.done ? !!s.done(this.app, this.base) : this.pressed; } catch (e) { return false; }
  }
  // done を書いていない手順：目印の所が押されたら「できた」
  onAnyClick(e) {
    if (!this.lesson || !this.step || this.step.done || this.step.info || e.target.closest?.('.gd')) return;
    const r = this.target(this.step.at);
    if (!r || r.sub) return;
    const inEl = r.el && r.el.contains(e.target);
    if (e.type === 'pointerup' && r.el && !r.onUp) return; // ボタンは click で見る
    if (inEl || (!r.el && e.clientX >= r.x - 12 && e.clientX <= r.x + r.w + 12 && e.clientY >= r.y - 12 && e.clientY <= r.y + r.h + 12)) this.pressed = true;
  }
  async button(k) {
    if (k === 'quit') return this.finish(false);
    if (this.busy) return;
    if (k === 'next') return this.show(this.i + 1);
    if (k === 'back') { const x = this.snaps[this.i - 1]; if (x) this.unsnap(x); this.el.classList.remove('ok'); return this.show(this.i - 1); }
    if (k === 'demo' || k === 'skip') {
      // 始まりの状態に戻してから、代わりにやる
      const run = this.run;
      if (JSON.stringify(this.app.score) !== JSON.stringify(this.base.score) && !this.isDone()) { this.unsnap(this.snaps[this.i]); this.begin(this.i); }
      this.busy = true;
      this.speed = k === 'skip' ? 6 : 1;
      if (!this.isDone()) await this.perform(this.step);
      if (this.run !== run) return;
      this.speed = 1; this.busy = false; this.finger.hidden = true;
      if (k === 'skip') this.show(this.i + 1); else if (!this.step.done) this.pressed = true;
    }
  }
  finish(ok) {
    const cb = this.onEnd, l = this.lesson;
    this.onEnd = null;
    const home = this.leave();
    cb?.(ok, l, home);
  }

  // ───────── 目印と説明の箱の場所 ─────────
  rects() {
    const s = this.step, a = s.at && this.target(s.at), b = s.to && this.target(s.to);
    return { a, b };
  }
  place(first = false) {
    const { a, b } = this.rects();
    const s = this.step;
    // できたあとで一覧などが閉じたときは、説明をそのままの場所に残す（「一覧を開きます」に戻さない）
    if (!first && !s.info && (!a || a.sub) && this.isDone()) { this.say(s); this.ring.hidden = this.ring2.hidden = this.lineEl.hidden = true; return true; }
    const put = (el, r) => {
      if (!r) { el.hidden = true; return; }
      const p = r.pad ?? 6;
      el.hidden = false;
      Object.assign(el.style, { left: r.x - p + 'px', top: r.y - p + 'px', width: r.w + p * 2 + 'px', height: r.h + p * 2 + 'px', borderRadius: r.round ? '50%' : '12px' });
    };
    put(this.ring, a); put(this.ring2, b);
    // ドラッグの向き
    if (a && b && !a.sub) {
      this.lineEl.hidden = false;
      const x1 = a.x + a.w / 2, y1 = a.y + a.h / 2, x2 = b.x + b.w / 2, y2 = b.y + b.h / 2;
      this.lineEl.querySelector('path:last-child').setAttribute('d', `M${x1} ${y1}Q${(x1 + x2) / 2} ${Math.min(y1, y2) - 40} ${x2} ${y2}`);
    } else this.lineEl.hidden = true;
    if (!s.info || a) this.say(s, a?.sub ? this.words(a.sub) : '');
    // 画面の外にあるときは、見える所まで動かす
    if (a && (first || Date.now() - this.scrolled > 1500)) this.reveal(a);
    if (!this.tip.hidden) this.placeTip(a && b && !a.sub ? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(a.x + a.w, b.x + b.w) - Math.min(a.x, b.x), h: Math.max(a.y + a.h, b.y + b.h) - Math.min(a.y, b.y), clear: a.clear } : a);
    return !!a;
  }
  reveal(r) {
    this.scrolled = Date.now();
    if (r.el) {
      // スクロールする一覧や帯の中で隠れていたら、見える所まで動かす
      const q = r.el.getBoundingClientRect();
      for (let s = r.el.parentElement; s && s !== document.body; s = s.parentElement) {
        if (s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1) continue;
        if (!/auto|scroll/.test(getComputedStyle(s).overflow)) continue;
        const b = s.getBoundingClientRect();
        if (q.left < b.left - 1 || q.right > b.right + 1 || q.top < b.top - 1 || q.bottom > b.bottom + 1) { r.el.scrollIntoView({ block: 'center', inline: 'center' }); break; }
      }
    } else if (r.page != null) {
      const sr = this.app.view.scroller.getBoundingClientRect();
      const room = 40;
      if (r.x < sr.left || r.x + r.w > sr.right || r.y < sr.top + room || r.y + r.h > sr.bottom - room) this.app.view.ensureVisible(r.page, r.sx, r.sy + 2);
    }
  }
  placeTip(r) {
    const t = this.tip, W = window.innerWidth, H = window.innerHeight, w = t.offsetWidth, h = t.offsetHeight, gap = 18, m = 10;
    const arw = t.querySelector('.gd-arw');
    if (!r) {
      t.dataset.side = 'none'; arw.style.cssText = '';
      Object.assign(t.style, { left: Math.round((W - w) / 2) + 'px', top: Math.round(H - h - Math.max(24, H * 0.1)) + 'px' });
      return;
    }
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const room = { below: H - (r.y + r.h) - gap - m - h, above: r.y - gap - m - h, right: W - (r.x + r.w) - gap - m - w, left: r.x - gap - m - w };
    // 開いているメニューや操作の帯を、なるべく隠さない
    const avoid = [...document.querySelectorAll('.menu, .pk-ops:not([hidden]), .lbar:not([hidden]), .dialog, .inl, .inl-bar')].filter(shown).map(x => x.getBoundingClientRect());
    // 歌詞やコードネームを入れている音符も隠さない（歌詞は欄の上、コードネームは欄の下に音符がある）
    const ie = this.app.view.editorEl, up = this.app.view.editorAt?.side === 'below';
    if (ie) { const q = ie.getBoundingClientRect(); avoid.push({ left: q.left - 40, right: q.right + 40, top: q.top - (up ? 90 : 0), bottom: q.bottom + (up ? 0 : 90), width: 0 }); }
    const lo = Math.max(r.y + r.h + gap, r.clear?.[1] || 0), hi = Math.min(r.y - gap, r.clear?.[0] ?? 1e9);
    room.below = H - lo - m - h; room.above = hi - m - h;
    // 一覧やメニューの中のものを指すときは、その外側の左か右に置けるなら置く
    const host = avoid.find(q => cx > q.left && cx < q.right && cy > q.top && cy < q.bottom && q.width < W * 0.8);
    const L0 = host ? host.left : r.x, R0 = host ? host.right : r.x + r.w;
    room.right = W - R0 - gap - m - w; room.left = L0 - gap - m - w;
    const at = (side) => side === 'below' ? [Math.max(m, Math.min(W - w - m, cx - w / 2)), lo] : side === 'above' ? [Math.max(m, Math.min(W - w - m, cx - w / 2)), hi - h]
      : side === 'right' ? [R0 + gap, Math.max(m, Math.min(H - h - m, cy - h / 2))] : [L0 - gap - w, Math.max(m, Math.min(H - h - m, cy - h / 2))];
    const caret = document.querySelector('.ov.caret:not([hidden])');
    if (caret && shown(caret)) avoid.push(caret.getBoundingClientRect());
    const cover = (x, y) => avoid.reduce((s, q) => s + Math.max(0, Math.min(x + w, q.right) - Math.max(x, q.left)) * Math.max(0, Math.min(y + h, q.bottom) - Math.max(y, q.top)), 0);
    let best = null;
    for (const side of ['below', 'above', 'right', 'left']) {
      const [x, y] = at(side);
      const cost = (room[side] < 0 ? 1e6 - room[side] * 1000 : 0) + cover(x, y) + (side === t.dataset.side ? -300 : 0) + { below: 0, above: 200, right: 100, left: 100 }[side];
      if (!best || cost < best.cost) best = { side, x, y, cost };
    }
    const x = Math.max(m, Math.min(W - w - m, best.x)), y = Math.max(m, Math.min(H - h - m, best.y)), fresh = !t.style.left;
    if (fresh) t.style.transition = 'none'; // 最初に出るときは、すべらせずにその場に出す
    t.dataset.side = best.side;
    Object.assign(t.style, { left: Math.round(x) + 'px', top: Math.round(y) + 'px' });
    if (fresh) { void t.offsetWidth; t.style.transition = ''; }
    if (best.side === 'below' || best.side === 'above') arw.style.cssText = `left:${Math.max(18, Math.min(w - 18, cx - x))}px`;
    else arw.style.cssText = `top:${Math.max(18, Math.min(h - 18, cy - y))}px`;
  }

  // ───────── 場所の書き方 → 画面の四角 ─────────
  // 'cmd:dur:half' リボンのボタン（別のタブなら、先にタブを開くよう案内）/ 'tab:play' / 'sym:rep:e12' 記号のタイル
  // 'menu:文字' 開いているメニューの項目 / 'txt:文字' ダイアログやホームのボタン / 'nav:options' ホームの左の項目 / '#id' など CSS
  // { note: [小節, 番目, 和音の何番目, 譜表, パート] } { pos: [小節, 拍, 'C4', 譜表, パート] } { meas: [小節, 譜表, パート] } { mark: (ref) => … } { fn: (app) => 四角 }
  target(at) {
    const a = this.app;
    if (!at) return null;
    if (Array.isArray(at)) { for (const x of at) { const r = this.target(x); if (r) return r; } return null; }
    const box = (el, extra = {}) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, el, ...extra }; };
    if (typeof at === 'string') {
      const [k, ...rest] = at.split(':'), v = rest.join(':');
      if (k === 'cmd') return this.cmdTarget(v, box);
      if (k === 'tab') { const el = document.querySelector(`#rbTabs [data-tab="${v}"]`); return shown(el) ? box(el) : null; }
      if (k === 'sym') return this.symTarget(v, box);
      if (k === 'key') { const el = document.querySelector(`#piano [data-midi="${v}"]`); if (!shown(el)) return this.cmdTarget('piano', box, 'まず「鍵盤」を押して、画面鍵盤を出します'); const r = box(el, { onUp: true }), wh = el.classList.contains('pk-w'); return { ...r, y: r.y + r.h * (wh ? 0.62 : 0.3), h: r.h * (wh ? 0.34 : 0.6), pad: 2 }; }
      if (k === 'menu' || k === 'txt') {
        const root = k === 'menu' ? '.menu' : '.dialog, #home, .menu, .lbar, .inl-bar, #sidePanel, .lv';
        const els = [...document.querySelectorAll(root)].filter(shown).flatMap(x => [...x.querySelectorAll('button, label, .chip, summary, select, .it, a')]).filter(shown);
        const el = els.find(x => x.textContent.trim() === v) || els.find(x => x.textContent.trim().startsWith(v)) || els.find(x => x.textContent.includes(v));
        return el ? box(el, { onUp: !!el.closest('.inl-bar') }) : null;
      }
      if (k === 'nav') { const el = document.querySelector(`#home [data-nav="${v}"]`); if (shown(el)) return box(el); const h = document.getElementById('btnHome'); return shown(h) ? box(h, { sub: 'まず、左上の家のボタンを{tap}します' }) : null; }
      const el = [...document.querySelectorAll(at)].find(shown);
      return el ? box(el, { onUp: !!el.closest('#piano, .inl') }) : null;
    }
    if (at.fn) return at.fn(a, this) || null;
    const L = a.L;
    const rowIx = (p, s) => L.rows.findIndex(x => x.p === p && x.s === s);
    const px = (page, x0, y0, x1, y1, o = {}) => {
      const w = a.view.wraps[page];
      if (!w) return null;
      const r = w.getBoundingClientRect(), sp = a.view.spPx;
      // clear：その五線のまわり（説明の箱で音符を隠さない範囲）
      let near = null;
      for (const s of L.systems) if (s?.page === page) for (const q of s.staffYs) { const d = Math.abs(q + 2 - (y0 + y1) / 2); if (!near || d < near.d) near = { d, q }; }
      return { x: r.left + x0 * sp, y: r.top + y0 * sp, w: (x1 - x0) * sp, h: (y1 - y0) * sp, page, sx: (x0 + x1) / 2, sy: (y0 + y1) / 2, clear: near && [r.top + (near.q - 3) * sp, r.top + (near.q + 7) * sp], ...o };
    };
    if (at.note) {
      const [m, i, k = null, s = 0, p = 0, v = 0] = at.note;
      const ev = a.score.parts[p]?.staves[s]?.measures[m]?.voices[v]?.[i], g = ev && L.evGeom[ev.id];
      if (!g) return null;
      if (g.rest || !g.notes?.length) return px(g.page, g.x, g.oy + 1, Math.max(g.xr, g.x + 1.2), g.oy + 3);
      const ns = k == null ? g.notes : g.notes.filter(n => n.k === k);
      if (!ns.length) return null;
      return px(g.page, Math.min(...ns.map(n => n.hx)), g.oy + Math.min(...ns.map(n => n.y)) - 0.55, Math.max(...ns.map(n => n.hx)) + 1.25, g.oy + Math.max(...ns.map(n => n.y)) + 0.55, { pad: 5 });
    }
    if (at.pos || at.meas) {
      const [m, beat, pitch, s, p] = at.pos ? [at.pos[0], at.pos[1], at.pos[2], at.pos[3] || 0, at.pos[4] || 0] : [at.meas[0], 0, null, at.meas[1] || 0, at.meas[2] || 0];
      const M = L.measures[m], r = rowIx(p, s);
      if (!M || r < 0) return null;
      const sy = L.systems[M.sys], y0 = sy.staffYs[r];
      if (at.meas) {
        // 音符のない所（小節の右はし）を押してもらう。範囲（m2）があれば、そこまで広げて囲む
        const x1 = M.x1;
        const e = at.area != null ? null : this.emptySpot(m, sy, y0, M);
        if (e) return px(sy.page, e.x - 0.9, e.y - 0.9, e.x + 0.9, e.y + 0.9, { pad: 5, round: true });
        const E2 = [...sy.ms].reverse().map(x => L.measures[x]).find((q, i) => sy.ms[sy.ms.length - 1 - i] <= Math.max(m, at.area)) || M; // 次の段にまたがるときは、この段の終わりまで
        return at.area != null ? px(sy.page, M.x0, y0 - 0.6, E2.x1, y0 + 4.6, { pad: 2 }) : px(sy.page, Math.max(M.x0 + 0.4, x1 - 1.7), y0 + 0.9, x1 - 0.5, y0 + 3.1, { pad: 5 });
      }
      const t = beat * TPQ, x = tickToX(M, t);
      const st = a.score.parts[p].staves[s], ci = clefInfo(clefAtTick(st, m, t));
      const pos = diatonic({ step: pitch[0], octave: +pitch.slice(1) }) - ci.mid;
      const y = y0 + 2 - pos * 0.5;
      return px(sy.page, x - 0.35, y - 0.6, x + 0.85, y + 0.6, { pad: 7, round: true });
    }
    if (at.mark) {
      const mk = L.marks.find(x => at.mark(x.ref));
      // 曲線（スラーなど）は、線の真ん中を指す（囲みの中心は線の上にない）
      if (mk?.curve) { const c = mk.curve, x = (c.xa + c.xb) / 2, y = mk.oy + (c.ya + c.yb) / 2 + c.h * 0.75, w = Math.min(1.6, (c.xb - c.xa) / 2); return px(L.systems[mk.k].page, x - w, y - 0.8, x + w, y + 0.8, { pad: 5 }); }
      return mk ? px(L.systems[mk.k].page, mk.x0, mk.oy + mk.y0, mk.x1, mk.oy + mk.y1, { pad: 5 }) : null;
    }
    return null;
  }
  // 小節を選ぶために押す所：その小節の中で、音符や記号からいちばん離れている所（五線の中を優先）
  emptySpot(m, sy, y0, M) {
    const v = this.app.view, L = this.app.L, key = `${m}:${y0}`;
    if (this.spotL !== L) { this.spotL = L; this.spots = {}; }
    if (key in this.spots) return this.spots[key];
    let best = null;
    for (let x = M.x0 + 0.9; x <= M.x1 - 0.8; x += 0.4) for (let y = y0 - 1.2; y <= y0 + 5.6; y += 0.4) {
      const pt = { page: sy.page, x, y }, h = v.hit(pt);
      if (!h || h.m !== m || Math.abs(h.staffY - y0) > 0.01) continue;
      const n = v.nearestEvent(h, 9), d = n ? n.d : 9;
      const md = (v.hitMark(pt, 3.4), v.hitD); // いちばん近い記号（拍子など）までの近さ
      if (d <= 2.75 || md < 1.6) continue;
      const sc = Math.min(d, 4.2) - Math.max(0, 3.4 - md) - (y < y0 || y > y0 + 4 ? 1.2 : 0) - Math.abs(y - y0 - 2) * 0.12;
      if (!best || sc > best.sc) best = { x, y, sc };
    }
    return (this.spots[key] = best);
  }
  cmdTarget(id, box, sub = null) {
    const rb = this.app.ribbon;
    const q = CSS.escape(id), el = [...document.querySelectorAll(`#rbPanel [data-cmd="${q}"], .rgpop [data-cmd="${q}"]`), ...document.querySelectorAll(`#topbar [data-qat="${q}"]`)].find(shown);
    if (el) return box(el, sub ? { sub } : {});
    // クラシックリボンで、1つのボタンにまとまっているグループの中
    const kg = this.shutGroup(id);
    if (kg) return box(kg.el, { sub: `「${kg.ja}」を{tap}して開きます` });
    const special = id.startsWith('mode:') || id.startsWith('voice:');
    const t = rb.tabs.find(x => x.groups.some(g => g.items.some(i => i.id === id || (special && i.special === (id.startsWith('mode:') ? 'mode' : 'voices')))));
    const tb = t && document.querySelector(`#rbTabs [data-tab="${t.id}"]`);
    return shown(tb) ? box(tb, { sub: `まず、上の「${t.ja}」タブを{tap}します` }) : null;
  }
  shutGroup(id) {
    const rb = this.app.ribbon;
    if (!rb.classic) return null;
    const key = id.startsWith('mode:') ? 'modeSwitch' : id.startsWith('voice:') ? 'voices' : id;
    for (const el of document.querySelectorAll('#rbPanel [data-rg]')) { const gr = rb.cl.groups()[+el.dataset.rg]; if (rb.cl.idsOf(gr).includes(key)) return { el, ja: gr.ja }; }
    return null;
  }
  symTarget(id, box) {
    const q = `[data-sym="${CSS.escape(id)}"]`;
    const el = [...document.querySelectorAll(`.menu ${q}, #sidePanel ${q}`)].find(shown);
    if (el) return box(el);
    if (this.app.ribbon.cmds['sym:' + id]) return this.cmdTarget('sym:' + id, box);
    // 一覧を開くボタン：今のタブにあればそれ、なければ「記号」タブ
    const rb = this.app.ribbon, cat = rb.symCat(id);
    if (!cat) return null;
    const here = [...document.querySelectorAll('#rbPanel [data-cmd], .rgpop [data-cmd]')].find(b => shown(b) && rb.cmds[b.dataset.cmd]?.gallery === cat);
    if (here) return box(here, { sub: `「${rb.cmds[here.dataset.cmd].ja.replace(/\u200b/g, '')}」の一覧を開きます` });
    const r = this.cmdTarget('gal:' + cat, box);
    return r && !r.sub ? { ...r, sub: '一覧を開きます' } : r;
  }

  // ───────── 見本（指の絵が代わりにやる） ─────────
  // 全部通して見せる。done(うまくいったか) を返す
  async demo(lesson, { rec = false, speed = 1, title = true, onEnd = null } = {}) {
    this.stop();
    this.rec = rec; this.onEnd = onEnd; this.snaps = [];
    await this.enter(lesson);
    const run = this.run = {};
    this.speed = speed;
    this.el.classList.add('demo'); this.el.classList.toggle('rec', rec);
    this.tip.querySelector('.gd-b').innerHTML = rec ? '' : '<button data-g="quit" tabindex="-1">見本をやめる</button>';
    clearInterval(this.timer);
    this.timer = setInterval(() => { if (this.step && this.run === run) this.place(); }, 60);
    if (title) { this.card.innerHTML = `<b>${lesson.title}</b><span>${lesson.desc || ''}</span>`; this.card.hidden = false; await this.nap(1500); this.card.hidden = true; }
    let ok = true;
    const n = lesson.steps.length;
    for (let i = 0; i < n && this.run === run; i++) {
      this.begin(i);
      const s = this.step;
      this.tip.querySelector('.gd-h b').textContent = `${i + 1} / ${n}`;
      this.tip.querySelector('.gd-h span').textContent = lesson.title;
      this.scrolled = 0;
      this.tip.hidden = false;
      this.say(s); this.place(true);
      const len = this.tip.querySelector('.gd-t').textContent.length + (this.rec ? 0.35 : 0.5) * this.tip.querySelector('.gd-m').textContent.length;
      await this.nap(Math.min(5200, 700 + len * 62));
      if (this.run !== run) return false;
      if (s.info) continue;
      const good = await this.perform(s);
      if (!good) { ok = false; this.fails.push(`${lesson.id} #${i + 1} ${s.t}`); }
      this.el.classList.add('ok');
      await this.nap(s.linger || 650);
      this.el.classList.remove('ok');
    }
    if (this.run !== run) return false;
    this.tip.hidden = this.ring.hidden = this.ring2.hidden = this.lineEl.hidden = this.finger.hidden = true;
    this.step = null;
    await this.nap(600);
    this.el.classList.remove('demo');
    if (!rec) this.finish(true);
    return ok;
  }
  nap(ms) { return sleep(ms / this.speed); }
  // 1つの手順の動きをする → できたか
  async perform(s) {
    const run = this.run;
    const acts = s.act ? [].concat(s.act) : [{ tap: s.at }];
    const cf = window.confirm;
    window.confirm = () => true; // 見本の途中で確認の窓を出さない
    try {
      if (s.info) return true;
      for (const act of acts) { if (this.run !== run) return false; await this.act(act, s); }
      for (let i = 0; i < 40 && this.run === run; i++) { if (this.isDone()) return true; await sleep(i < 10 ? 30 : 120); }
      return this.isDone();
    } catch (e) { console.warn('guide', this.lesson?.id, s.t, e); return false; } finally { window.confirm = cf; }
  }
  // スクロールなどで動いている間は待つ → 止まった所の四角
  async settle(at) {
    let r = this.target(at);
    for (let i = 0; i < 40; i++) { await sleep(16); const q = this.target(at); if (q && r && Math.abs(q.x - r.x) < 0.5 && Math.abs(q.y - r.y) < 0.5) return q; r = q; }
    return r;
  }
  async find(at) {
    for (let i = 0; i < 30; i++) { const r = this.target(at); if (r) return r; await sleep(60); }
    throw new Error('見つかりません：' + JSON.stringify(at));
  }
  async act(act, s) {
    const a = this.app;
    if (typeof act === 'function') return act(a, this);
    if (act.wait) return this.nap(act.wait);
    if (act.tap || act.dbl) {
      const at = act.tap || act.dbl;
      // 先にタブや一覧を開く必要があれば、それも押す
      for (let i = 0; i < 4; i++) {
        const r = await this.find(at);
        this.reveal(r);
        await this.nap(r.sub ? 250 : 120);
        const q = (await this.settle(at)) || r;
        await this.tapAt(q, act.dbl && !q.sub);
        if (!q.sub) return;
        await this.nap(450); await sleep(40);
      }
      return;
    }
    if (act.hold) {
      for (let i = 0; i < 3 && (await this.find(act.hold)).sub; i++) { await this.tapAt(await this.settle(act.hold)); await this.nap(450); await sleep(40); } // 先に開く必要があるとき（タブ・まとまったグループ）
      const r = await this.find(act.hold); this.reveal(r); await this.nap(200);
      const [x, y] = await this.moveTo((await this.settle(act.hold)) || r);
      this.press(true); this.fire('pointerdown', x, y);
      await sleep(prefs.get('longPress') + 230); // リボンのボタンは少し長め（+150）
      this.fire('pointerup', x, y); this.press(false);
      return this.nap(500);
    }
    if (act.drag) {
      await this.find(act.drag[0]); this.reveal(this.target(act.drag[0]));
      const [x, y] = await this.moveTo(await this.settle(act.drag[0]));
      const q = await this.find(act.drag[1]), X = q.x + q.w / 2, Y = q.y + q.h / 2;
      this.press(true); const el = this.fire('pointerdown', x, y, { pt: act.pt });
      await this.nap(250);
      const n = Math.max(6, Math.round(26 / Math.min(4, this.speed)));
      for (let i = 1; i <= n; i++) { const k = i / n, e = k * k * (3 - 2 * k), cx = x + (X - x) * e, cy = y + (Y - y) * e; this.putFinger(cx, cy, 0); this.fire('pointermove', cx, cy, { pt: act.pt, el: act.cap ? el : null }); await sleep(this.speed > 4 ? 8 : 26); }
      await this.nap(350);
      this.fire('pointerup', X, Y, { pt: act.pt, el: act.cap ? el : null }); this.press(false);
      return this.nap(250);
    }
    if (act.lasso) { // 場所の四角をぐるっと囲む
      const rs = act.lasso.map(x => this.target(x)).filter(Boolean), p = act.pad ?? 16;
      const x0 = Math.min(...rs.map(r => r.x)) - p, y0 = Math.min(...rs.map(r => r.y)) - p, x1 = Math.max(...rs.map(r => r.x + r.w)) + p, y1 = Math.max(...rs.map(r => r.y + r.h)) + p;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 * 1.12, ry = (y1 - y0) / 2 * 1.25, P = (k) => [cx + rx * Math.cos(k * Math.PI * 2 - 2.4), cy + ry * Math.sin(k * Math.PI * 2 - 2.4)];
      await this.moveTo({ x: P(0)[0], y: P(0)[1], w: 0, h: 0 });
      this.press(true); this.fire('pointerdown', ...P(0));
      if (act.quick) await sleep(prefs.get('longPress') + 450); // 長押ししてメニューが出てから、そのままなぞる
      const n = this.speed > 4 ? 16 : 34;
      for (let i = 1; i <= n; i++) { const q = P(i / n); this.putFinger(...q, 0); this.fire('pointermove', ...q); await sleep(this.speed > 4 ? 8 : 26); }
      this.fire('pointerup', ...P(1)); this.press(false);
      return this.nap(300);
    }
    if (act.two) { // 2本指で同時にトン
      const [r, q] = [await this.find(act.two[0]), await this.find(act.two[1])], c = (z) => [z.x + z.w / 2, z.y + z.h / 2];
      await this.moveTo(r);
      const f2 = this.finger.cloneNode(true); this.el.appendChild(f2); f2.style.left = c(q)[0] + 'px'; f2.style.top = c(q)[1] + 'px';
      await this.nap(500); this.press(true); f2.classList.add('down');
      this.fire('pointerdown', ...c(r), { id: 71 }); this.fire('pointerdown', ...c(q), { id: 72, prim: false });
      await sleep(70);
      this.fire('pointerup', ...c(r), { id: 71 }); this.fire('pointerup', ...c(q), { id: 72, prim: false });
      this.press(false); f2.classList.remove('down'); await this.nap(300); f2.remove();
      return;
    }
    if (act.key) { // キーの操作（keys.js の id）
      const k = keyLabelOf(act.key);
      if (k) { this.keyEl.innerHTML = `<kbd>${showCombo(k)}</kbd>`; this.keyEl.hidden = false; await this.nap(450); }
      KEY_CMD[act.key].run(a, { shiftKey: !!act.shift });
      await this.nap(350); this.keyEl.hidden = true;
      return;
    }
    if (act.type) { // 入力欄に1文字ずつ
      const [at, text] = act.type, r = await this.find(at), el = r.el;
      await this.moveTo(r); this.finger.hidden = true;
      if (!act.add) el.value = '';
      el.focus({ preventScroll: true });
      for (const ch of text) { el.value += ch; el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch })); await this.nap(110); }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return this.nap(250);
    }
    if (act.set) { // 選ぶ欄（select）・スライダーの値を変える
      const [at, v] = act.set, r = await this.find(at);
      const [x, y] = await this.moveTo(r); this.press(true); await this.nap(200); this.press(false); void x; void y;
      if (r.el.type === 'checkbox') { if (r.el.checked !== !!v) r.el.click(); } else { r.el.value = v; for (const t of ['input', 'change']) r.el.dispatchEvent(new Event(t, { bubbles: true })); }
      return this.nap(300);
    }
    void s;
  }
  async tapAt(r, dbl) {
    const [x, y] = await this.moveTo(r);
    const one = async () => { this.press(true); const el = this.fire('pointerdown', x, y); this.mouse('mousedown', el, x, y); await sleep(this.speed > 4 ? 15 : 90); this.fire('pointerup', x, y); this.press(false); const t = el?.isConnected ? el : this.under(x, y); this.mouse('mouseup', t, x, y); this.mouse('click', t, x, y); return t; };
    const el = await one();
    if (dbl) { await sleep(60); await one(); (el?.isConnected ? el : this.under(x, y))?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y })); }
    await this.nap(200);
  }
  async moveTo(r) {
    const x = r.x + r.w / 2, y = r.y + r.h / 2;
    const was = !this.finger.hidden;
    this.finger.hidden = this.el.classList.contains('quiet');
    if (!was) { this.putFinger(x + 60, y + 90, 0); void this.finger.offsetWidth; }
    this.putFinger(x, y, 420 / this.speed);
    await this.nap(520);
    return [x, y];
  }
  putFinger(x, y, ms) { const s = this.finger.style; s.transition = ms ? `left ${ms}ms cubic-bezier(.4,0,.2,1), top ${ms}ms cubic-bezier(.4,0,.2,1)` : 'none'; s.left = x + 'px'; s.top = y + 'px'; }
  press(on) { this.finger.classList.toggle('down', on); }
  mouse(type, el, x, y) { el?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y })); }
  under(x, y) { return document.elementsFromPoint(x, y).find(e => !e.closest('.gd')); }
  fire(type, x, y, { id = 70, prim = true, pt = 'touch', el = null } = {}) {
    const t = el?.isConnected ? el : this.under(x, y);
    t?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, pointerId: id, pointerType: pt || 'touch', isPrimary: prim, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }));
    return t;
  }
}
