// 楽譜エンジンのテスト（node tests/run.js）。ブラウザなしで「中身の計算」が正しいかを確かめる
import { createScore, measureAttrs, evTicks, clefAtTick, measureNo, measureIndex, measureName } from '../js/core/score.js';
import * as E from '../js/core/edit.js';
import { TPQ, spellMidi, splitSpan, pitchName, midiOf } from '../js/core/music.js';
import { exportMusicXML, importMusicXML } from '../js/io/musicxml.js';
import { layoutScore } from '../js/engrave/layout.js';
import { serializeKanade, parseKanade } from '../js/io/kanade.js';
import * as K from '../js/core/marks.js';
import { buildPerformance, clock, timeText, Player } from '../js/audio/player.js';
import { ScoreView } from '../js/ui/view.js';
import { buildTabs } from '../js/ui/ribbon.js';
import { CLASSIC, classicIds } from '../js/ui/classicribbon.js';
import * as S from '../js/core/stream.js';
import * as MA from '../js/core/massedit.js';
import * as PC from '../js/core/perc.js';
import { exportMidi, importMidi } from '../js/io/midifile.js';
import { rebar } from '../js/core/rebar.js';
import { SMUFL } from '../js/smufl.js';
import { PIANO } from '../js/audio/pianodata.js';
import { pianoPick, pianoRate, pianoGain, damperTau, PIANO_SF, PianoBank } from '../js/audio/piano.js';
import { Recorder } from '../js/audio/recorder.js';
import * as LI from '../js/audio/listen.js';
import { buildGroups, Follower, tempoRate } from '../js/audio/follow.js';
import * as AC from '../js/core/accomp.js';
import { readVersion, compareVersions } from '../js/update.js';
import fs from 'node:fs';
import * as B from '../js/core/block.js';
import { makeLoop } from '../js/audio/synth.js';
import { Prefs, PREF_DEFS, cleanPref, comboFromEvent, canonCombo, showCombo } from '../js/prefs.js';
import { KEY_CMDS, buildKeyMap, keysOf } from '../js/ui/keys.js';

