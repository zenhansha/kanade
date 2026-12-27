// 共同編集の土台のテスト：何人が、どんな順番で直しても、全員の楽譜が同じになるか
import { createScore, measureAttrs, evTicks, fillMeasures } from '../js/core/score.js';
import { layoutScore } from '../js/engrave/layout.js';
import * as E from '../js/core/edit.js';
import * as K from '../js/core/marks.js';
import { rebar } from '../js/core/rebar.js';
import { TPQ } from '../js/core/music.js';
import * as D from '../js/collab/doc.js';
import { SAMPLES } from '../js/learn/samples.js';

let pass = 0, fail = 0;
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`.slice(0, 600)); };
const test = (n, f) => { try { f(); pass++; console.log('  ✔', n); } catch (e) { fail++; console.log('  ✘', n, '\n   ', e.message, e.stack.split('\n').slice(1, 4).join('\n')); } };
const clone = (x) => JSON.parse(JSON.stringify(x));
const packs = (d) => JSON.stringify([D.alive(d, 'M'), D.alive(d, 'P'), [...d.cells].sort((a, b) => a[0] < b[0] ? -1 : 1)]);
let sd = 7; const rnd = (n) => { sd = (sd * 1103515245 + 12345) & 0x7fffffff; return sd % n; };

// ネットのかわり：サーバー1つと何人か。届く順番と遅れを自由に変えられる
class Net {
  constructor(score, n) { this.srv = D.split(score); this.log = []; this.cl = Array.from({ length: n }, () => ({ conf: D.cloneDoc(this.srv), pend: [], at: 0, score: D.join(this.srv) })); this.up = []; }
  view(c) { const v = D.cloneDoc(c.conf); for (const p of c.pend) D.apply(v, p.c); return v; }
  edit(i, fn) { const c = this.cl[i], v = this.view(c), s = D.join(v); fillMeasures(s); const v2 = v; fn(s); const ch = D.diff(v2, s); if (!ch) return null; const p = { i, c: clone(ch) }; c.pend.push(p); this.up.push(p); return ch; }
  send(k = 0) { const p = this.up.splice(k, 1)[0]; if (!p) return; D.checkChange(p.c); D.apply(this.srv, p.c); this.log.push(p); }
  recv(i) { const c = this.cl[i], p = this.log[c.at]; if (!p) return false; c.at++; D.apply(c.conf, p.c); if (p.i === i) { if (c.pend[0] !== p) throw new Error('順番がちがう'); c.pend.shift(); } return true; }
  flush() { while (this.up.length) this.send(); this.cl.forEach((_, i) => { while (this.recv(i)); }); }
  same() { const a = packs(this.srv); this.cl.forEach((c, i) => { eq(c.pend.length, 0, 'まだ送っていない'); if (packs(this.view(c)) !== a) throw new Error(`${i} 番の人の楽譜がちがう`); }); }
  score() { const s = D.join(this.srv); fillMeasures(s); return s; }
}
const N = (l) => ({ step: l[0], alter: 0, octave: +l[1] });
const put = (s, m, i, l, p = 0) => { const ev = s.parts[p].staves[0].measures[m].voices[0][i]; ev.rest = false; delete ev.mr; delete ev.mrTicks; ev.notes = [N(l)]; };
const quarters = (s, m, ls) => { s.parts[0].staves[0].measures[m].voices[0] = ls.map((l, i) => ({ id: `q${m}_${i}`, rest: l === '-', type: 'quarter', dots: 0, notes: l === '-' ? [] : [N(l)] })); };
const names = (s, m, p = 0) => s.parts[p].staves[0].measures[m].voices[0].map(e => (e.rest ? '-' : e.notes.map(n => n.step + (n.alter > 0 ? '#' : '') + n.octave).join('')) + ({ quarter: 'q', eighth: 'e', half: 'h', whole: 'w', '16th': 's' }[e.type])).join(' ');
const base = () => { const s = createScore({ insts: ['piano', 'flute'], measures: 8 }); quarters(s, 0, ['C4', 'D4', 'E4', 'F4']); quarters(s, 1, ['G4', 'A4', 'B4', 'C5']); return s; };
const full = (s) => { const A = measureAttrs(s); s.parts.forEach(p => p.staves.forEach(st => st.measures.forEach((sm, m) => { const t = sm.voices[0].reduce((n, e) => n + evTicks(e), 0); if (Math.abs(t - A[m].len) > 1) throw new Error(`${m} 小節目の長さ ${t / TPQ}`); }))); };

test('分けて戻すと同じ楽譜（見本の楽譜すべて）', () => {
  for (const [k, f] of Object.entries(SAMPLES)) { const s = clone(typeof f === 'function' ? f({}) : f); const d = D.split(s), j = D.join(d); eq(D.diff(d, j), null, k); D.checkDoc(clone(D.packDoc(d))); eq(packs(D.unpackDoc(clone(D.packDoc(d)))), packs(d)); layoutScore(j); const was = JSON.stringify(j); eq(D.repair(j), false, k); eq(JSON.stringify(j) === was, true, k); }
});
test('別の小節を同時に直す', () => {
  const n = new Net(base(), 2);
  n.edit(0, s => put(s, 0, 0, 'G4')); n.edit(1, s => put(s, 1, 3, 'E5')); n.flush(); n.same();
  eq(names(n.score(), 0), 'G4q D4q E4q F4q'); eq(names(n.score(), 1), 'G4q A4q B4q E5q');
});
test('同じ小節：1人は高さ、1人は強弱と別の音', () => {
  const n = new Net(base(), 3);
  n.edit(0, s => put(s, 0, 0, 'G4')); n.edit(1, s => K.addDir(s, 0, 0, 0, { t: 0, k: 'dyn', v: 'mf' })); n.edit(2, s => put(s, 0, 2, 'A4')); n.flush(); n.same();
  eq(names(n.score(), 0), 'G4q D4q A4q F4q'); eq(n.score().parts[0].staves[0].measures[0].dirs.length, 1);
});
test('同じ小節：1人がリズムを割り、1人が別の音の高さを変える', () => {
  const n = new Net(base(), 2);
  n.edit(0, s => { const v = s.parts[0].staves[0].measures[0].voices[0]; v.splice(0, 1, { id: 'x1', rest: false, type: 'eighth', dots: 0, notes: [N('C4')] }, { id: 'x2', rest: false, type: 'eighth', dots: 0, notes: [N('E4')] }); });
  n.edit(1, s => put(s, 0, 3, 'B4')); n.flush(); n.same(); eq(names(n.score(), 0), 'C4e E4e D4q E4q B4q'); full(n.score());
});
test('同じ小節：2人とも、別の拍のリズムを変える', () => {
  const n = new Net(base(), 2), cut = (i, id) => (s) => { const v = s.parts[0].staves[0].measures[0].voices[0], e = v[i]; v.splice(i, 1, ...[0, 1].map(k => ({ id: id + k, rest: false, type: 'eighth', dots: 0, notes: clone(e.notes) }))); };
  n.edit(0, cut(3, 'a')); n.edit(1, cut(0, 'b')); n.flush(); n.same(); eq(names(n.score(), 0), 'C4e C4e D4q E4q F4e F4e'); full(n.score());
});
test('同じ和音に、2人が別の音を足す', () => {
  const n = new Net(base(), 2), add = (l) => (s) => { s.parts[0].staves[0].measures[0].voices[0][0].notes.push(N(l)); };
  n.edit(0, add('G4')); n.edit(1, add('E4')); n.flush(); n.same(); eq(names(n.score(), 0), 'C4E4G4q D4q E4q F4q');
});
test('同じ音を2人が変えたら、混ざった変な音にならない', () => {
  const n = new Net(base(), 2);
  n.edit(0, s => put(s, 1, 3, 'B4')); n.edit(1, s => { const x = s.parts[0].staves[0].measures[1].voices[0][3].notes[0]; x.octave = 6; }); n.flush(); n.same();
  if (!['B4', 'C6'].includes(names(n.score(), 1).split(' ')[3].slice(0, 2))) throw new Error(names(n.score(), 1));
});
test('1人が前に小節を足しても、もう1人の音は正しい小節に入る', () => {
  const n = new Net(base(), 2);
  n.edit(0, s => E.appendMeasures(s, 2, 0)); n.edit(1, s => put(s, 1, 0, 'D5')); n.flush(); n.same();
  eq(n.score().measures.length, 10); eq(names(n.score(), 3), 'D5q A4q B4q C5q'); eq(n.score().measures[0].cid !== n.score().measures[2].cid, true);
});
test('1人が消した小節を、もう1人が直していた → 消えたまま。元に戻すと、直した内容ごと戻る', () => {
  const n = new Net(base(), 2);
  const del = n.edit(0, s => E.deleteMeasures(s, 1, 1)); n.edit(1, s => put(s, 1, 0, 'D5')); n.flush(); n.same(); eq(n.score().measures.length, 7);
  const c = { i: 0, c: D.invert(del) }; n.cl[0].pend.push(c); n.up.push(c); n.flush(); n.same(); eq(n.score().measures.length, 8); eq(names(n.score(), 1), 'D5q A4q B4q C5q');
});
test('元に戻すのは自分のぶんだけ', () => {
  const n = new Net(base(), 2);
  const a = n.edit(0, s => put(s, 0, 0, 'G4')); n.flush(); n.edit(1, s => put(s, 0, 1, 'A4')); n.flush();
  const c = { i: 0, c: D.invert(a) }; n.cl[0].pend.push(c); n.up.push(c); n.flush(); n.same(); eq(names(n.score(), 0), 'C4q A4q E4q F4q');
});
test('拍子を変えるのと、音を入れるのが同時でも、小節の長さが壊れない', () => {
  for (const flip of [0, 1]) { const n = new Net(base(), 2); n.edit(0, s => rebar(s, 0, { beats: 3, beatType: 4 })); n.edit(1, s => { const v = s.parts[0].staves[0].measures[0].voices[0]; v.splice(0, 1, { id: 'x1', rest: false, type: 'eighth', dots: 0, notes: [N('C4')] }, { id: 'x2', rest: false, type: 'eighth', dots: 0, notes: [N('E4')] }); }); if (flip) n.up.reverse(); n.flush(); n.same(); const s = n.score(); layoutScore(s); full(s); }
});
test('2人が同時に、ちがう拍子に変えても、直せる形になる', () => {
  const n = new Net(base(), 2); n.edit(0, s => rebar(s, 0, { beats: 3, beatType: 4 })); n.edit(1, s => rebar(s, 0, { beats: 5, beatType: 8 })); n.flush(); n.same();
  const s = n.score(); D.repair(s); full(s); layoutScore(s); eq(D.repair(s), false);
});
test('パートの追加と並べ替えが同時', () => {
  const n = new Net(base(), 2);
  n.edit(0, s => { s.parts.reverse(); }); n.edit(1, s => { const x = createScore({ insts: ['violin'], measures: 8 }); s.parts.push(x.parts[0]); }); n.flush(); n.same(); const s = n.score(); eq(s.parts.length, 3); eq(s.parts.map(p => p.inst).includes('violin'), true); layoutScore(s);
});
test('同時に全部の小節・パートを消しても、からっぽにならない', () => {
  const n = new Net(base(), 2);
  n.edit(0, s => E.deleteMeasures(s, 0, 3)); n.edit(1, s => E.deleteMeasures(s, 4, 7)); n.flush(); n.same(); eq(n.score().measures.length, 1);
});
test('でたらめに 4 人で 60 回ずつ：遅れて届いても全員同じ・長さも正しい', () => {
  for (let r = 0; r < 25; r++) {
    const n = new Net(base(), 4);
    for (let k = 0; k < 240; k++) {
      const i = rnd(4), act = rnd(12);
      if (act < 7) n.edit(i, s => {
        const m = rnd(s.measures.length), p = rnd(s.parts.length), v = s.parts[p].staves[0].measures[m].voices[0], j = rnd(v.length), e = v[j], L = 'CDEFGAB'[rnd(7)] + (3 + rnd(3));
        const a = rnd(10);
        if (a < 3) { e.rest = false; if (e.mr) { const len = measureAttrs(s)[m].len; v.splice(0, 1, ...Array.from({ length: len / TPQ }, (_, q) => ({ id: `r${r}_${k}_${q}`, rest: q !== 0, type: 'quarter', dots: 0, notes: q ? [] : [N(L)] }))); } else e.notes = [N(L)]; }
        else if (a < 5) { const h = { quarter: 'eighth', eighth: '16th', half: 'quarter' }[e.type]; if (h && !e.mr) v.splice(j, 1, ...[0, 1].map(q => ({ id: `s${r}_${k}_${q}`, rest: e.rest, type: h, dots: 0, notes: clone(e.notes) }))); }
        else if (a < 6) K.addDir(s, p, 0, m, { t: 0, k: 'dyn', v: ['p', 'mf', 'f'][rnd(3)] });
        else if (a < 7) E.appendMeasures(s, 1 + rnd(2), rnd(s.measures.length + 1));
        else if (a < 8 && s.measures.length > 3) E.deleteMeasures(s, m, m);
        else if (a < 9) s.meta.title = 'だい' + k;
        else if (!e.rest && !e.mr) e.notes.push(N('CDEFGAB'[rnd(7)] + 6));
      });
      else if (act < 9 && n.up.length) { const w = n.up[rnd(n.up.length)].i; n.send(n.up.findIndex(x => x.i === w)); }
      else n.recv(i);
    }
    n.flush(); n.same(); const s = n.score(); full(s); layoutScore(s); eq(D.diff(n.srv, s), null, '戻して比べる');
    const d = D.unpackDoc(clone(D.packDoc(n.srv))); D.compact(d); eq(JSON.stringify(D.join(d)), JSON.stringify(D.join(n.srv)), '片付け');
  }
});
test('悪いデータを受け付けない', () => {
  const bad = (c) => { let ok = false; try { D.checkChange(c); } catch (e) { ok = true; } if (!ok) throw new Error('通ってしまった：' + JSON.stringify(c).slice(0, 120)); };
  bad({ sets: [['meta/__proto__', null, '1']], lists: [] }); bad({ sets: [['X/a', null, '1']], lists: [] }); bad({ sets: [['M/a', null, '[]']], lists: [] });
  bad({ sets: [['P/a', null, '{"inst":"<img src=x>"}']], lists: [] }); bad({ sets: [['P/a', null, '{"constructor":1}']], lists: [] }); bad({ sets: [], lists: [['M', 'ins', '', ['a b']]] }); bad({ sets: [['C/a/0/b', null, '{"voices":3}']], lists: [] }); bad(null);
  D.checkChange({ sets: [['meta/title', null, '"<b>Tom & Jerry</b>"']], lists: [] });
});
console.log(`\n${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
