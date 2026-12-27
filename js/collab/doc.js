// 共同編集の土台：楽譜を小さな部品（セル）に分け、変わった所だけを送り合って混ぜる
// アプリとサーバー（server/）の両方が、まったく同じこのファイルを使う（同じ順番に同じ変更を当てれば、必ず同じ楽譜になる）
//
// doc = {
//   order: { M: [小節の id…], P: [パートの id…] },   消した小節・パートも場所だけ残す（あとで戻せるように）
//   dead:  { M: Set, P: Set },                        消えているもの
//   cells: Map（名前 → JSON 文字列）
// }
// セルの名前： meta/題名など  set/設定  R/そのほか  M/小節  P/パート  S/パート/譜表  C/パート/譜表/小節（音符はここ）
//
// change = { sets: [[名前, 前, 後]…], lists: [['M'|'P', 'ins', どの id の後ろか, [id…]] | [.., 'del', [id…]] | [.., 'ord', 後の並び, 前の並び]…] }
import { evTicks, measureAttrs, measureRest, newId, fillMeasures } from '../core/score.js';
import { splitSpan } from '../core/music.js';

const OK_ID = /^[\w-]{1,40}$/;
let seq = 0;
const makeId = () => 'k' + Date.now().toString(36).slice(-5) + (seq++).toString(36) + Math.random().toString(36).slice(2, 7);
const J = JSON.stringify;

export const emptyDoc = () => ({ order: { M: [], P: [] }, dead: { M: new Set(), P: new Set() }, cells: new Map() });
export const cloneDoc = (d) => ({ order: { M: [...d.order.M], P: [...d.order.P] }, dead: { M: new Set(d.dead.M), P: new Set(d.dead.P) }, cells: new Map(d.cells) });
export const packDoc = (d) => ({ order: d.order, dead: { M: [...d.dead.M], P: [...d.dead.P] }, cells: [...d.cells] });
export const unpackDoc = (o) => ({ order: { M: [...o.order.M], P: [...o.order.P] }, dead: { M: new Set(o.dead.M), P: new Set(o.dead.P) }, cells: new Map(o.cells) });
export const alive = (d, L) => d.order[L].filter(id => !d.dead[L].has(id));

// 小節とパートに、重ならない id を付ける（小節は cid。組み直しなどで新しくできた小節にも付く）
export function ensureIds(score) {
  const seen = new Set();
  for (const m of score.measures) { if (!OK_ID.test(m.cid || '') || seen.has(m.cid)) m.cid = makeId(); seen.add(m.cid); }
  const ps = new Set();
  for (const p of score.parts) { if (!OK_ID.test(p.id || '') || ps.has(p.id)) p.id = makeId(); ps.add(p.id); }
}

// 楽譜 → 部品
export function split(score) {
  ensureIds(score);
  const cells = new Map(), M = score.measures.map(m => m.cid), P = score.parts.map(p => p.id);
  for (const k in score) if (!['meta', 'settings', 'measures', 'parts'].includes(k) && score[k] !== undefined) cells.set('R/' + k, J(score[k]));
  for (const k in score.meta) if (score.meta[k] !== undefined) cells.set('meta/' + k, J(score.meta[k]));
  for (const k in score.settings) if (score.settings[k] !== undefined) cells.set('set/' + k, J(score.settings[k]));
  score.measures.forEach((m, i) => { const { cid, ...rest } = m; void cid; cells.set('M/' + M[i], J(rest)); });
  for (const p of score.parts) {
    const { id, staves, ...rest } = p;
    cells.set('P/' + id, J(rest));
    staves.forEach((st, s) => {
      const { measures, ...sr } = st;
      cells.set(`S/${id}/${s}`, J(sr));
      for (let i = 0; i < M.length; i++) cells.set(`C/${id}/${s}/${M[i]}`, J(measures[i] ?? null));
    });
  }
  return { order: { M, P }, dead: { M: new Set(), P: new Set() }, cells };
}

