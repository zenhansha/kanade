// 投げ縄で選んだ「かたまり」（ブロック）を読む・消す・書く
//
// block = { streams: [{ p, s, v, a, b }], marks: [ref + { at }] }
//   streams … 1つの譜表の1つの声部（流れ）ごとに、楽譜の先頭からのティック [a, b) の範囲（音符・休符）。
//             流れごとに範囲が違ってよい（上の段は2拍目から、下の段は3拍目から …）。
//   marks   … 一緒に選んだ記号。ref は浄書（L.marks）の ref と同じ形、at = 楽譜の先頭からのティック
//             { type:'dir', p, s, m, idx }        強弱・文字・コードネーム・フレット図
//             { type:'span', p, s, m, idx }       スラー・松葉・8va・ペダル・トリルの線
//             { type:'attr', what:'clef', p, s, m, t } / { type:'attr', what:'key'|'time', m }
//             { type:'meas', m, what }            テンポ・練習番号・セーニョ・コーダ・カッコ など
//             { type:'stext', m, idx }            システムテキスト
//             { type:'lyr', id, verse } / { type:'art', id, a }   音符は選ばずに、歌詞・記号だけ
// clip = { len, streams: [{ p, s, v, off, len, items }], marks: [...] }
//   ブロックを読み出したもの。off = いちばん早い所（t0）からのずれ。小節に付くもの（調号・テンポ …）は dm = 何小節あとか。
//   書くときは、始まりを「どこ（ティック）」と「どの譜表」にずらして書く。
import { measureAttrs } from './score.js';
import { positions, staffMeasure, findEvent, setKey, setClef, removeClef, dropRedundant } from './edit.js';
import { readStream, writeStream, absToLoc } from './stream.js';
import { addDir, setLyric } from './marks.js';
import { rebar } from './rebar.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const span = (A, a, b) => ({ m1: absToLoc(A, a).m, m2: Math.min(A.length - 1, absToLoc(A, Math.max(a, b - 1)).m) });
const MEAS_WHAT = ['tempo', 'reh', 'segno', 'coda', 'fine', 'toCoda', 'jump', 'ending'];

// 記号の ref を1つの文字列に（同じものかを比べる・浄書の記号と結びつける）
export const refKey = (r) => [r.type, r.what ?? '', r.p ?? '', r.s ?? '', r.m ?? '', r.t || 0, r.idx ?? '', r.id ?? '', r.verse ?? '', r.a ?? ''].join('|');

// その記号が今の楽譜にあれば、楽譜の先頭からのティック。なければ null
export function markAt(score, r, A = measureAttrs(score)) {
  const ms = score.measures[r.m];
  if (r.type === 'lyr' || r.type === 'art') {
    const f = findEvent(score, r.id);
    if (!f) return null;
    if (r.type === 'lyr' ? !f.ev.lyr?.[r.verse]?.t : !f.ev.art?.includes(r.a)) return null;
    return A[f.m].start + f.t;
  }
  if (!ms || !A[r.m]) return null;
  const m0 = A[r.m].start;
  if (r.type === 'dir' || r.type === 'span') {
    const x = staffMeasure(score, r.p, r.s, r.m)?.[r.type === 'dir' ? 'dirs' : 'spans']?.[r.idx];
    return x ? m0 + x.t : null;
  }
  if (r.type === 'attr') {
    if (r.what === 'clef') {
      const sm = staffMeasure(score, r.p, r.s, r.m);
      if (r.t) return sm?.clefs?.some(c => c.t === r.t) ? m0 + r.t : null;
      return r.m > 0 && sm?.clef ? m0 : null; // 曲の最初の音部記号は選ばない（消せない・動かせない）
    }
    return r.m > 0 && ms[r.what] ? m0 : null;
  }
  if (r.type === 'meas') return ms[r.what] && !(r.what === 'tempo' && r.m === 0) ? m0 : null;
  if (r.type === 'stext') return ms.stext?.[r.idx] ? m0 : null;
  return null;
}

