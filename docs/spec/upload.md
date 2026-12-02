# YouTube へのアップロード

## 概要

`banger2movie upload <target>` は、`render` で作った `video.mp4` を YouTube Data API v3 で YouTube に上げる。認証は OAuth のデスクトップのアプリの流れで行い、認証情報とトークンは使う人の手元に置く。既定の公開範囲は非公開（private）で、上げる前に必ず確認を求める。

## 用語

- **クライアントの情報**: 使う人が Google Cloud で作った OAuth のクライアント（デスクトップのアプリ）の JSON。`$XDG_CONFIG_HOME/banger2movie/youtube-client.json`（`XDG_CONFIG_HOME` が空かなければ `$HOME/.config/banger2movie/youtube-client.json`）に置く。
- **トークン**: 認可で得たトークン。クライアントの情報と同じフォルダの `youtube-token.json` に、所有者だけが読み書きできる権限（`0600`）で保存する。JSON の連想配列で、キーは `access_token`（文字列）・`refresh_token`（文字列）・`expires_at`（`access_token` の期限。ISO 8601 の日時）・`scope`（認可された権限。空白区切りの文字列）。
- **有効なトークン**: `youtube-token.json` が JSON として読め、`access_token` が空でない文字列で、今の時刻が `expires_at` の 60 秒前より前のもの。ファイルがない・読めない・期限が切れている（60 秒前を過ぎた）ときは「トークンがない」として扱う。
- **アップロードの記録**: 作業フォルダの `upload.json`。JSON の連想配列で、キーは `videoId`（YouTube の動画の ID）・`url`（`https://www.youtube.com/watch?v=<videoId>`）・`privacy`（上げたときの公開範囲）・`uploadedAt`（上げ終わった日時。ISO 8601）・`sha256`（上げた `video.mp4` の SHA-256。16進の小文字）。
- **API の呼び出し先**: YouTube Data API は環境変数 `BANGER2MOVIE_YOUTUBE_API_URL`（既定 `https://www.googleapis.com`）、Google の OAuth は `BANGER2MOVIE_GOOGLE_OAUTH_URL` で変えられる（テストで模したサーバーに向けるため。[operations.md](operations.md)）。

## 振る舞い

### 進む順序

`upload` は次の順に進み、どこかで終わったときは、そのあとの段には進まない。

1. 引数の解釈（[cli.md](cli.md)）。`--privacy` が `private`・`unlisted`・`public` のどれでもないときは、終了コード 2、`error.code` が `usage-error`。
2. `<target>` の解決（[cli.md](cli.md) の「対象の指定」）。見つからなければ終了コード 2、`error.code` が `target-not-found`。
3. 前提の確認
4. 確認
5. 認可（トークン）
6. アップロード
7. 記録（`upload.json`）

1〜5 では YouTube の API にも Google の OAuth にも要求を送らない（5 で認可の流れを始めるときを除く）。

### 前提の確認

上げる前に、次をこの順に確かめる。満たさないときは YouTube にアクセスせずに終了コード 1 で終わる。

- `video.mp4` と `description.txt` がある。なければ `error.code` は `video-missing`、`error.message` は `render を先に実行してください`。
- `video.mp4` の更新日時が `script.yaml` より古くない。古ければ `error.code` は `video-outdated`（台本を直したのに動画を作り直していないため）。`error.message` で `render` をやり直すよう促す。
- `script.yaml` に誤りがない（`validate` と同じ検証。[script.md](script.md)）。誤りがあれば `render` と同じく `error.code` は `invalid-script` で、`--json` のときは `errors` と `missingNarration` を加える。
- `source.url` が `local:` で始まらない（手元の資料。[fetch.md](fetch.md) の「手元の資料」）。`local:` で始まるときは `error.code` は `source-local`、`error.message` は `資料を banger.page に公開してから、script.yaml の source.url を公開後の URL に直し、render をやり直してください`。直した `script.yaml` は `video.mp4` より新しくなるので、`render` をやり直すまでは `video-outdated` で止まる。`render` をやり直すと `description.txt` に `元の資料: <公開後の URL>` の行が入る（[video.md](video.md) の「説明欄の文章」）。`upload` は `script.yaml`・`description.txt` を書き換えない。
- クライアントの情報がある。なければ `error.code` は `youtube-client-missing`、`error.message` にクライアントの情報を置く場所（絶対パス）と、作り方は README の使い方にあることを書く。

### 確認

