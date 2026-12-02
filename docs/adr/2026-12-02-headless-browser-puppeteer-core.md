---
status: superseded
superseded_by: 2026-12-02-node-22-minimum
domain: fetch
summary: ヘッドレスブラウザの操作には puppeteer-core 24 系を使い、ブラウザ本体は同梱せずシステムの Chrome か Chromium を CDP で動かす
related: [docs/spec/fetch.md, docs/spec/snapshot.md, src/fetch/page.ts, src/fetch/chrome.ts, package.json]
---

# ヘッドレスブラウザの操作には puppeteer-core を使う

## 背景

`fetch` は資料のページをヘッドレスブラウザで開き、別の origin の `iframe#deck` に読み込まれた資料本体の DOM を読む（[2026-12-02-fetch-deck-through-public-page](2026-12-02-fetch-deck-through-public-page.md)）。続く画像化（snapshot.md、#5）も同じ回のブラウザで 1920x1080 の PNG を描く。ブラウザ本体は同梱せず、システムの Chrome か Chromium を探して使う（snapshot.md の探索の順、`CHROME_PATH`）。`package.json` の `engines` は `node >=20` で、CI は Node.js 20 の `ubuntu-latest` で動く。

## 決定

- 操作のライブラリは `puppeteer-core` の 24 系（`^24.43.1`）にする。`puppeteer.launch({ executablePath })` に探したブラウザのパスを渡し、ダウンロードや同梱はしない。
- 別の origin の iframe は `ElementHandle.contentFrame()` で `Frame` を得て、その中で `bang-root` を待ち、`documentElement.outerHTML` を読む。

## 却下した案

- **playwright-core**: `executablePath` でシステムの Chrome を使えるが、Firefox・WebKit を含む多ブラウザ向けの作りで、使うのは Chromium だけ。iframe の扱いや画面の保存は puppeteer-core でも同じくでき、依存が重い方を選ぶ理由がない。
- **puppeteer（core でないもの）**: 入れるときに Chrome for Testing をダウンロードする。ブラウザを同梱しない決まり（snapshot.md）に反する。
- **puppeteer-core 25 系**: `engines` が `node >=22.12` で、Node.js 20 の CI と `engines` に合わない。Node.js 20 を外すときに上げる。
- **CDP を直接話す（chrome-remote-interface など）**: 別の origin の iframe（OOPIF）の扱い、待ち合わせ、画面の保存を自前で書くことになる。

## 影響

- `src/fetch/page.ts`・`src/fetch/chrome.ts`。#5 の画像化も同じ `Browser` を使う。
- 対象の ID: `FETCH-003`・`FETCH-005`・`FETCH-016`・`FETCH-023`・`SNAP-006`・`SNAP-009`。
- Chrome の版が上がって CDP が変わると壊れうる。puppeteer-core の 24 系の更新で追う。
