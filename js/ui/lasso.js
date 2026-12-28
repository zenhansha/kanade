// 投げ縄：楽譜の上を指・マウス・ペンでぐるっと囲んで、中にあるものを全部選ぶ。
//   ・選べるもの：音符・休符・小節まるごと・強弱・文字・コードネーム・スラー・松葉などの線・歌詞・アーティキュレーション・
//     音部記号・調号・拍子記号・テンポ・練習番号・反復の記号（セーニョ・コーダ・カッコ …）・システムテキスト
//   ・音符を選ぶと、その範囲にある強弱記号や、両端がその中にあるスラー・松葉も一緒に付いてくる
//   ・囲んでいる間に、選ばれるものが色で分かる。囲まずにサッとなぞると、なぞった所にあるものを選ぶ
//   ・出てくるボタンで 移動・複製・切り取り・コピー・消す。「移動」「複製」は押したままドラッグ → 離した所へ。
//     選んだものを直接つかんで引っぱっても動く（マウスは Ctrl / Alt を押しながらで複製）
//   ・Shift（Ctrl）を押しながら囲む、または「足す」を押してから囲むと、今の選択に足す
import * as B from '../core/block.js';
import { clefInfo } from '../core/score.js';
import { absToLoc } from '../core/stream.js';
import { markKey } from '../core/massedit.js';
import { openLassoMenu } from './lassomenu.js';
import { tickToX } from '../engrave/layout.js';
import { TPQ, diatonic } from '../core/music.js';
import { SMUFL } from '../smufl.js';
import { prefs } from '../prefs.js';

const G = SMUFL.glyphs;
const sv = (d) => `<svg viewBox="0 0 24 24" class="lsvg"><path d="${d}"/></svg>`;
const ICON = {
  move: sv('M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3'),
  dup: sv('M8 8h11v12H8zM5 16V4h11M13.5 11v6M10.5 14h6'),
  cut: sv('M6 4l12 14M18 4 6 18M6 18a2.5 2.5 0 1 0 0 .1M18 18a2.5 2.5 0 1 0 0 .1'),
  copy: sv('M8 8h11v12H8zM5 16V4h11'),
  del: sv('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13'),
  add: sv('M12 5c-4.5 0-8 2-8 4.8S7.5 14.6 12 14.6s8-2 8-4.8M7 14c-1 1.5-1 3.5 1 4.5M18 15v6M15 18h6'),
  more: sv('M4 7h9M17 7h3M4 17h3M11 17h9M15 4.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6M9 14.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6'),
  close: sv('M6 6l12 12M18 6 6 18'),
};

// ───────── 形の計算 ─────────
// 点が多角形の中か（レイキャスト）
function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function segDist(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const u = l ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l)) : 0;
  return Math.hypot(px - (a.x + u * dx), py - (a.y + u * dy));
}
// 線からの近さ（閉じた形として）
function edgeDist(pts, x, y) {
  let d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) d = Math.min(d, segDist(x, y, pts[j], pts[i]));
  return d;
}
// 中か、線のすぐそば（tol px）なら「中」。線ぎりぎりで囲んでも取りこぼさない
const inTol = (pts, x, y, tol) => inside(pts, x, y) || edgeDist(pts, x, y) <= tol;
// 四角の中の何割が囲みの中か（nx × ny 点で数える）
function frac(pts, b, nx, ny) {
  let n = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    if (inside(pts, b.x0 + (b.x1 - b.x0) * (i + 0.5) / nx, b.y0 + (b.y1 - b.y0) * (j + 0.5) / ny)) n++;
  }
  return n / (nx * ny);
}
function shape(pts) {
  let A = 0, P = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    A += (pts[j].x * pts[i].y - pts[i].x * pts[j].y);
    P += Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
  }
  return { area: Math.abs(A) / 2, perim: P };
}

export class Lasso {
  constructor(app) {
    this.app = app;
    this.on = false;
    this.placing = null; // ボタンをタップしたあと「置きたい所をタップ」待ち（'move' | 'dup'）
    this.drag = null;
    this.addNext = false; // 「足す」：次に囲んだものを今の選択に足す
    this.selBoxes = [];
  }
  get sel() { const s = this.app.state.sel; return s?.kind === 'lasso' ? s : null; }

  toggle(on = !this.on, quiet = false) {
    const a = this.app;
    if (this.on === on) return;
    this.on = on;
    if (on && a.state.mode === 'input') a.setMode('select');
    document.body.classList.toggle('lasso-on', on);
    if (!on) { this.cancelPlace(); this.addNext = false; }
    // 長い説明は、はじめの2回だけ
    if (!quiet) { this.told = (this.told || 0) + (on ? 1 : 0); a.toast(!on ? '投げ縄をやめて、選択に戻しました' : this.told > 2 ? '投げ縄' : '投げ縄：ぐるっと囲むと、中の音符・記号・小節を全部選べます（サッとなぞるとなぞった物だけ。タップはいつもどおり）', on && this.told <= 2 ? 3600 : 1400); }
    a.updateUI();
  }
  // 投げ縄に切り替えずに、その場で1回だけ囲む（長押ししてそのままなぞる・Alt を押しながらドラッグ）
  quick(x, y, e) {
    this.app.view.hover(null);
    this.begin({ clientX: x, clientY: y, shiftKey: e.shiftKey, ctrlKey: false, metaKey: false });
    this.extend(e);
  }

