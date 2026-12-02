# YouTube へのアップロード

## 概要

`banger2movie upload <target>` は、`render` で作った `video.mp4` を YouTube Data API v3 で YouTube に上げる。認証は OAuth のデスクトップのアプリの流れで行い、認証情報とトークンは使う人の手元に置く。既定の公開範囲は非公開（private）で、上げる前に必ず確認を求める。

## 用語

- **クライアントの情報**: 使う人が Google Cloud で作った OAuth のクライアント（デスクトップのアプリ）の JSON。`$XDG_CONFIG_HOME/banger2movie/youtube-client.json`（`XDG_CONFIG_HOME` が空かなければ `$HOME/.config/banger2movie/youtube-client.json`）に置く。Google Cloud からダウンロードした形のままで、最上位の `installed` の連想配列に `client_id`・`client_secret`・`auth_uri`・`token_uri`（どれも空でない文字列）を持つ。ほかのキーは見ない。
- **トークン**: 認可で得たトークン。クライアントの情報と同じフォルダの `youtube-token.json` に、所有者だけが読み書きできる権限（`0600`）で保存する。JSON の連想配列で、キーは `access_token`（文字列）・`refresh_token`（文字列。認可で得られなかったときは持たない）・`expires_at`（`access_token` の期限。ISO 8601 の日時）・`scope`（認可された権限。空白区切りの文字列）。
- **有効なトークン**: `youtube-token.json` が JSON として読め、`access_token` が空でない文字列で、今の時刻が `expires_at` の 60 秒前より前のもの。
- **期限の切れたトークン**: `youtube-token.json` が JSON として読め、有効なトークンではない（`expires_at` の 60 秒前を過ぎた、`expires_at` が読めない、または `access_token` が空）が、`refresh_token` が空でない文字列のもの。「認可」の「更新」で新しい `access_token` を得る。
- **トークンがない**: 有効なトークンでも期限の切れたトークンでもないとき（ファイルがない・JSON として読めない・`refresh_token` もない）。
- **アップロードの記録**: 作業フォルダの `upload.json`。JSON の連想配列で、キーは `videoId`（YouTube の動画の ID）・`url`（`https://www.youtube.com/watch?v=<videoId>`）・`privacy`（上げたときの公開範囲）・`uploadedAt`（上げ終わった日時。ISO 8601）・`sha256`（上げた `video.mp4` の SHA-256。16進の小文字）。
- **API の呼び出し先**: YouTube Data API は環境変数 `BANGER2MOVIE_YOUTUBE_API_URL`（既定 `https://www.googleapis.com`）。Google の OAuth の認可の URL とトークンの URL は、環境変数 `BANGER2MOVIE_GOOGLE_OAUTH_URL` が空でなければそれぞれ `<その値>/o/oauth2/v2/auth`・`<その値>/token`、空かなければクライアントの情報の `auth_uri`・`token_uri`（テストで模したサーバーに向けるため。[operations.md](operations.md)）。値の末尾の `/` は除いてからつなぐ。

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

1〜4 では YouTube の API にも Google の OAuth にも要求を送らない。5 で Google の OAuth に要求を送るのは、トークンの更新と、認可の流れで得た `code` の交換のときだけで、5 が終わるまで YouTube の API には要求を送らない。

### 前提の確認

上げる前に、次をこの順に確かめる。満たさないときは YouTube にアクセスせずに終了コード 1 で終わる。

