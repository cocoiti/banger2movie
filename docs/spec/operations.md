# 開発と CI

## 概要

`banger2movie` は TypeScript で書き、npm のパッケージ `banger2movie`（コマンド名 `banger2movie`）として配る。リポジトリは public で、CI は GitHub がホストする runner（`ubuntu-latest`）で動かす。テストは外のサービス（banger.page、VOICEVOX、LLM の API、YouTube）につながず、手元で模したサーバーを使う。リポジトリと CI には秘密を置かない。

## 用語

- **模したサーバー**: テストの中で立てる HTTP のサーバー。外のサービスの代わりに、決まった答えを返し、受け取った要求を記録する。
- **受け入れテスト**: `acceptance/` のテスト。名前の先頭に受け入れ条件の ID を持つ（[README.md](README.md) の「受け入れテストとの対応」）。

## 振る舞い

### 外のサービスの差し替え

テストが外につながずに済むよう、呼び出し先を環境変数で変えられる。

| 環境変数 | 差し替えるもの | 領域 |
|---|---|---|
| `BANGER2MOVIE_BANGER_ORIGIN` | banger.page のページを開くときの接続先（URL の形の判定は `https://banger.page/...` のまま行い、開く先だけをこの origin に替える） | [fetch.md](fetch.md) |
| `VOICEVOX_URL` | VOICEVOX エンジン | [tts.md](tts.md) |
| `ANTHROPIC_BASE_URL` | Anthropic の API | [generate.md](generate.md) |
| `BANGER2MOVIE_YOUTUBE_API_URL`・`BANGER2MOVIE_GOOGLE_OAUTH_URL` | YouTube Data API と Google の OAuth | [upload.md](upload.md) |

テスト用の資料のページは、banger.page のページと同じく、資料本体を別の origin の `iframe#deck` で読み込む形にする。

### CI

- `.github/workflows/` のテストのワークフローは、`main` への push とすべての pull request で、`ubuntu-latest` の上で動く。
- 手順: 依存を入れる（`npm ci`）→ 型の検査 → 単体テストと受け入れテスト。ffmpeg と Chrome（または Chromium）を使えるようにしてから受け入れテストを流す。
- Node.js の版は `package.json` の `engines` とそろえる。
- ワークフローは `secrets` を参照しない。テストは API のキーなしで通る。

### 受け入れ条件と受け入れテストの対応

- 受け入れテストの名前を確かめる処理を、テストの名前の一覧と `docs/spec/` の ID の一覧を受け取って誤りの一覧を返す関数にする。誤りは、名前の先頭が `{接頭辞}-{3桁の番号}`（空白区切りで1つ以上）と `:` でないこと、`docs/spec/` にない ID を名前に持つこと。
- `acceptance/` に、実際の受け入れテストの名前の一覧をこの関数に渡し、誤りが0件であることを確かめるテストを置く。
- 初版のあいだは、SPEC のすべての ID に受け入れテストがあることまでは求めない。

### 秘密を置かない

- `.env` などの秘密のファイルは `.gitignore` で外す（`.env.example` は除く）。
- リポジトリには、API のキー・OAuth のクライアントの秘密・トークンを置かない。テストで使う値は、本物の形に見えないダミーにする。

### 配布

- `package.json` の `bin` で `banger2movie` のコマンドを出す。`npm pack` の中身に、ビルドした JavaScript とスキルの中身（[skill.md](skill.md)）が入る。

## 受け入れ条件

- **OPS-001**: `.github/workflows/` のテストのワークフローが、`pull_request` と `main` への `push` で、`runs-on: ubuntu-latest` の上で `npm ci` と `npm test` を実行する
- **OPS-002**: `.github/workflows/` のどのファイルにも `secrets.` の文字列がない
- **OPS-003**: 名前を確かめる関数に、`docs/spec/` にない ID を持つ名前（例 `FETCH-999: x`）を渡したとき、その名前を誤りとして返す
- **OPS-004**: 名前を確かめる関数に、先頭が受け入れ条件の ID でない名前（例 `取得のテスト`・`AC-001: x`）を渡したとき、その名前を誤りとして返す。`FETCH-001 FETCH-002: x` は誤りにしない
- **OPS-005**: `npm pack --dry-run` の中身に、`banger2movie` のコマンドの入り口のファイルと、スキルの `SKILL.md` の元になるファイルが入る
- **OPS-006**: `.gitignore` が `.env` を外し、`.env.example` を外さない
- **OPS-007**: 今の `acceptance/` の受け入れテストの名前の一覧を名前を確かめる関数に渡したとき、誤りが0件である
