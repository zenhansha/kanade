// 環境設定（この端末だけに保存。楽譜ファイルには入らない）
//   ・PREF_DEFS に1つずつ書く。ホームの「環境設定」はこの一覧から画面を作る
//   ・値は localStorage の kanade.prefs に、初期値と違うものだけを JSON で入れる
//   ・keys（ショートカット）と qat（クイックアクセスツールバー）もここに入れる
export const PREF_GROUPS = [
  { id: 'view', ja: '表示' },
  { id: 'play', ja: '再生とスクロール' },
  { id: 'sound', ja: '音' },
  { id: 'input', ja: '入力と操作' },
  { id: 'start', ja: '起動と保存' },
  { id: 'bar', ja: '上のバーとクイックアクセス' },
  { id: 'keys', ja: 'ショートカットキー' },
  { id: 'data', ja: '設定の保存・リセット' },
];

const DURS = [['whole', '全音符'], ['half', '2分音符'], ['quarter', '4分音符'], ['eighth', '8分音符'], ['16th', '16分音符'], ['32nd', '32分音符']];

export const PREF_DEFS = [
  // ── 表示 ──
  { id: 'theme', g: 'view', ja: 'テーマ（画面の明るさ）', type: 'choice', def: 'auto', opts: [['auto', '端末に合わせる'], ['light', 'ライト'], ['dark', 'ダーク']] },
  { id: 'arrange', g: 'view', ja: 'ページの並べ方', type: 'choice', def: 'vertical', opts: [['vertical', '縦に並べる'], ['horizontal', '横に並べる'], ['spread', '見開き'], ['scroll', '1段スクロール']] },
  { id: 'zoomStart', g: 'view', ja: '楽譜を開いたときの大きさ', type: 'choice', def: 'fit', opts: [['fit', '画面の幅に合わせる'], ['0.75', '75%'], ['1', '100%'], ['1.25', '125%'], ['1.5', '150%'], ['2', '200%']] },
  { id: 'paper', g: 'view', ja: '紙の色', type: 'choice', def: 'white', opts: [['white', '白'], ['cream', 'クリーム（目にやさしい）'], ['gray', 'うすいグレー']] },
  { id: 'colorVoices', g: 'view', ja: '声部を色分けして表示', type: 'bool', def: true },
  { id: 'transposed', g: 'view', ja: '移調楽器を記譜音で表示', sub: 'B♭クラリネットなどを、奏者が読む高さで見せる', type: 'bool', def: false },
  { id: 'multiRest', g: 'view', ja: 'パート譜で、続く休みを1つにまとめる', type: 'bool', def: true },
  { id: 'rangeCheck', g: 'view', ja: '楽器の音域から外れた音を赤くする', type: 'bool', def: false },
  { id: 'hover', g: 'view', ja: 'マウスを乗せた音符をうっすら色付けする', type: 'bool', def: true },
  { id: 'statusbar', g: 'view', ja: '下のステータスバーを表示', type: 'bool', def: true },
  { id: 'hints', g: 'view', ja: 'ステータスバーに操作のヒントを出す', type: 'bool', def: true },
  { id: 'ribbonStyle', g: 'view', ja: 'リボンの形', sub: 'クラシックは Word や Excel と同じ3段の形。名前つきのボタンが並んで、入りきらないものは1つのボタンにまとまる（横にスクロールしない）', type: 'choice', def: 'simple', opts: [['simple', 'シンプル（1段）'], ['classic', 'クラシック（3段）']] },
  { id: 'ribbonStart', g: 'view', ja: '起動したときのリボン', type: 'choice', def: 'last', opts: [['last', '前と同じ'], ['open', '開いておく'], ['collapsed', 'たたんでおく']] },
  { id: 'tabStart', g: 'view', ja: '起動したときのリボンのタブ', type: 'choice', def: 'last', opts: [['last', '前と同じ'], ['home', 'ホーム'], ['marks', '記号'], ['measure', '小節'], ['layout', 'レイアウト'], ['play', '再生'], ['view', '表示'], ['tools', 'ツール']] },
  { id: 'toastLen', g: 'view', ja: 'お知らせ（画面の下に出る小さい表示）の長さ', type: 'range', def: 1, min: 0.5, max: 3, step: 0.25, unit: '倍' },

  // ── 再生とスクロール ──
  { id: 'follow', g: 'play', ja: '再生中の自動スクロール', type: 'choice', def: 'page', opts: [['page', 'ページめくり（段が見えなくなる前に、次の段まで見せる）'], ['line', 'いつも同じ高さ（今の段を画面の決まった高さに）'], ['off', 'しない']] },
  { id: 'followAt', g: 'play', ja: '次の段を見せ始めるところ', sub: '「ページめくり」のとき。今の段のどこまで来たら次の段を見せるか', type: 'range', def: 50, min: 0, max: 95, step: 5, unit: '%' },
  { id: 'followPos', g: 'play', ja: '今の段を置く高さ', sub: '「いつも同じ高さ」のとき。画面の上からの位置', type: 'range', def: 15, min: 0, max: 60, step: 5, unit: '%' },
  { id: 'followSmooth', g: 'play', ja: 'なめらかにスクロールする', sub: 'オフにすると、ぱっと切り替わる（紙のページめくりと同じ）', type: 'bool', def: true },
  { id: 'followPause', g: 'play', ja: '自分でスクロールしたら、自動スクロールを止めておく時間', sub: '0 にすると、すぐ自動スクロールに戻る', type: 'range', def: 3, min: 0, max: 15, step: 1, unit: '秒' },
  { id: 'playLine', g: 'play', ja: '再生中の線を表示', type: 'bool', def: true },
  { id: 'playTime', g: 'play', ja: '再生中の時間を表示', sub: '再生ボタンのとなりに出る。曲の頭からの時間で、くり返しや再生の速さも入る。そこを押しても、経過と残りを切り替えられる', type: 'choice', def: 'both', opts: [['both', '経過時間 / 全体の長さ'], ['now', '経過時間だけ'], ['left', '残り時間'], ['off', '出さない']] },
  { id: 'playLineMs', g: 'play', ja: '再生の線のずれを直す', sub: '線が音より先に進むときはプラス、遅れるときはマイナス（Bluetooth イヤホンは +150〜300 くらい）', type: 'range', def: 0, min: -500, max: 800, step: 10, unit: 'ms' },
  { id: 'playFrom', g: 'play', ja: '再生ボタンを押したとき', type: 'choice', def: 'sel', opts: [['sel', '選んでいる小節から（なければ最初）'], ['last', '前に止めた所から'], ['start', 'いつも最初から']] },
  { id: 'stopBack', g: 'play', ja: '止めたら、再生を始めた所まで画面を戻す', type: 'bool', def: false },
  { id: 'speedStart', g: 'play', ja: '起動したときの再生の速さ', type: 'range', def: 100, min: 40, max: 150, step: 5, unit: '%' },

  // ── 音 ──
  { id: 'volume', g: 'sound', ja: '全体の音量', type: 'range', def: 70, min: 0, max: 100, step: 5, unit: '%' },
  { id: 'samples', g: 'sound', ja: '高音質音源を使う（ネットにつながっているとき）', type: 'bool', def: true },
  { id: 'reverb', g: 'sound', ja: '部屋の響き', type: 'choice', def: 'hall', opts: 'rooms' },
  { id: 'audition', g: 'sound', ja: '音符を入力したときに音を鳴らす', type: 'bool', def: true },
  { id: 'auditionSel', g: 'sound', ja: '音符を選んだときに音を鳴らす', type: 'bool', def: true },
  { id: 'auditionLen', g: 'sound', ja: '確かめの音の長さ', type: 'range', def: 1, min: 0.3, max: 2.5, step: 0.1, unit: '倍' },

  // ── 入力と操作 ──
  { id: 'durStart', g: 'input', ja: '起動したときの音価', type: 'choice', def: 'quarter', opts: DURS },
  { id: 'longPress', g: 'input', ja: '長押しでメニューが出るまでの時間', type: 'range', def: 550, min: 250, max: 1200, step: 50, unit: 'ms' },
  { id: 'touchPad', g: 'input', ja: '指で記号を選ぶときの「当たり」の広さ', sub: '広いほど小さい記号を押しやすい（音符とまちがえやすくもなる）', type: 'range', def: 14, min: 4, max: 30, step: 2, unit: 'px' },
  { id: 'dragPitch', g: 'input', ja: '選んだ音符を指で上下になぞって、高さを変える', type: 'bool', def: true },
  { id: 'lassoBtn', g: 'input', ja: '楽譜の上の「投げ縄」ボタン', sub: 'どのタブを開いていても、1回押すだけで投げ縄に切り替えられる', type: 'choice', def: 'right', opts: [['right', '右下に出す'], ['left', '左下に出す'], ['off', '出さない']] },
  { id: 'dblInput', g: 'input', ja: 'ダブルクリック（ダブルタップ）で入力モードにする', type: 'bool', def: true },
  { id: 'lyricEnter', g: 'input', ja: '歌詞の入力で Enter を押したら次の音符へ', sub: 'オフ：Enter で入力を終える', type: 'bool', def: true },
  { id: 'wheelZoom', g: 'input', ja: 'Ctrl ＋ マウスのホイールで拡大・縮小', type: 'bool', def: true },
  { id: 'confirmDelete', g: 'input', ja: '小節を削除する前に確かめる', type: 'bool', def: true },

  // ── 起動と保存 ──
  { id: 'startLast', g: 'start', ja: '起動したら、前回の楽譜をすぐ開く', sub: 'オフのときは、ホーム画面から始まる（Word と同じ）', type: 'bool', def: false },
  { id: 'newMeasures', g: 'start', ja: '新しい楽譜の小節の数（はじめに出す数）', type: 'range', def: 32, min: 1, max: 200, step: 1, unit: '小節' },
  { id: 'saveDelay', g: 'start', ja: '自動保存するまでの待ち時間', sub: '書き換えてからこの時間たつと、この端末に保存する', type: 'range', def: 0.6, min: 0.2, max: 5, step: 0.2, unit: '秒' },

  // ── 上のバーとクイックアクセス ──
  { id: 'qatPos', g: 'bar', ja: 'クイックアクセスツールバーの場所', type: 'choice', def: 'top', opts: [['top', '上のバー（タブの右）'], ['below', 'リボンの下']] },
  { id: 'qatLabels', g: 'bar', ja: 'クイックアクセスのボタンに名前も出す', type: 'bool', def: false },
  { id: 'tbSearch', g: 'bar', ja: '上のバーに「検索」を出す', type: 'bool', def: true },
  { id: 'tbUndo', g: 'bar', ja: '上のバーに「元に戻す・やり直し」を出す', type: 'bool', def: true },
  { id: 'tbPlay', g: 'bar', ja: '上のバーに「先頭へ・録音・再生」を出す', type: 'bool', def: true },
  { id: 'tbTempo', g: 'bar', ja: '上のバーに「テンポ」を出す', type: 'bool', def: true },
  { id: 'tbMidi', g: 'bar', ja: '上のバーに「MIDI」を出す', type: 'bool', def: true },
  { id: 'tbFull', g: 'bar', ja: '上のバーに「全画面」を出す', type: 'bool', def: true },
  { id: 'tbHelp', g: 'bar', ja: '上のバーに「使い方」を出す', type: 'bool', def: true },
  { id: 'tbPrefs', g: 'bar', ja: '上のバーに「環境設定（歯車）」を出す', type: 'bool', def: true },

  // ── 画面には並べないもの ──
  { id: 'qat', g: null, type: 'list', def: ['k:save'] },
  { id: 'keys', g: null, type: 'map', def: {} },
];