- 上げる前に、標準エラーに次の4行を出し、`手元で動画を確かめましたか? YouTube に上げてよいですか?` と確認を求める（確認の決まりは [cli.md](cli.md) の「確認」。`--yes` で省ける）。
  - `動画: <video.mp4 の絶対パス>`
  - `長さ: <分>:<秒>`（分と秒はどちらも2桁。例 `01:05`）。長さは `video.mp4` の `moov` の中の `mvhd` の長さと時間の単位から求め、秒未満は切り捨てる（ffprobe などの外のツールを使わない）。読めないときは `長さ: 不明` と出して続ける。
  - `題名: <source.title>`
  - `公開範囲: <公開範囲>`
- `upload.json` が読め、その `sha256` が今の `video.mp4` の SHA-256 と同じとき（同じ動画をすでに上げている）は、4行の前に `前に上げた動画があります: <upload.json の url>` を出し、確認の問いを `もう一度上げますか?` にする。`--yes` のときも、標準エラーにこの1行を出してから進む。`upload.json` がない・読めない・`sha256` が違うときは何も出さない。
- `--json` のとき、または標準入力が TTY でないときに `--yes` がなければ、何にもアクセスせずに終了コード 3、`error.code` が `confirmation-required` で終わる（[cli.md](cli.md)）。確認で `y` 以外なら終了コード 1、`error.code` が `confirmation-declined`。

### 認可

- 有効なトークンがあれば、その `access_token` を使う。
- トークンがないときは、OAuth のデスクトップのアプリの流れ（ループバックの受け口とブラウザ）で認可を求め、得たトークンを保存する。`--json` のとき、または標準入力が TTY でないときは、認可を始めずに（Google の OAuth にも YouTube にも要求を送らずに）終了コード 3、`error.code` が `authorization-required`、`error.message` が `端末で banger2movie upload <dir> を --json なしで実行して認可してください`（`<dir>` は作業フォルダのパス）で終わる。
- 認可で求める権限は動画のアップロードに要るものだけにする。

### アップロード

YouTube Data API v3 の再開可能なアップロードで上げる。

1. `POST {API の呼び出し先}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` に、`Authorization: Bearer <access_token>` と、本文に動画の情報（JSON）を付けて送る。
2. 応答の `Location` の URL に、`video.mp4` の中身を `PUT` で送る（`Content-Type: video/mp4`）。応答の JSON の `id` が動画の ID になる。

動画の情報は次のとおり。

- `snippet.title`: `source.title`。`<` は `＜`、`>` は `＞` に置き換える（YouTube の題名に使えないため）。置き換えたあとに 100 文字（Unicode のコードポイントで数える）を超えるときは、先頭の 99 文字に `…` を付けた 100 文字にし、標準エラーに `題名が 100 文字を超えるので切り詰めました: <切り詰めた題名>` を出す（`--json` のときは `warnings` にも入れる）。確認で示す `題名:` は `source.title` のまま。
- `snippet.description`: `description.txt` の中身。`<` は `＜`、`>` は `＞` に置き換える。置き換えたあとに UTF-8 で 5000 バイトを超えるときは、5000 バイトに収まるところまで（文字の途中で切らずに）残して切り詰め、標準エラーに `説明が 5000 バイトを超えるので切り詰めました` を出す（`--json` のときは `warnings` にも入れる）。`description.txt` は書き換えない。
- `status.privacyStatus`: `--privacy` の値（既定 `private`）。
- `status.selfDeclaredMadeForKids`: `false`。

### 記録

- 上げ終わったら `upload.json`（「用語」の「アップロードの記録」）を、一時ファイルに書いてから置き換えて書く。
- 動画の URL（`https://www.youtube.com/watch?v=<videoId>`）を標準エラーに出す。`--json` のときは `{"ok": true, "videoId": "...", "url": "https://www.youtube.com/watch?v=...", "privacy": "..."}` を出す。
- アップロードに失敗したときは `upload.json` に触らない（前の記録があればそのまま残る）。

### 失敗

- API が HTTP 403 を返し、応答の `error.errors[].reason` に `quotaExceeded` があるとき（API の割り当て（quota）の超過）は、終了コード 1、`error.code` が `youtube-quota-exceeded`。
- そのほかの API の誤り（2xx 以外の応答、`Location` や `id` のない応答）と通信の失敗は、終了コード 1、`error.code` が `youtube-failed`。`error.message` に HTTP の状態コードを含める（通信の失敗で状態コードがないときを除く）。
- どの出力（標準出力・標準エラー）にも、トークン（`access_token`・`refresh_token`）とクライアントの秘密を出さない。

