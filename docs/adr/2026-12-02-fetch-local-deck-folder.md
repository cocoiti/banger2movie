---
status: superseded
superseded_by: 2026-12-02-upload-local-source-url
domain: fetch
summary: まだ公開していない資料は手元の資料のフォルダとして fetch に渡し、CLI が 127.0.0.1 で配って入口の HTML を直接開き、ビューポートそのものを撮る。CLI は banger.page の認証を持たない
related: [docs/spec/fetch.md, docs/spec/snapshot.md, docs/spec/skill.md, src/fetch/local.ts, src/fetch/page.ts, src/fetch/snapshot.ts, src/commands/fetch.ts]
---

# 未公開の資料は手元のフォルダとして受け取り、CLI は banger.page の認証を持たない

## 背景

`fetch` は公開ページを開いて資料本体を読む（[2026-12-02-fetch-deck-through-public-page](2026-12-02-fetch-deck-through-public-page.md)）。公開前に動画を確かめたい、という要望がある（#19）。banger.page の MCP の `get` で取れるのは一度 publish した自分の資料だけで、一度も上げていない資料は取れない（2026-12-02、portfolio-manager が確認）。手元の banger の資料は `index.html` のあるフォルダで、ランタイムやフォントを CDN から読む（例 `@bangerpage/core@0.4.0`）。

## 決定

- 未公開の資料は、手元の資料のフォルダ（または `.html` のファイル）を `banger2movie fetch <パス>` に渡して受け取る。CLI は banger.page の認証を持たず、手元の資料では banger.page に要求を送らない。上げてあるが公開していない資料は、エージェントが MCP の `get`（`include_html: true`）で取って手元のフォルダに書き、`fetch` に渡す（[skill.md](../spec/skill.md)）。
- 資料のフォルダは `127.0.0.1` の空いているポートで、読み取りだけの HTTP で配る。`file://` では開かない。フォルダの外とドットで始まる名前には 404 を返し、`fetch` が終わる前に必ず閉じる。
- 入口の HTML を直接開く。iframe がないので、資料本体はページそのもので、1920x1080 のビューポートそのものを撮る（iframe を広げる CSS は使わない）。各ストップへは公開ページと同じく `bang-root.goto(<ストップ>, "last")` で動かす。
- 版の代わりに、配る範囲のファイルの相対パスと内容から求めた `contentHash` でキャッシュを判定する。`source.version` は `0`、`source.local` は `true`。

## 却下した案

- **CLI に banger.page の OAuth を持たせ、MCP や API で取る**: 認証情報とトークンの保管・更新を CLI が抱え、外との境界が広がる。しかも一度も上げていない資料は取れない。MCP はスキルを入れたエージェントが使えるので、CLI は手元のフォルダだけを受け取れば足りる。
- **`banger snap`（banger の CLI）に画像化を任せる**: 別の CLI と Node の環境が要り、ストップごとのテキストとノートの取り出しと同じ回で描く決まり（[snapshot.md](../spec/snapshot.md)）から外れる。公開ページと手元の資料で画像化の経路が2つになる。
- **`file://` で入口を開く**: ES モジュールや `fetch()` で読むファイルがブラウザの制限で読めず、フォルダの外のファイルも開けてしまう。

## 影響

- `FETCH-025`〜`FETCH-034`、`SNAP-011`、`SCRIPT-013`、`VIDEO-019`、`SKILL-015`。
- 手元のパスは `source.url`（`local:<パス>`）にだけ入り、`description.txt` には書かない。上げる前に `--url` で公開後の URL を入れ直す。
- 資料が CDN から読むランタイムはブラウザがふつうに読むので、手元の確認ではネットワークが要る。受け入れテストの手元の資料はランタイムを外から読まない。
