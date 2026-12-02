---
status: accepted
domain: fetch
summary: 保存した資料本体の HTML をブラウザなしで読むパーサーには parse5 を使い、木を自前でたどってテキストを取り出す
related: [docs/spec/fetch.md, src/fetch/deck-text.ts, src/fetch/page.ts, package.json]
---

# 資料本体の HTML は parse5 で読む

## 背景

ストップごとのテキストとノートは、保存した `source/deck.html` からブラウザを使わずに取り出す（fetch.md の「ストップごとのテキスト」）。`bang-frame`・`bang-stop`・`bang-notes` などのカスタム要素を、ブラウザと同じ解釈で木にする必要がある。取り出し方は SPEC に細かく決まっている（子の `bang-frame` と `bang-notes` を除く、ブロック要素の区切りを改行1つにする、`lang` で絞る）。版の指定のない URL で資料のページの HTML を HTTP で読み、`iframe#deck` の `src` を見るのにも使う。

## 決定

- HTML の解析は `parse5`（8 系）だけを使う。`parse()` で木にし、要素の木を自前の関数でたどる。
- セレクターのライブラリは足さない。

## 却下した案

- **cheerio**: jQuery 風のセレクターで書けるが、取り出しは「子の `bang-frame` の中を飛ばす」「`lang` の違う部分木を飛ばす」「ブロック要素で改行を入れる」と木をたどる処理そのもので、`.text()` は使えない。内部で parse5 と htmlparser2 などを引き込み、依存が増えるだけになる。
- **ブラウザの DOM で取り出す**: SPEC はブラウザを使わずに HTML から読むと決めている。保存したファイルから同じ結果を作り直せることを優先する。
- **正規表現で読む**: 入れ子の `bang-frame` や閉じタグの省略を正しく扱えない。

## 影響

- `src/fetch/deck-text.ts`・`src/fetch/page.ts`（`deckSrcFromHtml`）。
- 対象の ID: `FETCH-007`・`FETCH-008`・`FETCH-009`・`FETCH-022`・`SCRIPT-002`。