// 選んだもの → ブロック
//   ids      … 音符・休符の id（流れごとに、最初から最後まで）
//   measures … まるごと選んだ小節 [{ p, s, m }]（その譜表の全部の声部）
//   marks    … 記号の ref
//   attach   … 選んだ音符の範囲にある強弱・文字や、両端がその中にあるスラー・松葉も一緒に（既定 true）
export function makeBlock(score, { ids = [], measures = [], marks = [], attach = true } = {}, A = measureAttrs(score)) {
  const map = new Map();
  const add = (p, s, v, a, b) => {
    const k = `${p}:${s}:${v}`, o = map.get(k);
    if (o) { o.a = Math.min(o.a, a); o.b = Math.max(o.b, b); } else map.set(k, { p, s, v, a, b });
  };
  for (const id of ids) {
    const f = findEvent(score, id);
    if (!f) continue;
    const d = positions(staffMeasure(score, f.p, f.s, f.m)?.voices[f.v]).find(q => q.ev.id === id);
    if (d) add(f.p, f.s, f.v, A[f.m].start + d.start, A[f.m].start + d.end);
  }
  for (const x of measures) {
    const sm = staffMeasure(score, x.p, x.s, x.m);
    if (!sm || !A[x.m]) continue;
    sm.voices.forEach((voice, v) => { if (voice) add(x.p, x.s, v, A[x.m].start, A[x.m].start + A[x.m].len); });
  }
  const streams = [...map.values()].sort((x, y) => x.p - y.p || x.s - y.s || x.v - y.v);
  const block = { streams, marks: [] };
  const inNotes = new Set(blockIds(score, block, A));
  const seen = new Set();
  const addMark = (r) => {
    // 音符と一緒に選んだ歌詞・記号は、音符についていくので別に持たない
    if ((r.type === 'lyr' || r.type === 'art') && inNotes.has(r.id)) return;
    const key = refKey(r);
    if (seen.has(key)) return;
    const at = markAt(score, r, A);
    if (at == null) return;
    seen.add(key);
    const o = { type: r.type };
    for (const f of ['what', 'p', 's', 'm', 't', 'idx', 'id', 'verse', 'a']) if (r[f] != null) o[f] = r[f];
    o.at = at;
    block.marks.push(o);
  };
  for (const r of marks) addMark(r);
  if (attach) for (const r of attachedMarks(score, streams, A)) addMark(r);
  return streams.length || block.marks.length ? block : null;
}
// 前の形（音符の id だけ）
export function blockFromIds(score, ids, A = measureAttrs(score)) { return makeBlock(score, { ids, attach: false }, A); }

// 音符の範囲にくっついている記号：その譜表のその時間にある強弱・文字、両端がその声部の範囲に入る線
export function attachedMarks(score, streams, A = measureAttrs(score)) {
  const out = [];
  const bySt = new Map();
  for (const st of streams) { const k = `${st.p}:${st.s}`; (bySt.get(k) || bySt.set(k, []).get(k)).push(st); }
  for (const list of bySt.values()) {
    const { p, s } = list[0];
    const a = Math.min(...list.map(x => x.a)), b = Math.max(...list.map(x => x.b));
    const { m1, m2 } = span(A, a, b);
    const inAny = (t) => list.some(x => t >= x.a && t < x.b);
    for (let m = m1; m <= m2; m++) {
      const sm = staffMeasure(score, p, s, m);
      (sm?.dirs || []).forEach((d, idx) => { if (inAny(A[m].start + d.t)) out.push({ type: 'dir', p, s, m, idx }); });
      (sm?.spans || []).forEach((sp, idx) => {
        const e = m + sp.dm;
        if (!A[e]) return;
        const x = list.find(q => q.v === sp.v) || (sp.v == null ? list[0] : null);
        const t1 = A[m].start + sp.t, t2 = A[e].start + sp.t2;
        if (x && t1 >= x.a && t1 < x.b && t2 >= x.a && t2 < x.b) out.push({ type: 'span', p, s, m, idx });
      });
    }
  }
  return out;
}