  // ───────── いつでも押せる、楽譜の上の投げ縄ボタン ─────────
  fab() {
    const a = this.app, pos = prefs.get('lassoBtn');
    if (!this.fabEl) {
      this.fabEl = document.createElement('button');
      this.fabEl.className = 'lfab';
      this.fabEl.id = 'lassoFab';
      this.fabEl.innerHTML = `${sv('M12 4c-5 0-9 2.5-9 5.5S7 15 12 15s9-2.5 9-5.5S17 4 12 4zM7 14c-1 1.5-1 3.5 1 4.5s3 2.5 2 3.5')}<span>投げ縄</span>`;
      this.fabEl.addEventListener('click', () => { a.synth?.ensure(); this.toggle(); });
      document.getElementById('work').appendChild(this.fabEl);
    }
    const f = this.fabEl;
    f.hidden = pos === 'off';
    f.classList.toggle('left', pos === 'left');
    f.classList.toggle('on', this.on);
    f.title = this.on ? '投げ縄をやめて、ふつうの選択に戻す' : '投げ縄：囲んだものを全部選ぶ';
    f.setAttribute('aria-pressed', this.on);
  }

  // ───────── 選んだものを、ほかの見方で ─────────
  // 高さを変えられる音符（休符・打楽器でない）
  pitchedIds() {
    const a = this.app;
    return this.ids().filter(id => { const f = a.E.findEvent(a.score, id); return f && !f.ev.rest && a.score.parts[f.p].staves[f.s].clef !== 'percussion'; });
  }
  // 囲んだものがある譜表（上から順）
  staves(block = this.sel?.block) {
    const a = this.app, seen = new Map();
    for (const x of [...(block?.streams || []), ...(block?.marks || []).filter(r => r.p != null)]) seen.set(`${x.p}:${x.s}`, { p: x.p, s: x.s });
    return [...seen.values()].sort((x, y) => a.rowOf(x.p, x.s) - a.rowOf(y.p, y.s));
  }
  // 囲んだものが入っている小節と段（小節の範囲選択と同じ形）
  measures(block = this.sel?.block) {
    const a = this.app, A = a.L.attrs, last = a.score.measures.length - 1;
    let m1 = Infinity, m2 = 0, r1 = Infinity, r2 = 0;
    const add = (x, y) => { m1 = Math.min(m1, x); m2 = Math.max(m2, y); };
    for (const st of block.streams) add(absToLoc(A, st.a).m, absToLoc(A, Math.max(st.a, st.b - 1)).m);
    for (const r of block.marks || []) { const m = absToLoc(A, r.at).m; add(m, m); }
    for (const x of this.staves(block)) { const r = a.rowOf(x.p, x.s); r1 = Math.min(r1, r); r2 = Math.max(r2, r); }
    if (r1 === Infinity) r1 = r2 = this.firstRow(block) ?? 0;
    m1 = Math.min(m1, last); m2 = Math.min(m2, last);
    return { kind: 'range', m1, m2, r1, r2, a: m1, ra: r1 };
  }
  // 一括編集の対象（囲んだ音符・記号だけ）
  range() {
    const b = this.sel.block;
    return { ...this.app.rangeStaves(this.measures(b)), only: new Set(this.ids()), streams: b.streams,
      marks: new Set((b.marks || []).filter(r => r.type === 'dir' || r.type === 'span').map(r => markKey(r.type, r.p, r.s, r.m, r.idx))) };
  }
  // 記号を付けたあと：囲んだ音符に付いた新しい記号も、いっしょに選ぶ（動かすときに付いてくるように）
  reattach(ids = null) {
    const a = this.app, s = this.sel;
    if (!s || a.state.mode !== 'select') return;
    const b = B.makeBlock(a.score, { ids: ids || this.ids(), marks: s.block.marks || [] });
    if (b) s.block = b;
    a.refreshOverlays(); a.updateUI();
  }
  // 囲んだ範囲を、次（前）の音符まで広げる・縮める
  grow(dir, end = 'right') {
    const a = this.app, s = this.sel, ids = [];
    if (!s?.block.streams.length) return;
    const was = this.ids().length;
    for (const st of s.block.streams) {
      const mine = B.blockIds(a.score, { streams: [st] });
      if (!mine.length) continue;
      const f = a.E.findEvent(a.score, end === 'right' ? mine[mine.length - 1] : mine[0]);
      const nx = (end === 'right') === (dir > 0) ? (dir > 0 ? a.E.nextEvent : a.E.prevEvent)(a.score, f) : null;
      if (nx) mine.push(nx.ev.id); else if ((end === 'right') !== (dir > 0) && mine.length > 1) mine.splice(end === 'right' ? -1 : 0, 1);
      ids.push(...mine);
    }
    // 前の範囲に付いていた記号はいったん外して、新しい範囲に付いているものを選び直す
    const old = new Set(B.attachedMarks(a.score, s.block.streams).map(B.refKey));
    const b = B.makeBlock(a.score, { ids, marks: s.block.marks.filter(r => !old.has(B.refKey(r))) });
    if (!b) return;
    s.block = b;
    a.refreshOverlays(); a.updateUI();
    if (this.ids().length === was) a.toast((end === 'right') !== (dir > 0) ? 'これ以上は縮められません' : dir > 0 ? 'これより後ろに音符はありません' : 'これより前に音符はありません');
  }
  // 音符だけ・記号だけにする
  keep(what) {
    const a = this.app, s = this.sel;
    s.block = what === 'notes' ? { streams: s.block.streams, marks: [] } : { streams: [], marks: s.block.marks };
    a.refreshOverlays(); a.updateUI();
    a.toast(`${this.summary()}を選んでいます`);
  }
  // すぐ後ろにもう一度（R）
  repeat() {
    const a = this.app, s = this.sel;
    if (!s.block.streams.length) return a.toast('くり返す音符か小節を囲んでください');
    const clip = B.readBlock(a.score, s.block), T = Math.max(...s.block.streams.map(x => x.b));
    let nb = null;
    a.edit('くり返し', () => { nb = B.writeClip(a.score, clip, T); if (!nb) return false; });
    if (!nb) return;
    a.state.sel = { kind: 'lasso', block: nb };
    a.refreshOverlays(); a.updateUI();
    const g = a.L.evGeom[this.ids()[0]];
    if (g) a.view.ensureVisible(g.page, g.x, g.oy + 2);
    a.toast('すぐ後ろに、もう一度入れました');
  }
  // 囲んだ n 個の音符を n連符に
  tuplet(n) {
    const a = this.app, ids = this.ids();
    let ok = null;
    if (ids.length === n) a.edit(n + '連符', () => { ok = a.E.tupletize(a.score, ids, n); if (!ok) return false; });
    if (!ok) return a.toast(n === 2 ? '2連符は、音符を1つだけ選んで付けてください' : `同じ小節に並んだ、同じ長さの音符を${n}つ囲むと、${n}連符にできます`, 3000);
    this.reattach(ids);
    a.toast(`${n}連符にしました（余った所は休符）`, 2200);
  }

