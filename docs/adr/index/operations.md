# ADR の目次: operations

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-acceptance-tty-with-script-command](../2026-12-02-acceptance-tty-with-script-command.md) | 受け入れテストで標準入力を端末にするには、OS の script コマンドで擬似端末を作り、問いを見てから答えを送る。npm の依存は足さない | docs/spec/operations.md, docs/spec/cli.md, docs/spec/fetch.md, docs/spec/upload.md, acceptance/helpers/cli.ts |
| [2026-12-02-ci-actions-pinned-to-sha](../2026-12-02-ci-actions-pinned-to-sha.md) | CI で使う GitHub Actions は、コミットの SHA に固定して版のタグをコメントに残し、Dependabot の github-actions で週 1 に上げる | docs/spec/operations.md, .github/workflows/test.yml, .github/dependabot.yml |
| [2026-12-02-node-22-minimum](../2026-12-02-node-22-minimum.md) | 動かす Node.js の最低版を 22.12 にして CI を 22 と 24 の行列で流し、@types/node は最低版のメジャーに合わせ、Vitest 5 系・puppeteer-core 25 系に上げる。TypeScript 7 は typescript-eslint が対応するまで上げない。2026-12-02-test-runner-vitest と 2026-12-02-headless-browser-puppeteer-core を置き換える | docs/spec/operations.md, package.json, .github/workflows/test.yml, .github/dependabot.yml, vitest.config.ts, src/fetch/page.ts, src/fetch/chrome.ts |