// 2つのブロックを1つに（「足す」で囲んだとき）
export function unionBlock(score, b1, b2, A = measureAttrs(score)) {
  if (!b1) return b2;
  if (!b2) return b1;
  const ids = [...blockIds(score, b1, A), ...blockIds(score, b2, A)];
  return makeBlock(score, { ids, marks: [...b1.marks || [], ...b2.marks || []], attach: false }, A);
}

// ブロックの中の音符・休符の id（選んでいる印を付けるため）
export function blockIds(score, block, A = measureAttrs(score)) {
  const ids = [];
  for (const st of block?.streams || []) {
    const { m1, m2 } = span(A, st.a, st.b);
    for (let m = m1; m <= m2; m++) {
      const voice = staffMeasure(score, st.p, st.s, m)?.voices[st.v];
      if (!voice) continue;
      for (const x of positions(voice)) {
        const a = A[m].start + x.start, b = A[m].start + x.end;
        if (a >= st.a && b <= st.b) ids.push(x.ev.id);
      }
    }
  }
  return ids;
}

// いちばん早い所（音符も記号も）
export function blockStart(block) {
  const xs = [...(block.streams || []).map(s => s.a), ...(block.marks || []).map(r => r.at)];
  return xs.length ? Math.min(...xs) : 0;
}
// 記号の ref がまだ楽譜にあるものだけにする（取り消し・ほかの編集のあと）
export function validateBlock(score, block, A = measureAttrs(score)) {
  if (!block) return null;
  const marks = (block.marks || []).map(r => { const at = markAt(score, r, A); return at == null ? null : { ...r, at }; }).filter(Boolean);
  return block.streams.length || marks.length ? { streams: block.streams, marks } : null;
}

// ───────── 読み出す（楽譜は変えない） ─────────
export function readBlock(score, block, A = measureAttrs(score)) {
  const t0 = blockStart(block), m0 = absToLoc(A, t0).m;
  let end = t0;
  const streams = block.streams.map(st => {
    const { m1, m2 } = span(A, st.a, st.b);
    const items = readStream(score, st.p, st.s, st.v, m1, m2, A)
      .filter(it => it.start < st.b && it.end > st.a)
      .map(it => ({ ...clone(it), start: Math.max(it.start, st.a) - t0, end: Math.min(it.end, st.b) - t0 }));
    end = Math.max(end, st.b);
    return { p: st.p, s: st.s, v: st.v, off: st.a - t0, len: st.b - st.a, items };
  });
  const marks = [];
  for (const r of block.marks || []) {
    const at = markAt(score, r, A);
    if (at == null) continue;
    const rk = refKey(r), off = at - t0, dm = r.m - m0;
    end = Math.max(end, at + 1);
    const sm = r.p != null ? staffMeasure(score, r.p, r.s, r.m) : null;
    if (r.type === 'dir') marks.push({ kind: 'dir', rk, p: r.p, s: r.s, off, d: clone(sm.dirs[r.idx]) });
    else if (r.type === 'span') {
      const sp = sm.spans[r.idx], e = r.m + sp.dm;
      if (!A[e]) continue;
      const t2 = A[e].start + sp.t2;
      end = Math.max(end, t2 + 1);
      marks.push({ kind: 'span', rk, p: r.p, s: r.s, off, end: t2 - t0, sp: clone(sp) });
    } else if (r.type === 'attr' && r.what === 'clef') {
      const clef = r.t ? sm.clefs.find(c => c.t === r.t).clef : sm.clef;
      marks.push({ kind: 'clef', rk, p: r.p, s: r.s, off, clef });
    } else if (r.type === 'attr') marks.push({ kind: r.what, rk, dm, val: clone(score.measures[r.m][r.what]) });
    else if (r.type === 'meas') marks.push({ kind: 'meas', rk, what: r.what, dm, val: clone(score.measures[r.m][r.what]) });
    else if (r.type === 'stext') marks.push({ kind: 'stext', rk, dm, d: clone(score.measures[r.m].stext[r.idx]) });
    else if (r.type === 'lyr' || r.type === 'art') {
      const f = findEvent(score, r.id);
      const base = { rk, p: f.p, s: f.s, v: f.v, off };
      marks.push(r.type === 'lyr' ? { kind: 'lyr', ...base, verse: r.verse, l: clone(f.ev.lyr[r.verse]) } : { kind: 'art', ...base, a: r.a });
    }
  }
  return { len: end - t0, streams, marks };
}

