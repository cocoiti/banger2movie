---
status: superseded
superseded_by: 2026-12-08-irodori-first-slide-reference-default
domain: tts
summary: Irodori-TTS で voice.firstSlideAsReference が true のとき、基準のスライド（skip でない最初のスライド）の音声を POST /v1/audio/voices で登録し、残りのスライドをその声で合成する（既定は false）。irodori.seed の固定（voice.seed、既定 42、0〜2147483647）とキーの並び、undici・待ち・通信の失敗の分け方は引き継ぐ
related: [docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, src/tts/irodori.ts, src/tts/engine.ts, src/tts/audio.ts, src/script.ts, src/commands/render.ts, src/fetch/draft.ts, skill/SKILL.md, README.md]
---

# Irodori-TTS で 1 枚目の音声を参照音声に登録して残りを合成できるようにし、シードの固定は残す

## 背景

2026-12-08-irodori-seed-fixed は `irodori.seed` を常に送ると決め、測った結果が目安に届かなければ、同 ADR で却下した (a) 最初のスライドの音声を参照音声にする案か (e) `continuation_wav` の案を新しい Issue にするとしていた。シードを送るようにしたあと、本物のサーバで同じ資料の 7 枚を `render` し直して測った（2026-12-08、Issue #76）。スライドごとの基本周波数（F0）の中央値は 199・192・218・231・267・197・233 Hz で、差は 75 Hz（シードを送る前は 72 Hz、目安は 36 Hz 以内）。届かなかった。ただしこの測り方は粗い（どのスライドも p90 が上限の 499 Hz に張り付き、オクターブの取り違えがある）。一次の資料で確かめたこと（2026-12-08、Aratako/Irodori-TTS-Server a469e35 の README と `src/irodori_openai_tts/app.py`）:

- `irodori.continuation_wav`・`original_text`・`continuation_latent` は、どれもサーバのプロセスから見えるファイルのパスで渡す（送る手はない）。続きの要求は長い台本を分けない。README は文の続きを自然にする機能として書き、話者を引き継ぐとは書いていない。
- `POST /v1/audio/voices` は、同じ ID があると 409 を返す。

確かめられていないこと: 合成した音声を参照音声にしたとき、声がどこまでそろうか。

## 決定

- **(a) を採る**: `script.yaml` に `voice.firstSlideAsReference`（真偽値、任意、既定 `false`、`irodori` だけ、`true` は `voice.reference` と併せて書けない）を足す。`true` のとき、基準のスライドをいつもの要求（`voice: "none"`・声の説明）で合成し、その `audio/<番号>.wav` を参照音声と同じ形（ID は中身の SHA-256 の先頭 16 文字、ファイル名 `reference.wav`、409 は成功、`PUT`・`DELETE` なし）で、残りのスライドの最初の合成の前に 1 回だけ登録する。残りのスライドは `voice` を登録した ID にし、`voice_caption` を送らない。基準のスライドは登録した声で作り直さない。
- **キー**: 基準のスライドのキーは `false` のときと同じ。残りのスライドは、声の説明が `""` で、参照音声の欄が基準の WAV の中身の SHA-256。並びは変えない。
- **既定は `false`**: 本物の比べの結果がまだ出ていない。登録した声がサーバに残る。既存の作業フォルダの音声が作り直しになる。
- **シードの固定は残す**（2026-12-08-irodori-seed-fixed から写す）: `irodori.seed` に `voice.seed`（0 以上 2147483647 以下の整数、省くと `42`）を JSON の整数で常に送り、1 回の `render` の全スライドで同じ値にする。キーの並びはエンジン・モデル・声の説明・話し方・参照音声の欄・速さ・シード・台本。`fetch` の下書きには `seed` も `firstSlideAsReference` も書かない。`num_steps` などは送らず、`X-Irodori-Seed` は読まない。
- **引き継ぐ決定**（2026-12-08-irodori-undici-timeout のまま）: サーバは別プロセスで人が立てる。URL の決め方と API キーを扱わないこと。503 だけを 5・10・20 秒で再試行する。返った WAV を加工しない。待ち（合成 600 秒・`/health` 30 秒・登録 60 秒）と `BANGER2MOVIE_IRODORI_TIMEOUT_MS`。Irodori の要求だけ `undici` 7 系で送り、`Agent` は 1 回の `render` に 1 つ。通信の失敗を `tts-timeout`・`tts-unavailable`・`tts-failed` に分ける。2026-12-08-irodori-reference-voice（許可を確かめるのは `voice.reference` のときだけ）は変えない。

## 却下した案

- (e) `irodori.continuation_wav`: サーバから見えるパスで渡すので、CLI とサーバが別のマシンだと使えない（`ref_wav` を却下したのと同じ）。前の台本が要り、順に合成するしかなく、1 枚だけ作り直せない。長い台本を分けられない。話者を引き継ぐとは書かれていない。
- 台本とは別の固定の文で基準の音声を作る: 合成が 1 回増え、同じ入力でも同じバイト列になる保証がないので ID が変わり続け、サーバの声が増える。1 枚目の音声は `audio/` に残るので ID が安定する。(a) が届かなければ検討する。
- 人が基準のスライドを番号で選ぶ: 範囲を絞り、最初のスライドに限る。
- 既定を `true` にする: 上の「既定は `false`」の理由。
- 基準のスライドも登録した声で作り直す: 合成が 1 回増え、キャッシュとの関係が複雑になる。
- CLI が話者の埋め込みを測る: Python・PyTorch と数百 MB のモデルが要り、「サーバは別のプロセス」の境界に反する。
- シードの渡し方の案（設定や環境変数で渡す、乱数を選んで `X-Irodori-Seed` を使い回す、全スライドを 1 要求で作る）: 2026-12-08-irodori-seed-fixed で却下したまま。

## 影響

- TTS-088〜TTS-100、SCRIPT-019・SCRIPT-020、SKILL-025。TTS-061〜TTS-065・TTS-079〜TTS-084 の意味は変えない。`src/tts/audio.ts`（`buildAudio` の計画と登録の順）、`src/tts/irodori.ts`（`useBaseAudio`）、`src/tts/engine.ts`（`restVoiceKeyParts`）、`src/script.ts`。
- `true` のとき、基準のスライドを直すと残りのスライドはすべて作り直しになる。`false` と `true` を切り替えると残りのスライドだけを作り直す。
- 声がそろうことは CI では確かめない。人がマージのあとに、docs/spec/tts.md の「本物の確認の手順」で確かめる。F0 の中央値の差（目安 36 Hz）は使わず、話者の埋め込み（SpeechBrain の ECAPA-TDNN）で (A) VOICEVOX・(B) シードだけ・(C) `firstSlideAsReference: true` を比べる。絶対のしきい値は決めない。
- (C) が (B) より明らかによい（埋め込みの最小が上がり、人の感想でもそろう）なら、既定を `true` に変える Issue を立てる。その Issue で、既存の作業フォルダの音声が 1 回作り直しになることと、登録した声がサーバに残ることの知らせ方を決める。
