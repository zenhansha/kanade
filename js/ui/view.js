// 楽譜ビュー：ページの表示・ズーム・タップ位置の判定・カーソルなどの重ね表示
import { SMUFL } from '../smufl.js';
import { tickToX } from '../engrave/layout.js';
import { clefInfo } from '../core/score.js';
import { fromDiatonic, keyAlter, spellMidi } from '../core/music.js';
import { prefs } from '../prefs.js';

const G = SMUFL.glyphs;
const MM_PX = 96 / 25.4;
// スラーの曲線（3次ベジェ）の近くか
function nearCurve(c, x, y) {
  const w = c.xb - c.xa;
  for (let i = 0; i <= 24; i++) {
    const u = i / 24, v = 1 - u;
    const cx = v * v * v * c.xa + 3 * v * v * u * (c.xa + w * 0.22) + 3 * v * u * u * (c.xb - w * 0.22) + u * u * u * c.xb;
    const cy = v * v * v * c.ya + 3 * v * v * u * (c.ya + c.h) + 3 * v * u * u * (c.yb + c.h) + u * u * u * c.yb;
    if (Math.hypot(cx - x, cy - y) < 0.9) return true;
  }
  return false;
}
const PAGE_GAP = 28; // ページどうしの間隔（css の #pages の gap と同じ）

const midOf = (p) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
const distOf = (p) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);

export class ScoreView {
  constructor(app, scroller, pagesEl) {
    this.app = app;
    this.scroller = scroller;
    this.pagesEl = pagesEl;
    this.zoom = 1;
    this.fit = true; // 「画面に合わせる」状態か（ズームを手で変えたら false）
    this.L = null;
    this.wraps = [];
    this.ov = {};
    this.setupGestures();
  }

  get spPx() { return (this.app.score.settings.staffMm / 4) * MM_PX * this.zoom; }

  // 画面に合わせた倍率。基本はページの幅に合わせるが、PC の横長の大きな画面では
  // 1ページだけだと大きすぎるので、100% 以上を保てる範囲でページを横に並べる（見開き表示）
  // Phase 4：ページの並べ方ごとに合わせ方を変える
  //   vertical（縦・Word と同じ）= ページの幅に合わせる。PC の大きな画面では大きくなりすぎないよう 125% まで
  //   horizontal（横）= ページ全体が縦に入る大きさ / spread（見開き）= 2ページが横に入る大きさ
  //   scroll（1段スクロール）= 段の高さが画面に入る大きさ
  fitZoom() {
    const s = this.app.score.settings;
    const arr = this.app.viewOpts?.arrange || 'vertical';
    const pagePx = s.page.w * MM_PX, pageHPx = s.page.h * MM_PX;
    const availW = this.scroller.clientWidth - 72; // 左右の余白＋縦スクロールバーぶん
    const availH = this.scroller.clientHeight - 64;
    const fine = matchMedia('(pointer: fine)').matches;
    let z;
    if (arr === 'horizontal') z = availH / pageHPx;
    else if (arr === 'spread') z = (availW - PAGE_GAP) / (2 * pagePx);
    else if (arr === 'scroll') {
      const L = this.L, h = L && L.continuous ? L.pageH * (s.staffMm / 4) * MM_PX : pageHPx * 0.3;
      z = Math.min(1.6, availH / Math.max(1, h));
    } else {
      z = availW / pagePx;
      if (fine) z = Math.min(z, 1.25);
    }
    return Math.max(0.4, Math.min(3, z));
  }
  // 「画面に合わせる」に戻す
  // 環境設定の「楽譜を開いたときの大きさ」が決まった倍率なら、その倍率
  resetZoom() {
    const z = prefs.get('zoomStart');
    if (z === 'fit' || !(+z > 0)) { this.fit = true; this.zoom = this.fitZoom(); } else { this.fit = false; this.zoom = +z; }
  }
  // ウィンドウの大きさが変わったとき（PC ではよくある）。合わせた状態なら倍率も合わせ直す
  onResize() {
    if (!this.L) return;
    if (!this.fit) return this.rescale();
    const sc = this.scroller;
    const frac = sc.scrollHeight > 0 ? sc.scrollTop / sc.scrollHeight : 0;
    this.zoom = this.fitZoom();
    this.rescale();
    sc.scrollTop = frac * sc.scrollHeight;
  }

  render(L) {
    this.L = L;
    const spPx = this.spPx;
    this.pagesEl.style.setProperty('--pw', L.pageW * spPx + 'px');
    while (this.wraps.length > L.pages.length) this.wraps.pop().remove();
    L.pages.forEach((pg, i) => {
      let w = this.wraps[i];
      if (!w) {
        w = document.createElement('div');
        w.className = 'pagewrap';
        w.dataset.page = i;
        this.pagesEl.appendChild(w);
        this.wraps[i] = w;
      }
      w.style.width = pg.w * spPx + 'px';
      w.style.height = pg.h * spPx + 'px';
      w.innerHTML = `<svg class="page" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pg.w} ${pg.h}" data-page="${i}">${pg.svg}</svg>`;
    });
    this.ov = {};
    this.hoverId = null;
  }

  rescale() {
    if (!this.L) return;
    const spPx = this.spPx;
    this.pagesEl.style.setProperty('--pw', this.L.pageW * spPx + 'px');
    this.L.pages.forEach((pg, i) => {
      const w = this.wraps[i];
      w.style.width = pg.w * spPx + 'px';
      w.style.height = pg.h * spPx + 'px';
    });
  }