// 部品 → 楽譜（足りない小節は null。使う側で fillMeasures に通す）
export function join(d) {
  const score = { meta: {}, settings: {}, measures: [], parts: [] };
  const M = alive(d, 'M'), get = (k) => { const s = d.cells.get(k); return s == null ? null : JSON.parse(s); };
  for (const [k, v] of d.cells) {
    if (k.startsWith('meta/')) score.meta[k.slice(5)] = JSON.parse(v);
    else if (k.startsWith('set/')) score.settings[k.slice(4)] = JSON.parse(v);
    else if (k.startsWith('R/')) score[k.slice(2)] = JSON.parse(v);
  }
  score.measures = M.map(id => ({ ...(get('M/' + id) || {}), cid: id }));
  for (const id of alive(d, 'P')) {
    const p = get('P/' + id); if (!p) continue;
    const staves = [];
    for (let s = 0; d.cells.has(`S/${id}/${s}`); s++) staves.push({ ...get(`S/${id}/${s}`), measures: M.map(m => get(`C/${id}/${s}/${m}`)) });
    if (staves.length) score.parts.push({ id, ...p, staves });
  }
  return score;
}

// 拍子どうしの変更がぶつかったときなど、長さの合わなくなった声部を直す（はみ出した音は消し、足りない所は休符）。直したら true
export function repair(score) {
  fillMeasures(score);
  let ch = false;
  const A = measureAttrs(score);
  for (const p of score.parts) for (const st of p.staves) st.measures.forEach((sm, m) => sm.voices.forEach((v, i) => {
    if (!v.length || same(total(v), A[m].len)) return;
    if (v.length === 1 && v[0].mr) { v[0].mrTicks = A[m].len; ch = true; return; }
    const out = []; let n = 0;
    for (const e of v) { const k = evTicks(e); if (n + k > A[m].len + 1) break; out.push(e); n += k; }
    if (!n) out.splice(0, out.length, measureRest(A[m].len));
    else if (!same(n, A[m].len)) out.push(...splitSpan(n, A[m].len, A[m].time, A[m].full - A[m].len).map(x => ({ id: newId(), rest: true, type: x.type, dots: x.dots, notes: [] })));
    sm.voices[i] = out; ch = true;
  }));
  return ch;
}

// ───────── 違いを調べる ─────────
// doc（いまの共有の楽譜）と、手元で直した楽譜の違い。違いがなければ null
export function diff(d, score) {
  const n = split(score), sets = [], lists = [];
  for (const L of ['M', 'P']) {
    const a = alive(d, L), b = n.order[L], inA = new Set(a), inB = new Set(b);
    const del = a.filter(x => !inB.has(x));
    if (del.length) lists.push([L, 'del', del]);
    for (let i = 0; i < b.length;) { // 続いている新しい id をまとめて入れる
      if (inA.has(b[i])) { i++; continue; }
      const from = i; while (i < b.length && !inA.has(b[i])) i++;
      lists.push([L, 'ins', from ? b[from - 1] : '', b.slice(from, i)]);
    }
    const a2 = a.filter(x => inB.has(x)), b2 = b.filter(x => inA.has(x));
    if (a2.some((x, i) => x !== b2[i])) lists.push([L, 'ord', b, a]);
  }
  for (const [k, v] of n.cells) { const o = d.cells.get(k) ?? null; if (o !== v) sets.push([k, o, v]); }
  const gone = (k) => { // 消えた小節・パートの中身は、戻せるように残す
    const x = k.split('/');
    if (x[0] === 'M') return !n.order.M.includes(x[1]);
    if (x[0] === 'P' || x[0] === 'S') return !n.order.P.includes(x[1]);
    if (x[0] === 'C') return !n.order.P.includes(x[1]) || !n.order.M.includes(x[3]);
    return false;
  };
  const nM = new Set(n.order.M), nP = new Set(n.order.P); n.order = { M: { includes: (x) => nM.has(x) }, P: { includes: (x) => nP.has(x) } };
  for (const [k, v] of d.cells) if (!n.cells.has(k) && !gone(k)) sets.push([k, v, null]);
  return sets.length || lists.length ? { sets, lists } : null;
}

