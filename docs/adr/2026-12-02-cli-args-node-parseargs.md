---
status: accepted
domain: cli
summary: 引数の解釈は node:util の parseArgs と自前のコマンドの一覧で行い、コマンドは src/commands/ に1ファイルずつ置く
related: [docs/spec/cli.md, src/main.ts, src/commands/index.ts, src/commands/types.ts]
---

# 引数の解釈は node:util の parseArgs と自前のコマンドの一覧で行う

## 背景

cli.md は、使い方の誤りを終了コード 2 にし、`--json` のときは使い方の誤りも標準出力の JSON 1つ（`usage-error`）で返し、ほかには何も出さないと決めている（CLI-003・CLI-012）。誤りや使い方は日本語で出す。後続の Issue（fetch・validate など）は、自分のコマンドのファイルだけを置き換えて本体を足せるようにしたい。

## 決定

- 引数の解釈は Node.js 組み込みの `node:util` の `parseArgs`（`strict: true`）で行い、依存を足さない。
- コマンドは `src/commands/<名前>.ts` に `Command`（`src/commands/types.ts`）として1ファイルずつ置き、`src/commands/index.ts` の一覧に並べる。名前・説明・使い方・オプション・選べる値・位置引数の数を宣言し、`run` が成功の JSON の中身を返すか `CliError` を投げる。
- `--json` と `--help` は全コマンドに共通で `src/main.ts` が付ける。`--json` は解釈の前に引数の並びから見つけ、使い方の誤りも JSON で返す。
- 出力・確認・設定は `src/output.ts`・`src/confirm.ts`・`src/config.ts` の共通の関数を使う。

## 却下した案

- **commander**: ヘルプと誤りの文言が英語で、終了の仕方（`process.exit`）と出力先を上書きする設定が多く要る。`--json` のときに標準出力を JSON 1つに保つには、ほぼすべての出口を差し替えることになる。
- **yargs**: 同じく文言と終了の扱いを差し替える量が多く、依存も大きい。
- **コマンドごとに自由に引数を読む**: `--help`・`--json`・使い方の誤りの扱いがコマンドごとにずれる。

## 影響

- CLI-001〜CLI-003・CLI-006・CLI-007・CLI-012、`src/main.ts`、`src/commands/`。
- 新しいコマンドは `src/commands/` に1ファイルを足し、`index.ts` の一覧に加える。サブコマンド（`skill install` など）は位置引数としてコマンドの中で分ける。