// ───────── 消す ─────────
// 音符は休符に、記号は取る。withTime = 拍子記号も取る（「消す」のときだけ。動かすときは拍子はそのまま）
export function clearBlock(score, block, { withTime = true } = {}) {
  for (const st of block.streams) writeStream(score, st.p, st.s, st.v, [], { from: st.a, to: st.b });
  removeMarks(score, block.marks || [], withTime);
}
export function removeMarks(score, marks, withTime = true) {
  const A = measureAttrs(score);
  // 先に「どの物か」をつかんでおく（1つ取ると、同じ小節のほかの番号がずれるので）
  const objs = [];
  const later = [];
  for (const r of marks) {
    if (markAt(score, r, A) == null) continue;
    const ms = score.measures[r.m];
    if (r.type === 'dir' || r.type === 'span') {
      const sm = staffMeasure(score, r.p, r.s, r.m), key = r.type === 'dir' ? 'dirs' : 'spans';
      objs.push({ list: () => sm[key], obj: sm[key][r.idx], drop: () => { if (!sm[key].length) delete sm[key]; } });
    } else if (r.type === 'stext') objs.push({ list: () => ms.stext, obj: ms.stext[r.idx], drop: () => { if (!ms.stext.length) delete ms.stext; } });
    else later.push(r);
  }
  for (const o of objs) { const l = o.list(); const i = l ? l.indexOf(o.obj) : -1; if (i >= 0) { l.splice(i, 1); o.drop(); } }
  const times = [];
  for (const r of later) {
    if (r.type === 'lyr') setLyric(score, r.id, r.verse, '');
    else if (r.type === 'art') { const f = findEvent(score, r.id); if (f?.ev.art) { f.ev.art = f.ev.art.filter(x => x !== r.a); if (!f.ev.art.length) delete f.ev.art; } }
    else if (r.type === 'meas') delete score.measures[r.m][r.what];
    else if (r.type === 'attr' && r.what === 'clef') {
      if (r.t) removeClef(score, r.p, r.s, r.m, r.t);
      else { delete staffMeasure(score, r.p, r.s, r.m).clef; dropRedundant(score); }
    } else if (r.type === 'attr' && r.what === 'key') setKey(score, r.m, A[r.m - 1].fifths);
    else if (r.type === 'attr' && r.what === 'time' && withTime) times.push(r.m);
  }
  // 拍子は音符を組み直すので、最後に（後ろの小節から）
  for (const m of times.sort((x, y) => y - x)) { const A2 = measureAttrs(score); rebar(score, m, A2[m - 1].time); dropRedundant(score); }
}

// ───────── 書き込む ─────────
// t = 始まりのティック、place({p, s}) = その流れ・記号をどの譜表に書くか（{p, s} か、書かないなら null）
// 書いた所のブロックを返す（そのまま選び直せるように）
export function writeClip(score, clip, t, place = (st) => ({ p: st.p, s: st.s })) {
  const out = [];
  for (const st of clip.streams) {
    const to = place(st);
    if (!to) continue;
    const a = t + st.off, b = a + st.len;
    writeStream(score, to.p, to.s, st.v, st.items.map(it => ({ ...clone(it), start: it.start + t, end: it.end + t })), { from: a, to: b });
    out.push({ p: to.p, s: to.s, v: st.v, a, b });
  }
  const marks = writeMarks(score, clip.marks || [], t, place);
  return out.length || marks.length ? { streams: out, marks } : null;
}

function eventStartingAt(score, p, s, v, A, abs) {
  const loc = absToLoc(A, abs);
  const voice = staffMeasure(score, p, s, loc.m)?.voices[v];
  return positions(voice).find(x => x.start === loc.t && !x.ev.rest)?.ev || null;
}

