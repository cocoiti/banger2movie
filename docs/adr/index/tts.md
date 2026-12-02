# ADR の目次: tts

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-wav-duration-from-header](../2026-12-02-wav-duration-from-header.md) | 音声の長さは依存を足さずに自前で WAV のヘッダー（fmt のバイトレートと data の大きさ）から求め、VOICEVOX は Node.js の組み込みの fetch で呼ぶ | docs/spec/tts.md, src/tts/wav.ts, src/tts/voicevox.ts |
