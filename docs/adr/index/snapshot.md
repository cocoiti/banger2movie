# ADR の目次: snapshot

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-png-reader-pngjs](../2026-12-02-png-reader-pngjs.md) | 受け入れテストで PNG の大きさと色を読むには、devDependencies の pngjs 7 系を使う | docs/spec/snapshot.md, acceptance/helpers/png.ts, package.json |
| [2026-12-02-snapshot-fill-viewport-and-goto-api](../2026-12-02-snapshot-fill-viewport-and-goto-api.md) | 画像化は、資料のページの iframe#deck を 1920x1080 の画面いっぱいに広げ、資料本体の bang-root の goto(<ストップ>, "last") で各ストップへ動かして画面を撮り、言語はページの URL の ?lang= で資料本体に伝える | docs/spec/snapshot.md, docs/spec/fetch.md, src/fetch/snapshot.ts, src/fetch/page.ts, src/fetch/url.ts, acceptance/helpers/banger.ts |
| [2026-12-08-chrome-sandbox-kept-on](../2026-12-08-chrome-sandbox-kept-on.md) | ブラウザはサンドボックスを切らずに起動し（--no-sandbox を既定にせず、失敗しても付け直さず、切るための設定や環境変数も持たない）、起動できないときは browser-failed の案内で別の Chrome や環境へ導く。Ubuntu の入れ方の案内は Google Chrome の .deb にする | docs/spec/snapshot.md, src/fetch/page.ts, src/fetch/chrome.ts, src/commands/fetch.ts |
