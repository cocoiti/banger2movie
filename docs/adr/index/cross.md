# ADR の目次: cross

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-yaml-library](../2026-12-02-yaml-library.md) | YAML の読み書きには npm の yaml パッケージを使い、書き戻すときは Document の API でコメントと並びを残す | docs/spec/cli.md, docs/spec/script.md, docs/spec/generate.md, src/config.ts |
| [2026-12-03-no-upload-command](../2026-12-03-no-upload-command.md) | YouTube へは人がブラウザ（YouTube Studio）で上げ、CLI とエージェントは上げない。upload コマンドと YouTube 連携（YouTube Data API・OAuth・トークン）を消す。2026-12-02-upload-oauth-loopback-pkce と 2026-12-02-upload-local-source-url を置き換える（手元の資料の受け取り方と、上げる前に source.url を直して render をやり直す手順は引き継ぐ） | docs/spec/README.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/skill.md, docs/spec/fetch.md, docs/spec/operations.md, docs/design/concept.md, README.md, skill/SKILL.md, src/commands/index.ts, src/commands/render.ts |
| [2026-12-08-gemini-speech-metadata-style](../2026-12-08-gemini-speech-metadata-style.md) | Gemini の読み上げは Interactions API で呼び、指示と速さは台本に混ぜず speech_metadata.style で渡す。音声のキーには style があるときだけ送る形の版を足し、429 は待って続ける。2026-12-03-gemini-tts-engine を置き換える（Gemini を選べること・キーの扱い・声の表・500 と 503 の再試行などは引き継ぐ） | docs/spec/tts.md, docs/spec/skill.md, docs/spec/script.md, docs/spec/cli.md, docs/spec/video.md, docs/design/concept.md, README.md, skill/SKILL.md, src/tts/gemini.ts, src/tts/engine.ts, src/tts/test-gemini.ts |
| [2026-12-08-render-signal-cleanup](../2026-12-08-render-signal-cleanup.md) | render は SIGINT・SIGTERM をプロセスの中で受けて AbortSignal で各段に伝え、失敗のときと同じ後始末（一時フォルダは作業フォルダの外のまま）をしてから 130・143 で終わる。ffmpeg は SIGKILL で止め、エンジンの応答は待たずに process.exit で終わる | docs/spec/cli.md, docs/spec/video.md, docs/spec/tts.md, src/main.ts, src/cli.ts, src/io.ts, src/stop.ts, src/commands/types.ts, src/commands/render.ts, src/video/assemble.ts, src/video/ffmpeg.ts, src/tts/audio.ts |
