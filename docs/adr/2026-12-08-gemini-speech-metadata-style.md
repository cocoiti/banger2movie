---
status: accepted
domain: cross
summary: Gemini の読み上げは Interactions API で呼び、指示と速さは台本に混ぜず speech_metadata.style で渡す。音声のキーには style があるときだけ送る形の版を足し、429 は待って続ける。2026-12-03-gemini-tts-engine を置き換える（Gemini を選べること・キーの扱い・声の表・500 と 503 の再試行などは引き継ぐ）
related: [docs/spec/tts.md, docs/spec/skill.md, docs/spec/script.md, docs/spec/cli.md, docs/spec/video.md, docs/design/concept.md, README.md, skill/SKILL.md, src/tts/gemini.ts, src/tts/engine.ts, src/tts/test-gemini.ts]
---

# Gemini の指示と速さを speech_metadata.style で渡し、429 は待って続ける

## 背景

2026-12-03-gemini-tts-engine は、指示と速さを台本の前に足して（`<指示>: <台本>`）`generateContent` に送り、429 は合計 60 秒までしか待たないと決めていた。2026-12-08 に人が本物の Gemini で確かめると、各スライドの冒頭で指示の文が読み上げられ、無料枠では 10 枚で 2 回 429 で止まった（Issue #54）。Google の公式の文書（https://aistudio.google.com/docs/speech-generation と https://aistudio.google.com/docs/rate-limits 、Issue #54 で 2026-12-08 に確かめた）は Interactions API だけを載せ、`text` は書かれたままの台本として読み、持続する話し方は `style` に入れるとしている。

## 決定

変える決定:

- 呼び先を Interactions API（`POST <origin>/v1beta/interactions`）にする。モデルは URL でなく本文の `model`、声は `generation_config.speech_config[0].voice`、`response_format` は `{"type": "audio"}`（`mime_type` と `stream` は付けない）。音声は `steps[]` の `model_output` の最後の音声を読み、先頭が `RIFF` ならそのまま、ほかは PCM として WAV のヘッダーを付ける。
- 指示（`voice.instruction`、書かれたまま）と速さの句（`Speak at about <speed>x the normal speed`）は台本に混ぜず、`annotations` の `speech_metadata.style` にだけ入れる。style が空なら `annotations` を付けない。
- 音声のキーには、style が空でないときだけ、台本の直前に送る形の版 `speech-metadata-v1` を足す。前の送り方で指示か速さを使った音声（指示が読み上げられている）だけを作り直させるため。
- 429 は、`Retry-After`、なければ `RetryInfo` の `retryDelay`、どちらもなければ 60 秒に 1 秒を足して待ち、続ける。1 回の待ちが 65 秒を超えるとき、または `QuotaFailure` の `quotaId` が `PerDay` を含むとき（日の上限。本物の無料枠の 429 は `quotaId`・`quotaValue: 10`・`retryDelay: 19074s` などを返した。Issue #54 の 2026-12-08 の追記）は待たずに `tts-quota-exceeded` で止め、今日の無料枠を使い切ったこと・再開できる手元の時刻・続きから作れることを文言で伝える。再試行の回数（最大 3 回）は 500・503 と共通で数え、429 の待ちは 500・503 の合計の上限に足さない。
- 誤りの応答の形（`error.message`・`error.details`・`RetryInfo`・`Retry-After`）は文書にないので、`generateContent` と同じと仮定する。本物での確かめは人がマージのあとに行い、違えば別の Issue にする。

引き継ぐ決定（2026-12-03-gemini-tts-engine から）:

- 「LLM の API を呼ばない」は台本を書くことについての決まりで、読み上げに限り Gemini を選べる（VOICEVOX を置き換えない）。`generate` コマンドを持たない。`ANTHROPIC_API_KEY`・`ANTHROPIC_BASE_URL`・`BANGER2MOVIE_LLM_MODEL` を読まない。
- 既定のモデルは `gemini-3.8-flash-tts`（2026-12-03 に公式の文書の対応モデルの表と https://aistudio.google.com/docs/deprecations で確かめ、2026-12-08 の文書でも対応モデルにある。音質を優先して lite でない方）。
- 声の名前は公式の文書の「Voice options」の 30 の名前を固定の表として持ち、API に要求する前に確かめる。
- API キーは環境変数 `GEMINI_API_KEY` だけから読み、`x-goog-api-key` のヘッダーで送る（設定ファイルと URL に置かない）。
- 500・503 の再試行は、待ち 2・4・8 秒、`Retry-After`・`retryDelay` は 60 秒で切り詰め、合計の上限 60 秒。
- 速さは ffmpeg で変えず、句で伝える。音声のキーはエンジンごとの並びで、voicevox の並びは変えない。`voice.style`（VOICEVOX）と `voice.instruction`（Gemini）は別の項目。クレジットはエンジンを開かずに決まる。SDK を使わず、組み込みの fetch で呼ぶ。

## 却下した案

- `generateContent` のまま英語の前置き（`Say in a calm voice: `）にする・台本の前後に区切りを付ける: 前置きも区切りも読み上げられうる（今回の不具合と同じ形）。
- `systemInstruction` に指示を入れる: TTS での記載がなく、効く根拠がない。
- 速さを文書の `speaking rapidly`・`slowly` に変える: 数値の `voice.speed` を段階に丸めることになる。
- 429 で次の分の始まりまで待つ: 上限の窓の形が文書になく、時刻に依存してテストも揺れる。
- 429 を 60 秒の合計のままにする・上限なく待つ: 前者は実際に止まり、後者は 1 日の枠では終わらない。
- キーに版を常に入れる: 指示も速さもない音声まで作り直させ、無駄に課金される。
- 元の ADR を `accepted` のまま一部だけ置き換える: どちらが有効か迷わせる。
- Google の SDK を使う・キーを config に保存する・`GOOGLE_API_KEY` も読む・声の名前を API の 400 に任せる・複数の話者: 元の ADR と同じ理由で採らない。

## 影響

- TTS-038〜050、SKILL-019。TTS-021・022・023・030・031・032・034・037 は退役（docs/spec/README.md）。TTS-024〜029・033・035・036 は ID を変えず、Interactions の形で確かめる。
- `src/tts/gemini.ts`（本文・呼び先・音声の読み取り・キーの版・再試行）、模した Gemini（`src/tts/test-gemini.ts`、`acceptance/helpers/gemini.ts`）、README.md、skill/SKILL.md を変えた。
- 指示か速さ（`1.0` 以外）を使って作ってある Gemini の音声は、次の `render` で作り直される。
