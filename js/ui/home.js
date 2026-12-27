// ホーム画面（Phase 4）：Word と同じように、起動するとまずここ。新規（テンプレート）・最近の楽譜・開く。
// 楽譜を開いているときに「ファイル」タブを押すと同じ画面が開き（Word の「バックステージ」）、
// 情報・保存・名前を付けて保存・書き出し・印刷・閉じる も選べる。
import { TEMPLATES, createScore, INST } from '../core/score.js';
import { layoutScore } from '../engrave/layout.js';
import { storage, canPickFiles } from '../io/storage.js';
import { VERSION, DATE } from '../version.js';
import { latestVersion, isNewer, reloadFresh } from '../update.js';
import { CLOUD_I } from './cloud.js';
import { face } from './collab.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sv = (d) => `<svg viewBox="0 0 24 24" class="lsvg"><path d="${d}"/></svg>`;
const NAV_I = {
  user: sv('M12 12a4 4 0 1 0-.1 0M4 21c0-4.5 3.2-7 8-7s8 2.5 8 7'), shared: sv('M7 11a3 3 0 1 0-.1 0M17 11a3 3 0 1 0-.1 0M2 20c0-4 2-6 5-6s5 2 5 6M14 14.6c.9-.4 1.9-.6 3-.6 3 0 5 2 5 6'),
  back: sv('M15 5l-7 7 7 7'), home: sv('M3 11l9-7 9 7v9h-6v-6H9v6H3z'), new: sv('M6 3h9l4 4v14H6zM15 3v4h4M12 11v6M9 14h6'),
  open: sv('M3 7h6l2 2h10v10H3zM3 7V5h6'), info: sv('M12 3a9 9 0 1 0 .1 0M12 11v6M12 7.5v.5'), save: sv('M5 3h11l3 3v15H5zM8 3v6h8V3M8 21v-7h8v7'),
  saveAs: sv('M5 3h11l3 3v8M8 3v6h8V3M5 3v18h7M16 16l2 2 4-4'), exp: sv('M12 3v12M7 8l5-5 5 5M4 15v6h16v-6'), print: sv('M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z'),
  close: sv('M6 6l12 12M18 6 6 18'), opt: sv('M12 8a4 4 0 1 0 .1 0M4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4'),
  news: sv('M12 3l2.2 5.6L20 10l-4.6 3.6L17 20l-5-3.4L7 20l1.6-6.4L4 10l5.8-1.4z'),
  help: sv('M12 3a9 9 0 1 0 .1 0M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17v.5'), pin: sv('M9 4h6l-1 6 3 3H7l3-3zM12 13v8'), more: sv('M5 12h.01M12 12h.01M19 12h.01'),
  trash: sv('M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6'),
  search: sv('M11 4a7 7 0 1 0 .1 0M21 21l-5-5'), grid: sv('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'), list: sv('M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01'),
};
const greet = () => { const h = new Date().getHours(); return h < 5 ? 'こんばんは' : h < 11 ? 'おはようございます' : h < 18 ? 'こんにちは' : 'こんばんは'; };
const ago = (t) => {
  const d = (Date.now() - t) / 1000;
  if (d < 60) return 'たった今';
  if (d < 3600) return Math.floor(d / 60) + '分前';
  if (d < 86400) return Math.floor(d / 3600) + '時間前';
  if (d < 86400 * 7) return Math.floor(d / 86400) + '日前';
  return new Date(t).toLocaleDateString('ja-JP');
};

// 楽譜ごとの、保存のようすの印（ログインしている人・していた人にだけ出す）
const ST = { ok: ['ok', '', 'クラウドに保存済み'], wait: ['up', 'これから送ります', 'まだクラウドに送っていない変更があります'], cloud: ['down', '', 'クラウドにあります。開くと、この端末にも入ります'], local: ['dev', 'この端末だけ', 'クラウドには保存していません'], out: ['off', 'ログアウト中', 'ログインすると、クラウドと合わさります'] };

