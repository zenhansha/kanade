// KANADE の共同編集サーバー
// ・楽譜ごとに「部屋」を1つ作り、届いた変更に順番を付けて全員に配る（混ぜ方は js/collab/doc.js。アプリと同じもの）
// ・リンクを知っている人は、アカウントなしで参加できる
// ・アカウント（メールアドレスとパスワード）があれば、自分の楽譜を全部ここに置ける。置いただけの楽譜は「リンク：参加できない」の状態で、自分だけが開ける
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import * as D from '../js/collab/doc.js';
import { Store, rand, sha, cleanEmail } from './store.mjs';
import { mailerFrom, MAILS } from './mail.mjs';
import { Oidc, providersFrom } from './oidc.mjs';

const RANK = { view: 1, edit: 2, owner: 3 };
const MAX_BODY = 8e6, LOG_MAX = 600, LOG_CHARS = 3e6;
const MAX_DOC = 10e6;  // 1曲の大きさ（文字数）
const MAX_DOCS = 1000; // 1人が置ける曲の数
const MAX_OPEN = 60e6; // 同時に開いておける楽譜の合計（文字数）。小さいサーバーのメモリーを使い切らないように
class Err extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const cleanName = (s, d = 'ゲスト') => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 30) || d;
const cleanColor = (s) => /^#[0-9a-f]{6}$/i.test(s) ? s : '#1c7ed6';
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function startServer({ dir, port = 8790, host = '127.0.0.1', origins = [], base = '', env = {}, trustProxy = false, unloadMs = 60000, versionMs = 600000, maxDisk = 4e9, maxUser = 200e6, mailer = mailerFrom(env), quiet = false } = {}) {
  const store = new Store(dir), rooms = new Map(), oidc = new Oidc(store, providersFrom(env), base);
  const okOrigin = (o) => origins.includes('*') || origins.includes(o);

  // ───── 使いすぎ・総当たりを止める ─────
  const hits = new Map();
  const limit = (key, n, ms, msg = '回数が多すぎます。少し待ってからもう一度どうぞ') => { const t = Date.now(), h = hits.get(key); if (!h || h.t < t) hits.set(key, { n: 1, t: t + ms }); else if (++h.n > n) throw new Err(429, msg); };
  const ipOf = (q) => (trustProxy && String(q.headers['x-forwarded-for'] || '').split(',').pop().trim()) || q.socket.remoteAddress;

  // ───── 部屋 ─────
  function room(id) {
    let r = rooms.get(id);
    if (r) { clearTimeout(r.unloadT); return r; }
    const m = store.metas.get(id); if (!m) return null;
    const doc = store.readDoc(id), size = JSON.stringify(doc).length;
    if (rooms.size && [...rooms.values()].reduce((n, x) => n + x.size, size) > MAX_OPEN) throw new Err(503, '今、サーバーが混み合っています。少し待ってからもう一度どうぞ');
    r = { m, size, d: D.unpackDoc(doc), log: [], logs: [], logSize: 0, clients: new Set(), dirty: false, by: new Set(), verAt: Date.now() };
    rooms.set(id, r); return r;
  }
  function flush(r) { clearTimeout(r.saveT); r.saveT = null; if (r.dirty) { r.dirty = false; store.saveDoc(r.m, D.packDoc(r.d)); } }
  function version(r) { if (!r.by.size || store.usage() > maxDisk) return; store.addVersion(r.m.id, [...r.by].slice(0, 8), D.packDoc(r.d)); r.by.clear(); r.verAt = Date.now(); }
  function unload(r) {
    if (r.clients.size || rooms.get(r.m.id) !== r) return;
    if (r.d.dead.M.size || r.d.dead.P.size) { D.compact(r.d); r.m.epoch = rand(4); r.dirty = true; }
    flush(r); rooms.delete(r.m.id);
  }
  const send = (c, o) => { if (c.ws.readyState === 1) c.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };
  const cast = (r, o, not) => { const s = JSON.stringify(o); for (const c of r.clients) if (c !== not) send(c, s); };
  const peers = (r) => [...r.clients].map(c => ({ id: c.id, name: c.name, color: c.color, role: c.role, acc: !!c.uid }));
  const shared = (m) => m.link.role !== 'off' || Object.keys(m.members).length > 0 || Object.keys(m.invites).length > 0;
  const linkInfo = (m, role) => ({ role: m.link.role, key: RANK[role] >= 2 || m.link.role === 'view' ? m.link.key : null });
  const owns = (m, { uid, ownerKey }) => !!((uid && m.owner === uid) || (ownerKey && same(sha(ownerKey), m.ownerKey)));
  // メールアドレスでの招待。アドレスを確かめていない人は、他人のアドレスを名乗っているかもしれないので、リンクの鍵も持っているときだけ通す
  const invited = (m, uid, key) => { const u = uid && store.acc.users[uid]; return u?.email && Object.hasOwn(m.invites, u.email) && (u.verified || same(key, m.link.key)) ? m.invites[u.email] : null; };
  function roleOf(m, { uid, key, ownerKey }) {
    if (m.trash) return null;
    if (owns(m, { uid, ownerKey })) return 'owner';
    const a = (uid && (m.members[uid] || invited(m, uid, key))) || null, b = m.link.role !== 'off' && same(key, m.link.key) ? m.link.role : null;
    return (RANK[a] || 0) >= (RANK[b] || 0) ? a : b;
  }
  // 権限が変わったら、つないでいる人にもすぐ反映する
  function recheck(m) {
    const r = rooms.get(m.id); if (!r) return;
    for (const c of [...r.clients]) {
      const role = roleOf(m, c.cred);
      if (!role) { send(c, { t: 'gone', why: 'この楽譜の共有は止められました' }); c.ws.close(4003); continue; }
      c.role = role; send(c, { t: 'role', role, link: linkInfo(m, role), shared: shared(m) });
    }
    cast(r, { t: 'peers', list: peers(r) });
  }

  // ───── API ─────
  const pubUser = (u) => ({ uid: u.uid, login: u.login, email: u.email || null, verified: !!u.verified, name: u.name, color: u.color, with: Object.keys(u.oidc || {}), pw: !!u.pw });
  const needUser = (c) => { if (!c.user) throw new Err(401, 'ログインしてください'); return c.user; };
  const needDoc = (c, id, min) => { const m = store.metas.get(id); const role = m && roleOf(m, { uid: c.user?.uid, key: c.body.key, ownerKey: c.body.ownerKey }); if (!role || RANK[role] < RANK[min]) throw new Err(404, '楽譜が見つからないか、権限がありません'); return { m, role }; };
  const goodPw = (s) => { if (typeof s !== 'string' || s.length < 8 || s.length > 200) throw new Err(400, 'パスワードは8文字以上にしてください'); return s; };
  const goodEmail = (s) => { const e = cleanEmail(s); if (!e) throw new Err(400, 'メールアドレスの形がちがいます'); return e; };
  // メールで送った番号を待っている手続き（登録・アドレスの確認・パスワードの変え直し）。15分だけ、メモリーの中に置く
  const codes = new Map();
  async function sendCode(c, kind, email, what, data = {}, mail = null, wait = true) {
    limit('mi' + c.ip, 20, 3600e3); limit('mt' + email, 5, 3600e3, 'このアドレスには何度も送っています。1時間ほど待ってからどうぞ'); limit('mail', 400, 86400e3, '今日はもうメールを送れません。明日もう一度どうぞ');
    const pending = rand(18), code = String(randomInt(1e6)).padStart(6, '0');
    codes.set(pending, { kind, email, ...data, h: sha(pending + code), dead: !!mail, tries: 0, exp: Date.now() + 900e3 });
    const job = Promise.resolve(mailer({ to: email, ...(mail || MAILS.code(what, code)) })); if (!wait) { job.catch((e) => console.error('メール', e.code || '', e.responseCode || '')); return pending; }
    try { await job; } catch (e) { codes.delete(pending); console.error('メール', e.code || '', e.responseCode || ''); throw new Err(502, 'メールを送れませんでした。アドレスを確かめて、もう一度どうぞ'); }
    return pending;
  }
  function takeCode(c, kind) {
    limit('ct' + c.ip, 60, 900e3); const id = String(c.body.pending || ''), p = codes.get(id);
    if (!p || p.kind !== kind || p.exp < Date.now()) throw new Err(410, '番号の期限が切れました。もう一度送り直してください');
    if (++p.tries > 6) { codes.delete(id); throw new Err(429, 'まちがいが続いたので、もう一度送り直してください'); }
    if (p.dead || !same(sha(id + String(c.body.code ?? '').normalize('NFKC').replace(/\D/g, '')), p.h)) throw new Err(403, '番号がちがいます');
    codes.delete(id); return p;
  }
  const signedIn = (u, x = {}) => ({ token: store.newSession(u.uid), user: pubUser(u), ...x });
  const libInfo = (m, uid) => ({ ...docInfo(m, uid), ...(m.owner === uid ? { role: 'owner', key: m.link.key } : {}), mine: m.owner === uid, epoch: m.epoch, rev: m.rev, shared: shared(m), link: m.link.role, trash: m.trash || null, pin: !!m.pins[uid], n: m.n || null, size: m.size || 0 });
  const docInfo = (m, uid) => ({ id: m.id, title: m.title, updated: m.updated, role: roleOf(m, { uid, key: m.seen[uid] ? m.link.key : null }), owner: store.acc.users[m.owner]?.name || null, key: m.link.role !== 'off' && RANK[roleOf(m, { uid, key: m.seen[uid] ? m.link.key : null })] >= RANK[m.link.role] ? m.link.key : null, online: rooms.get(m.id)?.clients.size || 0 });
  const api = {
    'GET providers': () => Object.entries(oidc.pv).map(([id, p]) => ({ id, ja: p.ja })),
    'GET config': () => ({ mail: !!mailer, providers: api['GET providers']() }),
    // 登録。メールを送れるときは、届いた番号を入れてもらうまでアカウントを作らない
    'POST signup': async (c) => {
      if (c.body.email == null) throw new Err(400, '新しい KANADE に更新してから、メールアドレスで登録してください');
      const email = goodEmail(c.body.email), name = cleanName(c.body.name, email.split('@')[0]); goodPw(c.body.pw); limit('su' + c.ip, 20, 86400e3);
      if (mailer) return { email, pending: await sendCode(c, 'signup', email, 'KANADE のアカウントを作る', { name, pwHash: store.hash(c.body.pw) }, store.byEmail(email) ? MAILS.exists() : null) };
      if (store.byEmail(email)) throw new Err(409, 'そのメールアドレスは、もう登録されています');
      const { user, recovery } = store.addUser({ email, pw: c.body.pw, name }); return signedIn(user, { recovery });
    },
    'POST signup/verify': (c) => { const p = takeCode(c, 'signup'); if (store.byEmail(p.email)) throw new Err(409, 'そのメールアドレスは、もう登録されています'); return signedIn(store.addUser({ email: p.email, verified: true, pwHash: p.pwHash, name: p.name }).user); },
    // パスワードを忘れた（メールの番号で）。登録があるかどうかは、返事からは分からないようにする
    'POST reset': async (c) => {
      if (!mailer) throw new Err(400, '復元コードを使ってください'); const email = goodEmail(c.body.email), u = store.byEmail(email);
      if (u?.verified) return { email, pending: await sendCode(c, 'reset', email, 'KANADE のパスワードを決め直す', { uid: u.uid }, null, false) }; // 送り終わるのを待つと、返事の速さで登録の有無が分かってしまう
      limit('mi' + c.ip, 20, 3600e3); return { email, pending: rand(18) };
    },
    'POST reset/verify': (c) => { goodPw(c.body.pw); const p = takeCode(c, 'reset'), u = store.acc.users[p.uid]; if (!u || u.email !== p.email) throw new Err(410, 'もう一度やり直してください'); store.setPw(u, c.body.pw, false); return signedIn(u); },
    // メールアドレスを登録する・変える・確かめる
    'POST me/email': async (c) => {
      const u = needUser(c), email = goodEmail(c.body.email), o = store.byEmail(email); limit('em' + u.uid, 10, 3600e3);
      if (u.pw && !store.checkPw(u, String(c.body.pw || ''))) throw new Err(403, 'パスワードがちがいます');
      if (mailer) return { email, pending: await sendCode(c, 'email', email, 'KANADE のメールアドレスを確かめる', { uid: u.uid }, o && o !== u ? MAILS.exists() : null) };
      if (o && o !== u) throw new Err(409, 'そのメールアドレスは、もう登録されています'); u.email = email; u.verified = false; store.saveAcc(); return { user: pubUser(u) };
    },
    'POST me/email/verify': (c) => {
      const u = needUser(c), p = takeCode(c, 'email'), o = store.byEmail(p.email); if (p.uid !== u.uid || (o && o !== u)) throw new Err(409, 'そのメールアドレスは使えません');
      if (u.email && u.verified && u.email !== p.email) Promise.resolve(mailer({ to: u.email, ...MAILS.moved(p.email) })).catch(() => {});
      u.email = p.email; u.verified = true; store.saveAcc(); return { user: pubUser(u) };
    },
    'POST login': (c) => {
      const who = String(c.body.login || '').normalize('NFKC').trim().toLowerCase().slice(0, 200); // メールアドレス（前の版で作った人は ID でも）
      limit('li' + c.ip, 30, 900e3); limit('ll' + who, 10, 900e3, 'まちがいが続いたので、15分ほど待ってからもう一度どうぞ');
      const u = store.tryLogin(who, String(c.body.pw || '')); if (!u) throw new Err(403, 'メールアドレスかパスワードがちがいます');
      hits.delete('ll' + who); return signedIn(u);
    },
    'POST recover': (c) => {
      limit('rc' + c.ip, 10, 900e3); limit('rl' + String(c.body.login).toLowerCase(), 10, 3600e3); goodPw(c.body.pw);
      const u = store.tryRecover(String(c.body.login || ''), String(c.body.code || '')); if (!u) throw new Err(403, 'メールアドレスか復元コードがちがいます');
      const recovery = store.setPw(u, c.body.pw); return { token: store.newSession(u.uid), user: pubUser(u), recovery };
    },
    'POST logout': (c) => { if (c.token) store.dropSession(c.token); return {}; },
    'GET me': (c) => ({ user: pubUser(needUser(c)) }),
    'POST me': (c) => { const u = needUser(c); if (c.body.name != null) u.name = cleanName(c.body.name, u.name); if (c.body.color) u.color = cleanColor(c.body.color); store.saveAcc(); return { user: pubUser(u) }; },
    'POST me/password': (c) => { const u = needUser(c); limit('pw' + u.uid, 10, 900e3); if (u.pw && !store.checkPw(u, String(c.body.old || ''))) throw new Err(403, '今のパスワードがちがいます'); goodPw(c.body.pw); const recovery = store.setPw(u, c.body.pw, !(mailer && u.verified)); return signedIn(u, recovery ? { recovery } : {}); },
    'POST me/delete': (c) => { const u = needUser(c); limit('dl' + u.uid, 10, 900e3); if (u.pw && !store.checkPw(u, String(c.body.pw || ''))) throw new Err(403, 'パスワードがちがいます'); for (const m of store.docsOf(u.uid)) if (m.owner === u.uid) closeRoom(m.id, '持ち主がこの楽譜を消しました'); store.removeUser(u.uid); return {}; },
    'POST auth/link': (c) => { const u = needUser(c); oidc.links.set(String(c.body.h).slice(0, 80), { uid: u.uid, exp: Date.now() + 600e3 }); return {}; },
    'POST auth/poll': (c) => { limit('po' + c.ip, 600, 900e3); const u = oidc.poll(String(c.body.k || '')); return u ? { token: store.newSession(u.uid), user: pubUser(u) } : { wait: true }; },
    'GET docs': (c) => { const u = needUser(c); return store.docsOf(u.uid).filter(m => !m.trash).sort((a, b) => b.updated - a.updated).slice(0, 300).map(m => docInfo(m, u.uid)); },
    // クラウドの一覧。gone = 自分が本当に消したもの（ここにないのに一覧からも消えていたら、端末が送り直してくれる）
    'GET library': (c) => { const u = needUser(c); limit('lb' + u.uid, 300, 300e3); return { user: pubUser(u), docs: store.docsOf(u.uid).sort((a, b) => b.updated - a.updated).map(m => libInfo(m, u.uid)), gone: u.gone || [], used: store.usedBy(u.uid).size, max: maxUser }; },
    'POST docs': (c) => {
      // ログイン中は、端末が決めた id で置く。返事が届く前に切れて同じものをもう一度送ってきても、2つにならない
      let id; const uid = c.user?.uid;
      if (uid && c.body.id != null) {
        id = String(c.body.id); if (!/^[\w-]{12,24}$/.test(id)) throw new Err(400, 'id がおかしいです'); const was = store.metas.get(id);
        if (was) { if (was.owner !== uid) throw new Err(409, 'その id は使えません'); if (was.trash) throw new Err(410, 'この楽譜はゴミ箱に入っています'); return { id, key: was.link.key, epoch: was.epoch, rev: 0 }; }
      }
      if (uid) { limit('du' + uid, 600, 86400e3); const x = store.usedBy(uid); if (x.n >= MAX_DOCS) throw new Err(507, `クラウドに置けるのは${MAX_DOCS}曲までです（ゴミ箱の分も入ります）`); if (x.size > maxUser) throw new Err(507, 'クラウドがいっぱいです。使わない楽譜を、ゴミ箱から完全に消してください'); } else limit('da' + c.ip, 30, 86400e3);
      if (store.metas.size >= 50000 || store.usage() > maxDisk) throw new Err(507, 'サーバーがいっぱいです');
      try { D.checkDoc(c.body.doc); } catch (e) { throw new Err(400, 'この楽譜はクラウドに置けませんでした：' + e.message); }
      const { m, ownerKey } = store.addDoc({ id, owner: uid || null, title: cleanName(c.body.title, '無題').slice(0, 80), doc: c.body.doc, link: ['view', 'edit', 'off'].includes(c.body.link) ? c.body.link : 'edit' });
      return { id: m.id, key: m.link.key, ...(uid ? {} : { ownerKey }), epoch: m.epoch, rev: 0 };
    },
    'POST doc/get': (c) => { if (c.user) limit('gu' + c.user.uid, 1200, 300e3); else limit('ge' + c.ip, 200, 300e3); const { m, role } = needDoc(c, c.body.id, 'view'), r = rooms.get(m.id); return { title: m.title, epoch: m.epoch, rev: m.rev, role, link: linkInfo(m, role), shared: shared(m), doc: r ? D.packDoc(r.d) : store.readDoc(m.id) }; },
    'POST doc/link': (c) => { const { m } = needDoc(c, c.body.id, 'owner'); if (['view', 'edit', 'off'].includes(c.body.role)) m.link.role = c.body.role; if (c.body.reset) m.link.key = rand(12); store.saveMeta(m); recheck(m); return linkInfo(m, 'owner'); },
    'POST doc/claim': (c) => { const u = needUser(c), { m } = needDoc(c, c.body.id, 'owner'); if (!m.owner) { m.owner = u.uid; store.saveMeta(m); } return {}; },
    'POST doc/members': (c) => {
      const { m, role } = needDoc(c, c.body.id, 'edit');
      return { invites: role === 'owner' ? Object.entries(m.invites).map(([email, r]) => ({ email, role: r })) : [], owner: store.acc.users[m.owner] ? { name: store.acc.users[m.owner].name } : null, list: Object.entries(m.members).filter(([u]) => store.acc.users[u]).map(([u, role]) => ({ uid: u, role, name: store.acc.users[u].name })) };
    },
    'POST doc/invite': (c) => {
      needUser(c); limit('iv' + c.user.uid, 60, 3600e3);
      const { m } = needDoc(c, c.body.id, 'owner'), who = String(c.body.email ?? c.body.login ?? '').trim();
      if (!['view', 'edit'].includes(c.body.role)) throw new Err(400, '権限がおかしいです'); if (Object.keys(m.members).length + Object.keys(m.invites).length >= 100) throw new Err(400, '招待できるのは100人までです');
      // そのアドレスの人が登録しているかどうかは、招待した人にも教えない（相手が開いたら、名前に変わる）
      if (who.includes('@')) { const e = goodEmail(who); if (store.acc.users[m.owner]?.email === e) throw new Err(400, 'それは持ち主のアドレスです'); m.invites[e] = c.body.role; store.saveMeta(m); recheck(m); return { email: e, link: linkInfo(m, 'owner') }; }
      const u = store.byLogin(who); if (!u) throw new Err(404, 'メールアドレスを入れてください'); if (u.uid === m.owner) throw new Err(400, 'その人は持ち主です');
      m.members[u.uid] = c.body.role; store.saveMeta(m); recheck(m); return {};
    },
    'POST doc/role': (c) => { const { m } = needDoc(c, c.body.id, 'owner');
      if (c.body.email != null) { const e = String(c.body.email); if (!Object.hasOwn(m.invites, e)) throw new Err(404, 'その人はいません'); if (['view', 'edit'].includes(c.body.role)) m.invites[e] = c.body.role; else delete m.invites[e]; store.saveMeta(m); recheck(m); return {}; }
      if (!Object.hasOwn(m.members, c.body.uid)) throw new Err(404, 'その人はいません'); if (['view', 'edit'].includes(c.body.role)) m.members[c.body.uid] = c.body.role; else { delete m.members[c.body.uid]; delete m.seen[c.body.uid]; } store.saveMeta(m); recheck(m); return {}; },
    'POST doc/leave': (c) => { const u = needUser(c), m = store.metas.get(c.body.id); if (m) { delete m.members[u.uid]; delete m.seen[u.uid]; delete m.pins[u.uid]; if (u.verified) delete m.invites[u.email]; store.saveMeta(m); } return {}; },
    // 共有をやめて、自分だけの楽譜に戻す（楽譜と前の版は残る）
    'POST doc/unshare': (c) => { const { m } = needDoc(c, c.body.id, 'owner'); if (!m.owner) throw new Err(400, 'アカウントの楽譜ではありません'); m.link = { role: 'off', key: rand(12) }; m.members = {}; m.invites = {}; m.seen = {}; store.saveMeta(m); recheck(m); return linkInfo(m, 'owner'); },
    'POST doc/trash': (c) => {
      const u = needUser(c), m = store.metas.get(String(c.body.id)); if (!m || m.owner !== u.uid) throw new Err(404, '楽譜が見つかりません');
      if (c.body.on && !m.trash) { const r = rooms.get(m.id); if (r) { version(r); flush(r); closeRoom(m.id, '持ち主がこの楽譜を片付けました', (x) => owns(m, x.cred) ? { why: 'この楽譜は、ゴミ箱に入りました', trash: true } : {}); } m.trash = Date.now(); store.saveMeta(m); }
      else if (!c.body.on && m.trash) { m.trash = null; m.updated = Date.now(); store.saveMeta(m); } return libInfo(m, u.uid);
    },
    'POST doc/pin': (c) => { const u = needUser(c), { m } = needDoc(c, c.body.id, 'view'); if (c.body.on) m.pins[u.uid] = 1; else delete m.pins[u.uid]; store.saveMeta(m); return {}; },
    'POST doc/delete': (c) => { const m = store.metas.get(String(c.body.id)); if (!m || !owns(m, { uid: c.user?.uid, ownerKey: c.body.ownerKey })) throw new Err(404, '楽譜が見つからないか、権限がありません'); closeRoom(m.id, '持ち主がこの楽譜の共有をやめました'); store.removeDoc(m.id); return {}; },
    'POST doc/versions': (c) => { const { m } = needDoc(c, c.body.id, 'view'); return store.versions(m.id); },
    'POST doc/version': (c) => { const { m } = needDoc(c, c.body.id, 'view'), v = store.readVersion(m.id, c.body.t); if (!v) throw new Err(404, 'その版はありません'); return v; },
  };
  function closeRoom(id, why, more = () => ({})) { const r = rooms.get(id); if (!r) return; for (const c of r.clients) { send(c, { t: 'gone', why, ...more(c) }); c.ws.close(4003); } clearTimeout(r.saveT); clearTimeout(r.unloadT); r.dirty = false; r.by.clear(); rooms.delete(id); }

  // ───── HTTP ─────
  const page = (r, code, title, body) => { r.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'" }); r.end(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{font:17px/1.7 system-ui,sans-serif;max-width:420px;margin:12vh auto;padding:0 20px;color:#222}b.n{display:block;font-size:56px;line-height:1.3}a.b{display:inline-block;background:#2b5bd7;color:#fff;padding:12px 26px;border-radius:10px;text-decoration:none;font-weight:700}</style>${body}`); };
  const srv = http.createServer(async (q, r) => {
    const url = new URL(q.url, 'http://x'), o = q.headers.origin;
    if (o && okOrigin(o)) { r.setHeader('access-control-allow-origin', o); r.setHeader('vary', 'origin'); r.setHeader('access-control-allow-headers', 'content-type, authorization'); r.setHeader('access-control-max-age', '86400'); }
    r.setHeader('x-content-type-options', 'nosniff');
    if (q.method === 'OPTIONS') { r.writeHead(o && okOrigin(o) ? 204 : 403); return r.end(); }
    if (url.pathname === '/health') { r.writeHead(200); return r.end('ok'); }
    const au = url.pathname.match(/^\/auth\/(\w+)\/(start|go|callback)$/);
    if (au && Object.hasOwn(oidc.pv, au[1])) {
      const [, p, step] = au, v = oidc.pv[p];
      try {
        limit('au' + ipOf(q), 60, 900e3); oidc.sweep();
        const h = url.searchParams.get('h') || '';
        if (step !== 'callback' && !/^[\w-]{43}$/.test(h)) throw new Error('KANADE の画面から開き直してください');
        if (step === 'start') return page(r, 200, `${v.ja} でログイン`, `<h1>${esc(v.ja)} でログイン</h1><p>今、KANADE の画面にこの番号が出ていますか？</p><b class="n">${Oidc.digits(h)}</b><p>出ていない・ちがう番号のときは、このページを閉じてください（ほかの人が送ってきたリンクかもしれません）。</p><p><a class="b" href="/auth/${p}/go?h=${h}">同じなので進む</a></p>`);
        if (step === 'go') { r.writeHead(302, { location: oidc.start(p, h), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); return r.end(); }
        const u = await oidc.callback(p, url.searchParams);
        return page(r, 200, 'ログインできました', `<h1>ログインできました</h1><p>${esc(u.name)} さん、このページを閉じて KANADE に戻ってください。</p><script>setTimeout(()=>window.close(),1200)</script>`);
      } catch (e) { return page(r, 400, 'ログインできませんでした', `<h1>ログインできませんでした</h1><p>${esc(e.code === 429 || /[ぁ-ん]/.test(e.message) ? e.message : 'もう一度やり直してください')}</p>`); }
    }
    const f = Object.hasOwn(api, `${q.method} ${url.pathname.slice(5)}`) && url.pathname.startsWith('/api/') ? api[`${q.method} ${url.pathname.slice(5)}`] : null;
    const reply = (code, j) => { r.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); r.end(JSON.stringify(j)); };
    if (!f) return reply(404, { error: 'ありません' });
    try {
      const ip = ipOf(q); limit('ip' + ip, 1200, 300e3);
      let body = {};
      if (q.method === 'POST') { const ch = []; let n = 0; for await (const x of q) { n += x.length; if (n > MAX_BODY) throw new Err(413, '大きすぎます'); ch.push(x); } try { body = JSON.parse(Buffer.concat(ch).toString('utf8') || '{}'); } catch (e) { throw new Err(400, '読めませんでした'); } if (!body || typeof body !== 'object') throw new Err(400, '読めませんでした'); }
      const token = /^Bearer ([\w-]{20,60})$/.exec(q.headers.authorization || '')?.[1] || null;
      reply(200, await f({ ip, body, token, user: store.userOf(token) }));
    } catch (e) { if (!e.code || !(e instanceof Err)) { console.error(e); return reply(500, { error: 'サーバーでエラーが起きました' }); } reply(e.code, { error: e.message }); }
  });

  // ───── 同時編集（WebSocket）─────
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY, perMessageDeflate: { threshold: 2048, concurrencyLimit: 2 } });
  srv.on('upgrade', (q, s, h) => { if (!q.url.startsWith('/ws') || !okOrigin(q.headers.origin)) { s.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return s.destroy(); } wss.handleUpgrade(q, s, h, (ws) => wss.emit('connection', ws, q)); });
  wss.on('connection', (ws, q) => {
    const ip = ipOf(q); let c = null, r = null; ws.ok = true;
    const helloT = setTimeout(() => ws.close(4000), 10000);
    ws.on('pong', () => { ws.ok = true; }); ws.on('error', () => {});
    let bucket = 60, bt = Date.now();
    ws.on('message', (raw) => {
      ws.ok = true; const now = Date.now(); bucket = Math.min(120, bucket + (now - bt) / 25); bt = now; if (--bucket < 0) return ws.close(4008);
      let x; try { x = JSON.parse(raw.toString('utf8')); } catch (e) { return ws.close(4000); }
      if (!x || typeof x !== 'object') return ws.close(4000);
      try {
        if (x.t === 'hello' && !c) {
          clearTimeout(helloT); limit('ws' + ip, 200, 300e3);
          const m = store.metas.get(String(x.doc)), user = store.userOf(x.token), cred = { uid: user?.uid, key: x.key, ownerKey: x.ownerKey }, role = m && roleOf(m, cred);
          // なぜ開けないかで、端末のすることが変わる：auth = ログインが切れている、trash = 自分のゴミ箱の中、missing = サーバーにない
          if (!role) { const more = { auth: (x.token && !user) || undefined, missing: !m || undefined, trash: (m?.trash && owns(m, cred)) || undefined }; ws.send(JSON.stringify({ t: 'gone', ...more, why: more.trash ? 'この楽譜はゴミ箱に入っています' : m ? 'この楽譜を開く権限がありません（リンクが止められたか、変えられました）' : 'この楽譜の共有は、もうありません' })); return ws.close(4003); }
          r = room(m.id); if (r.clients.size >= 40) { ws.send(JSON.stringify({ t: 'gone', why: 'この楽譜には、もう40人がつないでいます', retry: true })); r = null; return ws.close(4003); }
          c = { ws, id: rand(6), uid: user?.uid || null, cred, role, name: user ? user.name : cleanName(x.name), color: cleanColor(user ? user.color : x.color) };
          if (user && m.owner !== user.uid && !m.members[user.uid]) { const inv = invited(m, user.uid, x.key); if (inv) { m.members[user.uid] = inv; delete m.invites[user.email]; } else m.seen[user.uid] = now; store.saveMeta(m); }
          r.clients.add(c);
          const can = x.epoch === m.epoch && Number.isInteger(x.rev) && x.rev <= m.rev && m.rev - x.rev <= r.log.length;
          send(c, { t: 'init', me: c.id, role, title: m.title, link: linkInfo(m, role), shared: shared(m), owned: !!m.owner, mine: !!user && m.owner === user.uid, epoch: m.epoch, rev: m.rev, name: c.name, color: c.color, ...(can ? { ops: r.log.slice(r.log.length - (m.rev - x.rev)) } : { doc: D.packDoc(r.d) }) });
          cast(r, { t: 'peers', list: peers(r) });
          for (const o of r.clients) if (o !== c && o.pres) send(c, { t: 'p', id: o.id, s: o.pres });
          return;
        }
        if (!c) return ws.close(4000);
        if (x.t === 'op') {
          let why = RANK[c.role] >= 2 ? '' : '見るだけの参加なので、直せません';
          if (!why) try { D.checkChange(x.c); if (r.d.cells.size + x.c.sets.length > D.LIMITS.cells * 2) throw new Error('楽譜が大きすぎます'); if ((r.size += raw.length) > MAX_DOC) { r.size = [...r.d.cells].reduce((n, [k, v]) => n + k.length + v.length, 0); if (r.size + raw.length > MAX_DOC) throw new Error('楽譜が大きすぎます'); } } catch (e) { why = e.message; }
          if (why) return send(c, { t: 'rej', n: x.n, why });
          D.apply(r.d, x.c); r.m.rev++; r.m.updated = now; r.dirty = true; r.by.add(c.name);
          const z = raw.length, op = { rev: r.m.rev, by: c.id, n: String(x.n).slice(0, 40), c: x.c }; r.log.push(op); r.logs.push(z); r.logSize += z; while (r.log.length > LOG_MAX || (r.logSize > LOG_CHARS && r.log.length > 1)) { r.log.shift(); r.logSize -= r.logs.shift(); }
          const t = r.d.cells.get('meta/title'); if (t) r.m.title = cleanName(JSON.parse(t), '無題').slice(0, 80);
          send(c, { t: 'ack', n: x.n, rev: r.m.rev }); cast(r, { t: 'op', ...op }, c);
          if (!r.saveT) r.saveT = setTimeout(() => flush(r), 2000);
          if (now - r.verAt > versionMs) version(r);
        } else if (x.t === 'hb') send(c, { t: 'hb' });
        else if (x.t === 'p') { const s = JSON.stringify(x.s ?? null); if (s.length < 3000) { c.pres = x.s; cast(r, { t: 'p', id: c.id, s: x.s }, c); } }
        else if (x.t === 'name') { if (!c.uid) c.name = cleanName(x.name); else c.name = store.acc.users[c.uid]?.name || c.name; c.color = cleanColor(c.uid ? store.acc.users[c.uid]?.color : x.color); cast(r, { t: 'peers', list: peers(r) }); }
      } catch (e) { if (e instanceof Err) { ws.send(JSON.stringify({ t: 'gone', why: e.message, retry: true })); ws.close(4008); } else { console.error(e); ws.close(1011); } }
    });
    ws.on('close', () => { clearTimeout(helloT); if (!c || !r) return; r.clients.delete(c); cast(r, { t: 'peers', list: peers(r) }); if (!r.clients.size && rooms.get(r.m.id) === r) { version(r); r.unloadT = setTimeout(() => unload(r), unloadMs); } });
  });
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.ok) { ws.terminate(); continue; } ws.ok = false; ws.ping(); } const t = Date.now(); for (const [k, h] of hits) if (h.t < t) hits.delete(k); for (const [k, p] of codes) if (p.exp < t) codes.delete(k); oidc.sweep(); }, 25000);
  const chores = () => { try { store.sweep(); store.backup(); } catch (e) { console.error('片付け・控え', e.message); } }, daily = setInterval(chores, 3 * 3600e3); chores();
  const close = () => new Promise((ok) => { clearInterval(beat); clearInterval(daily); for (const ws of wss.clients) ws.close(1001); for (const r of rooms.values()) { clearTimeout(r.unloadT); version(r); flush(r); } store.flushAcc(); srv.close(ok); setTimeout(() => { srv.closeAllConnections(); }, 300); });
  return new Promise((ok) => srv.listen(port, host, () => { if (!quiet) console.log(`${mailer ? 'メール：送れます' : 'メール：まだ（アドレスの確認なし・復元コード）'}\nKANADE 共同編集サーバー http://${host}:${srv.address().port}`); ok({ url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${srv.address().port}`, close, store, rooms, setBase: (b) => { oidc.base = b; } }); }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const e = process.env;
  const s = await startServer({ dir: e.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data'), port: +(e.PORT || 8790), host: e.HOST || '127.0.0.1', origins: (e.ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080').split(',').map(x => x.trim()), base: e.BASE_URL || `http://localhost:${e.PORT || 8790}`, env: e, maxDisk: +(e.MAX_DISK_GB || 4) * 1e9, maxUser: +(e.MAX_USER_MB || 200) * 1e6, trustProxy: e.TRUST_PROXY === '1' });
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await s.close(); process.exit(0); });
}