  // 画面座標 → ページと sp 座標
  locate(clientX, clientY) {
    for (let i = 0; i < this.wraps.length; i++) {
      const r = this.wraps[i].getBoundingClientRect();
      if (clientX >= r.left - 20 && clientX <= r.right + 20 && clientY >= r.top - 20 && clientY <= r.bottom + 20) {
        const s = this.L.pages[i].w / r.width;
        return { page: i, x: (clientX - r.left) * s, y: (clientY - r.top) * s };
      }
    }
    return null;
  }

  // sp 座標 → 段・譜表・小節・音の高さ
  hit(pt) {
    const L = this.L;
    if (!L || !pt) return null;
    let best = null;
    L.systems.forEach((sy, k) => {
      if (!sy || sy.page !== pt.page) return;
      sy.staffYs.forEach((sy0, r) => {
        const d = Math.abs(pt.y - (sy0 + (L.rows[r].h || 4) / 2)) - ((L.rows[r].h || 4) - 4) / 2;
        if (!best || d < best.d) best = { d, k, r, staffY: sy0 };
      });
    });
    if (!best || best.d > 14) return null;
    const sy = L.systems[best.k];
    let m = sy.ms[0];
    for (const mi of sy.ms) if (pt.x >= L.measures[mi].x0) m = mi;
    if (pt.x > L.measures[sy.ms[sy.ms.length - 1]].x1) m = sy.ms[sy.ms.length - 1];
    let row = L.rows[best.r];
    // TAB 譜をタップ：その弦の開放弦の音を、上の五線に入れる（あとは ↑↓ でフレットを上げ下げ）
    if (row.kind === 'tab' && row.src >= 0) {
      const tun = row.tuning || [64, 59, 55, 50, 45, 40];
      const str = Math.max(0, Math.min(tun.length - 1, Math.round((pt.y - best.staffY) / 1.5)));
      const fifths = L.fifthsAt ? L.fifthsAt(row.src, m) : L.attrs[m].fifths;
      const src = L.rows[row.src];
      return { ...best, r: row.src, staffY: L.systems[best.k].staffYs[row.src], m, p: src.p, s: src.s, pos: 0, pitch: spellMidi(tun[str], fifths), tabStr: str + 1, x: pt.x, y: pt.y, page: pt.page };
    }
    const clef = clefInfo(L.clefAtX ? L.clefAtX(best.r, m, pt.x) : L.clefs[m][best.r]);
    const pos = Math.round((best.staffY + 2 - pt.y) * 2);
    const dn = clef.mid + pos;
    // 記譜音表示のときは、その譜表に見えている調号で読む
    const fifths = L.fifthsAt ? L.fifthsAt(best.r, m) : L.attrs[m].fifths;
    const p0 = fromDiatonic(dn);
    const pitch = { ...p0, alter: keyAlter(fifths, p0.step) };
    return { ...best, m, p: row.p, s: row.s, pos, pitch, x: pt.x, y: pt.y, page: pt.page };
  }

  // 近くの音符/休符を探す
  nearestEvent(h, maxDist = 2.6) {
    const L = this.L;
    let best = null;
    for (const id in L.evGeom) {
      const g = L.evGeom[id];
      if (g.k !== h.k || g.r !== h.r) continue;
      const cx = Math.max(g.x, Math.min(h.x, g.xr));
      const top = g.oy + g.top, bot = g.oy + g.bot;
      const cy = Math.max(top, Math.min(h.y, bot));
      const d = Math.hypot(h.x - cx, (h.y - cy) * 0.7);
      if (d <= maxDist && (!best || d < best.d || (d === best.d && g.v === this.app.state.voice))) best = { d, id, g };
    }
    if (best && !best.g.rest && best.g.notes.length > 1) {
      // 和音なら一番近い音
      let ni = 0, nd = Infinity;
      best.g.notes.forEach((n, i) => { const d = Math.abs(best.g.oy + n.y - h.y); if (d < nd) { nd = d; ni = i; } });
      best.noteIndex = best.g.notes[ni].k;
    } else if (best && !best.g.rest) best.noteIndex = best.g.notes[0].k;
    return best;
  }

