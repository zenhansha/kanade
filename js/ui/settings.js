// 環境設定の画面（ホーム画面の「環境設定」）。Word の「オプション」と同じように、左のまとまりを選ぶと右に設定が並ぶ。
//   ・表示 / 再生とスクロール / 音 / 入力と操作 / 起動と保存 … prefs.js の PREF_DEFS から自動で作る
//   ・上のバーとクイックアクセス … 上のバーに並べるボタンを、全部の操作・記号から選んで並べ替える
//   ・ショートカットキー … 1つ1つの操作のキーを、押して決める（いくつでも）
//   ・設定の保存・リセット … ファイルに書き出して、ほかの端末へ持っていける
// タッチでもマウスでも、全部ボタンでできる（キーの登録だけはキーボードが要る）
import { prefs, PREF_GROUPS, PREF_DEFS, DEF, showCombo, comboFromEvent } from '../prefs.js';
import { KEY_CMDS, KEY_CMD, keysOf } from './keys.js';
import { ROOMS } from '../audio/room.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (d, v) => `${Number.isInteger(d.step) ? v : (+v).toFixed(d.step < 0.1 ? 2 : d.step < 1 ? (String(d.step).split('.')[1]?.length || 1) : 0)}${d.unit === '%' || d.unit === 'ms' || d.unit === 'px' ? '' : ' '}${d.unit || ''}`;

export class Settings {
  constructor(app) {
    this.app = app;
    this.sec = 'view';
    this.keyQ = '';
    this.qatQ = '';
    this.recording = null; // キーを登録中の操作の id
  }
  // どこからでも開ける（歯車・Ctrl+,・クイックアクセスの「設定…」）
  open(sec = null) {
    if (sec) this.sec = sec;
    this.app.home.show('options');
  }

