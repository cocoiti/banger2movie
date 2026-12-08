# コマンドの共通の決まり

## 概要

`banger2movie` は Node.js の CLI で、npm で配る。人が端末で使うほか、スキルを入れた AI エージェント（[skill.md](skill.md)）も使う。どのコマンドも、成果物を1つの資料につき1つの作業フォルダに置き、`--json` を付けると結果を機械が読める形で出す。

## 用語

- **作業フォルダ**: 1つの資料の成果物を置くフォルダ。`script.yaml`・スライドの画像・音声・動画などが入る。中身は各領域の SPEC に書く。
- **対象の指定 `<target>`**: `validate`・`render` が受け取る引数。作業フォルダのパスか、`script.yaml` のパスのどちらでもよい。ディレクトリを渡したときはその中の `script.yaml` を使い、ファイルを渡したときはそのファイルを使う（ファイル名は問わない）。作業フォルダは、使う `script.yaml` のあるフォルダになる。パスが存在しないとき、またはディレクトリの中に `script.yaml` がないときは、終了コード 2、`error.code` が `target-not-found`、`error.message` に渡されたパスを含めて終わる。どのコマンドも同じ決まりで解決する。
- **確認**: 人に `[y/N]` で尋ね、`y` か `yes` のときだけ進めること。

## 振る舞い

### コマンドの一覧

| コマンド | 内容 | 領域 |
|---|---|---|
| `banger2movie fetch <URL\|パス> [--out <dir>] [--lang <言語>] [--url <URL>] [--user <名前>] [--engine voicevox\|gemini\|irodori] [--speaker <名前>] [--refresh] [--force] [--yes] [--json]` | 資料（URL か手元の資料のフォルダ）を取得し、画像と `script.yaml` の下書きを作る。`--url`・`--user` は手元の資料のときだけ。`--engine`・`--speaker` は下書きの読み上げの指定 | [fetch.md](fetch.md)・[snapshot.md](snapshot.md) |
| `banger2movie validate <target> [--json]` | `script.yaml` を検証する | [script.md](script.md) |
| `banger2movie render <target> [--json]` | 音声と動画を作る | [tts.md](tts.md)・[video.md](video.md) |
| `banger2movie skill install [--project] [--yes] [--json]` | エージェントにスキルを入れる | [skill.md](skill.md) |
| `banger2movie skill uninstall [--project] [--json]` | スキルを外す | [skill.md](skill.md) |
| `banger2movie config get <key> [--json]` / `config set <key> <value> [--json]` | 設定を読み書きする | この文書の「設定」 |

まだ本体のないコマンドを実行したときは、終了コード 1、`error.code` が `not-implemented`、メッセージ `<コマンド名> はまだ実装されていません` で終わる。オプションの解釈と `--help` は、本体がなくても上の表のとおりに働く。

### 作業フォルダの既定

`fetch` で `--out` を省いたとき、作業フォルダは今のディレクトリの下の `out/<ユーザー名>-<スラッグ>/` になる（ユーザー名とスラッグは [fetch.md](fetch.md)）。

### 終了コード

| コード | 意味 |
|---|---|
| 0 | 成功 |
| 1 | 実行中の失敗（取得の失敗、検証の失敗、外部のツールやサービスの失敗など） |
| 2 | 使い方の誤り（知らないコマンド・オプション、引数の不足、対象が見つからない） |
| 3 | 人の操作（確認）が要るが、端末がない（標準入力が TTY でない）か `--json` のためできず、`--yes` もないとき（`error.code` は `confirmation-required`） |
| 130 | `render` が SIGINT で止められた（下の「シグナルで止められたとき」） |
| 143 | `render` が SIGTERM で止められた（同上） |

### シグナルで止められたとき

- `render` が実行中に SIGINT（端末の Ctrl+C）か SIGTERM を受けたときは、後始末（[video.md](video.md) の「動画」、[tts.md](tts.md) の「音声のキャッシュ」）をしてから、シグナルの慣例の終了コード（128 ＋ シグナルの番号）で終わる。SIGINT は 130、SIGTERM は 143。`render` のどの段（確認・音声・動画）で受けても同じ。
- このとき標準出力には何も出さない。`--json` のときも JSON を出さない（成功の形も失敗の形も出さない）。
- ほかのコマンド（`fetch`・`validate`・`skill`・`config`）は、シグナルを受けたときの後始末と終了コードを決めない。

### 出力

