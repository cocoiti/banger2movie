---
status: accepted
domain: tts
summary: Irodori-TTS の voice.firstSlideAsReference の既定を true にする（省いて voice.reference を書いたときは false で、誤りにしない。true を書いて voice.reference と併せるのは誤りのまま）。登録の順・キー・知らせる行・失敗のときの動き、irodori.seed の固定、undici・待ち・通信の失敗の分け方は引き継ぐ
related: [docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, src/script.ts, skill/SKILL.md, README.md, CHANGELOG.md]
---

# Irodori-TTS で 1 枚目の音声を参照音声にするのを既定にする

## 背景

2026-12-08-irodori-first-slide-reference は `voice.firstSlideAsReference` を足し、本物の比べの結果がまだないので既定を `false` にした。(C) が (B) より明らかによければ既定を `true` に変える Issue を立てる、としていた。シードの固定だけではそろわないことは同 ADR のとおり（同じ資料の 7 枚で、スライドごとの基本周波数の中央値の差が 75 Hz、シードを送る前は 72 Hz。2026-12-08、Issue #76。シードを送らないとサーバが要求ごとに乱数のシードを選ぶことは、Aratako/Irodori-TTS-Server a469e35 の README と `src/irodori_openai_tts/app.py` で 2026-12-08 に確かめた）。

本物の比べ（PMO の実測、2026-12-08、Issue #82。docs/spec/tts.md の「本物の確認の手順」）。条件: 話者の埋め込みは ECAPA（`speechbrain/spkrec-ecapa-voxceleb`）、speechbrain 1.1.2・torch 2.15.0・torchaudio 2.11.1、サーバは Aratako/Irodori-TTS-Server a469e35 を CPU の Docker、7 枚の資料、seed 42、voiceCaption・styleCaption は既定。値は cos 類似度。

| 条件 | 全体の平均との最小 | 全体の平均との平均 | 基準（1 枚目）との最小 |
|------|------|------|------|
| (A) VOICEVOX | 0.953 | 0.972 | 0.916 |
| (B) Irodori、seed だけ | 0.816 | 0.856 | 0.583 |
| (C) Irodori、`firstSlideAsReference: true` | 0.945 | 0.968 | 0.877 |
| 参考: Irodori、seed なし | 0.707 | 0.784 | 0.436 |

(C) は (A) にほぼ並び、(B) を大きく上回る。人が聞いた感想: Issue #82 は感想が届くまで着手しないとしていて、聞いたあとの人の決定として下の候補 1 が届いた（感想の言葉そのものは Issue に残っていない）。

**人間の決定**（2026-12-08、Issue #82 のコメント、portfolio-manager 経由）: 「人が決めること」は候補 1。既定を `true` に変える。

## 決定

- **既定を `true` にする**: `voice.engine` が `irodori` で `voice.firstSlideAsReference` を省いたとき、`voice` に `reference` のキーがなければ `true`、あれば `false`。キーがあるかで決める（値が誤りでも同じ）。判定は `src/script.ts` の 1 か所（`defaultFirstSlideAsReference`）で、`validate` と `render` はどちらも `validateScript` を通る。
- **省いて `voice.reference` を書いたときは誤りにしない**: その参照音声を使い、基準のスライドの音声は登録しない。`true` を書いて `voice.reference` と併せるのは、今のとおり誤り（場所は `voice.firstSlideAsReference`）。
- **既存の作業フォルダ**: 省いていて `voice.reference` もない作業フォルダは、キーが `false` のときと同じなので、次の `render` で残りのスライドだけが 1 回作り直しになる。知らせるのは、いつもの登録の行と CHANGELOG・README だけ。
- **エージェントの決まりの向きを逆にする**: 人が頼んでいないのに `voice.firstSlideAsReference` を書かない（`true` にも `false` にもしない）。`irodori` を選ぶ前に、1 枚目の音声がサーバに登録されて残ることを伝える。
- **引き継ぐ決定**（2026-12-08-irodori-first-slide-reference のまま）: 基準のスライドの決め方、登録の順と形（ID は中身の SHA-256 の先頭 16 文字、409 は成功）、キーの並び、知らせる行、登録に失敗したときの動き、`fetch` の下書きに書かないこと、`irodori.seed` の固定（`voice.seed`、既定 `42`）、`undici`・待ち・通信の失敗の分け方。却下した案（`continuation_wav`、固定の文で基準を作る、基準を番号で選ぶ、基準も作り直す、CLI が埋め込みを測る）も却下のまま。

## 却下した案

- 省いて `voice.reference` を書いたとき、既定の `true` と併せた誤りにする: `voice.reference` だけを書いた既存の `script.yaml` が `validate` で失敗する。
- 既存の作業フォルダの初回の作り直しだけを知らせる新しい標準エラーの行: 初回の判定に記録の印が要り、キーだけで決めるキャッシュの決まりを崩す。既存の登録の行で足りる。
- `fetch` が `firstSlideAsReference: true` を書く: 既定なので要らず、書くと既定の変更に追随できない。
- リポジトリに測るスクリプトや Python の依存を足す: サーバは別プロセスという境界と、CI で本物の Irodori を呼ばない決まりに反する。手順は SPEC の文書にとどめる。
- 手順の例の読み込みを torchcodec に変える: 依存が増え、ffmpeg の共有ライブラリの版に寄る。speechbrain と一緒に入る soundfile で読む。

## 影響

- TTS-101〜TTS-109、SCRIPT-021、SKILL-026。退役: TTS-053・TTS-081・TTS-082・TTS-083・TTS-091・TTS-095・SKILL-025（docs/spec/README.md）。TTS-088〜TTS-100・SCRIPT-019・SCRIPT-020 の意味は変えない。
- `irodori` を使うと、何も書かなくても 1 枚目の音声がサーバに登録されて残る。`voice.firstSlideAsReference: false` で前の振る舞いに戻せる。
- 既定のとき、1 枚目を直すと 2 枚目以降がすべて作り直しになる。
