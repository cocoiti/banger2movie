# ADR の目次: cross

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-upload-local-source-url](../2026-12-02-upload-local-source-url.md) | 手元の資料から作った動画は、upload が source-local で止め、人が script.yaml の source.url を公開後の URL に直して render をやり直す。upload に --url を足さず、upload は script.yaml・description.txt を書き換えない。2026-12-02-fetch-local-deck-folder を置き換える（手元の資料の受け取り方は引き継ぎ、「上げる前に --url で入れ直す」の方針を変える） | docs/spec/upload.md, docs/spec/fetch.md, docs/spec/video.md, docs/spec/snapshot.md, src/commands/upload.ts, src/video/description.ts |
| [2026-12-02-yaml-library](../2026-12-02-yaml-library.md) | YAML の読み書きには npm の yaml パッケージを使い、書き戻すときは Document の API でコメントと並びを残す | docs/spec/cli.md, docs/spec/script.md, docs/spec/generate.md, src/config.ts |
| [2026-12-03-gemini-tts-engine](../2026-12-03-gemini-tts-engine.md) | 読み上げのエンジンに Gemini TTS を VOICEVOX に加えて選べる形で足し、CLI が LLM の API を呼ばないという決まりを「台本を書くこと」に絞る。キーは環境変数 GEMINI_API_KEY だけから読む。2026-12-02-agent-writes-narration を置き換える（generate なし・ANTHROPIC_* を読まないは引き継ぐ） | docs/spec/tts.md, docs/spec/script.md, docs/spec/fetch.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/operations.md, docs/design/concept.md, src/tts/gemini.ts, src/tts/engine.ts, src/script.ts, src/commands/fetch.ts |
