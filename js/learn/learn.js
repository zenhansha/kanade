// 使い方：はじめてコース（starter）と、やりたいことから探すヘルプ。レッスンは「短い動画 → 練習用の楽譜でやってみる」
//   ・画面はホーム画面の1ページ（home.page = 'learn' / 'news'）。レッスンの窓（動画・ボタン）は .lv
//   ・進み具合は、この端末の中だけに覚える（localStorage 'kanade.learn'）
import { LESSONS, LESSON, COURSE, CHAPTERS } from './lessons.js';
import { RELEASES } from '../changelog.js';
import { VERSION } from '../version.js';
import { KEY_CMDS, keysOf } from '../ui/keys.js';
import { SYMBOLS, CATEGORIES, iconHtml } from '../ui/symbols.js';
import { PREF_DEFS, PREF_GROUPS, showCombo } from '../prefs.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sv = (d, c = 'lsvg') => `<svg viewBox="0 0 24 24" class="${c}"><path d="${d}"/></svg>`;
const I = { play: sv('M8 5v14l11-7z'), check: sv('M5 12.5l4.5 4.5L19 7'), hand: sv('M9 11V5.5a1.5 1.5 0 0 1 3 0V11M12 10.5a1.5 1.5 0 0 1 3 0V12M15 11.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2l-3-4.2a1.4 1.4 0 0 1 2.2-1.7L9 15'), search: sv('M11 4a7 7 0 1 0 .1 0M21 21l-5-5'), close: sv('M6 6l12 12M18 6 6 18'), pin: sv('M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21zM12 7a2.5 2.5 0 1 0 .1 0') };
// 検索用に文字をそろえる：全角/半角・大文字/小文字・カタカナ/ひらがなを区別しない
export const fold = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[・ー\-_/（）()「」]/g, '');
const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\{(\w+)(:[^}]*)?\}/g, '');

export class Learn {
  constructor(app) {
    this.app = app;
    this.tab = 'course';
    this.q = '';
    this.p = { done: {}, step: {}, last: null, seen: {} };
    try { Object.assign(this.p, JSON.parse(localStorage.getItem('kanade.learn') || '{}')); } catch (e) { /* 使えない環境 */ }
    this.index = LESSONS.map(l => ({ l, a: fold(l.title), b: fold(l.kw), c: fold(l.desc + ' ' + l.steps.map(s => strip(s.t) + strip(s.m)).join(' ')) }));
  }
  save() { try { localStorage.setItem('kanade.learn', JSON.stringify(this.p)); } catch (e) { /* 使えない環境 */ } }
  get courseLeft() { return COURSE.filter(id => !this.p.done[id]).length; }
  // 次にやるレッスン：途中で止めたもの → まだのもの
  nextId() { const l = this.p.last; return l && COURSE.includes(l) && !this.p.done[l] ? l : COURSE.find(id => !this.p.done[id]) || null; }

  open(tab = 'course') { this.tab = tab; this.app.home.show('learn'); }

