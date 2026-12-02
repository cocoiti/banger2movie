---
status: accepted
domain: cross
summary: 手元の資料から作った動画は、upload が source-local で止め、人が script.yaml の source.url を公開後の URL に直して render をやり直す。upload に --url を足さず、upload は script.yaml・description.txt を書き換えない。2026-12-02-fetch-local-deck-folder の影響にあった「上げる前に --url で入れ直す」の方針だけを変え、その決定（手元の資料の受け取り方）は有効のまま
related: [docs/spec/upload.md, docs/spec/fetch.md, docs/spec/video.md, docs/spec/snapshot.md, src/commands/upload.ts, src/video/description.ts]
---

# 手元の資料の URL は人が script.yaml で直し、render をやり直してから upload する

## 背景

[2026-12-02-fetch-local-deck-folder](2026-12-02-fetch-local-deck-folder.md) は、未公開の資料を手元のフォルダとして `fetch` に渡し、`source.url` を `local:<パス>` にすると決め、影響に「上げる前に `--url` で公開後の URL を入れ直す」と書いた。入れ直す道具と、`description.txt` の `元の資料:` の行（`local:` のときは書かない。VIDEO-019）をどうするかは決めていなかった（#11）。`upload` は YouTube に書き込む、戻しにくい操作で、上げる動画は人が手元で確かめたものでなければならない。

## 決定

- `upload` は `source.url` が `local:` で始まるとき、YouTube にアクセスせずに `source-local`（終了コード 1）で止め、資料を公開して `script.yaml` の `source.url` を直し、`render` をやり直すよう促す。`upload` に `--url` を足さない。
- `upload` は `script.yaml` も `description.txt` も書き換えない。直した `script.yaml` は `video.mp4` より新しくなるので、`render` をやり直すまでは `video-outdated` で止まる。`render` をやり直すと `description.txt` に `元の資料: <公開後の URL>` の行が入る。
- この ADR が変えるのは、[2026-12-02-fetch-local-deck-folder](2026-12-02-fetch-local-deck-folder.md) の「影響」にあった「上げる前に `--url` で公開後の URL を入れ直す」の方針だけである。手元の資料の受け取り方（127.0.0.1 で配る、入口の HTML を直接開く、`contentHash` でキャッシュする、CLI は banger.page の認証を持たない）は同 ADR の決定のとおりで、同 ADR は `accepted` のまま置き換えない。

## 却下した案

- **`upload <dir> --url <URL>` で `script.yaml` の `source.url` を書き換える**: `upload` が台本を書き換えると、`video-outdated` の判定（台本が動画より新しい）と食い違い、書き換えた直後の自分の変更で止まるか、例外を設けて判定を弱めることになる。上げる直前に人が確かめた説明欄と違う文章を作ることにもなる。
- **`upload --url` で `description.txt` だけに `元の資料:` の行を足して上げる**: 人が手元で確かめていない説明欄が YouTube に出る。`description.txt` を書くのは `render` だけ、という境界が崩れる。
- **`local:` のまま上げ、`元の資料:` の行なしで公開する**: 資料の出典が説明欄から消え、あとで直すには YouTube 側の編集が要る。

## 影響

- `UPLOAD-014`（`source-local`）、`UPLOAD-002`（`video-outdated`）、`VIDEO-019`、`FETCH-025`〜`FETCH-034`、`SNAP-011`、`SCRIPT-013`、`SKILL-015`。
- `src/commands/upload.ts` の前提の確認。`fetch --url <公開予定の URL>` で取得すれば、公開後に直す手間はない（[fetch.md](../spec/fetch.md)）。