- 進み具合や注意など人に向けた文章は標準エラーに出す。
- `--json` のときは、標準出力に JSON をちょうど1つ出し、ほかには何も出さない（シグナルで止められたときだけは JSON も出さない。上の「シグナルで止められたとき」）。形は成功なら `{"ok": true, ...}`（中身は各コマンドの SPEC）、失敗なら `{"ok": false, "error": {"code": "<英小文字とハイフンの識別子>", "message": "<説明>"}}`。注意があるときは、成功・失敗にかかわらず `"warnings": ["<文言>", ...]` を加える。
- `--json` のときも、注意の文言は標準エラーにも出す（[fetch.md](fetch.md) の「他人の資料かもしれないときの注意」は必ず人の目に触れるようにするため）。
- `--json` のとき、または標準入力が TTY でないときは確認を尋ねない。確認が必要な場面で `--yes` がなければ、終了コード 3、`error.code` が `confirmation-required` で終わる（`--json` でないときは、その旨を標準エラーに出す）。
- 確認を省くオプションは、どのコマンドでも `--yes` にそろえる。
- 使い方の誤り（終了コード 2）のときは、標準エラーに誤りを1行（例 `不明なコマンド: nope`）と使い方を出す。`--json` が付いていれば、標準出力には `{"ok": false, "error": {"code": "usage-error", "message": "<説明>"}}` だけを出す。
- 対象が見つからないとき（終了コード 2）は、`error.code` が `target-not-found` になる（「用語」の「対象の指定」）。`--json` でないときは、標準エラーに誤りを1行出す。
- 想定外の失敗は終了コード 1 で、`--json` のときは `error.code` が `internal-error` になる。
- JSON は末尾に改行を1つ付けて出す。

### 確認

- `--yes` があれば尋ねずに進む。
- `--json` のとき、または標準入力が TTY でないときは尋ねない。`--yes` がなければ終了コード 3、`error.code` が `confirmation-required` で終わる。`--json` でないときは、標準エラーに `確認が要りますが端末がありません。--yes を付けて実行し直してください` を出す。
- それ以外は、標準エラーに `<質問> [y/N] ` を出して1行読む。前後の空白を除き、大文字と小文字を区別せずに `y` か `yes` のときだけ進む。
- それ以外の答え（空行・`n`・入力の終わりを含む）のときは、終了コード 1、`error.code` が `confirmation-declined`、`error.message` が `中止しました` で終わる。`--json` でないときは標準エラーに `中止しました` を出す。各コマンドの SPEC で「確認で `y` 以外なら終了コード 1」と書くのはこの終わり方を指す。

### 設定

- 設定は `$XDG_CONFIG_HOME/banger2movie/config.yaml`（`XDG_CONFIG_HOME` が空かなければ `$HOME/.config/banger2movie/config.yaml`）に置く。YAML の最上位の連想配列にキーと値を書く。
- 今のキーは `username`（使う人自身の banger.page のユーザー名）、`voicevoxUrl`（VOICEVOX エンジンの URL。使い方は [tts.md](tts.md) の「VOICEVOX」）、`geminiModel`（Gemini のモデル。使い方は [tts.md](tts.md) の「Gemini」）、`irodoriUrl`（Irodori-TTS のサーバの URL。使い方は [tts.md](tts.md) の「Irodori-TTS」）の4つ。API のキーは設定に置けない（API のキーのための設定のキーはなく、Gemini の API キーは環境変数 `GEMINI_API_KEY` だけから読む。Irodori-TTS は API キーを扱わない）。Irodori-TTS のモデルのための設定のキーもない。知らないキーを `config set` / `config get` すると終了コード 2、`error.code` が `unknown-config-key` で終わり、設定ファイルは変えない（なければ作らない）。
- `config set` の値は空でない文字列。空なら終了コード 2、`error.code` が `usage-error`。`config set` はフォルダがなければ作り、一時ファイルに書いてから置き換える。
- 使う人のユーザー名は、環境変数 `BANGER2MOVIE_USERNAME` が空でなければその値、なければ設定ファイルの `username`、どちらもなければ未設定として扱う。
- `config get <key>` は設定ファイルの値を1行で出す（環境変数は反映しない）。値がなければ何も出さず終了コード 1 で終わり、`--json` なら `error.code` が `config-not-set`。
- `--json` の成功の形は、`config get`・`config set` とも `{"ok": true, "key": "<キー>", "value": "<値>"}`。
- 設定ファイルが YAML として読めない、または最上位が連想配列でないときは、終了コード 1、`error.code` が `config-invalid` で終わる。

### ヘルプとバージョン

- `--help`（各コマンドにも付く）で使い方を標準出力に出し、終了コード 0 で終わる。
- `--version` で `package.json` の版を1行で標準出力に出し、終了コード 0 で終わる。
- 引数なしで実行したときは、使い方を標準エラーに出して終了コード 2 で終わる。

