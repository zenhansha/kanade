// クラウド：ログインしている人の楽譜を、この端末とサーバーの両方に置いておく係
//   ・開いている楽譜は、共同編集と同じ線（js/collab/session.js）でその場で送る（js/ui/collab.js の attach）
//   ・開いていない楽譜は、ここが順番に見比べて、送る・受け取る・片付ける
//   ・端末にも写しがあるので、ネットがなくても開けて、直せる。つながったときに混ぜる
//   ・サーバーから理由なく消えている楽譜は、端末の写しから送り直す（本当に消したものは、サーバーが gone で教えてくれる）
import * as D from '../collab/doc.js';
import { Session } from '../collab/session.js';
import { SERVER } from '../collab/config.js';
import { storage } from '../io/storage.js';

// 保存のようすの印：ok = クラウドに保存済み | up = 送っている | down = クラウドだけにある | off = つながっていない | dev = この端末だけ
const CL = 'M7 18.5h10a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.2 10 4.3 4.3 0 0 0 7 18.5z', sv = (d) => `<svg viewBox="0 0 24 24" class="lsvg cli"><path d="${d}"/></svg>`;
export const CLOUD_I = { ok: sv(CL + 'M9.3 13.6l2 2 3.6-3.8'), up: sv(CL + 'M12 16v-4.6M10 13.2l2-2 2 2'), down: sv(CL + 'M12 11v4.6M10 13.8l2 2 2-2'), off: sv(CL + 'M4 4l16 17'), dev: sv('M6 3.5h12v17H6zM10.5 17.8h3') };
const KEEP = 60; // 開いていなくても、この端末に写しを置いておく曲の数（新しい順）
const load = (k) => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch (e) { return null; } };
const store = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 使えない環境 */ } };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const sum = (sc) => `${sc.parts.length}パート・${sc.measures.length}小節`;
export const mb = (n) => n < 1e5 ? '0.1MB 未満' : (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'MB';

export class Cloud {
  constructor(app) {
    this.app = app; this.lib = load('kanade.lib'); this.busy = false; this.left = 0; this.err = null; this.skip = new Set(); this.demo = null;
    window.addEventListener('online', () => { this.paint(); this.soon(800); }); window.addEventListener('offline', () => this.paint());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.soon(500, 20000); });
    setInterval(() => { if (app.home?.visible && document.visibilityState === 'visible') this.soon(0, 50000); }, 60000);
  }
  get c() { return this.app.collab; }
  get uid() { return this.c.account?.user.uid || null; }
  get mine() { return this.lib && this.lib.uid === this.uid ? this.lib : null; }
  // ログインしたけれど、前からこの端末にある楽譜をどうするか、まだ聞いていない
  get ask() { return !!this.uid && load('kanade.cloudOn') !== this.uid; }

  // ───── 一覧 ─────
  async refresh() {
    const uid = this.uid; if (!uid) return null;
    const r = await this.c.api('library'); if (uid !== this.uid) return null;
    this.lib = { uid, docs: r.docs, gone: r.gone, used: r.used, max: r.max }; store('kanade.lib', this.lib);
    this.c.setAccount({ ...this.c.account, user: r.user });
    return this.lib;
  }
  // 端末の楽譜とクラウドの楽譜を、1つの一覧にする。cid = クラウドでの id。st = ok（両方にある）| wait（まだ送っていない）| cloud（クラウドだけ）| local（この端末だけ）| out（ログアウト中）
  async docs() {
    if (this.demo) return this.demo.docs.filter(d => !d.trash);
    const uid = this.uid, by = new Map((this.mine?.docs || []).map(d => [d.id, d])), used = new Set(), out = []; this.others = 0;
    for (const l of await storage.list()) {
      if (l.acct && uid && l.acct !== uid) { this.others++; continue; } // 別のアカウントの楽譜
      const s = l.id === this.app.docId && this.c.on ? this.c.s : null; if (s) Object.assign(l, { collabId: s.info.id, acct: s.info.acct, fresh: !!s.info.fresh, dirty: s.pend.length > 0, rev: s.rev }); // 開いている楽譜は、今の状態で
      const c = uid && l.collabId ? by.get(l.collabId) : null, same = c && !l.dirty && !l.fresh;
      if (c) used.add(c.id);
      if (c?.trash && !l.dirty) continue;
      out.push({ ...l, cid: l.collabId, updated: same ? c.updated : l.updated, title: same && c.rev !== l.rev ? c.title : l.title, pinned: c ? c.pin : l.pinned, mine: c ? c.mine : l.mine, role: c ? c.role : l.role, shared: c ? c.shared : l.collabId ? l.shared : false, owner: c && !c.mine ? c.owner || '' : null, online: c?.online || 0, st: !l.collabId || !l.acct ? 'local' : !uid ? 'out' : l.dirty || l.fresh ? 'wait' : 'ok' });
    }
    for (const c of by.values()) if (!used.has(c.id) && !c.trash) out.push({ id: 'cloud:' + c.id, cid: c.id, key: c.key, title: c.title, updated: c.updated, pinned: c.pin, shared: c.shared, owner: c.mine ? null : c.owner || '', online: c.online, mine: c.mine, role: c.role, summary: c.n ? `${c.n[0]}パート・${c.n[1]}小節` : '', st: 'cloud' });
    this.waits = out.filter(d => d.st === 'wait').length;
    return out.sort((a, b) => b.updated - a.updated);
  }
  trash() { return this.demo ? this.demo.docs.filter(d => d.trash) : (this.mine?.docs || []).filter(d => d.trash).sort((a, b) => b.trash - a.trash); }
  status() {
    if (this.demo) return this.demo.docs.some(d => d.st === 'wait') ? { k: 'busy', ja: '1曲を、これからクラウドに送ります' } : { k: 'ok', ja: 'クラウドに保存済み' };
    if (!this.uid || this.ask) return null;
    if (navigator.onLine === false) return { k: 'off', ja: 'オフライン（つながったら、クラウドに保存します）' };
    if (this.busy && this.left) return { k: 'busy', ja: `クラウドと合わせています…（あと${this.left}曲）` };
    if (this.err) return { k: 'off', ja: this.err };
    return this.waits ? { k: 'busy', ja: `${this.waits}曲を、これからクラウドに送ります` } : { k: 'ok', ja: 'クラウドに保存済み' };
  }
  // ホームに出す、保存のようす
  html() { const s = this.app.sandbox && !this.demo ? null : this.status(); return `<span id="hmSync" class="hm-sync${s ? ' ' + s.k : ''}">${s ? CLOUD_I[{ ok: 'ok', busy: 'up', off: 'off' }[s.k]] + `<span>${s.ja.replace(/[&<>]/g, '')}</span>` : ''}</span>`; }
  // 端末で分かっていることを、一覧にすぐ反映する（つぎに合わせたときに、正しいものに置きかわる）
  mark(cid, x) { const c = this.mine; if (!c) return; c.docs = x ? c.docs.map(d => d.id === cid ? { ...d, ...x } : d) : c.docs.filter(d => d.id !== cid); store('kanade.lib', c); }
  paint(list = false) { const h = this.app.home; if (!h?.visible) return; const el = h.el.querySelector('#hmSync'); if (el) el.outerHTML = this.html(); if (list) h.reload(); }

  // ───── 見比べて合わせる ─────
  soon(ms = 300, gap = 0) { if (gap && Date.now() - (this.last || 0) < gap) return; clearTimeout(this.t); this.t = setTimeout(() => this.sync(), ms); }
  async sync() {
    if (!this.uid || this.ask || this.app.sandbox) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.again = false; this.last = Date.now(); let changed = false, bad = null;
    const uid = this.uid;
    try {
      const lib = await this.refresh(); if (!lib) return; await this.app.home?.reload();
      const by = new Map(lib.docs.map(d => [d.id, d])), gone = new Set(lib.gone), here = new Set(), jobs = [];
      for (const l of await storage.list()) {
        if (l.collabId) here.add(l.collabId);
        if (l.local || (l.acct && l.acct !== uid)) continue;
        const c = l.collabId && by.get(l.collabId);
        if (!l.collabId) jobs.push([l.id, () => this.upload(l.id)]);
        else if (l.claim) jobs.push([l.id, () => this.claim(l.id)]);
        else if (!l.acct) { if (c) jobs.push([l.id, () => this.tag(l.id)]); }
        else if (l.fresh) jobs.push([l.id, () => this.push(l.id)]);
        else if (!c) jobs.push([l.id, () => gone.has(l.collabId) ? (l.dirty ? this.free(l.id) : storage.remove(l.id)) : l.mine ? this.again1(l.id) : this.free(l.id)]);
        else if (c.trash) { if (l.dirty) jobs.push([l.id, async () => { await this.c.api('doc/trash', { id: c.id, on: false }); await this.push(l.id); }]); else jobs.push([l.id, () => storage.remove(l.id)]); }
        else if (l.dirty) jobs.push([l.id, () => this.push(l.id)]);
        else if (c.rev !== l.rev || c.epoch !== l.epoch) jobs.push([l.id, () => this.pull(l.id, c)]);
      }
      for (const c of lib.docs.filter(d => !d.trash).slice(0, KEEP)) if (!here.has(c.id)) jobs.push([null, () => this.pull(null, c)]);
      this.left = jobs.length; this.paint();
      for (const [id, f] of jobs) {
        if (uid !== this.uid || this.app.sandbox) break;
        if (id && (id === this.app.docId || this.skip.has(id))) { this.left--; continue; } // 開いている楽譜は、つながっている線が合わせる
        // つながらない・いっぱい・ログイン切れのときは、そこでやめる。1曲だけの困りごとなら、次の曲へ
        this.now = id; this.nowP = f().catch((e) => { if (e.net || [401, 429, 507].includes(e.status)) throw e; console.warn('同期', id, e.message); bad = e.status ? e.message : '1曲、クラウドと合わせられませんでした。その楽譜を開くと、もう一度試します'; });
        try { await this.nowP; } finally { this.now = null; }
        changed = true; this.left--; this.paint(this.left % 6 === 0 && this.left > 0);
      }
      if (changed) await this.refresh();
    } catch (e) { bad = e.status ? e.message : 'オフライン（つながったら、クラウドに保存します）'; if (!e.net && !e.status) console.warn('同期', e.message); } finally {
      this.busy = false; this.left = 0; this.err = bad; this.skip.clear(); this.paint(true);
      if (this.again) this.soon(1500);
    }
  }
  // これから開く楽譜を、同期の係が触っていたら、終わるまで待つ
  async release(id) { this.skip.add(id); if (this.now === id) { this.stop = true; await Promise.race([this.nowP?.catch(() => {}), wait(4000)]); this.stop = false; } }
  async patch(id, fn) { const d = await storage.get(id); if (!d || id === this.app.docId) return null; fn(d); await storage.put(d); return d; }

  fresh(score) { const d = D.split(score); return { ...this.c.freshInfo(), base: D.packDoc(d) }; }
  async upload(id) { if (await this.patch(id, (d) => { d.collab = this.fresh(d.score); d.local = false; })) { await this.push(id); const d = await storage.get(id); if (d?.pinned && !d.collab?.fresh) await this.c.api('doc/pin', { id: d.collab.id, on: true }); } }
  async again1(id) { await this.patch(id, (d) => { d.collab = { ...d.collab, ...this.fresh(d.score), id: d.collab.id }; }); await this.push(id); } // サーバーから消えていたので、送り直す
  async free(id) { await this.patch(id, (d) => { d.collab = null; d.local = true; }); }
  async tag(id) { await this.patch(id, (d) => { d.collab.acct = this.uid; }); }
  async claim(id) { const d = await storage.get(id), i = d?.collab; if (!i) return; await this.c.api('doc/claim', { id: i.id, ownerKey: i.ownerKey }).catch((e) => { if (e.status !== 404) throw e; }); await this.patch(id, (x) => { Object.assign(x.collab, { owned: true, mine: true, acct: this.uid }); }); }
  // 開いていない楽譜の、まだ送っていない変更を送る（画面なしで、同じ線をつなぐ）
  async push(id) {
    const doc = await storage.get(id); if (!doc?.collab) return; let out = null, err = null;
    const h = { score: doc.score, setScore: (sc) => { h.score = sc; }, create: (x) => this.c.create(x), hold: () => { out = 'hold'; return true; }, refused: (e) => { err = e; out = 'no'; return false; }, onGone: (w, x) => { out = x?.trash || x?.missing ? 'later' : 'gone'; } };
    const s = new Session(h, { url: SERVER.replace(/^http/, 'ws') + '/ws', info: doc.collab, cred: () => this.c.account?.token, name: this.c.name, color: this.c.color });
    s.open(); let ok = 0;
    for (let t = Date.now(); !out && Date.now() - t < 25000 && !this.stop;) { await wait(60); ok = s.online && !s.pend.length ? ok + 1 : 0; if (ok > 3) out = 'ok'; }
    const info = s.saved(); s.close();
    if (id === this.app.docId) return;
    if (out === 'ok') await storage.put({ ...doc, title: h.score.meta.title || '無題', summary: sum(h.score), score: h.score, collab: { ...info, acct: this.uid } });
    else if (out === 'gone') await this.free(id);
    else if (err) throw err;
    else if (!out && !this.stop) throw Object.assign(new Error('時間切れ'), { net: true });
  }
  // クラウドの楽譜を、この端末に写す
  async pull(id, c) {
    const r = await this.c.api('doc/get', { id: c.id, key: c.key || undefined }); D.checkDoc(r.doc);
    const score = D.join(D.unpackDoc(r.doc)); D.repair(score); const old = id ? await storage.get(id) : null;
    const lid = id || await this.freeId(c.id); if (lid === this.app.docId || (id && !old) || (old && old.collab?.dirty)) return;
    await storage.put({ ...(old || {}), id: lid, title: score.meta.title || '無題', updated: c.updated, pinned: c.pin, summary: sum(score), score, collab: { ...(old?.collab || {}), id: c.id, key: c.key || r.link?.key || '', epoch: r.epoch, rev: r.rev, role: r.role, link: r.link, shared: r.shared, mine: c.mine, owned: c.mine || old?.collab?.owned, acct: this.uid, fresh: false, dirty: false, base: r.doc } });
    return lid;
  }
  // 端末の中での名前。同じ名前の楽譜（共有が終わったあとの写しや、別のアカウントのもの）がもうあれば、上書きしないように別の名前にする
  async freeId(cid) { const id = 'c' + cid; return id === this.app.docId || await storage.get(id) ? storage.newId() : id; }

  // ───── ログイン・ログアウト ─────
  async waiting() { return (await storage.list()).filter(d => !d.collabId && !d.local); }
  // ログインしたとき：前からこの端末にある楽譜を、クラウドにも置くか聞く
  async onLogin() {
    const a = this.app, uid = this.uid, go = () => { store('kanade.cloudOn', uid); this.c.adopt(); this.soon(0); a.home.reload(); };
    if (!this.ask) return go();
    const list = await this.waiting(); if (!list.length) return go();
    a.dialogs.open({
      title: 'この端末の楽譜もクラウドに保存しますか？', narrow: true,
      body: `<p>この端末に、前からの楽譜が<b> ${list.length}曲</b>あります。クラウドに保存すると、ログインしたほかの端末からも開けます。</p><p class="hm-lead">自分だけが開けます。これから作る楽譜は、自動でクラウドに保存されます。</p>`,
      buttons: [{ label: 'この端末だけに置く', onClick: () => { (async () => { for (const d of list) { const x = await storage.get(d.id); if (x && !x.collab) { x.local = true; await storage.put(x); } } if (list.some(d => d.id === a.docId)) a.localOnly = true; go(); })(); } }, { label: 'クラウドに保存する', cls: 'primary', onClick: () => { go(); } }],
    });
  }
  // ログアウト：まだ送っていない変更を送ってから。erase = この端末の写しも消す
  async leave(erase) {
    const uid = this.uid; await this.app.save(); let kept = 0;
    if (erase) {
      if (this.c.s) for (let t = Date.now(); this.c.s?.pend.length && Date.now() - t < 5000;) await wait(100);
      await this.app.save(); this.app.newBlank(); for (let t = Date.now(); this.busy && Date.now() - t < 20000;) await wait(100); await this.sync();
      for (const l of await storage.list()) if (l.acct === uid) { if (l.dirty || l.fresh) kept++; else await storage.remove(l.id); }
    }
    this.lib = null; store('kanade.lib', null); return kept;
  }
  // アカウントを消したとき：端末の写しは、ただの「この端末の楽譜」に戻す
  async forget(uid) { for (const l of await storage.list()) if (l.acct === uid) { const d = await storage.get(l.id); d.collab = null; await storage.put(d); } this.lib = null; store('kanade.lib', null); store('kanade.cloudOn', null); }

  // ───── ホームのメニューから ─────
  // 一覧の1曲を、この端末に写してから返す（クラウドにしかない楽譜でも、名前の変更や複製ができるように）
  async local(d) { if (!String(d.id).startsWith('cloud:')) return d.id; return this.pull(null, { ...(this.mine?.docs.find(x => x.id === d.cid) || {}), id: d.cid }); }
  async toTrash(d) {
    if (this.demo) { d.trash = Date.now(); return; }
    if (d.st === 'wait') await this.push(d.id); // まだ送っていない変更も、ゴミ箱の中に入れておく
    await this.c.api('doc/trash', { id: d.cid, on: true }); if (!d.id.startsWith('cloud:')) await storage.remove(d.id); await this.refresh();
  }
  async restore(cid) { if (this.demo) { const d = this.demo.docs.find(x => x.id === cid); d.trash = null; d.updated = Date.now(); return; } await this.c.api('doc/trash', { id: cid, on: false }); await this.refresh(); this.soon(0); }
  async pin(d, on) { if (this.demo) { d.pinned = on; return; } await this.c.api('doc/pin', { id: d.cid, on }); const c = this.mine?.docs.find(x => x.id === d.cid); if (c) { c.pin = on; store('kanade.lib', this.lib); } }
  async erase(cid) { if (this.demo) { this.demo.docs = this.demo.docs.filter(x => x.id !== cid); return; } await this.c.api('doc/delete', { id: cid }); await this.refresh(); }

  // ───── レッスンの練習用（サーバーにはつながない）─────
  demoStart(scores) { this.app.saveKey = null; const t = Date.now(); this.demo = { docs: scores.map(([title, score, more], i) => ({ id: 'demo' + i, title, score, updated: t - i * 5e6 - 6e5, pinned: false, shared: false, owner: null, st: 'ok', mine: true, cid: 'demo' + i, summary: sum(score), ...more })) }; this.app.updateSaveState(); }
  demoEnd() { if (!this.demo) return; this.demo = null; this.app.updateSaveState(); }
}
