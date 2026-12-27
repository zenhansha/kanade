// 共同編集の画面：共有の窓・アカウント・ほかの人のいる場所
import * as D from '../collab/doc.js';
import * as E from '../core/edit.js';
import { Session } from '../collab/session.js';
import { SERVER, APP_URL } from '../collab/config.js';
import { qrSvg } from '../collab/qr.js';
import { storage } from '../io/storage.js';
import { staffList, measureName, measureRest, measureAttrs } from '../core/score.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COLORS = ['#d6336c', '#1c7ed6', '#2b8a3e', '#e8590c', '#7048e8', '#0c8599'];
const DEMO_URL = 'https://zenhansha.github.io/kanade/';
const ROLE = { owner: '持ち主', edit: '直せる', view: '見るだけ' };
const load = (k) => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } };
const store = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 使えない環境 */ } };
const col = (c) => /^#[0-9a-f]{6}$/i.test(c) ? c : '#1c7ed6';
const face = (p) => `<i class="pface" style="background:${col(p.color)}">${esc([...(p.name || '?')][0])}</i>`;
const when = (t) => { const d = new Date(t), n = new Date(), hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; return d.toDateString() === n.toDateString() ? '今日 ' + hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`; };
const sha = async (s) => { const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''); };
const SPARK = 'M7 11a3 3 0 1 0-.1 0M17 11a3 3 0 1 0-.1 0M2 20c0-4 2-6 5-6s5 2 5 6M14 14.6c.9-.4 1.9-.6 3-.6 3 0 5 2 5 6';

export class Collab {
  constructor(app) {
    this.app = app; this.s = null; this.docId = null;
    this.account = load('kanade.account');
    this.me = load('kanade.me') || { name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] };
    this.cloud = null; this.demo = null;
    const b = document.getElementById('btnShare'); b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${SPARK}"/></svg><span>共有</span>`; b.onclick = () => this.open();
    this.facesEl = document.getElementById('peers'); this.facesEl.onclick = () => this.peopleMenu();
    window.addEventListener('hashchange', () => this.fromHash());
  }
  // いま開いている楽譜が、共同編集につながっているか
  get on() { return !!this.s && !this.app.sandbox && this.app.docId === this.docId; }
  get name() { return this.account?.user.name || this.me.name || 'ゲスト'; }
  get color() { return this.account?.user.color || this.me.color; }

  // ───── サーバーと話す ─────
  async api(name, body) {
    let r;
    try { r = await fetch(`${SERVER}/api/${name}`, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(this.account ? { authorization: 'Bearer ' + this.account.token } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout?.(20000) }); } catch (e) { throw new Error('共有のサーバーにつながりません。ネットの接続を確かめてください'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (r.status === 401 && this.account) this.setAccount(null); throw Object.assign(new Error(j.error || 'うまくいきませんでした'), { status: r.status }); }
    return j;
  }
  // ボタンを押したときの仕事。終わるまで押せなくして、失敗したら理由を出す
  async run(btn, f) { if (btn?.disabled) return; if (btn) btn.disabled = true; try { return await f(); } catch (e) { const m = btn?.closest('.dialog, .hm-main, .ac-box')?.querySelector('.cl-err'); if (m) m.textContent = e.message; else this.app.toast(e.message, 3200); } finally { if (btn) btn.disabled = false; } }
  setAccount(a) { this.account = a; store('kanade.account', a); this.cloud = null; }

  // ───── つなぐ・離れる ─────
  attach(info) {
    this.detach(); if (!info?.id) return this.faces();
    this.docId = this.app.docId;
    const a = this.app, me = this;
    const host = {
      get score() { return a.score; },
      setScore: (sc, map, extra) => this.setScore(sc, map, extra),
      busy: (lists) => a.sandbox || a.docId !== me.docId || a.tools.rec.active || a.dragging?.() || !!a.lasso.drag || (lists && !!a.textEd),
      onState: () => { this.claim(); a.updateSaveState(); a.updateUI(); this.redraw(); this.saveSoon(); },
      onPeers: () => { this.faces(); this.paint(); this.redraw(); },
      onPresence: () => this.paint(),
      onGone: (why) => { this.s = null; this.faces(); this.paint(); a.updateSaveState(); a.updateUI(); a.save(); a.dialogs.open({ title: '共有が終わりました', narrow: true, body: `<p>${esc(why)}</p><p class="hm-lead">今までの楽譜は、この端末に残っています。ここからは自分だけの楽譜として続けられます。</p>`, buttons: [{ label: 'OK', cls: 'primary' }] }); },
      notify: (t) => a.toast(t, 3000),
    };
    this.s = new Session(host, { url: SERVER.replace(/^http/, 'ws') + '/ws', info, cred: () => this.account?.token, name: this.name, color: this.color });
    this.s.open(); this.faces();
  }
  detach() { if (this.s) this.s.close(); this.s = null; this.docId = null; this.view = null; }
  saved() { return this.s && this.docId === this.app.docId ? this.s.saved() : null; }
  saveSoon() { if (!this.on || !this.s.online) return; clearTimeout(this.svT); this.svT = setTimeout(() => { if (this.on) this.app.save(); }, 1500); }
  // アカウントなしで始めた共有を、ログインしたら自分のものにする
  claim() { const s = this.s; if (s?.online && this.account && s.info.ownerKey && !s.info.owned && !s.claiming) { s.claiming = true; this.api('doc/claim', { id: s.info.id, ownerKey: s.info.ownerKey }).then(() => { s.info.owned = true; }).catch(() => {}); } }

  // ───── App から呼ばれる所 ─────
  blocked() { if (this.on && !this.s.canEdit) { this.app.toast('見るだけで参加しているので、直せません'); return true; } return false; }
  changed() { if (!this.on) return; const h = this.app.history.undoStack.at(-1); this.s.local(h?.label || '変更', this.app.editBefore); this.app.editBefore = null; }
  step(redo) {
    const r = redo ? this.s.redo() : this.s.undo(); if (!r) return;
    this.app.scheduleSave(); this.app.toast(!r.changed ? 'ほかの人が直したあとなので、変わりませんでした' : (redo ? 'やり直し' : '元に戻す') + (r.label ? '：' + r.label : ''));
  }
  // 届いた楽譜に入れかえる。選んでいる所・カーソルは、同じ小節についていく
  setScore(score, map, before) {
    const a = this.app, st = a.state, fix = (o, m, p) => ({ ...o, m: map.m(m), p: map.p(p) });
    const rows = a.L?.rows || [];
    a.score = score;
    if (before) { st.caret = before.caret; st.sel = before.sel; } else {
      st.caret = fix(st.caret, st.caret.m, st.caret.p);
      const s = st.sel;
      if (s?.kind === 'range') {
        const now = staffList(score).filter(x => a.viewOpts.part == null || x.p === map.p(a.viewOpts.part)), at = (r) => rows[r] ? now.findIndex(x => x.p === map.p(rows[r].p) && x.s === rows[r].s) : -1;
        const r1 = at(s.r1), r2 = at(s.r2); st.sel = r1 < 0 || r2 < 0 ? null : { ...s, m1: map.m(s.m1), m2: map.m(s.m2), a: map.m(s.a ?? s.m1), r1: Math.min(r1, r2), r2: Math.max(r1, r2), ra: Math.max(0, at(s.ra ?? s.r1)) };
      } else if (s?.kind === 'mark' && map.m(1e9) !== undefined && s.ref?.m != null && map.m(s.ref.m) !== s.ref.m) st.sel = null;
    }
    const s = st.sel;
    if (s?.kind === 'event' && (!E.findEvent(score, s.id) || (s.to && !E.findEvent(score, s.to)))) st.sel = null;
    if (s?.kind === 'range' && s.m2 >= score.measures.length) st.sel = null;
    if (!score.parts[st.caret.p]?.staves[st.caret.s] || !score.measures[st.caret.m]) st.caret = { p: 0, s: 0, m: 0, v: 0, t: 0 };
    if (a.viewOpts.part != null) a.viewOpts.part = map.p(a.viewOpts.part);
    if (a.loop) a.loop = { ...a.loop, m1: map.m(a.loop.m1), m2: map.m(a.loop.m2) };
    if (a.playFrom != null) a.playFrom = map.m(a.playFrom);
    try { a.relayout(); } catch (e) { console.error(e); a.toast('届いた変更を表示できませんでした。「共有」の「前の版」から戻せます', 5000); }
    this.saveSoon();
  }

  // ───── ほかの人のいる場所 ─────
  where() { // 自分の場所：小節や段は番号でなく id で送る（相手の画面では番号がずれていることがあるため）
    const a = this.app, st = a.state, sc = a.score, M = (m) => sc.measures[m]?.cid, P = (p) => sc.parts[p]?.id, R = (r) => { const x = a.L?.rows[r]; return x ? [P(x.p), x.s] : null; };
    if (st.mode === 'input') return { k: 'in', m: M(st.caret.m), r: [P(st.caret.p), st.caret.s], t: st.caret.t };
    if (st.sel?.kind === 'range') return { k: 'rng', m: M(st.sel.m1), m2: M(st.sel.m2), r: R(st.sel.r1), r2: R(st.sel.r2) };
    const ids = st.sel?.kind === 'event' ? (st.sel.to ? a.eventSpanIds(st.sel.id, st.sel.to) : [st.sel.id]).slice(0, 60) : []; if (!ids.length) return { k: 'no', m: M(a.focusMeasure()) };
    return { k: 'ev', m: M(a.L?.evGeom[ids[0]]?.m), ids };
  }
  tell() { if (this.on && !this.demo) this.s.presence(this.where()); }
  paint() {
    const a = this.app, v = a.view, L = a.L, used = new Set(); if (!v || !L) return;
    const list = this.demo ? this.demo.peers.map(p => [p, p.at]) : this.on ? this.s.peers.filter(p => p.id !== this.s.me).map(p => [p, this.s.pres.get(p.id)]) : [];
    const mi = (id) => a.score.measures.findIndex(m => m.cid === id), ri = (r) => Array.isArray(r) ? L.rows.findIndex(x => a.score.parts[x.p]?.id === r[0] && x.s === r[1]) : -1, sp = v.spPx;
    for (const [p, w] of list) {
      if (!w || typeof w !== 'object') continue;
      const box = (n, page, x0, y0, x1, y1, cls = '') => { const key = `pr${p.id}_${n}`, el = v.overlay(key, page, 'peerbox'); if (!el) return; used.add(key); el.className = 'ov peerbox ' + cls; el.style.cssText = `left:${x0 * sp}px;top:${y0 * sp}px;width:${(x1 - x0) * sp}px;height:${(y1 - y0) * sp}px;--pc:${col(p.color)}`; el.innerHTML = n ? '' : `<b>${esc(p.name)}</b>`; };
      if (w.k === 'ev' && Array.isArray(w.ids)) {
        const by = new Map(); for (const id of w.ids.slice(0, 60)) { const g = typeof id === 'string' && Object.hasOwn(L.evGeom, id) ? L.evGeom[id] : null; if (!g) continue; const k = g.k + '_' + g.r, b = by.get(k) || { page: g.page, x0: 1e9, x1: -1e9, y0: g.oy - 1, y1: g.oy + 5 }; b.x0 = Math.min(b.x0, g.x - 0.6); b.x1 = Math.max(b.x1, g.x + 1.8); if (Number.isFinite(g.top)) b.y0 = Math.min(b.y0, g.oy + g.top - 0.5); if (Number.isFinite(g.bot)) b.y1 = Math.max(b.y1, g.oy + g.bot + 0.5); by.set(k, b); }
        [...by.values()].forEach((b, n) => box(n, b.page, b.x0, b.y0, b.x1, b.y1));
      } else if (w.k === 'rng' || w.k === 'in') {
        const m1 = mi(w.m), m2 = w.k === 'rng' ? mi(w.m2) : m1, r1 = ri(w.r), r2 = w.k === 'rng' ? ri(w.r2) : r1; if (m1 < 0 || m2 < m1 || r1 < 0 || r2 < 0) continue;
        const by = new Map(); for (let m = m1; m <= m2; m++) { const g = L.measures[m]; if (!g) continue; const b = by.get(g.sys) || { x0: 1e9, x1: -1e9 }; b.x0 = Math.min(b.x0, g.x0); b.x1 = Math.max(b.x1, g.x1); by.set(g.sys, b); }
        [...by].forEach(([k, b], n) => { const sy = L.systems[k]; let { x0, x1 } = b; if (w.k === 'in') { const g = L.measures[m1], o = [...(g.ons || [])].reverse().find(q => q.t <= (+w.t || 0)); x0 = (o ? o.x : g.x0 + 1) - 0.5; x1 = x0 + 0.5; } box(n, sy.page, x0, sy.staffYs[r1] - 1, x1, sy.staffYs[r2] + (L.rows[r2].h || 4) + 1, w.k === 'in' ? 'line' : ''); });
      }
    }
    for (const k in v.ov) if (k.startsWith('pr') && !used.has(k)) v.hideOverlay(k);
  }
  others() { return this.demo ? this.demo.peers : this.on ? this.s.peers.filter(p => p.id !== this.s.me) : []; }
  faces() {
    const o = this.others(), b = document.getElementById('btnShare'), live = this.on || !!this.demo?.shared;
    this.facesEl.hidden = !o.length; this.facesEl.innerHTML = o.slice(0, 3).map(face).join('') + (o.length > 3 ? `<i class="pface more">+${o.length - 3}</i>` : '');
    this.facesEl.title = o.map(p => p.name).join('、') + ' が一緒に開いています';
    if (o.length) b.dataset.n = o.length + 1; else delete b.dataset.n;
    b.classList.toggle('on', live); b.classList.toggle('off', this.on && !this.s.online); b.title = live ? '共有中（リンク・参加している人）' : '共有して一緒に編集';
  }
  peopleMenu() {
    const a = this.app;
    a.dialogs.menu(this.facesEl, [{ head: '一緒に開いている人' }, ...this.others().map(p => ({ label: `<span class="pm">${face(p)}${esc(p.name)}</span>`, kbd: 'その場所へ', run: () => this.goTo(p) })), '-', { label: '共有の設定…', run: () => this.open() }]);
  }
  goTo(p) { const w = this.demo ? p.at : this.s?.pres.get(p.id), m = this.app.score.measures.findIndex(x => x.cid === w?.m); if (m < 0) return this.app.toast(`${p.name} さんの場所がまだ分かりません`); this.app.view.revealMeasure(m); this.app.toast(`${p.name} さん：${measureName(this.app.score, m)}`); }

  // ───── 共有の窓 ─────
  link(i = this.s.info) { return `${APP_URL}#s=${i.id}.${i.link?.key || i.key || ''}`; }
  open() {
    if (this.app.sandbox) return this.demoOpen();
    if (this.on) return this.openShared();
    this.openStart();
  }
  nameField() { return this.account ? `<p class="cl-me">${face({ name: this.name, color: this.color })}<span><b>${esc(this.name)}</b>（ログイン中）として参加します</span></p>` : `<label class="field"><span>あなたの名前（一緒に編集する人に見えます）</span><input id="clName" maxlength="30" value="${esc(this.me.name)}" placeholder="例：はるか" autocomplete="off"></label>`; }
  takeName(root) { const i = root.querySelector('#clName'); if (i) { this.me.name = i.value.trim().slice(0, 30); store('kanade.me', this.me); } }
  openStart() {
    const a = this.app, acc = !!this.account;
    a.dialogs.open({
      title: '共有して一緒に編集', narrow: true,
      body: `<p class="cl-lead">同じ楽譜を、別の iPad や PC から同時に直せます。</p>${this.nameField()}
        <div class="cl-pick" id="clPick">
          <label><input type="radio" name="clR" value="edit" checked><span><b>リンクを知っている人は、だれでも直せる</b><small>相手はアカウントがなくても参加できます</small></span></label>
          <label><input type="radio" name="clR" value="view"><span><b>リンクを知っている人は、見るだけ</b><small>聴いたり、印刷したりはできます</small></span></label>
          <label class="${acc ? '' : 'dis'}"><input type="radio" name="clR" value="off"${acc ? '' : ' disabled'}><span><b>招待した人だけ</b><small>${acc ? '相手の ID を指定して招待します' : 'アカウントを作ると選べます'}</small></span></label>
        </div>
        <p class="cl-note">楽譜は、KANADE のサーバーに預けられます。${acc ? '' : 'アカウントなしの共有は、60日だれも触らないと消えます（この端末の楽譜は残ります）。'}</p><p class="cl-err" role="alert"></p>
        <p class="cl-links"${a.sandbox ? ' hidden' : ''}><button class="lnk" id="clJoin">もらったリンクで参加する</button>${acc ? '' : '<button class="lnk" id="clAcc">アカウントを作る・ログイン</button>'}</p>`,
      buttons: [{ label: 'キャンセル' }, { label: '共有を始める', cls: 'primary', onClick: (bd) => { this.takeName(bd); this.run(bd.querySelector('footer .primary'), () => this.start(bd.querySelector('[name=clR]:checked').value)); return false; } }],
      onOpen: (bd) => { bd.querySelector('#clJoin').onclick = () => this.openJoin(); const c = bd.querySelector('#clAcc'); if (c) c.onclick = () => { a.dialogs.close(); this.showAccount(); }; },
    });
  }
  async start(link) {
    const a = this.app; a.transient = false;
    const d = D.split(a.score), r = await this.api('docs', { title: a.score.meta.title || '無題', doc: D.packDoc(d), link });
    a.history.clear(); this.attach({ id: r.id, key: r.key, ownerKey: r.ownerKey, epoch: r.epoch, rev: r.rev, role: 'owner', link: { role: link, key: r.key } });
    await a.save(); this.openShared();
  }
  openShared(tab = 'link') {
    const a = this.app; this.tab = tab;
    a.dialogs.open({ title: '共有', narrow: true, body: '<div id="clBody" class="cl"></div>', buttons: [{ label: '閉じる', cls: 'primary' }], onOpen: (bd) => { this.bodyEl = bd.querySelector('#clBody'); this.bodyEl.onclick = (e) => this.click(e); this.bodyEl.onchange = (e) => this.change(e); this.draw(); }, onClose: () => { this.bodyEl = null; } });
  }
  redraw() { if (this.bodyEl && !this.bodyEl.contains(document.activeElement?.closest?.('input, select'))) this.draw(); }
  async draw() {
    const el = this.bodyEl, s = this.s, demo = this.app.sandbox && this.demo; if (!el || (!s && !demo)) return;
    const own = demo || s.role === 'owner', lk = demo ? { role: 'edit', key: 'x' } : s.info.link || {}, tab = this.tab, peers = demo ? [{ id: 'me', name: this.name, color: this.color, role: 'owner' }, ...demo.peers] : s.peers, me = demo ? 'me' : s.me, url = demo ? DEMO_URL + '#s=れんしゅう用' : this.link();
    const canLink = lk.role !== 'off' && lk.key;
    const state = demo || s.online ? '' : `<p class="cl-off">今はサーバーにつながっていません。編集は続けられます。つながったら自動で送ります。</p>`;
    let h = `${state}<div class="cl-tabs" role="tablist">${[['link', 'リンク'], ['people', '人'], ['ver', '前の版']].map(([k, ja]) => `<button role="tab" class="chip${tab === k ? ' on' : ''}" data-tab="${k}">${ja}</button>`).join('')}</div>`;
    if (tab === 'link') {
      h += own ? `<label class="field"><span>リンクを知っている人は</span><select id="clRole">${[['edit', 'だれでも直せる'], ['view', '見るだけ'], ['off', '参加できない（招待した人だけ）']].map(([v, ja]) => `<option value="${v}"${lk.role === v ? ' selected' : ''}>${ja}</option>`).join('')}</select></label>` : `<p class="cl-note">あなたは「${ROLE[s.role]}」で参加しています。</p>`;
      if (canLink) h += `<div class="cl-url"><input id="clUrl" readonly value="${esc(url)}" aria-label="共有リンク"><button class="btn primary" data-do="copy">コピー</button></div><div class="cl-row">${navigator.share ? '<button class="btn" data-do="send">送る…</button>' : ''}<button class="btn" data-do="qr">QRコード</button>${own && !demo ? '<button class="btn" data-do="reset">リンクを新しくする</button>' : ''}</div><div id="clQr" hidden></div>`;
      else h += '<p class="cl-note">リンクでは参加できません。「人」から招待してください。</p>';
      if (own && lk.role === 'edit') h += '<p class="cl-note">このリンクを受け取った人は、だれでもこの楽譜を直せます。SNS などに貼ると、知らない人も入れます。</p>';
      h += `<p class="cl-err" role="alert"></p>${demo ? '' : `<p class="cl-links"><button class="lnk danger" data-do="${own ? 'stop' : 'leave'}">${own ? '共有をやめる…' : 'この共有から抜ける…'}</button></p>`}`;
    } else if (tab === 'people') {
      h += `<h3>今、開いている人</h3><ul class="cl-ppl">${peers.map(p => `<li>${face(p)}<span><b>${esc(p.name)}</b>${p.id === me ? '（あなた）' : ''}</span><small>${ROLE[p.role] || ''}</small>${p.id === me ? '' : `<button class="btn sm" data-go="${esc(p.id)}">場所へ</button>`}</li>`).join('')}</ul><div id="clMem"></div><p class="cl-err" role="alert"></p>`;
    } else h += '<p class="cl-note">だれかが直すと、10分ごとと、みんなが閉じたときに、そのときの楽譜が残ります（新しい40回分）。</p><div id="clVer">読み込んでいます…</div><p class="cl-err" role="alert"></p>';
    el.innerHTML = h;
    if (demo) { const v = tab === 'ver' && el.querySelector('#clVer'); if (v) v.innerHTML = demo.old ? '<ul class="cl-ppl"><li><span><b>10分前</b> <small>あおい</small></span><button class="btn sm" data-ver="1">見る</button></li></ul>' : 'まだありません。'; return; }
    const err = (e) => { const x = el.querySelector('.cl-err'); if (x) x.textContent = e.message; };
    if (tab === 'people') { try { const m = await this.api('doc/members', this.auth()); const box = el.querySelector('#clMem'); if (!box) return; box.innerHTML = `${m.owner || m.list.length ? `<h3>招待した人</h3><ul class="cl-ppl">${m.owner ? `<li><span><b>${esc(m.owner.name)}</b></span><small>持ち主</small></li>` : ''}${m.list.map(p => `<li><span><b>${esc(p.name)}</b> <small>${esc(p.login || '')}</small></span>${own ? `<select data-mem="${esc(p.uid)}"><option value="edit"${p.role === 'edit' ? ' selected' : ''}>直せる</option><option value="view"${p.role === 'view' ? ' selected' : ''}>見るだけ</option><option value="">外す</option></select>` : `<small>${ROLE[p.role]}</small>`}</li>`).join('')}</ul>` : ''}${own ? (this.account ? '<h3>招待する</h3><div class="cl-url"><input id="clInv" placeholder="相手の ID" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="招待する人の ID"><button class="btn primary" data-do="invite">招待</button></div><p class="cl-note">相手の「アカウント」の画面に、この楽譜が出ます。</p>' : '<p class="cl-note">アカウントを作ると、相手の ID を指定して招待できます。</p>') : ''}`; } catch (e) { if (s.canEdit) err(e); } }
    if (tab === 'ver') { try { const v = await this.api('doc/versions', this.auth()), box = el.querySelector('#clVer'); if (box) box.innerHTML = v.length ? `<ul class="cl-ppl">${v.map(x => `<li><span><b>${when(x.t)}</b> <small>${esc(x.by.join('、'))}</small></span><button class="btn sm" data-ver="${x.t}">見る</button></li>`).join('')}</ul>` : 'まだありません。'; } catch (e) { err(e); } }
  }
  auth(x = {}) { const i = this.s.info; return { id: i.id, key: i.link?.key || i.key, ownerKey: i.ownerKey, ...x }; }
  click(e) {
    const a = this.app, b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) { this.tab = b.dataset.tab; return this.draw(); }
    if (b.dataset.go) { const p = this.others().find(x => x.id === b.dataset.go); a.dialogs.close(); if (p) this.goTo(p); return; }
    if (b.dataset.ver) return this.run(b, () => this.openVersion(+b.dataset.ver));
    const url = this.bodyEl.querySelector('#clUrl')?.value;
    switch (b.dataset.do) {
      case 'copy': this.copied = true; return this.copy(url, 'リンクをコピーしました');
      case 'send': return navigator.share({ title: a.score.meta.title || 'KANADE の楽譜', url }).catch(() => {});
      case 'qr': { const q = this.bodyEl.querySelector('#clQr'); q.hidden = !q.hidden; q.innerHTML = q.hidden ? '' : `${qrSvg(this.demo ? DEMO_URL : url)}<p class="cl-note">iPad やスマホのカメラで映すと開きます。</p>`; return; }
      case 'reset': if (confirm('リンクを新しくしますか？\n前のリンクでは参加できなくなります（今リンクで参加している人も外れます）。')) this.run(b, async () => { this.s.info.link = await this.api('doc/link', this.auth({ reset: true })); this.s.info.key = this.s.info.link.key; this.draw(); a.toast('新しいリンクにしました'); }); return;
      case 'invite': return this.run(b, async () => { const v = this.bodyEl.querySelector('#clInv').value.trim(); if (!v) return; await this.api('doc/invite', this.auth({ login: v, role: 'edit' })); a.toast(`${v} さんを招待しました`); this.draw(); });
      case 'stop': if (confirm('共有をやめますか？\nほかの人は編集できなくなり、サーバーの楽譜と「前の版」は消えます。\n今の楽譜は、それぞれの端末に残ります。')) this.run(b, async () => { const x = this.auth(); if (this.s.pend.length) await new Promise(r => setTimeout(r, 400)); this.detach(); await this.api('doc/delete', x).catch((er) => { if (er.status !== 404) { this.attach({ ...x, epoch: null }); throw er; } }); a.dialogs.close(); this.after(); a.toast('共有をやめました'); }); return;
      case 'leave': if (confirm('この共有から抜けますか？\n今の楽譜は、自分だけの楽譜としてこの端末に残ります。')) this.run(b, async () => { const id = this.s.info.id; this.detach(); if (this.account) await this.api('doc/leave', { id }).catch(() => {}); a.dialogs.close(); this.after(); a.toast('共有から抜けました'); }); return;
    }
  }
  after() { this.faces(); this.paint(); this.app.history.clear(); this.app.updateSaveState(); this.app.updateUI(); this.app.save(); }
  change(e) {
    const t = e.target;
    if (t.id === 'clRole' && !this.demo) this.run(null, async () => { this.s.info.link = await this.api('doc/link', this.auth({ role: t.value })); t.blur(); this.draw(); });
    if (t.dataset.mem) this.run(null, async () => { await this.api('doc/role', this.auth({ uid: t.dataset.mem, role: t.value || null })); t.blur(); this.draw(); });
  }
  async copy(text, msg) { if (this.app.sandbox) return this.app.toast('練習なので、コピーはしません'); try { await navigator.clipboard.writeText(text); } catch (e) { const i = this.bodyEl?.querySelector('#clUrl'); if (i) { i.focus(); i.select(); document.execCommand('copy'); } } this.app.toast(msg); }
  async openVersion(t) {
    const a = this.app, demo = a.sandbox && this.demo, s = demo ? { canEdit: true } : this.s; let sc;
    if (demo) sc = structuredClone(demo.old); else { const v = await this.api('doc/version', this.auth({ t })); D.checkDoc(v.doc); sc = D.join(D.unpackDoc(v.doc)); D.repair(sc); }
    a.dialogs.open({ title: `${demo ? '10分前' : when(t)} の楽譜`, body: `<div class="cl-ver">${a.home.thumbSvg(sc)}</div><p class="cl-note">${sc.measures.length}小節・${sc.parts.length}パート。戻しても、「元に戻す」で取り消せます。</p>`, buttons: [...(demo ? [] : [{ label: '別の楽譜として開く', onClick: () => { const c = JSON.parse(JSON.stringify(sc)); c.meta.title = (c.meta.title || '無題') + `（${when(t)}）`; a.newDoc(c); a.view.resetZoom(); a.relayout(); } }]), { label: 'やめる' }, ...(s.canEdit ? [{ label: 'この版に戻す', cls: 'primary', onClick: () => { a.edit('前の版に戻す', () => { a.score = sc; a.state.sel = null; a.state.caret = { p: 0, s: 0, m: 0, v: 0, t: 0 }; }); a.toast('前の版に戻しました（全員の楽譜に反映されます）', 2600); } }] : [])] });
  }

  // ───── リンクで参加 ─────
  parse(text) { const m = /(?:#s=|^)([\w-]{8,24})\.([\w-]{0,40})\s*$/.exec(String(text).trim()); return m ? { id: m[1], key: m[2] } : null; }
  fromHash() { const i = location.hash.startsWith('#s=') ? this.parse(location.hash) : null; if (!location.hash.startsWith('#s=')) return false; history.replaceState(null, '', location.pathname + location.search); if (!i) { this.app.toast('リンクが途中で切れているようです'); return false; } this.openJoin(i); return true; }
  openJoin(i) {
    const a = this.app;
    a.dialogs.open({
      title: i ? '共有された楽譜に参加' : 'リンクで参加', narrow: true,
      body: `${i ? '<p class="cl-lead">一緒に編集する楽譜を開きます。今開いている楽譜は、保存してから切り替えます。</p>' : '<label class="field"><span>もらったリンク</span><input id="clLink" placeholder="https://…#s=…" autocomplete="off" autocapitalize="off" spellcheck="false"></label>'}${this.nameField()}<p class="cl-err" role="alert"></p>`,
      buttons: [{ label: 'キャンセル' }, { label: '参加する', cls: 'primary', onClick: (bd) => { this.takeName(bd); this.run(bd.querySelector('footer .primary'), async () => { if (a.sandbox) throw new Error('練習中です。練習を終えてから参加してください'); const x = i || this.parse(bd.querySelector('#clLink').value); if (!x) throw new Error('リンクの形がちがいます。全部コピーできているか確かめてください'); await this.join(x); }); return false; } }],
      onOpen: (bd) => setTimeout(() => (bd.querySelector('#clLink') || bd.querySelector('#clName'))?.focus(), 50),
    });
  }
  async join(i) {
    const a = this.app, all = await storage.list(), mine = all.find(d => d.collabId === i.id); let doc = mine ? await storage.get(mine.id) : null;
    if (a.guide.active) a.guide.leave();
    await a.save();
    if (doc) { doc.collab = { ...doc.collab, key: i.key || doc.collab.key, link: null }; a.openDoc(doc); }
    else {
      const r = await this.api('doc/get', i); D.checkDoc(r.doc); const sc = D.join(D.unpackDoc(r.doc)); D.repair(sc);
      a.newDoc(sc, { id: 'c' + i.id, collab: { id: i.id, key: i.key, epoch: r.epoch, rev: r.rev, role: r.role, link: r.link, base: r.doc } });
    }
    a.dialogs.close(); a.home.canBack = true; a.home.hide(); a.view.resetZoom(); a.relayout(); a.view.scroller.scrollTo({ top: 0, left: 0 });
    a.toast(this.s?.canEdit === false ? '見るだけで参加しました' : '参加しました', 2200);
  }

  // ───── アカウント ─────
  showAccount() { this.app.home.show('account'); }
  html() {
    const u = this.app.sandbox ? null : this.account?.user;
    if (!u) return `<h1>アカウント</h1><p class="hm-lead">なくても使えます。作ると、共有した楽譜をどの端末からでも開けて、ID で招待し合えます。</p><div class="ac-box"><div class="cl-tabs"><button class="chip${this.acTab !== 'up' && this.acTab !== 'rec' ? ' on' : ''}" data-ac="in">ログイン</button><button class="chip${this.acTab === 'up' ? ' on' : ''}" data-ac="up">新しく作る</button></div>
      <form id="acForm" autocomplete="on">${this.acTab === 'up' ? '<label class="field"><span>表示する名前</span><input name="name" maxlength="30" autocomplete="nickname" placeholder="例：はるか"></label>' : ''}
      <label class="field"><span>ID${this.acTab === 'up' ? '（半角の英字・数字で3〜20文字。招待に使います。本名やメールアドレスは避けてください）' : ''}</span><input name="login" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>
      ${this.acTab === 'rec' ? '<label class="field"><span>復元コード（アカウントを作ったときに出たもの）</span><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>' : ''}
      <label class="field"><span>${this.acTab === 'rec' ? '新しいパスワード' : 'パスワード'}${this.acTab === 'up' || this.acTab === 'rec' ? '（8文字以上。ほかで使っていないもの）' : ''}</span><input name="pw" type="password" minlength="8" autocomplete="${this.acTab === 'up' || this.acTab === 'rec' ? 'new-password' : 'current-password'}" required></label>
      <p class="cl-err" role="alert"></p><button class="btn primary wide" type="submit">${{ up: 'アカウントを作る', rec: 'パスワードを変えてログイン' }[this.acTab] || 'ログイン'}</button></form>
      ${this.acTab === 'up' ? '' : `<p class="cl-links"><button class="lnk" data-ac="${this.acTab === 'rec' ? 'in' : 'rec'}">${this.acTab === 'rec' ? 'ログインに戻る' : 'パスワードを忘れた'}</button></p>`}<div id="acPv"></div></div>
      <p class="cl-note">預かるのは、名前・ID・元に戻せない形にしたパスワード・共有した楽譜だけです。メールアドレスは聞きません。</p>`;
    return `<h1>アカウント</h1><div class="ac-box"><p class="cl-me">${face(u)}<span><b>${esc(u.name)}</b><small>${u.login ? 'ID：' + esc(u.login) : ''}</small></span></p>
      <div class="cl-row"><button class="btn" data-ac="name">名前を変える</button><button class="btn" data-ac="pw">${u.pw ? 'パスワードを変える' : ''}</button><button class="btn" data-ac="out">ログアウト</button></div><div id="acPv"></div><p class="cl-err" role="alert"></p></div>
      <div class="hm-row-h"><h2>共有の楽譜</h2><button class="lnk" data-ac="join">リンクで参加</button></div><div id="acDocs"><p class="hm-empty">読み込んでいます…</p></div><p class="cl-links"><button class="lnk danger" data-ac="del">アカウントを消す…</button></p>`.replace('<button class="btn" data-ac="pw"></button>', '');
  }
  async bind(el) {
    el.onsubmit = (e) => { if (e.target.id !== 'acForm') return; e.preventDefault(); if (this.app.sandbox) this.app.toast('練習なので、アカウントは作りません'); else this.submit(e.target); };
    if (this.app.sandbox) return;
    const pv = el.querySelector('#acPv'), u = this.account?.user;
    try { this.providers ||= await this.api('providers'); const list = this.providers.filter(p => !u?.with?.includes(p.id)); if (pv?.isConnected && list.length) pv.innerHTML = `<p class="cl-or">${u ? 'つなげておくと、次からパスワードなしで入れます' : 'または'}</p>${list.map(p => `<button class="btn wide" data-pv="${esc(p.id)}">${esc(p.ja)} ${u ? 'をつなげる' : 'でログイン'}</button>`).join('')}`; } catch (e) { /* つながらないときは、下の一覧かログインで分かる */ }
    const box = el.querySelector('#acDocs'); if (!box) return;
    try { this.cloud = await this.api('docs'); if (box.isConnected) box.innerHTML = this.cloudHtml(); } catch (e) { if (!this.account) return this.app.home.render(); if (box.isConnected) box.innerHTML = `<p class="hm-empty">${esc(e.message)}</p>`; }
  }
  cloudHtml() { return this.cloud.length ? `<div class="hm-list">${this.cloud.map(d => `<div class="hl-r cl-doc" data-cloud="${esc(d.id)}" role="button" tabindex="0"><span class="hl-n"><b>${esc(d.title)}</b></span><span>${when(d.updated)}</span><span>${d.role === 'owner' ? '自分の楽譜' : `${esc(d.owner || '')} ・ ${ROLE[d.role] || ''}`}${d.online ? ` ・ <em>${d.online}人が編集中</em>` : ''}</span></div>`).join('')}</div>` : '<p class="hm-empty">まだありません。楽譜を開いて、上のバーの「共有」を押すと始められます。</p>'; }
  async submit(f) {
    const b = Object.fromEntries(new FormData(f)), btn = f.querySelector('[type=submit]');
    await this.run(btn, async () => {
      const r = await this.api({ up: 'signup', rec: 'recover' }[this.acTab] || 'login', b); this.signedIn(r); if (r.recovery) this.showRecovery(r.recovery);
    });
  }
  signedIn(r) { this.setAccount({ token: r.token, user: r.user }); this.acTab = null; this.app.toast(`${r.user.name} さん、ログインしました`); if (this.app.home.visible) this.app.home.render(); if (this.s) { const s = this.s; s.name = this.name; s.color = this.color; s.tries = 0; s.open(); } }
  showRecovery(code) { this.app.dialogs.open({ title: '復元コードを控えてください', narrow: true, body: `<p>パスワードを忘れたときに必要です。<b>この画面を閉じると、もう出せません。</b>紙に書くか、スクリーンショットを撮ってください。</p><p class="cl-code">${esc(code)}</p>`, buttons: [{ label: 'コピー', onClick: () => { this.copy(code, 'コピーしました'); return false; } }, { label: '控えました', cls: 'primary' }] }); }
  onClick(e) {
    const a = this.app, c = e.target.closest('[data-cloud]'); if (c) { const d = this.cloud.find(x => x.id === c.dataset.cloud); this.run(null, () => this.join({ id: d.id, key: d.key || '' })); return true; }
    const p = e.target.closest('[data-pv]'); if (p) { this.oidc(p.dataset.pv); return true; }
    const k = e.target.closest('[data-ac]')?.dataset.ac; if (!k) return false;
    if (['in', 'up', 'rec'].includes(k)) { this.acTab = k; a.home.render(); }
    else if (k === 'join') this.openJoin();
    else if (k === 'out') this.run(null, async () => { await this.api('logout', {}).catch(() => {}); this.setAccount(null); a.home.render(); a.toast('ログアウトしました'); if (this.s) this.s.open(); });
    else if (k === 'name') a.dialogs.ask('名前を変える', '一緒に編集する人に見える名前', this.name, (v) => v && this.run(null, async () => { const r = await this.api('me', { name: v }); this.setAccount({ ...this.account, user: r.user }); a.home.render(); this.s?.send({ t: 'name' }); }));
    else if (k === 'pw' || k === 'del') this.pwDialog(k);
    return true;
  }
  pwDialog(k) {
    const del = k === 'del', has = this.account.user.pw;
    this.app.dialogs.open({ title: del ? 'アカウントを消す' : 'パスワードを変える', narrow: true, body: `${del ? '<p>アカウントと、<b>自分が持ち主の共有の楽譜</b>をサーバーから消します。元に戻せません。この端末に保存された楽譜は残ります。</p>' : ''}${has ? '<label class="field"><span>今のパスワード</span><input id="pwO" type="password" autocomplete="current-password"></label>' : ''}${del ? '' : '<label class="field"><span>新しいパスワード（8文字以上）</span><input id="pwN" type="password" autocomplete="new-password"></label>'}<p class="cl-err" role="alert"></p>`,
      buttons: [{ label: 'やめる' }, { label: del ? '消す' : '変える', cls: del ? 'danger' : 'primary', onClick: (bd) => { const o = bd.querySelector('#pwO')?.value, n = bd.querySelector('#pwN')?.value; this.run(bd.querySelector('footer button:last-child'), async () => { if (del) { await this.api('me/delete', { pw: o }); this.setAccount(null); this.app.dialogs.close(); this.app.home.render(); this.app.toast('アカウントを消しました'); } else { const r = await this.api('me/password', { old: o, pw: n }); this.setAccount({ token: r.token, user: r.user }); this.showRecovery(r.recovery); } }); return false; } }] });
  }
  // Google などでログイン：別のページで本人確認してもらい、終わったかをサーバーに聞く
  async oidc(p) {
    const a = this.app, k = [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2, '0')).join(''), w = window.open('', '_blank'), h = await sha(k), n = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('n' + h)))[0] % 90 + 10;
    if (this.account) await this.api('auth/link', { h }).catch(() => {});
    const url = `${SERVER}/auth/${p}/start?h=${h}`; if (w) { w.opener = null; w.location.href = url; }
    let live = true; a.dialogs.open({ title: 'ログインしています', narrow: true, body: `<p>開いたページに、この番号が出ているのを確かめて進んでください。</p><p class="cl-code">${n}</p>${w ? '' : `<p><a href="${esc(url)}" target="_blank" rel="noopener">ページが開かないときは、ここを押してください</a></p>`}`, buttons: [{ label: 'やめる' }], onClose: () => { live = false; } });
    for (let i = 0; i < 200 && live; i++) { await new Promise(r => setTimeout(r, 2000)); if (!live) return; const r = await this.api('auth/poll', { k }).catch(() => ({})); if (r.token) { a.dialogs.close(); return this.signedIn(r); } }
  }

  // ───── レッスンの練習用（サーバーにはつながず、友だちが来たように見せる）─────
  demoOpen() {
    if (this.demo?.shared) return this.openShared();
    this.demo ||= { shared: false, peers: [] };
    const a = this.app; this.openStart(); const b = document.querySelector('.dialog footer .primary');
    if (b) b.onclick = () => { this.demo.shared = true; a.dialogs.close(); this.faces(); this.openShared(); };
  }
  demoFriend() { D.ensureIds(this.app.score); this.demo ||= { shared: true, peers: [] }; this.demo.peers = [{ id: 'friend', name: 'あおい', color: '#2b8a3e', role: 'edit', at: null }]; this.faces(); }
  demoAt(m, r = 0) { const a = this.app, x = a.L.rows[r], p = this.demo?.peers[0]; if (!p) return; const cid = a.score.measures[m].cid, row = [a.score.parts[x.p].id, x.s]; p.at = { k: 'rng', m: cid, m2: cid, r: row, r2: row }; this.paint(); }
  demoEdit(m) { const a = this.app, e = a.score.parts[0].staves[0].measures[m].voices[0].find(x => !x.rest); if (e) { e.notes[0] = { ...e.notes[0], step: 'C', alter: 0, octave: 5 }; a.relayout(); this.demoAt(m); } }
  // 「前の版」の練習：いまの楽譜を前の版にして、友だちがまちがえて消したことにする
  demoOops(m) { const a = this.app; this.demoFriend(); this.demo.old = structuredClone(a.score); for (const st of a.score.parts[0].staves) st.measures[m].voices[0] = [measureRest(measureAttrs(a.score)[m].len)]; a.relayout(); this.demoAt(m); }
  demoEnd() { if (!this.demo) return; this.demo = null; this.copied = false; this.faces(); this.paint(); }
}