  // ───────── 選べるものの位置（画面の座標）を集める ─────────
  // 浄書の記号のうち、段の頭に出るだけの「念のための」音部記号・調号は選ばない（本当に変えた所の記号だけ）
  static reminder(mk) {
    if (mk.ref.type !== 'attr' || !mk.key.startsWith('a:')) return false;
    return +mk.key.split(':')[2] !== mk.ref.m;
  }
  pageBoxes() {
    const a = this.app, L = a.L;
    return L.pages.map((p, i) => { const w = a.view.wraps[i]; if (!w) return null; const r = w.getBoundingClientRect(); return { left: r.left, top: r.top, k: r.width / p.w }; });
  }
  collect() {
    const a = this.app, L = a.L, P = this.pageBoxes(), items = [];
    const box = (pg, x0, x1, y0, y1) => ({ x0: pg.left + x0 * pg.k, x1: pg.left + x1 * pg.k, y0: pg.top + y0 * pg.k, y1: pg.top + y1 * pg.k });
    const byMeas = new Map();
    for (const id in L.evGeom) {
      const g = L.evGeom[id], pg = P[g.page];
      if (!pg || L.rows[g.r]?.kind === 'tab') continue;
      const b = box(pg, g.x, g.xr, g.oy + (g.top ?? 0), g.oy + (g.bot ?? 4));
      const cx = pg.left + ((g.x + g.xr) / 2) * pg.k;
      const heads = !g.rest && g.notes?.length ? g.notes.map(n => ({ x: cx, y: pg.top + (g.oy + n.y) * pg.k })) : [{ x: cx, y: (b.y0 + b.y1) / 2 }];
      items.push({ kind: 'ev', id, box: b, pts: heads, rest: !!g.rest });
      const mk = `${g.k}:${g.r}:${g.m}`;
      (byMeas.get(mk) || byMeas.set(mk, []).get(mk)).push(id);
    }
    for (const mk of L.marks) {
      const pg = P[mk.page];
      if (!pg || Lasso.reminder(mk)) continue;
      if (mk.ref.type === 'attr' && !mk.ref.m && !mk.ref.t) continue; // 曲の最初の記号は動かせない
      items.push({ kind: 'mk', ref: mk.ref, key: mk.key, box: box(pg, mk.x0, mk.x1, mk.oy + mk.y0, mk.oy + mk.y1) });
    }
    L.measures.forEach((mg, m) => {
      const sy = L.systems[mg.sys], pg = sy && P[sy.page];
      if (!pg) return;
      sy.staffYs.forEach((y, r) => {
        const row = L.rows[r];
        if (!row || row.kind === 'tab') return;
        items.push({ kind: 'meas', p: row.p, s: row.s, m, box: box(pg, mg.x0, mg.x1, y, y + (row.h || 4)), ids: byMeas.get(`${mg.sys}:${r}:${m}`) || [] });
      });
    });
    return items;
  }

