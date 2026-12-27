// 和音の箱：画面鍵盤の左に、今の和音の音を縦に積んで見せる（上の箱ほど高い音）
//   ・箱をタップで選ぶ / もう一度で外す。いくつでも選べる
//   ・1つでも選ぶと、鍵盤の上に「消す・半音上げる…」の帯が出て、選んだ音だけに効く
//   ・Delete・↑↓・♯♭ のキーも、選んだ音だけに効く（Alt+C で画面鍵盤なしでも選べる）
// 今の和音 ＝ 入力モード：直前に入れた音（←→ でカーソルを動かしたら、その場所の音）/ 選択モード：選んでいる音
import * as E from '../core/edit.js';
import * as K from '../core/marks.js';
import * as P from '../core/perc.js';
import { STEP_JA, diatonic, fromDiatonic, midiOf, spellMidi } from '../core/music.js';

const ico = (d) => `<svg viewBox="0 0 24 24" class="pk-ico"><path d="${d}"/></svg>`;
const UP = 'M12 20V5M6 11l6-6 6 6', DOWN = 'M12 4v15M6 13l6 6 6-6';
const OPS = [
  { id: 'del', ja: '消す', title: '選んだ音だけ消す（Delete）', icon: ico('M5 7h14M10 4h4M7 7l1 13h8l1-13M10 11v5M14 11v5'), cls: 'danger' },
  { id: 'keep', ja: 'これだけ残す', title: '選んだ音だけ残して、ほかの音を消す', icon: ico('M4 6h16M4 18h16M7 12l3 3 6-6'), multi: true },
  '-',
  { id: 'up', ja: '半音上', title: '半音上げる（↑）', icon: ico(UP) },
  { id: 'down', ja: '半音下', title: '半音下げる（↓）', icon: ico(DOWN) },
  { id: 'octUp', ja: 'オクターブ上', title: '1オクターブ上げる（Ctrl+↑）', icon: '<b>+8</b>' },
  { id: 'octDown', ja: 'オクターブ下', title: '1オクターブ下げる（Ctrl+↓）', icon: '<b>−8</b>' },
  '-',
  { id: 'flat', ja: 'フラット', title: '♭ にする', icon: '<b>♭</b>', pitched: true },
  { id: 'natural', ja: 'ナチュラル', title: '♮ にする（♯・♭ を外す）', icon: '<b>♮</b>', pitched: true },
  { id: 'sharp', ja: 'シャープ', title: '♯ にする', icon: '<b>♯</b>', pitched: true },
  { id: 'respell', ja: '♯⇔♭ 書きかえ', title: '同じ高さのまま書き方を変える（ド♯ ⇔ レ♭）', icon: ico('M4 9h13l-4-4M20 15H7l4 4'), pitched: true },
  '-',
  { id: 'tie', ja: 'タイ', title: '選んだ音だけ、次の同じ音とタイでつなぐ / 外す', icon: ico('M4 10c4 6 12 6 16 0') },
  { id: 'voice', ja: '別の声部へ', title: '選んだ音を別の声部へ移す（声部1 ⇔ 2）', icon: ico('M8 4v16M8 4l-3 3M8 4l3 3M16 20V4M16 20l-3-3M16 20l3-3') },
  '-',
  { id: 'all', ja: '全部選ぶ', title: 'この和音の音を全部選ぶ', icon: ico('M4 4h16v16H4zM8 12l3 3 5-6'), multi: true },
  { id: 'none', ja: '選択を外す', title: '音の選択を外す（Esc）', icon: ico('M6 6l12 12M18 6 6 18') },
];