export function writeMarks(score, cmarks, t, place) {
  if (!cmarks.length) return [];
  const A = measureAttrs(score), M = A.length;
  const Mt = absToLoc(A, t).m;
  const made = [];
  for (const c of cmarks) {
    if (c.dm != null) {
      // 小節に付くもの：同じだけ小節をずらす
      const m = Mt + c.dm;
      if (m < 0 || m >= M) continue;
      if (c.kind === 'key') { if (m === 0) continue; setKey(score, m, c.val.fifths); made.push({ ref: { type: 'attr', what: 'key', m } }); }
      else if (c.kind === 'time') continue; // 拍子はずらさない（音符を全部組み直すことになるので）
      else if (c.kind === 'meas') { if (c.what === 'tempo' && m === 0) continue; score.measures[m][c.what] = clone(c.val); made.push({ ref: { type: 'meas', m, what: c.what } }); }
      else if (c.kind === 'stext') { const ms = score.measures[m], d = clone(c.d); (ms.stext || (ms.stext = [])).push(d); made.push({ obj: d, list: () => ms.stext, ref: { type: 'stext', m } }); }
      continue;
    }
    const to = place({ p: c.p, s: c.s });
    if (!to) continue;
    const loc = absToLoc(A, t + c.off);
    if (loc.m >= M) continue;
    if (c.kind === 'dir') {
      const d = { ...clone(c.d), t: loc.t };
      if (addDir(score, to.p, to.s, loc.m, d) < 0) continue;
      const sm = staffMeasure(score, to.p, to.s, loc.m);
      made.push({ obj: d, list: () => sm.dirs, ref: { type: 'dir', p: to.p, s: to.s, m: loc.m } });
    } else if (c.kind === 'span') {
      const e = absToLoc(A, t + c.end);
      if (e.m >= M) continue;
      const sm = staffMeasure(score, to.p, to.s, loc.m);
      const sp = { ...clone(c.sp), t: loc.t, dm: e.m - loc.m, t2: e.t };
      (sm.spans || (sm.spans = [])).push(sp);
      made.push({ obj: sp, list: () => sm.spans, ref: { type: 'span', p: to.p, s: to.s, m: loc.m } });
    } else if (c.kind === 'clef') {
      if (score.parts[to.p]?.staves[to.s]?.tabOf != null) continue;
      setClef(score, to.p, to.s, loc.m, c.clef, loc.t);
      made.push({ ref: { type: 'attr', what: 'clef', p: to.p, s: to.s, m: loc.m, t: loc.t } });
    } else if (c.kind === 'lyr' || c.kind === 'art') {
      const ev = eventStartingAt(score, to.p, to.s, c.v, A, t + c.off);
      if (!ev) continue;
      if (c.kind === 'lyr') { const l = ev.lyr ? [...ev.lyr] : []; l[c.verse] = clone(c.l); ev.lyr = Array.from(l, x => x || null); made.push({ ref: { type: 'lyr', id: ev.id, verse: c.verse } }); }
      else { if (!(ev.art || []).includes(c.a)) (ev.art || (ev.art = [])).push(c.a); made.push({ ref: { type: 'art', id: ev.id, a: c.a } }); }
    }
  }
  // 書いたあとの番号（同じ小節に足すと並びが変わるので、最後に数える）
  const A2 = measureAttrs(score), out = [];
  for (const x of made) {
    const ref = { ...x.ref };
    if (x.obj) { const l = x.list(); ref.idx = l ? l.indexOf(x.obj) : -1; if (ref.idx < 0) continue; }
    const at = markAt(score, ref, A2);
    if (at != null) out.push({ ...ref, at });
  }
  return out;
}

// 動かす：元の所を消してから、新しい所に書く（重なっていても大丈夫なように、先に読み出す）
export function moveBlock(score, block, t, place) {
  const clip = readBlock(score, block);
  clearBlock(score, block, { withTime: false });
  return writeClip(score, clip, t, place);
}