  // クリックした所にある記号（強弱・スラー・歌詞・コードネーム・反復記号など）。音符のすぐ近くなら音符を優先する
  // pad = 記号の外側どこまでを「当たり」にするか（sp）。指は大きいので広めにする。
  // いちばん近い記号（同じ近さなら小さい記号）を返し、その近さを this.hitD に入れる（0 = 記号の上）
  hitMark(pt, pad = 0) {
    const L = this.L;
    this.hitD = Infinity;
    if (!L || !pt || !L.marks) return null;
    let best = null;
    for (const mk of L.marks) {
      if (mk.page !== pt.page) continue;
      const y = pt.y - mk.oy;
      const d = Math.hypot(Math.max(mk.x0 - pt.x, 0, pt.x - mk.x1), Math.max(mk.y0 - y, 0, y - mk.y1));
      if (d > pad) continue;
      if (mk.curve && !nearCurve(mk.curve, pt.x, y)) continue;
      const area = (mk.x1 - mk.x0) * (mk.y1 - mk.y0);
      if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && area < best.area)) best = { mk, area, d };
    }
    if (best) this.hitD = best.d;
    return best ? best.mk : null;
  }

  // 楽譜の上に重ねる文字入力欄（歌詞・コードネーム）。描き直しても消えないように、ページの外（スクロール領域）に置く。
  // 入力している音符を隠さないように、欄は文字の長さの分だけにして、音符の下（コードネームは上）に置く。
  // ボタン（1番・2番、前・次・完了 …）は別の帯にして、画面のいちばん下（画面キーボードがあれば、そのすぐ上）に出す
  // side = 'below'（音符の下）| 'above'（音符の上）、id = 入力している音符
  // chips = 1番・2番 … のボタン [{ label, on, title, run }] / actions = 前・次・ハイフン・完了 … のボタン
  showEditor({ page, x, y, id, side = 'below', value = '', label = '', align = 'center', onKey, onInput, chips = null, actions = null }) {
    if (!this.wraps[page]) return null;
    let box = this.editorEl;
    if (!box) {
      box = document.createElement('div');
      box.className = 'inl';
      box.innerHTML = '<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="next"><i class="inl-w"></i>';
      this.scroller.appendChild(box);
      this.editorEl = box;
      const bar = this.editorBar = document.createElement('div');
      bar.className = 'inl-bar';
      bar.innerHTML = '<span class="inl-l"></span><span class="inl-c"></span><span class="inl-a"></span>';
      document.body.appendChild(bar);
      document.body.classList.add('inl-open');
      const inp = box.querySelector('input');
      inp.addEventListener('keydown', (e) => this.editorKey && this.editorKey(e, inp));
      inp.addEventListener('input', (e) => { this.placeEditor(); if (this.editorInput) this.editorInput(e, inp); });
      inp.addEventListener('blur', () => setTimeout(() => { if (this.editorEl === box && document.activeElement !== inp && this.editorBlur) this.editorBlur(inp); }, 150));
      // ボタンは押した瞬間に動かし、既定の動き（フォーカス移動）を止める：入力欄が閉じず、iPad の画面キーボードも出たまま
      const press = (e) => {
        e.preventDefault();
        const b = e.target.closest('button[data-i]');
        if (!b) return;
        const list = b.parentNode.classList.contains('inl-a') ? this.editorActions : this.editorChips;
        const c = list?.[+b.dataset.i];
        if (c) c.run();
      };
      bar.addEventListener('touchstart', press, { passive: false });
      bar.addEventListener('mousedown', press);
      // 画面キーボードが出たり消えたりしたら、置き直す
      this.editorVV = () => { this.placeEditor(); clearTimeout(this.editorVT); this.editorVT = setTimeout(() => this.revealEditor(), 120); };
      window.visualViewport?.addEventListener('resize', this.editorVV);
      window.visualViewport?.addEventListener('scroll', this.editorVV);
    }
    this.editorKey = onKey; this.editorInput = onInput;
    this.editorAt = { page, x, y, id, side, align };
    box.hidden = false;
    const bar = this.editorBar;
    bar.querySelector('.inl-l').textContent = label;
    this.editorChips = chips && chips.length ? chips : null;
    this.editorActions = actions && actions.length ? actions : null;
    const fill = (el, list) => {
      el.hidden = !list;
      el.innerHTML = (list || []).map((c, i) => `<button type="button" tabindex="-1" data-i="${i}"${c.on ? ' class="on"' : ''}${c.title ? ` title="${c.title}"` : ''}>${c.label}</button>`).join('');
    };
    fill(bar.querySelector('.inl-c'), this.editorChips);
    fill(bar.querySelector('.inl-a'), this.editorActions);
    const inp = box.querySelector('input');
    inp.value = value;
    this.placeEditor();
    inp.focus({ preventScroll: true });
    inp.select();
    this.revealEditor();
    return inp;
  }
  // 入力欄と、ボタンの帯の場所を決める
  placeEditor() {
    const box = this.editorEl, at = this.editorAt, w = this.wraps[at?.page];
    if (!box || !w) return;
    const sp = this.spPx, sc = this.scroller, wr = w.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const ox = wr.left - sr.left + sc.scrollLeft, oy = wr.top - sr.top + sc.scrollTop;
    const inp = box.querySelector('input'), ruler = box.querySelector('.inl-w');
    // 16px より小さいと、iPad の Safari が勝手に拡大してしまう
    box.style.fontSize = Math.max(16, Math.min(26, 2.3 * sp)) + 'px';
    ruler.textContent = inp.value;
    inp.style.width = `calc(${Math.ceil(ruler.offsetWidth)}px + 1.3em)`;
    const bw = box.offsetWidth, bh = box.offsetHeight;
    let left = ox + at.x * sp - (at.align === 'left' ? 6 : bw / 2);
    left = Math.max(ox + 2, Math.min(ox + wr.width - bw - 2, left));
    // 文字の行に重ねるのが基本。ただし、同じ段の音符・符尾・譜線とは重ならない所まで下げる（上げる）
    let top = oy + at.y * sp - bh * 0.72;
    const g0 = this.L.evGeom[at.id], gap = 4;
    if (g0) {
      const x0 = (left - ox) / sp - 0.3, x1 = (left - ox + bw) / sp + 0.3, below = at.side === 'below';
      let lim = below ? g0.oy + 4 : g0.oy;
      for (const id in this.L.evGeom) {
        const g = this.L.evGeom[id];
        if (g.page !== at.page || g.k !== g0.k || g.r !== g0.r || (id !== at.id && (g.xr < x0 || g.x > x1))) continue;
        lim = below ? Math.max(lim, g.oy + g.bot) : Math.min(lim, g.oy + g.top);
      }
      top = below ? Math.max(top, oy + lim * sp + gap) : Math.min(top, oy + lim * sp - gap - bh);
    }
    box.style.left = left + 'px'; box.style.top = top + 'px';
    const vv = window.visualViewport, H = window.innerHeight, bar = this.editorBar;
    const under = Math.max(H - sr.bottom, vv ? H - vv.offsetTop - vv.height : 0);
    bar.style.bottom = Math.max(0, under) + 8 + 'px';
    bar.style.left = sr.left + sr.width / 2 + 'px';
    bar.style.maxWidth = sr.width - 12 + 'px';
  }
  // 入力している音符と入力欄が、ボタンの帯やキーボードに隠れないようにスクロールする
  revealEditor() {
    const box = this.editorEl, at = this.editorAt, g = this.L.evGeom[at?.id], w = this.wraps[at?.page];
    if (!box || !g || !w) return;
    const sc = this.scroller, sr = sc.getBoundingClientRect(), wr = w.getBoundingClientRect(), b = box.getBoundingClientRect(), sp = this.spPx, m = 14;
    const y0 = Math.min(b.top, wr.top + (g.oy + Math.min(0, g.top)) * sp), y1 = Math.max(b.bottom, wr.top + (g.oy + Math.max(4, g.bot)) * sp);
    const lo = Math.max(sr.top, window.visualViewport?.offsetTop || 0) + m, hi = this.editorBar.getBoundingClientRect().top - m;
    let dy = 0, dx = 0;
    if (y0 < lo || y1 > hi) {
      // 次の段もなるべく見えるように、上から 1/3 くらいの所へ。入りきらないときは、入力欄を優先する
      const want = Math.max(lo, Math.min(lo + (hi - lo) * 0.33 - (y1 - y0) / 2, hi - (y1 - y0)));
      dy = y0 - want;
      if (y1 - dy > hi) dy = y1 - hi;
    }
    if (b.left < sr.left + 40 || b.right > sr.right - 60) dx = b.left + b.width / 2 - (sr.left + sr.width * 0.4);
    if (Math.abs(dy) > 1 || Math.abs(dx) > 1) sc.scrollTo({ left: Math.max(0, sc.scrollLeft + dx), top: Math.max(0, sc.scrollTop + dy), behavior: 'smooth' });
  }
  hideEditor() {
    if (!this.editorEl) return;
    const el = this.editorEl, bar = this.editorBar;
    this.editorEl = this.editorBar = this.editorAt = null; this.editorKey = null; this.editorInput = null; this.editorChips = null; this.editorActions = null;
    clearTimeout(this.editorVT);
    window.visualViewport?.removeEventListener('resize', this.editorVV);
    window.visualViewport?.removeEventListener('scroll', this.editorVV);
    document.body.classList.remove('inl-open');
    el.remove(); bar.remove();
  }

  // 小節内のどのタイミングに入れるか（オンセット・音価の格子から一番近いもの）
  snapTick(h, stepTicks, voiceStarts) {
    const mg = this.L.measures[h.m];
    const cands = new Set([0]);
    mg.ons.forEach(o => cands.add(o.t));
    voiceStarts.forEach(t => cands.add(t));
    if (stepTicks) for (let t = 0; t < mg.len; t += stepTicks) cands.add(t);
    let best = 0, bd = Infinity;
    for (const t of cands) {
      if (t >= mg.len) continue;
      const d = Math.abs(tickToX(mg, t) - h.x);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  // ── 重ね表示 ──
  overlay(name, page, cls) {
    let el = this.ov[name];
    const wrap = this.wraps[page];
    if (!wrap) return null;
    if (!el || el.parentNode !== wrap) {
      if (el) el.remove();
      el = document.createElement('div');
      el.className = 'ov ' + cls;
      wrap.appendChild(el);
      this.ov[name] = el;
    }
    el.hidden = false;
    return el;
  }
  hideOverlay(name) { if (this.ov[name]) this.ov[name].hidden = true; }

  showCaret(loc, durGlyph) {
    const L = this.L;
    if (!L || !loc || !L.measures[loc.m]) return this.hideOverlay('caret');
    const mg = L.measures[loc.m];
    const sy = L.systems[mg.sys];
    const r = L.rows.findIndex(x => x.p === loc.p && x.s === loc.s);
    if (r < 0) return this.hideOverlay('caret');
    const x = tickToX(mg, loc.t);
    const sp = this.spPx;
    const el = this.overlay('caret', sy.page, 'caret');
    el.style.left = (x - 0.3) * sp + 'px';
    el.style.top = (sy.staffYs[r] - 1.2) * sp + 'px';
    el.style.height = 6.4 * sp + 'px';
    el.innerHTML = durGlyph ? `<span class="lbl">${durGlyph}</span>` : '';
    return { page: sy.page, x, y: sy.staffYs[r] };
  }

  showGhost(h, headGlyph, label) {
    if (!h) return this.hideOverlay('ghost');
    const L = this.L;
    const mg = L.measures[h.m];
    const x = tickToX(mg, h.t);
    const sp = this.spPx;
    const el = this.overlay('ghost', h.page, 'ghost');
    const y = h.staffY + 2 - h.pos / 2;
    el.style.left = x * sp + 'px';
    el.style.top = y * sp + 'px';
    el.style.fontSize = 4 * sp + 'px';
    // 加線もゴーストで見せる
    let ledg = '';
    const lines = [];
    for (let Lp = 6; Lp <= h.pos; Lp += 2) lines.push(Lp);
    for (let Lp = -6; Lp >= h.pos; Lp -= 2) lines.push(Lp);
    for (const Lp of lines) ledg += `<div style="position:absolute;left:${-0.4 * sp}px;top:${((h.pos - Lp) / 2) * sp - 0.08 * sp}px;width:${2 * sp}px;height:${Math.max(1, 0.16 * sp)}px;background:currentColor"></div>`;
    el.innerHTML = `${ledg}<span class="gl">${G[headGlyph].c}</span><span class="pn" style="top:${(this.ghostLift ? -9 : -4.2) * sp}px;left:${-0.2 * sp}px">${label}</span>`;
  }

  showRange(range) {
    const L = this.L;
    if (!range || !L) { for (const k in this.ov) if (k.startsWith('rng')) this.ov[k].hidden = true; return; }
    const sp = this.spPx;
    let n = 0;
    // 段ごとに長方形を描く
    const bySys = new Map();
    for (let m = range.m1; m <= range.m2; m++) {
      const mg = L.measures[m];
      if (!mg) continue;
      const b = bySys.get(mg.sys) || { x0: Infinity, x1: -Infinity };
      b.x0 = Math.min(b.x0, mg.x0); b.x1 = Math.max(b.x1, mg.x1);
      bySys.set(mg.sys, b);
    }
    for (const [k, b] of bySys) {
      const sy = L.systems[k];
      const y0 = sy.staffYs[range.r1] - 1, y1 = sy.staffYs[range.r2] + (this.L.rows[range.r2]?.h || 4) + 1;
      const el = this.overlay('rng' + n++, sy.page, 'rangesel');
      el.style.left = b.x0 * sp + 'px'; el.style.top = y0 * sp + 'px';
      el.style.width = (b.x1 - b.x0) * sp + 'px'; el.style.height = (y1 - y0) * sp + 'px';
    }
    for (const k in this.ov) if (k.startsWith('rng') && +k.slice(3) >= n) this.ov[k].hidden = true;
  }

  // back / fwd：前後の小節を続けて弾くか（くり返しなどで別の所へ飛ぶときは false）
  showPlayLine(m, t, back = false, fwd = false) {
    const L = this.L;
    if (!L || m == null || !L.measures[m]) return this.hideOverlay('play');
    const mg = L.measures[m];
    const sy = L.systems[mg.sys];
    const x = this.playX(m, t, back, fwd);
    const sp = this.spPx;
    const el = this.overlay('play', sy.page, 'playline');
    // left / top を変えると、1コマごとに楽譜のページまで描き直しになる。transform なら線だけが動く
    const h = (sy.staffYs[sy.staffYs.length - 1] - sy.staffYs[0] + 8) * sp + 'px';
    if (el.style.height !== h) el.style.height = h;
    el.style.transform = `translate3d(${(x * sp).toFixed(2)}px,${((sy.staffYs[0] - 2) * sp).toFixed(2)}px,0)`;
    return { page: sy.page, x, y: sy.staffYs[0] };
  }
  // 再生の線の横の位置。音符の所はぴったり通って、そのあいだは速さがなめらかに変わる曲線でつなぐ。
  // 小節の終わりも、次の小節の最初の音符まで続けて動く（小節線で飛ばない）
  playX(m, t, back, fwd) {
    const L = this.L, mg = L.measures[m];
    // まとめた休み（パート譜の長い休み）：何小節分でも、1回でゆっくり通りぬける
    if (mg.grp) {
      const g = mg.grp, nx = L.measures[g.last + 1], x0 = mg.ons[0]?.x ?? mg.cx, x1 = nx && nx.sys === mg.sys && nx.ons[0] ? nx.ons[0].x : mg.x1 - 0.8;
      return x0 + (x1 - x0) * (m - g.first + t / mg.len) / g.count;
    }
    if (this.pathOf !== L) { this.pathOf = L; this.paths = new Map(); }
    const near = (k) => { const q = L.measures[k]; return q && q !== mg && q.sys === mg.sys && q.ons?.length ? q : null; };
    const pm = back ? near(m - 1) : null, nm = fwd ? near(m + 1) : null, key = `${m}:${pm ? 1 : 0}${nm ? 1 : 0}`;
    let P = this.paths.get(key);
    if (!P) {
      const pts = [], add = (tt, x) => { const z = pts[pts.length - 1]; if (!z || (tt > z.t && x > z.x)) pts.push({ t: tt, x }); };
      if (pm) for (const o of pm.ons.slice(-2)) add(o.t - pm.len, o.x);
      if (!pm && mg.ons[0]?.t > 0) add(0, mg.cx);
      for (const o of mg.ons) add(o.t, o.x);
      if (nm) for (const o of nm.ons.slice(0, 2)) add(o.t + mg.len, o.x); else add(mg.len, mg.x1 - 0.8);
      // 行きすぎない3次の補間（Fritsch–Carlson）
      const n = pts.length, d = [];
      for (let i = 0; i + 1 < n; i++) d.push((pts[i + 1].x - pts[i].x) / (pts[i + 1].t - pts[i].t));
      pts.forEach((q, i) => {
        if (n < 2) q.k = 0; else if (!i) q.k = d[0]; else if (i === n - 1) q.k = d[n - 2];
        else { const h0 = q.t - pts[i - 1].t, h1 = pts[i + 1].t - q.t, w0 = 2 * h1 + h0, w1 = h1 + 2 * h0; q.k = (w0 + w1) / (w0 / d[i - 1] + w1 / d[i]); }
      });
      this.paths.set(key, (P = pts));
    }
    if (P.length < 2) return tickToX(mg, t);
    let i = 0;
    while (i + 2 < P.length && P[i + 1].t <= t) i++;
    const A = P[i], B = P[i + 1], h = B.t - A.t, u = Math.max(0, Math.min(1, (t - A.t) / h)), u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * A.x + (u3 - 2 * u2 + u) * h * A.k + (3 * u2 - 2 * u3) * B.x + (u3 - u2) * h * B.k;
  }

  // 演奏についてくる：次に弾く場所の線（再生の線とは別の色）
  showFollowLine(m, t) {
    const L = this.L;
    if (!L || !L.measures[m]) return this.hideOverlay('follow');
    const mg = L.measures[m], sy = L.systems[mg.sys], sp = this.spPx;
    const el = this.overlay('follow', sy.page, 'playline followline');
    el.style.left = tickToX(mg, t) * sp + 'px';
    el.style.top = (sy.staffYs[0] - 2) * sp + 'px';
    el.style.height = (sy.staffYs[sy.staffYs.length - 1] - sy.staffYs[0] + 8) * sp + 'px';
  }

  // 演奏についてくる：ページめくり。今の段と次の段がどちらも見えるようにスクロールする。
  //   ・ページ全体が画面に入るなら、ページの頭にそろえる（紙の楽譜と同じ見え方）
  //   ・ページの最後の段の後半に来たら、次の段（次のページ）も見せる（半ページめくり：今の段は見えたまま）
  //   ・1段スクロールの表示では、今の位置が左から 1/4 くらいに来るように横へ送る
  followTo(m, t) {
    const L = this.L, mg = L?.measures[m];
    if (!mg) return;
    const sc = this.scroller, sp = this.spPx, sr = sc.getBoundingClientRect();
    const sysK = mg.sys, sy = L.systems[sysK];
    const pageBox = (pg) => { const w = this.wraps[pg]; if (!w) return null; const r = w.getBoundingClientRect(); return { l: r.left - sr.left + sc.scrollLeft, t: r.top - sr.top + sc.scrollTop, w: r.width, h: r.height }; };
    const sysBox = (k) => { const s = L.systems[k], P = pageBox(s.page); return { l: P.l + s.x0 * sp, t: P.t + (s.top - 1) * sp, r: P.l + s.x1 * sp, b: P.t + (s.bottom + 1) * sp, page: s.page }; };
    const vw = sc.clientWidth, vh = sc.clientHeight;
    const view = { l: sc.scrollLeft, t: sc.scrollTop, r: sc.scrollLeft + vw, b: sc.scrollTop + vh };
    const inside = (b) => b.l >= view.l - 2 && b.r <= view.r + 2 && b.t >= view.t - 2 && b.b <= view.b + 2;
    let left = view.l, top = view.t;
    if (this.app.viewOpts.arrange === 'scroll') {
      const P = pageBox(sy.page), x = P.l + tickToX(mg, t) * sp;
      if (x < view.l + vw * 0.1 || x > view.l + vw * 0.7) left = x - vw * 0.25;
      const cb = sysBox(sysK);
      if (cb.t < view.t || cb.b > view.b) top = cb.t - 8;
    } else {
      const cur = sysBox(sysK);
      const x = tickToX(mg, t), frac = (x - sy.contentX) / Math.max(1, sy.x1 - sy.contentX);
      const nxt = L.systems[sysK + 1] && (L.systems[sysK + 1].page === sy.page || frac > 0.5) ? sysBox(sysK + 1) : null;
      if (inside(cur) && (!nxt || inside(nxt))) return;
      const u = nxt ? { l: Math.min(cur.l, nxt.l), t: Math.min(cur.t, nxt.t), r: Math.max(cur.r, nxt.r), b: Math.max(cur.b, nxt.b) } : cur;
      const P = pageBox(sy.page);
      if (P.w <= vw + 2 && P.h <= vh + 2 && (!nxt || nxt.page === sy.page)) { left = P.l - 8; top = P.t - 8; }
      else if (u.r - u.l <= vw && u.b - u.t <= vh) {
        // 2つの段が入る：今の段の頭（横に並べたときはページの左端）にそろえる
        left = u.r > view.r || u.l < view.l ? Math.min(cur.l, nxt?.l ?? cur.l) - 8 : view.l;
        top = u.b > view.b || u.t < view.t ? u.t - 8 : view.t;
      } else { left = cur.r > view.r || cur.l < view.l ? cur.l - 8 : view.l; top = cur.t - 8; }
    }
    left = Math.max(0, left); top = Math.max(0, top);
    if (Math.abs(left - sc.scrollLeft) > 2 || Math.abs(top - sc.scrollTop) > 2) sc.scrollTo({ left, top, behavior: 'smooth' });
  }

  // マウスを乗せた音符をうっすら色付け（PC 用。クリックで選べることが分かるように）
  hover(id) {
    if (id && !prefs.get('hover')) id = null;
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.highlight(id ? [id] : [], 'hov');
  }

  highlight(ids, cls = 'sel') {
    this.pagesEl.querySelectorAll('.' + cls).forEach(e => e.classList.remove(cls));
    for (const id of ids) this.pagesEl.querySelectorAll(`[data-id="${id}"]`).forEach(e => e.classList.add(cls));
  }

  // 和音の中の選んだ音だけを、別の色にする（mk = { id, ks } か null）
  markNotes(mk) {
    this.pagesEl.querySelectorAll('.sel-note').forEach(e => e.classList.remove('sel-note'));
    if (mk) for (const k of mk.ks) this.pagesEl.querySelectorAll(`[data-id="${mk.id}"] .n${k}`).forEach(e => e.classList.add('sel-note'));
  }

  // 位置（sp）が画面内に入るようにスクロール
  ensureVisible(page, x, y, margin = 80) {
    const w = this.wraps[page];
    if (!w) return;
    const sp = this.spPx;
    const sc = this.scroller;
    const wr = w.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const px = wr.left - sr.left + sc.scrollLeft + x * sp;
    const py = wr.top - sr.top + sc.scrollTop + y * sp;
    // 縦と横をいっしょに1回でスクロールする（別々に呼ぶと、あとの方が前のなめらかなスクロールを止めてしまう）
    let top = sc.scrollTop, left = sc.scrollLeft;
    if (py < sc.scrollTop + margin) top = py - margin * 1.5;
    else if (py > sc.scrollTop + sc.clientHeight - margin * 2) top = py - sc.clientHeight / 2;
    if (px < sc.scrollLeft + margin || px > sc.scrollLeft + sc.clientWidth - margin) left = Math.max(0, px - sc.clientWidth / 2);
    if (Math.abs(top - sc.scrollTop) > 1 || Math.abs(left - sc.scrollLeft) > 1) sc.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: 'smooth' });
  }

  // ───────── 再生についていくスクロール ─────────
  // ページの中の段の位置（スクロールする中身の座標・px）
  sysBoxPx(k) {
    const L = this.L, s = L.systems[k], w = this.wraps[s?.page];
    if (!s || !w) return null;
    const sc = this.scroller, sp = this.spPx, sr = sc.getBoundingClientRect(), r = w.getBoundingClientRect();
    const pl = r.left - sr.left + sc.scrollLeft, pt = r.top - sr.top + sc.scrollTop;
    return { l: pl + s.x0 * sp, r: pl + s.x1 * sp, t: pt + (s.top - 1.5) * sp, b: pt + (s.bottom + 1.5) * sp, pl, pt, pw: r.width, ph: r.height, page: s.page };
  }
  followReset() { this.followGoal = null; }
  // mode = 'page'：ページめくり（今の段がはみ出す前・次の段を見せる位置に来たら、まとめて送る）
  //        'line'：いつも同じ高さ（今の段の上を、画面の上から決まった位置に）
  // 何回呼ばれても、行き先が同じならスクロールを出し直さない（出し直すと、なめらかなスクロールがガタガタになる）
  followPlayback(m, t, mode = 'page') {
    const L = this.L, mg = L?.measures[m];
    if (!mg) return;
    const sc = this.scroller, sp = this.spPx;
    const k = mg.sys, sy = L.systems[k], cur = this.sysBoxPx(k);
    if (!cur) return;
    const vw = sc.clientWidth, vh = sc.clientHeight;
    const maxL = Math.max(0, sc.scrollWidth - vw), maxT = Math.max(0, sc.scrollHeight - vh);
    // 今スクロールしている途中なら、その行き先を「今の画面」として考える
    const g = this.followGoal;
    const vl = g ? g.left : sc.scrollLeft, vt = g ? g.top : sc.scrollTop;
    let left = vl, top = vt;
    const x = cur.pl + tickToX(mg, t) * sp;
    // ── 横 ──
    const scrollMode = this.app.viewOpts.arrange === 'scroll';
    if (scrollMode || cur.r - cur.l > vw - 16) {
      // 段が画面より横に長い：線が右の 80% を越えたら（左にはみ出したら）、線が左から 20% に来るように
      if (x > vl + vw * 0.8 || x < vl + vw * 0.04) left = x - vw * 0.2;
    } else if (cur.l < vl - 2 || cur.r > vl + vw + 2) {
      left = cur.pw <= vw ? cur.pl - (vw - cur.pw) / 2 : cur.l - 12;
    }
    // ── 縦 ──
    if (mode === 'line') {
      top = cur.t - vh * prefs.get('followPos') / 100;
    } else {
      const frac = (tickToX(mg, t) - sy.contentX) / Math.max(1, sy.x1 - sy.contentX);
      const nxt = !scrollMode && L.systems[k + 1] && frac * 100 >= prefs.get('followAt') ? this.sysBoxPx(k + 1) : null;
      const inV = (b) => b.t >= vt - 2 && b.b <= vt + vh + 2;
      if (!inV(cur) || (nxt && !inV(nxt))) {
        // ページ全体が画面に入って、次の段も同じページ：ページの頭にそろえる（紙の楽譜と同じ見え方）
        // そうでなければ、今の段を画面の上に（次の段はその下に見える）
        if (cur.ph <= vh && (!nxt || nxt.page === cur.page)) top = cur.pt - 8;
        else top = cur.t - 8;
      }
    }
    left = Math.round(Math.min(maxL, Math.max(0, left)));
    top = Math.round(Math.min(maxT, Math.max(0, top)));
    if (g && Math.abs(g.left - left) < 3 && Math.abs(g.top - top) < 3) return;
    if (!g && Math.abs(sc.scrollLeft - left) < 3 && Math.abs(sc.scrollTop - top) < 3) return;
    this.followGoal = { left, top };
    sc.scrollTo({ left, top, behavior: prefs.get('followSmooth') ? 'smooth' : 'auto' });
  }
  // 小節の段が画面の上の方に来るように（再生を止めたとき、始めた所へ戻る）
  revealMeasure(m) {
    const mg = this.L?.measures[m];
    const b = mg && this.sysBoxPx(mg.sys);
    if (!b) return;
    const sc = this.scroller;
    sc.scrollTo({ left: b.r - b.l > sc.clientWidth ? Math.max(0, b.pl + mg.x0 * this.spPx - 24) : sc.scrollLeft, top: Math.max(0, b.t - 8), behavior: 'smooth' });
  }

  // ── ピンチズーム（iPad Safari の gesture イベント / PC の Ctrl+ホイール） ──
  setupGestures() {
    let startZoom = 1, anchor = null;
    const sc = this.scroller;
    sc.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      if (this.app.state.mode === 'input') return; // 入力モードは panStart〜panEnd で扱う
      startZoom = this.zoom;
      const r = sc.getBoundingClientRect();
      anchor = { cx: e.clientX - r.left, cy: e.clientY - r.top, sl: sc.scrollLeft, st: sc.scrollTop };
    });
    sc.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      if (!anchor || this.app.state.mode === 'input') return;
      const s = Math.max(0.4, Math.min(3, startZoom * e.scale)) / startZoom;
      this.pagesEl.style.transform = `scale(${s})`;
      this.pagesEl.style.transformOrigin = `${anchor.cx + anchor.sl}px ${anchor.cy + anchor.st}px`;
    });
    sc.addEventListener('gestureend', (e) => {
      e.preventDefault();
      if (!anchor || this.app.state.mode === 'input') return;
      this.pagesEl.style.transform = '';
      this.setZoom(startZoom * e.scale, anchor);
      anchor = null;
    });
    sc.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      // 環境設定で Ctrl＋ホイールの拡大をやめたとき：ふつうにスクロールする（ブラウザごと拡大されないように）
      if (!prefs.get('wheelZoom')) { sc.scrollBy({ left: e.deltaX, top: e.deltaY }); return; }
      const r = sc.getBoundingClientRect();
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.0025), { cx: e.clientX - r.left, cy: e.clientY - r.top, sl: sc.scrollLeft, st: sc.scrollTop });
    }, { passive: false });
  }

  // ── 2本指の移動とピンチ（入力モードの iPad。1本指は入力に使うので、自分でスクロールする） ──
  panStart(pts) {
    cancelAnimationFrame(this.panRaf);
    const sc = this.scroller, m = midOf(pts), now = performance.now();
    this.pan = { m0: m, d0: distOf(pts), sl: sc.scrollLeft, st: sc.scrollTop, last: m, lastT: now, t0: now, vx: 0, vy: 0, far: 0, pinch: null };
  }
  panMove(pts) {
    const p = this.pan;
    if (!p) return;
    const sc = this.scroller, m = midOf(pts), d = distOf(pts);
    p.far = Math.max(p.far, Math.hypot(m.x - p.m0.x, m.y - p.m0.y), Math.abs(d - p.d0));
    if (!p.pinch && Math.abs(d - p.d0) > Math.max(30, p.d0 * 0.15)) {
      // 指の間隔が変わった：ここからピンチ（CSS で拡大して見せて、離したときに描き直す）
      const r = sc.getBoundingClientRect();
      const anchor = { cx: m.x - r.left, cy: m.y - r.top, sl: sc.scrollLeft, st: sc.scrollTop };
      p.pinch = { d, m, anchor, s: 1, dx: 0, dy: 0 };
      this.pagesEl.style.transformOrigin = (anchor.cx + anchor.sl) + 'px ' + (anchor.cy + anchor.st) + 'px';
    }
    if (p.pinch) {
      const q = p.pinch;
      q.s = Math.max(0.4, Math.min(3, this.zoom * d / q.d)) / this.zoom;
      q.dx = m.x - q.m.x; q.dy = m.y - q.m.y;
      this.pagesEl.style.transform = 'translate(' + q.dx + 'px,' + q.dy + 'px) scale(' + q.s + ')';
      return;
    }
    const now = performance.now(), dt = Math.max(1, now - p.lastT);
    p.vx = 0.6 * (m.x - p.last.x) / dt + 0.4 * p.vx;
    p.vy = 0.6 * (m.y - p.last.y) / dt + 0.4 * p.vy;
    p.last = m; p.lastT = now;
    sc.scrollLeft = p.sl - (m.x - p.m0.x);
    sc.scrollTop = p.st - (m.y - p.m0.y);
  }
  panEnd() {
    const p = this.pan;
    this.pan = null;
    if (!p) return null;
    const sc = this.scroller, now = performance.now();
    if (p.pinch) {
      const q = p.pinch;
      this.pagesEl.style.transform = '';
      this.pagesEl.style.transformOrigin = '';
      this.setZoom(this.zoom * q.s, q.anchor);
      sc.scrollLeft -= q.dx; sc.scrollTop -= q.dy;
      return { tap: false };
    }
    // 指を離したあとも少し滑る（慣性）
    let vx = now - p.lastT < 80 ? p.vx : 0, vy = now - p.lastT < 80 ? p.vy : 0, t = now;
    const step = (ts) => {
      const dt = Math.min(40, Math.max(1, ts - t));
      t = ts;
      sc.scrollLeft -= vx * dt; sc.scrollTop -= vy * dt;
      const f = Math.pow(0.996, dt);
      vx *= f; vy *= f;
      if (Math.hypot(vx, vy) > 0.03) this.panRaf = requestAnimationFrame(step);
    };
    if (Math.hypot(vx, vy) > 0.08) this.panRaf = requestAnimationFrame(step);
    return { tap: p.far < 12 && now - p.t0 < 280 };
  }

  setZoom(z, anchor = null) {
    const old = this.zoom;
    this.fit = false;
    this.zoom = Math.max(0.4, Math.min(3, z));
    const sc = this.scroller;
    const a = anchor || { cx: sc.clientWidth / 2, cy: sc.clientHeight / 2, sl: sc.scrollLeft, st: sc.scrollTop };
    this.rescale();
    this.app.afterZoom();
    const k = this.zoom / old;
    sc.scrollLeft = (a.sl + a.cx) * k - a.cx;
    sc.scrollTop = (a.st + a.cy) * k - a.cy;
    this.placeEditor();
  }
}
