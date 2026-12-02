---
status: accepted
domain: snapshot
summary: 画像化は、資料のページの iframe#deck を 1920x1080 の画面いっぱいに広げ、資料本体の bang-root の goto(<ストップ>, "last") で各ストップへ動かして画面を撮り、言語はページの URL の ?lang= で資料本体に伝える
related: [docs/spec/snapshot.md, docs/spec/fetch.md, src/fetch/snapshot.ts, src/fetch/page.ts, src/fetch/url.ts, acceptance/helpers/banger.ts]
---

# iframe#deck を画面いっぱいに広げ、bang-root.goto で各ストップへ動かして撮る

## 背景

画像化は、`fetch` が資料のページを開いた同じ回に行い、ページを開き直さず、資料本体の origin も直接開かない（[2026-12-02-fetch-deck-through-public-page](2026-12-02-fetch-deck-through-public-page.md)）。2026-12-02 に実際の `https://banger.page/banger/intro`（ランタイム 0.1.0）で次を確かめた。

- プレーヤー（`/deck.js`）は、ページの URL の `#stop=<0からの番号>&step=<段階>` を読み込んだときに1回だけ読み、あとは `postMessage` の `goto`（`step` は整数だけ）で資料本体を動かす。
- 資料本体の `bang-root` は `goto(stop, step | "last")`・`getState()`・`getPath()` を持つ。`goto` はカメラの移動（約 0.6 秒）が終わると解決するが、今のストップと同じ所への `goto` は解決しないことがある。
- `iframe#deck` は 1920x1080 の画面で 830x466 に表示される。資料のページを `?lang=en` で開くと、`iframe#deck` の `src` に `?lang=en` が付き、資料本体はその言語で表示される（ブリッジ `host-v2.js` も `location.search` の `lang` を読む）。

## 決定

- 資料のページのビューポートを 1920x1080（ピクセル比 1）にし、ページに CSS を足して `iframe#deck` を `position: fixed; inset: 0` で画面いっぱいに広げ、ほかの要素は `visibility: hidden` で隠す。iframe は DOM の中で動かさない（動かすと資料本体が読み直される）。広げた iframe が (0, 0, 1920, 1080) にないときは `snapshot-failed` にする。
- 各ストップでは、資料本体の中で `bang-root.goto(<0からの番号>, "last")` を呼び、その完了と描画の更新2回を長くても 2 秒待ち、`getState().stop` が狙いのストップかを確かめ、フォントと画面に入る画像の読み込みを待ってから、ページの画面全体 (0, 0, 1920, 1080) を撮る。
- `--lang` を付けたときは、資料のページを `?lang=<言語>` を付けて開く。省略したときは付けない（資料の `languages` の最初になる）。
- 受け入れテストの模した資料本体には、同じ `goto`・`getState` を持つ小さな `bang-root` を置く。

## 却下した案

- プレーヤーの URL の `#stop=N` で動かす: 読み込みのときに1回しか読まれず、ストップごとにページを開き直すことになる。
- ページから `postMessage` の `goto` を送る: `step` に `"last"` を渡せず段階の数を別に知る必要があり、応答の `state` を待つ仕組みも要る。`bang-root` を直接呼ぶほうが短い。
- `iframe#deck` の要素を今の大きさのまま撮る: 830x466 で縦横の比も整数倍でもなく、1920x1080 にちょうど合わない。ピクセル比を上げても同じ。
- 資料本体の `?mode=export`（banger 自身の画像化の形）で iframe を読み直す: 資料本体を読み直すことになり、同じ回で描く決定に反する。
- 読み込んだあとに資料本体の中で言語を切り替える: ランタイム 0.1.0 に言語を切り替える API がなく、版によって違う。

## 影響

- `SNAP-001`〜`SNAP-004`・`SNAP-010`。`src/fetch/snapshot.ts`、`src/fetch/page.ts`、`src/fetch/url.ts` の `pageUrl`、`acceptance/helpers/banger.ts`。
- 複数の言語を持つ資料が `?lang=` で切り替わることは、公開の資料で確かめられていない（banger の CLI の `capture.ts` も `?lang=` で開いている）。違っていれば、画像の言語が `script.yaml` のテキストと食い違う形で表に出る。
- `bang-root` が `goto` を持たない資料（ランタイムを読み込まない資料）は描けず、`snapshot-failed` になる。
