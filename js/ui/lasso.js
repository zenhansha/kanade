// 投げ縄（Phase 5）：音符を指・マウス・ペンでぐるっと囲んで選び、出てくるボタンで 移動・複製・切り取り・コピー・消す。
//   ・「移動」「複製」のボタンは、押したままドラッグ → 離した所へそのまま動く / 写る。
//     ドラッグ中は、離したらどうなるか（入る所と音符）を薄く見せる。
//   ・ボタンをタップだけしたときは「置きたい所をタップ」になる（ドラッグが苦手でも使える）
//   ・上下の段・いくつかの声部をまとめて囲める。動かすと、小節線をまたぐ音はタイでつながる
import * as B from '../core/block.js';
import { clefInfo } from '../core/score.js';
import { absToLoc } from '../core/stream.js';
import { tickToX } from '../engrave/layout.js';
import { TPQ, diatonic } from '../core/music.js';
import { SMUFL } from '../smufl.js';

const G = SMUFL.glyphs;
const sv = (d) => `<svg viewBox="0 0 24 24" class="lsvg"><path d="${d}"/></svg>`;
const ICON = {
  move: sv('M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3'),
  dup: sv('M8 8h11v12H8zM5 16V4h11M13.5 11v6M10.5 14h6'),
  cut: sv('M6 4l12 14M18 4 6 18M6 18a2.5 2.5 0 1 0 0 .1M18 18a2.5 2.5 0 1 0 0 .1'),
  copy: sv('M8 8h11v12H8zM5 16V4h11'),
  del: sv('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13'),
  close: sv('M6 6l12 12M18 6 6 18'),
};
// 点が多角形の中か（レイキャスト）
function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

