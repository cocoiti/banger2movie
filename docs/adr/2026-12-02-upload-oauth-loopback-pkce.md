---
status: superseded
domain: upload
summary: YouTube の認可は、使う人の Desktop app の OAuth クライアントで、127.0.0.1 のループバックの受け口と PKCE（S256）の流れを Node の標準の機能だけで自前に書き、ブラウザは open・xdg-open で開き（BANGER2MOVIE_NO_BROWSER=1 で開かない）、トークンは youtube-token.json に 0600 で置き、更新の invalid_grant はトークンがないものとして扱う
related: [docs/spec/upload.md, docs/spec/operations.md, src/upload/oauth.ts, src/upload/auth.ts, src/commands/upload.ts, src/files.ts]
superseded_by: 2026-12-03-no-upload-command
---

# YouTube の認可はループバック＋PKCE を自前で書き、トークンは手元に 0600 で置く

## 背景

upload（#11）は有効なトークンを読むだけで、トークンを得る・更新する道がなかった。CLI は使う人の手元で動き、サーバーを持たないので、Google の OAuth はデスクトップのアプリの流れしか使えない。Google は帰り先を手で写す OOB の流れを止めており、ループバック（`http://127.0.0.1:<ポート>/`）か、別の機器で行う流れが残る。テストは実際の Google に接続せず、ブラウザも開かずに通す必要がある（operations.md）。client_secret とトークンは、ログ・`--json` の出力・リポジトリに出してはならない。

## 決定

- 認可は、ループバックの受け口（`127.0.0.1` の OS が選ぶ空きポート）とブラウザ、PKCE（`code_challenge_method=S256`）、推測できない `state` で行う。scope は `youtube.upload` だけ、`access_type=offline` でリフレッシュトークンを得る。受け口は 5 分で閉じる。
- OAuth のライブラリ（googleapis・google-auth-library）は足さず、`node:http`・`node:crypto`・`fetch` で自前に書く（`src/upload/oauth.ts`）。
- ブラウザは macOS は `open`、それ以外は `xdg-open` を `PATH` から引数で起動し（シェルを通さない）、終わりを待たず失敗も無視する。URL は必ず標準エラーに出す。`BANGER2MOVIE_NO_BROWSER=1` で開かない。単体テストでは開く関数を差し替え、受け入れテストは `PATH` の先頭に記録だけする `open`・`xdg-open` を置く。
- 呼び出し先は `BANGER2MOVIE_GOOGLE_OAUTH_URL` が空でなければその下（テストの模したサーバー）、なければクライアントの情報の `auth_uri`・`token_uri`。
- トークンは `youtube-token.json` に、一時ファイルを `0600`（`wx` で新しく作り chmod）で書いてから置き換える。前のファイルが `0644` でも `0600` になる。
- 更新が `invalid_grant` で拒否されたら、トークンがないものとして扱う（端末なら認可の流れへ、`--json` か端末がなければ `authorization-required`）。ファイルは残す。そのほかの失敗は `authorization-failed`。
- OAuth の誤りの文言には、HTTP の状態コードと、決まった形（英数字と `_.-`）の `error` の値だけを入れ、応答の本文は出さない。

## 却下した案

- **google-auth-library を足す**: ループバックの受け口とブラウザを開く部分は自分で書く必要が残り、依存（gaxios など）が増える。テストで呼び出し先を差し替える口も別に要る。使うのはトークンの URL への POST 2 種だけなので自前で足りる。
- **別の機器で行う流れ（device flow）**: Google はこの流れで `youtube.upload` の scope を許さない。
- **OOB（コードを手で貼る）**: Google が止めた。
- **open（npm）などでブラウザを開く**: 1 つのコマンドを起動するだけで依存を足す理由がない。
- **トークンを OS のキーチェーンに置く**: OS ごとに別の仕組みとネイティブの依存が要る。gcloud などと同じく、所有者だけが読めるファイルにする。
- **invalid_grant で youtube-token.json を消す**: 戻せない操作で、人が調べる手がかりも消える。次の認可で上書きされるので残す。

## 影響

- UPLOAD-007・UPLOAD-008・UPLOAD-019〜UPLOAD-026・OPS-008。`src/upload/oauth.ts`（認可・交換・更新・ブラウザ）、`src/upload/auth.ts`（クライアントの情報とトークンのファイル）、`src/files.ts`（`writeFileAtomic` の `mode`）。
- 実際の Google との結びつきは端末からの認可でだけ確かめる（受け入れテストは模したサーバーだけ）。
