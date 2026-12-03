# ADR の目次: cross

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-yaml-library](../2026-12-02-yaml-library.md) | YAML の読み書きには npm の yaml パッケージを使い、書き戻すときは Document の API でコメントと並びを残す | docs/spec/cli.md, docs/spec/script.md, docs/spec/generate.md, src/config.ts |
| [2026-12-03-gemini-tts-engine](../2026-12-03-gemini-tts-engine.md) | 読み上げのエンジンに Gemini TTS を VOICEVOX に加えて選べる形で足し、CLI が LLM の API を呼ばないという決まりを「台本を書くこと」に絞る。キーは環境変数 GEMINI_API_KEY だけから読む。2026-12-02-agent-writes-narration を置き換える（generate なし・ANTHROPIC_* を読まないは引き継ぐ） | docs/spec/tts.md, docs/spec/script.md, docs/spec/fetch.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/operations.md, docs/design/concept.md, src/tts/gemini.ts, src/tts/engine.ts, src/script.ts, src/commands/fetch.ts |
| [2026-12-03-no-upload-command](../2026-12-03-no-upload-command.md) | YouTube へは人がブラウザ（YouTube Studio）で上げ、CLI とエージェントは上げない。upload コマンドと YouTube 連携（YouTube Data API・OAuth・トークン）を消す。2026-12-02-upload-oauth-loopback-pkce と 2026-12-02-upload-local-source-url を置き換える（手元の資料の受け取り方と、上げる前に source.url を直して render をやり直す手順は引き継ぐ） | docs/spec/README.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/skill.md, docs/spec/fetch.md, docs/spec/operations.md, docs/design/concept.md, README.md, skill/SKILL.md, src/commands/index.ts, src/commands/render.ts |