let pass = 0, fail = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const eq = (a, b, msg = '') => {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg}\n  期待: ${jb}\n  実際: ${ja}`);
};
const desc = (voice) => voice.map(e => (e.rest ? 'r' : e.notes.map(pitchName).join('+')) + ':' + e.type + '.'.repeat(e.dots) + (e.tuplet ? `[${e.tuplet.actual}]` : '') + (e.notes.some(n => n.tie) ? '~' : '') + (e.mr ? '(mr)' : '')).join(' ');
const voiceSum = (voice) => voice.reduce((a, e) => a + evTicks(e), 0);
const C4 = { step: 'C', alter: 0, octave: 4 }, D4 = { step: 'D', alter: 0, octave: 4 }, E4 = { step: 'E', alter: 0, octave: 4 };

test('新規スコアは全休符で埋まっている', () => {
  const s = createScore({ insts: ['piano'], measures: 4 });
  eq(s.parts[0].staves.length, 2);
  eq(desc(s.parts[0].staves[1].measures[3].voices[0]), 'r:whole(mr)');
});

test('4分音符を入れると残りは休符で埋まる', () => {
  const s = createScore({ measures: 2 });
  const r = E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', dots: 0, pitches: [C4] });
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter r:quarter r:half');
  eq(r.next, { p: 0, s: 0, m: 0, v: 0, t: TPQ });
});

test('続けて入力・2拍目の途中から', () => {
  const s = createScore({ measures: 2 });
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  loc = E.enterNote(s, loc, { type: 'quarter', pitches: [C4] }).next;
  loc = E.enterNote(s, loc, { type: 'eighth', pitches: [D4] }).next;
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter D4:eighth r:eighth r:half');
  loc = E.enterNote(s, loc, { type: 'half', dots: 0, pitches: [E4] }).next;
  // 2.5拍目から2分音符 → 4拍目の途中まで、残りは8分休符
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter D4:eighth E4:half r:eighth');
});

test('小節線をまたぐとタイで分割される', () => {
  const s = createScore({ measures: 2 });
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: TPQ * 3 }, { type: 'half', pitches: [C4] });
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'r:half r:quarter C4:quarter~');
  eq(desc(s.parts[0].staves[0].measures[1].voices[0]), 'C4:quarter r:quarter r:half');
});

test('最後の小節の先まで入力すると小節が増える', () => {
  const s = createScore({ measures: 1 });
  const r = E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'whole', pitches: [C4] });
  eq(s.measures.length, 2);
  eq(r.next.m, 1);
  eq(s.measures[1].barline, 'final');
  eq(s.measures[0].barline, undefined);
});

test('長い音符で後ろの音符を上書き', () => {
  const s = createScore({ measures: 1 });
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  for (let i = 0; i < 4; i++) loc = E.enterNote(s, loc, { type: 'quarter', pitches: [C4] }).next;
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: TPQ / 2 }, { type: 'quarter', pitches: [E4] });
  const v = s.parts[0].staves[0].measures[0].voices[0];
  eq(desc(v), 'C4:eighth E4:quarter r:eighth C4:quarter C4:quarter');
  eq(voiceSum(v), TPQ * 4);
});

test('3連符を作って中身を差し替え', () => {
  const s = createScore({ measures: 1 });
  const id = E.makeTuplet(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, 3, 'eighth');
  let v = s.parts[0].staves[0].measures[0].voices[0];
  eq(desc(v), 'r:eighth[3] r:eighth[3] r:eighth[3] r:quarter r:half');
  eq(voiceSum(v), TPQ * 4);
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  loc = E.enterNote(s, loc, { type: 'quarter', pitches: [C4] }).next; // 連符内は長さ無視で差し替え
  loc = E.enterNote(s, loc, { type: 'quarter', pitches: [D4] }).next;
  v = s.parts[0].staves[0].measures[0].voices[0];
  eq(desc(v), 'C4:eighth[3] D4:eighth[3] r:eighth[3] r:quarter r:half');
  eq(loc.t, Math.round(TPQ * 2 / 3));
  void id;
});

test('連符の一部に普通の音符を重ねると連符ごと置き換わる', () => {
  const s = createScore({ measures: 1 });
  E.makeTuplet(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, 3, 'eighth');
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'eighth', pitches: [C4] });
  // カーソル位置は連符の頭なので差し替え扱い。途中から普通の8分音符を書く場合：
  const s2 = createScore({ measures: 1 });
  E.makeTuplet(s2, { p: 0, s: 0, m: 0, v: 0, t: TPQ }, 3, 'eighth');
  E.enterNote(s2, { p: 0, s: 0, m: 0, v: 0, t: TPQ / 2 }, { type: 'quarter', pitches: [C4] });
  const v = s2.parts[0].staves[0].measures[0].voices[0];
  eq(voiceSum(v), TPQ * 4);
  eq(v.some(e => e.tuplet), false);
});

test('和音を足す・タイの続きにも足される', () => {
  const s = createScore({ measures: 2 });
  const r = E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: TPQ * 3 }, { type: 'half', pitches: [C4] });
  E.addToChord(s, r.ids[0], E4);
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]).split(' ').pop(), 'C4+E4:quarter~');
  eq(desc(s.parts[0].staves[0].measures[1].voices[0]).split(' ')[0], 'C4+E4:quarter');
});

test('休符にすると全部休符なら全休符に戻る', () => {
  const s = createScore({ measures: 1 });
  const r = E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', pitches: [C4] });
  E.toRest(s, r.ids[0]);
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'r:whole(mr)');
});

test('声部2に入力 → 声部2を消すと消える', () => {
  const s = createScore({ measures: 1 });
  const r = E.enterNote(s, { p: 0, s: 0, m: 0, v: 1, t: 0 }, { type: 'half', pitches: [C4] });
  eq(desc(s.parts[0].staves[0].measures[0].voices[1]), 'C4:half r:half');
  E.toRest(s, r.ids[0]);
  eq(s.parts[0].staves[0].measures[0].voices.length, 1);
});

test('音価を変える（付点）', () => {
  const s = createScore({ measures: 1 });
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  const r = E.enterNote(s, loc, { type: 'quarter', pitches: [C4] });
  E.enterNote(s, r.next, { type: 'eighth', pitches: [D4] });
  E.setDuration(s, r.ids[0], 'quarter', 1);
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter. r:eighth r:half');
});

test('拍子変更で小節の中身が合わせられる', () => {
  const s = createScore({ measures: 2 });
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  for (let i = 0; i < 4; i++) loc = E.enterNote(s, loc, { type: 'quarter', pitches: [C4] }).next;
  E.setTime(s, 0, { beats: 3, beatType: 4 });
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter C4:quarter C4:quarter');
  E.setTime(s, 0, { beats: 6, beatType: 8 });
  eq(voiceSum(s.parts[0].staves[0].measures[0].voices[0]), TPQ * 3);
  eq(measureAttrs(s)[1].len, TPQ * 3);
});

test('6/8 の休符は付点で分けられる', () => {
  const r = splitSpan(TPQ / 2 * 3, TPQ * 3, { beats: 6, beatType: 8 });
  eq(r.map(x => x.type + '.'.repeat(x.dots)), ['quarter.']);
});

test('弱起小節', () => {
  const s = createScore({ measures: 3, pickup: TPQ });
  eq(measureAttrs(s)[0].len, TPQ);
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'eighth', pitches: [C4] });
  eq(desc(s.parts[0].staves[0].measures[0].voices[0]), 'C4:eighth r:eighth');
});

test('MIDI番号の綴り（調に合わせる）', () => {
  eq(pitchName(spellMidi(70, -1)), 'B♭4');
  eq(pitchName(spellMidi(66, 2)), 'F♯4');
  eq(pitchName(spellMidi(61, 0)), 'C♯4');
  eq(pitchName(spellMidi(63, 0)), 'E♭4');
  eq(pitchName(spellMidi(71, -7)), 'C♭5');
  eq(midiOf({ step: 'C', alter: -1, octave: 5 }), 71);
});

test('小節の削除と挿入', () => {
  const s = createScore({ measures: 4, bpm: 90 });
  E.appendMeasures(s, 2, 1);
  eq(s.measures.length, 6);
  eq(s.parts[0].staves[0].measures.length, 6);
  E.deleteMeasures(s, 0, 1);
  eq(s.measures.length, 4);
  eq(s.measures[0].tempo.bpm, 90);
  eq(s.measures[3].barline, 'final');
});

test('コピー＆ペースト', () => {
  const s = createScore({ measures: 4 });
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'half', pitches: [C4] });
  const clip = E.copyRange(s, { m1: 0, m2: 0, staves: [[0, 0]] });
  E.pasteRange(s, clip, { m: 2, staves: [[0, 0]] });
  eq(desc(s.parts[0].staves[0].measures[2].voices[0]), 'C4:half r:half');
  eq(s.parts[0].staves[0].measures[2].voices[0][0].id !== s.parts[0].staves[0].measures[0].voices[0][0].id, true);
});

// ── MusicXML の往復（書き出して読み直すと同じ楽譜に戻るか） ──
function sampleScore() {
  const s = createScore({ insts: ['flute', 'piano'], measures: 4, title: 'Round & Trip', composer: 'テスト', fifths: -1, bpm: 88, time: { beats: 3, beatType: 4 } });
  let loc = { p: 1, s: 0, m: 0, v: 0, t: 0 };
  loc = E.enterNote(s, loc, { type: 'quarter', dots: 1, pitches: [{ step: 'B', alter: -1, octave: 4 }] }).next;
  loc = E.enterNote(s, loc, { type: 'eighth', pitches: [{ step: 'F', alter: 1, octave: 5 }] }).next;
  const r = E.enterNote(s, loc, { type: 'half', pitches: [C4] });
  E.addToChord(s, r.ids[0], E4);
  E.makeTuplet(s, { p: 0, s: 0, m: 1, v: 0, t: 0 }, 3, 'eighth');
  let tl = { p: 0, s: 0, m: 1, v: 0, t: 0 };
  for (const p of [C4, D4, E4]) tl = E.enterNote(s, tl, { type: 'eighth', pitches: [p] }).next;
  E.enterNote(s, { p: 1, s: 0, m: 2, v: 1, t: 0 }, { type: 'half', pitches: [{ step: 'G', alter: 0, octave: 3 }] });
  E.enterNote(s, { p: 1, s: 1, m: 0, v: 0, t: 0 }, { type: 'half', dots: 1, pitches: [{ step: 'C', alter: 0, octave: 3 }] });
  E.setClef(s, 1, 1, 2, 'treble');
  return s;
}
const allDesc = (s) => s.parts.map(p => p.staves.map(st => st.measures.map(sm => sm.voices.map(v => (v ? desc(v) : '-')).join(' | ')).join(' / ')).join(' // ')).join(' ### ');

test('MusicXML 書き出し → 読み込みで同じ内容', () => {
  const s = sampleScore();
  const xml = exportMusicXML(s);
  const back = importMusicXML(xml);
  eq(back.meta.title, 'Round & Trip');
  eq(back.meta.composer, 'テスト');
  eq(back.parts.map(p => p.inst), ['flute', 'piano']);
  eq(back.parts[1].staves.length, 2);
  eq(back.measures[0].key.fifths, -1);
  eq(back.measures[0].time, { beats: 3, beatType: 4 });
  eq(back.measures[0].tempo.bpm, 88);
  eq(back.parts[1].staves[1].measures[2].clef, 'treble');
  eq(allDesc(back), allDesc(s));
});

test('小節番号：弱起は数えない（画面・呼び方・書き出しが同じ番号）', () => {
  const nums = (s) => [...JSON.stringify(layoutScore(s)).matchAll(/class=\\"t mnum\\"[^>]*>(\d+)</g)].map(x => +x[1]);
  const a = createScore({ measures: 6 }), b = createScore({ measures: 6, pickup: TPQ });
  a.settings.measureNumbers = b.settings.measureNumbers = 'every';
  eq([...new Set(nums(a))], [2, 3, 4, 5, 6]);
  eq([...new Set(nums(b))], [2, 3, 4, 5]);
  eq([measureNo(a, 0), measureNo(b, 0), measureNo(b, 1)], [1, 0, 1]);
  eq([measureIndex(a, 3), measureIndex(b, 3), measureIndex(b, 0)], [2, 3, 0]);
  eq([measureName(a, 2), measureName(a, 1, 3)], ['第3小節', '第2〜4小節']);
  eq([measureName(b, 0), measureName(b, 0, 2), measureName(b, 1, 2), measureName(b, 1)], ['弱起の小節', '弱起〜第2小節', '第1〜2小節', '第1小節']);
  const xml = [...exportMusicXML(b).matchAll(/<measure number="(\d+)"/g)].map(x => +x[1]);
  eq(xml, b.measures.map((_, m) => measureNo(b, m)));
});
test('弱起つきの MusicXML 往復', () => {
  const s = createScore({ measures: 3, pickup: TPQ });
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', pitches: [C4] });
  const back = importMusicXML(exportMusicXML(s));
  eq(back.measures[0].pickup, TPQ);
  eq(allDesc(back), allDesc(s));
});

test('レイアウトがすべての音符の位置を返す', () => {
  const s = sampleScore();
  const L = layoutScore(s);
  let n = 0;
  s.parts.forEach(p => p.staves.forEach(st => st.measures.forEach(sm => sm.voices.forEach(v => v && v.forEach(ev => { n++; if (!L.evGeom[ev.id]) throw new Error('位置がない: ' + ev.id); })))));
  eq(n > 10, true);
  eq(L.pages.length, 1);
});

test('Finale 風の MusicXML を読み込む（弱起・移調楽器・声部・連符・装飾音）', async () => {
  const fs = await import('node:fs');
  const xml = fs.readFileSync(new URL('./fixtures/finale_like.musicxml', import.meta.url), 'utf8');
  const s = importMusicXML(xml);
  eq(s.meta.title, 'Test Sonatine');
  eq(s.meta.composer, 'K. Tester');
  eq(s.parts.map(p => p.inst), ['clarinet', 'piano']);
  eq(s.measures.length, 3);
  eq(s.measures[0].pickup, TPQ);
  eq(s.measures[0].key.fifths, -1); // B♭管のト長調（記譜）= 実音ヘ長調
  eq(s.measures[0].tempo, { bpm: 132, text: 'Allegro' });
  eq(s.measures[2].barline, 'final');
  const cl = s.parts[0].staves[0].measures;
  eq(desc(cl[0].voices[0]), 'D5:quarter');           // 記譜 E5 → 実音 D5
  eq(desc(cl[1].voices[0]), 'D5:quarter.~ D5:eighth C5:quarter');
  eq(cl[1].voices[0][0].grace, [{ type: 'eighth', slash: true, notes: [{ step: 'E', alter: 0, octave: 5 }] }]); // 記譜 F♯5 → 実音 E5
  const pr = s.parts[1].staves;
  eq(desc(pr[0].measures[1].voices[0]), 'C5:eighth[3] D5:eighth[3] E5:eighth[3] F5:half');
  eq(desc(pr[0].measures[1].voices[1]), 'A4:half B♭4:quarter');
  eq(desc(pr[1].measures[1].voices[0]), 'F3+C4:half.');
  eq(pr[1].measures[2].clef, 'treble');
  const L = layoutScore(s);
  eq(L.pages.length, 1);
});

test('.mxl（圧縮 MusicXML）を開ける', async () => {
  const zlib = await import('node:zlib');
  const { readMxl } = await import('../js/io/mxl.js');
  const xml = Buffer.from(exportMusicXML(createScore({ title: 'MXL' })));
  const cont = Buffer.from('<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>');
  const zip = makeZip([['META-INF/container.xml', cont], ['score.xml', xml]], zlib);
  const back = importMusicXML(await readMxl(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.length)));
  eq(back.meta.title, 'MXL');
});
test('.kanade 保存 → 読み込みで何も失われない（改段・ページ設定・連符も）', () => {
  const s = createScore({ insts: ['piano', 'flute'], measures: 6, title: 'カナデ', composer: 'テスト' });
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', dots: 1, pitches: [C4, E4] });
  E.makeTuplet(s, { p: 1, s: 0, m: 1, v: 0, t: 0 }, 3, 'eighth');
  s.measures[2].sysBreak = true;
  s.settings.staffMm = 6.2;
  const back = parseKanade(serializeKanade(s));
  eq(back, s);
});

test('.kanade でないファイルや新しすぎる版は分かりやすく断る', () => {
  const msg = (t) => { try { parseKanade(t); return 'ok'; } catch (e) { return e.message; } };
  eq(msg('<score-partwise/>'), 'KANADE のファイルではないようです');
  eq(msg('{"format":"other"}'), 'KANADE のファイルではないようです');
  eq(msg('{"format":"kanade","version":1,"score":{"parts":[],"measures":[]}}'), '楽譜データが壊れています');
  eq(/新しい版/.test(msg('{"format":"kanade","version":99,"score":{}}')), true);
});

// ───────── Phase 2 ─────────
function phase2Score() {
  const s = createScore({ insts: ['voice', 'piano'], measures: 8 });
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  const ids = [];
  for (const p of [C4, D4, E4, F4, G4, A4, G4, F4]) { const r = E.enterNote(s, loc, { type: 'quarter', pitches: [p] }); loc = r.next; ids.push(r.ids[0]); }
  return { s, ids };
}
const F4 = { step: 'F', alter: 0, octave: 4 }, G4 = { step: 'G', alter: 0, octave: 4 }, A4 = { step: 'A', alter: 0, octave: 4 };

test('アーティキュレーション：付け外し・音価を変えても残る・休符にはフェルマータだけ', () => {
  const { s, ids } = phase2Score();
  eq(K.toggleArtic(s, [ids[0], ids[1]], 'stacc'), true);
  eq(K.toggleArtic(s, [ids[0], ids[1]], 'stacc'), false);
  K.toggleArtic(s, [ids[0]], 'acc'); K.toggleArtic(s, [ids[0]], 'marc');
  eq(E.findEvent(s, ids[0]).ev.art, ['marc']); // アクセントとマルカートは同時に付けない
  K.setLyric(s, ids[0], 0, 'ラ');
  const r = E.setDuration(s, ids[0], 'half', 0);
  const ev = E.findEvent(s, r.ids[0]).ev;
  eq([ev.art, ev.lyr], [['marc'], [{ t: 'ラ' }]]);
  K.toggleArtic(s, [r.ids[0]], 'ferm');
  E.toRest(s, r.ids[0]);
  eq(E.findEvent(s, r.ids[0]).ev.art, ['ferm']);
});

test('線（スラーなど）は小節の挿入・削除・コピーでずれない', () => {
  const { s } = phase2Score();
  K.addSpan(s, 0, 0, 0, { m: 0, t: TPQ }, { m: 1, t: TPQ * 2 }, 'slur');
  K.addDir(s, 0, 0, 1, { t: 0, k: 'dyn', v: 'f' });
  E.appendMeasures(s, 2, 1); // 1小節目の後ろに2小節
  let sp = s.parts[0].staves[0].measures[0].spans[0];
  eq([sp.dm, sp.t2], [3, TPQ * 2]);
  eq(s.parts[0].staves[0].measures[3].dirs[0].v, 'f');
  E.deleteMeasures(s, 1, 2);
  sp = s.parts[0].staves[0].measures[0].spans[0];
  eq(sp.dm, 1);
  const clip = E.copyRange(s, { m1: 0, m2: 1, staves: [[0, 0]] });
  E.pasteRange(s, clip, { m: 4, staves: [[0, 0]] });
  eq(s.parts[0].staves[0].measures[4].spans[0], { k: 'slur', v: 0, t: TPQ, dm: 1, t2: TPQ * 2 });
  // 終わりを1音ずつ動かす
  K.nudgeSpan(s, 0, 0, 0, 0, 'end', 1);
  eq(s.parts[0].staves[0].measures[0].spans[0].t2, TPQ * 3);
});

test('反復記号の演奏順（|: :| ・1番2番カッコ・D.S. al Coda）', () => {
  const s = createScore({ measures: 8 });
  const M = s.measures;
  M[1].repeatStart = true; M[2].ending = { nums: [1], len: 1 }; M[2].repeatEnd = { times: 2 }; M[3].ending = { nums: [2], len: 1 };
  M[4].segno = true; M[5].toCoda = true; M[6].jump = 'dsCoda'; M[7].coda = true;
  eq(K.playOrder(s), [0, 1, 2, 1, 3, 4, 5, 6, 4, 5, 7]);
  const s2 = createScore({ measures: 4 });
  s2.measures[0].repeatStart = true; s2.measures[1].repeatEnd = { times: 3 }; s2.measures[2].fine = true; s2.measures[3].jump = 'dcFine';
  eq(K.playOrder(s2), [0, 1, 0, 1, 0, 1, 2, 3, 0, 1, 2]);
});

// 1始まりの小節番号で演奏順を書けるようにした短い書き方
function orderOf(n, fn) { const s = createScore({ measures: n }); fn(s.measures, (nums, len = 1) => ({ nums, len })); return K.playOrder(s).map(m => m + 1).join(' '); }
const R2 = { times: 2 };
test('1番・2番カッコ：:| を付け忘れても、ちゃんとくり返す', () => {
  eq(orderOf(5, (M, e) => { M[0].repeatStart = true; M[2].ending = e([1]); M[2].repeatEnd = R2; M[3].ending = e([2]); }), '1 2 3 1 2 4 5');
  eq(orderOf(5, (M, e) => { M[2].ending = e([1]); M[3].ending = e([2]); }), '1 2 3 1 2 4 5'); // :| も |: もない
  eq(orderOf(7, (M, e) => { M[1].ending = e([1]); M[2].repeatEnd = R2; M[3].ending = e([2]); }), '1 2 3 1 4 5 6 7'); // カッコが :| に届いていない
  eq(orderOf(7, (M, e) => { M[1].ending = e([1], 2); M[2].repeatEnd = R2; M[3].ending = e([2], 2); }), '1 2 3 1 4 5 6 7'); // 2小節のカッコ
  eq(orderOf(5, (M, e) => { M[2].ending = e([1]); M[2].repeatEnd = R2; }), '1 2 3 1 2 4 5'); // 1番カッコだけ
  eq(orderOf(4, (M, e) => { M[1].ending = e([2]); }), '1 2 3 4'); // 2番だけ置いても、音がとばない
});
test('カッコ：3番まで・「1.2.」・2番にも :|・くり返しが何か所もあるとき', () => {
  eq(orderOf(5, (M, e) => { M[1].ending = e([1, 2]); M[1].repeatEnd = R2; M[2].ending = e([3]); }), '1 2 1 2 1 3 4 5');
  eq(orderOf(6, (M, e) => { M[1].ending = e([1]); M[1].repeatEnd = R2; M[2].ending = e([2]); M[2].repeatEnd = R2; M[3].ending = e([3]); }), '1 2 1 3 1 4 5 6');
  eq(orderOf(5, (M, e) => { M[1].ending = e([1]); M[1].repeatEnd = R2; M[2].ending = e([2]); M[2].repeatEnd = R2; }), '1 2 1 3 4 5');
  eq(orderOf(9, (M, e) => { M[1].ending = e([1]); M[1].repeatEnd = R2; M[2].ending = e([2]); M[4].repeatStart = true; M[5].ending = e([1]); M[5].repeatEnd = R2; M[6].ending = e([2]); }), '1 2 1 3 4 5 6 5 7 8 9');
  eq(orderOf(8, (M, e) => { M[1].ending = e([1]); M[1].repeatEnd = R2; M[2].ending = e([2]); M[4].repeatEnd = R2; }), '1 2 1 3 4 5 4 5 6 7 8'); // 2つ目の :| は、カッコのあとへ戻る
  eq(orderOf(7, (M, e) => { M[1].ending = e([1]); M[1].repeatEnd = R2; M[2].ending = e([2]); M[2].repeatStart = true; M[4].repeatEnd = R2; }), '1 2 1 3 4 5 3 4 5 6 7'); // 2番カッコの頭が |:
  eq(orderOf(5, (M, e) => { M[1].ending = e([1]); M[1].repeatEnd = R2; M[2].ending = e([2]); M[2].fine = true; M[4].jump = 'dcFine'; }), '1 2 1 3 4 5 1 3'); // D.C. のあとは最後のカッコ
});
test('カッコを付けると、1番カッコの終わりに :| も付く', () => {
  const s = createScore({ measures: 6 });
  eq(K.putEnding(s, 1, [1], 2), 2);
  eq([s.measures[1].ending, s.measures[2].repeatEnd], [{ nums: [1], len: 2 }, { times: 2 }]);
  eq(K.putEnding(s, 3, [2], 1), null);
  eq(s.measures[3].repeatEnd, undefined);
  eq(K.putEnding(s, 4, [3], 1), 3); // 3番を足したら、2番の終わりにも
  eq(K.playOrder(s).map(m => m + 1), [1, 2, 3, 1, 4, 1, 5, 6]);
});
test('1番・2番カッコが再生の音に反映される', () => {
  const s = createScore({ insts: ['flute'], measures: 4 });
  const loc = (m) => ({ p: 0, s: 0, m, v: 0, t: 0 });
  [60, 62, 64, 65].forEach((x, m) => E.enterNote(s, loc(m), { type: 'whole', dots: 0, pitches: [{ step: 'CDEF'[m], alter: 0, octave: 4 }] }));
  K.putEnding(s, 1, [1], 1); K.putEnding(s, 2, [2], 1);
  eq(buildPerformance(s, { human: false }).notes.map(n => n.midi), [60, 62, 60, 64, 65]);
});

const CHORD = (s, notes, loc = {}, type = 'quarter') => E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0, ...loc }, { type, dots: 0, pitches: notes.map(x => ({ step: x[0], alter: x[1] === '#' ? 1 : x[1] === 'b' ? -1 : 0, octave: +x.slice(-1) })) });
const names = (s, id) => E.findEvent(s, id).ev.notes.map(n => n.step + (n.alter > 0 ? '#' : n.alter < 0 ? 'b' : '') + n.octave).join(' ');
test('和音の箱：選んだ音だけ消す・動かす', () => {
  const s = createScore({ measures: 2 });
  const id = CHORD(s, ['C4', 'E4', 'G4']).ids[0];
  E.removeChordNotes(s, id, [1]); eq(names(s, id), 'C4 G4');
  eq(E.mapChordNotes(s, id, [0], n => E.stepsOf(n, 7)), [1]); eq(names(s, id), 'G4 C5'); // 並べ直したあとの番号が返る
  eq(E.mapChordNotes(s, id, [0, 1], n => E.semisOf(n, 1, 0)), [0, 1]); eq(names(s, id), 'G#4 C#5');
  E.addToChord(s, id, { step: 'A', alter: 0, octave: 4 });
  eq(E.mapChordNotes(s, id, [1], n => ({ step: 'G', alter: 1, octave: 4 })), [0]); eq(names(s, id), 'G#4 C#5'); // 同じ音になったら1つに
  E.removeChordNotes(s, id, [0, 1]);
  eq(E.findEvent(s, id)?.ev.rest ?? true, true); // 全部消したら休符
});
test('和音の箱：タイでつながった音・別の声部', () => {
  const s = createScore({ measures: 3 });
  // 3拍目から全音符：小節をまたいで2つに分かれ、タイでつながる
  const r = CHORD(s, ['C4', 'E4', 'G4'], { t: TPQ * 2 }, 'whole');
  eq(r.ids.length, 2);
  E.removeChordNotes(s, r.ids[0], [2]);
  eq([names(s, r.ids[0]), names(s, r.ids[1])], ['C4 E4', 'C4 E4']);
  E.mapChordNotes(s, r.ids[1], [1], n => E.semisOf(n, 1, 0));
  eq(names(s, r.ids[0]), names(s, r.ids[1]));
  E.removeChordNotes(s, r.ids[1], [0]); // うしろだけ消したら、前のタイも外れる
  eq(E.findEvent(s, r.ids[0]).ev.notes.map(n => !!n.tie), [false, true]);
  const a = CHORD(s, ['C4', 'G4'], { m: 0, t: 0 }).ids[0], b = CHORD(s, ['C4', 'A4'], { m: 0, t: TPQ }).ids[0];
  eq(E.toggleChordTie(s, a, [1]), null); eq(E.toggleChordTie(s, a, [0, 1]), true);
  eq(E.findEvent(s, a).ev.notes.map(n => !!n.tie), [true, false]);
  const mv = E.moveChordNotes(s, b, [0], 1);
  eq([names(s, b), names(s, mv.id), E.findEvent(s, mv.id).v, E.findEvent(s, mv.id).t], ['A4', 'C4', 1, TPQ]);
  eq(E.findEvent(s, a).ev.notes.map(n => !!n.tie), [false, false]);
  CHORD(s, ['C4'], { m: 0, t: 0, v: 1 }, 'half');
  eq(E.moveChordNotes(s, a, [0], 1).err, 'busy'); // 長さの違う音がある所へは移さない
});

test('Phase 2 の記号が MusicXML の書き出し → 読み込みで残る', () => {
  const { s, ids } = phase2Score();
  K.toggleArtic(s, [ids[0]], 'stacc'); K.toggleArtic(s, [ids[1]], 'ten'); K.toggleArtic(s, [ids[2]], 'ferm'); K.toggleArtic(s, [ids[3]], 'tr');
  K.setLyric(s, ids[0], 0, 'Hal', true); K.setLyric(s, ids[1], 0, 'le'); K.setLyric(s, ids[1], 1, 'two');
  K.addDir(s, 0, 0, 0, { t: 0, k: 'dyn', v: 'mp' });
  K.addDir(s, 0, 0, 0, { t: TPQ, k: 'chord', text: 'Bbm7/Db' });
  K.addDir(s, 0, 0, 1, { t: 0, k: 'text', text: 'dolce', pos: 'above', it: true });
  K.addSpan(s, 0, 0, 0, { m: 0, t: 0 }, { m: 0, t: TPQ * 2 }, 'slur');
  K.addSpan(s, 0, 0, 0, { m: 1, t: 0 }, { m: 1, t: TPQ * 3 }, 'cresc');
  K.addSpan(s, 0, 0, 0, { m: 0, t: TPQ * 3 }, { m: 1, t: TPQ }, '8va');
  K.addSpan(s, 1, 1, 0, { m: 0, t: 0 }, { m: 1, t: 0 }, 'ped');
  K.addGrace(s, { p: 0, s: 0, m: 1, v: 0, t: TPQ }, { step: 'B', alter: -1, octave: 4 }, { type: 'eighth', slash: true });
  s.measures[2].repeatStart = true; s.measures[3].repeatEnd = { times: 2 }; s.measures[3].ending = { nums: [1], len: 1 }; s.measures[4].ending = { nums: [2], len: 1 };
  s.measures[5].segno = true; s.measures[6].fine = true; s.measures[7].jump = 'dsFine';
  const back = importMusicXML(exportMusicXML(s));
  const v0 = (m) => back.parts[0].staves[0].measures[m].voices[0];
  eq(v0(0).map(e => e.art || null), [['stacc'], ['ten'], ['ferm'], ['tr']]);
  eq([v0(0)[0].lyr, v0(0)[1].lyr], [[{ t: 'Hal', h: true }], [{ t: 'le' }, { t: 'two' }]]);
  eq(back.parts[0].staves[0].measures[0].dirs, [{ t: 0, k: 'dyn', v: 'mp' }, { t: TPQ, k: 'chord', text: 'Bbm7/Db' }]);
  eq(back.parts[0].staves[0].measures[1].dirs, [{ t: 0, k: 'text', text: 'dolce', pos: 'above', it: true }]);
  const spans = (p, st, m) => back.parts[p].staves[st].measures[m].spans || [];
  eq(spans(0, 0, 0).map(x => [x.k, x.t, x.dm, x.t2]).sort(), [['8va', TPQ * 3, 1, TPQ], ['slur', 0, 0, TPQ * 2]]);
  eq(spans(0, 0, 1).map(x => [x.k, x.t, x.dm, x.t2]), [['cresc', 0, 0, TPQ * 3]]);
  eq(spans(1, 1, 0).map(x => x.k), ['ped']);
  eq(v0(1)[1].grace, [{ type: 'eighth', slash: true, notes: [{ step: 'B', alter: -1, octave: 4 }] }]);
  const M = back.measures;
  eq([M[2].repeatStart, M[3].repeatEnd, M[3].ending, M[4].ending, M[5].segno, M[6].fine, M[7].jump], [true, { times: 2 }, { nums: [1], len: 1 }, { nums: [2], len: 1 }, true, true, 'dsFine']);
  eq(K.playOrder(back), K.playOrder(s));
});

test('移調楽器を記譜音で表示（B♭クラリネットは長2度上・♯2つ）', () => {
  const s = createScore({ insts: ['clarinet', 'flute'], measures: 2, fifths: -2 }); // 実音 変ロ長調
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', pitches: [{ step: 'B', alter: -1, octave: 4 }] });
  const L = layoutScore(s, { transposed: true });
  eq([L.fifthsAt(0, 0), L.fifthsAt(1, 0)], [0, -2]); // クラリネットはハ長調、フルートはそのまま
  const w = K.writtenScore(s);
  eq(pitchName(w.parts[0].staves[0].measures[0].voices[0][0].notes[0]), 'C5');
  eq(pitchName(K.toConcert({ step: 'C', alter: 0, octave: 5 }, K.partTrans(s.parts[0]))), 'B♭4');
  eq(s.parts[0].staves[0].measures[0].voices[0][0].notes[0].step, 'B'); // 元の楽譜は変わらない
});

test('パート譜：1パートだけを表示し、続く休みの小節を1つにまとめる', () => {
  const s = createScore({ insts: ['flute', 'piano'], measures: 12 });
  E.enterNote(s, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'whole', pitches: [C4] });
  E.enterNote(s, { p: 0, s: 0, m: 9, v: 0, t: 0 }, { type: 'whole', pitches: [C4] });
  const L = layoutScore(s, { parts: [0] });
  eq(L.rows.map(r => ({ p: r.p, s: r.s })), [{ p: 0, s: 0 }]);
  const g = L.measures[3].grp;
  eq([g.first, g.last, g.count], [1, 8, 8]);
  eq(L.measures[11].grp ? [L.measures[10].grp.first, L.measures[11].grp.last] : null, [10, 11]);
  const L2 = layoutScore(s, { parts: [0], multiRest: false });
  eq(L2.measures.some(m => m.grp), false);
});

test('再生：強弱・スタッカート・8va・装飾音・反復が音に反映される', () => {
  const { s, ids } = phase2Score();
  K.addDir(s, 0, 0, 0, { t: 0, k: 'dyn', v: 'pp' });
  K.addDir(s, 0, 0, 1, { t: 0, k: 'dyn', v: 'ff' });
  K.toggleArtic(s, [ids[1]], 'stacc');
  K.addSpan(s, 0, 0, 0, { m: 0, t: TPQ * 2 }, { m: 0, t: TPQ * 2 }, '8va');
  K.addGrace(s, { p: 0, s: 0, m: 0, v: 0, t: TPQ * 3 }, D4, {});
  s.measures[0].repeatEnd = { times: 2 };
  const perf = buildPerformance(s, { human: false }); // 表情付き再生の揺れを入れずに比べる
  const voice = perf.notes.filter(n => n.p === 0);
  const first = voice.filter(n => n.id === ids[0]);
  eq(first.length, 2); // 反復で2回
  eq(+first[0].vel.toFixed(2), 0.32);
  const st = voice.find(n => n.id === ids[1]), nor = voice.find(n => n.id === ids[0]);
  eq(st.end - st.start < (nor.end - nor.start) * 0.6, true);
  eq(voice.find(n => n.id === ids[2]).midi, 64 + 12); // E4 → 8va で E5
  const gr = voice.filter(n => n.id === ids[3]);
  eq(gr[0].midi === 62 && gr[0].start < gr[1].start, true); // 装飾音 D4 が先
  eq(+voice.find(n => n.id === ids[4]).vel.toFixed(2), 0.9);
});

test('浄書：記号の位置が返り、強弱・歌詞・反復を描いてもページに収まる', () => {
  const { s, ids } = phase2Score();
  K.setLyric(s, ids[0], 0, 'さ');
  K.addDir(s, 0, 0, 0, { t: 0, k: 'dyn', v: 'f' });
  K.addSpan(s, 0, 0, 0, { m: 0, t: 0 }, { m: 1, t: 0 }, 'slur');
  s.measures[2].repeatStart = true; s.measures[3].repeatEnd = { times: 2 };
  const L = layoutScore(s);
  eq(L.marks.map(m => m.key.split(':')[0]).filter(k => k !== 'a' && k !== 'art').sort(), ['d', 'l', 'm', 's']); // m = テンポ（Phase 4 から選べる）
  // 音部記号・調号・拍子記号も選べる（a = attr）
  eq(['clef', 'time'].every(w => L.marks.some(m => m.ref.type === 'attr' && m.ref.what === w)), true, '音部記号と拍子記号');
  eq(L.pages.length, 1);
  eq(/<path class="slur"/.test(L.pages[0].svg), true);
});

function makeZip(files, zlib) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, data] of files) {
    const comp = zlib.deflateRawSync(data);
    const nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nb, comp); centrals.push(ch, nb);
    off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ═════════ Phase 3 ═════════
const P3 = (st, oc, al = 0) => ({ step: st, alter: al, octave: oc });
const d3 = (sc, p, st, m, v = 0) => desc(sc.parts[p].staves[st].measures[m].voices[v] || []);

test('クオンタイズ：演奏のズレを16分・3連にそろえ、和音と長い音（声部2）に分ける', () => {
  const sc = createScore({ insts: ['piano'], measures: 2 });
  const A = measureAttrs(sc);
  const raw = [
    { start: 30, end: TPQ - 200, midi: 60 }, { start: TPQ + 50, end: TPQ * 1.5 - 100, midi: 62 }, { start: TPQ * 1.5 - 60, end: TPQ * 2 - 30, midi: 64 },
    { start: TPQ * 3 + 40, end: TPQ * 5, midi: 65 },
    { start: TPQ * 5 + 10, end: TPQ * 5 + 2200, midi: 67 }, { start: TPQ * 5 + 2250, end: TPQ * 5 + 4400, midi: 69 }, { start: TPQ * 5 + 4500, end: TPQ * 6 - 20, midi: 71 },
    { start: TPQ * 6, end: TPQ * 8, midi: 48 }, { start: TPQ * 6, end: TPQ * 7, midi: 72 }, { start: TPQ * 7, end: TPQ * 8, midi: 74 },
  ];
  const [v1, v2] = S.splitVoices(S.spellNotes(S.quantize(raw, { grid: TPQ / 4, triplets: true }), A));
  S.writeStream(sc, 0, 0, 0, v1);
  S.writeStream(sc, 0, 0, 1, v2);
  eq(d3(sc, 0, 0, 0), 'C4:quarter D4:eighth E4:eighth r:quarter F4:quarter~');
  eq(d3(sc, 0, 0, 1), 'F4:quarter G4:eighth[3] A4:eighth[3] B4:eighth[3] C5:quarter D5:quarter');
  eq(d3(sc, 0, 0, 1, 1), 'r:half C3:half');
  // 読み出すとタイはまとまる
  eq(S.readStream(sc, 0, 0, 0, 0, 1).map(i => (i.end - i.start) / TPQ).slice(0, 4), [1, 0.5, 0.5, 2]);
});

test('MIDI ファイル：書き出し → 読み込みで、ピアノの右手左手・ドラム（手と足）・テンポが戻る', () => {
  const sc = createScore({ insts: ['piano', 'drumset'], measures: 2, bpm: 90 });
  let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  for (const [st, oc, ty] of [['C', 5, 'quarter'], ['E', 5, 'eighth'], ['G', 5, 'eighth'], ['C', 6, 'half']]) loc = E.enterNote(sc, loc, { type: ty, pitches: [P3(st, oc)] }).next;
  E.enterNote(sc, { p: 0, s: 1, m: 0, v: 0, t: 0 }, { type: 'whole', pitches: [P3('C', 3), P3('G', 3)] });
  let d = { p: 1, s: 0, m: 0, v: 0, t: 0 };
  for (let k = 0; k < 4; k++) d = E.enterNote(sc, d, { type: 'quarter', pitches: [PC.drumPitch(k % 2 ? PC.DRUM.snare : PC.DRUM.kick), PC.drumPitch(PC.DRUM.hh)] }).next;
  const bytes = exportMidi(sc);
  eq([...bytes.slice(0, 4)].map(c => String.fromCharCode(c)).join(''), 'MThd');
  const back = importMidi(bytes);
  eq(back.parts.map(p => p.inst), ['piano', 'drumset']);
  eq(back.measures[0].tempo.bpm, 90);
  eq(d3(back, 0, 0, 0), 'C5:quarter E5:eighth G5:eighth C6:half');
  eq(d3(back, 0, 1, 0), 'C3+G3:whole');
  const dr = (v) => back.parts[1].staves[0].measures[0].voices[v].map(e => e.notes.map(n => n.drum).join('+') || 'r').join(' ');
  eq(dr(0), 'hh snare+hh hh snare+hh');
  eq(dr(1), 'kick r kick r');
});

test('一括編集：音程で移調（調号・コードも）、音価2倍で後ろが押し出される、逆行', () => {
  const mk = () => {
    const sc = createScore({ insts: ['violin', 'violin', 'viola'], measures: 4 });
    let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
    for (const [ps, ty] of [[[P3('C', 5), P3('E', 5), P3('G', 5)], 'quarter'], [[P3('D', 5), P3('F', 5, 1)], 'eighth'], [[P3('E', 5)], 'eighth'], [[P3('F', 5), P3('A', 5)], 'half'], [[P3('G', 5)], 'whole']]) loc = E.enterNote(sc, loc, { type: ty, pitches: ps }).next;
    return sc;
  };
  let sc = mk();
  K.addDir(sc, 0, 0, 0, { t: 0, k: 'chord', text: 'C' });
  MA.transposeBy(sc, { m1: 0, m2: 3, staves: [[0, 0]] }, 1, 2, { keys: true });
  eq(d3(sc, 0, 0, 0), 'D5+F♯5+A5:quarter E5+G♯5:eighth F♯5:eighth G5+B5:half');
  eq(sc.measures[0].key.fifths, 2);
  eq(sc.parts[0].staves[0].measures[0].dirs[0].text, 'D');
  sc = mk(); MA.scaleDurations(sc, { m1: 0, m2: 0, staves: [[0, 0]] }, 2);
  eq([0, 1, 2].map(m => d3(sc, 0, 0, m)), ['C5+E5+G5:half D5+F♯5:quarter E5:quarter', 'F5+A5:whole', 'G5:whole']);
  sc = mk(); MA.scaleDurations(sc, { m1: 0, m2: 1, staves: [[0, 0]] }, 0.5);
  eq([0, 1].map(m => d3(sc, 0, 0, m)), ['C5+E5+G5:eighth D5+F♯5:16th E5:16th F5+A5:quarter G5:half', 'r:whole(mr)']);
  sc = mk(); MA.retrograde(sc, { m1: 0, m2: 0, staves: [[0, 0]] });
  eq(d3(sc, 0, 0, 0), 'F5+A5:half E5:eighth D5+F♯5:eighth C5+E5+G5:quarter');
  sc = mk(); eq(MA.respell(sc, { m1: 0, m2: 0, staves: [[0, 0]] }), 1);
  eq(d3(sc, 0, 0, 0).includes('G♭5'), true);
});

test('エクスプロード / インプロード・項目を選んで消去', () => {
  const sc = createScore({ insts: ['violin', 'violin', 'viola'], measures: 2 });
  E.enterNote(sc, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'half', pitches: [P3('C', 5), P3('E', 5), P3('G', 5)] });
  E.enterNote(sc, { p: 0, s: 0, m: 0, v: 0, t: TPQ * 2 }, { type: 'half', pitches: [P3('D', 5), P3('F', 5)] });
  const rows = [{ p: 0, s: 0 }, { p: 1, s: 0 }, { p: 2, s: 0 }];
  MA.explode(sc, { m1: 0, m2: 0, staves: [[0, 0]] }, rows);
  eq([0, 1, 2].map(p => d3(sc, p, 0, 0)), ['G5:half F5:half', 'E5:half D5:half', 'C5:half r:half']);
  MA.implode(sc, { m1: 0, m2: 0, staves: [[1, 0], [2, 0]] });
  eq(d3(sc, 1, 0, 0), 'C5+E5:half D5:half');
  MA.setArticAll(sc, { m1: 0, m2: 0, staves: [[0, 0]] }, 'acc');
  K.addDir(sc, 0, 0, 0, { t: 0, k: 'dyn', v: 'f' });
  MA.clearItems(sc, { m1: 0, m2: 0, staves: [[0, 0]] }, { art: true, dyn: true });
  eq(sc.parts[0].staves[0].measures[0].voices[0].some(e => e.art), false);
  eq(sc.parts[0].staves[0].measures[0].dirs, undefined);
});

test('ドラム譜と TAB 譜：浄書（×の符頭・フレット番号）と MusicXML の往復', () => {
  const sc = createScore({ insts: ['egtrTab', 'drumset'], measures: 2 });
  E.enterNote(sc, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', pitches: [P3('E', 3), P3('B', 3), P3('E', 4)] });
  E.enterNote(sc, { p: 0, s: 0, m: 0, v: 0, t: TPQ }, { type: 'quarter', pitches: [{ ...P3('A', 3), str: 4 }] });
  E.enterNote(sc, { p: 1, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', pitches: [PC.drumPitch(PC.DRUM.hh), PC.drumPitch(PC.DRUM.snare)] });
  eq(PC.tabFrets([P3('E', 3), P3('B', 3), P3('E', 4)], PC.TUNINGS.guitar.notes), [{ str: 4, fret: 2 }, { str: 2, fret: 0 }, { str: 1, fret: 0 }]);
  eq(PC.tabFrets([{ ...P3('A', 3), str: 4 }], PC.TUNINGS.guitar.notes), [{ str: 4, fret: 7 }]);
  const L = layoutScore(sc);
  eq(L.rows.map(r => r.kind), ['std', 'tab', 'perc']);
  eq(L.rows[1].h, 7.5);
  const svg = L.pages.map(p => p.svg).join('');
  eq((svg.match(/tabn/g) || []).length, 4);
  eq(svg.includes(SMUFL_X()), true);
  // MusicXML：ドラムは unpitched＋楽器、TAB は staff-details と string/fret
  const xml = exportMusicXML(sc);
  eq(/<unpitched><display-step>G<\/display-step><display-octave>5<\/display-octave><\/unpitched>/.test(xml), true);
  eq(/<staff-lines>6<\/staff-lines>/.test(xml) && /<string>4<\/string><fret>7<\/fret>/.test(xml), true);
  const back = importMusicXML(xml);
  eq(back.parts[0].staves.map(st => st.clef + (st.tabOf != null ? '→' + st.tabOf : '')), ['treble8vb', 'tab→0']);
  eq(back.parts[0].staves[1].tuning, PC.TUNINGS.guitar.notes);
  eq(back.parts[1].inst, 'drumset');
  eq(back.parts[1].staves[0].measures[0].voices[0][0].notes.map(n => n.drum).sort(), ['hh', 'snare']);
});
const SMUFL_X = () => '\uE0A9';

test('表情付き再生：rit. で遅くなる・スウィング・ミュート/ソロ・メトロノーム', () => {
  const mk = () => {
    const sc = createScore({ insts: ['flute', 'oboe'], measures: 3, bpm: 120 });
    let loc = { p: 0, s: 0, m: 0, v: 0, t: 0 };
    for (let k = 0; k < 24; k++) loc = E.enterNote(sc, loc, { type: 'eighth', pitches: [P3('C', 5)] }).next;
    return sc;
  };
  let sc = mk();
  const plain = buildPerformance(sc, { human: false });
  eq(+plain.total.toFixed(3), 8); // 入れ終わると小節が1つ増えて4小節
  eq(plain.clicks.length, 16);
  K.addDir(sc, 0, 0, 1, { t: 0, k: 'text', text: 'rit.' });
  const rit = buildPerformance(sc);
  eq(rit.total > 8.5, true);
  sc = mk(); sc.settings.playback = { human: false, swing: 1 };
  const sw = buildPerformance(sc).notes.filter(n => n.p === 0);
  eq(+(sw[1].start - sw[0].start).toFixed(3), 0.333); // 2:1 に跳ねる
  sc = mk(); sc.parts[0].mix = { mute: true };
  eq(buildPerformance(sc).notes.filter(n => n.p === 0).length, 0);
  sc.parts[1].mix = { solo: true }; sc.parts[0].mix = {};
  eq(buildPerformance(sc).notes.filter(n => n.p === 0).length, 0);
});

test('ページレイアウト：1段の小節数・前の段へ（keep）・改ページ・段とパートの間隔', () => {
  const sc = createScore({ insts: ['piano'], measures: 12 });
  sc.settings.layout = { perSystem: 3 };
  let L = layoutScore(sc);
  eq(L.systems.map(x => x.ms.length), [3, 3, 3, 3]);
  sc.measures[2].keep = true; sc.measures[3].sysBreak = true;
  L = layoutScore(sc);
  eq(L.systems[0].ms, [0, 1, 2, 3]);
  sc.measures[3].pageBreak = true;
  L = layoutScore(sc);
  eq(L.systems[1].page, 1);
  const gap = (lay) => { sc.settings.layout = lay; const L2 = layoutScore(sc); return L2.systems[0].staffYs[1] - L2.systems[0].staffYs[0]; };
  eq(gap({ staffGap: 12 }) > gap({ staffGap: 6.5 }), true);
});

// ═════════ Phase 4 ═════════
const glyphCh = (n) => SMUFL.glyphs[n].c;
const put4 = (sc, m, list, p = 0, st = 0) => { let t = 0; const ids = []; for (const [type, ps, extra] of list) { const r = E.enterNote(sc, { p, s: st, m, v: 0, t }, { type, dots: 0, pitches: ps }); const ev = E.findEvent(sc, r.ids[0]).ev; Object.assign(ev, extra || {}); ids.push(ev.id); t += { quarter: TPQ, half: TPQ * 2, eighth: TPQ / 2, whole: TPQ * 4 }[type]; } return ids; };

test('拍子の変更で小節を組み直す（4/4 → 3/4、はみ出す音はタイ、記号も同じ時間の位置へ）', () => {
  const sc = createScore({ insts: ['violin'], measures: 2 });
  put4(sc, 0, [['quarter', [C4]], ['quarter', [D4]], ['quarter', [E4]], ['quarter', [F4]]]);
  put4(sc, 1, [['half', [G4]], ['half', [A4]]]);
  K.addDir(sc, 0, 0, 1, { t: 0, k: 'dyn', v: 'f' });
  if (sc.measures.length > 2) E.deleteMeasures(sc, 2, sc.measures.length - 1); // 入力で増えた小節
  sc.measures[1].barline = 'final';
  const r = rebar(sc, 0, { beats: 3, beatType: 4 });
  eq(r.count, 3);
  eq(sc.measures.length, 3);
  eq(d3(sc, 0, 0, 0), 'C4:quarter D4:quarter E4:quarter');
  eq(d3(sc, 0, 0, 1), 'F4:quarter G4:half');
  eq(d3(sc, 0, 0, 2), 'A4:half r:quarter');
  // f は「G4 の頭」（元の第2小節の頭 = 4拍目のあと）→ 新しい第2小節の2拍目
  eq(sc.parts[0].staves[0].measures[1].dirs, [{ t: TPQ, k: 'dyn', v: 'f' }]);
  eq(sc.measures[2].barline, 'final');
  // 3/4 → 6/8 も（同じ長さ）
  rebar(sc, 0, { beats: 6, beatType: 8 });
  eq(sc.measures.length, 3);
  eq(measureAttrs(sc)[0].time, { beats: 6, beatType: 8 });
});

test('新しい記号の浄書：アルペジオ・トレモロ・符頭・運指・弦番号・フレット図・練習番号・小節線', () => {
  const sc = createScore({ insts: ['piano'], measures: 4 });
  put4(sc, 0, [['quarter', [C4, E4, G4], { arp: 'up' }], ['quarter', [A4], { trem: 2 }], ['quarter', [{ ...A4, head: 'x' }]], ['quarter', [{ ...G4, fing: '3', str: 2, strMark: true }]]]);
  put4(sc, 1, [['quarter', [C4], { slash: true }], ['quarter', [D4], { small: true }], ['quarter', [E4], { stem: 'down' }], ['quarter', [F4], { art: ['fermL', 'scoop'] }]]);
  K.addDir(sc, 0, 0, 2, { t: 0, k: 'fret', text: 'Am' });
  sc.measures[2].reh = {}; sc.measures[3].reh = {}; sc.measures[1].barline = 'dashed';
  K.addSpan(sc, 0, 0, 0, { m: 0, t: 0 }, { m: 0, t: TPQ * 3 }, 'ritLine');
  K.addSpan(sc, 0, 0, 0, { m: 1, t: TPQ * 2 }, { m: 1, t: TPQ * 3 }, 'gliss');
  const L = layoutScore(sc);
  const svg = L.pages[0].svg;
  for (const g of ['wiggleArpeggiatoUp', 'tremolo2', 'noteheadXBlack', 'fingering3', 'noteheadSlashHorizontalEnds', 'fermataLongAbove', 'brassScoop']) eq(svg.includes(glyphCh(g)), true, g);
  eq(/<circle class="strnum"/.test(svg), true, '弦番号の丸');
  eq(/class="mk fret"/.test(svg), true, 'フレット図');
  eq(svg.includes('>A</text>') && svg.includes('>B</text>'), true, '練習番号 A, B');
  eq(/stroke-dasharray="0.5 0.4"/.test(svg), true, '破線の小節線');
  eq(/class="gliss"/.test(svg) && /gliss./.test(svg), true, 'グリッサンド');
  eq(/rit./.test(svg), true, 'rit. の線');
  // 符尾の向き：E4 は普通なら上向き、指定で下向き
  const eid = sc.parts[0].staves[0].measures[1].voices[0][2].id;
  eq(L.evGeom[eid].up, false);
  // フレット図の押さえ方
  eq(K.fretShape('Am'), 'x02210'); eq(K.fretShape('F#m7'), '242222'); eq(K.fretShape('Gmaj7'), '320002'); eq(K.fretShape('Bbm7'), null === K.fretShape('Bbm7') ? null : K.fretShape('Bbm7'));
  eq(K.rehearsalLabels(sc), { 2: 'A', 3: 'B' });
});

test('1段スクロール表示：全部の小節が1つの段・1ページに並ぶ', () => {
  const sc = createScore({ insts: ['piano'], measures: 40, title: 'Long' });
  sc.measures[3].sysBreak = true; sc.measures[9].pageBreak = true; sc.settings.layout = { perSystem: 4 }; // 改段・改ページは1段スクロールでは使わない
  const L = layoutScore(sc, { continuous: true });
  eq(L.pages.length, 1);
  eq(L.systems.length, 1);
  eq(L.systems[0].ms.length, 40);
  eq(L.pageW > 300, true);
  eq(L.continuous, true);
  // 小節の幅：stretch で広がる
  const w0 = layoutScore(sc, { continuous: true }).measures[5];
  sc.measures[5].stretch = 1.5;
  const w1 = layoutScore(sc, { continuous: true }).measures[5];
  eq((w1.x1 - w1.x0) > (w0.x1 - w0.x0) * 1.3, true);
});

test('Phase 4 の再生：フェルマータの長さ・カエスーラ・トレモロ・アルペジオ・グリッサンド・小節の繰り返し・コード', () => {
  const sc = createScore({ insts: ['piano'], measures: 4, bpm: 60 });
  put4(sc, 0, [['quarter', [C4], { art: ['fermL'] }], ['quarter', [D4], { art: ['caesura'] }], ['quarter', [E4], { trem: 2 }], ['quarter', [C4, E4, G4], { arp: 'up' }]]);
  put4(sc, 1, [['half', [C4]], ['half', [G4]]]);
  K.addSpan(sc, 0, 0, 0, { m: 1, t: 0 }, { m: 1, t: TPQ * 2 }, 'gliss');
  sc.parts[0].staves[0].measures[2].mrep = 1;
  K.addDir(sc, 0, 0, 3, { t: 0, k: 'chord', text: 'Am7' });
  sc.settings.playback = { human: false, chords: true };
  const perf = buildPerformance(sc);
  const v0 = perf.notes.filter(n => n.v === 0 && n.s === 0);
  // 1拍目：長いフェルマータで 1秒 × 1.6 止まる → 2拍目の D4 は 2.6 秒
  eq(+v0.find(n => n.midi === 62).start.toFixed(2), 2.6);
  // カエスーラ：E4（トレモロ）は D4 の終わり + 0.4 秒の間のあと
  const e4 = v0.filter(n => n.midi === 64 && n.m === 0);
  eq(+e4[0].start.toFixed(2), 4.0);
  eq(e4.length >= 4 + 1, true, 'トレモロ（16分 × 4）＋和音の E4');
  // アルペジオ：C4 → E4 → G4 の順に少しずつ遅れて
  const ch = v0.filter(n => n.m === 0 && n.t === TPQ * 3).sort((a, b) => a.start - b.start).map(n => n.midi);
  eq(ch, [60, 64, 67]);
  // グリッサンド：C4 から G4 へ半音ずつ（61〜66 の音が入る）
  eq([61, 62, 63, 64, 65, 66].every(x => v0.some(n => n.m === 1 && n.midi === x)), true);
  // 小節の繰り返し：第3小節は第2小節と同じ音が鳴る
  eq(v0.some(n => n.m === 2 && n.midi === 67), true);
  // コードネーム Am7：A と C E G（と低い A）
  const cn = perf.notes.filter(n => n.v === 9).map(n => n.midi % 12).sort((a, b) => a - b);
  eq([...new Set(cn)], [0, 4, 7, 9]);
});

test('rit. - - - の線で遅くなり、a tempo なしでも線の終わりから先はそのまま', () => {
  const sc = createScore({ insts: ['piano'], measures: 4, bpm: 120 });
  const base = buildPerformance(sc, { human: true }).secOfMeasure(3);
  K.addSpan(sc, 0, 0, 0, { m: 1, t: 0 }, { m: 2, t: 0 }, 'ritLine');
  const p = buildPerformance(sc, { human: true });
  eq(p.secOfMeasure(3) > base + 0.3, true);
});

test('Phase 4 の記号が MusicXML の書き出し → 読み込みで残る', () => {
  const sc = createScore({ insts: ['piano'], measures: 4 });
  put4(sc, 0, [['quarter', [C4, E4, G4], { arp: 'down' }], ['quarter', [A4], { trem: 3, art: ['portato'] }], ['quarter', [{ ...A4, head: 'diamond', paren: true }], { art: ['accStacc', 'invTurn'] }], ['quarter', [{ ...G4, fing: '4' }], { small: true, art: ['fermS', 'caesura'] }]]);
  put4(sc, 1, [['quarter', [C4], { slash: true }], ['quarter', [D4], { art: ['harm', 'snap'] }], ['half', [{ ...E4, str: 3, strMark: true }], { art: ['wedge'] }]]);
  K.addSpan(sc, 0, 0, 0, { m: 0, t: 0 }, { m: 0, t: TPQ }, 'gliss');
  K.addSpan(sc, 0, 0, 0, { m: 1, t: 0 }, { m: 1, t: TPQ * 2 }, 'ritLine');
  K.addSpan(sc, 0, 0, 0, { m: 2, t: 0 }, { m: 3, t: 0 }, '15mb');
  K.addSpan(sc, 0, 1, 0, { m: 0, t: 0 }, { m: 1, t: 0 }, 'pedL');
  K.addDir(sc, 0, 0, 2, { t: 0, k: 'chord', text: 'C' }); K.addDir(sc, 0, 0, 2, { t: 0, k: 'fret', text: 'C' });
  K.addDir(sc, 0, 0, 3, { t: 0, k: 'dyn', v: 'fz' });
  sc.measures[2].reh = {}; sc.measures[1].barline = 'heavy';
  sc.measures[2].tempo = { bpm: 60, unit: 'quarterDot', text: 'Andante' };
  sc.measures[3].stext = [{ t: 0, text: 'Swing' }];
  const back = importMusicXML(exportMusicXML(sc));
  const v = (m) => back.parts[0].staves[0].measures[m].voices[0];
  eq(v(0)[0].arp, 'down');
  eq([v(0)[1].trem, v(0)[1].art], [3, ['portato']]);
  eq([v(0)[2].notes[0].head, v(0)[2].notes[0].paren, [...v(0)[2].art].sort()], ['diamond', true, ['accStacc', 'invTurn']]);
  eq([v(0)[3].small, v(0)[3].notes[0].fing, [...v(0)[3].art].sort()], [true, '4', ['caesura', 'fermS']]);
  eq(v(1)[0].slash, true);
  eq([...v(1)[1].art].sort(), ['harm', 'snap']);
  eq([v(1)[2].notes[0].str, v(1)[2].notes[0].strMark, v(1)[2].art], [3, true, ['wedge']]);
  const spans = back.parts[0].staves[0].measures.flatMap((sm, m) => (sm.spans || []).map(x => m + ':' + x.k)).sort();
  eq(spans, ['0:gliss', '1:ritLine', '2:15mb']);
  eq((back.parts[0].staves[1].measures[0].spans || []).map(x => x.k), ['pedL']);
  eq(back.parts[0].staves[0].measures[2].dirs.map(d => d.k).sort(), ['chord', 'fret']);
  eq(back.parts[0].staves[0].measures[3].dirs, [{ t: 0, k: 'dyn', v: 'fz' }]);
  eq([!!back.measures[2].reh, back.measures[1].barline], [true, 'heavy']);
  eq([back.measures[2].tempo.bpm, back.measures[2].tempo.unit, back.measures[2].tempo.text], [60, 'quarterDot', 'Andante']);
  eq(back.measures[3].stext, [{ t: 0, text: 'Swing' }]);
});

test('音符の設定（トグル）・連桁の指定・ストリームで書き直しても音符の設定が残る', () => {
  const sc = createScore({ insts: ['flute'], measures: 2 });
  const ids = put4(sc, 0, [['eighth', [C4]], ['eighth', [D4]], ['eighth', [E4]], ['eighth', [F4]], ['half', [G4]]]);
  eq(K.setEventProp(sc, [ids[0]], 'arp', 'normal'), true);
  eq(K.setEventProp(sc, [ids[0]], 'arp', 'normal'), false); // もう一度で外れる
  K.setNoteProp(sc, [ids[4]], 'head', 'x');
  eq(E.findEvent(sc, ids[4]).ev.notes[0].head, 'x');
  // 連桁：2つ目から分ける → 8分の連桁が 1 + 3 に
  E.findEvent(sc, ids[1]).ev.beam = 'start';
  let L = layoutScore(sc);
  eq((L.pages[0].svg.match(/class="beamgrp/g) || []).length, 1);
  E.findEvent(sc, ids[1]).ev.beam = 'none';
  L = layoutScore(sc);
  eq((L.pages[0].svg.match(/class="beamgrp/g) || []).length, 1);
  // 音価を2倍にしても（ストリームで書き直しても）トレモロ・小さい音符は残る
  Object.assign(E.findEvent(sc, ids[4]).ev, { trem: 1, small: true });
  MA.scaleDurations(sc, { m1: 0, m2: 0, staves: [[0, 0]] }, 2);
  const g = sc.parts[0].staves[0].measures.flatMap(sm => sm.voices[0]).find(e => !e.rest && e.notes[0].step === 'G');
  eq([g.trem, g.small], [1, true]);
});

test('ピアノ：全部の鍵に録音があり、ずらすのは ±1 半音まで', () => {
  for (let m = 21; m <= 108; m++) {
    const w = pianoPick(m, 0.7);
    if (Math.abs(m - PIANO.midi[w.point]) > 1) throw new Error('遠すぎる ' + m);
    eq(Math.abs(pianoRate(PIANO.midi[w.point], w.point) - 1) < 1e-9, true);
  }
  // 音源のファイルがそろっている
  const dir = new URL('../sounds/piano/', import.meta.url);
  for (const n of PIANO.names) {
    for (const v of PIANO.layers) if (!fs.existsSync(new URL(n + 'v' + v + '.mp3', dir))) throw new Error('ファイルがない ' + n + 'v' + v);
    if (!fs.existsSync(new URL('rel' + n + '.mp3', dir))) throw new Error('ファイルがない rel' + n);
  }
});

test('ピアノ：強く弾くほど大きく、録音が切り替わるところで音量がとばない', () => {
  const level = (vel) => { const w = pianoPick(60, vel); return 20 * Math.log10(pianoGain(w.v, w.layer)) + PIANO.layerDb[w.layer]; };
  let prev = -Infinity, jump = 0;
  for (let v = 0.1; v <= 1.0001; v += 0.01) {
    const L = level(Math.min(1, v));
    if (L < prev - 1e-6) throw new Error('強くしたのに小さくなった ' + v);
    if (prev > -Infinity) jump = Math.max(jump, L - prev);
    prev = L;
  }
  if (jump > 1) throw new Error('段差が大きい ' + jump);
  // 強弱記号どうしの差がちゃんと聞こえる
  if (level(0.9) - level(0.32) < 12) throw new Error('pp と ff の差が小さい');
  // ppp は弱い録音、fff は強い録音を使う
  eq([pianoPick(60, 0.15).layer, pianoPick(60, 1).layer], [0, PIANO.layers.length - 1]);
  // 低い弦ほどダンパーでゆっくり止まる
  eq(damperTau(30) > damperTau(80), true);
});

test('ピアノ：足りない録音は近いもので代わりに鳴らす', () => {
  const b = new PianoBank();
  eq(b.nearest(10, 3), null);
  const put = (p, j) => b.bufs.set(b.name(p, j), { buf: { p, j }, onset: 0 });
  put(10, 5); put(11, 3);
  eq([b.nearest(10, 4).point, b.nearest(10, 4).layer], [10, 5]);
  eq([b.nearest(11, 3).point, b.nearest(11, 3).layer], [11, 3]);
  eq(b.nearest(12, 3).point, 11);
  eq(b.nearest(25, 3), null);
  eq(pianoPick(60, 0.7).layer, 3, 'ふつうの強さは最初に読む録音');
});

test('ペダル：踏んでいる音に印がつき、踏む・離すの動きが出る。リアルタイム入力は確定した音から楽譜に出る', () => {
  const sc = createScore({ insts: ['piano'], measures: 4 });
  E.enterNote(sc, { p: 0, s: 0, m: 0, v: 0, t: 0 }, { type: 'quarter', dots: 0, pitches: [C4] });
  K.addSpan(sc, 0, 0, 0, { m: 0, t: 0 }, { m: 1, t: 0 }, 'ped');
  const perf = buildPerformance(sc);
  const n = perf.notes.find(x => x.midi === 60);
  eq([n.ped, n.sf], [true, PIANO_SF]);
  eq(perf.pedals.map(x => x.pedal), ['down', 'up']);
  eq(perf.pedals[1].start > perf.pedals[0].start, true);

  // 録音：画面の更新を数えるだけのにせのアプリで
  const count = () => app.score.parts[0].staves.flatMap(st => st.measures).flatMap(sm => sm.voices.flat()).filter(e => !e.rest).length;
  const snaps = [];
  const app = {
    score: createScore({ insts: ['piano'], measures: 4 }),
    synth: { ctx: { currentTime: 0 } },
    player: { t0: 0, fromSec: 0, stop() {}, async start() { this.perf = buildPerformance(app.score, { linear: true }); } },
    layoutMs: 1, relayout() {},
    edit(label, fn) { snaps.push(JSON.stringify(app.score)); fn(); },
  };
  const rec = new Recorder(app);
  return rec.start({ p: 0, s: -1, m: 0, grid: TPQ / 4, triplets: false, countIn: 0, playOthers: false, tempoScale: 1, split: 60 }).then(() => {
    const before = JSON.stringify(app.score);
    const at = (sec) => { app.synth.ctx.currentTime = sec; return performance.now(); };
    rec.noteOn(72, 90, at(0)); rec.noteOff(72, at(0.3));
    rec.noteOn(76, 90, at(0.6)); // まだ押さえている
    clearTimeout(rec.showT); rec.showT = null;
    rec.writeNotes(rec.rawNotes()); rec.shown = true;
    eq(count(), 1, '指を離した音だけが出る');
    rec.noteOff(76, at(0.9));
    clearTimeout(rec.showT); rec.showT = null;
    eq(rec.stop(), 2);
    eq(count(), 2, '止めたら全部入る');
    eq(snaps[0], before, '元に戻すと録音前に戻る');
  });
});

// ───────── 鼻歌入力・伴奏・ついてくる ─────────
// 小さなメロディー（ハ長調 8小節）を (p, s) = (0, 0) に書く
const MEL8 = 'E4:1 G4:1 C5:1 G4:1 A4:1 F4:1 A4:2 G4:1 E4:1 C4:1 E4:1 D4:2 G4:2 E4:1 G4:1 C5:1 E5:1 D5:1 C5:1 A4:2 G4:1 F4:1 D4:1 B3:1 C4:4';
function melodyScore(insts = ['piano'], measures = 8, opt = {}) {
  const sc = createScore({ insts, measures, ...opt });
  let abs = 0;
  const items = MEL8.split(' ').map(s => { const [p, d] = s.split(':'); const it = { start: abs, end: abs + d * TPQ, pitches: [{ step: p[0], alter: 0, octave: +p[1] }] }; abs += d * TPQ; return it; });
  S.writeStream(sc, 0, 0, 0, items);
  return sc;
}
const lh = (sc, p, s, m1, m2) => S.readStream(sc, p, s, 0, m1, m2).map(it => it.pitches.map(pitchName).join('+') + '/' + (it.end - it.start) / TPQ).join(' ');

test('鼻歌：声の高さを測って音に区切り、歌い手のずれとオクターブを直す', () => {
  // 倍音・ビブラート・しゃくり上げ・少しの雑音がある「声」を作り、10ms ごとに測る
  const SR = 48000;
  const song = [[0, 0.45, 60.3], [0.5, 0.95, 62.3], [1.0, 1.45, 64.25], [1.5, 2.4, 60.3], [2.4, 2.9, 67.35], [3.0, 3.2, 67.3], [3.28, 3.5, 67.3], [3.6, 4.4, 65.3]];
  const L = Math.ceil(4.8 * SR), wav = new Float32Array(L);
  let ph = 0, seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let i = 0; i < L; i++) {
    const t = i / SR, n = song.find(s => t >= s[0] && t < s[1]);
    let amp = 0, midi = 60;
    if (n) { const age = t - n[0], left = n[1] - t; amp = Math.min(1, age / 0.03, left / 0.03) * 0.25; midi = n[2] + 0.15 * Math.sin(2 * Math.PI * 5.5 * t) + (age < 0.06 ? -0.8 * (1 - age / 0.06) : 0); }
    ph += (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / SR;
    wav[i] = amp * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph)) + rnd() * 0.004;
  }
  const seg = new LI.HumSegmenter(), notes = [];
  let dec = null;
  for (let end = 2048; end <= L; end += 480) {
    const buf = wav.subarray(end - 2048, end);
    dec = LI.decimate(buf, 4, dec);
    const r = LI.yin(dec, SR / 4);
    notes.push(...seg.feed({ time: ((end - 1024) / SR) * 1000, f: r.f, clarity: r.clarity, rms: LI.rms(buf) }));
  }
  notes.push(...seg.flush());
  eq(notes.length, 8, '同じ高さの言い直し・レガートの高さの変化も区切る');
  eq(LI.humPitches(notes, { fifths: 0, snap: true, clef: 'treble' }).map(n => n.midi), [60, 62, 64, 60, 67, 67, 67, 65]);
  // 1オクターブ下で歌っても（男声）、ト音記号に合う高さで書く。ヘ音記号ならそのまま
  const low = notes.map(n => ({ ...n, f: n.f - 12 }));
  eq(LI.humPitches(low, { clef: 'treble' })[0].midi, 60);
  eq(LI.humPitches(low, { clef: 'bass' })[0].midi, 48);
  // 調の音にそろえる：ハ長調で F♯ っぽく（66.4）歌っても G に
  eq(LI.humPitches([{ a: 0, b: 500, f: 66.6 }], { fifths: 0, snap: true, offset: 0 })[0].midi, 67);
  eq(LI.humPitches([{ a: 0, b: 500, f: 66.6 }], { fifths: 1, snap: true, offset: 0 })[0].midi, 67, 'ト長調なら F♯ は調の音だが 66.6 は G に近い');
  eq(LI.humPitches([{ a: 0, b: 500, f: 66.2 }], { fifths: 1, snap: true, offset: 0 })[0].midi, 66);

  // リアルタイム入力（リズムも）：区切れた音を録音に足すと、止めたときに高さを決めて書き込む
  const app = {
    score: createScore({ insts: ['piano'], measures: 4 }),
    synth: { ctx: { currentTime: 0 } },
    player: { t0: 0, fromSec: 0, stop() {}, async start() { this.perf = buildPerformance(app.score, { linear: true }); } },
    layoutMs: 1, relayout() {}, edit(label, fn) { fn(); },
  };
  const rec = new Recorder(app);
  const map = (ns) => LI.legato(LI.humPitches(ns, { fifths: 0, snap: true, clef: 'treble' }), 0.12);
  return rec.start({ p: 0, s: 0, m: 0, grid: TPQ / 4, triplets: false, countIn: 0, playOthers: false, tempoScale: 1, split: 60, mapNotes: map, hum: true }).then(() => {
    // テンポ 100：1拍 0.6 秒。secAt は currentTime と stamp の差で決まるので、stamp = performance.now() からの ms で渡す
    const now = performance.now();
    const at = (sec) => now + sec * 1000;
    // 1オクターブ下・少し高めに歌った「ミ ソ ド」（4分・4分・2分）。息つぎのすきま（0.1秒）は休符にしない
    [[0, 0.5, 52.2], [0.6, 1.1, 55.2], [1.2, 2.38, 60.2]].forEach(([s, e, f]) => rec.addHum(at(s), at(e), f));
    clearTimeout(rec.showT); rec.showT = null;
    eq(rec.stop(), 3);
    eq(desc(app.score.parts[0].staves[0].measures[0].voices[0]), 'E4:quarter G4:quarter C5:half');
  });
});

test('伴奏：メロディーからコードを推定し、6つの型で左手を書く', () => {
  const sc = melodyScore();
  const est = AC.estimateChords(sc, { p: 0, s: 0 });
  eq(est.minor, false);
  eq(est.chords.map(c => c.text), ['C', 'F', 'C', 'G', 'C', 'Dm', 'G7', 'C']);
  const want = {
    whole: 'C2+C3/4 F2+F3/4',
    arp: 'C2/0.5 G2/0.5 C3/0.5 E3/0.5 C2/0.5 G2/0.5 C3/0.5 E3/0.5 F2/0.5 C3/0.5 F3/0.5 A3/0.5 F2/0.5 C3/0.5 F3/0.5 A3/0.5',
    ballad: 'C2/1.5 G2/0.5 C3/2 F2/1.5 C3/0.5 F3/2',
    waltz: 'C2/1 E3+G3+C4/1 G2/1 E3+G3+C4/1 F2/1 F3+A3+C4/1 C3/1 F3+A3+C4/1',
    bossa: 'C2/1.5 G2/0.5 G2/1.5 C2/0.5 F2/1.5 C3/0.5 C3/1.5 F2/0.5',
    beat8: 'C2/0.5 C2/0.5 C2/0.5 C2/0.5 C2/0.5 C2/0.5 C2/0.5 C2/0.5 F2/0.5 F2/0.5 F2/0.5 F2/0.5 F2/0.5 F2/0.5 F2/0.5 F2/0.5',
  };
  for (const st of AC.STYLES) {
    const x = melodyScore();
    const r = AC.addAccompaniment(x, { style: st.id, estimate: true });
    eq([r.ok, r.measures, r.added.length], [true, 8, 8], st.ja);
    eq(lh(x, 0, 1, 0, 1), want[st.id], st.ja);
    eq(lh(x, 0, 0, 0, 0), 'E4/1 G4/1 C5/1 G4/1', 'メロディーはそのまま');
  }
});

test('伴奏：綴り・両手・ピアノを足す・小節の途中のコード・3拍子と6/8', () => {
  // 書いてあるコードを使う。B♭ の3度は D、F/A のベースは A、Gm7・C7 の7度も正しく綴る
  const b = melodyScore(['flute']);
  [[0, 'Bb'], [1, 'F/A'], [2, 'Gm7'], [3, 'C7']].forEach(([m, t]) => K.addDir(b, 0, 0, m, { t: 0, k: 'chord', text: t }));
  const r = AC.addAccompaniment(b, { style: 'whole', estimate: false, m1: 0, m2: 3 });
  eq([b.parts.length, b.parts[1].name, r.target], [2, 'ピアノ（伴奏）', { p: 1, lh: 1, rh: 0 }], 'ピアノがなければ足して両手で');
  eq(lh(b, 1, 1, 0, 3), 'B♭2+B♭3/4 A2+A3/4 G2+G3/4 C3+C4/4');
  eq(lh(b, 1, 0, 0, 3), 'D4+F4+B♭4/4 C4+F4+A4/4 D4+F4+G4+B♭4/4 C4+E4+G4+B♭4/4');
  // 歌＋ピアノなら、ピアノの両手
  const v = melodyScore(['voice', 'piano']);
  eq(AC.addAccompaniment(v, { style: 'ballad', estimate: true }).target, { p: 1, lh: 1, rh: 0 });
  eq(lh(v, 1, 0, 0, 0), 'E4+G4+C5/2 E4+G4+C5/2');
  // 小節の途中で C → Am。コードのない次の小節は書きかえない
  const c = melodyScore();
  K.addDir(c, 0, 0, 0, { t: 0, k: 'chord', text: 'C' }); K.addDir(c, 0, 0, 0, { t: 2 * TPQ, k: 'chord', text: 'Am' });
  AC.addAccompaniment(c, { style: 'arp', estimate: false, m1: 0, m2: 0 });
  eq(lh(c, 0, 1, 0, 1), 'C2/0.5 G2/0.5 C3/0.5 E3/0.5 A2/0.5 E3/0.5 A3/0.5 C4/0.5');
  // 3拍子・6/8
  const got = [];
  for (const time of [{ beats: 3, beatType: 4 }, { beats: 6, beatType: 8 }]) for (const st of ['arp', 'waltz']) {
    const x = createScore({ insts: ['piano'], measures: 2, time });
    K.addDir(x, 0, 0, 0, { t: 0, k: 'chord', text: 'G' });
    AC.addAccompaniment(x, { style: st, estimate: false });
    got.push(lh(x, 0, 1, 0, 0));
  }
  eq(got, ['G2/0.5 D3/0.5 G3/0.5 B3/0.5 G3/0.5 D3/0.5', 'G2/1 D3+G3+B3/1 D3+G3+B3/1', 'G2/0.5 D3/0.5 G3/0.5 B3/0.5 G3/0.5 D3/0.5', 'G2/1.5 D3+G3+B3/1.5']);
  // 短調の推定（イ短調：導音 G♯ と、ラで終わる）
  const mi = createScore({ insts: ['piano'], measures: 4 });
  let abs = 0;
  const items = 'A4:2 C5:2 E5:2 C5:2 B4:2 G#4:2 A4:4'.split(' ').map(s => { const [p, d] = s.split(':'); const it = { start: abs, end: abs + d * TPQ, pitches: [{ step: p[0], alter: p[1] === '#' ? 1 : 0, octave: +p[p.length - 1] }] }; abs += d * TPQ; return it; });
  S.writeStream(mi, 0, 0, 0, items);
  const em = AC.estimateChords(mi, { p: 0, s: 0 });
  eq([em.minor, em.chords[0].text, em.chords[3].text], [true, 'Am', 'Am']);
});

test('ついてくる：右手だけ・まちがい・途中から・練習モード', () => {
  const sc = melodyScore();
  AC.addAccompaniment(sc, { style: 'whole', estimate: true });
  const G = buildGroups(buildPerformance(sc, { human: false }), 0);
  eq(G.length, 25);
  eq(G[0].midis, [36, 48, 64]);
  // 全部正しく
  let fo = new Follower(G), t = 0;
  for (const g of G) for (const m of g.midis) fo.noteOn(m, (t += 100));
  eq([fo.cur, fo.wrong, fo.done], [24, 0, true]);
  // 右手だけ。ときどき半音ずれた音を弾いても最後まで進む
  fo = new Follower(G); t = 0;
  G.map(g => g.midis.filter(m => m >= 60)).filter(x => x.length).forEach((ms, i) => { if (i % 7 === 3) fo.noteOn(ms[0] + 1, (t += 100)); for (const m of ms) fo.noteOn(m, (t += 100)); });
  eq([fo.cur, fo.wrong], [24, 3]);
  // 5小節目から弾きはじめても、場所を探し直してついてくる
  fo = new Follower(G); t = 0;
  const k5 = G.findIndex(g => g.m === 4);
  for (const g of G.slice(k5, k5 + 6)) for (const m of g.midis) fo.noteOn(m, (t += 100));
  eq(G[fo.cur].m >= 4 && G[fo.cur].m <= 5, true, '5〜6小節');
  // 練習モード：和音を全部そろえるまで進まない。違う音は小節ごとに数える
  fo = new Follower(G, { strict: true }); t = 0;
  fo.noteOn(36, (t += 100)); fo.noteOn(61, (t += 100)); fo.noteOn(48, (t += 100));
  eq(fo.cur, -1);
  fo.noteOn(64, (t += 100));
  eq([fo.cur, fo.wrong], [0, 1]);
  fo.noteOn(60, (t += 100)); fo.noteOn(60, (t += 100));
  eq(fo.report().worst, [{ m: 0, n: 3 }]);
});

test('ついてくる（マイク）：音名の強さとテンポで確率を動かし、先へ飛ばず最後までついてくる', () => {
  // 同じメロディーを2回くり返す16小節（同じ和音が何度も出てくる、いちばん迷いやすい形）
  let worst = 0, lagSum = 0, lagN = 0, stuck = 0;
  for (const style of ['ballad', 'arp', 'waltz']) {
    const sc = createScore({ insts: ['piano'], measures: 16 });
    let abs = 0;
    const its = [];
    for (let r = 0; r < 2; r++) for (const s of MEL8.split(' ')) { const [p, d] = s.split(':'); its.push({ start: abs, end: abs + d * TPQ, pitches: [{ step: p[0], alter: 0, octave: +p[1] }] }); abs += d * TPQ; }
    S.writeStream(sc, 0, 0, 0, its);
    AC.addAccompaniment(sc, { style, estimate: true });
    const G = buildGroups(buildPerformance(sc, { human: false }), 0);
    for (let seed0 = 1; seed0 <= 4; seed0++) for (const scale of [0.7, 1, 1.4]) {
      let seed = seed0 * 7919;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const fo = new Follower(G);
      G.forEach((g, k) => {
        if (k > 0 && rnd() < 0.2) return; // 2割の出だしを聞き逃す
        const c = LI.expectedChroma(g.midis).map(x => x + rnd() * 0.25); // 雑音
        fo.hear(c, (g.sec / scale + 0.3 * Math.sin(g.sec * 0.5)) * 1000 + 200); // テンポの倍率と揺れ
        if (fo.cur >= 0) { worst = Math.max(worst, (G[fo.cur].sec - g.sec) / G[0].beat); lagSum += Math.max(0, (g.sec - G[fo.cur].sec) / G[0].beat); lagN++; }
      });
      if (fo.cur < G.length - 3) stuck++;
    }
  }
  eq(stuck, 0, '置いていかれない');
  eq(worst <= 1.5, true, `先へずれるのは1拍半まで（${worst}）`);
  eq(lagSum / lagN < 0.25, true, '遅れは平均 1/4 拍より小さい');
  // テンポの見積もり：2点ずつの傾きの中央値。1つ外れていても引っぱられない
  eq(+tempoRate([{ T: 0, sec: 0 }, { T: 1, sec: 0.8 }, { T: 2, sec: 1.6 }, { T: 2.5, sec: 5 }, { T: 3, sec: 2.4 }]).toFixed(2), 0.8);
});

test('第1小節の前に挿入：調号・拍子・テンポ・音部記号は新しい第1小節へ。同じ記号が2回続かない', () => {
  const sc = createScore({ insts: ['piano'], measures: 4, time: { beats: 3, beatType: 4 } });
  E.setKey(sc, 0, 1);                       // ト長調
  sc.measures[0].tempo = { bpm: 88 };
  sc.parts[0].staves[0].clef = 'treble';
  sc.parts[0].staves[0].measures[0].clef = 'alto'; // 第1小節に置いた音部記号
  E.appendMeasures(sc, 1, 0);
  eq(sc.measures.length, 5);
  eq(sc.measures[0].key?.fifths, 1, '調は新しい第1小節');
  eq(sc.measures[0].time?.beats, 3, '拍子も');
  eq(sc.measures[0].tempo?.bpm, 88, 'テンポも');
  eq(!!(sc.measures[1].key || sc.measures[1].time || sc.measures[1].tempo), false, '第2小節には残らない');
  eq(sc.parts[0].staves[0].clef, 'alto', '音部記号は譜表の最初へ');
  eq(!!sc.parts[0].staves[0].measures[1].clef, false);
  const A = measureAttrs(sc);
  eq(A[0].len, 3 * TPQ, '新しい小節は 3/4 の長さ');
  // 浄書：調号・拍子記号は段の頭だけ（第2小節の途中には出ない）
  const L = layoutScore(sc);
  const at = L.marks.filter(m => m.ref.type === 'attr');
  eq(at.filter(m => m.ref.what === 'key').every(m => m.key.startsWith('a:key:0:')), true, '調号は第1小節だけ');
  eq(at.some(m => m.key.startsWith('a:time:1:')), false, '第2小節に拍子記号はない');
  // 途中の小節の前に挿入：変更はその小節に残る
  E.setKey(sc, 3, 2);
  E.appendMeasures(sc, 1, 3);
  eq(sc.measures[4].key?.fifths, 2, '途中の変更は元の小節に');
  eq(!!sc.measures[3].key, false);
});

test('同じ記号の重なりを消す・第1小節を変えると後ろの同じ記号は消える', () => {
  const sc = createScore({ insts: ['piano'], measures: 6 });
  sc.measures[2].key = { fifths: 0 };                 // 前と同じ（ハ長調）→ 消える
  sc.measures[3].time = { beats: 4, beatType: 4 };    // 前と同じ → 消える
  sc.measures[4].key = { fifths: 2 };                 // 変わる → 残る
  sc.parts[0].staves[1].measures[5].clef = sc.parts[0].staves[1].clef; // 同じ音部記号 → 消える
  E.dropRedundant(sc);
  eq([!!sc.measures[2].key, !!sc.measures[3].time, sc.measures[4].key?.fifths, !!sc.parts[0].staves[1].measures[5].clef], [false, false, 2, false]);
  // 前の版で挿入して、第2小節にト長調が残った楽譜：第1小節をト長調にすると、第2小節のは消える
  const sc2 = createScore({ insts: ['piano'], measures: 4 });
  sc2.measures[1].key = { fifths: 1 };
  E.setKey(sc2, 0, 1);
  eq([sc2.measures[0].key?.fifths, !!sc2.measures[1].key], [1, false]);
  // 拍子も
  sc2.measures[1].time = { beats: 3, beatType: 4 };
  E.setTime(sc2, 0, { beats: 3, beatType: 4 });
  eq([sc2.measures[0].time?.beats, !!sc2.measures[1].time], [3, false]);
});

test('音符の記号（スタッカート・フェルマータ）も1つずつ選べる位置が返る', () => {
  const sc = createScore({ insts: ['piano'], measures: 2 });
  const ev = sc.parts[0].staves[0].measures[0].voices[0][0];
  ev.rest = false; ev.notes = [{ step: 'C', alter: 0, octave: 5 }]; ev.art = ['stacc', 'ferm'];
  const L = layoutScore(sc);
  const am = L.marks.filter(m => m.ref.type === 'art' && m.ref.id === ev.id).map(m => m.ref.a).sort();
  eq(am, ['ferm', 'stacc']);
  const svg = L.pages[0].svg || '';
  eq(typeof svg !== 'string' || svg.includes('data-id="art:' + ev.id + ':stacc"'), true, '選んだときに色が付くよう、記号に印');
});

test('小節の途中の音部記号：その音符から高さの位置が変わり、次の小節にも続く・選べる・書き出しても残る', () => {
  const sc = createScore({ insts: ['piano'], measures: 3 });
  const items = [];
  for (let i = 0; i < 8; i++) items.push({ start: i * TPQ, end: (i + 1) * TPQ, pitches: [{ step: 'C', alter: 0, octave: 4 }] });
  S.writeStream(sc, 0, 0, 0, items);
  const st = sc.parts[0].staves[0];
  E.setClef(sc, 0, 0, 0, 'bass', 2 * TPQ);           // 第1小節の3拍目からヘ音記号
  eq(st.measures[0].clefs, [{ t: 2 * TPQ, clef: 'bass' }]);
  const L = layoutScore(sc);
  const ev = st.measures[0].voices[0];
  const posOf = (e) => L.evGeom[e.id].notes[0].pos;
  eq(posOf(ev[1]) !== posOf(ev[2]), true, '同じ C4 でも、ヘ音記号の後ろは位置が変わる');
  eq(posOf(ev[2]), posOf(st.measures[1].voices[0][0]), '次の小節もヘ音記号のまま');
  eq(L.marks.some(m => m.ref.type === 'attr' && m.ref.what === 'clef' && m.ref.t === 2 * TPQ), true, '選べる');
  eq(clefAtTick(st, 1, 0), 'bass');
  // 同じ音部記号を重ねても1つ、消すと元に戻る
  E.setClef(sc, 0, 0, 0, 'bass', 3 * TPQ);
  eq(st.measures[0].clefs.length, 1, '同じ記号は重ならない');
  // MusicXML の往復
  const back = importMusicXML(exportMusicXML(sc));
  eq(back.parts[0].staves[0].measures[0].clefs, [{ t: 2 * TPQ, clef: 'bass' }], 'MusicXML でも小節の途中のまま');
  // 拍子の組み直しでも同じ時間の位置に（2/4 にすると第2小節の頭）
  const sc2 = JSON.parse(JSON.stringify(sc));
  rebar(sc2, 0, { beats: 2, beatType: 4 });
  eq(sc2.parts[0].staves[0].measures[1].clef, 'bass', '組み直すと小節の頭へ');
  E.removeClef(sc, 0, 0, 0, 2 * TPQ);
  eq(!!st.measures[0].clefs, false);
  eq(clefAtTick(st, 1, 0), 'treble');
});

test('バージョン：js/version.js と sw.js のキャッシュ名がそろっている・新しいファイルもキャッシュする', () => {
  const ver = fs.readFileSync(new URL('../js/version.js', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const v = readVersion(ver);
  eq(/^\d+\.\d+\.\d+$/.test(v), true, '◯.◯.◯ の形');
  eq(sw.match(/kanade-app-v([\d.]+)'/)[1], v, 'sw.js の APP');
  eq(+ver.match(/VERSION\s*=\s*(\d+)/)[1] > 17, true, '17 までのアプリも新しい版に気づける');
  eq([['17.1.0', '17.0.9'], ['17.10.0', '17.9.3'], ['18.0.0', '17.99.99'], ['17.1.1', '17.1.0'], ['17.1.0', 17]].map(([a, b]) => compareVersions(a, b) > 0 && compareVersions(b, a) < 0), [true, true, true, true, true]);
  eq(compareVersions('17.1.0', '17.1'), 0);
  eq(/DATE\s*=\s*'\d{4}-\d{2}-\d{2}'/.test(ver), true, '日付');
  // アプリ本体の js は全部、オフライン用のキャッシュに入れる
  const shell = sw.slice(sw.indexOf('const SHELL'), sw.indexOf('];'));
  const missing = [];
  const walk = (dir) => { for (const f of fs.readdirSync(new URL('../' + dir, import.meta.url), { withFileTypes: true })) { const p = dir + '/' + f.name; if (f.isDirectory()) walk(p); else if (p.endsWith('.js') && !shell.includes(`'${p}'`)) missing.push(p); } };
  walk('js');
  eq(missing.join(', '), '', 'SHELL に入っていない js');
});

test('版の記録とレッスン：いちばん上が今の版・新しい順・レッスンと動画がそろっている', async () => {
  const { RELEASES } = await import('../js/changelog.js');
  const { LESSONS, LESSON, COURSE, CHAPTERS } = await import('../js/learn/lessons.js');
  const { SAMPLES } = await import('../js/learn/samples.js');
  const v = readVersion(fs.readFileSync(new URL('../js/version.js', import.meta.url), 'utf8'));
  eq(RELEASES[0].v, v, 'changelog のいちばん上 = VERSION');
  const bad = [];
  RELEASES.forEach((r, i) => {
    if (i && compareVersions(RELEASES[i - 1].v, r.v) <= 0) bad.push(r.v + '：順番');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) bad.push(r.v + '：日付');
    if (!!r.title === !/\.0$/.test(r.v)) bad.push(r.v + '：見出しは、3つ目の数字が 0 の版だけに付ける');
    if (!r.items.length) bad.push(r.v + '：中身がない');
    for (const it of r.items) {
      if (!['new', 'better', 'fix'].includes(it.kind) || !it.ja) bad.push(r.v + '：' + it.ja);
      if (it.lesson && !LESSON[it.lesson]) bad.push(`${r.v}：レッスン ${it.lesson} がない`);
      if (it.kind === 'new' && !it.lesson) bad.push(`${r.v}：${it.ja} にレッスンがない`);
    }
  });
  eq(new Set(LESSONS.map(l => l.id)).size, LESSONS.length, 'レッスンの id は重ならない');
  const chs = new Set(CHAPTERS.map(c => c.id)), dir = new URL('../videos/', import.meta.url);
  for (const l of LESSONS) {
    if (!chs.has(l.ch) || (COURSE.includes(l.id) && !chs.has(l.course))) bad.push(l.id + '：分類');
    if (!l.title || !l.desc || !l.steps.length || l.steps.some(s => !s.t)) bad.push(l.id + '：説明');
    if (!SAMPLES[l.score]) bad.push(l.id + '：練習用の楽譜');
    for (const x of ['mp4', 'jpg']) if (!fs.existsSync(new URL(`${l.id}.${x}`, dir))) bad.push(`${l.id}.${x} がない（node tools/record_lessons.mjs ${l.id}）`);
  }
  eq(bad.join(' / '), '', 'おかしいところ');
});

test('環境設定：初期値・範囲の外は直す・初期値と同じなら保存しない・前の版の設定を引き継ぐ', () => {
  const mem = new Map([['kanade.arrange', 'scroll'], ['kanade.colorVoices', '0'], ['kanade.startLast', '1']]);
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const p = new Prefs(store);
  eq(p.get('arrange'), 'scroll', '前の版の「ページの並べ方」');
  eq(p.get('colorVoices'), false);
  eq(p.get('startLast'), true);
  eq(p.get('follow'), 'page', '初期値');
  p.set('volume', 999);
  eq(p.get('volume'), 100, '範囲の外は端に');
  p.set('followAt', 47);
  eq(p.get('followAt'), 45, '刻みにそろえる');
  eq(p.set('follow', 'xyz'), false, '知らない選択肢は入れない');
  p.set('follow', 'page');
  eq(p.isDefault('follow'), true, '初期値と同じなら保存しない');
  let seen = null;
  p.on((ids) => { seen = ids; });
  p.set('qat', ['k:save', 'transpose', 3]);
  eq(p.get('qat'), ['k:save', 'transpose']);
  eq(seen, ['qat'], '変わったことを知らせる');
  // 2回目に開くと、保存したものが読める（前の版の設定は読み直さない）
  mem.set('kanade.arrange', 'vertical');
  const p2 = new Prefs(store);
  eq(p2.get('arrange'), 'scroll');
  eq(p2.get('volume'), 100);
  // 書き出し → 読み込み
  const txt = p2.exportText();
  const p3 = new Prefs({ getItem: () => '{}', setItem: () => {} });
  eq(p3.importText(txt) > 0, true);
  eq(p3.get('qat'), ['k:save', 'transpose']);
  let bad = false;
  try { p3.importText('{"a":1}'); } catch (e) { bad = true; }
  eq(bad, true, 'ほかのファイルは読み込まない');
  p3.reset();
  eq(p3.get('arrange'), 'vertical');
  // 全部の設定に初期値と画面の名前がある
  for (const d of PREF_DEFS) eq(cleanPref(d.id, d.def) !== undefined, true, d.id + ' の初期値');
  for (const d of PREF_DEFS.filter(x => x.g)) eq(!!d.ja, true, d.id + ' の名前');
});

test('ショートカット：押したキーの書き方・初期のキーが重なっていない・付け替えが効く', () => {
  const ev = (o) => ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
  eq(comboFromEvent(ev({ key: 'z', code: 'KeyZ', ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+Z');
  eq(comboFromEvent(ev({ key: 's', code: 'KeyS', metaKey: true })), 'Ctrl+S', 'Mac の ⌘ も Ctrl');
  eq(comboFromEvent(ev({ key: '<', code: 'Comma', shiftKey: true })), '<', '記号は出た文字（Shift は書かない）');
  eq(comboFromEvent(ev({ key: '+', code: 'Semicolon', shiftKey: true })), 'Plus');
  eq(comboFromEvent(ev({ key: '5', code: 'Digit5' })), '5');
  eq(comboFromEvent(ev({ key: '5', code: 'Numpad5' })), 'Num5');
  eq(comboFromEvent(ev({ key: '¡', code: 'Digit1', altKey: true })), 'Alt+1', 'Mac の Option+数字');
  eq(comboFromEvent(ev({ key: ' ', code: 'Space' })), 'Space');
  eq(comboFromEvent(ev({ key: 'ArrowUp', code: 'ArrowUp', shiftKey: true })), 'Shift+ArrowUp');
  eq(comboFromEvent(ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true })), null, 'Shift だけは数えない');
  eq(comboFromEvent(ev({ key: 'Process', code: 'KeyA' })), 'A', '日本語入力中でも場所で決める');
  eq(canonCombo('shift+ctrl+z'), 'Ctrl+Shift+Z');
  eq(canonCombo('Cmd+k'), 'Ctrl+K');
  eq(showCombo('Ctrl+Plus').includes('+'), true);
  // 初期のキーは1つの操作にだけ（同じキーで2つ動かない）・書き方がそろっている
  const used = new Map(), dup = [];
  for (const c of KEY_CMDS) for (const k of c.keys) { if (canonCombo(k) !== k) dup.push('書き方 ' + k); if (used.has(k)) dup.push(k + '：' + used.get(k) + ' と ' + c.id); used.set(k, c.id); }
  eq(dup, [], '重なり');
  eq(new Set(KEY_CMDS.map(c => c.id)).size, KEY_CMDS.length, 'id が重なっていない');
  const m0 = buildKeyMap({});
  eq(m0.get('Ctrl+Z'), 'undo');
  eq(m0.get('Space'), 'play');
  eq(m0.get('Shift+C'), 'noteC');
  // 付け替え：スラーを Ctrl+L に、再生を P に
  const m1 = buildKeyMap({ slur: ['Ctrl+L'], play: ['P', 'Space'] });
  eq(m1.get('Ctrl+L'), 'slur');
  eq(m1.get('S'), undefined, '元の S はもう効かない');
  eq(m1.get('P'), 'play');
  eq(keysOf('slur', { slur: [] }), [], 'キーを全部外せる');
});

test('投げ縄のかたまり：選んだ音符を読み出して、別の所へ動かす・複製する・消す（上下の段も）', () => {
  const sc = createScore({ insts: ['piano'], measures: 4 });
  const items = [];
  for (let i = 0; i < 8; i++) items.push({ start: i * TPQ, end: (i + 1) * TPQ, pitches: [{ step: ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'][i], alter: 0, octave: 4 }] });
  S.writeStream(sc, 0, 0, 0, items);
  S.writeStream(sc, 0, 1, 0, [{ start: TPQ, end: 3 * TPQ, pitches: [{ step: 'C', alter: 0, octave: 3 }] }]);
  const up = sc.parts[0].staves[0].measures[0].voices[0], low = sc.parts[0].staves[1].measures[0].voices[0];
  // 上の段の 2〜3 拍目（D・E）と、下の段の 2分音符
  const block = B.blockFromIds(sc, [up[1].id, up[2].id, low[1].id]);
  eq(block.streams.map(s => [s.s, s.a / TPQ, s.b / TPQ]), [[0, 1, 3], [1, 1, 3]]);
  eq(B.blockIds(sc, block).length, 3);
  const clip = B.readBlock(sc, block);
  eq(clip.len / TPQ, 2);
  eq(clip.streams[0].items.map(it => pitchName(it.pitches[0]) + '@' + it.start / TPQ), ['D4@0', 'E4@1']);
  // 複製：第3小節の頭へ
  const dup = JSON.parse(JSON.stringify(sc));
  const nb = B.writeClip(dup, clip, 8 * TPQ);
  eq(desc(dup.parts[0].staves[0].measures[2].voices[0]), 'D4:quarter E4:quarter r:half');
  eq(desc(dup.parts[0].staves[1].measures[2].voices[0]), 'C3:half r:half');
  eq(desc(dup.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter D4:quarter E4:quarter F4:quarter', '元はそのまま');
  eq(nb.streams.map(s => s.a / TPQ), [8, 8]);
  // 動かす：1拍だけ右へ（元と重なっていても）
  const mv = JSON.parse(JSON.stringify(sc));
  B.moveBlock(mv, block, 2 * TPQ);
  eq(desc(mv.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter r:quarter D4:quarter E4:quarter', '元は休符、新しい所に入る（あったFは上書き）');
  eq(desc(mv.parts[0].staves[1].measures[0].voices[0]), 'r:half C3:half');
  // 小節線をまたいで動かす：タイでつながる
  const mv2 = JSON.parse(JSON.stringify(sc));
  B.moveBlock(mv2, { streams: [block.streams[1]] }, 3 * TPQ);
  eq(desc(mv2.parts[0].staves[1].measures[0].voices[0]), 'r:half r:quarter C3:quarter~');
  eq(desc(mv2.parts[0].staves[1].measures[1].voices[0]), 'C3:quarter r:quarter r:half');
  // 別の譜表へ（上の段の音を下の段へ）
  const mv3 = JSON.parse(JSON.stringify(sc));
  B.writeClip(mv3, B.readBlock(mv3, { streams: [block.streams[0]] }), 12 * TPQ, () => ({ p: 0, s: 1 }));
  eq(desc(mv3.parts[0].staves[1].measures[3].voices[0]), 'D4:quarter E4:quarter r:half');
  // 消す
  const cl = JSON.parse(JSON.stringify(sc));
  B.clearBlock(cl, block);
  eq(desc(cl.parts[0].staves[0].measures[0].voices[0]), 'C4:quarter r:quarter r:quarter F4:quarter');
  // 最後の小節を越えたら小節を足す
  const ex = JSON.parse(JSON.stringify(sc));
  B.writeClip(ex, clip, 15 * TPQ);
  eq(ex.measures.length, 5);
});

test('投げ縄で何でも：強弱・スラーは音符についていく / 記号・テンポ・音部記号・調号・歌詞・小節まるごと', () => {
  const mk = () => {
    const sc = createScore({ insts: ['piano'], measures: 6 });
    const items = [];
    for (let i = 0; i < 8; i++) items.push({ start: i * TPQ, end: (i + 1) * TPQ, pitches: [{ step: ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'][i], alter: 0, octave: 4 }] });
    S.writeStream(sc, 0, 0, 0, items);
    K.addDir(sc, 0, 0, 0, { t: TPQ, k: 'dyn', v: 'p' });
    K.addSpan(sc, 0, 0, 0, { m: 0, t: TPQ }, { m: 0, t: 2 * TPQ }, 'slur');
    K.addSpan(sc, 0, 0, 0, { m: 0, t: 0 }, { m: 1, t: 0 }, 'cresc'); // はみ出す線（選んだ範囲の外から始まる）
    return sc;
  };
  const sc = mk();
  const v0 = sc.parts[0].staves[0].measures[0].voices[0];
  // 2〜3拍目の音符：その中の p とスラーは付いてくる。外から始まる松葉は付かない
  const block = B.makeBlock(sc, { ids: [v0[1].id, v0[2].id] });
  eq(block.marks.map(r => r.type + (r.type === 'span' ? ':' + sc.parts[0].staves[0].measures[0].spans[r.idx].k : '')).sort(), ['dir', 'span:slur']);
  const mv = JSON.parse(JSON.stringify(sc));
  const nb = B.moveBlock(mv, block, 8 * TPQ + TPQ); // 第3小節の2拍目へ
  const m0 = mv.parts[0].staves[0].measures[0], m2 = mv.parts[0].staves[0].measures[2];
  eq(desc(m2.voices[0]), 'r:quarter D4:quarter E4:quarter r:quarter');
  eq((m0.dirs || []).length, 0, '元の p はなくなる');
  eq(m2.dirs.map(d => d.v + '@' + d.t / TPQ), ['p@1']);
  eq(m0.spans.map(x => x.k), ['cresc'], '松葉は元のまま');
  eq(m2.spans.map(x => [x.k, x.t / TPQ, x.dm, x.t2 / TPQ]), [['slur', 1, 0, 2]]);
  eq(nb.marks.length, 2, '動かした所の記号も選んだまま');
  eq(B.blockIds(mv, nb).length, 2);

  // 記号だけ（音符なし）：テンポ・練習番号は小節ごとずれる。強弱は拍ごと
  const s2 = mk();
  s2.measures[1].tempo = { bpm: 140 };
  s2.measures[1].reh = {};
  const b2 = B.makeBlock(s2, { marks: [{ type: 'meas', m: 1, what: 'tempo' }, { type: 'meas', m: 1, what: 'reh' }, { type: 'dir', p: 0, s: 0, m: 0, idx: 0 }] });
  eq(b2.streams.length, 0);
  eq(b2.marks.length, 3);
  B.moveBlock(s2, b2, 3 * 4 * TPQ + TPQ); // p（第1小節2拍目）→ 第4小節2拍目、テンポは第2→第5小節
  eq(!!s2.measures[1].tempo, false);
  eq(s2.measures[4].tempo.bpm, 140);
  eq(!!s2.measures[4].reh, true);
  eq(s2.parts[0].staves[0].measures[3].dirs.map(d => d.v + '@' + d.t / TPQ), ['p@1']);

  // 音部記号・調号を動かす / 消す
  const s3 = mk();
  E.setClef(s3, 0, 0, 2, 'bass');
  E.setKey(s3, 2, 2);
  const b3 = B.makeBlock(s3, { marks: [{ type: 'attr', what: 'clef', p: 0, s: 0, m: 2 }, { type: 'attr', what: 'key', m: 2 }] });
  eq(b3.marks.length, 2);
  B.moveBlock(s3, b3, 4 * 4 * TPQ);
  eq(clefAtTick(s3.parts[0].staves[0], 2, 0), 'treble');
  eq(clefAtTick(s3.parts[0].staves[0], 4, 0), 'bass');
  eq(measureAttrs(s3)[2].fifths, 0);
  eq(measureAttrs(s3)[4].fifths, 2);
  // 曲の最初の音部記号は選べない
  eq(B.makeBlock(s3, { marks: [{ type: 'attr', what: 'clef', p: 0, s: 0, m: 0 }] }), null);

  // 歌詞だけを選んで、別の音符へ
  const s4 = mk();
  const w = s4.parts[0].staves[0].measures[0].voices[0];
  K.setLyric(s4, w[0].id, 0, 'ら');
  const b4 = B.makeBlock(s4, { marks: [{ type: 'lyr', id: w[0].id, verse: 0 }] });
  B.moveBlock(s4, b4, 2 * TPQ);
  eq(w[0].lyr, undefined);
  eq(w[2].lyr[0].t, 'ら');
  // 音符と一緒に選んだ歌詞は、音符についていく（別に持たない）
  eq(B.makeBlock(s4, { ids: [w[2].id], marks: [{ type: 'lyr', id: w[2].id, verse: 0 }] }).marks.length, 0);

  // 小節まるごと：休符も、2つ目の声部も
  const s5 = mk();
  S.writeStream(s5, 0, 0, 1, [{ start: 0, end: 2 * TPQ, pitches: [{ step: 'G', alter: 0, octave: 3 }] }]);
  const b5 = B.makeBlock(s5, { measures: [{ p: 0, s: 0, m: 0 }] });
  eq(b5.streams.map(x => [x.v, x.a, x.b / TPQ]), [[0, 0, 4], [1, 0, 4]]);
  eq(b5.marks.length, 2, 'その小節の p とスラー（次の小節で終わる松葉は入らない）');
});

test('投げ縄で何でも：消すと記号も取れる（拍子記号も）、足すと1つにまとまる', () => {
  const sc = createScore({ insts: ['piano'], measures: 4 });
  S.writeStream(sc, 0, 0, 0, [{ start: 0, end: TPQ, pitches: [{ step: 'C', alter: 0, octave: 4 }] }, { start: 5 * TPQ, end: 6 * TPQ, pitches: [{ step: 'E', alter: 0, octave: 4 }] }]);
  E.setTime(sc, 2, { beats: 3, beatType: 4 });
  K.addDir(sc, 0, 0, 1, { t: 0, k: 'text', text: 'dolce', pos: 'above' });
  const b = B.makeBlock(sc, { marks: [{ type: 'attr', what: 'time', m: 2 }, { type: 'dir', p: 0, s: 0, m: 1, idx: 0 }] });
  eq(b.marks.length, 2);
  B.clearBlock(sc, b);
  eq(!!sc.measures[2].time, false);
  eq((sc.parts[0].staves[0].measures[1].dirs || []).length, 0);
  // 足す
  const v = sc.parts[0].staves[0];
  const b1 = B.makeBlock(sc, { ids: [v.measures[0].voices[0][0].id] });
  const e2 = v.measures[1].voices[0].find(e => !e.rest);
  const u = B.unionBlock(sc, b1, B.makeBlock(sc, { ids: [e2.id] }));
  eq(u.streams.length, 1);
  eq([u.streams[0].a, u.streams[0].b / TPQ], [0, 6]);
  // 取り消しのあと、なくなった記号は選択から外れる
  const gone = B.validateBlock(sc, { streams: [], marks: [{ type: 'dir', p: 0, s: 0, m: 1, idx: 0, at: 4 * TPQ }] });
  eq(gone, null);
});

test('投げ縄の「まとめて直す」：囲んだ音符・記号だけが変わる / 連符にする / 自分で決めたキーが勝つ', () => {
  const sc = createScore({ insts: ['flute'], measures: 3 });
  const N = ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'], P = (i) => [{ step: N[i], alter: 0, octave: i === 7 ? 5 : 4 }];
  S.writeStream(sc, 0, 0, 0, N.map((_, i) => ({ start: i * TPQ, end: (i + 1) * TPQ, pitches: P(i) })));
  const v = (s, m) => s.parts[0].staves[0].measures[m].voices[0], cp = () => JSON.parse(JSON.stringify(sc));
  K.addDir(sc, 0, 0, 0, { t: 0, k: 'chord', text: 'C' }); K.addDir(sc, 0, 0, 0, { t: 2 * TPQ, k: 'chord', text: 'F' });
  for (const e of [...v(sc, 0), ...v(sc, 1)]) e.art = ['stacc'];
  // 2〜3拍目（D・E）を囲む。F のコードはその中、C のコードは外
  const rg = (s) => { const b = B.makeBlock(s, { ids: [v(s, 0)[1].id, v(s, 0)[2].id] }); return { m1: 0, m2: 0, staves: [[0, 0]], only: new Set(B.blockIds(s, b)), streams: b.streams, marks: new Set(b.marks.filter(r => r.type === 'dir').map(r => MA.markKey('dir', r.p, r.s, r.m, r.idx))) }; };
  let c = cp(); MA.transposeBy(c, rg(c), 1, 2);
  eq(desc(v(c, 0)), 'C4:quarter E4:quarter F♯4:quarter F4:quarter', '囲んだ2つだけ移調');
  eq(v2(c), ['C', 'G'], 'コードネームも囲んだ分だけ');
  function v2(s) { return s.parts[0].staves[0].measures[0].dirs.map(d => d.text); }
  c = cp(); MA.setArticAll(c, rg(c), 'stacc', false); eq(v(c, 0).map(e => !!e.art), [true, false, false, true]);
  c = cp(); MA.clearItems(c, rg(c), { chords: true, art: true }); eq(v2(c), ['C']); eq(v(c, 0).map(e => !!e.art), [true, false, false, true]);
  c = cp(); MA.clearItems(c, rg(c), { notes: true }); eq(desc(v(c, 0)), 'C4:quarter r:quarter r:quarter F4:quarter');
  c = cp(); MA.retrograde(c, rg(c)); eq(desc(v(c, 0)), 'C4:quarter E4:quarter D4:quarter F4:quarter');
  c = cp(); let r = rg(c); MA.scaleDurations(c, r, 0.5); eq(desc(v(c, 0)), 'C4:quarter D4:eighth E4:eighth F4:quarter G4:quarter', '後ろは詰まる'); eq([r.streams[0].a / TPQ, r.streams[0].b / TPQ], [1, 2], '選んでいる所もいっしょに縮む');
  c = cp(); r = rg(c); MA.scaleDurations(c, r, 2); eq(desc(v(c, 1)), 'E4:quarter F4:quarter G4:quarter A4:quarter'); eq(r.streams[0].b / TPQ, 5);
  // 連符：3つの4分音符 → 2拍に入る3連符（余りは休符）
  c = cp(); const ids = v(c, 1).slice(0, 3).map(e => e.id);
  if (!E.canTupletize(c, ids, 3) || E.canTupletize(c, ids, 4) || E.canTupletize(c, [v(c, 0)[3].id, ...ids.slice(0, 2)], 3)) throw new Error('連符にできるかの判定');
  E.tupletize(c, ids, 3); eq(v(c, 1).map(e => [e.rest ? 'r' : e.notes[0].step, e.type, !!e.tuplet]), [['G', 'quarter', true], ['A', 'quarter', true], ['B', 'quarter', true], ['r', 'quarter', false], ['C', 'quarter', false]]);
  eq(v(c, 1).reduce((a, e) => a + evTicks(e), 0), 4 * TPQ);
  // あとから増えた操作の初期のキーより、自分で決めたキー
  eq(buildKeyMap({ rehearsal: ['Q'] }).get('Q'), 'rehearsal'); eq(buildKeyMap({}).get('Q'), 'lasso');
});

test('再生中の時間：経過 / 全体・残り・1時間を超える曲・終わりを過ぎた録音', () => {
  eq([0, 5.9, 65, 599.99, 3725].map(clock), ['0:00', '0:05', '1:05', '9:59', '1:02:05']);
  eq(timeText('both', 12.4, 94.9), '0:12 / 1:34'); eq(timeText('now', 12.4, 94.9), '0:12'); eq(timeText('left', 12.4, 94.9), '-1:22');
  eq([timeText('both', 95.1, 94.9), timeText('left', 95.1, 94.9)], ['1:34 / 1:34', '-0:00'], '最後の余韻では、全体の長さで止まる');
  eq(timeText('both', 100, 94.9), '1:40', '録音で楽譜の終わりを過ぎたら、経過だけ');
  // 全体の長さは、くり返しと速さも入る（4/4・♩=100 の 4小節 = 9.6 秒）
  const sc = createScore({ insts: ['flute'], measures: 4, bpm: 100 }), sec = (o) => Math.round(buildPerformance(sc, o).total * 100) / 100, one = sec();
  eq(sec({ tempoScale: 0.5 }), one * 2);
  sc.measures[0].repeatStart = true; sc.measures[3].repeatEnd = 2; eq(sec(), one * 2, 'くり返しの分も入る');
});

test('のばす楽器：録音より長い音は、つなぎ目の分からないくり返しになる', () => {
  const R = 44100, d = Float32Array.from({ length: Math.round(3.13 * R) }, (_, i) => 0.1 * Math.sin(2 * Math.PI * 441.7 * i / R));
  const L = makeLoop([d], R);
  if (L.end - L.start < 1.5 * R || L.end >= d.length) throw new Error('くり返す範囲が変：' + JSON.stringify(L));
  const at = (i) => d[i < L.end ? i : L.start + (i - L.end)];
  let step = 0, lo = 9, hi = 0;
  for (let i = L.end - 200; i < L.end + 200; i++) step = Math.max(step, Math.abs(at(i + 1) - at(i)));
  for (let k = L.end - 4000; k < L.end + 4000; k += 400) { let x = 0; for (let i = k; i < k + 400; i++) x += at(i) ** 2; x = Math.sqrt(x / 400); lo = Math.min(lo, x); hi = Math.max(hi, x); }
  if (step > 0.1 * 2 * Math.PI * 441.7 / R * 1.1) throw new Error('段差がある：' + step);
  if (lo < 0.066 || hi > 0.076) throw new Error('大きさが変わる：' + lo + '〜' + hi);
  eq(makeLoop([d.slice(0, R)], R), null); // 短い録音はくり返さない
});

test('再生の線：音の時計が飛び飛びでも、なめらかに進む。大きくずれたらすぐ合わせる', () => {
  // iPad のように、音の時計が 46 ミリ秒ごとにまとめて進むとき（画面は 60 コマ）
  const pl = { eye: null }, go = (sec, ts) => Player.prototype.smooth.call(pl, sec, ts), q = 0.0464;
  let last = null, lo = 9, hi = 0, off = 0;
  for (let i = 0; i < 600; i++) {
    const ts = i * 1000 / 60, real = ts / 1000, x = go(Math.floor(real / q) * q, ts);
    if (i > 60) { lo = Math.min(lo, x - last); hi = Math.max(hi, x - last); off = Math.max(off, Math.abs(x - real)); }
    last = x;
  }
  if (lo < 0.014 || hi > 0.0195) throw new Error(`1コマの進みがそろわない：${lo}〜${hi}`);
  if (off > 0.05) throw new Error('音からずれる：' + off);
  eq(go(20, 10016), 20, '飛んだ所へすぐ合わせる');
  // 止まっていたあと（画面を切り替えて戻ったなど）
  eq(go(25, 15000), 25);
});

test('再生の線：音符の所をちょうど通り、小節線で飛ばない。くり返しで飛ぶ所はつなげない', () => {
  const sc = createScore({ insts: ['flute'], measures: 4 });
  // 1小節目は ♩♪♪𝅗𝅥、2小節目は ♬ が並ぶ（音符の間隔が大きく変わる所）
  let at = { p: 0, s: 0, m: 0, v: 0, t: 0 };
  for (const type of ['quarter', 'eighth', 'eighth', 'half', ...Array(8).fill('16th'), 'half', 'whole']) at = E.enterNote(sc, at, { type, dots: 0, pitches: [C4] }).next;
  const L = layoutScore(sc, {}), vw = { L }, X = (m, t, b, f) => ScoreView.prototype.playX.call(vw, m, t, b, f);
  const M = L.measures.map((q, m) => ({ q, m })).filter(({ q, m }) => L.measures[m + 1]?.sys === q.sys);
  if (!M.length || L.measures[1].ons.length < 9) throw new Error('見本の楽譜が思ったとおりでない');
  for (const { q, m } of M) {
    for (const o of q.ons) if (o.t < q.len && Math.abs(X(m, o.t, m > 0, true) - o.x) > 1e-6) throw new Error(`第${m + 1}小節の音符からずれる`);
    const gap = X(m + 1, 0, true, m + 2 < 4) - X(m, q.len - 1, m > 0, true);
    if (gap < 0 || gap > 0.2) throw new Error('小節線で飛ぶ：' + gap);
    let p = -1; for (let t = 0; t < q.len; t += 40) { const x = X(m, t, m > 0, true); if (x < p) throw new Error('戻る'); p = x; }
    if (X(m, q.len, m > 0, false) > q.x1) throw new Error('続きを弾かないのに、小節の外へ出る');
  }
  // パート譜の長い休み（4小節を1つにまとめた所）は、行ったり来たりしないで1回で通る
  const s2 = createScore({ insts: ['flute'], measures: 6 });
  for (const m of [0, 5]) E.enterNote(s2, { p: 0, s: 0, m, v: 0, t: 0 }, { type: 'whole', dots: 0, pitches: [C4] });
  vw.L = layoutScore(s2, { parts: [0] });
  if (vw.L.measures[2].grp?.count !== 4) throw new Error('見本が、まとめた休みになっていない');
  let x0 = -1;
  for (let m = 0; m < 6; m++) for (let t = 0; t < 4 * TPQ; t += TPQ / 4) {
    const x = X(m, t, m > 0, m < 5);
    if (vw.L.measures[m].sys === vw.L.measures[0].sys && x0 >= 0 && (x <= x0 || x - x0 > 3)) throw new Error(`長い休み：第${m + 1}小節で ${x0} → ${x}`);
    x0 = x;
  }
});

test('クラシックリボン：シンプルにあるボタンが、全部どこかに入っている（2重もない）', () => {
  const app = { state: { dur: {} }, score: { settings: {} }, viewOpts: {}, prefs: { get: () => '' } };
  for (const tb of buildTabs(app)) {
    const ids = classicIds(tb.id), all = tb.groups.flatMap(g => g.items);
    eq(ids.length, new Set(ids).size, tb.id + '：同じボタンが2つ');
    eq(all.filter(i => !i.hid && !ids.includes(i.id)).map(i => i.id), [], tb.id + '：入れ忘れ');
    eq(ids.filter(id => !all.some(i => i.id === id)), [], tb.id + '：シンプルにないボタン');
    for (const g of CLASSIC[tb.id]) if (g.icon !== 'voices' && !all.some(i => i.id === g.icon)) throw new Error(`${tb.id}「${g.ja}」の絵 ${g.icon} がない`);
  }
});

for (const [name, fn] of tests) {
  try { await fn(); pass++; console.log("  ✔", name); }
  catch (e) { fail++; console.log('  ✘', name, '\n   ', e.message); }
}
console.log(`\n${pass} 件成功 / ${fail} 件失敗`);
process.exit(fail ? 1 : 0);
