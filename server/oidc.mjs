// Google・Microsoft・Apple でログイン（OpenID Connect）
// それぞれの会社に「KANADE」を登録してもらえる鍵を、環境変数に入れたものだけが使えるようになる：
//   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET、MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET、
//   APPLE_CLIENT_ID（Services ID）/ APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_KEY（.p8 の中身）
// 受け取るのは「その会社での番号」と名前だけ。メールアドレスは求めない
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { rand, sha } from './store.mjs';

export function providersFrom(env) {
  const o = {};
  if (env.GOOGLE_CLIENT_ID) o.google = { ja: 'Google', id: env.GOOGLE_CLIENT_ID, secret: () => env.GOOGLE_CLIENT_SECRET, auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid profile', iss: /^(https:\/\/)?accounts\.google\.com$/ };
  if (env.MICROSOFT_CLIENT_ID) o.microsoft = { ja: 'Microsoft', id: env.MICROSOFT_CLIENT_ID, secret: () => env.MICROSOFT_CLIENT_SECRET, auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'openid profile', iss: /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]+\/v2\.0$/ };
  if (env.APPLE_CLIENT_ID) o.apple = { ja: 'Apple', id: env.APPLE_CLIENT_ID, secret: () => appleSecret(env), auth: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token', scope: 'openid', iss: /^https:\/\/appleid\.apple\.com$/ };
  if (env.TEST_OIDC) o.test = { ja: 'テスト', id: 'test', secret: () => 's', auth: env.TEST_OIDC + '/authorize', token: env.TEST_OIDC + '/token', scope: 'openid profile', iss: new RegExp('^' + env.TEST_OIDC.replace(/[.]/g, '\\.') + '$') };
  return o;
}
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
function appleSecret(env) { // Apple だけは、鍵で署名した短い証明書を毎回作る
  const now = Math.floor(Date.now() / 1000), body = b64({ alg: 'ES256', kid: env.APPLE_KEY_ID }) + '.' + b64({ iss: env.APPLE_TEAM_ID, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: env.APPLE_CLIENT_ID });
  return body + '.' + sign('sha256', Buffer.from(body), { key: createPrivateKey(env.APPLE_KEY.replace(/\\n/g, '\n')), dsaEncoding: 'ieee-p1363' }).toString('base64url');
}

export class Oidc {
  constructor(store, providers, base) { this.store = store; this.pv = providers; this.base = base; this.flows = new Map(); this.done = new Map(); this.links = new Map(); }
  sweep() { const t = Date.now(); for (const m of [this.flows, this.done, this.links]) for (const [k, v] of m) if (v.exp < t) m.delete(k); }
  // アプリの画面と、開いたページの両方に出す2けたの番号（人のログインを横取りするリンクを見分けられるように）
  static digits(h) { return String(createHash('sha256').update('n' + h).digest()[0] % 90 + 10); }
  start(p, h) {
    const v = this.pv[p], state = rand(18), verifier = rand(32), nonce = rand(12);
    this.flows.set(state, { p, h, verifier, nonce, exp: Date.now() + 600e3 });
    const q = new URLSearchParams({ client_id: v.id, redirect_uri: `${this.base}/auth/${p}/callback`, response_type: 'code', scope: v.scope, state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
    return v.auth + '?' + q;
  }
  async callback(p, q) {
    const f = this.flows.get(q.get('state')); this.flows.delete(q.get('state'));
    if (!f || f.p !== p || f.exp < Date.now()) throw new Error('時間が切れました。もう一度やり直してください');
    if (!q.get('code')) throw new Error('ログインをやめました');
    const v = this.pv[p];
    const r = await fetch(v.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, signal: AbortSignal.timeout(15000), body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: `${this.base}/auth/${p}/callback`, client_id: v.id, client_secret: v.secret(), code_verifier: f.verifier }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id_token) throw new Error('相手の会社から返事をもらえませんでした');
    // id_token は、その会社のサーバーから暗号化された通信で直接もらったもの。中身（だれが・だれ宛・期限）を確かめる
    const c = JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url').toString('utf8'));
    if (!v.iss.test(c.iss) || c.aud !== v.id || c.exp * 1000 < Date.now() || c.nonce !== f.nonce || !c.sub) throw new Error('確認に失敗しました');
    const sub = String(c.sub), link = this.links.get(f.h); this.links.delete(f.h);
    let u = this.store.byOidc(p, sub);
    if (link) {
      const me = this.store.acc.users[link.uid];
      if (!me) throw new Error('アカウントがありません');
      if (u && u !== me) throw new Error(`この ${v.ja} アカウントは、別の KANADE アカウントで使われています`);
      me.oidc[p] = sub; this.store.saveAcc(); u = me;
    } else if (!u) u = this.store.addUser({ name: String(c.name || `${v.ja} の人`).slice(0, 30), oidc: { [p]: sub } }).user;
    this.done.set(f.h, { uid: u.uid, exp: Date.now() + 300e3 });
    return u;
  }
  poll(k) { const h = sha(k), d = this.done.get(h); if (!d) return null; this.done.delete(h); return d.exp > Date.now() ? this.store.acc.users[d.uid] : null; }
}