// 逆の変更（元に戻す用）
export const invert = (c) => ({
  sets: c.sets.map(([k, a, b]) => [k, b, a]),
  lists: [...c.lists].reverse().map(([L, op, x, y]) => op === 'ins' ? [L, 'del', y] : op === 'del' ? [L, 'ins', '', x] : [L, 'ord', y, x]),
});

// ───────── 変更を当てる ─────────
// 送った人が見ていた「前」と今がちがえば、3つ（前・送った人の後・今）を見比べて混ぜる。変わったら true
export function apply(d, c) {
  let ch = false;
  for (const [L, op, x, y] of c.lists) {
    const o = d.order[L], dead = d.dead[L];
    if (op === 'del') { for (const id of x) if (o.includes(id) && !dead.has(id)) { dead.add(id); ch = true; } }
    else if (op === 'ins') {
      const has = new Set(o), fresh = y.filter(id => !has.has(id));
      for (const id of y) if (has.has(id) && dead.delete(id)) ch = true; // 消したものを戻す
      if (fresh.length) { const i = x === '' ? 0 : o.indexOf(x) + 1 || o.length; o.splice(i, 0, ...fresh); ch = true; }
    } else if (op === 'ord') { // 並べ替え：知らない id は、もとの隣のうしろに付いていく
      const rank = new Map(x.map((id, i) => [id, i])), rows = []; let last = -1;
      o.forEach((id, i) => { if (rank.has(id)) last = rank.get(id); rows.push([last, i, id]); });
      const nx = rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(r => r[2]);
      if (nx.some((id, i) => id !== o[i])) { d.order[L] = nx; ch = true; }
    }
  }
  for (const [k, a, b] of c.sets) {
    const cur = d.cells.get(k) ?? null, v = cur === a ? b : cur === b ? cur : mergeCell(a, b, cur);
    if (v === cur) continue;
    if (v == null) d.cells.delete(k); else d.cells.set(k, v);
    ch = true;
  }
  // 楽譜から小節やパートが1つもなくなるのは防ぐ（2人が同時に、別々の小節を全部消したときなど）
  for (const L of ['M', 'P']) if (d.order[L].length && !alive(d, L).length) { d.dead[L].delete(d.order[L][0]); ch = true; }
  return ch;
}

const parse = (s) => s == null ? undefined : JSON.parse(s);
function mergeCell(a, b, cur) {
  if (b == null || cur == null) return b ?? cur; // 消すのと直すのがぶつかったら、直したほうを残す
  const v = merge3(parse(a), parse(b), parse(cur));
  return v === undefined ? null : J(v);
}

// ───────── 3つを見比べて混ぜる：b = 前、m = 送った人の後、t = 今（ほかの人の後）─────────
const eq = (x, y) => x === y || J(x) === J(y);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const isVoice = (v) => Array.isArray(v) && v.length > 0 && v.every(e => isObj(e) && typeof e.id === 'string' && 'type' in e && 'notes' in e);

