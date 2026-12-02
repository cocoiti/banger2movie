# ADR の目次: fetch

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-fetch-deck-through-public-page](../2026-12-02-fetch-deck-through-public-page.md) | 資料本体は、公開ページをヘッドレスブラウザで開き、ページの iframe に読み込まれた DOM から読む | docs/spec/fetch.md, docs/spec/snapshot.md |
| [2026-12-02-headless-browser-puppeteer-core](../2026-12-02-headless-browser-puppeteer-core.md) | ヘッドレスブラウザの操作には puppeteer-core 24 系を使い、ブラウザ本体は同梱せずシステムの Chrome か Chromium を CDP で動かす | docs/spec/fetch.md, docs/spec/snapshot.md, src/fetch/page.ts, src/fetch/chrome.ts, package.json |
| [2026-12-02-html-parser-parse5](../2026-12-02-html-parser-parse5.md) | 保存した資料本体の HTML をブラウザなしで読むパーサーには parse5 を使い、木を自前でたどってテキストを取り出す | docs/spec/fetch.md, src/fetch/deck-text.ts, src/fetch/page.ts, package.json |
