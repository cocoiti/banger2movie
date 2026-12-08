# 開発と CI

## 概要

`banger2movie` は TypeScript で書き、npm のパッケージ `banger2movie`（コマンド名 `banger2movie`）として配る。リポジトリは public で、CI は GitHub がホストする runner（`ubuntu-latest`）で動かす。テストは外のサービス（banger.page、VOICEVOX、Gemini API、Irodori-TTS のサーバ）につながず、手元で模したサーバーを使う。リポジトリと CI には秘密を置かない。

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
| `BANGER2MOVIE_GEMINI_API_URL` | Gemini API の origin | [tts.md](tts.md) |
| `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS` | Gemini の再試行の待ちの「1 秒に当たるミリ秒」（テストで待ちを短くするため） | [tts.md](tts.md) |
| `IRODORI_URL` | Irodori-TTS のサーバ | [tts.md](tts.md) |
| `BANGER2MOVIE_IRODORI_RETRY_WAIT_MS` | Irodori-TTS の再試行の待ちの「1 秒に当たるミリ秒」（テストで待ちを短くするため） | [tts.md](tts.md) |
| `BANGER2MOVIE_IRODORI_TIMEOUT_MS` | Irodori-TTS の合成の要求の待ち（ミリ秒。テストで待ちを短くするため。遅いサーバで延ばすのにも使う） | [tts.md](tts.md) |
| `FFMPEG_PATH` | 動画の組み立てに使う ffmpeg（テストでは失敗するスクリプトに向ける） | [video.md](video.md) |

テスト用の資料のページは、banger.page のページと同じく、資料本体を別の origin の `iframe#deck` で読み込む形にする。

### CI

- `.github/workflows/` のテストのワークフローは、`main` への push とすべての pull request で、`ubuntu-latest` の上で動く。権限は `contents: read` だけにする。
- 手順: リポジトリを取り出す → Node.js を用意する（npm のキャッシュを使う）→ ffmpeg を `apt-get` で入れる → Chrome と ffmpeg の版を出して使えることを確かめる（Chrome が runner にないときは用意する手順を足す）→ 依存を入れる（`npm ci`）→ `npm test`。
- `npm test` は、ビルド（`tsc` で `dist/` に出す）→ 型の検査 → 単体テスト（`src/` の各ファイルの隣の `*.test.ts`）→ 受け入れテスト（`acceptance/`）の順に流し、どれかが失敗すれば失敗する。
- 受け入れテストは、ビルドした CLI の入り口を Node.js の子プロセスで実行して確かめる。子プロセスの環境変数はテストが毎回決めた最小のものにし、`HOME` と `XDG_CONFIG_HOME` は一時フォルダにし、`BANGER2MOVIE_USERNAME` は渡さない（開発者の設定に左右されないため）。
- 動かす Node.js の最低版は 22.12 とし、`package.json` の `engines.node` を `>=22.12.0` にする。CI は Node.js 22 と 24 の行列（`strategy.matrix`）で同じ手順を流し、行列のどの版も 22 以上にする。
- `@types/node` は最低版のメジャー（22 系）に合わせ、最低版にない API を型の上で使えないようにする。`.github/dependabot.yml` の npm の設定で、`@types/node` のメジャーの更新を無視する（`ignore` に `version-update:semver-major`）。最低版を上げるときに、`engines` と一緒に人が上げる。
- Irodori-TTS の要求を送るための `undici`（[tts.md](tts.md) の「Irodori-TTS」の「呼び方」）は、`package.json` の `dependencies` に置き、メジャーは 7 にする（`engines.node` の最低版 22.12 で動く版。8 系は Node.js 22.19 以上を求める）。`.github/dependabot.yml` の npm の設定で、`undici` のメジャーの更新を無視する（`ignore` に `version-update:semver-major`）。最低版を上げるときに、`engines` と一緒に人が上げる。
- ワークフローは `secrets` を参照しない。テストは API のキーなしで通る。
- 受け入れテストは実際の Gemini API に接続しない。Gemini を使うテストは `BANGER2MOVIE_GEMINI_API_URL` を模したサーバー（または接続できない先）に向け、子プロセスには本物の `GEMINI_API_KEY` を渡さず、テストが決めたダミーの値（例 `test-dummy-key`）だけを渡す。
- 受け入れテストは実際の Irodori-TTS のサーバに接続せず、モデルも落とさない。Irodori-TTS を使うテストは `IRODORI_URL` を模したサーバー（または接続できない先）に向ける。参照音声のテストに使う音声は、テストが作る無音か合成の WAV だけにし、実在の人の声のファイルをリポジトリに置かない。

