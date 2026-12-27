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
const join = async (info, o = {}, s = srv) => { const h = { score: (info.epoch && made.get(info.id)) || score(), log: [], setScore(x) { h.score = x; }, notify(t) { h.log.push(t); }, onGone(w) { h.gone = w; } }; const ss = new Session(h, { url: s.url.replace('http', 'ws') + '/ws', info: { ...info }, cred: () => o.token, name: o.name || 'ゲスト', color: '#112233', Socket: Sock }); ss.h = h; ss.open(); if (!o.nowait) { await until(() => ss.online, 'つながらない ' + (h.gone || '')); await wait(20); } return ss; };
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
await test('アカウント：登録・ログイン・復元コード・まちがい', async () => {
  const u = await call('signup', { login: 'Taro_1', pw: 'himitsu-123', name: 'たろう' }); eq(u.user.name, 'たろう'); await no(call('signup', { login: 'taro_1', pw: 'himitsu-123' }), 409); await no(call('signup', { login: 'a', pw: 'himitsu-123' }), 400); await no(call('signup', { login: 'abcd', pw: 'short' }), 400);
  await no(call('login', { login: 'taro_1', pw: 'chigau-123' }), 403); const l = await call('login', { login: 'TARO_1', pw: 'himitsu-123' }); eq((await call('me', null, l.token)).user.login, 'Taro_1');
  const r = await call('recover', { login: 'taro_1', code: u.recovery.toLowerCase(), pw: 'atarashii-1' }); await no(call('me', null, l.token), 401); await call('me', null, r.token); await no(call('recover', { login: 'taro_1', code: u.recovery, pw: 'atarashii-1' }), 403);
  srv.store.flushAcc(); const raw = fs.readFileSync(srv.store.accFile, 'utf8'); for (const s of ['himitsu-123', 'atarashii-1', u.recovery, r.recovery, r.token]) eq(raw.includes(s), false, 'そのまま保存されている');
  let e; for (let k = 0; k < 14; k++) e = await call('login', { login: 'taro_1', pw: 'x' + k }).catch(x => x); eq(e.status, 429);
});
await test('アカウントで招待・権限・一覧・抜ける・消す', async () => {
  const A = await call('signup', { login: 'oya', pw: 'himitsu-123' }), B = await call('signup', { login: 'tomo', pw: 'himitsu-123', name: 'とも' }), C = await call('signup', { login: 'yoso', pw: 'himitsu-123' });
  const i = await share(score(), A.token, 'off'); await no(call('doc/versions', { id: i.id }, B.token), 404); await no(call('doc/invite', { id: i.id, login: 'yoso', role: 'edit' }, B.token), 404);
  await call('doc/invite', { id: i.id, login: 'tomo', role: 'view' }, A.token); const list = await call('docs', null, B.token); eq(list.map(d => [d.title, d.role, d.owner]), [['共同', 'view', 'oya']]); eq((await call('docs', null, C.token)).length, 0);
  const a = await join({ id: i.id }, { token: A.token }), b = await join({ id: i.id }, { token: B.token }); eq([a.role, b.role, b.name], ['owner', 'view', 'とも']);
  await call('doc/role', { id: i.id, uid: B.user.uid, role: 'edit' }, A.token); await until(() => b.role === 'edit'); act(b, put(0, 'C')); await settle(a, b);
  await call('doc/role', { id: i.id, uid: B.user.uid, role: null }, A.token); await until(() => b.closed); await no(call('doc/role', { id: i.id, uid: 'constructor', role: 'edit' }, A.token), 404);
  await call('doc/link', { id: i.id, role: 'edit' }, A.token); const key = a.info.link?.key || i.key; const c = await join({ id: i.id, key }, { token: C.token }); eq((await call('docs', null, C.token)).length, 1); c.close(); await call('doc/leave', { id: i.id }, C.token); eq((await call('docs', null, C.token)).length, 0);
  await no(call('me/delete', { pw: 'zzzzzzzz' }, A.token), 403); await call('me/delete', { pw: 'himitsu-123' }, A.token); await until(() => a.closed); eq(srv.store.metas.has(i.id), false); await no(call('me', null, A.token), 401);
});
await test('アカウントなしで作った楽譜を、あとから自分のものにする', async () => {
  const D1 = await call('signup', { login: 'ato', pw: 'himitsu-123' }), i = await share(score()); await no(call('doc/claim', { id: i.id, key: i.key }, D1.token), 404); await call('doc/claim', { id: i.id, ownerKey: i.ownerKey }, D1.token); eq((await call('docs', null, D1.token)).map(d => d.role), ['owner']);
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
  await login('k2'); eq((await call('auth/poll', { k: 'k2' }, null, s)).user.uid, me.user.uid, '同じ人'); const pw = await call('signup', { login: 'tsunagu', pw: 'himitsu-123' }, null, s); sub = 'p-2'; await call('auth/link', { h: sha('k3') }, pw.token, s); await login('k3'); eq((await call('auth/poll', { k: 'k3' }, null, s)).user.uid, pw.user.uid, 'つないだ人'); idp.close(); await s.close();
});
await test('5人が同時に 60 回ずつ・ときどき切れる：全員同じになる', async () => {
  const i = await share(score()), ss = [await join(i)]; for (let k = 0; k < 4; k++) ss.push(await join(guest(i)));
  for (let k = 0; k < 60; k++) { for (const s of ss) { const n = s.h.score.measures.length, r = Math.random(); act(s, r < 0.7 ? put(Math.floor(Math.random() * n), 'CDEFGAB'[k % 7], Math.floor(Math.random() * 2)) : r < 0.8 ? x => E.appendMeasures(x, 1, Math.floor(Math.random() * n)) : r < 0.88 && n > 3 ? x => E.deleteMeasures(x, 1, 1) : x => { x.meta.title = 't' + k; }); if (Math.random() < 0.1) s.undo(); if (Math.random() < 0.02) s.ws?.terminate(); } await wait(12); }
  await until(() => ss.every(s => s.online), '戻らない', 9000); await settle(...ss); const s = ss[2].h.score, A = measureAttrs(s); s.parts.forEach(p => p.staves[0].measures.forEach((m, k) => eq(m.voices[0].reduce((n, e) => n + evTicks(e), 0), A[k].len))); ss.forEach(x => x.close());
});
await srv.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n${pass} 件成功 / ${fail} 件失敗`); process.exit(fail ? 1 : 0);
