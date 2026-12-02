# ADR の目次: operations

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-acceptance-tty-with-script-command](../2026-12-02-acceptance-tty-with-script-command.md) | 受け入れテストで標準入力を端末にするには、OS の script コマンドで擬似端末を作り、問いを見てから答えを送る。npm の依存は足さない | docs/spec/operations.md, docs/spec/cli.md, docs/spec/fetch.md, docs/spec/upload.md, acceptance/helpers/cli.ts |
| [2026-12-02-ci-actions-pinned-to-sha](../2026-12-02-ci-actions-pinned-to-sha.md) | CI で使う GitHub Actions は、コミットの SHA に固定して版のタグをコメントに残し、Dependabot の github-actions で週 1 に上げる | docs/spec/operations.md, .github/workflows/test.yml, .github/dependabot.yml |
| [2026-12-02-test-runner-vitest](../2026-12-02-test-runner-vitest.md) | 単体テストと受け入れテストは Vitest 3 系で書き、受け入れテストの名前はソースの文字列から集めて確かめる | docs/spec/operations.md, package.json, vitest.config.ts, acceptance/helpers/test-names.ts |