export const DEF = Object.fromEntries(PREF_DEFS.map(d => [d.id, d]));
const KEY = 'kanade.prefs';
const clone = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

// 値を決まりに合わせる（範囲の外・知らない選択肢は直す）。合わなければ undefined
export function cleanPref(id, v) {
  const d = DEF[id];
  if (!d) return undefined;
  if (d.type === 'bool') return typeof v === 'boolean' ? v : v === '1' || v === 1 ? true : v === '0' || v === 0 ? false : undefined;
  if (d.type === 'choice') { const s = String(v); return Array.isArray(d.opts) ? (d.opts.some(o => o[0] === s) ? s : undefined) : (s ? s : undefined); }
  if (d.type === 'range') { const n = +v; if (!Number.isFinite(n)) return undefined; const q = Math.round((Math.min(d.max, Math.max(d.min, n)) - d.min) / d.step) * d.step + d.min; return Math.round(q * 1000) / 1000; }
  if (d.type === 'list') return Array.isArray(v) ? v.filter(x => typeof x === 'string') : undefined;
  if (d.type === 'map') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const o = {};
    for (const [k, x] of Object.entries(v)) if (Array.isArray(x)) o[k] = x.filter(c => typeof c === 'string');
    return o;
  }
  return undefined;
}

export class Prefs {
  constructor(store = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    this.store = store;
    this.v = {};
    this.subs = [];
    this.load();
  }
  load() {
    let raw = null;
    try { raw = this.store?.getItem(KEY); } catch (e) { /* 使えない環境 */ }
    try { this.v = raw ? JSON.parse(raw) || {} : {}; } catch (e) { this.v = {}; }
    if (!raw) this.migrate();
  }
  // 前の版でばらばらに入れていた設定を引き継ぐ
  migrate() {
    const old = (k) => { try { return this.store?.getItem(k); } catch (e) { return null; } };
    const take = (id, k, f = (x) => x) => { const x = old(k); if (x != null) { const c = cleanPref(id, f(x)); if (c !== undefined && c !== DEF[id].def) this.v[id] = c; } };
    take('transposed', 'kanade.transposed', x => x === '1');
    take('arrange', 'kanade.arrange');
    take('theme', 'kanade.theme');
    take('colorVoices', 'kanade.colorVoices', x => x !== '0');
    take('reverb', 'kanade.reverb');
    take('startLast', 'kanade.startLast', x => x === '1');
    this.save();
  }
  // hold：チュートリアルの練習中。変えた設定を端末に残さない
  save() { if (this.hold) return; try { this.store?.setItem(KEY, JSON.stringify(this.v)); } catch (e) { /* プライベートモードなど */ } }
  get(id) { return id in this.v ? clone(this.v[id]) : clone(DEF[id]?.def); }
  isDefault(id) { return !(id in this.v); }
  set(id, val) {
    const c = cleanPref(id, val);
    if (c === undefined) return false;
    if (JSON.stringify(c) === JSON.stringify(DEF[id].def)) delete this.v[id]; else this.v[id] = c;
    this.save();
    this.emit([id]);
    return true;
  }
  reset(ids = null) {
    const list = ids || Object.keys(this.v);
    for (const id of list) delete this.v[id];
    this.save();
    this.emit(list);
  }
  // まるごと入れかえる（練習の前後で、設定を元に戻すとき）
  replace(v) {
    const old = this.v, ids = [...new Set([...Object.keys(old), ...Object.keys(v)])].filter(k => JSON.stringify(old[k]) !== JSON.stringify(v[k]));
    this.v = clone(v);
    this.save();
    if (ids.length) this.emit(ids);
  }
  on(fn) { this.subs.push(fn); }
  emit(ids) { for (const f of this.subs) { try { f(ids); } catch (e) { console.error(e); } } }
  // ファイルに書き出す・読み込む（ほかの端末へ同じ設定を持っていく）
  exportText() { return JSON.stringify({ app: 'kanade-prefs', version: 1, prefs: this.v }, null, 2); }
  importText(text) {
    const o = JSON.parse(text);
    if (!o || o.app !== 'kanade-prefs' || typeof o.prefs !== 'object') throw new Error('KANADE の設定ファイルではありません');
    const nv = {};
    for (const [k, x] of Object.entries(o.prefs)) { const c = cleanPref(k, x); if (c !== undefined) nv[k] = c; }
    const changed = [...new Set([...Object.keys(this.v), ...Object.keys(nv)])];
    this.v = nv;
    this.save();
    this.emit(changed);
    return Object.keys(nv).length;
  }
}

