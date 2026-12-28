// クラシックリボン（環境設定の「リボンの形」）：Word や Excel と同じ3段の形。
//   大きいボタン = いちばんよく使うもの / 横長のボタン（3段に積む）= 名前つき / 小さいボタン = 絵で分かるもの（音符など）
//   画面に入りきらないグループは、大事でないものから1つのボタンにまとまる（押すと中身が下に出る）。横にスクロールしない。
// ボタンそのもの（名前・絵・動き）は ribbon.js の buildTabs と同じものを使い、ここには並べ方だけを書く。
const big = (...ids) => ({ big: ids }), row = (...ids) => ({ row: ids }), grid = (cols, ...ids) => ({ grid: ids, cols });
// 大きいボタンの名前を2行にするときの、改行の場所（言葉の途中で切れないように）
const BR = { 'gal:artic': 'アーティキュ|レーション', 'sym:text:chord': 'コードネーム|を入力', concert: '記譜音で|表示', fit: '画面に|合わせる', hs: 'リアルタイム|入力', human: '表情付き|再生', panelV: '記号|パレット', palette: '記号|パレット', guessCh: 'コードを|推定', accomp: '伴奏を|つける', partV: 'スコア／|パート', rangeChk2: '音域|チェック', print: '印刷 /|PDF' };
const GBR = { 表示する楽譜: '表示する|楽譜', ページの並べ方: 'ページの|並べ方', 表示するもの: '表示する|もの', 表示する文字: '表示する|文字', '拍子・調・音部記号': '拍子・調・|音部記号', よく使う記号: 'よく使う|記号', 音符に付ける: '音符に|付ける', 小節に付ける: '小節に|付ける', '強弱・線・文字': '強弱・線|・文字', '歌詞・コード': '歌詞・|コード', 段の区切り: '段の|区切り', '反復・小節線': '反復・|小節線', '連符・和音': '連符・|和音', 声部と譜表: '声部と|譜表', '幅・移動': '幅・|移動' };
const wbr = (s) => s.split('|').map(esc).join('<wbr>');
// p = 大事さ（大きいほど最後まで開いておく）。icon = まとまったときの絵に使うボタン
export const CLASSIC = {
  home: [
    { ja: '編集', p: 5, icon: 'paste', c: [big('paste'), row('cut', 'copy', 'del')] },
    { ja: 'モード', p: 99, icon: 'modeSwitch', c: [{ mode: true }] },
    { ja: '音符', p: 9, icon: 'dur:quarter', c: [grid(5, 'dur:whole', 'dur:half', 'dur:quarter', 'dur:eighth', 'dur:16th', 'dur:32nd', 'dur:64th', 'dot', 'rest', 'tie')] },
    { ja: '臨時記号', p: 8, icon: 'acc:1', c: [grid(2, 'acc:1', 'acc:-1', 'acc:0', 'accMore')] },
    { ja: '連符・和音', p: 6, icon: 'tuplet', c: [row('tuplet', 'chord', 'grace')] },
    { ja: '声部', p: 4, icon: 'voices', c: [{ voices: true }] },
    { ja: 'よく使う記号', p: 7, icon: 'sym:art:stacc', c: [grid(3, 'sym:art:stacc', 'sym:art:acc', 'sym:span:slur', 'sym:span:cresc', 'sym:span:dim', 'dynq')] },
    { ja: '選ぶ', p: 2, icon: 'extend', c: [row('selAll', 'extend')] },
    { ja: '音で入力', p: 3, icon: 'piano', c: [big('piano', 'humH')] },
  ],
  marks: [
    { ja: '音符に付ける', p: 9, icon: 'gal:artic', c: [big('gal:artic', 'gal:orn'), row('gal:breath', 'gal:tech', 'gal:arp'), row('gal:trem', 'gal:head', 'gal:fing')] },
    { ja: '強弱・線・文字', p: 8, icon: 'gal:dyn', c: [big('gal:dyn', 'gal:lines'), row('gal:text', 'gal:tempo')] },
    { ja: '歌詞・コード', p: 7, icon: 'sym:text:lyrics', c: [big('sym:text:lyrics', 'sym:text:chord'), row('sym:text:fret', 'sym:text:reh')] },
    { ja: '小節に付ける', p: 5, icon: 'gal:repeat', c: [big('gal:repeat'), row('gal:clef', 'gal:key', 'gal:time'), row('gal:bar', 'gal:beam', 'gal:layout')] },
    { ja: 'パレット', p: 6, icon: 'palette', c: [big('palette')] },
  ],
  measure: [
    { ja: '小節', p: 9, icon: 'addM', c: [big('addM'), row('insM', 'delM')] },
    { ja: '拍子・調・音部記号', p: 8, icon: 'timeD', c: [big('timeD', 'keyD', 'clefD'), row('tempoD', 'pickup')] },
    { ja: '反復・小節線', p: 7, icon: 'repD', c: [big('repD', 'barD'), row('sym:rep:mrep')] },
    { ja: '幅・移動', p: 6, icon: 'goto', c: [row('wide', 'narrow'), row('goto', 'reh')] },
  ],
  layout: [
    { ja: 'ページ', p: 9, icon: 'pageSetup', c: [big('pageSetup', 'pageLayout'), row('staffMm', 'spacing')] },
    { ja: '段の区切り', p: 8, icon: 'sysB', c: [row('sysB', 'pageB', 'lockS'), row('prevS', 'nextS')] },
    { ja: '表示する文字', p: 6, icon: 'mnum', c: [row('mnum', 'iname', 'pnum')] },
    { ja: 'スコア', p: 7, icon: 'info', c: [big('info', 'insts')] },
  ],
  play: [
    { ja: '再生', p: 9, icon: 'playB', c: [big('playB'), row('rewindB', 'loop'), { speed: true }] },
    { ja: 'メトロノーム', p: 7, icon: 'click', c: [big('click'), row('tapT', 'countIn')] },
    { ja: '表情', p: 4, icon: 'human', c: [big('human'), row('swing', 'chordsP')] },
    { ja: '音', p: 5, icon: 'mixer', c: [big('mixer'), row('hq', 'reverb'), row('midiOut', 'pbSet')] },
    { ja: '練習', p: 8, icon: 'practice', c: [big('follow'), row('practice', 'rampLoop')] },
    { ja: '録音', p: 6, icon: 'hs', c: [big('hum', 'hs')] },
  ],
  view: [
    { ja: '表示する楽譜', p: 9, icon: 'partV', c: [big('partV', 'concert')] },
    { ja: 'ページの並べ方', p: 7, icon: 'arr:vertical', c: [row('arr:vertical', 'arr:horizontal'), row('arr:spread', 'arr:scroll')] },
    { ja: 'ズーム', p: 8, icon: 'fit', c: [big('fit'), row('zoomIn', 'zoomOut', 'z100'), big('fullS')] },
    { ja: '表示するもの', p: 6, icon: 'pianoV', c: [big('pianoV', 'panelV'), row('vcolor', 'rangeChk', 'themeV')] },
    { ja: 'リボン', p: 5, icon: 'ribStyle', c: [big('ribStyle')] },
  ],
  tools: [
    { ja: '一括編集', p: 9, icon: 'transpose', c: [big('transpose'), row('x2', 'x05', 'retro'), row('artAll', 'clearI', 'enh')] },
    { ja: '声部と譜表', p: 6, icon: 'interval', c: [row('interval', 'repeatSel', 'slashes'), row('explode', 'implode', 'swapV')] },
    { ja: '作曲', p: 8, icon: 'accomp', c: [big('accomp', 'guessCh')] },
    { ja: '書き出し', p: 7, icon: 'print', c: [big('print'), row('expXml', 'expMid', 'expWav'), row('expPng', 'expSvg')] },
    { ja: 'チェック', p: 5, icon: 'rangeChk2', c: [big('rangeChk2')] },
  ],
};
// 並べ方に入っているボタンの id（テストで、入れ忘れがないかを見る）
const idsOf = (gr) => gr.c.flatMap(b => b.mode ? ['modeSwitch'] : b.voices ? ['voices'] : b.speed ? ['speed'] : b.big || b.row || b.grid);
export const classicIds = (tab) => (CLASSIC[tab] || []).flatMap(idsOf);

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class ClassicRibbon {
  constructor(rb) {
    this.rb = rb;
    this.el = rb.panelEl;
    // 開いているグループのボタンをもう一度押したら、閉じるだけにする（外を押すと閉じる処理より先に覚えておく）
    window.addEventListener('pointerdown', (e) => { this.was = e.target.closest?.('[data-rg]') ? document.querySelector('.rgpop')?.dataset.g : null; }, true);
    new ResizeObserver(() => { if (rb.classic && this.el.clientWidth !== this.w) this.fit(); }).observe(this.el);
    document.fonts?.ready.then(() => { if (rb.classic) this.render(); });
  }
  // ── 1つのボタン（kind = big / row / grid） ──
  btn(id, kind) {
    const rb = this.rb, it = rb.cmds[id];
    if (!it) return '';
    const q = rb.app.prefs.get('qat').includes(id) ? ' inqat' : '', caret = it.drop ? '<i class="caret"></i>' : '';
    const tip = `${esc(it.title || it.ja)}${it.key ? `（${esc(it.key)}）` : ''}`;
    return `<button class="rb k-${kind}${it.drop ? ' drop' : ''}${q}" data-cmd="${esc(id)}" title="${tip}"><span class="ri">${it.icon || ''}</span>` +
      (kind === 'grid' ? (it.key ? `<span class="key">${esc(it.key.replace('Shift+', '⇧'))}</span>` : '') : `<span class="rl"><span>${kind === 'big' && BR[id] ? wbr(BR[id]) : esc(it.ja)}</span>${caret}</span>`) + '</button>';
  }
  body(gr) {
    return gr.c.map(b => {
      if (b.mode) return this.rb.modeHtml();
      if (b.voices) return this.rb.voicesHtml();
      if (b.speed) return this.rb.btnHtml(this.rb.cmds.speed);
      if (b.big) return b.big.map(id => this.btn(id, 'big')).join('');
      if (b.grid) return `<div class="k-gr" style="--c:${b.cols}">${b.grid.map(id => this.btn(id, 'grid')).join('')}</div>`;
      return `<div class="k-st">${b.row.map(id => this.btn(id, 'row')).join('')}</div>`;
    }).join('');
  }
  groupHtml(gr, i, shut) {
    if (!shut) return `<div class="rg kg" data-g="${i}"><div class="kg-b">${this.body(gr)}</div><div class="rg-l">${esc(gr.ja)}</div></div>`;
    const icon = gr.icon === 'voices' ? `<span class="ticon bold">${this.rb.app.state.voice + 1}</span>` : this.rb.cmds[gr.icon]?.icon || '';
    return `<div class="rg kg shut" data-g="${i}"><button class="rb k-big k-shut" data-rg="${i}" aria-haspopup="true" title="${esc(gr.ja)}（押すと中身が出ます）"><span class="ri">${icon}</span><span class="rl"><span>${wbr(GBR[gr.ja] || gr.ja)}</span><i class="caret"></i></span></button></div>`;
  }
  idsOf(gr) { return idsOf(gr); }
  groups() { return CLASSIC[this.rb.tab] || CLASSIC.home; }
  render() { this.w = 0; this.fit(); }
  // 入りきるまで、大事でないグループから順に1つのボタンにまとめる
  fit() {
    const G = this.groups(), el = this.el, W = el.clientWidth;
    if (!W) return;
    const draw = (shut) => { el.innerHTML = G.map((gr, i) => this.groupHtml(gr, i, shut.has(i))).join(''); el.dataset.tab = this.rb.tab; };
    const width = () => [...el.children].reduce((s, x) => s + x.offsetWidth, 0);
    const shut = new Set(), order = G.map((gr, i) => i).filter(i => G[i].p < 99).sort((a, b) => G[a].p - G[b].p), room = W - 7;
    el.classList.remove('two');
    draw(shut);
    if (width() > room) {
      const open = [...el.children].map(x => x.offsetWidth);
      draw(new Set(order));
      const small = [...el.children].map(x => x.offsetWidth), sum = () => G.reduce((s, _, i) => s + (shut.has(i) ? small[i] : open[i]), 0);
      for (const i of order) { if (sum() <= room) break; shut.add(i); }
      // 余った幅で開けるものは、大事なほうから開きなおす
      for (const i of [...order].reverse()) if (shut.has(i) && sum() - small[i] + open[i] <= room) shut.delete(i);
      // それでも入らない細い画面（スマホ）では、2段に折り返す
      el.classList.toggle('two', sum() > room);
      draw(shut);
    }
    this.w = W;
    this.rb.update();
  }
  // まとまったボタンの絵：音符は今の長さ、声部は今の番号
  sync() {
    const st = this.rb.app.state;
    for (const b of this.el.querySelectorAll('[data-rg]')) {
      const k = this.groups()[+b.dataset.rg]?.icon, el = b.firstElementChild;
      const h = k === 'voices' ? `<span class="ticon bold">${st.voice + 1}</span>` : k === 'dur:quarter' ? this.rb.cmds[st.rest && st.mode === 'input' ? 'rest' : 'dur:' + st.dur.type]?.icon : null;
      if (h && el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; }
    }
  }
  // まとまったグループの中身を、下に開く
  open(i, anchor) {
    const a = this.rb.app, gr = this.groups()[i], was = this.was === String(i);
    this.was = null;
    a.dialogs.closeMenu();
    if (was || !gr) return;
    const m = document.createElement('div');
    m.className = 'menu rgpop'; m.dataset.g = i;
    m.innerHTML = `<div class="kg"><div class="kg-b">${this.body(gr)}</div><div class="rg-l">${esc(gr.ja)}</div></div>`;
    document.body.appendChild(m);
    a.dialogs.placeMenu(m, anchor);
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cmd]');
      if (!b) return;
      e.stopPropagation();
      a.dialogs.closeMenu();
      this.rb.onCmd(b.dataset.cmd, anchor); // 一覧やメニューは、まとまったボタンの下に開く
    });
    this.rb.bindSpeed(m);
    a.dialogs.trackMenu(m);
    this.rb.update();
  }
}