  // 囲んだ形 → 選ばれるもの
  hits(pts, items) {
    const { area, perim } = shape(pts);
    // 細長い形（囲まずにサッとなぞった）：なぞった線に触れたものだけ
    const stroke = perim > 0 && (4 * Math.PI * area) / (perim * perim) < 0.12;
    const TOL = 6;
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const p of pts) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); by0 = Math.min(by0, p.y); by1 = Math.max(by1, p.y); }
    bx0 -= TOL; bx1 += TOL; by0 -= TOL; by1 += TOL;
    const out = { ids: new Set(), measures: [], marks: [], keys: [], stroke };
    for (const it of items) {
      const b = it.box;
      if (b.x1 < bx0 || b.x0 > bx1 || b.y1 < by0 || b.y0 > by1) continue;
      let hit;
      if (stroke) {
        if (it.kind === 'meas') continue;
        const pad = it.kind === 'ev' ? 5 : 3;
        hit = pts.some(p => p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad);
      } else if (it.kind === 'ev') {
        // 符頭のどれかが中（線のすぐそばも）。休符は真ん中
        hit = it.pts.some(p => inTol(pts, p.x, p.y, it.rest ? 3 : TOL));
      } else if (it.kind === 'mk') {
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        // 小さい記号は真ん中が中なら。長い線（スラー・松葉）は半分以上が中なら
        hit = inTol(pts, cx, cy, 4) || frac(pts, b, 6, 3) >= 0.5;
      } else {
        // 小節：五線の 6割以上を囲んだら、その小節まるごと（全部の声部）
        hit = frac(pts, b, 8, 3) >= 0.6;
      }
      if (!hit) continue;
      if (it.kind === 'ev') out.ids.add(it.id);
      else if (it.kind === 'mk') { out.marks.push(it.ref); out.keys.push(it.key); } else { out.measures.push({ p: it.p, s: it.s, m: it.m }); for (const id of it.ids) out.ids.add(id); }
    }
    return out;
  }

  // ───────── 囲む ─────────
  begin(e) {
    this.pts = [{ x: e.clientX, y: e.clientY }];
    this.adding = this.addNext || e.shiftKey || e.ctrlKey || e.metaKey;
    this.items = this.collect();
    this.liveT = 0;
    this.drawLine();
  }
  extend(e) {
    if (!this.pts) return;
    const l = this.pts[this.pts.length - 1];
    if (Math.hypot(e.clientX - l.x, e.clientY - l.y) < 3) return;
    this.pts.push({ x: e.clientX, y: e.clientY });
    this.drawLine();
    // 囲んでいる途中でも、選ばれるものを色で見せる（重くならないように、少し間をあけて）
    const now = performance.now();
    if (this.pts.length >= 4 && now - this.liveT > 45) { this.liveT = now; this.live(); }
  }
  live() {
    const h = this.hits(this.pts, this.items);
    this.app.view.highlight([...h.ids, ...h.keys], 'lcand');
    this.lineEl?.classList.toggle('stroke', h.stroke);
  }
  // 囲み終わり。囲んだと言えるほど動かしていなければ false（ふつうのタップとして扱う）
  finish(cancel = false) {
    const pts = this.pts;
    this.pts = null;
    this.hideLine();
    this.app.view.highlight([], 'lcand');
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
    this.lineEl.classList.toggle('add', !!this.adding);
    const p = this.pts;
    this.lineEl.firstChild.setAttribute('d', 'M' + p.map(q => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(' L') + (p.length > 2 ? ' Z' : ''));
  }
  hideLine() { if (this.lineEl) { this.lineEl.style.display = 'none'; this.lineEl.classList.remove('stroke'); } }

  select(pts) {
    const a = this.app;
    const h = this.hits(pts, this.items || this.collect());
    this.items = null;
    const adding = this.adding && this.sel;
    this.addNext = false;
    let block = B.makeBlock(a.score, { ids: [...h.ids], measures: h.measures, marks: h.marks });
    if (adding) block = B.unionBlock(a.score, this.sel.block, block);
    if (!block) {
      a.toast(h.stroke ? 'なぞった所に選べるものがありませんでした' : '囲んだ中に選べるものがありませんでした（音符・記号・小節を囲んでください）');
      a.refreshOverlays(); a.updateUI();
      return;
    }
    a.state.sel = { kind: 'lasso', block };
    a.view.hover(null);
    a.refreshOverlays(); a.updateUI();
    a.toast(`${this.summary(block)}を${adding ? '足しました' : '選びました'} · 出てきたボタンで移動・複製など`, 2400);
  }
  ids() { const s = this.sel; return s ? B.blockIds(this.app.score, s.block) : []; }
  // 「音符 5・休符 1・記号 2」
  summary(block = this.sel?.block) {
    if (!block) return '';
    const a = this.app, ids = B.blockIds(a.score, block);
    let n = 0, r = 0;
    for (const id of ids) { const f = a.E.findEvent(a.score, id); if (f?.ev.rest) r++; else if (f) n++; }
    const out = [];
    if (n) out.push(`音符 ${n}`);
    if (r && !n) out.push(`休符 ${r}`);
    if (block.marks?.length) out.push(`記号 ${block.marks.length}`);
    return out.join('・') || '休符';
  }

  // ───────── 囲んだ所の枠とボタン ─────────
  // 選んでいる記号の、浄書の上の記号（色を付ける・枠を出すため）
  selMarks(block, ids) {
    const L = this.app.L, want = new Set((block.marks || []).map(B.refKey)), evs = new Set(ids);
    return L.marks.filter(mk => !Lasso.reminder(mk) && (want.has(B.refKey(mk.ref)) || ((mk.ref.type === 'art' || mk.ref.type === 'lyr') && evs.has(mk.ref.id))));
  }
  refresh() {
    const a = this.app, s = this.sel;
    if (!s || a.state.mode !== 'select') { this.hideBox(); this.hideBar(); this.selBoxes = []; return []; }
    const ids = this.ids(), mks = this.selMarks(s.block, ids);
    const first = this.showBox(ids, mks);
    this.showBar(first);
    return [...ids, ...mks.map(mk => mk.key)];
  }
  showBox(ids, mks) {
    const a = this.app, L = a.L, sp = a.view.spPx, P = this.pageBoxes();
    const by = new Map();
    const put = (k, page, x0, x1, y0, y1) => {
      const b = by.get(k) || { page, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      b.x0 = Math.min(b.x0, x0); b.x1 = Math.max(b.x1, x1); b.y0 = Math.min(b.y0, y0); b.y1 = Math.max(b.y1, y1);
      by.set(k, b);
    };
    // つかんで動かせる所（画面の座標）。選んだものの近くを押したら「つかむ」
    this.selBoxes = [];
    const keep = (page, x0, x1, y0, y1) => { const pg = P[page]; if (pg) this.selBoxes.push({ x0: pg.left + x0 * pg.k, x1: pg.left + x1 * pg.k, y0: pg.top + y0 * pg.k, y1: pg.top + y1 * pg.k, sx: a.view.scroller.scrollLeft, sy: a.view.scroller.scrollTop }); };
    for (const id of ids) {
      const g = L.evGeom[id];
      if (!g) continue;
      put(g.k, g.page, g.x - 0.7, g.xr + 0.7, g.oy + (g.top ?? 0) - 1, g.oy + (g.bot ?? 4) + 1);
      keep(g.page, g.x - 0.4, g.xr + 0.4, g.oy + (g.top ?? 0) - 0.4, g.oy + (g.bot ?? 4) + 0.4);
    }
    for (const mk of mks) {
      put(mk.k, mk.page, mk.x0 - 0.5, mk.x1 + 0.5, mk.oy + mk.y0 - 0.5, mk.oy + mk.y1 + 0.5);
      keep(mk.page, mk.x0, mk.x1, mk.oy + mk.y0, mk.oy + mk.y1);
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
  // 画面の点が、選んだものの上（近く）か
  overSel(x, y) {
    if (!this.sel || this.placing || this.drag) return false;
    const sc = this.app.view.scroller, pad = 8;
    return this.selBoxes.some(b => {
      const dx = sc.scrollLeft - b.sx, dy = sc.scrollTop - b.sy;
      return x >= b.x0 - dx - pad && x <= b.x1 - dx + pad && y >= b.y0 - dy - pad && y <= b.y1 - dy + pad;
    });
  }
  // 選んだものを直接つかんだ：そのまま引っぱると移動（マウスは Ctrl / Alt で複製）。動かさずに離したら onTap
  grabAt(e, onTap) {
    if (!this.overSel(e.clientX, e.clientY)) return false;
    if (e.pointerType === 'touch' && !this.on) return false;
    this.startDrag(e.altKey || e.ctrlKey || e.metaKey ? 'dup' : 'move', e, null, { onTap });
    return true;
  }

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
      this.bar.addEventListener('contextmenu', (e) => e.preventDefault());
      this.bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-lb]');
        if (!b) return;
        e.stopPropagation();
        const k = b.dataset.lb;
        if (k === 'cut' || k === 'copy') return this.copy(k === 'cut');
        if (k === 'del') return this.clear();
        if (k === 'add') return this.toggleAdd();
        if (k === 'more') { // ボタンは描き直されることがあるので、位置だけ覚えておく
          const r = b.getBoundingClientRect();
          return openLassoMenu(a, { getBoundingClientRect: () => r });
        }
        if (k === 'close') { a.state.sel = null; this.addNext = false; this.cancelPlace(); a.refreshOverlays(); a.updateUI(); }
        if (k === 'cancel') this.cancelPlace();
      });
    }
    const p = this.placing;
    this.bar.innerHTML = p
      ? `<span class="lb-msg">${p === 'move' ? '移動' : '複製'}：置きたい所をタップ</span><button data-lb="cancel">${ICON.close}<span>やめる</span></button>`
      : `<button data-lb="move" class="lb-drag" title="押したままドラッグ：離した所へ移動（タップすると、置きたい所をタップで移動）。選んだものを直接つかんで引っぱっても動きます">${ICON.move}<span>移動</span></button>
        <button data-lb="dup" class="lb-drag" title="押したままドラッグ：離した所へ複製（タップすると、置きたい所をタップで複製）">${ICON.dup}<span>複製</span></button>
        <button data-lb="cut" title="切り取り（Ctrl+X）">${ICON.cut}<span>切り取り</span></button>
        <button data-lb="copy" title="コピー（Ctrl+C）。貼り付けは、置きたい所を選んで Ctrl+V か長押しメニュー">${ICON.copy}<span>コピー</span></button>
        <button data-lb="del" title="消す（音符は休符に、記号は取る。Delete）">${ICON.del}<span>消す</span></button>
        <button data-lb="add" class="lb-add${this.addNext ? ' active' : ''}" title="次に囲んだものを、今の選択に足す（Shift を押しながら囲んでも同じ）">${ICON.add}<span>${this.addNext ? '囲んで足す' : '足す'}</span></button>
        <button data-lb="more" class="lb-more" title="詳細：音の高さ・記号・音部記号・小節など、できること全部（右クリック・長押しでも）">${ICON.more}<span>詳細</span></button>
        <button data-lb="close" class="lb-x" title="選ぶのをやめる（Esc）">${ICON.close}</button>`;
    this.bar.hidden = false;
    // 囲んだ枠の左上の、すぐ上に出す（上が足りなければ枠の下）
    const w = a.view.wraps[box.page];
    if (!w) return;
    const sp = a.view.spPx, wr = w.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const ox = wr.left - sr.left + sc.scrollLeft, oy = wr.top - sr.top + sc.scrollTop;
    const bh = this.bar.offsetHeight || 48, bw = this.bar.offsetWidth || 400;
    let top = oy + box.y0 * sp - bh - 8;
    if (top < sc.scrollTop + 4) top = oy + box.y1 * sp + 8;
    const left = Math.max(sc.scrollLeft + 4, Math.min(sc.scrollLeft + sc.clientWidth - bw - 8, ox + box.x0 * sp));
    this.bar.style.left = left + 'px';
    this.bar.style.top = Math.max(0, top) + 'px';
  }
  hideBar() { if (this.bar) this.bar.hidden = true; this.hidePreview(); }
  toggleAdd() {
    const a = this.app;
    this.addNext = !this.addNext;
    if (this.addNext && !this.on) this.toggle(true);
    this.refresh();
    if (this.addNext) a.toast('足したいものを囲んでください（今の選択に足します）', 2400);
  }

  // ───────── コピー・切り取り・消す・貼り付け ─────────
  copy(cut = false) {
    const a = this.app, s = this.sel;
    if (!s) return;
    const clip = B.readBlock(a.score, s.block);
    a.clip = { kind: 'notes', clip, firstRow: this.firstRow(s.block) };
    if (cut) { a.edit('切り取り', () => B.clearBlock(a.score, s.block)); a.state.sel = null; a.refreshOverlays(); a.updateUI(); }
    const time = clip.marks.some(c => c.kind === 'time') ? '（拍子記号は貼り付けません）' : '';
    a.toast(`${cut ? '切り取りました' : 'コピーしました'}${time} · 置きたい音符か小節を選んで、貼り付け（Ctrl+V・長押しメニュー）`, 2800);
  }
  clear() {
    const a = this.app, s = this.sel;
    if (!s) return;
    const what = this.summary(s.block);
    a.edit('消す', () => B.clearBlock(a.score, s.block));
    a.state.sel = null;
    a.refreshOverlays(); a.updateUI();
    a.toast(`${what}を消しました（音符は休符に）· 元に戻すは Ctrl+Z`, 2200);
  }
  // 貼り付け：loc の位置（音符ならその音符の頭、小節なら小節の頭）から。いちばん上の段を loc の譜表に
  paste(loc) {
    const a = this.app, c = a.clip;
    const T = a.L.attrs[loc.m].start + (loc.t || 0);
    const delta = c.firstRow == null ? null : a.rowOf(loc.p, loc.s) - c.firstRow;
    let nb = null;
    a.edit('貼り付け', () => { nb = B.writeClip(a.score, c.clip, T, this.placer(delta)); if (!nb) return false; });
    if (!nb) return a.toast('ここには貼り付けられません（譜表が足りません）');
    a.state.mode = 'select';
    a.state.sel = { kind: 'lasso', block: nb };
    a.refreshOverlays(); a.updateUI();
  }

  // ───────── ドラッグで移動・複製 ─────────
  // いちばん上の段（譜表に付くもので。テンポなど小節に付くものだけなら null）
  firstRow(block) {
    const a = this.app;
    const rows = [...block.streams, ...(block.marks || []).filter(r => r.p != null)].map(x => a.rowOf(x.p, x.s));
    for (const r of block.marks || []) if (r.type === 'lyr' || r.type === 'art') { const f = a.E.findEvent(a.score, r.id); if (f) rows.push(a.rowOf(f.p, f.s)); }
    return rows.length ? Math.min(...rows) : null;
  }
  // delta 段ずらす（null ならずらさない）
  placer(delta) {
    const a = this.app;
    if (!delta) return (st) => ({ p: st.p, s: st.s });
    return (st) => { const r = a.rowOf(st.p, st.s) + delta, row = a.L.rows[r]; return row && row.kind !== 'tab' ? { p: row.p, s: row.s } : null; };
  }
  // ブロックの始まり（いちばん上の段の五線の真ん中）の画面の座標
  anchorClient(block) {
    const a = this.app, L = a.L;
    const loc = absToLoc(L.attrs, B.blockStart(block));
    const mg = L.measures[Math.min(loc.m, L.measures.length - 1)];
    if (!mg) return null;
    const sy = L.systems[mg.sys], r = this.firstRow(block) ?? 0, w = a.view.wraps[sy.page];
    if (!w) return null;
    const rc = w.getBoundingClientRect(), k = rc.width / L.pages[sy.page].w;
    return { x: rc.left + tickToX(mg, loc.m < L.measures.length ? loc.t : 0) * k, y: rc.top + (sy.staffYs[r] + 2) * k };
  }
  // 画面の点 → 置く所（始まりのティック・段のずれ）
  targetAt(x, y, d) {
    const a = this.app, L = a.L;
    const h = a.view.hit(a.view.locate(x + d.dx, y + d.dy));
    if (!h) return null;
    // 拍の頭から始まるかたまりは拍ごとに、裏拍からなら 8分・16分ごとに吸い付く（うっかり半拍ずれない）
    const s0 = B.blockStart(d.block), l0 = absToLoc(L.attrs, s0);
    // 小節の頭から始まって1小節以上あるかたまり（小節まるごと）は、小節線に吸い付く
    const whole = l0.t === 0 && d.clip.len >= (L.attrs[l0.m]?.len || Infinity);
    const grid = s0 % TPQ === 0 ? TPQ : s0 % (TPQ / 2) === 0 ? TPQ / 2 : TPQ / 4;
    let m = h.m;
    if (whole && h.x > (L.measures[m].x0 + L.measures[m].x1) / 2 && m + 1 < L.measures.length) m++;
    const mg = L.measures[m], len = L.attrs[m].len;
    let t = 0, best = Infinity;
    if (!whole) for (let q = 0; q < len; q += grid) { const dd = Math.abs(tickToX(mg, q) - h.x); if (dd < best) { best = dd; t = q; } }
    const delta = d.firstRow == null ? 0 : h.r - d.firstRow;
    const place = this.placer(delta);
    const ok = d.clip.streams.some(st => place(st)) || d.clip.marks.some(c => c.dm != null || place(c));
    if (!ok) return null;
    return { T: L.attrs[m].start + t, m, t, delta, place };
  }
  // ドラッグの前に、選んだ記号の見た目の大きさ（プレビュー用）
  markGeo(block) {
    const a = this.app, L = a.L, out = {};
    const want = new Map((block.marks || []).map(r => [B.refKey(r), r]));
    for (const mk of L.marks) {
      const rk = B.refKey(mk.ref), r = want.get(rk);
      if (!r || out[rk] || Lasso.reminder(mk)) continue;
      const loc = absToLoc(L.attrs, r.at), mg = L.measures[loc.m];
      if (!mg) continue;
      out[rk] = { r: mk.r, y0: mk.y0, y1: mk.y1, w: mk.x1 - mk.x0, dx: mk.x0 - tickToX(mg, loc.t) };
    }
    return out;
  }
  dragData(kind, block) {
    const a = this.app;
    return { kind, block, clip: B.readBlock(a.score, block), firstRow: this.firstRow(block), geo: this.markGeo(block), dx: 0, dy: 0 };
  }
  startDrag(kind, e, btn, { onTap = null } = {}) {
    const a = this.app, s = this.sel;
    if (!s) return;
    a.synth?.ensure();
    this.cancelPlace(false);
    const anchor = this.anchorClient(s.block);
    const d = Object.assign(this.dragData(kind, s.block), { pid: e.pointerId, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY,
      dx: anchor ? anchor.x - e.clientX : 0, dy: anchor ? anchor.y - e.clientY : 0, moved: false, target: null, grab: !btn });
    this.drag = d;
    btn?.classList.add('active');
    try { (btn || a.view.pagesEl).setPointerCapture(e.pointerId); } catch (err) { /* 未対応 */ }
    const sc = a.view.scroller;
    // 直接つかんだとき：動かさずに長く押したら、投げ縄のメニュー
    let lp = null;
    if (!btn && e.pointerType !== 'mouse') lp = setTimeout(() => { if (this.drag !== d || d.moved) return; finish(); this.drag = null; a.lassoMenu({ clientX: d.x0, clientY: d.y0 }); }, prefs.get('longPress'));
    const move = (ev) => {
      if (ev.pointerId !== d.pid) return;
      ev.preventDefault();
      d.cx = ev.clientX; d.cy = ev.clientY;
      if (!d.moved && Math.hypot(d.cx - d.x0, d.cy - d.y0) > 8) { d.moved = true; clearTimeout(lp); }
      if (d.moved) this.updateDrag();
    };
    const finish = () => {
      clearTimeout(lp);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cc, true);
      btn?.classList.remove('active');
      this.hidePreview();
    };
    const done = (ev, cancel) => {
      if (ev.pointerId !== d.pid || this.drag !== d) return;
      finish();
      this.drag = null;
      if (cancel) return;
      if (!d.moved) return onTap ? onTap(ev) : this.startPlace(kind);
      if (d.target) this.apply(d.kind, d.target, d);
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
    const evs = B.blockIds(a.score, nb).map(id => a.E.findEvent(a.score, id)).filter(f => f && !f.ev.rest);
    if (evs[0]) a.audition(evs[0].ev.notes, 0.3);
    const time = d.clip.marks.some(c => c.kind === 'time') ? '（拍子記号はそのまま）' : '';
    a.toast(`${kind === 'move' ? '移動' : '複製'}しました（${a.mname(tg.m)}の${a.dialogs.beatName(tg.m, tg.t)}から）${time}· 元に戻すは Ctrl+Z`, 2400);
  }

  // ボタンをタップしただけ：次にタップした所へ
  startPlace(kind) {
    const a = this.app, s = this.sel;
    if (!s) return;
    this.placing = kind;
    this.placeD = this.dragData(kind, s.block);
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
    if (!tg) { this.refresh(); this.app.updateUI(); return this.app.toast('そこには置けません（五線の上をタップしてください）'); }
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
      const at = (abs) => { const loc = absToLoc(A, abs); if (loc.m >= L.measures.length) return null; const mg = L.measures[loc.m], sy = L.systems[mg.sys], P = pagePx(sy.page); return P ? { loc, mg, sy, P } : null; };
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
          const g = at(tg.T + it.start);
          if (!g) continue;
          const { loc, mg, sy, P } = g;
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
      // 記号（入ったときの位置に、同じ大きさの枠）
      const Mt = absToLoc(A, tg.T).m;
      for (const c of d.clip.marks) {
        const geo = d.geo?.[c.rk] || { r: 0, y0: -3, y1: -1, w: 3, dx: 0 };
        let g, ri, x0, w = geo.w;
        if (c.dm != null) {
          if (c.kind === 'time') continue;
          const m = Mt + c.dm;
          if (m < 0 || m >= L.measures.length) continue;
          g = at(A[m].start);
          ri = geo.r;
          if (!g) continue;
          x0 = tickToX(g.mg, 0) + geo.dx;
        } else {
          const to = tg.place(c);
          if (!to) continue;
          g = at(tg.T + c.off);
          if (!g) continue;
          ri = a.rowOf(to.p, to.s);
          x0 = tickToX(g.mg, g.loc.t) + geo.dx;
          if (c.kind === 'span') {
            const e = at(tg.T + c.end);
            const x1 = e && e.mg.sys === g.mg.sys ? tickToX(e.mg, e.loc.t) + 1.2 : g.sy.x1 ?? g.mg.x1;
            w = Math.max(1.5, x1 - x0);
          }
        }
        const P = g.P, y = g.sy.staffYs[ri] ?? g.sy.staffYs[0];
        html += `<div class="lp-mk" style="left:${P.r.left + x0 * P.k}px;top:${P.r.top + (y + geo.y0) * P.k}px;width:${Math.max(6, w * P.k)}px;height:${Math.max(6, (geo.y1 - geo.y0) * P.k)}px"></div>`;
      }
    }
    const word = d.kind === 'move' ? '移動' : '複製';
    const tip = tg ? `ここに${word}：${a.mname(tg.m)}の${a.dialogs.beatName(tg.m, tg.t)}${tg.delta ? `（${Math.abs(tg.delta)}段${tg.delta > 0 ? '下' : '上'}）` : ''}` : 'ここには置けません';
    html += `<div class="lp-tip${tg ? '' : ' no'}" style="left:${px + 14}px;top:${py - 44}px">${tip}</div>`;
    el.innerHTML = html;
    // 吹き出しは画面の中に（指の右上。はみ出すなら左・下へ）
    const tipEl = el.lastElementChild, tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    if (px + 14 + tw > innerWidth - 8) tipEl.style.left = Math.max(8, px - 14 - tw) + 'px';
    if (py - 44 < 8) tipEl.style.top = Math.min(innerHeight - th - 8, py + 28) + 'px';
  }
  hidePreview() { if (this.prevEl) this.prevEl.hidden = true; }
}