// ───────── ショートカットのキーの書き方 ─────────
// 「Ctrl+Shift+Z」のように、Ctrl → Alt → Shift → キー の順。
//   ・文字のキー（A〜Z）と数字（0〜9）は、キーの場所で決める（日本語入力中でも同じ）
//   ・記号（< > ; ? { } など）は出た文字で決める。Shift はその文字に含まれるので書かない
//   ・＋は「Plus」、スペースは「Space」、テンキーの数字は「Num5」
const NAMED = { ' ': 'Space', Spacebar: 'Space', Esc: 'Escape', Del: 'Delete', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight' };
const MOD_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph', 'CapsLock', 'Process', 'Dead', 'Unidentified', 'Hyper', 'Super', 'Fn']);
export function comboFromEvent(e) {
  const code = e.code || '';
  let key, shiftCounts = true;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code) && !e.shiftKey) key = code.slice(5);
  else if (/^Numpad[0-9]$/.test(code)) key = 'Num' + code.slice(6);
  else if (e.key === ' ' || code === 'Space') key = 'Space';
  else if (e.key && e.key.length === 1) { key = e.key === '+' ? 'Plus' : e.key.toUpperCase() === e.key.toLowerCase() ? e.key : e.key.toUpperCase(); shiftCounts = false; }
  else key = NAMED[e.key] || e.key;
  if (!key || MOD_KEYS.has(key)) return null;
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey && shiftCounts) mods.push('Shift');
  return [...mods, key].join('+');
}
// 書き方をそろえる（Shift+Ctrl+z → Ctrl+Shift+Z）
export function canonCombo(s) {
  const parts = String(s).split('+').filter(Boolean);
  if (!parts.length) return '';
  const key = parts.pop();
  const has = (m) => parts.some(p => p.toLowerCase() === m.toLowerCase() || (m === 'Ctrl' && /^(cmd|meta|command|⌘)$/i.test(p)));
  const k = key.length === 1 && /[a-z]/i.test(key) ? key.toUpperCase() : key === '+' ? 'Plus' : key;
  return [...['Ctrl', 'Alt', 'Shift'].filter(has), k].join('+');
}
const SHOW = { Space: 'スペース', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Plus: '+', Delete: 'Delete', Backspace: 'BS', Enter: 'Enter' };
export function showCombo(c) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
  return String(c).split('+').filter(Boolean).map(p => p === 'Ctrl' ? (mac ? '⌘' : 'Ctrl') : p === 'Alt' ? (mac ? '⌥' : 'Alt') : p === 'Shift' ? (mac ? '⇧' : 'Shift') : SHOW[p] || (p.startsWith('Num') && p.length === 4 ? 'テンキー' + p.slice(3) : p)).join(mac ? '' : '+');
}

export const prefs = new Prefs();
