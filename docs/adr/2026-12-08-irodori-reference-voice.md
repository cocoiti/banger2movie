---
status: accepted
domain: tts
summary: Irodori-TTS の参照音声は、作業フォルダの中のファイルを POST /v1/audio/voices でサーバに登録して渡し、ID（banger2movie-<中身の SHA-256 の先頭 16 文字>）と音声のキーの欄を中身のハッシュで決める。許可は CLI では確かめず、知らせる行と SKILL の決まりで人に確かめさせる
related: [docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, docs/spec/operations.md, src/tts/irodori.ts, src/tts/engine.ts, src/script.ts, src/commands/render.ts, skill/SKILL.md]
---

# Irodori-TTS の参照音声は、作業フォルダのファイルをサーバに登録し、中身のハッシュで ID とキーを決める

## 背景

Irodori-TTS は、声の説明（文）のほかに、手本の音声（参照音声）で声を決められる（Issue #57）。2026-12-08-irodori-tts-engine は `voice` を常に `"none"` で送り、音声のキーに参照音声の欄（`""`）を先に用意していた。この ADR はそれに足すもので、参照音声がないときの本文とキーは変えない（置き換えない）。公式のサーバは `POST /v1/audio/voices`（multipart の `voice_id` と `file`）で声を登録でき、合成の `voice` にその ID を渡す。サーバ側のパスを渡す `irodori.ref_wav` もある。参照音声は人の声を真似られるので、本人の許可がある声だけに限る必要があるが、CLI は許可の有無を知る手段を持たない。

## 決定

- **アップロードで渡す**: `voice.reference` のファイルの中身を `POST /v1/audio/voices` で登録し、合成の `voice` に ID を入れる。`irodori.voice_caption` は送らない（`voice.voiceCaption` とは併せて書けない）。ファイル名は `reference<小文字の拡張子>` にし、元の名前とフォルダの名前は送らない。
- **ID は中身のハッシュ**: `banger2movie-<中身の SHA-256 の16進の先頭 16 文字>`。同じファイルは同じ ID になる。接頭辞 `banger2movie-` で、人が手でサーバに置いた声とぶつからないようにする。
- **パスは作業フォルダの中に限る**: `slides[].image` と同じく、`script.yaml` からの相対パスだけ。絶対パスと `..` で外に出るパスは `validate` の誤り。拡張子と大きさ（1 バイト〜20MB）も `validate` で確かめる。
- **キーは中身のハッシュ**: キーの参照音声の欄に中身の SHA-256（64 桁）を入れ、声の説明は `""`。ファイルは1回の `render` で1回だけ読み、キーと登録に同じ中身を使う。
- **登録は合成が要るときに1回だけ**: `/health` のあと、最初の合成の前。再試行は 503 だけ（合成と同じ待ち）。409 を含むほかの誤りは `tts-failed` で止め、`PUT`・`DELETE` は送らない。
- **知らせる行を出す**: 登録の直前に、標準エラーに `参照音声を使います: <パス>。本人の許可がある声だけを使ってください` を1行（`--json` でも）。
- **SKILL で人の確認と本人の許可を求める**: エージェントは、人がファイルを指定し、本人の許可があると答えたときだけ `voice.reference` を書く。確かめられなければ `voice.voiceCaption` で代える。

## 却下した案

1. `irodori.ref_wav` でサーバ側のパスを渡す: CLI とサーバが同じファイルシステムを見ている前提になり、手元のパスをサーバに送る。中身が変わってもキーに表せない。
2. 絶対パスや作業フォルダの外のパスを認める: 作業フォルダを持ち運べなくなり、手元のフォルダの構成が `script.yaml` に残る。エージェントが任意の場所の音声をサーバに送れてしまう。
3. ファイル名をキーや ID にする: 名前を変えただけで作り直し、中身を差し替えても作り直さない。名前（人の名前を含みうる）がサーバに残る。
4. 合成のたびに毎回上げる: スライドの数だけ最大 20MB を送り、サーバの声が増え続ける。
5. 使い終わったら `DELETE` で消す: 途中で失敗すると残るうえ、同じ ID を並行する `render` や人が使っていると壊す。CLI がサーバの声を消す権限を持つことになる。
6. CLI で許可を確かめる（確認の問い・`--yes`・同意のフラグ）: CLI は許可の有無を検証できず、形だけの同意になる。エージェントがフラグを付ければ通ってしまうので、人に確かめる決まりは SKILL に置く。

## 影響

- TTS-061〜TTS-064、SCRIPT-017、SKILL-020。TTS-053・TTS-057（参照音声なしの `voice` とキー）は変わらない。`src/tts/irodori.ts`（`readIrodoriReference`・`registerReference`）、`src/tts/engine.ts`（`readVoiceReference`）、`src/script.ts`、`src/commands/render.ts`、`skill/SKILL.md`。
- 登録した声はサーバの `voices/` に残る。消すのは人が行う。同じ ID がすでにあるときにサーバが 409 を返すなら、その `render` は止まる（本物のサーバの振る舞いは、人がマージのあとで確かめる。違えば別の Issue で直す）。
- 参照音声を足す・外す・中身を変えると、すべてのスライドを作り直す。すべてキャッシュにあるときも、キーを求めるためにファイルは読む（サーバにはつながない）。
