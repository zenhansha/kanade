// サーバーとつなぐ係のテスト（本物の通信で、何人かが同時に直す）  node server/test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { WebSocket } from 'ws';
import { startServer } from './server.mjs';
import { Oidc } from './oidc.mjs';
import { sha } from './store.mjs';
import { Session } from '../js/collab/session.js';
import * as D from '../js/collab/doc.js';
import { createScore, measureAttrs, evTicks } from '../js/core/score.js';
import * as E from '../js/core/edit.js';
import { TPQ } from '../js/core/music.js';

let pass = 0, fail = 0; const dirs = [];
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)?.slice(0, 200)} ≠ ${JSON.stringify(b)?.slice(0, 200)}`); };
const test = async (n, f) => { try { await f(); pass++; console.log('  ✔', n); } catch (e) { fail++; console.log('  ✘', n, '\n   ', e.stack.split('\n').slice(0, 4).join('\n    ')); } };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, m = '待ち切れ', ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(m); await wait(10); } };
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kanade-srv-')); dirs.push(d); return d; };
const O = 'http://app.test';
class Sock extends WebSocket { constructor(u) { super(u, { origin: O }); } }
let srv = await startServer({ dir: tmp(), port: 0, origins: [O], quiet: true, unloadMs: 200 });
const call = async (name, body, token, s = srv) => { const r = await fetch(`${s.url}/api/${name}`, { method: body ? 'POST' : 'GET', headers: { origin: O, 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status }); return j; };
const no = async (p, st) => { try { await p; } catch (e) { eq(e.status, st, e.message); return e.message; } throw new Error('通ってしまった'); };
const score = () => createScore({ insts: ['piano', 'flute'], measures: 6, title: '共同' });
const made = new Map(); // 共有した人の手元の楽譜
const share = async (sc, token, link, s = srv) => { const i = await call('docs', { title: sc.meta.title, doc: D.packDoc(D.split(sc)), link }, token, s); made.set(i.id, sc); return i; };
const join = async (info, o = {}, s = srv) => { const h = { score: (info.epoch && made.get(info.id)) || score(), log: [], setScore(x) { h.score = x; }, notify(t) { h.log.push(t); }, onGone(w, x) { h.gone = w; h.goneX = x; } }; const ss = new Session(h, { url: s.url.replace('http', 'ws') + '/ws', info: { ...info }, cred: () => o.token, name: o.name || 'ゲスト', color: '#112233', Socket: Sock }); ss.h = h; ss.open(); if (!o.nowait) { await until(() => ss.online, 'つながらない ' + (h.gone || '')); await wait(20); } return ss; };
const guest = (i) => ({ id: i.id, key: i.key });
const act = (s, fn, label = 'x') => { fn(s.h.score); s.local(label); };
const put = (m, l, p = 0) => (s) => { const A = measureAttrs(s); s.parts[p].staves[0].measures[m].voices[0] = Array.from({ length: A[m].len / TPQ }, (_, q) => ({ id: `n${Math.random().toString(36).slice(2, 9)}`, rest: q > 0, type: 'quarter', dots: 0, notes: q ? [] : [{ step: l, alter: 0, octave: 4 }] })); };
const note = (s, m, p = 0) => { const e = s.parts[p].staves[0].measures[m].voices[0][0]; return e.rest ? '-' : e.notes.map(n => n.step).join(''); };
const pack = (s) => JSON.stringify([D.alive(s.view, 'M'), D.alive(s.view, 'P'), [...s.view.cells].sort((a, b) => a[0] < b[0] ? -1 : 1)]);
const settle = async (...ss) => { await until(() => ss.every(s => !s.pend.length && s.rev === ss[0].rev), '送り終わらない'); await wait(120); for (const s of ss) eq(pack(s) === pack(ss[0]), true, '同じ楽譜'); };

await test('リンクで参加：アカウントなしの2人が同時に直す', async () => {
  const i = await share(score()), a = await join(i), b = await join(guest(i), { name: 'ふたりめ' });
  eq([a.role, b.role], ['owner', 'edit']); await until(() => a.peers.length === 2); eq(a.peers.map(p => p.name), ['ゲスト', 'ふたりめ']);
  act(a, put(0, 'C')); act(b, put(1, 'G')); act(b, put(2, 'A', 1)); await settle(a, b);
  eq([note(a.h.score, 0), note(a.h.score, 1), note(a.h.score, 2, 1)], ['C', 'G', 'A']); eq(note(b.h.score, 0), 'C');
  a.presence({ m: 'x', k: 1 }); await until(() => b.pres.size === 1); eq([...b.pres.values()][0], { m: 'x', k: 1 });
  a.close(); await until(() => b.peers.length === 1); eq(b.pres.size, 0); b.close();
});
await test('元に戻すのは自分の分だけ・やり直しもできる', async () => {
  const i = await share(score()), a = await join(i), b = await join(guest(i));
  act(a, put(0, 'C')); await settle(a, b); act(b, put(1, 'G')); act(a, s => E.appendMeasures(s, 2, 0)); await settle(a, b); eq(a.h.score.measures.length, 8);
  a.undo(); a.undo(); await settle(a, b); eq([b.h.score.measures.length, note(b.h.score, 0), note(b.h.score, 1)], [6, '-', 'G']);
  a.redo(); a.redo(); await settle(a, b); eq([b.h.score.measures.length, note(b.h.score, 2), note(b.h.score, 3)], [8, 'C', 'G']); a.close(); b.close();
});
await test('切れている間も編集できて、つながったら混ざる', async () => {
  const i = await share(score()), a = await join(i), b = await join(guest(i));
  b.ws.onclose = null; b.ws.terminate(); b.ws = null; b.state = 'offline'; act(b, put(3, 'E')); act(a, put(4, 'F')); act(b, s => { s.meta.title = 'でんしゃの中'; });
  await wait(50); eq(note(a.h.score, 3), '-'); b.open(); await until(() => b.online); await settle(a, b); eq([note(a.h.score, 3), note(b.h.score, 4), a.h.score.meta.title], ['E', 'F', 'でんしゃの中']); a.close(); b.close();
});
await test('切れたことに気づいていない線（スリープのあと）を見つけて、つなぎ直す', async () => {
  const i = await share(score()), a = await join(i), b = await join(guest(i));
  a.probe(300); await wait(400); const w0 = a.ws; eq(a.online, true); // 生きているときは、つなぎ直さない
  a.ws.onmessage = null; a.ws.onclose = null; act(b, put(1, 'G')); act(a, put(0, 'C')); await wait(100); eq(note(a.h.score, 1), '-');
  a.probe(200); await until(() => a.ws !== w0 && a.online); await settle(a, b); eq([note(a.h.score, 1), note(b.h.score, 0)], ['G', 'C']); a.close(); b.close();
});
await test('送る前に閉じても、つぎに開いたとき送られる', async () => {
  const i = await share(score()), a = await join(i); act(a, put(0, 'C')); await settle(a); a.ws.onclose = null; a.ws.terminate(); a.ws = null; act(a, put(1, 'D'));
  const keep = JSON.parse(JSON.stringify(a.saved())), sc = JSON.parse(JSON.stringify(a.h.score)); a.close();
  const h = { score: sc, setScore(x) { h.score = x; } }, a2 = new Session(h, { url: srv.url.replace('http', 'ws') + '/ws', info: keep, cred: () => null, name: 'x', color: '#000000', Socket: Sock }); a2.h = h; a2.open(); await until(() => a2.online);
  const b = await join(guest(i)); await settle(a2, b); eq([note(b.h.score, 0), note(b.h.score, 1)], ['C', 'D']); a2.close(); b.close();
});
await test('見るだけのリンク・リンクを止める・新しくする', async () => {
  const i = await share(score(), null, 'view'), a = await join(i), b = await join(guest(i)); eq(b.role, 'view');
  act(b, put(0, 'C')); await wait(80); eq(note(b.h.score, 0), '-'); eq(note(a.h.score, 0), '-');
  b.send({ t: 'op', n: 'z', c: { sets: [['meta/title', '"共同"', '"いたずら"']], lists: [] } }); await wait(80); eq(srv.rooms.get(i.id).m.title, '共同');
  await no(call('doc/link', { id: i.id, key: i.key, role: 'edit' }), 404);
  await call('doc/link', { id: i.id, ownerKey: i.ownerKey, role: 'edit' }); await until(() => b.role === 'edit'); act(b, put(0, 'C')); await settle(a, b);
  const l = await call('doc/link', { id: i.id, ownerKey: i.ownerKey, reset: true }); await until(() => b.closed); eq(/止められ/.test(b.h.gone), true); eq(a.closed, false);
  const c = await join({ id: i.id, key: l.key }); c.close(); await call('doc/link', { id: i.id, ownerKey: i.ownerKey, role: 'off' }); const d = await join({ id: i.id, key: l.key }, { nowait: true }); await until(() => d.h.gone); a.close();
});
await test('アカウント：メールアドレスで登録・ログイン・復元コード・まちがい', async () => {
  const T = 'taro@example.com', u = await call('signup', { email: ' Taro@Example.com ', pw: 'himitsu-123', name: 'たろう' }); eq([u.user.name, u.user.email, u.user.verified], ['たろう', T, false]); await no(call('signup', { email: 'TARO@example.com', pw: 'himitsu-123' }), 409); await no(call('signup', { email: 'a@b', pw: 'himitsu-123' }), 400); await no(call('signup', { email: 'b@example.com', pw: 'short' }), 400); eq(/更新/.test(await no(call('signup', { login: 'abcd', pw: 'himitsu-123' }), 400)), true, '前の版のアプリ');
  await no(call('login', { login: T, pw: 'chigau-123' }), 403); const l = await call('login', { login: 'TARO@example.com', pw: 'himitsu-123' }); eq((await call('me', null, l.token)).user.email, T);
  const r = await call('recover', { login: T, code: u.recovery.toLowerCase(), pw: 'atarashii-1' }); await no(call('me', null, l.token), 401); await call('me', null, r.token); await no(call('recover', { login: T, code: u.recovery, pw: 'atarashii-1' }), 403); await no(call('reset', { email: T }), 400);
  await no(call('me/email', { email: 'taro2@example.com', pw: 'x' }, r.token), 403); eq((await call('me/email', { email: 'taro2@example.com', pw: 'atarashii-1' }, r.token)).user.email, 'taro2@example.com'); await no(call('login', { login: T, pw: 'atarashii-1' }), 403); eq((await call('me/email', { email: T, pw: 'atarashii-1' }, r.token)).user.email, T);
  srv.store.flushAcc(); const raw = fs.readFileSync(srv.store.accFile, 'utf8'); for (const s of ['himitsu-123', 'atarashii-1', u.recovery, r.recovery, r.token]) eq(raw.includes(s), false, 'そのまま保存されている');
  let e; for (let k = 0; k < 14; k++) e = await call('login', { login: T, pw: 'x' + k }).catch(x => x); eq(e.status, 429);
});
await test('前の版の ID のアカウント：ID でログインして、メールアドレスを足す', async () => {
  srv.store.addUser({ login: 'Mukashi_1', pw: 'himitsu-123', name: 'むかし' }); const l = await call('login', { login: 'mukashi_1', pw: 'himitsu-123' }); eq([l.user.login, l.user.email], ['Mukashi_1', null]);
  await call('me/email', { email: 'm@example.com', pw: 'himitsu-123' }, l.token); eq((await call('login', { login: 'm@example.com', pw: 'himitsu-123' })).user.uid, l.user.uid); eq((await call('login', { login: 'mukashi_1', pw: 'himitsu-123' })).user.uid, l.user.uid);
});
await test('メールで確認：番号が届くまで作られない・まちがい・期限・忘れたとき・登録の有無を教えない', async () => {
  const box = [], s = await startServer({ dir: tmp(), port: 0, origins: [O], quiet: true, mailer: async (m) => { if (m.to.startsWith('ng')) throw new Error('x'); box.push(m); } }), code = () => box.at(-1).text.match(/\n {4}(\d{6})\n/)?.[1]; const C = (n, b, t) => call(n, b, t, s);
  eq((await C('config')).mail, true); const p = await C('signup', { email: 'a@example.com', pw: 'himitsu-123', name: 'あ' }); eq([Object.keys(p).sort().join(), box.length, box[0].to, Object.keys(s.store.acc.users).length], ['email,pending', 1, 'a@example.com', 0]); const good = code();
  await no(C('signup/verify', { pending: p.pending, code: good === '000000' ? '111111' : '000000' }), 403); await no(C('signup/verify', { pending: 'x', code: good }), 410); await no(C('reset/verify', { pending: p.pending, code: good, pw: 'himitsu-123' }), 410);
  const u = await C('signup/verify', { pending: p.pending, code: good.replace(/\d/g, d => String.fromCharCode(d.charCodeAt(0) + 0xfee0)) }); eq([u.user.verified, u.recovery === undefined], [true, true]); await no(C('signup/verify', { pending: p.pending, code: good }), 410); await C('login', { login: 'a@example.com', pw: 'himitsu-123' });
  const q = await C('signup', { email: 'a@example.com', pw: 'nottori-123' }); eq([Object.keys(q).sort().join(), /もう登録/.test(box.at(-1).subject)], ['email,pending', true]); for (let k = 0; k < 6; k++) await no(C('signup/verify', { pending: q.pending, code: '1' }), 403); await no(C('signup/verify', { pending: q.pending, code: '1' }), 429);
  const n = box.length, r0 = await C('reset', { email: 'inai@example.com' }); eq([Object.keys(r0).sort().join(), box.length], ['email,pending', n]); await no(C('reset/verify', { pending: r0.pending, code: '123456', pw: 'atarashii-1' }), 410);
  const r = await C('reset', { email: 'a@example.com' }); await no(C('me', null, 'x'.repeat(30)), 401); const r2 = await C('reset/verify', { pending: r.pending, code: code(), pw: 'atarashii-1' }); await no(C('me', null, u.token), 401); await C('me', null, r2.token); await no(C('login', { login: 'a@example.com', pw: 'himitsu-123' }), 403);
  const e = await C('me/email', { email: 'b@example.com', pw: 'atarashii-1' }, r2.token); eq((await C('me', null, r2.token)).user.email, 'a@example.com', 'まだ変わらない'); eq((await C('me/email/verify', { pending: e.pending, code: code() }, r2.token)).user.email, 'b@example.com'); eq(box.at(-1).to, 'a@example.com', '前のアドレスに知らせる');
  await no(C('signup', { email: 'ng@example.com', pw: 'himitsu-123' }), 502); await s.close();
});
await test('アカウントで招待・権限・一覧・抜ける・消す', async () => {
  const A = await call('signup', { email: 'oya@example.com', pw: 'himitsu-123' }), B = await call('signup', { email: 'tomo@example.com', pw: 'himitsu-123', name: 'とも' }), C = await call('signup', { email: 'yoso@example.com', pw: 'himitsu-123' }); srv.store.acc.users[B.user.uid].verified = true;
  const i = await share(score(), A.token, 'off'); eq(i.ownerKey, undefined); await no(call('doc/versions', { id: i.id }, B.token), 404); await no(call('doc/invite', { id: i.id, email: 'yoso@example.com', role: 'edit' }, B.token), 404);
  const inv = await call('doc/invite', { id: i.id, email: 'Tomo@example.com', role: 'view' }, A.token); eq(inv, await call('doc/invite', { id: i.id, email: 'inai@example.com', role: 'view' }, A.token).then(x => ({ ...x, email: 'tomo@example.com' })), '登録しているかどうかで返事が変わらない');
  const list = await call('docs', null, B.token); eq(list.map(d => [d.title, d.role, d.owner]), [['共同', 'view', 'oya']]); eq((await call('docs', null, C.token)).length, 0); eq((await call('doc/members', { id: i.id }, A.token)).invites.map(x => x.email), ['tomo@example.com', 'inai@example.com']);
  await call('doc/role', { id: i.id, email: 'inai@example.com', role: null }, A.token);
  const a = await join({ id: i.id }, { token: A.token }), b = await join({ id: i.id }, { token: B.token }); eq([a.role, b.role, b.name], ['owner', 'view', 'とも']); const mem = await call('doc/members', { id: i.id }, A.token); eq([mem.invites.length, mem.list.map(x => x.name), JSON.stringify(mem).includes('@')], [0, ['とも'], false]);
  await call('doc/role', { id: i.id, uid: B.user.uid, role: 'edit' }, A.token); await until(() => b.role === 'edit'); act(b, put(0, 'C')); await settle(a, b);
  await call('doc/role', { id: i.id, uid: B.user.uid, role: null }, A.token); await until(() => b.closed); await no(call('doc/role', { id: i.id, uid: 'constructor', role: 'edit' }, A.token), 404);
  await call('doc/link', { id: i.id, role: 'edit' }, A.token); const key = a.info.link?.key || i.key; const c = await join({ id: i.id, key }, { token: C.token }); eq((await call('docs', null, C.token)).length, 1); c.close(); await call('doc/leave', { id: i.id }, C.token); eq((await call('docs', null, C.token)).length, 0);
  await no(call('me/delete', { pw: 'zzzzzzzz' }, A.token), 403); await call('me/delete', { pw: 'himitsu-123' }, A.token); await until(() => a.closed); eq(srv.store.metas.has(i.id), false); await no(call('me', null, A.token), 401);
});
await test('アドレスを確かめていない人への招待は、リンクも持っているときだけ通る', async () => {
  const A = await call('signup', { email: 'inv1@example.com', pw: 'himitsu-123' }), N = await call('signup', { email: 'nise@example.com', pw: 'himitsu-123' }), i = await share(score(), A.token, 'off'); await call('doc/invite', { id: i.id, email: 'nise@example.com', role: 'edit' }, A.token);
  eq((await call('docs', null, N.token)).length, 0); const x = await join({ id: i.id }, { token: N.token, nowait: true }); await until(() => x.h.gone); const y = await join({ id: i.id, key: i.key }, { token: N.token }); eq(y.role, 'edit'); y.close(); eq((await call('docs', null, N.token)).map(d => d.role), ['edit']);
});
await test('クラウド：自分だけの楽譜・同じ id は1つだけ・一覧・ゴミ箱・本当に消す', async () => {
  const A = await call('signup', { email: 'kumo@example.com', pw: 'himitsu-123' }), B = await call('signup', { email: 'kumo2@example.com', pw: 'himitsu-123' }), id = 'abcDEF_-12345678', sc = score(), doc = D.packDoc(D.split(sc)), lib = async (t = A.token) => call('library', null, t);
  const i = await call('docs', { id, title: 'ひとり', doc, link: 'off' }, A.token); eq([i.id, i.rev], [id, 0]); const j = await call('docs', { id, title: 'ひとり', doc, link: 'off' }, A.token); eq([j.epoch, srv.store.usedBy(A.user.uid).n], [i.epoch, 1]); await no(call('docs', { id, title: 'x', doc, link: 'off' }, B.token), 409); await no(call('docs', { id: '../../x', title: 'x', doc }, A.token), 400);
  let l = await lib(); eq(l.docs.map(d => [d.id, d.mine, d.shared, d.link, d.rev, d.n, d.trash]), [[id, true, false, 'off', 0, [2, 6], null]]); eq(l.used > 1000, true); eq((await lib(B.token)).docs.length, 0); await no(call('doc/get', { id, key: i.key }, B.token), 404); await no(call('doc/get', { id, key: i.key }), 404);
  made.set(id, sc); const a = await join({ id, epoch: i.epoch, rev: 0 }, { token: A.token }), a2 = await join({ id }, { token: A.token }); eq(a.info.shared, false); act(a, put(0, 'C')); await settle(a, a2); eq((await lib()).docs[0].rev, 1); await call('doc/pin', { id, on: true }, A.token); eq((await lib()).docs[0].pin, true);
  await no(call('doc/trash', { id, on: true }, B.token), 404); let g; a.host.onGone = (w, x) => { g = x; }; await call('doc/trash', { id, on: true }, A.token); await until(() => g); eq(g.trash, true); l = await lib(); eq([l.docs[0].trash > 0, l.docs[0].key === i.key], [true, true]); await no(call('doc/get', { id }, A.token), 404); eq((await call('docs', null, A.token)).length, 0); await no(call('docs', { id, title: 'x', doc }, A.token), 410);
  await call('doc/trash', { id, on: false }, A.token); const b = await join({ id }, { token: A.token }); eq(note(b.h.score, 0), 'C', 'ゴミ箱から戻る'); b.close(); await call('doc/trash', { id, on: true }, A.token); await no(call('doc/delete', { id }, B.token), 404); await call('doc/delete', { id }, A.token); l = await lib(); eq([l.docs.length, l.gone], [0, [id]]);
  const m = await call('docs', { title: '古い', doc, link: 'off' }, A.token); await call('doc/trash', { id: m.id, on: true }, A.token); srv.store.metas.get(m.id).trash -= 31 * 86400e3; srv.store.sweep(); eq((await lib()).gone.includes(m.id), true, '30日で消える');
});
await test('共有をやめると、自分だけの楽譜に戻る（ほかの人は外れる・楽譜は残る）', async () => {
  const A = await call('signup', { email: 'yame@example.com', pw: 'himitsu-123' }), i = await share(score(), A.token, 'edit'), a = await join(i, { token: A.token }), b = await join(guest(i)); eq(a.info.shared, true); act(b, put(1, 'G')); await settle(a, b);
  await call('doc/unshare', { id: i.id }, A.token); await until(() => b.h.gone && a.info.shared === false); eq([a.closed, a.role], [false, 'owner']); act(a, put(0, 'C')); await settle(a); eq(note(a.h.score, 1), 'G'); a.close(); const c = await join(guest(i), { nowait: true }); await until(() => c.h.gone);
});
await test('1日1回の控え：変わっていない楽譜は同じファイル・古い日は消える', async () => {
  const s = srv.store, dir = path.join(s.dir, 'backup'), i = await share(score()), f = () => { const d = fs.readdirSync(dir).sort().at(-1); return path.join(dir, d, fs.readdirSync(path.join(dir, d)).find(x => x.startsWith(i.id))); };
  eq(s.backup(3, '2030-01-01'), true); const n1 = fs.statSync(f()).ino; eq(s.backup(3, '2030-01-01'), false); s.backup(3, '2030-01-02'); eq(fs.statSync(f()).ino, n1); s.backup(3, '2030-01-03'); s.backup(3, '2030-01-04'); eq(fs.readdirSync(dir).filter(d => d.startsWith('2030')), ['2030-01-02', '2030-01-03', '2030-01-04']);
  const { gunzipSync } = await import('node:zlib'), k = JSON.parse(gunzipSync(fs.readFileSync(f())).toString()); eq([k.meta.id, D.join(D.unpackDoc(k.doc)).measures.length], [i.id, 6]);
});
await test('アカウントなしで作った楽譜を、あとから自分のものにする', async () => {
  const D1 = await call('signup', { email: 'ato@example.com', pw: 'himitsu-123' }), i = await share(score()); await no(call('doc/claim', { id: i.id, key: i.key }, D1.token), 404); await call('doc/claim', { id: i.id, ownerKey: i.ownerKey }, D1.token); eq((await call('docs', null, D1.token)).map(d => d.role), ['owner']);
});
await test('前の版が残り、開いて戻せる', async () => {
  const i = await share(score()), a = await join(i, { name: 'さくら' }); act(a, put(0, 'C')); await settle(a); a.close(); await wait(400); eq(srv.rooms.has(i.id), false, '片付いた');
  const v = await call('doc/versions', { id: i.id, key: i.key }); eq(v.map(x => x.by), [['さくら']]); const o = await call('doc/version', { id: i.id, key: i.key, t: v[0].t }); eq(note(D.join(D.unpackDoc(o.doc)), 0), 'C'); await no(call('doc/version', { id: i.id, key: i.key, t: '../../accounts' }), 404);
});
await test('サーバーを止めて動かし直しても、つなぎ直して続けられる', async () => {
  const dir = tmp(); let s = await startServer({ dir, port: 0, origins: [O], quiet: true }); const port = +new URL(s.url).port, sc = score(); const i = await share(sc, null, 'edit', s), a = await join(i, {}, s), b = await join(guest(i), {}, s);
  act(a, put(0, 'C')); await settle(a, b); await s.close(); act(a, put(1, 'D')); act(b, put(2, 'E')); await wait(100); eq(a.online, false); s = await startServer({ dir, port, origins: [O], quiet: true });
  await until(() => a.online && b.online, '戻らない', 9000); await settle(a, b); eq([0, 1, 2].map(m => note(b.h.score, m)), ['C', 'D', 'E']); a.close(); b.close(); await s.close();
});
await test('悪い相手：よその場所から・形のおかしいもの・大きすぎるもの', async () => {
  const r = await fetch(srv.url + '/api/providers', { headers: { origin: 'http://evil.test' } }); eq(r.headers.get('access-control-allow-origin'), null);
  const w = new WebSocket(srv.url.replace('http', 'ws') + '/ws', { origin: 'http://evil.test' }); await new Promise(o => w.on('error', o)); await no(call('docs', { doc: { order: {}, cells: [] } }), 400); await no(call('docs', null), 401); eq((await fetch(srv.url + '/api/__proto__')).status, 404); eq((await fetch(srv.url + '/../../accounts.json')).status, 404);
  const i = await share(score()), a = await join(i); a.send({ t: 'op', n: '1', c: { sets: [['P/x', null, '{"inst":"<img>"}']], lists: [] } }); await wait(60); eq(/使えない/.test(a.h.log[0]), true); a.close();
});
await test('ほかの会社のログイン（にせものの会社で確かめる）', async () => {
  let nonce, sub = 'p-1'; const idp = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); if (u.pathname === '/token') { r.setHeader('content-type', 'application/json'); const j = (x) => Buffer.from(JSON.stringify(x)).toString('base64url'); return r.end(JSON.stringify({ id_token: `${j({})}.${j({ iss: base, aud: 'test', exp: Date.now() / 1000 + 60, nonce, sub, name: 'ぐぐる <b>' })}.x` })); } r.end(); });
  await new Promise(o => idp.listen(0, '127.0.0.1', o)); const base = `http://127.0.0.1:${idp.address().port}`, s = await startServer({ dir: tmp(), port: 0, origins: [O], quiet: true, env: { TEST_OIDC: base } }); s.setBase(s.url); eq((await call('providers', null, null, s)).map(p => p.id), ['test']);
  const login = async (k) => { const h = sha(k), st = await (await fetch(`${s.url}/auth/test/start?h=${h}`)).text(); eq(st.includes(Oidc.digits(h)), true); const go = await fetch(`${s.url}/auth/test/go?h=${h}`, { redirect: 'manual' }), u = new URL(go.headers.get('location')); nonce = u.searchParams.get('nonce'); eq(u.searchParams.get('code_challenge_method'), 'S256'); const t = await fetch(`${s.url}/auth/test/callback?code=c&state=${u.searchParams.get('state')}`); return { t: await t.text(), again: (await fetch(`${s.url}/auth/test/callback?code=c&state=${u.searchParams.get('state')}`)).status }; };
  eq((await call('auth/poll', { k: 'k1' }, null, s)).wait, true); const r = await login('k1'); eq([r.t.includes('<b> さん'), r.t.includes('&lt;b&gt;'), r.again], [false, true, 400]); const me = await call('auth/poll', { k: 'k1' }, null, s); eq(me.user.with, ['test']); eq((await call('auth/poll', { k: 'k1' }, null, s)).wait, true);
  await login('k2'); eq((await call('auth/poll', { k: 'k2' }, null, s)).user.uid, me.user.uid, '同じ人'); const pw = await call('signup', { email: 'tsunagu@example.com', pw: 'himitsu-123' }, null, s); sub = 'p-2'; await call('auth/link', { h: sha('k3') }, pw.token, s); await login('k3'); eq((await call('auth/poll', { k: 'k3' }, null, s)).user.uid, pw.user.uid, 'つないだ人'); idp.close(); await s.close();
});
await test('5人が同時に 60 回ずつ・ときどき切れる：全員同じになる', async () => {
  const i = await share(score()), ss = [await join(i)]; for (let k = 0; k < 4; k++) ss.push(await join(guest(i)));
  for (let k = 0; k < 60; k++) { for (const s of ss) { const n = s.h.score.measures.length, r = Math.random(); act(s, r < 0.7 ? put(Math.floor(Math.random() * n), 'CDEFGAB'[k % 7], Math.floor(Math.random() * 2)) : r < 0.8 ? x => E.appendMeasures(x, 1, Math.floor(Math.random() * n)) : r < 0.88 && n > 3 ? x => E.deleteMeasures(x, 1, 1) : x => { x.meta.title = 't' + k; }); if (Math.random() < 0.1) s.undo(); if (Math.random() < 0.02) s.ws?.terminate(); } await wait(12); }
  await until(() => ss.every(s => s.online), '戻らない', 9000); await settle(...ss); const s = ss[2].h.score, A = measureAttrs(s); s.parts.forEach(p => p.staves[0].measures.forEach((m, k) => eq(m.voices[0].reduce((n, e) => n + evTicks(e), 0), A[k].len))); ss.forEach(x => x.close());
});
await srv.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n${pass} 件成功 / ${fail} 件失敗`); process.exit(fail ? 1 : 0);