- `video.mp4` と `description.txt` がある。なければ `error.code` は `video-missing`、`error.message` は `render を先に実行してください`。
- `video.mp4` の更新日時が `script.yaml` より古くない。古ければ `error.code` は `video-outdated`（台本を直したのに動画を作り直していないため）。`error.message` で `render` をやり直すよう促す。
- `script.yaml` に誤りがない（`validate` と同じ検証。[script.md](script.md)）。誤りがあれば `render` と同じく `error.code` は `invalid-script` で、`--json` のときは `errors` と `missingNarration` を加える。
- `source.url` が `local:` で始まらない（手元の資料。[fetch.md](fetch.md) の「手元の資料」）。`local:` で始まるときは `error.code` は `source-local`、`error.message` は `資料を banger.page に公開してから、script.yaml の source.url を公開後の URL に直し、render をやり直してください`。直した `script.yaml` は `video.mp4` より新しくなるので、`render` をやり直すまでは `video-outdated` で止まる。`render` をやり直すと `description.txt` に `元の資料: <公開後の URL>` の行が入る（[video.md](video.md) の「説明欄の文章」）。`upload` は `script.yaml`・`description.txt` を書き換えない。
- クライアントの情報がある。なければ `error.code` は `youtube-client-missing`、`error.message` にクライアントの情報を置く場所（絶対パス）と、作り方は README の使い方にあることを書く。
- クライアントの情報が JSON として読め、「用語」の形（`installed` の `client_id`・`client_secret`・`auth_uri`・`token_uri`）を満たす。満たさなければ `error.code` は `youtube-client-invalid`、`error.message` にクライアントの情報の絶対パスと欠けているキーの名前を書く（値は書かない）。有効なトークンがあるときも確かめる。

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
- 期限の切れたトークンなら「更新」を行う。
- トークンがないときは「認可の流れ」で認可を求める。`--json` のとき、または標準入力が TTY でないときは、認可を始めずに（Google の OAuth にも YouTube にも要求を送らずに）終了コード 3、`error.code` が `authorization-required`、`error.message` が `端末で banger2movie upload <dir> を --json なしで実行して認可してください`（`<dir>` は作業フォルダのパス）で終わる。
- 認可で求める権限（scope）は `https://www.googleapis.com/auth/youtube.upload` だけにする。

#### 更新

- トークンの URL に `POST` で、`application/x-www-form-urlencoded` の本文 `grant_type=refresh_token`・`refresh_token`・`client_id`・`client_secret` を送る。
- 応答が 2xx で、JSON の `access_token`（空でない文字列）と `expires_in`（秒の数）を持つとき、`access_token` と `expires_at`（今の時刻 + `expires_in` 秒）を新しくして「トークンの保存」で保存し直し、その `access_token` で進む。応答に `refresh_token` があればそれに替え、なければ前の `refresh_token` を残す。応答に `scope` があればそれに替え、なければ前の `scope` を残す。
- 応答の JSON の `error` が `invalid_grant`（リフレッシュトークンが取り消された・期限切れ）のときは、トークンがないものとして扱う（`--json` のとき、または標準入力が TTY でないときは `authorization-required`、それ以外は「認可の流れ」へ進む）。`youtube-token.json` はそのまま残す。
- そのほかの失敗（`invalid_grant` 以外の 2xx でない応答、形の合わない応答、通信の失敗）は、終了コード 1、`error.code` が `authorization-failed`。`error.message` に HTTP の状態コードを含める（通信の失敗で状態コードがないときを除く）。`youtube-token.json` は変えない。

#### 認可の流れ

OAuth のデスクトップのアプリの流れ（ループバックの受け口とブラウザ、PKCE）で行う。