  // ───────── ページ ─────────
  html() {
    const tabs = [['course', 'はじめてコース'], ['find', 'やりたいことから探す'], ['keys', 'ショートカットキー']];
    return `<h1>使い方</h1><div class="ln-tabs" role="tablist">${tabs.map(([k, l]) => `<button class="chip${this.tab === k ? ' on' : ''}" data-ln="tab:${k}">${l}</button>`).join('')}</div>
      <div class="ln-body">${this.tab === 'course' ? this.courseHtml() : this.tab === 'find' ? this.findHtml() : this.keysHtml()}</div>`;
  }
  // ホームの最初のページに出す、はじめての人向けのカード
  cardHtml() {
    if (this.p.hideCard || !this.courseLeft) return '';
    const n = COURSE.length, done = n - this.courseLeft, id = this.nextId();
    return `<div class="ln-card"><div class="ln-card-t"><b>${done ? 'はじめてコースの続き' : 'はじめての方へ'}</b><span>${done ? `${done} / ${n} まで終わりました。次は「${esc(LESSON[id].title)}」です。` : '短い動画を見て、練習用の楽譜でそのまま試せます。1つ1〜2分です。'}</span></div>
      <button class="hbtn primary" data-ln="go:${id}">${done ? '続きから' : 'コースを始める'}</button><button class="lnk" data-ln="hidecard" title="このカードを出さない（「使い方」からいつでも開けます）">閉じる</button></div>`;
  }
  courseHtml() {
    const n = COURSE.length, done = n - this.courseLeft, id = this.nextId();
    const st = id ? this.p.step[id] || 0 : 0;
    let no = 0;
    const chs = CHAPTERS.filter(c => COURSE.some(x => LESSON[x].course === c.id));
    return `<div class="ln-top"><div class="ln-prog"><b>${done} / ${n}</b><div class="ln-bar"><i style="width:${(done / n) * 100}%"></i></div></div>
      ${id ? `<button class="hbtn primary ln-go" data-ln="go:${id}">${I.play}<span>${done || st ? '続きから' : '始める'}：${esc(LESSON[id].title)}${st ? `（手順 ${st + 1} から）` : ''}</span></button>` : '<p class="ln-all">全部終わりました！もっとくわしいことは「やりたいことから探す」で見られます。</p>'}
      <p class="hm-lead">動画を見てから、練習用の楽譜で実際にやってみます。練習の楽譜は残らないので、何を押しても大丈夫です。順番どおりでなくても、好きなところから始められます。</p></div>
      ${chs.map(c => `<h2 class="ln-ch">${esc(c.ja)}</h2><div class="ln-list">${COURSE.filter(x => LESSON[x].course === c.id).map(x => this.rowHtml(LESSON[x], ++no, x === id)).join('')}</div>`).join('')}`;
  }
  rowHtml(l, no = null, cur = false) {
    const d = this.p.done[l.id], st = this.p.step[l.id];
    return `<button class="ln-row${cur ? ' cur' : ''}${d ? ' done' : ''}" data-ln="view:${l.id}"><span class="ln-no">${d ? I.check : no ?? I.play}</span><span class="ln-t"><b>${esc(l.title)}</b><small>${esc(l.desc)}</small></span>${st && !d ? `<span class="ln-st">手順 ${st + 1} から</span>` : ''}</button>`;
  }
  findHtml() {
    return `<label class="hm-search ln-search">${I.search}<input id="lnQ" type="search" placeholder="やりたいこと（例：歌詞、移調、1番だけくり返す、印刷）" value="${esc(this.q)}" autocomplete="off"></label><div id="lnHits">${this.hitsHtml()}</div>`;
  }
  search(q) {
    const ws = q.trim().split(/[\s　]+/).map(fold).filter(Boolean);
    if (!ws.length) return null;
    const rate = (xs) => ws.reduce((s, w) => { const v = Math.max(...xs.map(([t, k]) => (t === w ? k * 2 : t.startsWith(w) ? k * 1.4 : t.includes(w) ? k : 0))); return s < 0 || !v ? -1 : s + v; }, 0);
    const lessons = this.index.map(x => ({ l: x.l, s: rate([[x.a, 10], [x.b, 7], [x.c, 2]]) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).map(x => x.l);
    const cmds = this.places().map(c => ({ c, s: rate([[fold(c.ja), 6], [fold(c.kw), 3]]) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).map(x => x.c);
    const pf = PREF_DEFS.filter(d => d.g).map(d => ({ d, s: rate([[fold(d.ja), 6], [fold(d.sub), 2]]) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).map(x => x.d);
    return { lessons, cmds, pf };
  }
  // リボンのボタンと記号の全部（場所の案内つき）
  places() {
    if (this.pl) return this.pl;
    const rb = this.app.ribbon;
    const cmds = Object.values(rb.cmds).filter(c => !c.special && c.ja && !String(c.id).startsWith('sym:')).map(c => ({ id: c.id, at: 'cmd:' + c.id, ja: c.ja.replace(/\u200b/g, ''), kw: (c.title || '') + ' ' + c.tab, where: `${c.tab}タブ${c.group ? ' › ' + c.group : ''}`, icon: c.icon || '', title: c.title }));
    const syms = SYMBOLS.map(s => { const c = CATEGORIES.find(x => x.id === s.cat); return { id: 'sym:' + s.id, at: 'sym:' + s.id, ja: s.ja, kw: (s.kw || '') + ' ' + c.ja, where: '記号 › ' + c.ja, icon: iconHtml(s.icon), title: s.ja }; });
    return (this.pl = [...cmds, ...syms]);
  }
  hitsHtml() {
    const h = this.search(this.q);
    if (!h) {
      const pop = ['音符を消す', '和音', 'くり返し', '歌詞', 'コードネーム', '移調', 'パート譜', '印刷', 'MIDI', '連符', '投げ縄', 'テンポ'];
      return `<div class="chips ln-pop">${pop.map(p => `<button class="chip" data-ln="q:${esc(p)}">${esc(p)}</button>`).join('')}</div>
        ${CHAPTERS.map(c => { const L = LESSONS.filter(l => l.ch === c.id); return L.length ? `<details class="ln-sec"><summary>${esc(c.ja)}<small>${L.length}</small></summary><div class="ln-list">${L.map(l => this.rowHtml(l)).join('')}</div></details>` : ''; }).join('')}
        <p class="hm-lead">ほかに、ボタンと記号 ${this.places().length} 個の場所も、名前で探せます。</p>`;
    }
    const { lessons, cmds, pf } = h;
    if (!lessons.length && !cmds.length && !pf.length) return '<p class="hm-empty">見つかりませんでした。短いことば（例：「消す」「休符」「大きさ」）で探してみてください。</p>';
    return `${lessons.length ? `<div class="ln-list">${lessons.slice(0, 20).map(l => this.rowHtml(l)).join('')}</div>` : ''}
      ${cmds.length ? `<h2 class="ln-ch">ボタン・記号の場所</h2><div class="ln-places">${cmds.slice(0, 24).map(c => `<button class="ln-pl" data-ln="place:${esc(c.id)}"><span class="ri">${c.icon}</span><span>${esc(c.ja)}<small>${esc(c.where)}</small></span>${I.pin}</button>`).join('')}</div>` : ''}
      ${pf.length ? `<h2 class="ln-ch">環境設定</h2><div class="ln-places">${pf.slice(0, 10).map(d => `<button class="ln-pl" data-ln="pref:${d.g}:${d.id}"><span>${esc(d.ja)}<small>環境設定 › ${esc(PREF_GROUPS.find(g => g.id === d.g).ja)}</small></span></button>`).join('')}</div>` : ''}`;
  }
  keysHtml() {
    let g = null, h = '';
    for (const c of KEY_CMDS) {
      const ks = keysOf(c.id);
      if (!ks.length) continue;
      if (c.g !== g) { h += `${g ? '</div>' : ''}<h2 class="ln-ch">${esc(c.g)}</h2><div class="ln-keys">`; g = c.g; }
      h += `<div><span>${esc(c.ja)}</span><span>${ks.map(k => `<kbd>${esc(showCombo(k))}</kbd>`).join(' ')}</span></div>`;
    }
    return `<p class="hm-lead">キーは「環境設定 → ショートカットキー」で好きなものに変えられます。</p><button class="hbtn" data-ln="pref:keys">キーを変える</button> <button class="hbtn" data-ln="finale">Finale との対応を見る</button>${h}</div>`;
  }

  // ───────── 新機能 ─────────
  // ホームの最初のページの「新機能」の欄
  newsStripHtml() {
    const r = RELEASES.find(x => x.title && x.items.some(i => i.kind === 'new'));
    if (!r) return '';
    const its = RELEASES.flatMap(x => x.items.filter(i => i.kind === 'new').map(i => ({ ...i, v: x.v }))).slice(0, 4);
    return `<div class="hm-row-h"><h2>新機能</h2><button class="lnk" data-nav="news">全部見る（バージョン ${VERSION}） →</button></div>
      <div class="nw-strip">${its.map(i => `<button class="nw-mini" data-ln="${i.lesson ? 'news:' + i.lesson : 'nav:news'}"><small>${esc(i.v)}</small><b>${esc(i.ja)}</b></button>`).join('')}</div>`;
  }
  newsHtml() {
    return `<h1>新機能</h1><p class="hm-lead">今のバージョンは ${VERSION} です。「チェック」を押すと短い動画が見られて、そのあと実際に試せます。</p>${this.releasesHtml(RELEASES, 2)}`;
  }
  // 版の一覧：見出しのある版（最初の n 個は開いておく）。こまかな直しだけの版は、続いているものをまとめて閉じておく
  releasesHtml(L, n = 2) {
    let h = '', k = 0;
    for (let i = 0; i < L.length; i++) {
      if (L[i].title) { h += this.releaseHtml(L[i], k++ < n); continue; }
      let j = i; while (j + 1 < L.length && !L[j + 1].title) j++;
      const g = L.slice(i, j + 1), only = g.length === L.length;
      h += `<details class="nw-rel nw-small"${only ? ' open' : ''}><summary><b>${esc(g.length > 1 ? `${g[g.length - 1].v} 〜 ${g[0].v}` : g[0].v)}</b><span>こまかな直し・作業の記録</span><small>${esc(g[0].date)}</small></summary>
        ${g.map(r => `<div class="nw-s"><b>${esc(r.v)}</b><ul>${r.items.map(x => `<li>${esc(x.ja)}</li>`).join('')}</ul></div>`).join('')}</details>`;
      i = j;
    }
    return h;
  }
  releaseHtml(r, open = true) {
    const of = (k) => r.items.filter(i => i.kind === k), nw = of('new'), bt = of('better'), fx = of('fix');
    const list = (ja, L) => L.length ? `<h3>${ja}</h3><ul>${L.map(i => `<li><b>${esc(i.ja)}</b>${i.desc ? `<span>${esc(i.desc)}</span>` : ''}${i.lesson ? ` <button class="lnk" data-ln="news:${i.lesson}">チェック</button>` : ''}</li>`).join('')}</ul>` : '';
    return `<details class="nw-rel"${open ? ' open' : ''}><summary><b>${esc(r.v)}</b><span>${esc(r.title)}</span><small>${esc(r.date)}</small></summary>
      ${nw.length ? `<div class="nw-cards">${nw.map(i => `<div class="nw-card${i.lesson && this.p.seen[i.lesson] ? ' seen' : ''}"><b>${esc(i.ja)}</b><p>${esc(i.desc || '')}</p>${i.lesson && LESSON[i.lesson] ? `<button class="btn${this.p.seen[i.lesson] ? '' : ' primary'}" data-ln="news:${i.lesson}">${this.p.seen[i.lesson] ? I.check + '<span>もう一度見る</span>' : '<span>チェック</span>'}</button>` : ''}</div>`).join('')}</div>` : ''}
      ${list('よくなったところ', bt)}${list('直したところ', fx)}</details>`;
  }

  // ───────── 押したとき（ホーム画面・レッスンの窓・更新の窓で共通） ─────────
  onClick(e) {
    const b = e.target.closest('[data-ln]');
    if (!b) return false;
    const [k, ...r] = b.dataset.ln.split(':'), v = r.join(':'), a = this.app;
    // 練習の途中で別のレッスンを開いたら、今の練習は終わりにする
    if (a.guide.active && ['view', 'go', 'news', 'place'].includes(k)) a.guide.finish(false);
    if (k === 'tab') { this.tab = v; a.home.render(); if (v === 'find' && matchMedia('(pointer: fine)').matches) a.home.el.querySelector('#lnQ')?.focus(); }
    else if (k === 'view') this.view(v, this.tab === 'course' ? 'course' : 'find');
    else if (k === 'go') this.view(v, 'course');
    else if (k === 'news') this.view(v, 'news');
    else if (k === 'nav') { a.home.page = v; a.home.render(); }
    else if (k === 'q') { this.q = v; a.home.render(); }
    else if (k === 'hidecard') { this.p.hideCard = true; this.save(); a.home.render(); a.toast('「使い方」からいつでも始められます'); }
    else if (k === 'place') this.place(v);
    else if (k === 'pref') { const [sec, id] = v.split(':'); a.settings.open(sec); if (id) setTimeout(() => { const el = a.home.el.querySelector(`[data-pf="${id}"]`)?.closest('.pf-row'); el?.scrollIntoView({ block: 'center' }); el?.classList.add('flash'); }, 250); }
    else if (k === 'finale') a.dialogs.finaleKeys();
    return true;
  }
  onInput(e) {
    if (e.target.id !== 'lnQ') return false;
    this.q = e.target.value;
    this.app.home.el.querySelector('#lnHits').innerHTML = this.hitsHtml();
    return true;
  }
  // ボタンや記号の場所を、練習用の楽譜の上で見せる（レッスンのない操作も全部これで分かる）
  place(id) {
    const c = this.places().find(x => x.id === id);
    if (!c) return;
    const sym = id.startsWith('sym:');
    const l = { id: 'place', title: c.ja, desc: c.where, score: 'melody', place: true, setup: (a) => { const ev = a.score.parts[0].staves[0].measures[0].voices[0][0]; a.selectEvent(ev.id); },
      steps: [{ t: `「${esc(c.ja)}」は、ここです。{tap}して試せます`, m: `${esc(c.where)}${c.title && c.title !== c.ja ? '<br>' + esc(c.title) : ''}`, at: c.at }, { t: sym ? '選んでいた音符のところに付きました' : 'こうなります', m: '練習用の楽譜なので、いろいろ押して大丈夫です。終わったら「できた！」を押してください。', info: true }] };
    this.run(l, 0, { from: 'find' });
  }

  // ───────── レッスンの窓（動画 → やってみる） ─────────
  // from: course（コース） / find（使い方） / news（新機能・更新の窓）
  view(id, from = 'find', state = 'video') {
    const l = LESSON[id];
    if (!l) return;
    this.close();
    const ci = from === 'course' ? COURSE.indexOf(id) : -1, prev = ci > 0 ? COURSE[ci - 1] : null, next = ci >= 0 ? COURSE[ci + 1] : null;
    const st = this.p.step[id] || 0, news = from === 'news';
    const el = this.lv = document.createElement('div');
    el.className = 'lv';
    const tryJa = news ? '試してみる' : 'やってみる';
    const end = state === 'done';
    el.innerHTML = `<div class="lv-box" role="dialog" aria-label="${esc(l.title)}"><header><div><small>${ci >= 0 ? `はじめてコース ${ci + 1} / ${COURSE.length}` : news ? '新機能' : '使い方'}</small><b>${esc(l.title)}</b></div><button class="tb icon" data-lv="close" title="閉じる">${I.close}</button></header>
      <div class="lv-v${end ? ' end' : ''}">
        <video playsinline muted preload="auto" poster="videos/${l.id}.jpg" ${end ? '' : 'autoplay'}><source src="videos/${l.id}.mp4" type="video/mp4"></video>
        <div class="lv-off" hidden><p>動画を読み込めません（ネットにつながっていないようです）。<br>代わりに、アプリの中で実際に動かして見せます。</p><button class="btn primary" data-lv="demo">見本を見る</button></div>
        <div class="lv-end"${end ? '' : ' hidden'}>${end ? `<div class="lv-ok">${I.check}<b>できました！</b><span>${esc(l.done || l.desc)}</span></div>` : ''}
          ${end && next ? `<button class="btn primary big" data-lv="next">次のレッスンへ：${esc(LESSON[next].title)}</button>` : end ? `<button class="btn primary big" data-lv="close">閉じる</button>` : `<button class="btn primary big" data-lv="try">${I.hand}<span>${tryJa}</span></button>`}
          <div>${end ? `<button class="btn" data-lv="try0">もう一度やってみる</button>` : ''}<button class="btn" data-lv="again">動画をもう一度見る</button></div></div>
      </div>
      <p class="lv-d">${esc(l.desc)}</p>
      <footer>${prev ? '<button class="btn" data-lv="prev">← 前</button>' : ''}<span class="lv-sp"></span>${end ? '' : `<button class="btn lv-skip" data-lv="skip">${news ? '動画をとばす' : st ? '最初からやってみる' : '動画をとばして、やってみる'}</button>${!news && st ? `<button class="btn primary" data-lv="resume">手順 ${st + 1} から続ける</button>` : ''}`}${next ? `<button class="btn" data-lv="next">${end ? '次へ →' : 'とばして次へ →'}</button>` : ''}</footer></div>`;
    document.body.appendChild(el);
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.close(true); });
    const v = el.querySelector('video'), endEl = el.querySelector('.lv-end'), off = el.querySelector('.lv-off');
    const ended = () => { endEl.hidden = false; el.querySelector('.lv-v').classList.add('end'); this.p.seen[id] = 1; this.save(); };
    v.addEventListener('ended', ended);
    v.addEventListener('click', () => (v.paused ? v.play() : v.pause()));
    const bad = () => { if (!end) { off.hidden = false; v.hidden = true; } };
    v.querySelector('source').addEventListener('error', bad); v.addEventListener('error', bad);
    if (!end) v.play().catch(() => { /* 自動で始められないときは、押して始める */ v.controls = true; });
    el.addEventListener('click', (e) => {
      if (e.target === el) return this.close(true);
      const k = e.target.closest('[data-lv]')?.dataset.lv;
      if (!k) return;
      if (k === 'close') this.close(true);
      if (k === 'try' || k === 'try0') this.run(l, 0, { from });
      if (k === 'skip') { if (news) { v.pause(); ended(); } else this.run(l, 0, { from }); }
      if (k === 'resume') this.run(l, st, { from });
      if (k === 'again') { endEl.hidden = true; el.querySelector('.lv-v').classList.remove('end'); if (off.hidden) { v.currentTime = 0; v.play(); } else this.demo(l, from); }
      if (k === 'demo') this.demo(l, from);
      if (k === 'prev') this.view(prev, from);
      if (k === 'next') this.view(next, from);
    });
    el.tabIndex = -1; el.focus({ preventScroll: true });
    this.from = from;
    if (from === 'course') { this.p.last = id; this.save(); }
  }
  close(back = false) {
    if (!this.lv) return;
    this.lv.querySelector('video')?.pause();
    this.lv.remove(); this.lv = null;
    if (back) this.refresh();
  }
  // 進み具合の表示を今のものに
  refresh() { const a = this.app; if (a.home.visible && ['home', 'learn', 'news'].includes(a.home.page)) a.home.render(); a.notice.refresh(); }

  // 練習を始める
  async run(l, step = 0, { from = 'find' } = {}) {
    const a = this.app;
    this.close();
    a.notice.hold(true);
    await a.guide.start(l, { step, onStep: (i) => { if (!l.place) { this.p.step[l.id] = i; if (COURSE.includes(l.id)) this.p.last = l.id; this.save(); } }, onEnd: (ok, _, home) => this.finished(ok, l, from, home) });
  }
  finished(ok, l, from, home) {
    const a = this.app;
    if (ok && !l.place) { this.p.done[l.id] = 1; this.p.seen[l.id] = 1; delete this.p.step[l.id]; this.save(); }
    if (home) { a.home.page = home.page; a.home.canBack = home.canBack; a.home.el.hidden = false; document.body.classList.add('home-open'); a.home.render(); }
    a.notice.hold(false);
    if (l.place) return;
    if (ok) this.view(l.id, from, 'done');
    else if (this.p.step[l.id]) a.toast('練習をやめました。続きは「使い方」から、いつでも再開できます', 3200);
  }
  // 動画の代わりに、アプリの中で実際に動かして見せる
  async demo(l, from) {
    this.close();
    this.app.notice.hold(true);
    await this.app.guide.demo(l, { onEnd: (ok, _, home) => {
      const a = this.app;
      if (home) { a.home.page = home.page; a.home.canBack = home.canBack; a.home.el.hidden = false; document.body.classList.add('home-open'); a.home.render(); }
      a.notice.hold(false);
      this.view(l.id, from, 'video');
      const el = this.lv; if (!el) return;
      el.querySelector('video').pause(); el.querySelector('video').hidden = true; el.querySelector('.lv-off').hidden = true;
      if (ok) { el.querySelector('.lv-end').hidden = false; el.querySelector('.lv-v').classList.add('end'); this.p.seen[l.id] = 1; this.save(); } else el.querySelector('.lv-off').hidden = false;
    } });
  }
}
