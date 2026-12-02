# YouTube へのアップロード

## 概要

`banger2movie upload <target>` は、`render` で作った `video.mp4` を YouTube Data API v3 で YouTube に上げる。認証は OAuth のデスクトップのアプリの流れで行い、認証情報とトークンは使う人の手元に置く。既定の公開範囲は非公開（private）で、上げる前に必ず確認を求める。

## 用語

- **クライアントの情報**: 使う人が Google Cloud で作った OAuth のクライアント（デスクトップのアプリ）の JSON。`$XDG_CONFIG_HOME/banger2movie/youtube-client.json`（`XDG_CONFIG_HOME` がなければ `~/.config/banger2movie/youtube-client.json`）に置く。
- **トークン**: 認可で得たトークン。同じフォルダの `youtube-token.json` に、所有者だけが読み書きできる権限（`0600`）で保存する。
- **アップロードの記録**: 作業フォルダの `upload.json`。上げた動画の ID・URL・公開範囲・日時と、上げた `video.mp4` の SHA-256 を持つ。

## 振る舞い

### 前提の確認

上げる前に、次を確かめる。満たさないときは YouTube にアクセスせずに終了コード 1 で終わる。

- `video.mp4` と `description.txt` がある（なければ `error.code` は `video-missing`、`render` を先に実行するよう出す）。
- `video.mp4` が `script.yaml` より新しい（古ければ `error.code` は `video-outdated`。台本を直したのに作り直していないため）。
- クライアントの情報がある（なければ `error.code` は `youtube-client-missing`、作り方の案内を出す）。
- `source.url` が `local:` で始まらない（手元の資料。[fetch.md](fetch.md) の「手元の資料」）。`local:` で始まるときは、資料を公開してから公開後の URL を `--url` で入れ直すよう促す。

### 確認

- 上げる前に、動画のパス・長さ・題名・公開範囲を示し、手元で動画を確かめたかを含めて確認を求める。`--yes` で省ける。
- `upload.json` の SHA-256 が今の `video.mp4` と同じとき（同じ動画をすでに上げている）は、その URL を示し、もう一度上げるかを確認する（`--yes` でも、標準エラーにその旨を出す）。

### 認可

- トークンがないか使えないときは、OAuth のデスクトップのアプリの流れ（ループバックの受け口とブラウザ）で認可を求め、得たトークンを保存する。`--json` のとき、または標準入力が TTY でないときは、認可を始めずに終了コード 3、`error.code` が `authorization-required` で終わる（人が一度、端末で `--json` なしで実行して認可する）。
- 認可で求める権限は動画のアップロードに要るものだけにする。

### アップロード

- 題名は `source.title`、説明は `description.txt` の中身、公開範囲は `--privacy`（`private`・`unlisted`・`public`、既定 `private`）。
- 上げ終わったら `upload.json` を書き、動画の URL を標準エラーに出す。`--json` のときは `{"ok": true, "videoId": "...", "url": "https://www.youtube.com/watch?v=...", "privacy": "..."}` を出す。
- API の割り当て（quota）を超えたときは終了コード 1、`error.code` が `youtube-quota-exceeded`。そのほかの API の誤りは `youtube-failed`。トークンやクライアントの秘密は出力に出さない。
- API の呼び出し先は環境変数 `BANGER2MOVIE_YOUTUBE_API_URL`・`BANGER2MOVIE_GOOGLE_OAUTH_URL` で変えられる（テストで模したサーバーに向けるため）。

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
