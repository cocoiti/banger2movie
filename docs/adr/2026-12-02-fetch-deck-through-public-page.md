---
status: accepted
domain: fetch
summary: 資料本体は、公開ページをヘッドレスブラウザで開き、ページの iframe に読み込まれた DOM から読む
related: [docs/spec/fetch.md, docs/spec/snapshot.md]
---

# 資料本体は公開ページをヘッドレスブラウザで開いて読む

## 背景

banger.page の資料のページ（`https://banger.page/<ユーザー名>/<スラッグ>`）は、資料本体を別の origin（`banger.bangerusercontent.com`）の `iframe#deck` で読み込む。その origin の URL を直接開くと、資料のページへ転送される（2026-12-02 時点）。つまり資料本体は、資料のページに埋め込まれて表示されることを前提に配信されている。

台本を作るには、ストップの順番・フレームのテキスト・スピーカーノート（`bang-notes`）が要る。画像化にもヘッドレスブラウザが要る（[snapshot.md](../spec/snapshot.md)）。

## 決定

資料のページを、ふつうの閲覧者と同じくヘッドレスブラウザで開き、`iframe#deck` に読み込まれた資料本体の DOM を `source/deck.html` に保存する。テキストとノートは、保存した HTML から読む。取得は1件ずつ行い、同じ版はキャッシュを使う。

## 却下した案

- **資料本体の origin を HTTP で直接取る**: 埋め込まれていない要求は転送される。取るには、ブラウザが iframe を読むときの要求のヘッダーをまねることになり、配信元の意図を回避する形になるため採らない。
- **資料のページの PDF（`/<ユーザー名>/<スラッグ>.pdf`）を使う**: ストップごとの画像とテキストは取れるが、スピーカーノートが入らない。台本の材料として、ノートは最も役に立つため採らない。
- **banger.page の API**: 資料本体を返す公開の API は見当たらない（2026-12-02 時点）。できたら置き換えを考える。

## 影響

- `fetch` には Chrome か Chromium が要る（`SNAP-006`）。
- テストでは、資料本体を別の origin の iframe で読み込む模したページを使う（[operations.md](../spec/operations.md) の「外のサービスの差し替え」）。
- banger.page のページの作りが変わると取得が壊れる。`deck-not-found`（`FETCH-016`）などの誤りとして表に出る。