1. `127.0.0.1` の空いているポート（OS に選ばせる）で HTTP の受け口を立てる。受け口の URL（`redirect_uri`）は `http://127.0.0.1:<ポート>/` にする。
2. 推測できない `state` と PKCE の `code_verifier`（43〜128 文字）を実行ごとに作り、`code_challenge` を `code_verifier` の SHA-256 の base64url（`=` なし）にする。
3. 認可の URL に、問い合わせの文字列 `client_id`・`redirect_uri`・`response_type=code`・`scope`・`state`・`code_challenge`・`code_challenge_method=S256`・`access_type=offline` を付けた URL を作る。
4. 標準エラーに `ブラウザで次の URL を開いて認可してください（5 分待ちます）:` と、次の行にその URL を出し、既定のブラウザで開く（macOS は `open`、それ以外は `xdg-open` を `PATH` から探して URL を引数に渡す。終わりを待たない）。ブラウザを開けないとき、または環境変数 `BANGER2MOVIE_NO_BROWSER` が `1` のときは、開かずに URL を出すだけにする（[operations.md](operations.md)）。
5. 受け口に届いた要求のうち、問い合わせの文字列に `code` か `error` を持つものを認可の結果として扱う。どちらも持たない要求（`favicon.ico` など）には 404 を返して待ち続ける。
   - `state` が作ったものと違う: トークンの URL に要求を送らずに、終了コード 1、`error.code` が `authorization-failed`、`error.message` が `認可の応答の state が一致しません。もう一度 upload を実行してください`。
   - `error` がある（`access_denied` を含む）: 終了コード 1、`error.code` が `authorization-failed`。`error.message` に `error` の値を含める。
   - `state` が一致し `code` がある: トークンの URL に `POST` で、`application/x-www-form-urlencoded` の本文 `grant_type=authorization_code`・`code`・`code_verifier`・`redirect_uri`・`client_id`・`client_secret` を送る。応答が 2xx で JSON の `access_token`（空でない文字列）と `expires_in`（秒の数）を持てば、`access_token`・`refresh_token`（応答にあれば）・`expires_at`（今の時刻 + `expires_in` 秒）・`scope`（応答にあればその値、なければ求めた権限）を「トークンの保存」で保存し、同じ実行で「アップロード」へ進む。そうでなければ終了コード 1、`error.code` が `authorization-failed`。
   - 受け口は、どの結果でもブラウザに、認可が済んだか失敗したかと、このページを閉じてよいことを書いた HTML を返し、結果を受け取ったら閉じる。
6. 受け口を立ててから 5 分のうちに結果が届かなければ、受け口を閉じ、終了コード 1、`error.code` が `authorization-timeout`、`error.message` が `認可を 5 分待ちましたが届きませんでした。もう一度 upload を実行してください`。
- `authorization-failed`・`authorization-timeout` で終わるときは、トークンを保存しない（`youtube-token.json` は変えない・作らない）。

#### トークンの保存

- `youtube-token.json` は、同じフォルダの一時ファイルに権限 `0600` で書いてから置き換えて書く。置き換えたあとのファイルの権限は、前のファイルの権限にかかわらず `0600` にする。フォルダがなければ作る。

#### 秘密を出さない

- アクセストークン・リフレッシュトークン・クライアントの秘密（`client_secret`）・認可の `code`・PKCE の `code_verifier` は、標準出力・標準エラー・`error.message`・`warnings` のどこにも出さない。Google の OAuth の応答の本文をそのまま出さない（`error` の値だけを使う）。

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
- どの出力（標準出力・標準エラー）にも、トークン（`access_token`・`refresh_token`）とクライアントの秘密を出さない（「認可」の「秘密を出さない」）。

### 使い方の文書

リポジトリの README（英語）の使い方に、YouTube へのアップロードの節を置き、次を書く。

1. Google Cloud でプロジェクトを作る。
2. そのプロジェクトで YouTube Data API v3 を有効にする。
3. OAuth のクライアント（種類はデスクトップのアプリ）を作り、ダウンロードした JSON を `~/.config/banger2movie/youtube-client.json`（`XDG_CONFIG_HOME` を設定していればその下）に置く。初めての `upload` は端末で `--json` なしで実行し、ブラウザで認可すると、トークンが同じフォルダの `youtube-token.json` に保存されること。
4. API の割り当て（quota）: 1 日の上限と、動画 1 本を上げるときに消費する量（数値は Google の公式の文書に合わせる）。超えたときは `youtube-quota-exceeded` で止まること。
5. 審査（audit）を受けていない API のプロジェクトから上げた動画は、指定にかかわらず非公開（private）に固定されること。
6. 手元の資料から作った動画は `upload` が `source-local` で止まるので、資料を banger.page に公開して `script.yaml` の `source.url` を公開後の URL に直し、`render` をやり直してから上げること。