### 受け入れ条件と受け入れテストの対応

- 受け入れテストの名前を確かめる処理を、テストの名前の一覧と `docs/spec/` の ID の一覧を受け取って誤りの一覧（名前と理由）を返す関数にする。誤りは次の2つ。
  - 名前の先頭が、`{接頭辞}-{3桁の番号}` を半角空白1つ区切りで1つ以上並べ、続けて `:` を置いた形でないこと（理由 `先頭が受け入れ条件の ID ではありません`）。接頭辞は [README.md](README.md) の目次の表にあるものに限る。
  - `docs/spec/` にない ID を名前に持つこと（理由 `SPEC にない ID: <ID>`）。
- `docs/spec/` の ID の一覧は、`docs/spec/*.md` の `**{接頭辞}-{3桁の番号}**` の形から集める。
- 確かめる名前は、テスト（`test`・`it`）そのものの名前とする。テストを `describe` で包むときも、`describe` の名前は確かめず、テストの名前の先頭に ID を置く。
- `acceptance/` に、実際の受け入れテストの名前の一覧をこの関数に渡し、誤りが0件であることを確かめるテストを置く。
- 初版のあいだは、SPEC のすべての ID に受け入れテストがあることまでは求めない。

### 秘密を置かない

- `.env` などの秘密のファイルは `.gitignore` で外す（`.env.example` は除く）。
- リポジトリには、API のキー（Gemini の API キーを含む）・OAuth のクライアントの秘密・トークンを置かない。テストで使う値は、本物の形に見えないダミーにする。

### 配布

- `package.json` の `bin` で `banger2movie` のコマンドを出す。`npm pack` の中身に、ビルドした JavaScript（入り口は `dist/cli.js`）とスキルの中身の元のファイル `skill/SKILL.md`（[skill.md](skill.md)）が入る（`package.json` の `files` に `dist/` と `skill/`）。

## 受け入れ条件

- **OPS-001**: `.github/workflows/` のテストのワークフローが、`pull_request` と `main` への `push` で、`runs-on: ubuntu-latest` の上で `npm ci` と `npm test` を実行する
- **OPS-002**: `.github/workflows/` のどのファイルにも `secrets.` の文字列がない
- **OPS-003**: 名前を確かめる関数に、`docs/spec/` にない ID を持つ名前（例 `FETCH-999: x`）を渡したとき、その名前を誤りとして返す
- **OPS-004**: 名前を確かめる関数に、先頭が受け入れ条件の ID でない名前（例 `取得のテスト`・`AC-001: x`）を渡したとき、その名前を誤りとして返す。`FETCH-001 FETCH-002: x` は誤りにしない
- **OPS-005**: `npm pack --dry-run` の中身に、`banger2movie` のコマンドの入り口のファイルと、スキルの `SKILL.md` の元になるファイルが入る
- **OPS-006**: `.gitignore` が `.env` を外し、`.env.example` を外さない
- **OPS-007**: 今の `acceptance/` の受け入れテストの名前の一覧を名前を確かめる関数に渡したとき、誤りが0件である
- **OPS-009**: `package.json` の `engines.node` が `>=22.12.0` で、`.github/workflows/` のテストのワークフローが `npm test` を流す Node.js の版（`node-version` と行列の値）がすべて 22 以上で、22 を含む
- **OPS-010**: `package.json` の `devDependencies` の `@types/node` のメジャーが `engines.node` の最低版のメジャー（22）と同じで、`.github/dependabot.yml` の npm の設定が `@types/node` の `version-update:semver-major` を無視する
- **OPS-011**: リポジトリの追跡しているファイル（`git ls-files`）のどれにも、Google の API キーの形（`AIza` に続く 35 文字の英数字・`-`・`_`）の文字列がない
- **OPS-012**: `docs/spec/operations.md` の「外のサービスの差し替え」の環境変数の表に `BANGER2MOVIE_IRODORI_TIMEOUT_MS` の行があり、その行の領域が `tts.md` である
- **OPS-013**: `package.json` の `dependencies` に `undici` があり、版の範囲のメジャーが 7 で、`package-lock.json` の `node_modules/undici` の `engines.node` の最低版が 22.12.0 以下である。`.github/dependabot.yml` の npm の設定が `undici` の `version-update:semver-major` を無視する