  html() {
    return `<h1>環境設定</h1>
      <p class="hm-lead">この端末だけの設定です（楽譜のファイルには入りません）。変えるとすぐに効きます。</p>
      <div class="pf-tabs" role="tablist">${PREF_GROUPS.map(g => `<button class="chip${g.id === this.sec ? ' on' : ''}" data-pfsec="${g.id}">${esc(g.ja)}</button>`).join('')}</div>
      <div class="pf-body" id="pfBody">${this.bodyHtml()}</div>`;
  }
  bodyHtml() {
    const s = this.sec;
    if (s === 'keys') return this.keysHtml();
    if (s === 'data') return this.dataHtml();
    let h = PREF_DEFS.filter(d => d.g === s).map(d => this.rowHtml(d)).join('');
    if (s === 'bar') h += this.qatHtml();
    if (s === 'view') {
      const a = this.app;
      h += `${a.isInstalled ? '' : '<div class="pf-row"><span class="pf-t">アプリとしてインストール<small>ホーム画面やデスクトップから、ふつうのアプリのように開けます</small></span><button class="hbtn" data-act="install">インストール…</button></div>'}
        <p class="hm-lead">楽譜はこの端末の中に自動で保存されます（ネットには送りません）。</p>
        <p class="hm-lead">ピアノの音：Salamander Grand Piano（作者 Alexander Holm、CC BY 3.0）を短くして使っています。</p>`;
    }
    return h;
  }
  rowHtml(d) {
    const v = prefs.get(d.id);
    const reset = prefs.isDefault(d.id) ? '' : `<button class="lnk pf-reset" data-pfreset="${d.id}" title="初めの設定に戻す">元に戻す</button>`;
    const t = `<span class="pf-t">${esc(d.ja)}${d.sub ? `<small>${esc(d.sub)}</small>` : ''}</span>`;
    if (d.type === 'bool') return `<label class="pf-row pf-bool">${t}${reset}<input type="checkbox" class="pf-sw" data-pf="${d.id}"${v ? ' checked' : ''}></label>`;
    if (d.type === 'choice') {
      const opts = d.opts === 'rooms' ? Object.entries(ROOMS).map(([k, r]) => [k, r.ja]) : d.opts;
      return `<div class="pf-row pf-col">${t}${reset}<div class="chips">${opts.map(([k, l]) => `<button class="chip${String(v) === k ? ' on' : ''}" data-pf="${d.id}" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div></div>`;
    }
    if (d.type === 'range') return `<div class="pf-row pf-col">${t}${reset}<div class="pf-range"><button class="tb icon pf-step" data-pfstep="${d.id}" data-d="-1" title="小さく">−</button><input type="range" data-pf="${d.id}" min="${d.min}" max="${d.max}" step="${d.step}" value="${v}"><button class="tb icon pf-step" data-pfstep="${d.id}" data-d="1" title="大きく">＋</button><b data-pfval="${d.id}">${fmt(d, v)}</b></div></div>`;
    return '';
  }

  // ── クイックアクセスツールバー ──
  qatCurHtml() {
    const rb = this.app.ribbon, L = prefs.get('qat');
    const cur = L.map((id, i) => { const q = rb.qatItem(id); return q ? `<div class="pf-qi"><span class="ri">${q.icon || ''}</span><span class="pf-qn">${esc(q.ja)}</span>
      <button class="tb icon" data-qup="${i}" title="左へ"${i ? '' : ' disabled'}><svg viewBox="0 0 24 24" class="lsvg"><path d="M15 6l-6 6 6 6"/></svg></button><button class="tb icon" data-qdown="${i}" title="右へ"${i < L.length - 1 ? '' : ' disabled'}><svg viewBox="0 0 24 24" class="lsvg"><path d="M9 6l6 6-6 6"/></svg></button><button class="tb icon" data-qdel="${i}" title="外す">✕</button></div>` : ''; }).join('');
    return (cur || '<p class="hm-lead">まだ何も並べていません。</p>') + (L.length ? '<button class="lnk" data-qclear="1">全部外す</button>' : '');
  }
  qatHtml() {
    return `<h2 class="pf-h">クイックアクセスツールバーに並べるもの</h2>
      <p class="hm-lead">リボンのボタンや記号を右クリック（長押し）しても追加できます。並べたボタンを右クリック（長押し）すると、動かす・外すができます。</p>
      <div class="pf-qat" id="pfQat">${this.qatCurHtml()}</div>
      <h2 class="pf-h">追加する</h2>
      <label class="hm-search pf-search"><input id="pfQatQ" type="search" placeholder="操作や記号の名前で探す（例：移調、保存、フェルマータ）" value="${esc(this.qatQ)}" autocomplete="off"></label>
      <div class="pf-qlist" id="pfQList">${this.qatListHtml()}</div>`;
  }
  qatListHtml() {
    const L = prefs.get('qat'), q = this.qatQ.trim().toLowerCase();
    let list = this.app.ribbon.qatChoices();
    if (q) list = list.filter(c => (c.ja + ' ' + c.where).toLowerCase().includes(q));
    const more = list.length > 80;
    return list.slice(0, 80).map(c => `<button class="pf-qc${L.includes(c.id) ? ' on' : ''}" data-qadd="${esc(c.id)}"><span class="ri">${c.icon || ''}</span><span class="pf-qn">${esc(c.ja)}<small>${esc(c.where)}</small></span><b>${L.includes(c.id) ? '✓' : '＋'}</b></button>`).join('') +
      (more ? `<p class="hm-lead">ほかに ${list.length - 80} 個あります。名前で探してください。</p>` : list.length ? '' : '<p class="hm-lead">見つかりません</p>');
  }

  // ── ショートカットキー ──
  keysHtml() {
    return `<p class="hm-lead">「＋キー」を押してから、使いたいキーを押すと登録されます（ほかの操作で使っているキーは付け替えられます）。1つの操作に、いくつでも付けられます。</p>
      <div class="pf-krow-top"><label class="hm-search pf-search"><input id="pfKeyQ" type="search" placeholder="操作の名前やキーで探す（例：保存、スラー、Ctrl+S）" value="${esc(this.keyQ)}" autocomplete="off"></label>
      <button class="hbtn" data-kresetall="1">全部、初めのキーに戻す</button></div>
      <div id="pfKeys">${this.keysListHtml()}</div>`;
  }
  keysListHtml() {
    const q = this.keyQ.trim().toLowerCase();
    const ov = prefs.get('keys');
    let html = '', lastG = null;
    for (const c of KEY_CMDS) {
      const ks = keysOf(c.id, ov);
      if (q && !(c.ja + ' ' + c.g + ' ' + ks.join(' ') + ' ' + ks.map(showCombo).join(' ')).toLowerCase().includes(q)) continue;
      if (c.g !== lastG) { html += `<h2 class="pf-h">${esc(c.g)}</h2>`; lastG = c.g; }
      const rec = this.recording === c.id;
      html += `<div class="pf-krow${rec ? ' rec' : ''}" data-kid="${c.id}"><span class="pf-kn">${esc(c.ja)}</span><span class="pf-kk">${ks.map(k => `<span class="kchip"><kbd>${esc(showCombo(k))}</kbd><button data-kdel="${c.id}" data-k="${esc(k)}" title="このキーを外す">✕</button></span>`).join('')}${rec ? '<span class="pf-wait">キーを押してください…（Esc でやめる）</span>' : ''}</span>
        <span class="pf-ka"><button class="tb" data-kadd="${c.id}">${rec ? 'やめる' : '＋キー'}</button>${ov[c.id] ? `<button class="lnk" data-kreset="${c.id}">元に戻す</button>` : ''}</span></div>`;
    }
    return html || '<p class="hm-lead">見つかりません</p>';
  }

  // ── 設定の保存・リセット ──
  dataHtml() {
    const n = Object.keys(prefs.v).length;
    return `<div class="pf-row pf-col"><span class="pf-t">設定をファイルに書き出す<small>ほかの iPad や PC に、同じ設定を持っていけます（kanade-settings.json）</small></span><button class="hbtn" data-pfexport="1">書き出す</button></div>
      <div class="pf-row pf-col"><span class="pf-t">設定ファイルを読み込む</span><label class="hbtn">読み込む…<input type="file" id="pfImport" accept=".json,application/json" hidden></label></div>
      <div class="pf-row pf-col"><span class="pf-t">全部の設定を初めに戻す<small>今は ${n} 個の設定を変えています（ショートカット・クイックアクセスも含む）</small></span><button class="hbtn danger" data-pfresetall="1">全部元に戻す</button></div>`;
  }

  // ───────── 操作 ─────────
  bind(root) {
    if (!root || root.dataset.pfBound) return;
    root.dataset.pfBound = '1';
    root.addEventListener('click', (e) => this.onClick(e));
    root.addEventListener('input', (e) => this.onInput(e));
    root.addEventListener('change', (e) => this.onChange(e));
  }
  rerender(keepScroll = true) {
    const body = this.app.home.el.querySelector('#pfBody');
    if (!body) return;
    const main = this.app.home.el.querySelector('#hmMain'), y = main?.scrollTop;
    body.innerHTML = this.bodyHtml();
    if (keepScroll && main) main.scrollTop = y;
  }
  onClick(e) {
    const t = e.target;
    const sec = t.closest('[data-pfsec]');
    if (sec) { this.sec = sec.dataset.pfsec; this.stopRec(); this.app.home.render(); return; }
    const pf = t.closest('button[data-pf]');
    if (pf) { prefs.set(pf.dataset.pf, pf.dataset.v); return this.rerender(); }
    const step = t.closest('[data-pfstep]');
    if (step) { const d = DEF[step.dataset.pfstep]; prefs.set(d.id, prefs.get(d.id) + d.step * +step.dataset.d); return this.rerender(); }
    const rs = t.closest('[data-pfreset]');
    if (rs) { e.preventDefault(); prefs.reset([rs.dataset.pfreset]); return this.rerender(); }
    // クイックアクセス
    const L = prefs.get('qat');
    const mv = (i, j) => { [L[i], L[j]] = [L[j], L[i]]; prefs.set('qat', L); this.rerender(); };
    const up = t.closest('[data-qup]'); if (up) return mv(+up.dataset.qup, +up.dataset.qup - 1);
    const dn = t.closest('[data-qdown]'); if (dn) return mv(+dn.dataset.qdown, +dn.dataset.qdown + 1);
    const del = t.closest('[data-qdel]'); if (del) { L.splice(+del.dataset.qdel, 1); prefs.set('qat', L); return this.rerender(); }
    if (t.closest('[data-qclear]')) { prefs.set('qat', []); return this.rerender(); }
    const add = t.closest('[data-qadd]');
    if (add) {
      const id = add.dataset.qadd, i = L.indexOf(id);
      if (i >= 0) L.splice(i, 1); else L.push(id);
      prefs.set('qat', L);
      const main = this.app.home.el.querySelector('#hmMain'), y = main?.scrollTop;
      this.app.home.el.querySelector('#pfQat').innerHTML = this.qatCurHtml();
      this.app.home.el.querySelector('#pfQList').innerHTML = this.qatListHtml();
      if (main) main.scrollTop = y;
      return;
    }
    // ショートカット
    const kadd = t.closest('[data-kadd]');
    if (kadd) { if (this.recording === kadd.dataset.kadd) this.stopRec(); else this.startRec(kadd.dataset.kadd); return; }
    const kdel = t.closest('[data-kdel]');
    if (kdel) { this.setKeys(kdel.dataset.kdel, keysOf(kdel.dataset.kdel).filter(k => k !== kdel.dataset.k)); return this.renderKeys(); }
    const kr = t.closest('[data-kreset]');
    if (kr) { const ov = prefs.get('keys'); delete ov[kr.dataset.kreset]; prefs.set('keys', ov); return this.renderKeys(); }
    if (t.closest('[data-kresetall]')) { if (confirm('ショートカットキーを全部、初めの割り当てに戻しますか？')) { prefs.reset(['keys']); this.renderKeys(); } return; }
    // 保存・リセット
    if (t.closest('[data-pfexport]')) return this.exportFile();
    if (t.closest('[data-pfresetall]')) {
      if (confirm('環境設定を全部、初めの状態に戻しますか？（ショートカット・クイックアクセスも元に戻ります。楽譜は消えません）')) { prefs.reset(); this.app.toast('環境設定を初めに戻しました'); this.rerender(); }
    }
  }
  onInput(e) {
    const t = e.target;
    if (t.id === 'pfKeyQ') { this.keyQ = t.value; return this.renderKeys(); }
    if (t.id === 'pfQatQ') { this.qatQ = t.value; this.app.home.el.querySelector('#pfQList').innerHTML = this.qatListHtml(); return; }
    if (t.type === 'range' && t.dataset.pf) { const d = DEF[t.dataset.pf]; const l = this.app.home.el.querySelector(`[data-pfval="${d.id}"]`); if (l) l.textContent = fmt(d, t.value); if (d.id === 'volume') this.app.synth.setVolume(+t.value / 100); }
  }
  onChange(e) {
    const t = e.target;
    if (t.classList.contains('pf-sw')) { prefs.set(t.dataset.pf, t.checked); return this.rerender(); }
    if (t.type === 'range' && t.dataset.pf) { prefs.set(t.dataset.pf, +t.value); return this.rerender(); }
    if (t.id === 'pfImport' && t.files?.[0]) {
      t.files[0].text().then((txt) => {
        try { const n = prefs.importText(txt); this.app.toast(`設定を読み込みました（${n} 個）`); } catch (err) { this.app.toast('読み込めませんでした：' + err.message, 3000); }
        this.rerender();
      });
    }
  }

  renderKeys() { const el = this.app.home.el.querySelector('#pfKeys'); if (el) el.innerHTML = this.keysListHtml(); }
  setKeys(id, list) {
    const ov = prefs.get('keys');
    const def = KEY_CMD[id].keys;
    if (JSON.stringify(list) === JSON.stringify(def)) delete ov[id]; else ov[id] = list;
    prefs.set('keys', ov);
  }
  // キーを押して登録する
  startRec(id) {
    this.stopRec();
    this.recording = id;
    this.recFn = (e) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) { this.stopRec(); return this.renderKeys(); }
      const combo = comboFromEvent(e);
      if (!combo) return;
      const other = KEY_CMDS.find(c => c.id !== id && keysOf(c.id).includes(combo));
      if (other && !confirm(`「${showCombo(combo)}」は「${other.ja}」に使っています。こちらに付け替えますか？`)) { this.stopRec(); return this.renderKeys(); }
      if (other) this.setKeys(other.id, keysOf(other.id).filter(k => k !== combo));
      const cur = keysOf(id);
      if (!cur.includes(combo)) this.setKeys(id, [...cur, combo]);
      this.app.toast(`「${KEY_CMD[id].ja}」に ${showCombo(combo)} を付けました`);
      this.stopRec();
      this.renderKeys();
    };
    window.addEventListener('keydown', this.recFn, true);
    this.renderKeys();
  }
  stopRec() {
    if (this.recFn) window.removeEventListener('keydown', this.recFn, true);
    this.recFn = null;
    this.recording = null;
  }
  exportFile() {
    const blob = new Blob([prefs.exportText()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'kanade-settings.json';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.app.toast('設定を書き出しました（kanade-settings.json）');
  }
}
