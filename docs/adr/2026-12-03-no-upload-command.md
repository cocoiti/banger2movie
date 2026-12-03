---
status: accepted
domain: cross
summary: YouTube へは人がブラウザ（YouTube Studio）で上げ、CLI とエージェントは上げない。upload コマンドと YouTube 連携（YouTube Data API・OAuth・トークン）を消す。2026-12-02-upload-oauth-loopback-pkce と 2026-12-02-upload-local-source-url を置き換える（手元の資料の受け取り方と、上げる前に source.url を直して render をやり直す手順は引き継ぐ）
related: [docs/spec/README.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/skill.md, docs/spec/fetch.md, docs/spec/operations.md, docs/design/concept.md, README.md, skill/SKILL.md, src/commands/index.ts, src/commands/render.ts]
---

# YouTube へは人が YouTube Studio で上げ、upload コマンドと YouTube 連携を持たない

## 背景

人間の決定（2026-12-03、#52）で、YouTube へは人がブラウザの YouTube Studio で上げ、CLI とエージェントは上げないことにした。`upload` は使う人に Google Cloud のプロジェクト・OAuth のクライアント・API の割り当て（quota）の準備を求め、審査前のプロジェクトから上げた動画は非公開に固定されるため、結局 YouTube Studio で公開範囲を変える手間が残っていた。YouTube への書き込みは戻しにくく、上げる前に人が動画を確かめる決まりもあった。

## 決定

- `upload` コマンドと YouTube との連携（YouTube Data API、OAuth の認可、`youtube-client.json`・`youtube-token.json`、`authorization-required`、`BANGER2MOVIE_YOUTUBE_API_URL`・`BANGER2MOVIE_GOOGLE_OAUTH_URL`・`BANGER2MOVIE_NO_BROWSER`）を消す。`banger2movie upload` は知らないコマンド（終了コード 2、`usage-error`）になる。
- `render` は `video.mp4` と `description.txt` を作るところまでにし、終わりに「動画を確かめてから YouTube Studio で上げてください」と案内する。人が動画を確かめ、YouTube Studio で上げ、`description.txt` を説明欄に貼り、まず `Private` か `Unlisted` で確かめてから `Public` にする。手順は README に書く。スキルのエージェントは動画のパスを人に示すまでで、上げない。
- [2026-12-02-upload-oauth-loopback-pkce](2026-12-02-upload-oauth-loopback-pkce.md) と [2026-12-02-upload-local-source-url](2026-12-02-upload-local-source-url.md) を置き換える。引き継ぐもの:
  - 手元の資料の受け取り方（[2026-12-02-fetch-local-deck-folder](2026-12-02-fetch-local-deck-folder.md) の決定。127.0.0.1 で配る、入口の HTML を直接開く、`contentHash` でキャッシュする、CLI は banger.page の認証を持たない）。
  - 手元の資料から作った動画は、人が上げる前に資料を公開し、`script.yaml` の `source.url` を公開後の URL に直して `render` をやり直す（`description.txt` に `元の資料:` の行を入れるため）。CLI に `source.url` を書き換える道具は足さず、`description.txt` を書くのは `render` だけのままにする。止める役の `upload`（`source-local`）がなくなるので、この手順は README とスキルで人とエージェントに伝える。
- 依存は増減しない（OAuth も YouTube の API も Node の標準の機能だけで書いていた）。

## 却下した案

- **`upload` を残し、既定を使わない（隠す）**: 使われない YouTube 連携の保守（API・OAuth の仕様の変化、秘密の扱い）が残り、SPEC・テストも残る。
- **`upload` を YouTube Studio を開くだけのコマンドにする**: ブラウザで開く URL を覚えるだけの価値しかなく、ブラウザを開く仕組みとそのテストの模し方（`open`・`xdg-open`）が残る。
- **`render` が `local:` のとき失敗にする**: 公開前の資料で動画を作って確かめる流れ（FETCH-025〜034）を壊す。説明欄の行が欠けることを案内で伝えれば足りる。

## 影響

- `CLI-022`・`CLI-023`・`VIDEO-022`・`VIDEO-023`・`SKILL-010`・`SKILL-016`〜`SKILL-018`。退役した ID（接頭辞 `UPLOAD`・`CLI-018`・`CLI-020`・`OPS-008`・`VIDEO-017`・`SKILL-007`・`SKILL-014`・`SKILL-015`）は再利用しない（docs/spec/README.md の「退役した ID」）。
- `src/upload/`・`src/commands/upload.ts` と、その受け入れテスト・模したサーバーを消した。`src/commands/render.ts` の案内、`skill/SKILL.md`、`README.md`、`docs/design/concept.md` を直した。