export class Lasso {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.placing = null; // ボタンをタップしたあと「置きたい所をタップ」待ち（'move' | 'dup'）
    this.drag = null;
  }
  get sel() { const s = this.app.state.sel; return s?.kind === 'lasso' ? s : null; }

  toggle(on = !this.on) {
    const a = this.app;
    this.on = on;
    if (on && a.state.mode === 'input') a.setMode('select');
    document.body.classList.toggle('lasso-on', on);
    if (!on) this.cancelPlace();
    a.toast(on ? '投げ縄：音符をぐるっと囲むと選べます（タップはいつもどおり・2本指でスクロール）' : '投げ縄：オフ', on ? 3200 : 1400);
    a.updateUI();
  }

  // ───────── 囲む ─────────
  begin(e) { this.pts = [{ x: e.clientX, y: e.clientY }]; this.drawLine(); }
  extend(e) {
    if (!this.pts) return;
    const l = this.pts[this.pts.length - 1];
    if (Math.hypot(e.clientX - l.x, e.clientY - l.y) < 3) return;
    this.pts.push({ x: e.clientX, y: e.clientY });
    this.drawLine();
  }
  // 囲み終わり。囲んだと言えるほど動かしていなければ false（ふつうのタップとして扱う）
  finish(cancel = false) {
    const pts = this.pts;
    this.pts = null;
    this.hideLine();
    if (!pts || cancel) return !!pts && cancel;
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (pts.length < 4 || len < 30) return false;
    this.select(pts);
    return true;
  }
  drawLine() {
    if (!this.lineEl) {
      this.lineEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      this.lineEl.setAttribute('class', 'lasso-line');
      this.lineEl.innerHTML = '<path/>';
      document.body.appendChild(this.lineEl);
    }
    this.lineEl.style.display = '';
    const p = this.pts;
    this.lineEl.firstChild.setAttribute('d', 'M' + p.map(q => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(' L') + (p.length > 2 ? ' Z' : ''));
  }
  hideLine() { if (this.lineEl) this.lineEl.style.display = 'none'; }

  select(pts) {
    const a = this.app, L = a.L, ids = [];
    for (const id in L.evGeom) {
      const g = L.evGeom[id];
      if (g.rest || !g.notes?.length || L.rows[g.r]?.kind === 'tab') continue;
      const w = a.view.wraps[g.page];
      if (!w) continue;
      const rc = w.getBoundingClientRect(), k = rc.width / L.pages[g.page].w;
      const cx = rc.left + ((g.x + g.xr) / 2) * k;
      if (g.notes.some(n => inside(pts, cx, rc.top + (g.oy + n.y) * k))) ids.push(id);
    }
    const block = B.blockFromIds(a.score, ids);
    if (!block) { a.toast('音符を囲んでください（休符だけは選べません）'); return; }
    a.state.sel = { kind: 'lasso', block };
    a.view.hover(null);
    a.refreshOverlays(); a.updateUI();
    a.toast(`音符 ${B.blockIds(a.score, block).filter(id => !a.E.findEvent(a.score, id)?.ev.rest).length} 個を選びました · 出てきたボタンで移動・複製など`, 2400);
  }
  ids() { const s = this.sel; return s ? B.blockIds(this.app.score, s.block) : []; }

  // ───────── 囲んだ所の枠とボタン ─────────
  refresh() {
    const a = this.app, s = this.sel;
    if (!s || a.state.mode !== 'select') { this.hideBox(); this.hideBar(); return []; }
    const ids = this.ids();
    const first = this.showBox(ids);
    this.showBar(first);
    return ids;
  }
  showBox(ids) {
    const a = this.app, L = a.L, sp = a.view.spPx;
    const by = new Map();
    for (const id of ids) {
      const g = L.evGeom[id];
      if (!g) continue;
      const b = by.get(g.k) || { page: g.page, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      b.x0 = Math.min(b.x0, g.x - 0.7); b.x1 = Math.max(b.x1, g.xr + 0.7);
      b.y0 = Math.min(b.y0, g.oy + (g.top ?? 0) - 1); b.y1 = Math.max(b.y1, g.oy + (g.bot ?? 4) + 1);
      by.set(g.k, b);
    }
    let n = 0, first = null;
    for (const [k, b] of [...by.entries()].sort((x, y) => x[0] - y[0])) {
      const el = a.view.overlay('lsb' + n++, b.page, 'lassosel');
      if (!el) continue;
      el.style.left = b.x0 * sp + 'px'; el.style.top = b.y0 * sp + 'px';
      el.style.width = (b.x1 - b.x0) * sp + 'px'; el.style.height = (b.y1 - b.y0) * sp + 'px';
      if (!first) first = { ...b, k };
    }
    for (const key in a.view.ov) if (key.startsWith('lsb') && +key.slice(3) >= n) a.view.ov[key].hidden = true;
    return first;
  }
  hideBox() { for (const key in this.app.view.ov) if (key.startsWith('lsb')) this.app.view.ov[key].hidden = true; }

  showBar(box) {
    const a = this.app, sc = a.view.scroller;
    if (!box) return this.hideBar();
    if (!this.bar) {
      this.bar = document.createElement('div');
      this.bar.className = 'lbar';
      sc.appendChild(this.bar);
      this.bar.addEventListener('pointerdown', (e) => {
        const b = e.target.closest('[data-lb]');
        e.stopPropagation();
        if (!b) return;
        if (b.dataset.lb === 'move' || b.dataset.lb === 'dup') { e.preventDefault(); this.startDrag(b.dataset.lb, e, b); }
      });
      this.bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-lb]');
        if (!b) return;
        e.stopPropagation();
        const k = b.dataset.lb;
        if (k === 'cut' || k === 'copy') return this.copy(k === 'cut');
        if (k === 'del') return this.clear();
        if (k === 'close') { a.state.sel = null; this.cancelPlace(); a.refreshOverlays(); a.updateUI(); }
        if (k === 'cancel') this.cancelPlace();
      });
    }
    const p = this.placing;
    this.bar.innerHTML = p
      ? `<span class="lb-msg">${p === 'move' ? '移動' : '複製'}：置きたい所をタップ</span><button data-lb="cancel">${ICON.close}<span>やめる</span></button>`
      : `<button data-lb="move" class="lb-drag" title="押したままドラッグ：離した所へ移動（タップすると、置きたい所をタップで移動）">${ICON.move}<span>移動</span></button>
        <button data-lb="dup" class="lb-drag" title="押したままドラッグ：離した所へ複製（タップすると、置きたい所をタップで複製）">${ICON.dup}<span>複製</span></button>
        <button data-lb="cut" title="切り取り（Ctrl+X）">${ICON.cut}<span>切り取り</span></button>
        <button data-lb="copy" title="コピー（Ctrl+C）。貼り付けは、置きたい所を選んで Ctrl+V か長押しメニュー">${ICON.copy}<span>コピー</span></button>
        <button data-lb="del" title="消す（休符にする）">${ICON.del}<span>消す</span></button>
        <button data-lb="close" class="lb-x" title="選ぶのをやめる（Esc）">${ICON.close}</button>`;
    this.bar.hidden = false;
    // 囲んだ枠の左上の、すぐ上に出す（上が足りなければ枠の下）
    const w = a.view.wraps[box.page];
    if (!w) return;
    const sp = a.view.spPx, wr = w.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const ox = wr.left - sr.left + sc.scrollLeft, oy = wr.top - sr.top + sc.scrollTop;
    const bh = this.bar.offsetHeight || 48, bw = this.bar.offsetWidth || 360;
    let top = oy + box.y0 * sp - bh - 8;
    if (top < sc.scrollTop + 4) top = oy + box.y1 * sp + 8;
    const left = Math.max(sc.scrollLeft + 4, Math.min(sc.scrollLeft + sc.clientWidth - bw - 8, ox + box.x0 * sp));
    this.bar.style.left = left + 'px';
    this.bar.style.top = Math.max(0, top) + 'px';
  }
  hideBar() { if (this.bar) this.bar.hidden = true; this.hidePreview(); }

  // ───────── コピー・切り取り・消す・貼り付け ─────────
  copy(cut = false) {
    const a = this.app, s = this.sel;
    if (!s) return;
    const clip = B.readBlock(a.score, s.block);
    a.clip = { kind: 'notes', clip, firstRow: this.firstRow(s.block) };
    if (cut) a.edit('切り取り', () => B.clearBlock(a.score, s.block));
    a.toast(`${cut ? '切り取りました' : 'コピーしました'} · 置きたい音符か小節を選んで、貼り付け（Ctrl+V・長押しメニュー）`, 2600);
  }
  clear() {
    const a = this.app, s = this.sel;
    if (!s) return;
    a.edit('消す', () => B.clearBlock(a.score, s.block));
    a.toast('休符にしました');
  }
  // 貼り付け：loc の位置（音符ならその音符の頭、小節なら小節の頭）から。いちばん上の段を loc の譜表に
  paste(loc) {
    const a = this.app, c = a.clip;
    const T = a.L.attrs[loc.m].start + (loc.t || 0);
    const delta = a.rowOf(loc.p, loc.s) - c.firstRow;
    let nb = null;
    a.edit('貼り付け', () => { nb = B.writeClip(a.score, c.clip, T, this.placer(c.clip, delta)); if (!nb) return false; });
    if (!nb) return a.toast('ここには貼り付けられません（譜表が足りません）');
    a.state.mode = 'select';
    a.state.sel = { kind: 'lasso', block: nb };
    a.refreshOverlays(); a.updateUI();
  }

  // ───────── ドラッグで移動・複製 ─────────
  firstRow(block) { return Math.min(...block.streams.map(st => this.app.rowOf(st.p, st.s))); }
  placer(clip, delta) {
    const a = this.app;
    return (st) => { const r = a.rowOf(st.p, st.s) + delta, row = a.L.rows[r]; return row && row.kind !== 'tab' ? { p: row.p, s: row.s } : null; };
  }
  // ブロックの始まり（いちばん上の段の五線の真ん中）の画面の座標
  anchorClient(block) {
    const a = this.app, L = a.L;
    const loc = absToLoc(L.attrs, B.blockStart(block));
    const mg = L.measures[loc.m];
    if (!mg) return null;
    const sy = L.systems[mg.sys], r = this.firstRow(block), w = a.view.wraps[sy.page];
    if (!w) return null;
    const rc = w.getBoundingClientRect(), k = rc.width / L.pages[sy.page].w;
    return { x: rc.left + tickToX(mg, loc.t) * k, y: rc.top + (sy.staffYs[r] + 2) * k };
  }
  // 画面の点 → 置く所（始まりのティック・段のずれ）
  targetAt(x, y, d) {
    const a = this.app, L = a.L;
    const h = a.view.hit(a.view.locate(x + d.dx, y + d.dy));
    if (!h) return null;
    // 拍の頭から始まるかたまりは拍ごとに、裏拍からなら 8分・16分ごとに吸い付く（うっかり半拍ずれない）
    const s0 = B.blockStart(d.block);
    const grid = s0 % TPQ === 0 ? TPQ : s0 % (TPQ / 2) === 0 ? TPQ / 2 : TPQ / 4;
    const mg = L.measures[h.m], len = L.attrs[h.m].len;
    let t = 0, best = Infinity;
    for (let q = 0; q < len; q += grid) { const dd = Math.abs(tickToX(mg, q) - h.x); if (dd < best) { best = dd; t = q; } }
    const delta = h.r - d.firstRow;
    const place = this.placer(d.clip, delta);
    if (!d.clip.streams.some(st => place(st))) return null;
    return { T: L.attrs[h.m].start + t, m: h.m, t, delta, place };
  }
  startDrag(kind, e, btn) {
    const a = this.app, s = this.sel;
    if (!s) return;
    a.synth?.ensure();
    this.cancelPlace(false);
    const anchor = this.anchorClient(s.block);
    const d = { kind, block: s.block, clip: B.readBlock(a.score, s.block), firstRow: this.firstRow(s.block), pid: e.pointerId, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY,
      dx: anchor ? anchor.x - e.clientX : 0, dy: anchor ? anchor.y - e.clientY : 0, moved: false, target: null };
    this.drag = d;
    btn.classList.add('active');
    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* 未対応 */ }
    const sc = a.view.scroller;
    const move = (ev) => {
      if (ev.pointerId !== d.pid) return;
      ev.preventDefault();
      d.cx = ev.clientX; d.cy = ev.clientY;
      if (!d.moved && Math.hypot(d.cx - d.x0, d.cy - d.y0) > 8) d.moved = true;
      if (d.moved) this.updateDrag();
    };
    const done = (ev, cancel) => {
      if (ev.pointerId !== d.pid) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cc, true);
      btn.classList.remove('active');
      this.drag = null;
      this.hidePreview();
      if (cancel) return;
      if (!d.moved) return this.startPlace(kind);
      if (d.target) this.apply(kind, d.target, d);
      else a.toast('そこには置けません（五線の上で離してください）');
    };
    const up = (ev) => done(ev, false), cc = (ev) => done(ev, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cc, true);
    // 画面の端まで持っていったら、その向きにスクロール（遠くの小節へも運べる）
    const edge = () => {
      if (this.drag !== d) return;
      if (d.moved) {
        const r = sc.getBoundingClientRect(), m = 56;
        const vx = d.cx < r.left + m ? -1 : d.cx > r.right - m ? 1 : 0, vy = d.cy < r.top + m ? -1 : d.cy > r.bottom - m ? 1 : 0;
        if (vx || vy) { sc.scrollBy(vx * 14, vy * 14); this.updateDrag(); }
      }
      requestAnimationFrame(edge);
    };
    requestAnimationFrame(edge);
  }
  updateDrag() {
    const d = this.drag;
    if (!d) return;
    d.target = this.targetAt(d.cx, d.cy, d);
    this.renderPreview(d, d.target, d.cx, d.cy);
  }
  apply(kind, tg, d) {
    const a = this.app;
    let nb = null;
    a.edit(kind === 'move' ? '移動' : '複製', () => {
      nb = kind === 'move' ? B.moveBlock(a.score, d.block, tg.T, tg.place) : B.writeClip(a.score, d.clip, tg.T, tg.place);
      if (!nb) return false;
    });
    if (!nb) return;
    a.state.sel = { kind: 'lasso', block: nb };
    a.refreshOverlays(); a.updateUI();
    const ids = B.blockIds(a.score, nb).map(id => a.E.findEvent(a.score, id)).filter(f => f && !f.ev.rest);
    if (ids[0]) a.audition(ids[0].ev.notes, 0.3);
    a.toast(`${kind === 'move' ? '移動' : '複製'}しました（第${tg.m + 1}小節の${a.dialogs.beatName(tg.m, tg.t)}から）· 元に戻すは Ctrl+Z`);
  }

  // ボタンをタップしただけ：次にタップした所へ
  startPlace(kind) {
    const a = this.app, s = this.sel;
    if (!s) return;
    this.placing = kind;
    this.placeD = { kind, block: s.block, clip: B.readBlock(a.score, s.block), firstRow: this.firstRow(s.block), dx: 0, dy: 0 };
    this.refresh(); a.updateUI();
    a.toast(`置きたい所（五線の上）をタップすると${kind === 'move' ? '移動' : '複製'}します。ボタンを押したままドラッグしても動かせます`, 3200);
  }
  cancelPlace(render = true) {
    if (!this.placing) return;
    this.placing = null; this.placeD = null;
    this.hidePreview();
    if (render) { this.refresh(); this.app.updateUI(); }
  }
  // 置く所を待っているとき：マウスを乗せた所に、置いたときの様子を出す
  hoverPlace(x, y) {
    if (!this.placeD) return;
    this.renderPreview(this.placeD, this.targetAt(x, y, this.placeD), x, y);
  }
  placeAt(x, y) {
    const d = this.placeD, kind = this.placing;
    if (!d) return;
    const tg = this.targetAt(x, y, d);
    this.placing = null; this.placeD = null;
    this.hidePreview();
    if (!tg) { this.refresh(); return this.app.toast('そこには置けません（五線の上をタップしてください）'); }
    this.apply(kind, tg, d);
  }

  // ───────── プレビュー（離したらこうなる） ─────────
  renderPreview(d, tg, px, py) {
    const a = this.app, L = a.L;
    if (!this.prevEl) { this.prevEl = document.createElement('div'); this.prevEl.className = 'lprev'; document.body.appendChild(this.prevEl); }
    const el = this.prevEl;
    el.hidden = false;
    let html = '';
    if (tg) {
      const A = L.attrs;
      const pagePx = (page) => { const w = a.view.wraps[page]; if (!w) return null; const r = w.getBoundingClientRect(); return { r, k: r.width / L.pages[page].w }; };
      for (const st of d.clip.streams) {
        const to = tg.place(st);
        if (!to) continue;
        const ri = a.rowOf(to.p, to.s);
        const A0 = tg.T + st.off, A1 = A0 + st.len;
        // 入る所（うすい帯）
        const m1 = absToLoc(A, A0).m, m2 = absToLoc(A, A1 - 1).m;
        for (let m = m1; m <= Math.min(m2, L.measures.length - 1); m++) {
          const mg = L.measures[m], sy = L.systems[mg.sys], P = pagePx(sy.page);
          if (!P) continue;
          const ms = A[m].start, x0 = tickToX(mg, Math.max(0, A0 - ms)), x1 = A1 >= ms + A[m].len ? mg.x1 : tickToX(mg, A1 - ms);
          html += `<div class="lp-area" style="left:${P.r.left + x0 * P.k}px;top:${P.r.top + (sy.staffYs[ri] - 1) * P.k}px;width:${Math.max(4, (x1 - x0) * P.k)}px;height:${6 * P.k}px"></div>`;
        }
        // 音符（入ったときの高さ・位置）
        for (const it of st.items) {
          const loc = absToLoc(A, tg.T + it.start);
          if (loc.m >= L.measures.length) continue;
          const mg = L.measures[loc.m], sy = L.systems[mg.sys], P = pagePx(sy.page);
          if (!P) continue;
          const x = tickToX(mg, loc.t);
          const clef = clefInfo(L.clefAtX ? L.clefAtX(ri, loc.m, x) : L.clefs[loc.m]?.[ri]);
          const len = it.end - it.start;
          const head = len >= 4 * TPQ ? G.noteheadWhole.c : len >= 2 * TPQ ? G.noteheadHalf.c : G.noteheadBlack.c;
          for (const q of it.pitches) {
            const pos = diatonic(q) - clef.mid;
            const y = sy.staffYs[ri] + 2 - pos / 2;
            let led = '';
            for (let lp = 6; lp <= pos; lp += 2) led += `<i style="top:${((pos - lp) / 2) * P.k}px;width:${2.2 * P.k}px;left:${-0.5 * P.k}px"></i>`;
            for (let lp = -6; lp >= pos; lp -= 2) led += `<i style="top:${((pos - lp) / 2) * P.k}px;width:${2.2 * P.k}px;left:${-0.5 * P.k}px"></i>`;
            html += `<div class="lp-n" style="left:${P.r.left + x * P.k}px;top:${P.r.top + y * P.k}px;font-size:${4 * P.k}px">${led}<span>${head}</span></div>`;
          }
        }
      }
    }
    const word = d.kind === 'move' ? '移動' : '複製';
    const tip = tg ? `ここに${word}：第${tg.m + 1}小節の${a.dialogs.beatName(tg.m, tg.t)}${tg.delta ? `（${Math.abs(tg.delta)}段${tg.delta > 0 ? '下' : '上'}）` : ''}` : 'ここには置けません';
    html += `<div class="lp-tip${tg ? '' : ' no'}" style="left:${px + 14}px;top:${py - 44}px">${tip}</div>`;
    el.innerHTML = html;
    // 吹き出しは画面の中に（指の右上。はみ出すなら左・下へ）
    const tipEl = el.lastElementChild, tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    if (px + 14 + tw > innerWidth - 8) tipEl.style.left = Math.max(8, px - 14 - tw) + 'px';
    if (py - 44 < 8) tipEl.style.top = Math.min(innerHeight - th - 8, py + 28) + 'px';
  }
  hidePreview() { if (this.prevEl) this.prevEl.hidden = true; }
}
