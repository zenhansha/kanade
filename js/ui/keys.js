// キーボードショートカット（iPad の Magic Keyboard / Smart Keyboard、PC 共通）
// 1つ1つの操作（コマンド）に、初期のキーを決めておく。環境設定の「ショートカットキー」で自由に変えられる。
// 音価の数字は Finale の Speedy Entry と同じ：5=4分、4=8分、6=2分、7=全 …
import { prefs, comboFromEvent, canonCombo } from '../prefs.js';

const DUR_KEYS = { 1: '64th', 2: '32nd', 3: '16th', 4: 'eighth', 5: 'quarter', 6: 'half', 7: 'whole' };
const DUR_JA = { '64th': '64分音符', '32nd': '32分音符', '16th': '16分音符', eighth: '8分音符', quarter: '4分音符', half: '2分音符', whole: '全音符' };
const STEP_JA = { C: 'ド', D: 'レ', E: 'ミ', F: 'ファ', G: 'ソ', A: 'ラ', B: 'シ' };

// { id, ja, g（分類）, keys（初期のキー）, run(app, e) }
export const KEY_CMDS = [
  // ── ファイル・全体 ──
  { id: 'newScore', g: 'ファイル', ja: '新しい楽譜', keys: ['Ctrl+N', 'Alt+N'], run: (a) => a.dialogs.newScore() },
  { id: 'open', g: 'ファイル', ja: '開く', keys: ['Ctrl+O'], run: (a) => a.home.show('open') },
  { id: 'save', g: 'ファイル', ja: '保存', keys: ['Ctrl+S'], run: (a) => a.saveToFile(false) },
  { id: 'saveAs', g: 'ファイル', ja: '名前を付けて保存', keys: ['Ctrl+Shift+S'], run: (a) => a.saveToFile(true) },
  { id: 'print', g: 'ファイル', ja: '印刷 / PDF', keys: ['Ctrl+P'], run: (a) => a.print() },
  { id: 'exportXML', g: 'ファイル', ja: 'MusicXML に書き出す', keys: ['Ctrl+E'], run: (a) => a.exportXML() },
  { id: 'homeScreen', g: 'ファイル', ja: 'ホーム画面', keys: [], run: (a) => a.home.show('backstage') },
  { id: 'prefs', g: 'ファイル', ja: '環境設定', keys: ['Ctrl+,'], run: (a) => a.home.show('options') },
  { id: 'search', g: '画面', ja: '操作や記号を検索', keys: ['Ctrl+K'], run: (a) => a.ribbon.openSearch() },
  { id: 'share', g: '画面', ja: '共有して一緒に編集', keys: [], run: (a) => a.collab.open() },
  { id: 'help', g: '画面', ja: '使い方・ショートカット', keys: ['F1', '?'], run: (a) => a.learn.open('find') },
  { id: 'ribbon', g: '画面', ja: 'リボンをたたむ / 広げる', keys: ['Ctrl+F1'], run: (a) => a.ribbon.setCollapsed(!document.body.classList.contains('rb-collapsed')) },
  { id: 'palette', g: '画面', ja: '記号パレット', keys: ['F9'], run: (a) => a.ribbon.togglePanel() },
  { id: 'piano', g: '画面', ja: '画面鍵盤の表示 / 非表示', keys: [], run: (a) => a.piano.toggle() },
  { id: 'fullscreen', g: '画面', ja: '全画面', keys: ['F11'], run: (a) => a.toggleFullscreen() },
  { id: 'zoomIn', g: '画面', ja: '拡大', keys: ['Ctrl+=', 'Ctrl+Plus', 'Ctrl+;'], run: (a) => a.view.setZoom(a.view.zoom * 1.15) },
  { id: 'zoomOut', g: '画面', ja: '縮小', keys: ['Ctrl+-'], run: (a) => a.view.setZoom(a.view.zoom / 1.15) },
  { id: 'zoomFit', g: '画面', ja: '画面に合わせる', keys: ['Ctrl+0'], run: (a) => a.zoomToFit() },
  { id: 'goto', g: '画面', ja: '小節へ移動', keys: ['Ctrl+G', 'Ctrl+F'], run: (a) => a.gotoMeasure() },

  // ── 編集 ──
  { id: 'undo', g: '編集', ja: '元に戻す', keys: ['Ctrl+Z'], run: (a) => a.undo() },
  { id: 'redo', g: '編集', ja: 'やり直し', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], run: (a) => a.redo() },
  { id: 'cut', g: '編集', ja: '切り取り', keys: ['Ctrl+X'], run: (a) => a.copy(true) },
  { id: 'copy', g: '編集', ja: 'コピー', keys: ['Ctrl+C'], run: (a) => a.copy(false) },
  { id: 'paste', g: '編集', ja: '貼り付け', keys: ['Ctrl+V'], run: (a) => a.paste() },
  { id: 'selectAll', g: '編集', ja: 'すべて選択', keys: ['Ctrl+A'], run: (a) => a.selectAll() },
  { id: 'delete', g: '編集', ja: '削除（音符を休符に）', keys: ['Delete', 'Backspace'], run: (a) => a.deleteSel() },
  { id: 'escape', g: '編集', ja: '選択を外す / 入力をやめる', keys: ['Escape'], run: (a) => a.escape() },
  { id: 'repeat', g: '編集', ja: 'くり返し（選択中）/ 休符（入力中）', keys: ['R'], run: (a) => (a.state.mode === 'select' && a.state.sel ? a.repeatSelection() : a.enterRest()) },
  { id: 'lasso', g: '編集', ja: '投げ縄（囲んで選ぶ）のオン / オフ', keys: ['Q', 'Shift+L'], run: (a) => a.lasso.toggle() },
  { id: 'extendRight', g: '編集', ja: '選ぶ範囲を右へ広げる（線は始まりを右へ）', keys: ['Shift+ArrowRight'], run: (a) => extend(a, 1) },
  { id: 'extendLeft', g: '編集', ja: '選ぶ範囲を左へ広げる（線は始まりを左へ）', keys: ['Shift+ArrowLeft'], run: (a) => extend(a, -1) },
  { id: 'next', g: '編集', ja: '次へ（線は終わりを右へ）', keys: ['ArrowRight', 'Ctrl+ArrowRight'], run: (a) => (markSel(a) ? a.nudgeMark(1, 'end') : a.moveCaret(1)) },
  { id: 'prev', g: '編集', ja: '前へ（線は終わりを左へ）', keys: ['ArrowLeft', 'Ctrl+ArrowLeft'], run: (a) => (markSel(a) ? a.nudgeMark(-1, 'end') : a.moveCaret(-1)) },
  { id: 'enter', g: '編集', ja: '入力モード（記号を選んでいれば編集）', keys: ['Enter'], run: (a) => (markSel(a) ? a.editMark() : a.setMode('input')) },
  { id: 'modeToggle', g: '編集', ja: '入力モード ⇔ 選択モード', keys: ['N'], run: (a) => a.setMode(a.state.mode === 'input' ? 'select' : 'input') },
  { id: 'appendMeasures', g: '小節', ja: '末尾に小節を追加', keys: ['Ctrl+B'], run: (a) => a.dialogs.appendMeasures() },
  { id: 'insertMeasure', g: '小節', ja: '選んだ小節の前に1小節入れる', keys: [], run: (a) => a.insertMeasureBefore() },
  { id: 'wider', g: '小節', ja: '小節の幅を広げる', keys: ['}'], run: (a) => a.stretchMeasures(1.12) },
  { id: 'narrower', g: '小節', ja: '小節の幅を狭める', keys: ['{'], run: (a) => a.stretchMeasures(1 / 1.12) },
  { id: 'clefMenu', g: '小節', ja: '音部記号を変える…', keys: [], run: (a) => a.dialogs.clef() },
  { id: 'keyMenu', g: '小節', ja: '調号を変える…', keys: [], run: (a) => a.dialogs.keySig() },
  { id: 'timeMenu', g: '小節', ja: '拍子を変える…', keys: [], run: (a) => a.dialogs.timeSig() },

  // ── 音符の入力 ──
  ...['C', 'D', 'E', 'F', 'G', 'A', 'B'].map(s => ({ id: 'note' + s, g: '音符の入力', ja: `${STEP_JA[s]}（${s}）を入れる（Shift で和音に重ねる）`, keys: [s, 'Shift+' + s], run: (a, e) => a.enterPitch(a.pitchForLetter(s), { chord: !!e?.shiftKey }) })),
  ...[1, 2, 3, 4, 5, 6, 7].map(n => ({ id: 'dur' + n, g: '音符の入力', ja: DUR_JA[DUR_KEYS[n]], keys: [String(n), 'Num' + n], run: (a) => a.setDuration(DUR_KEYS[n]) })),
  { id: 'dot', g: '音符の入力', ja: '付点', keys: ['.'], run: (a) => a.toggleDot() },
  { id: 'rest', g: '音符の入力', ja: '休符（選択中は休符にする）', keys: ['0'], run: (a) => (a.state.mode === 'input' ? a.enterRest() : a.deleteSel()) },
  { id: 'tie', g: '音符の入力', ja: 'タイ', keys: ['T'], run: (a) => a.tie() },
  { id: 'sharp', g: '音符の入力', ja: '半音上げる記号（♯ 側へ）', keys: ['Plus'], run: (a) => a.setAccidentalRelative(1) },
  { id: 'flat', g: '音符の入力', ja: '半音下げる記号（♭ 側へ）', keys: ['-'], run: (a) => a.setAccidentalRelative(-1) },
  { id: 'up', g: '音符の入力', ja: '半音上げる（何も選んでいなければ上の譜表へ）', keys: ['ArrowUp'], run: (a) => (a.state.mode === 'select' && !a.state.sel ? a.moveStaff(-1) : a.shiftPitch('semi', 1)) },
  { id: 'down', g: '音符の入力', ja: '半音下げる（何も選んでいなければ下の譜表へ）', keys: ['ArrowDown'], run: (a) => (a.state.mode === 'select' && !a.state.sel ? a.moveStaff(1) : a.shiftPitch('semi', -1)) },
  { id: 'staffUp', g: '音符の入力', ja: '上の譜表へ', keys: ['Shift+ArrowUp'], run: (a) => a.moveStaff(-1) },
  { id: 'staffDown', g: '音符の入力', ja: '下の譜表へ', keys: ['Shift+ArrowDown'], run: (a) => a.moveStaff(1) },
  { id: 'stepUp', g: '音符の入力', ja: '調の音で1つ上げる', keys: ['Alt+ArrowUp'], run: (a) => a.shiftPitch('step', 1) },
  { id: 'stepDown', g: '音符の入力', ja: '調の音で1つ下げる', keys: ['Alt+ArrowDown'], run: (a) => a.shiftPitch('step', -1) },
  { id: 'octUp', g: '音符の入力', ja: '1オクターブ上げる', keys: ['Ctrl+ArrowUp'], run: (a) => a.shiftPitch('octave', 1) },
  { id: 'octDown', g: '音符の入力', ja: '1オクターブ下げる', keys: ['Ctrl+ArrowDown'], run: (a) => a.shiftPitch('octave', -1) },
  ...[2, 3, 4, 5, 6, 7].map(n => ({ id: 'tuplet' + n, g: '音符の入力', ja: `${n}連符`, keys: ['Ctrl+' + n], run: (a) => a.makeTuplet(n) })),
  { id: 'grace', g: '音符の入力', ja: '装飾音符モード', keys: [';'], run: (a) => a.toggleGrace() },
  { id: 'chordMode', g: '音符の入力', ja: '和音モード', keys: [], run: (a) => a.toggleChord() },
  { id: 'chordPick', g: '音符の入力', ja: '和音の中の音を1つずつ選ぶ（上から順に）', keys: ['Alt+C'], run: (a) => a.piano.chord.cycle() },
  ...[1, 2, 3, 4].map(v => ({ id: 'voice' + v, g: '音符の入力', ja: `声部${v}`, keys: ['Alt+' + v], run: (a) => a.setVoice(v - 1) })),
  { id: 'flipStem', g: '音符の入力', ja: '符尾の向きを反転', keys: ['Shift+X'], run: (a) => a.flipStem() },

  // ── 記号 ──
  { id: 'stacc', g: '記号', ja: 'スタッカート', keys: ['Shift+S'], run: (a) => a.toggleArtic('stacc') },
  { id: 'ten', g: '記号', ja: 'テヌート', keys: ['Shift+N'], run: (a) => a.toggleArtic('ten') },
  { id: 'acc', g: '記号', ja: 'アクセント', keys: ['Shift+V'], run: (a) => a.toggleArtic('acc') },
  { id: 'marc', g: '記号', ja: 'マルカート', keys: ['Shift+O'], run: (a) => a.toggleArtic('marc') },
  { id: 'ferm', g: '記号', ja: 'フェルマータ', keys: ['Shift+U'], run: (a) => a.toggleArtic('ferm') },
  { id: 'slur', g: '記号', ja: 'スラー', keys: ['S'], run: (a) => a.addSpan('slur') },
  { id: 'cresc', g: '記号', ja: 'クレッシェンド', keys: ['<'], run: (a) => a.addSpan('cresc') },
  { id: 'dim', g: '記号', ja: 'デクレッシェンド', keys: ['>'], run: (a) => a.addSpan('dim') },
  { id: 'expr', g: '記号', ja: '強弱・表情記号', keys: ['X'], run: (a) => a.dialogs.marksMenu('expr', null) },
  { id: 'lyrics', g: '記号', ja: '歌詞を入力', keys: ['L'], run: (a) => a.startLyrics() },
  { id: 'chords', g: '記号', ja: 'コードネームを入力', keys: ['K'], run: (a) => a.startChords() },
  { id: 'rehearsal', g: '記号', ja: '練習番号', keys: [], run: (a) => a.toggleRehearsal() },

  // ── 再生 ──
  { id: 'play', g: '再生', ja: '再生 / 停止', keys: ['Space'], run: (a) => a.togglePlay() },
  { id: 'rewind', g: '再生', ja: '先頭へ', keys: ['Home'], run: (a) => a.rewind() },
  { id: 'loop', g: '再生', ja: 'ループ再生', keys: [], run: (a) => a.toggleLoop() },
  { id: 'metronome', g: '再生', ja: 'メトロノーム', keys: [], run: (a) => a.toggleClick() },
  { id: 'slower', g: '再生', ja: '再生を遅く（5%）', keys: [], run: (a) => a.setSpeed(Math.max(0.4, Math.round((a.speed - 0.05) * 100) / 100)) },
  { id: 'faster', g: '再生', ja: '再生を速く（5%）', keys: [], run: (a) => a.setSpeed(Math.min(1.5, Math.round((a.speed + 0.05) * 100) / 100)) },
  { id: 'followToggle', g: '再生', ja: '自動スクロールのオン / オフ', keys: [], run: (a) => a.toggleFollowScroll() },
];
export const KEY_CMD = Object.fromEntries(KEY_CMDS.map(c => [c.id, c]));