export class ChordBoxes {
  constructor(app, el) {
    this.app = app;
    this.pick = null;   // { id, ks: [音の番号], sig }
    this.viewId = null; // 入力モードで ←→ で見に行った音符（null = 直前に入れた音、'' = 何もない場所）
    this.box = el.querySelector('.pk-chord');
    this.ops = el.querySelector('.pk-ops');
    this.box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]');
      if (b) this.toggle(+b.dataset.k);
    });
    this.ops.innerHTML = `<div class="pk-who"></div>${OPS.map(o => (o === '-' ? '<i></i>' : `<button data-op="${o.id}" class="${o.cls || ''}" title="${o.title}">${o.icon}<span>${o.ja}</span></button>`)).join('')}`;
    this.ops.addEventListener('click', (e) => { const b = e.target.closest('[data-op]'); if (b) this.run(b.dataset.op); });
  }

  // ───────── どの和音・どの音か ─────────
  targetId() {
    const st = this.app.state;
    if (st.mode === 'input') return this.viewId ?? st.lastId;
    return st.sel?.kind === 'event' && !st.sel.to ? st.sel.id : null;
  }
  target() {
    const id = this.targetId(), f = id && this.app.score && E.findEvent(this.app.score, id);
    return f && !f.ev.rest && f.ev.notes.length ? f : null;
  }
  sig(f) { return f.ev.notes.map(n => `${n.step}${n.alter || 0}${n.octave}${n.drum || ''}`).join(' '); }
  // 箱で選んだ音の番号。和音が変わっていたら（元に戻す・音を足した…）選択は外れる
  picks() {
    if (!this.pick) return [];
    const f = this.target();
    if (!f || f.ev.id !== this.pick.id || this.sig(f) !== this.pick.sig) { this.pick = null; return []; }
    return this.pick.ks;
  }
  active() { return this.picks().length > 0; }
  setPicks(f, ks) {
    ks = [...new Set(ks)].filter(k => k >= 0 && k < f.ev.notes.length).sort((a, b) => a - b);
    this.pick = ks.length ? { id: f.ev.id, ks, sig: this.sig(f) } : null;
    // 選択モードでは、楽譜の上の「和音の中の1音」の選択もそろえる
    const st = this.app.state;
    if (st.mode === 'select' && st.sel?.kind === 'event' && st.sel.id === f.ev.id) st.sel.noteIndex = ks.length === 1 ? ks[0] : null;
  }
  // 楽譜の上で光らせる音：箱で選んだ音か、和音の中でタップした1音
  marked() {
    const ks = this.picks();
    if (ks.length) return { id: this.pick.id, ks };
    const s = this.app.state.sel;
    if (this.app.state.mode === 'select' && s?.kind === 'event' && !s.to && s.noteIndex != null) {
      const f = this.target();
      if (f && f.ev.notes.length > 1 && s.noteIndex < f.ev.notes.length) return { id: s.id, ks: [s.noteIndex] };
    }
    return null;
  }

  toggle(k) {
    const f = this.target();
    if (!f || !f.ev.notes[k]) return;
    const ks = this.picks();
    const on = !ks.includes(k);
    this.setPicks(f, on ? [...ks, k] : ks.filter(x => x !== k));
    this.app.synth.ensure();
    if (on) this.app.audition([f.ev.notes[k]], 0.4, f.p); // どの音かを耳でも確かめられるように
    this.refresh();
  }
  // Alt+C：上の音から1つずつ選んでいく（最後まで行ったら外す）
  cycle() {
    const f = this.target();
    if (!f) return this.app.toast('先に和音を入れるか選んでください');
    const ks = this.picks(), n = f.ev.notes.length;
    const next = !ks.length ? n - 1 : Math.min(...ks) - 1;
    this.setPicks(f, next < 0 ? [] : [next]);
    if (next >= 0) this.app.audition([f.ev.notes[next]], 0.4, f.p);
    this.refresh();
  }
  clear() {
    if (!this.pick) return false;
    this.pick = null;
    const s = this.app.state.sel;
    if (this.app.state.mode === 'select' && s?.kind === 'event') s.noteIndex = null;
    this.refresh();
    return true;
  }
  refresh() {
    this.app.refreshOverlays(); this.app.updateUI();
    // 操作の帯が、直している音符の上に重なるときは、楽譜を少し上へ送る
    const id = !this.ops.hidden && this.targetId();
    const el = id && document.querySelector(`#pages [data-id="${id}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect(), top = this.ops.getBoundingClientRect().top - 24, sc = this.app.view.scroller;
    if (r.bottom > top && r.top < window.innerHeight) sc.scrollBy({ top: r.bottom - top, behavior: 'smooth' });
  }
  // 新しい音を入れたとき：直前に入れた音に戻る
  reset() { this.viewId = null; this.pick = null; }
  // 入力モードで ←→ でカーソルを動かしたとき：その場所の音（音がなければ、すぐ前の音）を見せる
  followCaret() {
    const { score, state } = this.app;
    this.pick = null;
    let x = E.eventAt(score, state.caret);
    if (!x || x.ev.rest) x = E.eventAt(score, E.caretPrev(score, state.caret));
    this.viewId = x && !x.ev.rest ? x.ev.id : '';
  }

  // ───────── 選んだ音への操作 ─────────
  isPerc(f) { return this.app.score.parts[f.p].staves[f.s].clef === 'percussion'; }
  // 音の高さを変える（kind = semi / step / octave）
  shift(kind, amount) {
    const f = this.target(), a = this.app;
    if (!f) return;
    if (this.isPerc(f)) {
      const order = [...new Set(P.DRUMS.map(d => diatonic(d)))].sort((x, y) => x - y);
      return this.change('音高の変更', (n) => {
        const k = order.indexOf(diatonic(n)) + Math.sign(amount) * (kind === 'octave' ? 3 : 1);
        return P.drumPitch(P.drumAt(fromDiatonic(order[Math.max(0, Math.min(order.length - 1, k))])));
      });
    }
    const fifths = a.fifthsAt(f.ev.id);
    this.change('音高の変更', kind === 'semi' ? (n) => E.semisOf(n, amount, fifths) : (n) => E.stepsOf(n, kind === 'octave' ? 7 * amount : amount));
  }
  setAlter(alter) { this.change('臨時記号', (n) => ({ step: n.step, alter, octave: n.octave })); }
  change(label, fn) {
    const f = this.target(), ks = this.picks(), a = this.app;
    if (!f || !ks.length) return;
    let nk = null;
    const r = a.edit(label, () => { nk = E.mapChordNotes(a.score, f.ev.id, ks, fn); if (!nk) return false; });
    if (r === false || !nk) return;
    const g = E.findEvent(a.score, f.ev.id);
    this.setPicks(g, nk);
    a.state.lastPitch = g.ev.notes[nk[nk.length - 1]];
    a.audition(nk.map(k => g.ev.notes[k]), 0.35, g.p);
    this.refresh();
  }
  remove(ks) {
    const f = this.target(), a = this.app, st = a.state;
    if (!f || !ks.length) return;
    const names = ks.map(k => this.name(f, f.ev.notes[k]).ja).join('・');
    const all = ks.length >= f.ev.notes.length;
    this.pick = null;
    a.edit('和音から削除', () => { E.removeChordNotes(a.score, f.ev.id, ks); });
    const g = E.findEvent(a.score, f.ev.id);
    if (st.mode === 'select') { if (!g) st.sel = null; else st.sel.noteIndex = null; }
    a.toast(all ? '休符にしました' : `${names} を消しました`);
    if (g && !g.ev.rest) a.audition(g.ev.notes, 0.35, g.p);
    this.refresh();
  }
  run(op) {
    const f = this.target(), ks = this.picks(), a = this.app;
    if (!f || !ks.length) return;
    a.synth.ensure();
    const rest = f.ev.notes.map((_, k) => k).filter(k => !ks.includes(k));
    if (op === 'del') return this.remove(ks);
    if (op === 'keep') return rest.length ? this.remove(rest) : a.toast('全部の音を選んでいます');
    if (op === 'up' || op === 'down') return this.shift('semi', op === 'up' ? 1 : -1);
    if (op === 'octUp' || op === 'octDown') return this.shift('octave', op === 'octUp' ? 1 : -1);
    if (op === 'sharp' || op === 'natural' || op === 'flat') return this.setAlter({ sharp: 1, natural: 0, flat: -1 }[op]);
    if (op === 'respell') {
      if (!ks.some(k => f.ev.notes[k].alter)) return a.toast('♯ か ♭ が付いた音だけ書きかえられます');
      return this.change('♯⇔♭ の書きかえ', (n) => (n.alter ? spellMidi(midiOf(n), n.alter > 0 ? -6 : 6) : n));
    }
    if (op === 'tie') {
      let on = null;
      a.edit('タイ', () => { on = E.toggleChordTie(a.score, f.ev.id, ks); if (on === null) return false; });
      return a.toast(on === null ? '次の音符に同じ高さの音がないので、タイでつなげません' : on ? 'タイでつなぎました' : 'タイを外しました');
    }
    if (op === 'voice') {
      const to = f.v === 0 ? 1 : 0;
      let r = null;
      a.edit('別の声部へ', () => { r = E.moveChordNotes(a.score, f.ev.id, ks, to); if (r.err) return false; });
      if (r.err) return a.toast(r.err === 'tuplet' ? '連符の中の音は、別の声部へ移せません' : `声部${to + 1} の同じ場所に、長さの違う音があります`, 2600);
      this.pick = null;
      const st = a.state;
      if (st.mode === 'select') { if (E.findEvent(a.score, f.ev.id)) st.sel.noteIndex = null; else st.sel = null; }
      this.refresh();
      return a.toast(`声部${to + 1} へ移しました`);
    }
    if (op === 'all') { this.setPicks(f, f.ev.notes.map((_, k) => k)); return this.refresh(); }
    if (op === 'none') return this.clear();
  }

  // ───────── 表示 ─────────
  // 箱に書く名前。移調楽器を記譜音で見ているときは、楽譜に見えているとおりの名前にする
  name(f, n) {
    if (n.drum || this.isPerc(f)) return { ja: P.drumOf(n).ja, en: '' };
    const tr = this.app.transFor(f.p), q = tr ? K.toWritten(n, tr) : n;
    const acc = q.alter > 0 ? '♯'.repeat(q.alter) : q.alter < 0 ? '♭'.repeat(-q.alter) : '';
    return { ja: STEP_JA[q.step] + acc, en: q.step + acc + q.octave };
  }
  update(keysEl) {
    const f = this.target(), ks = this.picks(), soft = this.marked()?.ks || [];
    const perc = f && this.isPerc(f);
    const html = !f
      ? '<div class="pk-none">和音の音が<br>ここに並びます</div>'
      : f.ev.notes.map((n, k) => {
        const nm = this.name(f, n), on = ks.includes(k);
        return `<button data-k="${k}" class="${on ? 'on' : soft.includes(k) ? 'soft' : ''}${perc ? ' drum' : ''}" aria-pressed="${on}" title="${on ? 'もう一度で外す' : 'タップで選ぶ'}"><b>${nm.ja}</b>${nm.en ? `<small>${nm.en}</small>` : ''}</button>`;
      }).reverse().join('');
    if (html !== this.html) { this.box.innerHTML = this.html = html; }
    this.box.classList.toggle('many', !!f && f.ev.notes.length > 4);
    this.ops.hidden = !ks.length;
    if (ks.length) {
      this.ops.querySelector('.pk-who').innerHTML = `<b>${ks.map(k => this.name(f, f.ev.notes[k]).ja).join('・')}</b><span>${f.ev.notes.length}音のうち${ks.length}音を選択中</span>`;
      for (const o of OPS) {
        if (o === '-') continue;
        const b = this.ops.querySelector(`[data-op="${o.id}"]`);
        b.hidden = !!((o.multi && f.ev.notes.length < 2) || (o.pitched && perc));
        if (o.id === 'voice') b.querySelector('span').textContent = `声部${f.v === 0 ? 2 : 1}へ`;
      }
    }
    // 鍵盤にも、和音に入っている鍵に印を付ける
    const all = new Set(f && !perc ? f.ev.notes.map(n => midiOf(n)) : []), sel = new Set(f && !perc ? ks.map(k => midiOf(f.ev.notes[k])) : []);
    keysEl.querySelectorAll('[data-midi]').forEach(k => { const m = +k.dataset.midi; k.classList.toggle('in', all.has(m)); k.classList.toggle('pick', sel.has(m)); });
  }
}
