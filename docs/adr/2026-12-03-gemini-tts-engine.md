---
status: superseded
superseded_by: 2026-12-08-gemini-speech-metadata-style
domain: cross
summary: 読み上げのエンジンに Gemini TTS を VOICEVOX に加えて選べる形で足し、CLI が LLM の API を呼ばないという決まりを「台本を書くこと」に絞る。キーは環境変数 GEMINI_API_KEY だけから読む。2026-12-02-agent-writes-narration を置き換える（generate なし・ANTHROPIC_* を読まないは引き継ぐ）
related: [docs/spec/tts.md, docs/spec/script.md, docs/spec/fetch.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/operations.md, docs/design/concept.md, src/tts/gemini.ts, src/tts/engine.ts, src/script.ts, src/commands/fetch.ts]
---

# 読み上げに Gemini TTS を選べるようにし、「LLM の API を呼ばない」を台本に絞る

## 背景

2026-12-02-agent-writes-narration は「CLI は LLM の API を呼ばない」「キーは要らない」と広く決めていた。人間の決定（2026-12-03、Issue #46）で、読み上げに Google の Gemini API の音声生成を VOICEVOX に加えて選べるようにする（置き換えない）。fetch の下書きでエンジンと話者を選べるようにする（`--engine`・`--speaker`。前の「fetch が作る下書きは変えない」を置き換える）。

## 決定

- 「LLM の API を呼ばない」は、台本を書くことについての決まりに絞る。読み上げ（TTS）に限り、Gemini（`GEMINI_API_KEY`）を選べる。引き継ぐ決定: `generate` コマンドを持たない。`ANTHROPIC_API_KEY`・`ANTHROPIC_BASE_URL`・`BANGER2MOVIE_LLM_MODEL` を読まない。
- 既定のモデルは `gemini-3.8-flash-tts`。2026-12-03 に Google の公式の文書（https://aistudio.google.com/docs/speech-generation の対応モデルの表と https://aistudio.google.com/docs/deprecations ）で確かめた。SPEC の下書きにあった `gemini-2.5-flash-preview-tts` は 2026-12-18 に止まる予定で、置き換え先が `gemini-3.8-flash-tts` か `-lite` とあるため、音質を優先して lite でない方にした。
- 同じ文書で、3.8 の TTS は既定で RIFF/WAV を返し、前のモデルはヘッダーのない PCM（`audio/L16`）を返すとある。どちらも読めるよう、`mimeType` が WAV ならそのまま、ほかは PCM として WAV のヘッダーを付ける。
- 声の名前は同じ文書の「Voice options」の 30 の名前（2026-12-03 に確かめた）を固定の表として持つ。一覧の API を呼ぶと、キーなしの `render` の前提の確認（API に要求する前の `speaker-not-found`）とテストが外に依存する。声が増えたら表を直す。
- API キーは環境変数 `GEMINI_API_KEY` だけから読み、`x-goog-api-key` のヘッダーで送る。設定ファイルに置くと平文のファイルが残り、URL に入れるとログに残るため。
- 再試行は 429・500・503 だけ、最大 3 回（待ち 2・4・8 秒、`Retry-After`・`RetryInfo` があればそれを 60 秒で切り詰め、合計の上限 60 秒）。無料の枠の 429 は長く続くので、待ち続けずに `tts-quota-exceeded` で人に返す。
- 速さは API に項目がないので、指示の文（`Speak at about <speed>x the normal speed`）で送る。効き方に幅があることは SPEC に書く。
- 音声のキーはエンジンごとの並びにし、voicevox の並び（エンジン・話者・スタイル・速さ・台本）は変えない。作ってある VOICEVOX の音声を作り直させないため。Gemini はモデル（設定の `geminiModel` を埋めたもの）・声・指示・速さを入れる。
- `voice.style` は VOICEVOX のスタイル（話者の ID を選ぶ）で、`voice.instruction` は Gemini への自由な文の指示なので、別の項目にし、エンジンに合わない項目は検証の誤りにする。
- クレジットはエンジンを開かずに決まる（すべてキャッシュのとき、キーなしで `render` できるため）。

## 却下した案

- Google の SDK（`@google/genai`）を使う: 依存が増え、1 つの REST の要求で足りる。VOICEVOX と同じく組み込みの fetch で呼ぶ。
- API キーを config に保存する・`GOOGLE_API_KEY` も読む: 平文のファイルが残る。読む先を 1 つにして、どのキーが使われたか迷わせない。
- 速さを ffmpeg の `atempo` で変える: 声の質が落ち、長さの計算と音声のキャッシュが複雑になる。
- 声の名前を API の 400 に任せる: キーとネットワークが要り、`render` の前に確かめられない。
- VOICEVOX を Gemini に置き換える: 人間の決定は「加えて選べる」。
- 複数の話者の掛け合い: 台本の形（`script.yaml`）が変わるので、今は扱わない。

## 影響

- TTS-021〜037、SCRIPT-014・015、FETCH-041・042、CLI-021、VIDEO-020・021、OPS-011。
- `src/tts/gemini.ts` を足し、`src/tts/engine.ts`（キーの並び・クレジット・開き方）、`src/script.ts`（`voice` の形）、`src/commands/fetch.ts`・`src/fetch/draft.ts`（`--engine`・`--speaker`）、`src/config.ts`（`geminiModel`）を変えた。
- docs/design/concept.md に「人間の決定（2026-12-03）」を足した。