## 受け入れ条件

- **CLI-001**: `banger2movie --version` を実行したとき、`package.json` の `version` と同じ文字列を1行出し、終了コード 0 になる
- **CLI-003**: 引数なし、または知らないコマンド（例 `banger2movie nope`）を実行したとき、標準エラーに使い方か誤りを出し、終了コード 2 になる
- **CLI-004**: `validate` に存在しないパスを渡したとき、終了コード 2 になる
- **CLI-005**: `validate <作業フォルダ>` と `validate <作業フォルダ>/script.yaml` の結果（終了コードと `--json` の出力）が同じになる
- **CLI-006**: `--json` を付けて成功したとき、標準出力が `ok` が `true` の JSON 1つだけになる
- **CLI-007**: `--json` を付けて失敗したとき、標準出力が `ok` が `false` で `error.code` と `error.message` を持つ JSON 1つだけになり、終了コードは 0 以外になる
- **CLI-008**: 確認が必要な場面で、`--json` を付けて `--yes` がないとき、確認を尋ねずに終了コード 3、`error.code` が `confirmation-required` になる
- **CLI-009**: `config set username alice` のあと `config get username` を実行したとき、`alice` を出し、設定ファイルが `XDG_CONFIG_HOME` の下に作られる
- **CLI-010**: 設定ファイルの `username` が `alice` で、環境変数 `BANGER2MOVIE_USERNAME=bob` のとき、使う人のユーザー名は `bob` として扱われる（[fetch.md](fetch.md) の注意の判定に使われる）
- **CLI-011**: `config set nope x` を実行したとき、終了コード 2 になり、設定ファイルは変わらない
- **CLI-012**: `banger2movie nope --json` を実行したとき、標準出力が `ok` が `false`、`error.code` が `usage-error` の JSON 1つだけになり、終了コード 2 になる
- **CLI-013**: 設定ファイルがない状態で `config get username` を実行したとき、標準出力が空で、終了コード 1 になる
- **CLI-014**: 確認が必要な場面で、`--json` なしで端末から確認に `n` と答えたとき、終了コード 1 になり、標準エラーに `中止しました` が出る
- **CLI-015**: `validate --json` に存在しないパス、または `script.yaml` のないフォルダを渡したとき、終了コード 2 になり、標準出力が `ok` が `false`、`error.code` が `target-not-found` の JSON 1つだけになる
- **CLI-016**: `config set voicevoxUrl http://127.0.0.1:50999` のあと `config get voicevoxUrl` を実行したとき、`http://127.0.0.1:50999` を出し、終了コード 0 になる
- **CLI-017**: `render --json` に存在しないパス、または `script.yaml` のないフォルダを渡したとき、終了コード 2 になり、標準出力が `ok` が `false`、`error.code` が `target-not-found` の JSON 1つだけになる
- **CLI-019**: `banger2movie generate` を実行したとき、知らないコマンドとして標準エラーに誤りを出し、終了コード 2 になる
- **CLI-021**: `config set geminiModel m-config` のあと `config get geminiModel` を実行したとき、`m-config` を出し、終了コード 0 になる。`config set geminiApiKey x` を実行したとき、終了コード 2、`error.code`（`--json` 付き）が `unknown-config-key` になり、設定ファイルは変わらない
- **CLI-022**: `banger2movie --help` を実行したとき、「コマンドの一覧」の表の各コマンド名（`fetch`・`validate`・`render`・`skill`・`config`）を含み、`upload`・`generate` を含まない使い方を出し、終了コード 0 になる
- **CLI-023**: `banger2movie upload out/w` を実行したとき、知らないコマンドとして標準エラーに `不明なコマンド: upload` を含む誤りを出し、終了コード 2 になる。`banger2movie upload out/w --json` を実行したとき、標準出力が `ok` が `false`、`error.code` が `usage-error` の JSON 1つだけになり、終了コード 2 になる
- **CLI-024**: `config set irodoriUrl http://127.0.0.1:1` のあと `config get irodoriUrl` を実行したとき、`http://127.0.0.1:1` を出し、終了コード 0 になる。`config set irodoriApiKey x` と `config set irodoriModel x` を実行したとき、それぞれ終了コード 2、`error.code`（`--json` 付き）が `unknown-config-key` になり、設定ファイルは変わらない
- **CLI-025**: 長く待つ模した ffmpeg で `render --json` を始め、ffmpeg が起動したあとに `render` のプロセスだけへ SIGINT を送ったとき、終了コード 130 で終わり、標準出力が空である。SIGTERM を送ったときは、終了コード 143 で終わり、標準出力が空である
