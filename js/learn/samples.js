// 練習用の楽譜（レッスンの始まりの状態）。どれも保存されない
import { createScore } from '../core/score.js';
import * as E from '../core/edit.js';
import { TPQ } from '../core/music.js';

const P = (s) => ({ step: s[0], alter: s[1] === '#' ? 1 : s[1] === 'b' ? -1 : 0, octave: +s.slice(-1) });
const T = { w: 'whole', h: 'half', q: 'quarter', e: 'eighth', s: '16th' };
// 'C4q E4h. (C4 E4 G4)w -q' のように書いて、m 小節目から入れる
export function write(score, text, { p = 0, s = 0, m = 0, v = 0, t = 0 } = {}) {
  let loc = { p, s, m, v, t };
  const ids = [];
  for (const [, chord, one, d, dot] of text.matchAll(/(?:\(([^)]+)\)|([A-G][#b]?\d|-))([whqes])(\.?)/g)) {
    const ps = chord ? chord.split(' ').map(P) : one === '-' ? null : [P(one)];
    const r = E.enterNote(score, loc, { type: T[d], dots: dot ? 1 : 0, pitches: ps });
    ids.push(r.ids[0]); loc = r.next;
  }
  return ids;
}
const make = (o) => { const s = createScore({ title: '', measures: 4, ...o }); s.settings.staffMm = o.mm || 8.5; s.settings.spacing = o.sp || 1.4; s.settings.pnum = false; return s; };
// 4小節。どの小節も後ろが2分音符：音符のない所（小節を選ぶために押す所）がある
const TWINKLE = 'C4q C4q G4h A4q A4q G4h F4q F4q E4h D4q D4q C4h';

export const SAMPLES = {
  // 何も書いていないピアノ譜
  blank: (o) => make({ insts: ['piano'], ...o }),
  // メロディーだけ（1段）：きらきら星
  melody: (o) => { const s = make({ insts: ['flute'], measures: 4, ...o }); write(s, o.notes || TWINKLE); return s; },
  // 歌：歌詞とコードネーム用
  song: (o) => { const s = make({ insts: ['voice'], measures: 4, ...o }); write(s, o.notes || TWINKLE); return s; },
  // ピアノ：右手がメロディー、左手が和音
  piano: (o) => { const s = make({ insts: ['piano'], measures: 4, ...o }); write(s, o.notes || TWINKLE); write(s, '(C3 E3 G3)w (F3 A3 C4)h (C3 E3 G3)h (F3 A3 C4)h (C3 E3 G3)h (G3 B3 D4)h (C3 E3 G3)h', { s: 1 }); return s; },
  // 和音ばかり
  chords: (o) => { const s = make({ insts: ['piano'], measures: 4, ...o }); write(s, '(C4 E4 G4)h (F4 A4 C5)h (G4 B4 D5)h (C4 E4 G4)h'); return s; },
  // 8小節の長めの曲（再生・レイアウト用）
  long: (o) => { const s = make({ insts: ['piano'], measures: 16, mm: 7.5, ...o }); write(s, TWINKLE + ' G4q G4q F4h E4q E4q D4h G4q G4q F4h E4q E4q D4h ' + TWINKLE); return s; },
  // 合奏（パート譜・移調・ミキサー用）
  band: (o) => { const s = make({ insts: ['flute', 'clarinet', 'cello'], measures: 6, mm: 7, ...o }); write(s, TWINKLE); write(s, 'E4h E4h F4h E4h D4h C4h B3h C4h', { p: 1 }); write(s, 'C3w F3h C3h F3h C3h G3h C3h', { p: 2 }); return s; },
  // 記号がいろいろ付いたもの
  marked: (o) => { const s = make({ insts: ['flute'], measures: 4, ...o }); write(s, TWINKLE); for (const m of [0, 1]) for (const e of s.parts[0].staves[0].measures[m].voices[0]) e.art = ['stacc']; s.parts[0].staves[0].measures[0].dirs = [{ t: 0, k: 'dyn', v: 'mf' }]; return s; },
  // 声部が2つ
  voices2: (o) => { const s = make({ insts: ['flute'], measures: 4, ...o }); write(s, 'C5h D5h'); write(s, 'E4q F4q G4h', { v: 1 }); return s; },
  // 1段目に和音、2段目は空（分けるレッスン用）
  explode: (o) => { const s = make({ insts: ['soprano', 'alto'], measures: 4, ...o }); write(s, '(E4 C5)q (F4 D5)q (G4 E5)h'); return s; },
  drums: (o) => make({ insts: ['drumset'], measures: 4, sp: 1.8, ...o }),
  guitar: (o) => { const s = make({ insts: ['guitarTab'], measures: 4, ...o }); write(s, 'E3q G3q B3q E4q'); return s; },
};
export { TPQ };
