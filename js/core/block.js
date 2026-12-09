// 投げ縄で選んだ「音符のかたまり」（ブロック）を読む・消す・書く
//
// block = { streams: [{ p, s, v, a, b }] }
//   1つの譜表の1つの声部（流れ）ごとに、楽譜の先頭からのティック [a, b) の範囲。
//   流れごとに範囲が違ってよい（上の段は2拍目から、下の段は3拍目から …）。
// clip = { len, streams: [{ p, s, v, off, len, items }] }
//   ブロックを読み出したもの。off = いちばん早い流れの始まりからのずれ、items の start/end も同じ始まりからのティック。
//   書くときは、始まりを「どこ（ティック）」と「どの譜表」にずらして書く。
import { measureAttrs } from './score.js';
import { positions, staffMeasure, findEvent } from './edit.js';
import { readStream, writeStream, absToLoc } from './stream.js';

const span = (A, a, b) => ({ m1: absToLoc(A, a).m, m2: Math.min(A.length - 1, absToLoc(A, Math.max(a, b - 1)).m) });

// 音符の id の集まり → ブロック（流れごとに、選んだ音符の最初から最後まで）
export function blockFromIds(score, ids, A = measureAttrs(score)) {
  const map = new Map();
  for (const id of ids) {
    const f = findEvent(score, id);
    if (!f || f.ev.rest) continue;
    const voice = staffMeasure(score, f.p, f.s, f.m)?.voices[f.v];
    const x = voice && positions(voice).find(q => q.ev.id === id);
    if (!x) continue;
    const a = A[f.m].start + x.start, b = A[f.m].start + x.end;
    const k = `${f.p}:${f.s}:${f.v}`;
    const o = map.get(k);
    if (o) { o.a = Math.min(o.a, a); o.b = Math.max(o.b, b); } else map.set(k, { p: f.p, s: f.s, v: f.v, a, b });
  }
  const streams = [...map.values()].sort((x, y) => x.p - y.p || x.s - y.s || x.v - y.v);
  return streams.length ? { streams } : null;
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
        if (a >= st.a && b <= st.b && !x.ev.mr) ids.push(x.ev.id);
      }
    }
  }
  return ids;
}

export function blockStart(block) { return Math.min(...block.streams.map(s => s.a)); }

// 読み出す（楽譜は変えない）
export function readBlock(score, block, A = measureAttrs(score)) {
  const t0 = blockStart(block);
  let end = t0;
  const streams = block.streams.map(st => {
    const { m1, m2 } = span(A, st.a, st.b);
    const items = readStream(score, st.p, st.s, st.v, m1, m2, A)
      .filter(it => it.start < st.b && it.end > st.a)
      .map(it => ({ ...JSON.parse(JSON.stringify(it)), start: Math.max(it.start, st.a) - t0, end: Math.min(it.end, st.b) - t0 }));
    end = Math.max(end, st.b);
    return { p: st.p, s: st.s, v: st.v, off: st.a - t0, len: st.b - st.a, items };
  });
  return { len: end - t0, streams };
}

// 中身を休符にする
export function clearBlock(score, block) {
  for (const st of block.streams) writeStream(score, st.p, st.s, st.v, [], { from: st.a, to: st.b });
}

// 書き込む：t = 始まりのティック、place(st) = その流れをどの譜表に書くか（{p, s} か、書かないなら null）
// 書いた所のブロックを返す（そのまま選び直せるように）
export function writeClip(score, clip, t, place = (st) => ({ p: st.p, s: st.s })) {
  const out = [];
  for (const st of clip.streams) {
    const to = place(st);
    if (!to) continue;
    const a = t + st.off, b = a + st.len;
    writeStream(score, to.p, to.s, st.v, st.items.map(it => ({ ...JSON.parse(JSON.stringify(it)), start: it.start + t, end: it.end + t })), { from: a, to: b });
    out.push({ p: to.p, s: to.s, v: st.v, a, b });
  }
  return out.length ? { streams: out } : null;
}

// 動かす：元の所を休符にしてから、新しい所に書く（重なっていても大丈夫なように、先に読み出す）
export function moveBlock(score, block, t, place) {
  const clip = readBlock(score, block);
  clearBlock(score, block);
  return writeClip(score, clip, t, place);
}
