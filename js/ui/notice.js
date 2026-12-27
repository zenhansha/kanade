// 新しい版のお知らせ：作業中に新しい版が公開されたら、上から知らせる（今すぐ更新 / あとで）。
// 更新したあとは「何が変わったか」の窓を出す（新しい機能は、チェック → 動画 → 試してみる）
import { VERSION, DATE } from '../version.js';
import { RELEASES } from '../changelog.js';
import { latestVersion, isNewer, compareVersions, reloadFresh } from '../update.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 使えない環境 */ } };
const EVERY = 10 * 60 * 1000;      // 確かめる間隔
const LATER = 3 * 60 * 60 * 1000;  // 「あとで」を押したら、次に知らせるまで

export class UpdateNotice {
  constructor(app) {
    this.app = app;
    this.held = false;
    this.last = 0;
    const el = this.el = document.createElement('div');
    el.className = 'upd'; el.hidden = true;
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
    el.addEventListener('click', (e) => { const k = e.target.closest('[data-up]')?.dataset.up; if (k === 'now') this.update(); if (k === 'later') this.later(); });
    if (navigator.webdriver && !window.__notice) return; // 自動の確認・動画の撮影のときは出さない
    setTimeout(() => this.whatsNew(), 900);
    setTimeout(() => this.check(), 6000);
    setInterval(() => this.check(), EVERY);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.check(); });
    window.addEventListener('online', () => this.check());
  }
  // 練習中・録音中は出さない
  hold(on) { this.held = on; if (on) this.el.hidden = true; else if (this.pending) this.show(this.pending); }
  async check() {
    if (Date.now() - this.last < 60000) return;
    this.last = Date.now();
    const v = await latestVersion();
    if (!isNewer(v)) return;
    const p = (get('kanade.updLater') || '').split('|');
    if (p[0] === v && Date.now() - +p[1] < LATER) return;
    let rel = null;
    try { rel = (await import('../changelog.js?t=' + Date.now())).RELEASES; } catch (e) { /* 中身が読めなくても、出たことは知らせる */ }
    this.app.home.latest = v;
    this.show({ v, rel });
  }
  show(n) {
    this.pending = n;
    if (this.held || this.app.tools?.rec.active) return;
    const news = (n.rel || []).filter(r => compareVersions(r.v, VERSION) > 0).flatMap(r => r.items).filter(i => i.kind === 'new').map(i => i.ja);
    this.el.innerHTML = `<div class="upd-t"><b>新しいバージョン ${esc(n.v)} が出ました</b><span>${news.length ? esc(news.slice(0, 3).join('・')) + (news.length > 3 ? ` ほか ${news.length - 3} 件` : '') : 'こまかな直しが入っています'}<br><small>書きかけの楽譜は保存してから更新します。</small></span></div>
      <div class="upd-b"><button class="btn" data-up="later">あとで</button><button class="btn primary" data-up="now">今すぐ更新</button></div>`;
    this.el.hidden = false;
  }
  later() {
    set('kanade.updLater', `${this.pending?.v}|${Date.now()}`);
    this.pending = null; this.el.hidden = true;
    this.app.toast('ホーム画面の右下からも更新できます', 2600);
  }
  async update() {
    const a = this.app;
    this.el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    this.el.querySelector('[data-up="now"]').textContent = '更新しています…';
    if (a.textEd) a.closeEditor();
    if (a.guide.active) a.guide.leave();
    await a.save();
    if (!a.home.visible) set('kanade.resume', '1');
    return reloadFresh();
  }
  // 更新で読み込み直した直後か（1回だけ true）
  takeResume() { const r = get('kanade.resume') === '1'; if (r) try { localStorage.removeItem('kanade.resume'); } catch (e) { /* 使えない環境 */ } return r; }

  // ───────── 更新したあとの窓 ─────────
  async whatsNew() {
    const seen = get('kanade.seenVersion');
    // はじめて使う人には出さない（前から使っている人は、楽譜が残っているので分かる）
    if (!seen && !get('kanade.last')) return set('kanade.seenVersion', VERSION);
    const from = seen || '17.0.0';
    if (compareVersions(VERSION, from) <= 0) return;
    if (this.app.guide.active) return;
    this.openWindow(RELEASES.filter(r => compareVersions(r.v, from) > 0 && compareVersions(r.v, VERSION) <= 0));
    set('kanade.seenVersion', VERSION);
  }
  openWindow(rels) {
    this.rels = rels;
    this.win?.remove();
    const el = this.win = document.createElement('div');
    el.className = 'lv upw';
    document.body.appendChild(el);
    this.refresh();
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.closeWindow(); });
    el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-up="close"]')) return this.closeWindow(); this.app.learn.onClick(e); });
  }
  refresh() {
    if (!this.win) return;
    const y = this.win.querySelector('.upw-b')?.scrollTop || 0;
    this.win.innerHTML = `<div class="lv-box" role="dialog" aria-label="更新しました"><header><div><small>${esc(DATE)}</small><b>バージョン ${VERSION} に更新しました</b></div><button class="tb icon" data-up="close" title="閉じる"><svg viewBox="0 0 24 24" class="lsvg"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>
      <div class="upw-b"><p class="hm-lead">「チェック」を押すと短い動画が見られて、そのあと実際に試せます。</p>${this.app.learn.releasesHtml(this.rels, 9)}</div>
      <footer><span class="lv-sp">あとからホーム画面の「新機能」でも見られます</span><button class="btn primary" data-up="close">閉じる</button></footer></div>`;
    this.win.querySelector('.upw-b').scrollTop = y;
  }
  closeWindow() { this.win?.remove(); this.win = null; }
}