export class Home {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('home');
    this.page = 'home';
    this.thumbs = new Map(); // `${id}:${updated}` → SVG（ページ1の上の部分）
    this.tmplThumbs = new Map();
    this.q = '';
    try { this.listMode = localStorage.getItem('kanade.homeList') || 'grid'; } catch (e) { this.listMode = 'grid'; }
    this.el.addEventListener('click', (e) => this.onClick(e));
    this.el.addEventListener('input', (e) => {
      if (this.app.learn.onInput(e)) return;
      if (e.target.id === 'hmSearch') { this.q = e.target.value; this.renderDocs(); }
      // 情報：タイトルなどはその場で楽譜に反映（元に戻すでも戻せる）
      const k = e.target.dataset?.meta;
      if (k) {
        const a = this.app, v = e.target.value;
        clearTimeout(this.metaT);
        this.metaT = setTimeout(() => { a.edit('スコア情報', () => { a.score.meta[k] = v.trim(); }); a.updateTitle(); }, 350);
      }
    });
    this.el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && this.canBack) this.hide(); });
    this.el.addEventListener('contextmenu', (e) => { const d = e.target.closest('[data-doc]'); if (d) { e.preventDefault(); this.docMenu(d.dataset.doc, { x: e.clientX, y: e.clientY }); } });
  }
  get visible() { return !this.el.hidden; }
  // mode = 'home'（起動時のホーム）| 'backstage'（楽譜を開いたままのファイル画面）| 'open' | 'new' | 'info' | 'export' | 'options'
  async show(mode = 'home') {
    const a = this.app;
    if (a.player.playing) a.player.stop();
    if (a.live?.active) a.live.stop();
    if (a.tools?.rec.active) a.tools.stopRec();
    a.dialogs.close();
    // launch = 起動したとき（Word と同じく、まだ何も開いていない扱い。最近の楽譜から選ぶ）
    this.canBack = mode !== 'launch' && !!a.score && (!a.transient || a.sandbox);
    this.page = mode === 'backstage' ? (this.canBack ? 'info' : 'home') : mode === 'launch' ? 'home' : mode;
    this.el.hidden = false;
    document.body.classList.add('home-open');
    await a.save();
    this.docs = await a.cloud.docs();
    this.render();
    if (this.visible) a.cloud.soon(300, 5000);
  }
  // 一覧だけを新しくする（クラウドと合わせたあとなど。検索の字やスクロールはそのまま）
  async reload() {
    if (!this.visible) return; const docs = await this.app.cloud.docs(); if (!this.visible) return; this.docs = docs;
    this.app.cloud.paint(); if (this.page === 'trash') { const m = this.el.querySelector('#hmMain'); if (m) m.innerHTML = this.trashHtml(); } else this.renderDocs();
    const n = this.el.querySelector('#hmTrash'); if (n) n.outerHTML = this.trashBtn();
  }
  hide() {
    if (!this.canBack) return;
    this.el.hidden = true;
    document.body.classList.remove('home-open');
    this.app.view.onResize();
    this.app.relayout();
  }

  render() {
    const a = this.app, cb = this.canBack, u = a.sandbox ? null : a.collab.account?.user;
    const nav = (id, ja, icon, extra = '') => `<button class="hn${this.page === id ? ' on' : ''}" data-nav="${id}" ${extra}>${NAV_I[icon]}<span>${ja}</span></button>`;
    this.el.innerHTML = `<div class="hm">
      <aside class="hm-nav">
        ${cb ? `<button class="hn back" data-act="back" title="楽譜に戻る（Esc）">${NAV_I.back}<span>楽譜に戻る</span></button>` : `<div class="hm-logo"><img src="icons/icon.svg" alt=""><b>KANADE</b><small>奏</small></div>`}
        ${nav('home', 'ホーム', 'home')}${nav('new', '新規', 'new')}${nav('open', '開く', 'open')}
        ${cb ? `<hr>${nav('info', '情報', 'info')}<button class="hn" data-act="save">${NAV_I.save}<span>保存</span></button><button class="hn" data-act="saveAs">${NAV_I.saveAs}<span>${canPickFiles ? '名前を付けて保存' : 'ファイルに書き出す'}</span></button>${nav('export', '書き出し', 'exp')}<button class="hn" data-act="print">${NAV_I.print}<span>印刷 / PDF</span></button><button class="hn" data-act="close">${NAV_I.close}<span>閉じる</span></button>` : ''}
        <div class="hm-sp"></div>
        ${u ? `<button class="hn me${this.page === 'account' ? ' on' : ''}" data-nav="account" title="アカウント">${face(u)}<span>${esc(u.name)}</span></button>` : nav('account', 'アカウント', 'user')}${nav('learn', '使い方', 'help')}${nav('news', '新機能', 'news')}${nav('options', '環境設定', 'opt')}
      </aside>
      <main class="hm-main" id="hmMain">${this.pageHtml()}</main>
      ${this.verHtml()}
    </div>`;
    this.fillThumbs();
    this.checkVersion();
    if (this.page === 'account') a.collab.bind(this.el.querySelector('#hmMain'));
    if (this.page === 'options') a.settings.bind(this.el.querySelector('#hmMain'));
    else a.settings?.stopRec();
    void a;
  }

  // 右下のバージョン表示。新しい版が出ていたら「タップで更新」にする
  verHtml() {
    const nv = this.latest;
    if (isNewer(nv)) return `<button class="hm-ver new" data-act="ver" title="タップすると新しい版を読み込みます">新しい版があります（${VERSION} → ${nv}）· タップで更新</button>`;
    return `<button class="hm-ver" data-act="ver" title="タップで新しい版が出ていないか確かめます">バージョン ${VERSION}<small>${DATE}</small></button>`;
  }
  // 公開されている版を確かめる（ホームを開くたび。ただし 30 秒に 1 回まで）
  async checkVersion(force = false) {
    if (!force && this.verChecked && Date.now() - this.verChecked < 30000) return this.latest;
    this.verChecked = Date.now();
    const v = await latestVersion();
    if (v != null) this.latest = v;
    const el = this.el.querySelector('.hm-ver');
    if (el) el.outerHTML = this.verHtml();
    return v;
  }
  async verTap() {
    const a = this.app;
    if (isNewer(this.latest)) { await a.save(); return reloadFresh(); }
    a.toast('新しい版が出ていないか確かめています…');
    const v = await this.checkVersion(true);
    if (v == null) return a.toast('ネットにつながっていないので確かめられませんでした');
    if (isNewer(v)) { a.toast(`新しい版 ${v} を読み込みます`); await a.save(); return reloadFresh(); }
    a.toast(`最新の版です（バージョン ${VERSION}・${DATE}）`);
  }

  pageHtml() {
    switch (this.page) {
      case 'new': return `<h1>新規</h1><p class="hm-lead">テンプレートを選ぶと、楽器・拍子・調を決める画面が開きます。</p>${this.tmplHtml(TEMPLATES.length)}`;
      case 'open': return `<h1>開く</h1>
        <div class="hm-open"><button class="hbtn primary" data-act="pick">${NAV_I.open}<span>${canPickFiles ? 'PC のファイルを開く…' : '「ファイル」から開く…'}</span></button>
        <button class="hbtn" data-act="joinLink">${NAV_I.shared}<span>リンクで参加…</span></button>
        <p>.kanade・MusicXML（.musicxml / .xml / .mxl・Finale から）・MIDI（.mid）。${canPickFiles ? 'ウィンドウにファイルをドラッグ＆ドロップしても開けます。' : ''}</p></div>
        ${this.docsHtml(this.cloudy ? '楽譜の一覧' : 'この端末の楽譜（自動保存）')}`;
      case 'info': return this.infoHtml();
      case 'export': return this.exportHtml();
      case 'options': return this.app.settings.html();
      case 'account': return this.app.collab.html();
      case 'learn': return this.app.learn.html();
      case 'trash': return this.trashHtml();
      case 'news': return this.app.learn.newsHtml();
      default: return `<h1>${greet()}</h1>
        ${this.app.learn.cardHtml()}
        <div class="hm-row-h"><h2>新規</h2><button class="lnk" data-nav="new">その他のテンプレート →</button></div>
        ${this.tmplHtml(6)}
        ${this.app.learn.newsStripHtml()}
        ${this.loginStrip()}
        ${this.docsHtml('最近使った楽譜')}`;
    }
  }
  tmplHtml(n) {
    const list = [{ id: 'blank', ja: '白紙（ピアノ）', insts: ['piano'] }, ...TEMPLATES.filter(t => t.id !== 'piano')].slice(0, n + 1);
    return `<div class="hm-tmpl">${list.map(t => `<button class="tcard" data-tmpl="${t.id}"><div class="tc-th" data-tth="${t.id}"></div><span>${esc(t.ja)}</span><small>${esc(t.insts.map(i => INST[i]?.ja).join('・'))}</small></button>`).join('')}
      <button class="tcard wizard" data-act="wizard"><div class="tc-th plus">＋</div><span>楽器を選んで作る…</span><small>Alt+N</small></button></div>`;
  }
  get cloudy() { const a = this.app; return a.sandbox ? !!a.cloud.demo : !!a.collab.uid; }
  // ログインしていない人への案内（×で消せる）。前の版の ID のままの人には、メールアドレスの登録を
  loginStrip() {
    const a = this.app, u = a.collab.account?.user; if (a.sandbox) return '';
    if (u) return u.email || !u.login ? '' : `<div class="hm-cloud"><i>${CLOUD_I.ok}</i><p><b>ログインが、メールアドレスに変わりました</b><small>今の ID でも入れますが、アドレスを登録しておくと忘れずにすみます。</small></p><button class="btn primary" data-nav="account">登録する</button></div>`;
    let off = false; try { off = localStorage.getItem('kanade.noCloudCard') === '1'; } catch (e) { /* 使えない環境 */ }
    return off ? '' : `<div class="hm-cloud"><i>${CLOUD_I.up}</i><p><b>楽譜をクラウドに保存できます</b><small>ログインすると、iPad でも PC でも同じ楽譜の続きを書けます。今は、この端末だけに保存されています。</small></p><button class="btn primary" data-act="login">ログイン・新しく作る</button><button class="tb icon" data-act="noCloud" title="この案内を消す">${NAV_I.close}</button></div>`;
  }
  trashBtn() { const n = this.cloudy ? this.app.cloud.trash().length : 0; return `<button class="tb hm-trash" id="hmTrash" data-nav="trash" title="ゴミ箱"${this.cloudy ? '' : ' hidden'}>${NAV_I.trash}<span>ゴミ箱${n ? `（${n}）` : ''}</span></button>`; }
  trashHtml() {
    const list = this.app.cloud.trash(), left = (d) => Math.max(1, 30 - Math.floor((Date.now() - d.trash) / 86400e3));
    return `<h1>ゴミ箱</h1><p class="hm-lead">入れてから30日たつと、自動で完全に消えます。それまでは、元に戻せます。</p>
      ${list.length ? `<div class="hm-list tr">${list.map(d => `<div class="hl-r"><span class="hl-n"><b>${esc(d.title || '無題')}</b></span><span>あと${left(d)}日</span><span class="tr-b"><button class="btn sm" data-untrash="${esc(d.id)}">元に戻す</button><button class="btn sm danger" data-erase="${esc(d.id)}">完全に消す</button></span></div>`).join('')}</div>` : '<p class="hm-empty">ゴミ箱は空です。</p>'}
      <p class="cl-links"><button class="lnk" data-nav="home">楽譜の一覧に戻る</button></p>`;
  }
  stBadge(d) { const s = (this.cloudy || d.st === 'out') && !(d.st === 'local' && d.collabId) && ST[d.st]; return s ? `<i class="stb ${d.st}" title="${s[2]}">${CLOUD_I[s[0]]}${s[1] ? `<span>${s[1]}</span>` : ''}</i>` : ''; }
  shareBadge(d) { return d.shared ? `<i class="pin" title="${d.owner ? esc(d.owner) + ' さんの楽譜' : '共有中'}${d.online ? `（今 ${d.online}人が開いています）` : ''}">${NAV_I.shared}</i>` : ''; }
  docsHtml(title) {
    return `<div class="hm-row-h"><h2>${title}</h2>${this.app.cloud.html()}
      <div class="hm-tools">${this.trashBtn()}<label class="hm-search">${NAV_I.search}<input id="hmSearch" type="search" placeholder="楽譜を検索" value="${esc(this.q)}"></label>
      <button class="tb icon${this.listMode === 'grid' ? ' on' : ''}" data-act="grid" title="カードで表示">${NAV_I.grid}</button><button class="tb icon${this.listMode === 'list' ? ' on' : ''}" data-act="list" title="一覧で表示">${NAV_I.list}</button></div></div>
      <div id="hmDocs">${this.docsInner()}</div>`;
  }
  docsInner() {
    const q = this.q.trim().toLowerCase();
    let docs = (this.docs || []).filter(d => !q || (d.title || '').toLowerCase().includes(q) || (d.fileName || '').toLowerCase().includes(q));
    docs = [...docs.filter(d => d.pinned), ...docs.filter(d => !d.pinned)];
    if (!docs.length) return `<p class="hm-empty">${q ? '見つかりません' : 'まだ楽譜がありません。上のテンプレートから作ってみましょう。'}</p>`; const other = !q && this.app.cloud.others ? `<p class="cl-note">この端末には、ほかのアカウントの楽譜が ${this.app.cloud.others}曲あります（そのアカウントでログインすると出ます）。</p>` : '';
    const cur = this.canBack ? this.app.docId : null;
    if (this.listMode === 'list') {
      return `<div class="hm-list"><div class="hl-h"><span>名前</span><span>更新</span><span>パート</span><span></span></div>${docs.map(d => `<div class="hl-r${d.id === cur ? ' cur' : ''}" data-doc="${d.id}"><span class="hl-n">${d.pinned ? `<i class="pin">${NAV_I.pin}</i>` : ''}${this.shareBadge(d)}<b>${esc(d.title || '無題')}</b>${d.fileName ? `<small>${esc(d.fileName)}</small>` : ''}</span><span>${this.stBadge(d)}${ago(d.updated)}</span><span>${esc(d.summary || '')}</span><button class="tb icon" data-more="${d.id}" title="その他">${NAV_I.more}</button></div>`).join('')}</div>${other}`;
    }
    return `<div class="hm-grid">${docs.map(d => `<div class="dcard${d.id === cur ? ' cur' : ''}" data-doc="${d.id}"><div class="dc-th" data-th="${d.id}" data-up="${d.updated}"></div><div class="dc-b"><b>${d.pinned ? `<i class="pin">${NAV_I.pin}</i>` : ''}${this.shareBadge(d)}<span>${esc(d.title || '無題')}</span></b><small>${this.stBadge(d)}${ago(d.updated)}${d.summary ? ' · ' + esc(d.summary) : ''}</small></div><button class="tb icon dc-more" data-more="${d.id}" title="その他">${NAV_I.more}</button></div>`).join('')}</div>${other}`;
  }
  renderDocs() { const el = this.el.querySelector('#hmDocs'); if (el) { el.innerHTML = this.docsInner(); this.fillThumbs(); } }

  infoHtml() {
    const a = this.app, sc = a.score, m = sc.meta;
    let notes = 0;
    for (const p of sc.parts) for (const st of p.staves) for (const sm of st.measures) for (const v of sm.voices) for (const ev of v || []) if (!ev.rest) notes++;
    return `<h1>情報</h1><div class="hm-info">
      <div class="hi-form">
        <label class="field"><span>タイトル</span><input data-meta="title" value="${esc(m.title)}"></label>
        <label class="field"><span>サブタイトル</span><input data-meta="subtitle" value="${esc(m.subtitle)}"></label>
        <div class="row"><label class="field"><span>作曲者</span><input data-meta="composer" value="${esc(m.composer)}"></label><label class="field"><span>作詞者</span><input data-meta="lyricist" value="${esc(m.lyricist)}"></label></div>
        <div class="row"><label class="field"><span>編曲者</span><input data-meta="arranger" value="${esc(m.arranger)}"></label><label class="field"><span>著作権（1ページ目の下）</span><input data-meta="copyright" value="${esc(m.copyright)}"></label></div>
        <p class="hm-lead">入力するとすぐ楽譜に反映されます。</p>
      </div>
      <div class="hi-side">
        <div class="hi-th" data-th="${a.docId}" data-up="now"></div>
        <dl><dt>パート</dt><dd>${sc.parts.length}（${esc(sc.parts.map(p => p.name).join('、'))}）</dd><dt>小節</dt><dd>${sc.measures.length}</dd><dt>音符</dt><dd>${notes}</dd><dt>ページ</dt><dd>${a.L?.pages.length || 1}</dd>
        <dt>保存先</dt><dd>${a.fileName ? esc(a.fileName) + (a.fileDirty ? '（未保存の変更あり）' : '') : a.saveInfo()?.icon === 'dev' || !a.collab.on ? 'この端末だけ（自動保存）' : `クラウドとこの端末（自動保存）<br><small>${esc(a.saveInfo()?.ja)}</small>`}</dd></dl>
      </div></div>`;
  }
  exportHtml() {
    const item = (act, ja, desc) => `<button class="ex" data-act="${act}"><b>${ja}</b><small>${desc}</small></button>`;
    return `<h1>書き出し</h1><div class="hm-ex">
      ${item('exKanade', '.kanade ファイル', 'KANADE の情報を全部そのまま。iPad ⇄ PC の受け渡しにも')}
      ${item('exXml', 'MusicXML', 'Finale・MuseScore・Dorico などほかの楽譜ソフトへ')}
      ${item('exMidi', 'MIDI ファイル（.mid）', 'DAW（Cubase・Logic・GarageBand など）へ。反復・強弱・表情込み')}
      ${item('exWav', 'オーディオ（.wav）', '演奏をまるごと音声ファイルに')}
      ${item('exPdf', 'PDF / 印刷', '印刷の画面で「PDF に保存」を選びます')}
      ${item('exPng', '画像（PNG）', 'ページごとの画像。SNS やメッセージに')}
      ${item('exSvg', 'SVG', '拡大してもきれいな図。資料づくりに')}
    </div>`;
  }
  // ───────── サムネイル（ページ1の上のほう） ─────────
  async fillThumbs() {
    const a = this.app, els = [...this.el.querySelectorAll('[data-th], [data-tth]')];
    for (const el of els) {
      await new Promise(r => setTimeout(r, 0));
      if (!el.isConnected) continue;
      if (el.dataset.tth) { el.innerHTML = this.tmplThumb(el.dataset.tth); continue; }
      const id = el.dataset.th, key = id + ':' + el.dataset.up;
      let svg = this.thumbs.get(key);
      if (!svg) {
        let score;
        if (id === this.app.docId && this.app.score) score = this.app.score;
        else if (id.startsWith('demo')) score = a.cloud.demo?.docs.find(d => d.id === id)?.score;
        else if (id.startsWith('cloud:')) { el.innerHTML = `<span class="th-c">${CLOUD_I.down}</span>`; continue; }
        else { const d = await storage.get(id).catch(() => null); score = d?.score; }
        if (!score) continue;
        svg = this.thumbSvg(score);
        if (el.dataset.up !== 'now') this.thumbs.set(key, svg);
      }
      el.innerHTML = svg;
    }
  }
  thumbSvg(score) {
    try {
      const L = layoutScore(score, { measureText: this.app.measureText });
      const pg = L.pages[0];
      const h = pg.w * 0.62;
      return `<svg class="page thumb" viewBox="0 0 ${pg.w} ${h}" preserveAspectRatio="xMidYMin slice">${pg.svg}</svg>`;
    } catch (e) { console.warn(e); return ''; }
  }
  // テンプレート：最初の段だけを大きく見せる
  tmplThumb(id) {
    if (this.tmplThumbs.has(id)) return this.tmplThumbs.get(id);
    const t = id === 'blank' ? { insts: ['piano'] } : TEMPLATES.find(x => x.id === id);
    const sc = createScore({ insts: t.insts, title: '', measures: 12 });
    let svg = '';
    try {
      const L = layoutScore(sc, { measureText: this.app.measureText });
      const sy = L.systems[0], pg = L.pages[0];
      const x0 = 2, y0 = sy.top - 5, w = pg.w - 4, h = Math.max(w * 150 / 210, sy.bottom - sy.top + 10);
      svg = `<svg class="page thumb" viewBox="${x0} ${y0 - (h - (sy.bottom - sy.top + 10)) / 2} ${w} ${h}" preserveAspectRatio="xMidYMid meet">${pg.svg}</svg>`;
    } catch (e) { console.warn(e); }
    this.tmplThumbs.set(id, svg);
    return svg;
  }

  // ───────── 操作 ─────────
  async onClick(e) {
    const a = this.app;
    if (a.learn.onClick(e)) return;
    if (this.page === 'account' && a.collab.onClick(e)) return;
    const nv = e.target.closest('[data-nav]');
    if (nv) { this.page = nv.dataset.nav; if (this.page === 'account') a.collab.acTab = null; return this.render(); }
    const un = e.target.closest('[data-untrash]'), er = e.target.closest('[data-erase]');
    if (un) return a.collab.run(un, async () => { await a.cloud.restore(un.dataset.untrash); a.toast('元に戻しました'); await this.reload(); });
    if (er) { if (confirm('完全に消しますか？ もう元に戻せません。')) a.collab.run(er, async () => { await a.cloud.erase(er.dataset.erase); a.toast('完全に消しました'); await this.reload(); }); return; }
    const more = e.target.closest('[data-more]');
    if (more) { e.stopPropagation(); return this.docMenu(more.dataset.more, more); }
    const tm = e.target.closest('[data-tmpl]');
    if (tm) return this.newFrom(tm.dataset.tmpl);
    const dc = e.target.closest('[data-doc]');
    if (dc) return this.openDoc(dc.dataset.doc);
    const th = e.target.closest('[data-theme]');
    if (th) { a.setTheme(th.dataset.theme); return this.render(); }
    const ar = e.target.closest('[data-arr]');
    if (ar) { a.setArrange(ar.dataset.arr); return this.render(); }
    const act = e.target.closest('[data-act]')?.dataset.act;
    switch (act) {
      case 'back': return this.hide();
      case 'wizard': return a.dialogs.newScore();
      case 'pick': return a.openFileDialog();
      case 'joinLink': return a.collab.openJoin();
      case 'login': return a.collab.showAccount('in');
      case 'noCloud': try { localStorage.setItem('kanade.noCloudCard', '1'); } catch (err) { /* 使えない環境 */ } return this.el.querySelector('.hm-cloud')?.remove();
      case 'save': await a.saveToFile(); return this.render();
      case 'saveAs': await a.saveToFile(true); return this.render();
      case 'print': this.hide(); return a.print();
      case 'close': this.canBack = false; this.page = 'home'; this.docs = await a.cloud.docs(); return this.render();
      case 'help': return a.learn.open('course');
      case 'ver': return this.verTap();
      case 'install': return a.install();
      case 'grid': case 'list': this.listMode = act; try { localStorage.setItem('kanade.homeList', act); } catch (err) { /* 使えない環境 */ } return this.render();
      case 'exKanade': return a.saveToFile(true);
      case 'exXml': return a.exportXML();
      case 'exMidi': return a.tools.exportMidi();
      case 'exWav': return a.tools.exportWav();
      case 'exPdf': this.hide(); return a.print();
      case 'exPng': return a.exportImage('png');
      case 'exSvg': return a.exportImage('svg');
    }
  }
  bindInfoInputs() { /* 下の change で処理 */ }
  async newFrom(tid) {
    const t = tid === 'blank' ? { id: 'piano', insts: ['piano'] } : TEMPLATES.find(x => x.id === tid);
    this.app.dialogs.newScore(false, t.id);
  }
  async openDoc(id) {
    const a = this.app, d = (this.docs || []).find(x => x.id === id);
    if (id.startsWith('demo')) return a.toast('練習用の一覧なので、開きません');
    if (a.guide.active) a.guide.leave();
    if (this.canBack && id === a.docId) return this.hide();
    await a.save();
    try {
      if (id.startsWith('cloud:')) { a.toast('クラウドから読み込んでいます…', 8000); id = await a.cloud.local(d || { id, cid: id.slice(6) }); a.toast('開きました', 800); } else if (id !== a.docId) await a.cloud.release(id);
    } catch (e) { return a.toast(e.net ? 'この楽譜は、まだこの端末に入っていません。ネットにつないでから開いてください' : e.message, 3500); }
    const doc = await storage.get(id);
    if (!doc) return a.toast('開けませんでした');
    a.openDoc(doc);
    this.canBack = true;
    this.hide();
    a.view.resetZoom(); a.relayout(); a.view.scroller.scrollTo({ top: 0, left: 0 });
  }
  docMenu(id, anchor) {
    const a = this.app, cl = a.cloud, d = (this.docs || []).find(x => x.id === id);
    if (!d) return;
    const go = (f) => () => a.collab.run(null, f), demo = !!cl.demo, inCloud = demo || (!!d.cid && !!a.collab.uid && !d.fresh && d.st !== 'local' && d.st !== 'out');
    a.dialogs.menu(anchor, [
      { head: esc(d.title || '無題') + (d.owner ? `（${esc(d.owner)} さん）` : '') },
      { label: '開く', run: () => this.openDoc(id) },
      ...(d.role === 'view' ? [] : [{ label: '名前の変更…', run: () => a.dialogs.ask('名前の変更', '楽譜のタイトル', d.title || '', (v) => { if (v) a.collab.run(null, () => this.rename(d, v)); }) }]),
      { label: '複製を作る', run: go(async () => {
        if (demo) return a.toast('練習用の一覧なので、複製は作りません');
        const doc = await storage.get(await cl.local(d)); if (!doc) return; const sc = JSON.parse(JSON.stringify(doc.score)); sc.meta.title = (sc.meta.title || '無題') + ' のコピー';
        await storage.put({ id: storage.newId(), title: sc.meta.title, updated: Date.now(), score: sc, local: !!doc.local }); await this.reload(); a.toast('複製しました'); cl.soon(0);
      }) },
      { label: d.pinned ? 'ピン留めを外す' : 'ピン留め（いちばん上に）', run: go(async () => { if (inCloud) await cl.pin(d, !d.pinned); else await this.patchDoc(id, (doc) => { doc.pinned = !doc.pinned; }, true); await this.reload(); }) },
      ...(a.collab.uid && d.st === 'local' && !d.cid ? [{ label: 'クラウドに保存する', run: go(async () => { if (id === a.docId) { a.localOnly = false; a.collab.adopt(); await a.save(); } else await this.patchDoc(id, (doc) => { doc.local = false; }, true); await this.reload(); cl.soon(0); a.toast('クラウドに保存します'); }) }] : []),
      '-',
      { label: inCloud ? (d.mine ? 'ゴミ箱に入れる' : '一覧から外す…') : '削除…', run: go(() => this.removeDoc(d, inCloud)) },
    ]);
  }
  async rename(d, v) {
    const a = this.app, cl = a.cloud;
    if (cl.demo) { d.title = v; return this.reload(); }
    if (d.id === a.docId) { a.edit('名前の変更', () => { a.score.meta.title = v; }); a.updateTitle(); await a.save(); return this.reload(); }
    const id = await cl.local(d); await cl.release(id);
    await this.patchDoc(id, (doc) => { doc.title = v; doc.score.meta.title = v; if (doc.collab) doc.collab.dirty = true; }); cl.soon(0);
  }
  // 消す：自分のクラウドの楽譜 = ゴミ箱へ（30日は戻せる）/ 人の楽譜 = 自分の一覧から外す / この端末だけの楽譜 = その場で消す
  async removeDoc(d, inCloud) {
    const a = this.app, cl = a.cloud, name = `「${d.title || '無題'}」`, open = d.id === a.docId && !a.sandbox;
    if (open && this.canBack) return a.toast('開いている楽譜は消せません（「閉じる」してから）', 2600);
    const ask = !inCloud ? (d.st === 'out' ? `${name}の、この端末の写しを消しますか？\nクラウドには残っているので、ログインすると、また開けます。${d.dirty || d.fresh ? '\n\n注意：まだクラウドに送っていない変更は、消えてしまいます。' : ''}` : d.cid && !d.fresh ? `${name}を、この端末から削除しますか？\n共有は続いているので、リンクから、また開けます。` : `${name}を削除しますか？（元に戻せません）`)
      : !d.mine ? `${name}を、自分の一覧から外しますか？\n持ち主の楽譜は、そのまま残ります。` : d.shared ? `${name}は、ほかの人と共有しています。\nゴミ箱に入れると、ほかの人も開けなくなります。入れますか？` : null;
    if (ask && !confirm(ask)) return;
    if (open) { await a.save(); a.newBlank(); }
    if (!inCloud) await storage.remove(d.id);
    else if (d.mine) { try { await cl.toTrash(d); } finally { await this.reload(); } a.toast('ゴミ箱に入れました。30日間は、元に戻せます', 2600); }
    else { await a.collab.api('doc/leave', { id: d.cid }); if (!d.id.startsWith('cloud:')) await storage.remove(d.id); await cl.refresh(); }
    await this.reload();
  }
  async patchDoc(id, fn, keepTime = false) {
    const doc = await storage.get(id);
    if (!doc) return;
    fn(doc);
    if (!keepTime) doc.updated = Date.now();
    await storage.put(doc);
    await this.reload();
  }
}
