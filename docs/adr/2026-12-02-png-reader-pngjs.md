---
status: accepted
domain: snapshot
summary: 受け入れテストで PNG の大きさと色を読むには、devDependencies の pngjs 7 系を使う
related: [docs/spec/snapshot.md, acceptance/helpers/png.ts, package.json]
---

# 受け入れテストで PNG を読むには pngjs を使う

## 背景

スライドの画像の受け入れ条件（`SNAP-001`〜`SNAP-004`）は、画像が 1920x1080 の PNG であることと、画素の色（中心の色・ある色があるか）を確かめる。製品のコードは PNG を書くだけで（puppeteer のスクリーンショット）、読むのはテストだけ。CI は Node.js 20 の `ubuntu-latest` で動く。

## 決定

- テスト用に `pngjs`（`^7.0.0`）と型の `@types/pngjs` を devDependencies に入れる。`PNG.sync.read` で RGBA の画素を読む。
- 読み方は `acceptance/helpers/png.ts` にまとめ、テストはそこから使う。製品のコード（`dependencies`）には入れない。

## 却下した案

- `sharp`: ネイティブのバイナリ（libvips）を落としてくるため、CI と開発の環境で入れる手間と大きさが要る。画素を読むだけには重い。
- `jimp`: 画像の編集の機能まで持ち、依存が大きい。
- `node:zlib` で自前に PNG を読む: フィルターやインターレース、色の形式の扱いを書いて確かめる手間がテストの目的に見合わない。
- ブラウザで画像を読み込んで canvas から画素を読む: テストがブラウザに依存し、遅くなる。

## 影響

- `package.json` の devDependencies、`acceptance/helpers/png.ts`。