export function merge3(b, m, t) {
  if (eq(m, b)) return t;
  if (eq(t, b) || eq(m, t)) return m;
  if (isVoice(m) && isVoice(t)) return mergeVoice(isVoice(b) ? b : [], m, t);
  if (Array.isArray(m) && Array.isArray(t)) return mergeArray(Array.isArray(b) ? b : [], m, t);
  if (isObj(m) && isObj(t)) {
    if ('step' in m || 'step' in t) { // 音の高さ（ドレミ・♯♭・オクターブ）は、ばらばらに混ぜると別の音になる
      const B = isObj(b) ? b : {}, pk = ['step', 'alter', 'octave'], moved = pk.some(k => !eq(m[k], B[k]));
      const out = mergeObj(B, m, t), src = moved ? m : t;
      for (const k of pk) if (src[k] === undefined) delete out[k]; else out[k] = src[k];
      return out;
    }
    return mergeObj(isObj(b) ? b : {}, m, t);
  }
  return m; // どちらも変えていたら、あとから届いたほう
}
function mergeObj(b, m, t) {
  const out = {};
  for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
    const v = merge3(b[k], m[k], t[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const pitchRank = (n) => (n.octave ?? 0) * 7 + 'CDEFGAB'.indexOf(n.step) + (n.alter || 0) / 10;
function mergeArray(b, m, t) {
  if (m.length === t.length && b.length === m.length) return m.map((x, i) => merge3(b[i], x, t[i]));
  if ([b, m, t].every(a => a.every(Array.isArray))) { // 声部の並び
    const out = []; for (let i = 0; i < Math.max(m.length, t.length); i++) { const v = merge3(b[i], m[i], t[i]); out.push(v ?? []); }
    return out;
  }
  // 数がちがう：消したものは消え、足したものは両方残る
  const key = (x) => isObj(x) && 'step' in x ? `${x.step}${x.alter || 0}${x.octave}` : J(x);
  const B = new Set(b.map(key)), Mk = new Set(m.map(key)), Tk = new Set(t.map(key));
  const out = t.filter(x => Mk.has(key(x)) || !B.has(key(x)));
  for (const x of m) if (!B.has(key(x)) && !Tk.has(key(x))) out.push(x);
  if (out.length && out.every(x => isObj(x) && 'step' in x)) out.sort((x, y) => pitchRank(x) - pitchRank(y));
  return out;
}
const shape = (v) => v.map(e => [e.id, evTicks(e)]);
const total = (v) => v.reduce((n, e) => n + evTicks(e), 0);
const same = (x, y) => Math.abs(x - y) < 2; // 11連符などの小さな端数は気にしない
function mergeVoice(b, m, t) {
  if (!b.length) return m;
  const sb = J(shape(b)), mSame = J(shape(m)) === sb, tSame = J(shape(t)) === sb;
  const byId = (v) => new Map(v.map(e => [e.id, e])), B = byId(b);
  // 片方だけがリズムを変えた → そのリズムに、もう片方の中身（高さ・記号）を合わせる
  if (mSame) { const M = byId(m); return t.map(e => B.has(e.id) ? merge3(B.get(e.id), M.get(e.id), e) : e); }
  if (tSame) { const T = byId(t); return m.map(e => B.has(e.id) ? merge3(B.get(e.id), e, T.get(e.id)) : e); }
  // 両方がリズムを変えた → 直した場所（拍）が重ならなければ、つなぎ合わせる
  if (!same(total(t), total(b))) return t; // 拍子が変わって、小節の長さそのものが変わっている
  if (!same(total(m), total(b))) return m;
  const edge = (v) => { // 前から・後ろから、b と同じ所がどこまで続くか
    let p = 0, s = 0; while (p < b.length && p < v.length && eq(b[p], v[p])) p++;
    while (s < b.length - p && s < v.length - p && eq(b[b.length - 1 - s], v[v.length - 1 - s])) s++;
    return { p, s };
  };
  const em = edge(m), et = edge(t);
  if (b.length - em.s <= et.p) return [...m.slice(0, m.length - em.s), ...b.slice(b.length - em.s, et.p), ...t.slice(et.p)];
  if (b.length - et.s <= em.p) return [...t.slice(0, t.length - et.s), ...b.slice(b.length - et.s, em.p), ...m.slice(em.p)];
  return m;
}

// ───────── 受け取ったものを確かめる ─────────
// リンクを知っている人なら誰でも送れるので、画面に文字として出す所（題名・歌詞など）以外には、記号を入れさせない
const TEXT = new Set(['title', 'subtitle', 'composer', 'lyricist', 'arranger', 'copyright', 'name', 'abbr', 'text', 'label', 'reh', 'stext', 'dedication']);
const BADKEY = new Set(['__proto__', 'constructor', 'prototype']);
export const LIMITS = { cell: 200000, cells: 60000, ids: 3000, text: 2000 };
function cleanVal(v, key, depth) {
  if (depth > 14) throw new Error('深すぎます');
  if (v === null || typeof v === 'boolean') return;
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('数がおかしい'); return; }
  if (typeof v === 'string') {
    if (v.length > LIMITS.text) throw new Error('文字が長すぎます');
    if (!TEXT.has(key) && /[<>"'`&\\]/.test(v)) throw new Error('使えない文字：' + key);
    return;
  }
  if (Array.isArray(v)) { for (const x of v) cleanVal(x, key, depth + 1); return; }
  for (const k of Object.keys(v)) { if (BADKEY.has(k) || !/^[\w:.-]{1,60}$/.test(k)) throw new Error('使えない名前'); cleanVal(v[k], k, depth + 1); }
}
const KEY = /^(?:(?:meta|set|R)\/[A-Za-z]\w{0,40}|[MP]\/[\w-]{1,40}|S\/[\w-]{1,40}\/\d{1,2}|C\/[\w-]{1,40}\/\d{1,2}\/[\w-]{1,40})$/;
export function checkCell(k, s) {
  if (typeof k !== 'string' || !KEY.test(k) || BADKEY.has(k.split('/')[1])) throw new Error('使えない部品');
  if (s === null) return;
  if (typeof s !== 'string' || s.length > LIMITS.cell) throw new Error('大きすぎます');
  const v = JSON.parse(s), kind = k.split('/')[0];
  if ('MPS'.includes(kind) && !isObj(v)) throw new Error('形がおかしい');
  if (kind === 'C' && v !== null && !(isObj(v) && Array.isArray(v.voices) && v.voices.every(Array.isArray))) throw new Error('形がおかしい');
  if (k === 'R/measures' || k === 'R/parts' || k === 'R/meta' || k === 'R/settings') throw new Error('使えない部品');
  cleanVal(v, k.split('/')[1], 0);
}
const checkIds = (a) => { if (!Array.isArray(a) || a.length > LIMITS.ids || !a.every(x => typeof x === 'string' && OK_ID.test(x) && !BADKEY.has(x))) throw new Error('id がおかしい'); };
export function checkChange(c) {
  if (!isObj(c) || !Array.isArray(c.sets) || !Array.isArray(c.lists) || c.sets.length > LIMITS.cells || c.lists.length > LIMITS.ids) throw new Error('形がおかしい');
  for (const x of c.sets) { if (!Array.isArray(x) || x.length !== 3) throw new Error('形がおかしい'); checkCell(x[0], x[1]); checkCell(x[0], x[2]); }
  for (const x of c.lists) {
    if (!Array.isArray(x) || !['M', 'P'].includes(x[0])) throw new Error('形がおかしい');
    if (x[1] === 'del') checkIds(x[2]);
    else if (x[1] === 'ins') { if (x[2] !== '') checkIds([x[2]]); checkIds(x[3]); }
    else if (x[1] === 'ord') { checkIds(x[2]); checkIds(x[3]); }
    else throw new Error('形がおかしい');
  }
}
export function checkDoc(o) {
  if (!isObj(o) || !isObj(o.order) || !isObj(o.dead) || !Array.isArray(o.cells) || o.cells.length > LIMITS.cells) throw new Error('形がおかしい');
  for (const L of ['M', 'P']) { checkIds(o.order[L]); checkIds(o.dead[L]); if (!o.order[L].length) throw new Error('からっぽです'); }
  for (const x of o.cells) { if (!Array.isArray(x) || x.length !== 2 || x[1] == null) throw new Error('形がおかしい'); checkCell(x[0], x[1]); }
}
// 場所だけ残っている消えた小節・パートを、本当に片付ける（だれもつないでいないときにサーバーが行う）
export function compact(d) {
  const M = d.dead.M, P = d.dead.P;
  for (const k of [...d.cells.keys()]) { const x = k.split('/'); if ((x[0] === 'M' && M.has(x[1])) || ((x[0] === 'P' || x[0] === 'S') && P.has(x[1])) || (x[0] === 'C' && (P.has(x[1]) || M.has(x[3])))) d.cells.delete(k); }
  for (const L of ['M', 'P']) { d.order[L] = alive(d, L); d.dead[L].clear(); }
}