クライアントの秘密やトークンの実際の値は README に書かない。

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
- **UPLOAD-019**: `youtube-token.json` がない状態で、`BANGER2MOVIE_GOOGLE_OAUTH_URL` を模した OAuth に向け、端末から `--yes` 付きで `upload` し、標準エラーに出た認可の URL の `redirect_uri` に、その `state` と `code` を送ったとき、模した OAuth に `code` の交換の要求が1回届き、同じ実行で模した API に動画が1本上がり、終了コード 0 になり、`youtube-token.json` が `access_token`・`refresh_token`・`expires_at`・`scope` のキーを持つ
- **UPLOAD-020**: `expires_at` が過去で `refresh_token` を持つ `youtube-token.json` がある状態で `--json --yes` 付きで `upload` したとき（模した OAuth は `refresh_token` を返さない）、模した OAuth に `grant_type=refresh_token` の要求が1回届き、`youtube-token.json` の `access_token` が模した OAuth の返した値に、`expires_at` が実行前より後の日時になり、`refresh_token` は実行前のまま残り、模した API に新しい `access_token` で動画が1本上がり、終了コード 0 になる
- **UPLOAD-021**: `expires_at` が過去で `refresh_token` を持つ `youtube-token.json` がある状態で、模した OAuth が更新の要求に `invalid_grant` を返すとき、`--json --yes` 付きで `upload` すると、模した API に要求が届かず、終了コード 3、`error.code` が `authorization-required` になる
- **UPLOAD-022**: `youtube-token.json` がない状態で端末から `--yes` 付きで `upload` し、認可の URL の `redirect_uri` に、認可の URL のものと違う `state` と `code` を送ったとき、模した OAuth にも模した API にも要求が届かず、終了コード 1 になり、標準エラーに `認可の応答の state が一致しません` が出て、`youtube-token.json` ができない
- **UPLOAD-023**: UPLOAD-019 と UPLOAD-020 の実行で、標準出力と標準エラーに、模した OAuth が返したアクセストークンとリフレッシュトークン・`youtube-token.json` にあったリフレッシュトークン・クライアントの情報の `client_secret`・受け口に送った `code` の文字列が含まれない
- **UPLOAD-024**: 権限が `0644` の、`expires_at` が過去で `refresh_token` を持つ `youtube-token.json` がある状態で `--json --yes` 付きで `upload` し更新が成功したとき、`youtube-token.json` の権限が `0600` になる
- **UPLOAD-025**: クライアントの情報の `installed` に `client_secret` がないとき、有効なトークンがあっても `--json --yes` 付きの `upload` は、模した OAuth にも模した API にも要求が届かず、終了コード 1、`error.code` が `youtube-client-invalid` になる
- **UPLOAD-026**: UPLOAD-019 の実行で標準エラーに出た認可の URL の問い合わせの文字列が、`scope` が `https://www.googleapis.com/auth/youtube.upload` だけ、`code_challenge_method` が `S256`、`redirect_uri` が `http://127.0.0.1:<ポート>/` の形で、`state` と `code_challenge` を持ち、模した OAuth に届いた交換の要求の `code_verifier` の SHA-256 の base64url（`=` なし）が `code_challenge` と一致する
- **UPLOAD-027**: README の使い方に、Google Cloud でプロジェクトを作ること、YouTube Data API v3 を有効にすること、デスクトップのアプリの OAuth のクライアントの JSON を `youtube-client.json` に置くこと、手元の資料から作った動画は `script.yaml` の `source.url` を直して `render` をやり直してから上げることが書かれている