function markSel(a) { return a.state.mode === 'select' && a.state.sel?.kind === 'mark'; }
function extend(a, dir) {
  const sel = a.state.sel;
  if (markSel(a)) return a.nudgeMark(dir, 'start');
  if (a.state.mode === 'select' && sel?.kind === 'event') return a.extendSel(dir);
  if (a.state.mode === 'select' && sel?.kind === 'lasso') return a.lasso.grow(dir);
  return a.moveCaret(dir);
}

// 今のキーの割り当て（環境設定で変えたものは、その操作の初期のキーと入れ替わる）
export function keysOf(id, overrides = prefs.get('keys')) {
  const o = overrides?.[id];
  return (o || KEY_CMD[id]?.keys || []).map(canonCombo);
}
export function buildKeyMap(overrides = prefs.get('keys')) {
  const map = new Map();
  // 自分で変えたキーを先に（あとから増えた操作の初期のキーと同じでも、自分で決めた方が勝つ）
  for (const c of KEY_CMDS) if (overrides?.[c.id]) for (const k of keysOf(c.id, overrides)) if (!map.has(k)) map.set(k, c.id);
  for (const c of KEY_CMDS) for (const k of keysOf(c.id, overrides)) if (!map.has(k)) map.set(k, c.id);
  return map;
}
// その操作の、いちばん初めのキー（ボタンの説明に出す）
export function keyLabelOf(id) { return keysOf(id)[0] || ''; }

