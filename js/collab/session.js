// 共同編集：1つの楽譜を、サーバーの部屋とつないでおく係
//   conf … サーバーが順番を決めた楽譜   pend … 送ったけれど、まだ順番が決まっていない自分の変更
//   view … conf に pend を重ねたもの（= 画面に出ている楽譜）
// 自分の変更はすぐ画面に出て、あとから順番が決まる。つながっていない間も編集でき、つながったら送る
import * as D from './doc.js';

const rid = () => Math.random().toString(36).slice(2, 8);

export class Session {
  // host：楽譜を持っている側（App）。host.score、host.setScore(score, map)、host.busy(lists)、host.onState()、host.onPeers()、host.onGone(why)、host.notify(文)
  constructor(host, { url, info, cred, name, color, Socket = globalThis.WebSocket }) {
    Object.assign(this, { host, url, info, cred, name, color, Socket });
    this.role = info.role || 'edit'; this.peers = []; this.me = null; this.pres = new Map();
    this.pend = []; this.undoS = []; this.redoS = []; this.tag = rid(); this.seq = 0;
    this.state = 'connecting'; this.tries = 0; this.closed = false;
    this.conf = info.base ? D.unpackDoc(info.base) : D.split(host.score);
    this.epoch = info.epoch; this.rev = info.rev ?? 0;
    this.view = D.cloneDoc(this.conf);
    if (info.base && this.canEdit) this.local(null); // 前回、送る前に閉じた変更があれば送る
    this.wake = () => { if (this.closed || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return; if (this.state !== 'online') { this.tries = 0; this.open(); } else this.probe(); };
    this.hbT = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') this.probe(); }, 30000); this.hbT.unref?.();
    if (typeof window !== 'undefined') { window.addEventListener('online', this.wake); document.addEventListener('visibilitychange', this.wake); }
  }
  get canEdit() { return this.role !== 'view'; }
  get online() { return this.state === 'online'; }
  setState(s) { if (s !== this.state) { this.state = s; this.host.onState?.(); } }

  // ───── つなぐ ─────
  open() {
    if (this.closed) return;
    clearTimeout(this.retryT); this.held = false;
    if (this.info.fresh) return this.host.blank?.() ? undefined : this.create(); // まだ何も書いていない白紙は、送らない
    if (this.ws) { this.ws.onclose = this.ws.onmessage = null; try { this.ws.close(); } catch (e) { /* もう閉じている */ } }
    let ws; try { ws = new this.Socket(this.url); } catch (e) { return this.retry(); }
    this.ws = ws; const openT = setTimeout(() => ws.close(), 12000);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', doc: this.info.id, key: this.info.key, ownerKey: this.info.ownerKey, token: this.cred?.() || undefined, name: this.name, color: this.color, epoch: this.epoch, rev: this.rev }));
    ws.onmessage = (e) => { clearTimeout(openT); let x; try { x = JSON.parse(e.data); } catch (er) { return; } this.on(x); };
    ws.onclose = () => { clearTimeout(openT); if (this.ws === ws) { this.ws = null; this.retry(); } };
    ws.onerror = () => {};
  }
  // まだサーバーに置いていない楽譜を置く。置けたら、つなぐ（つながらない間の編集は、ためておいてあとで送る）
  async create() {
    if (this.making) return; this.making = true; let r = null;
    try { r = await this.host.create({ id: this.info.id, doc: D.packDoc(this.conf), title: this.host.score.meta?.title || '無題' }); } catch (e) {
      this.making = false; if (this.closed) return;
      if (!e.status || e.status >= 500 && e.status !== 507 || e.status === 429) return this.retry();
      this.refused = e.message; if (!this.host.refused?.(e)) this.hold(); return;
    }
    this.making = false; this.refused = null; this.info.fresh = false; this.info.key = r.key; this.epoch = r.epoch; this.rev = r.rev;
    if (!this.closed) this.open();
  }
  // iPad のスリープや Wi-Fi の切り替えのあとは、切れているのに「つながっている」ままのことがある。返事がなければ、つなぎ直す
  probe(ms = 6000) {
    if (this.state !== 'online' || this.probeT) return;
    this.heard = false; this.send({ t: 'hb' });
    this.probeT = setTimeout(() => { this.probeT = null; if (!this.heard && !this.closed && this.state === 'online') { this.setState('offline'); this.open(); } }, ms);
  }
  retry() {
    if (this.closed) return;
    this.pres.clear(); this.peers = []; this.host.onPeers?.(); this.setState('offline');
    this.retryT = setTimeout(() => this.open(), Math.min(15000, 800 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6));
  }
  close() {
    this.closed = true; clearInterval(this.hbT); clearTimeout(this.probeT); clearTimeout(this.retryT); clearTimeout(this.refT); clearTimeout(this.presT);
    if (typeof window !== 'undefined') { window.removeEventListener('online', this.wake); document.removeEventListener('visibilitychange', this.wake); }
    if (this.ws) { this.ws.onclose = null; try { this.ws.close(); } catch (e) { /* もう閉じている */ } this.ws = null; }
    this.setState('closed');
  }
  send(o) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); }

  // ───── 届いたもの ─────
  on(x) {
    this.heard = true;
    if (x.t === 'init') {
      this.me = x.me; this.role = x.role; this.info.role = x.role; this.info.link = x.link; this.info.owned = x.owned; this.info.mine = x.mine; this.info.shared = x.shared; this.name = x.name; this.color = x.color; this.tries = 0;
      if (x.doc) {
        try { D.checkDoc(x.doc); } catch (e) { return this.gone('この楽譜は読み込めませんでした'); }
        if (x.epoch !== this.epoch) this.undoS = this.redoS = [];
        this.conf = D.unpackDoc(x.doc); this.undoS = [...this.undoS]; this.redoS = [...this.redoS];
      } else for (const o of x.ops) this.take(o);
      this.epoch = x.epoch; this.rev = x.rev; this.setState('online');
      if (!this.canEdit) this.pend = [];
      for (const p of this.pend) this.send({ t: 'op', n: p.n, c: p.c });
      this.host.onPeers?.(); this.host.onState?.(); this.refresh(true);
      this.lastPres = null; if (this.myPres) this.sendPres(this.myPres);
    } else if (x.t === 'op') { this.take(x); this.rev = x.rev; this.refresh(); }
    else if (x.t === 'ack') { const p = this.pend[0]; if (p?.n === x.n) { this.pend.shift(); D.apply(this.conf, p.c); this.rev = x.rev; } if (!this.pend.length) this.host.onState?.(); }
    else if (x.t === 'rej') { this.pend = this.pend.filter(p => p.n !== x.n); this.host.notify?.('この変更は共有できなかったので、元に戻しました：' + x.why); this.refresh(true); }
    else if (x.t === 'peers') { this.peers = x.list; for (const k of [...this.pres.keys()]) if (!x.list.some(p => p.id === k)) this.pres.delete(k); this.host.onPeers?.(); }
    else if (x.t === 'p') { this.pres.set(x.id, x.s); this.host.onPresence?.(); }
    else if (x.t === 'role') { const was = this.role; this.role = x.role; this.info.role = x.role; this.info.link = x.link; this.info.shared = x.shared; this.host.onState?.(); if (was !== x.role) this.host.notify?.(this.canEdit ? 'この楽譜を直せるようになりました' : '「見るだけ」に変わりました'); if (!this.canEdit) { this.pend = []; this.refresh(true); } }
    else if (x.t === 'gone') { if (x.retry) return; if (this.host.hold?.(x)) return this.hold(); this.gone(x.why, x); }
  }
  gone(why, x = {}) { this.close(); this.host.onGone?.(why, x); }
  // つなぐのをやめて待つ（ログインが切れている間など）。編集は続けられて、open() でまたつながる
  hold() {
    this.held = true; clearTimeout(this.retryT);
    if (this.ws) { this.ws.onclose = this.ws.onmessage = null; try { this.ws.close(); } catch (e) { /* もう閉じている */ } this.ws = null; }
    this.pres.clear(); this.peers = []; this.host.onPeers?.(); this.setState('offline'); this.host.onState?.();
  }
  take(o) { // 順番の決まった変更を1つ受け取る（自分が送って、返事をもらう前に切れたものも混ざっている）
    try { D.checkChange(o.c); } catch (e) { return; }
    if (this.pend[0]?.n === o.n) this.pend.shift();
    D.apply(this.conf, o.c);
  }
  // 画面の楽譜を新しくする（音符を引っぱっている途中などは、終わるまで待つ）
  refresh(now = false) {
    if (this.closed) return;
    clearTimeout(this.refT);
    this.refT = setTimeout(() => this.sync(), now ? 0 : 60);
  }
  sync() {
    if (this.closed) return;
    const nv = D.cloneDoc(this.conf); for (const p of this.pend) D.apply(nv, p.c);
    const lists = ['M', 'P'].some(L => D.alive(nv, L).join() !== D.alive(this.view, L).join());
    if (this.host.busy?.(lists)) { this.refT = setTimeout(() => this.sync(), 150); return; }
    if (!lists && nv.cells.size === this.view.cells.size && [...nv.cells].every(([k, v]) => this.view.cells.get(k) === v)) { this.view = nv; return; }
    this.show(nv);
  }
  show(nv, extra) {
    const was = this.view, score = D.join(nv); D.repair(score); this.view = nv;
    const at = (L) => { const a = D.alive(was, L), b = D.alive(nv, L), ix = new Map(b.map((id, i) => [id, i])); return (i) => { for (let k = i; k >= 0; k--) if (ix.has(a[k])) return ix.get(a[k]); return 0; }; };
    this.host.setScore(score, { m: at('M'), p: at('P') }, extra);
  }

  // ───── 自分の変更 ─────
  // 楽譜を直したあとに呼ぶ。直した所だけを取り出して送る
  local(label, before) {
    if (this.closed) return;
    const c = D.diff(this.view, this.host.score); if (!c) return;
    if (!this.canEdit) { this.host.notify?.('見るだけで参加しているので、直せません'); this.show(D.cloneDoc(this.view)); return; }
    this.push(c);
    if (label != null) { this.undoS.push({ c, label, before }); if (this.undoS.length > 200) this.undoS.shift(); this.redoS = []; }
  }
  push(c) { const p = { n: this.tag + (this.seq++).toString(36), c }; D.apply(this.view, c); this.pend.push(p); this.send({ t: 'op', n: p.n, c }); this.host.onState?.(); }
  get canUndo() { return this.canEdit && this.undoS.length > 0; }
  get canRedo() { return this.canEdit && this.redoS.length > 0; }
  // 元に戻す・やり直し：自分の変更だけを逆向きに当てる（ほかの人の作業は消さない）
  undo() { return this.step(this.undoS, this.redoS, (c) => D.invert(c)); }
  redo() { return this.step(this.redoS, this.undoS, (c) => c); }
  step(from, to, f) {
    if (!this.canEdit) return null;
    const e = from.pop(); if (!e) return null;
    const c = f(e.c), nv = D.cloneDoc(this.view), changed = D.apply(nv, c);
    to.push(e);
    if (changed) { this.push(c); this.show(nv, from === this.undoS ? e.before : null); }
    return { label: e.label, changed };
  }

  // ───── いる場所を知らせる ─────
  presence(s) { this.myPres = s; if (this.presT) return; this.presT = setTimeout(() => { this.presT = null; this.sendPres(this.myPres); }, 120); }
  sendPres(s) { const j = JSON.stringify(s); if (j === this.lastPres || !this.online) return; this.lastPres = j; this.send({ t: 'p', s }); }

  // 端末に保存しておくもの（つぎに開いたとき、続きからつなぐ）
  // dirty = まだ送り終わっていない変更がある
  saved() { return { ...this.info, epoch: this.epoch, rev: this.rev, dirty: this.pend.length > 0, base: D.packDoc(this.conf) }; }
}
