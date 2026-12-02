# ADR の目次: cli

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-cli-args-node-parseargs](../2026-12-02-cli-args-node-parseargs.md) | 引数の解釈は node:util の parseArgs と自前のコマンドの一覧で行い、コマンドは src/commands/ に1ファイルずつ置く | docs/spec/cli.md, src/main.ts, src/commands/index.ts, src/commands/types.ts |