### 使い方の文書

README の使い方に、クライアントの情報の作り方、API の割り当て、審査を受けていない API のプロジェクトから上げた動画は非公開に固定されることを書く。

## 受け入れ条件

- **UPLOAD-001**: `video.mp4` がない作業フォルダで `upload` したとき、模した API に要求が届かず、終了コード 1、`error.code` が `video-missing` になる
- **UPLOAD-002**: `script.yaml` が `video.mp4` より新しいとき、模した API に要求が届かず、終了コード 1、`error.code` が `video-outdated` になる
- **UPLOAD-003**: クライアントの情報がないとき、終了コード 1、`error.code` が `youtube-client-missing` になる
- **UPLOAD-004**: 有効なトークンがある状態で `--yes` 付きで `upload` したとき、模した API に、題名が `source.title`、説明が `description.txt` の中身、公開範囲が `private` の動画が1本上がり、`upload.json` に動画の ID と URL が書かれる
- **UPLOAD-005**: `--privacy unlisted` を付けたとき、模した API に渡る公開範囲が `unlisted` になる
- **UPLOAD-006**: `--json` 付きで `--yes` がないとき、模した API に要求が届かず、終了コード 3、`error.code` が `confirmation-required` になる
- **UPLOAD-007**: トークンがない状態で `--json --yes` 付きで `upload` したとき、終了コード 3、`error.code` が `authorization-required` になる
- **UPLOAD-008**: 認可で得たトークンが `youtube-token.json` に `0600` の権限で保存される
- **UPLOAD-009**: 模した API が割り当ての超過の誤りを返したとき、終了コード 1、`error.code` が `youtube-quota-exceeded` になり、出力にトークンの文字列が含まれない
- **UPLOAD-010**: 同じ `video.mp4` を上げた記録（SHA-256 が同じ `upload.json`）がある作業フォルダで `--yes` 付きで `upload` したとき、標準エラーに前に上げた動画の URL が出る
- **UPLOAD-011**: README の使い方に、クライアントの情報の作り方、API の割り当て、審査前の API のプロジェクトから上げた動画が非公開に固定されることが書かれている
- **UPLOAD-012**: `--privacy secret` を付けて `upload` したとき、模した API に要求が届かず、終了コード 2、`--json` 付きなら `error.code` が `usage-error` になる
- **UPLOAD-013**: `source.title` が 120 文字の `script.yaml` で、有効なトークンがある状態で `--yes` 付きで `upload` したとき、模した API に渡る題名が 100 文字で末尾が `…` になり、標準エラーに切り詰めた旨が出る
- **UPLOAD-014**: `source.url` が `local:` で始まる `script.yaml`（`video.mp4` と `description.txt` は `script.yaml` より新しい）の作業フォルダで `--json --yes` 付きで `upload` したとき、模した API に要求が届かず、終了コード 1、`error.code` が `source-local` になり、`upload.json` ができない
- **UPLOAD-015**: 有効なトークンがある状態で `--json --yes` 付きで `upload` し、模した API が HTTP 500 を返したとき、終了コード 1、`error.code` が `youtube-failed`、`error.message` に `500` が含まれ、作業フォルダの `upload.json` が実行前と同じ（なければできない）になる
- **UPLOAD-016**: 有効なトークンがある状態で、端末から `--yes` なしで `upload` したとき、標準エラーに `動画: <video.mp4 の絶対パス>`・`長さ: <分>:<秒>`（例 3 秒の動画なら `00:03`）・`題名: <source.title>`・`公開範囲: private` と `手元で動画を確かめましたか? YouTube に上げてよいですか? [y/N] ` が出て、`n` と答えると終了コード 1 になり、模した API に要求が届かない
- **UPLOAD-017**: `source.title` と `description.txt` に `<` と `>` を含む作業フォルダで、有効なトークンがある状態で `--yes` 付きで `upload` したとき、模した API に渡る題名と説明に `<`・`>` が含まれず、その位置が `＜`・`＞` になる
- **UPLOAD-018**: `description.txt` が UTF-8 で 6000 バイトの作業フォルダで、有効なトークンがある状態で `--yes` 付きで `upload` したとき、模した API に渡る説明が 5000 バイト以下の、`description.txt` の先頭からの部分になり、標準エラーに切り詰めた旨が出る
