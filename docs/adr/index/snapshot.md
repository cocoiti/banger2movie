# ADR の目次: snapshot

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-png-reader-pngjs](../2026-12-02-png-reader-pngjs.md) | 受け入れテストで PNG の大きさと色を読むには、devDependencies の pngjs 7 系を使う | docs/spec/snapshot.md, acceptance/helpers/png.ts, package.json |
| [2026-12-02-snapshot-fill-viewport-and-goto-api](../2026-12-02-snapshot-fill-viewport-and-goto-api.md) | 画像化は、資料のページの iframe#deck を 1920x1080 の画面いっぱいに広げ、資料本体の bang-root の goto(<ストップ>, "last") で各ストップへ動かして画面を撮り、言語はページの URL の ?lang= で資料本体に伝える | docs/spec/snapshot.md, docs/spec/fetch.md, src/fetch/snapshot.ts, src/fetch/page.ts, src/fetch/url.ts, acceptance/helpers/banger.ts |
