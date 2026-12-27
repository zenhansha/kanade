// アカウントと楽譜の置き場所（ファイルだけ。データベースは使わない）
//   accounts.json … アカウントとログイン中の印（合言葉はそのまま置かず、scrypt で元に戻せない形にする）
//   docs/<id>.meta.json / docs/<id>.json … 楽譜の持ち主・リンク / 楽譜の中身
//   versions/<id>/<時刻>.json.gz … 前の版（縮めて置く） / versions/<id>/index.json … いつ・だれが
//   backup/<日付>/ … 1日1回の控え（14日分。前の日から変わっていないものは、同じファイルを指すだけ）
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const rand = (n = 16) => randomBytes(n).toString('base64url');
export const sha = (s) => createHash('sha256').update(String(s)).digest('base64url');
const DAY = 86400e3;
const COLORS = ['#d6336c', '#1c7ed6', '#2b8a3e', '#e8590c', '#7048e8', '#0c8599', '#a61e4d', '#5c940d'];
const writeSafe = (f, s) => { fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };
const hashPw = (pw, salt = rand(12)) => ({ salt, hash: scryptSync(pw.normalize('NFKC'), salt, 32).toString('base64url') });
const checkPw = (pw, h) => { if (!h) return false; const a = Buffer.from(hashPw(pw, h.salt).hash), b = Buffer.from(h.hash); return a.length === b.length && timingSafeEqual(a, b); };
const DUMMY = hashPw('x');
export const TRASH_DAYS = 30;
// メールアドレスは、前後の空白をとって小文字にそろえる。形がおかしければ null
export const cleanEmail = (s) => { const e = String(s ?? '').normalize('NFKC').trim().toLowerCase(); return e.length <= 200 && /^[a-z0-9.!#$%&'*+/=?^_{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(e) && !/^\.|\.\.|\.@|@-|-\./.test(e) ? e : null; };

export class Store {
  constructor(dir) {
    this.dir = dir;
    for (const d of ['', 'docs', 'versions', 'backup']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    this.accFile = path.join(dir, 'accounts.json');
    this.acc = fs.existsSync(this.accFile) ? JSON.parse(fs.readFileSync(this.accFile, 'utf8')) : { users: {}, sessions: {} };
    this.metas = new Map();
    for (const f of fs.readdirSync(path.join(dir, 'docs'))) if (f.endsWith('.meta.json')) { const m = JSON.parse(fs.readFileSync(path.join(dir, 'docs', f), 'utf8')); m.invites ||= {}; m.pins ||= {}; m.size ??= fs.statSync(this.p(m.id, '.json')).size; this.metas.set(m.id, m); }
  }
  saveAcc() { clearTimeout(this.accT); this.accT = setTimeout(() => this.flushAcc(), 300); }
  flushAcc() { clearTimeout(this.accT); writeSafe(this.accFile, JSON.stringify(this.acc)); }

  // ───── アカウント ─────
  byEmail(email) { return email ? Object.values(this.acc.users).find(u => u.email === email) || null : null; }
  find(x) { x = String(x ?? '').trim(); return x.includes('@') ? this.byEmail(cleanEmail(x)) : x ? this.byLogin(x) : null; } // メールアドレスか、前の版で作った ID
  byLogin(login) { const k = String(login).toLowerCase(); return Object.values(this.acc.users).find(u => u.login?.toLowerCase() === k) || null; }
  byOidc(p, sub) { return Object.values(this.acc.users).find(u => u.oidc?.[p] === sub) || null; }
  // pwHash：確認の番号を待つ間に、先に元に戻せない形にしておいたパスワード / recover：復元コードを出すか
  addUser({ login = null, email = null, verified = false, pw = null, pwHash = null, name, oidc = {}, recover = true }) {
    const uid = 'u' + rand(9), recovery = pw && recover ? rand(9).replace(/[-_]/g, 'x').toUpperCase() : null;
    this.acc.users[uid] = { uid, login, email, verified, name, color: COLORS[Object.keys(this.acc.users).length % COLORS.length], pw: pwHash || (pw ? hashPw(pw) : null), rec: recovery ? hashPw(recovery) : null, oidc, created: Date.now() };
    this.saveAcc();
    return { user: this.acc.users[uid], recovery };
  }
  hash(pw) { return hashPw(pw); }
  tryLogin(login, pw) { const u = this.find(login), ok = checkPw(pw, u?.pw || DUMMY); return u && u.pw && ok ? u : null; }
  tryRecover(login, code) { const u = this.find(login), ok = checkPw(String(code).trim().toUpperCase(), u?.rec || DUMMY); return u && u.rec && ok ? u : null; }
  setPw(u, pw, recover = true) { u.pw = hashPw(pw); const c = recover ? rand(9).replace(/[-_]/g, 'x').toUpperCase() : null; u.rec = c && hashPw(c); this.dropSessions(u.uid); this.saveAcc(); return c; }
  checkPw(u, pw) { return checkPw(pw, u.pw); }
  newSession(uid) {
    const t = rand(24), now = Date.now();
    for (const [k, s] of Object.entries(this.acc.sessions)) if (s.exp < now) delete this.acc.sessions[k];
    this.acc.sessions[sha(t)] = { uid, exp: now + 180 * DAY };
    this.saveAcc(); return t;
  }
  userOf(token) {
    if (!token) return null;
    const s = this.acc.sessions[sha(token)];
    if (!s || s.exp < Date.now()) return null;
    if (s.exp < Date.now() + 150 * DAY) { s.exp = Date.now() + 180 * DAY; this.saveAcc(); }
    return this.acc.users[s.uid] || null;
  }
  dropSession(token) { delete this.acc.sessions[sha(token)]; this.saveAcc(); }
  dropSessions(uid) { for (const [k, s] of Object.entries(this.acc.sessions)) if (s.uid === uid) delete this.acc.sessions[k]; this.saveAcc(); }
  removeUser(uid) {
    delete this.acc.users[uid]; this.dropSessions(uid);
    for (const m of [...this.metas.values()]) {
      if (m.owner === uid) this.removeDoc(m.id);
      else if (m.members[uid] || m.seen[uid] || m.pins[uid]) { delete m.members[uid]; delete m.seen[uid]; delete m.pins[uid]; this.saveMeta(m); }
    }
    this.flushAcc();
  }

  // ───── 楽譜 ─────
  p(id, ext) { return path.join(this.dir, 'docs', id + ext); }
  addDoc({ id = rand(9), owner, title, doc, link = 'edit' }) {
    const ownerKey = rand(18), now = Date.now();
    const m = { id, title, owner, ownerKey: sha(ownerKey), epoch: rand(4), rev: 0, created: now, updated: now, link: { role: link, key: rand(12) }, members: {}, seen: {}, invites: {}, pins: {} };
    this.metas.set(id, m); this.saveDoc(m, doc); return { m, ownerKey };
  }
  saveMeta(m) { writeSafe(this.p(m.id, '.meta.json'), JSON.stringify(m)); }
  saveDoc(m, packed) {
    const s = JSON.stringify(packed); writeSafe(this.p(m.id, '.json'), s);
    m.size = s.length; m.n = ['P', 'M'].map(L => packed.order[L].length - packed.dead[L].length); // 一覧に出す「○パート・○小節」
    this.saveMeta(m);
  }
  readDoc(id) { return JSON.parse(fs.readFileSync(this.p(id, '.json'), 'utf8')); }
  // 本当に消す。持ち主のほかの端末が「サーバーからなくなった」と勘違いして送り直さないように、消したことを覚えておく
  removeDoc(id) { const u = this.acc.users[this.metas.get(id)?.owner]; if (u) { (u.gone ||= []).push(id); u.gone.splice(0, u.gone.length - 2000); this.saveAcc(); } this.metas.delete(id); for (const e of ['.meta.json', '.json']) fs.rmSync(this.p(id, e), { force: true }); fs.rmSync(path.join(this.dir, 'versions', id), { recursive: true, force: true }); }
  // ゴミ箱の楽譜は、持ち主にだけ見える。メールでの招待は、アドレスを確かめた人にだけ見える（まだの人は、リンクも要る）
  docsOf(uid) { const u = this.acc.users[uid], em = u?.verified ? u.email : null; return [...this.metas.values()].filter(m => m.owner === uid || (!m.trash && (m.members[uid] || (em && m.invites[em]) || (m.seen[uid] && m.link.role !== 'off')))); }
  usedBy(uid) { let n = 0, size = 0; for (const m of this.metas.values()) if (m.owner === uid) { n++; size += m.size || 0; } return { n, size }; }
  // 持ち主のアカウントがない楽譜は、60日だれも触らなければ片付ける（手元の端末の楽譜はそのまま残る）
  // ゴミ箱に入れて30日たったものは、本当に消す
  sweep() { const t = Date.now(); for (const m of [...this.metas.values()]) if ((!m.owner && m.updated < t - 60 * DAY) || (m.trash && m.trash < t - TRASH_DAYS * DAY)) this.removeDoc(m.id); }

  // 置いてあるファイルの合計（バイト）。いっぱいになる前に、新しい共有と前の版を止めるために使う
  usage() {
    if (this.useT > Date.now()) return this.use;
    const sum = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, f) => { if (d === this.dir && f.name === 'backup') return n; const p = path.join(d, f.name); try { return n + (f.isDirectory() ? sum(p) : fs.statSync(p).size); } catch (e) { return n; } }, 0);
    this.useT = Date.now() + 300e3; return (this.use = sum(this.dir));
  }

  // ───── 1日1回の控え ─────
  // まちがって壊れたときに戻せるように、アカウントと今の楽譜を写しておく（サーバーの中なので、機械ごと壊れたときには効かない）
  backup(keep = 14, day = new Date().toISOString().slice(0, 10)) {
    const root = path.join(this.dir, 'backup'), to = path.join(root, day); if (fs.existsSync(to)) return false;
    const days = fs.readdirSync(root).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)).sort(), last = days.at(-1), tmp = to + '.tmp';
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp);
    fs.writeFileSync(path.join(tmp, 'accounts.json.gz'), gzipSync(JSON.stringify(this.acc)));
    for (const m of this.metas.values()) {
      const f = `${m.id}.${m.epoch}.${m.rev}.json.gz`, was = last && path.join(root, last, f);
      try { if (was && fs.existsSync(was)) fs.linkSync(was, path.join(tmp, f)); else fs.writeFileSync(path.join(tmp, f), gzipSync(JSON.stringify({ meta: m, doc: this.readDoc(m.id) }))); } catch (e) { console.error('控え', m.id, e.message); }
    }
    fs.renameSync(tmp, to); for (const d of days.slice(0, Math.max(0, days.length + 1 - keep))) fs.rmSync(path.join(root, d), { recursive: true, force: true });
    return true;
  }

  // ───── 前の版 ─────
  vdir(id) { return path.join(this.dir, 'versions', id); }
  versions(id) { try { return JSON.parse(fs.readFileSync(path.join(this.vdir(id), 'index.json'), 'utf8')); } catch (e) { return []; } } // 新しい順の [{ t, by }]
  addVersion(id, by, packed) {
    fs.mkdirSync(this.vdir(id), { recursive: true });
    const list = this.versions(id), t = Math.max(Date.now(), (list[0]?.t || 0) + 1);
    writeSafe(path.join(this.vdir(id), t + '.json.gz'), gzipSync(JSON.stringify({ by, doc: packed })));
    list.unshift({ t, by }); for (const o of list.splice(40)) fs.rmSync(path.join(this.vdir(id), o.t + '.json.gz'), { force: true });
    writeSafe(path.join(this.vdir(id), 'index.json'), JSON.stringify(list));
  }
  readVersion(id, t) { if (!this.versions(id).some(v => v.t === t)) return null; return JSON.parse(gunzipSync(fs.readFileSync(path.join(this.vdir(id), t + '.json.gz'))).toString('utf8')); }
}
