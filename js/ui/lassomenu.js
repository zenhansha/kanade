// 投げ縄で選んだもののメニュー（ボタンの「詳細」・右クリック・長押し）
//   音符・記号・小節の、ふつうの右クリック（長押し）メニューでできることを、囲んだもの全部にまとめて使えるようにする。
//   ・音符や記号への操作は、囲んだものだけに効く
//   ・小節への操作（調号・小節の挿入・反復記号 …）は、囲んだものが入っている小節に効く
import * as E from '../core/edit.js';
import * as K from '../core/marks.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// anchor：ボタン（その下に開く）か {x, y}。basic：移動・コピーなど、ボタンにもある基本の操作も入れる
export function openLassoMenu(a, anchor, { basic = false } = {}) {
  const s = a.state.sel;
  if (s?.kind !== 'lasso') return;
  const L = a.lasso, block = s.block;
  const evs = L.ids().map(id => E.findEvent(a.score, id)).filter(Boolean);
  const notes = evs.filter(f => !f.ev.rest);
  const meas = L.measures(block), what = a.mname(meas.m1, meas.m2);
  const loc = a.selLoc();
  const r = anchor.getBoundingClientRect?.(), pt = r ? { x: r.left, y: r.bottom + 6 } : anchor;
  const again = () => openLassoMenu(a, anchor, { basic });
  const back = { label: '‹ 戻る', run: again };
  // 次の一覧（いちばん上に「戻る」）
  const sub = (fn) => () => a.dialogs.menu(anchor, [back, ...fn()]);
  const more = (label, fn) => ({ label, kbd: '▸', run: sub(fn) });
  const items = [];
  const sec = (head, list) => { const x = list.filter(Boolean); if (x.length) items.push({ head }, ...x); };
  const clear = () => { a.state.sel = null; a.refreshOverlays(); a.updateUI(); };

  if (basic) sec(`投げ縄で選んだもの（${L.summary()}）`, [
    { label: '移動（置きたい所をタップ）', run: () => L.startPlace('move') },
    { label: '複製（置きたい所をタップ）', run: () => L.startPlace('dup') },
    { label: 'コピー', kbd: 'Ctrl+C', run: () => L.copy(false) },
    { label: '切り取り', kbd: 'Ctrl+X', run: () => L.copy(true) },
    { label: '消す（音符は休符に、記号は取る）', kbd: 'Delete', run: () => L.clear() },
  ]);

  sec(basic ? '続き' : `投げ縄で選んだもの（${L.summary()}）`, [
    a.clip && { label: 'ここに貼り付け（囲んだ所の頭から）', kbd: 'Ctrl+V', run: () => a.paste() },
    evs.length && { label: 'すぐ後ろにもう一度', kbd: 'R', run: () => L.repeat() },
    { label: 'ここから再生', run: () => { if (a.player.playing) a.player.stop(); a.playFrom = meas.m1; a.togglePlay(); } },
    { label: a.loop ? 'くり返し再生をやめる' : `${what}をくり返し再生`, run: () => a.toggleLoop() },
    { label: 'ここから入力', kbd: 'Enter', run: () => a.setMode('input') },
  ]);

  const drums = notes.some(f => a.score.parts[f.p].staves[f.s].clef === 'percussion');
  const tab = notes.find(f => a.score.parts[f.p].staves.some(x => x.tabOf != null));
  const same = E.canTupletize(a.score, evs.map(f => f.ev.id), evs.length) ? evs.length : 0; // 囲んだ数で連符にできるか
  sec('囲んだ音符', [
    notes.length && more('音の高さを変える', () => a.pitchItems()),
    evs.length && more('まとめて直す（移調・音の長さ・逆行 …）', () => [{ head: 'まとめて直す（囲んだ所だけ）' }, ...a.tools.massItems()]),
    notes.length && more('音程を重ねる', () => a.intervalItems()),
    notes.length && { label: 'タイ（となりの同じ高さの音と）', kbd: 'T', run: () => a.tie() },
    (evs.length === 1 || same) && { label: `${same || 3}連符にする`, kbd: (same || 3) <= 7 ? `Ctrl+${same || 3}` : '', run: () => a.makeTuplet(same || 3) },
    notes.length && { label: '符尾の向きを反転', kbd: 'Shift+X', run: () => a.flipStem() },
    evs.length && { label: '最初の音符に装飾音符を付ける', kbd: ';', run: () => { a.setMode('input'); if (!a.state.grace) a.toggleGrace(); } },
    evs.some(f => f.ev.grace) && { label: '装飾音符を消す', run: () => a.edit('装飾音符の削除', () => { for (const f of evs) delete E.findEvent(a.score, f.ev.id).ev.grace; }) },
    drums && { label: 'ドラムの種類', kbd: '▸', run: () => a.tools.drumMenu(anchor) },
    tab && { label: '弦の指定・チューニング（TAB）', kbd: '▸', run: () => a.tools.stringMenu(anchor, a.score.parts[tab.p]) },
  ]);

  const arts0 = new Set(evs.flatMap(f => f.ev.art || [])).size;
  sec('記号を付ける', [
    notes.length && { label: 'アーティキュレーション…', kbd: '▸', run: () => a.ribbon.openGallery('artic', anchor) },
    notes.length && { label: '装飾記号・トリル…', kbd: '▸', run: () => a.ribbon.openGallery('orn', anchor) },
    evs.length && { label: '強弱・表情記号…', kbd: 'X', run: () => a.dialogs.marksMenu('expr', anchor) },
    notes.length && { label: 'スラー（囲んだ範囲）', kbd: 'S', run: () => a.addSpan('slur') },
    notes.length && { label: 'クレッシェンド ／ デクレッシェンド…', kbd: '< >', run: () => a.dialogs.marksMenu('lines', anchor) },
    notes.length && { label: '歌詞を入力', kbd: 'L', run: () => a.startLyrics() },
    evs.length && { label: 'コードネームを入力', kbd: 'K', run: () => a.startChords() },
    arts0 > 1 && { label: 'アーティキュレーションを全部外す', run: () => a.edit('アーティキュレーション', () => K.clearArtics(a.score, L.ids())) },
    evs.length && { label: '記号パレットを開く', kbd: 'F9', run: () => a.ribbon.togglePanel(true) },
  ]);

  // 囲んだ記号。アーティキュレーションと歌詞は同じものがたくさん並ぶので、種類ごとにまとめて外す。ほかは1つずつ、それぞれの右クリックメニューへ
  const seen = new Set(), arts = new Map(), lyrs = [], mks = [];
  for (const mk of L.selMarks(block, L.ids())) {
    if (seen.has(mk.key)) continue;
    seen.add(mk.key);
    if (mk.ref.type === 'art') (arts.get(mk.ref.a) || arts.set(mk.ref.a, []).get(mk.ref.a)).push(mk.ref.id);
    else if (mk.ref.type === 'lyr') lyrs.push(mk);
    else mks.push(mk);
  }
  const cnt = (n) => (n > 1 ? `（${n}）` : '');
  const offArt = ([key, ids]) => ({ label: `${(K.ARTICS[key]?.ja || '記号').replace(/（.*/, '')}を外す${cnt(ids.length)}`, run: () => a.edit('アーティキュレーション', () => {
    for (const id of ids) { const ev = E.findEvent(a.score, id)?.ev; if (!ev?.art) continue; ev.art = ev.art.filter(x => x !== key); if (!ev.art.length) delete ev.art; }
  }) });
  const offLyr = { label: `歌詞を消す${cnt(lyrs.length)}`, run: () => a.edit('歌詞を消す', () => { for (const mk of lyrs) K.setLyric(a.score, mk.ref.id, mk.ref.verse, ''); }) };
  const markItem = (mk) => ({ label: esc(a.markName(mk.ref)), kbd: '▸', run: () => a.markMenu(mk, { clientX: pt.x, clientY: pt.y }) });
  sec('囲んだ記号', [
    ...(mks.length > 4 ? [more(`記号を1つずつ直す（${mks.length}）`, () => [{ head: '直したい記号' }, ...mks.slice(0, 80).map(markItem)])] : mks.map(markItem)),
    ...[...arts].map(offArt),
    lyrs.length === 1 && markItem(lyrs[0]),
    lyrs.length && offLyr,
  ]);

  // 小節の操作：選んだとたんに小節の選択へ変わらないように、項目を押したときに切り替える
  const asMeasure = (it) => (it.run ? { ...it, run: () => { a.selectMeasureAt(meas.m1, meas.r1, meas.m2, meas.r2); it.run(); } } : it);
  const clefOk = loc && a.score.parts[loc.p]?.staves[loc.s]?.tabOf == null;
  sec(`${what}`, [
    clefOk && loc.t > 0 && more('囲んだ所から音部記号を変える', () => a.clefItems(a.clefTarget())),
    clefOk && more(`${a.mname(meas.m1)}の頭から音部記号を変える`, () => a.clefItems({ p: loc.p, s: loc.s, m: meas.m1, t: 0 })),
    more('調号を変える', () => a.keyItems()),
    more('拍子を変える', () => a.timeItems()),
    { label: 'テンポを変える…', run: () => a.dialogs.tempo() },
    more('小節のメニュー（挿入・削除・カッコ・小節線 …）', () => a.rangeItems(pt, meas).map(asMeasure)),
  ]);

  sec('選び方を変える', [
    { label: '囲んで足す', kbd: 'Shift+囲む', run: () => L.toggleAdd() },
    evs.length && { label: '次の音符まで広げる', kbd: 'Shift+→', run: () => L.grow(1, 'right') },
    evs.length && { label: '前の音符まで広げる', run: () => L.grow(-1, 'left') },
    { label: `${what}をまるごと選ぶ`, run: () => a.selectMeasureAt(meas.m1, meas.r1, meas.m2, meas.r2) },
    evs.length && block.marks.length && { label: '音符だけにする（記号を外す）', run: () => L.keep('notes') },
    evs.length && block.marks.length && { label: '記号だけにする', run: () => L.keep('marks') },
    { label: 'すべて選択', kbd: 'Ctrl+A', run: () => a.selectAll() },
    { label: '選ぶのをやめる', kbd: 'Esc', run: clear },
    { label: L.on ? '投げ縄をやめる' : '投げ縄に切り替える', kbd: 'Q', run: () => L.toggle() },
  ]);
  a.dialogs.menu(anchor, items, { wide: true });
}