export function bindKeys(app) {
  let map = buildKeyMap();
  prefs.on((ids) => { if (ids.includes('keys')) map = buildKeyMap(); });
  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('#modalRoot .backdrop')) { if (e.key === 'Escape') app.dialogs.close(); return; }
    const combo = comboFromEvent(e);
    if (!combo) return;
    const id = map.get(combo);
    // ホーム画面を開いているあいだは、楽譜の操作はしない（Esc で楽譜に戻る・新規・開く・環境設定だけ）
    if (app.home?.visible) {
      if (e.key === 'Escape') { e.preventDefault(); return app.home.hide(); }
      if (id === 'newScore' || id === 'open' || id === 'prefs') { e.preventDefault(); return KEY_CMD[id].run(app, e); }
      return;
    }
    if (app.dialogs.menuEl && e.key === 'Escape') { e.preventDefault(); return app.dialogs.closeMenu(); }
    // 録音中・演奏についてくる中は、再生 / 停止 と Esc だけ
    if ((app.tools?.rec.active || app.live?.follow) && id !== 'play' && id !== 'escape') return;
    if (!id) return;
    e.preventDefault(); e.stopPropagation();
    app.synth?.ensure?.();
    KEY_CMD[id].run(app, e);
    app.ribbon?.update();
  });
}
