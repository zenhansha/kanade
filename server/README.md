# KANADE の共同編集サーバー

Node.js だけで動く小さいサーバー。データベースは使わず、ファイルに保存する。

## 手元で動かす

```
cd server
npm install
npm start            # http://localhost:8790
```

別の窓で `python serve.py`（リポジトリの一番上）を動かして http://localhost:8080 を開くと、アプリは自動で手元のサーバーにつながる。
確かめる：`node server/test.mjs`（サーバー）、`node tests/collab.js`（混ぜ方）。

## しくみ

- 楽譜を「1つの小節の1つの段」くらいの小さい部品に分けて、**変わった部品だけ**を送る（`js/collab/doc.js`。アプリとサーバーで同じものを使う）
- サーバーは、届いた変更に順番を付けて全員に配る。全員が同じ順番で同じ混ぜ方をするので、同じ楽譜になる
- 同じ小節を2人が同時に直したときは、声部 → 音符の順に細かく見て混ぜる。同じ音符を2人が直したときは、あとに届いたほうになる
- 小節やパートには変わらない番号が付いているので、だれかが前に小節を足しても、ほかの人の入力先はずれない
- つながっていない間の変更は端末にためて、つながったときに送る

## 置く（Docker）

`docker-compose.yml` は、HTTPS の受け口の Caddy がもう動いているサーバー用（ネットワーク `deploy_default`）。リポジトリの一番上で：

```
docker compose -f server/docker-compose.yml up -d --build
```

Caddyfile に足す分：

```
kanade.152-70-104-86.sslip.io {
	encode gzip
	reverse_proxy kanade:8790
}
```

| 環境変数 | 意味 |
|---|---|
| `DATA_DIR` | 保存先（アカウントと楽譜。これだけバックアップすればよい） |
| `ORIGINS` | アプリを置いてある場所。ここ以外のサイトからは使えない |
| `BASE_URL` | このサーバーの外から見た URL（ほかの会社のログインで使う） |
| `TRUST_PROXY` | Caddy の後ろに置くとき `1` |
| `MAX_DISK_GB` | 使ってよい容量。超えると、新しい共有と「前の版」を止める |

## Google・Microsoft・Apple でログイン

コードは入っている。各社に登録してもらった鍵を `server/.env` に書いて起動し直すと、ボタンが出る（書いていない会社のボタンは出ない）。
**`.env` は GitHub に載せない**（.gitignore 済み）。

| 会社 | 要るもの | 戻り先（リダイレクト URI）に登録する URL | .env |
|---|---|---|---|
| Google | Google Cloud のプロジェクト | `<BASE_URL>/auth/google/callback` | `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET` |
| Microsoft | Entra のアプリ登録 | `<BASE_URL>/auth/microsoft/callback` | `MICROSOFT_CLIENT_ID` `MICROSOFT_CLIENT_SECRET` |
| Apple | Apple Developer Program（有料・毎年） | `<BASE_URL>/auth/apple/callback` | `APPLE_CLIENT_ID`（Services ID） `APPLE_TEAM_ID` `APPLE_KEY_ID` `APPLE_KEY`（.p8 の中身。改行は `\n`） |

受け取るのは、その会社での番号と名前だけ。メールアドレスは求めない。

## 預かるもの

- 名前・ID・パスワード（scrypt で元に戻せない形にしたもの）・共有した楽譜・前の版
- アカウントなしで始めた共有は、60日だれも触らないと消える
- アカウントを消すと、その人が持ち主の楽譜も消える
