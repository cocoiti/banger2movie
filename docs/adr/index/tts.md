# ADR の目次: tts

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-wav-duration-from-header](../2026-12-02-wav-duration-from-header.md) | 音声の長さは依存を足さずに自前で WAV のヘッダー（fmt のバイトレートと data の大きさ）から求め、VOICEVOX は Node.js の組み込みの fetch で呼ぶ | docs/spec/tts.md, src/tts/wav.ts, src/tts/voicevox.ts |
| [2026-12-08-gemini-voice-consistency](../2026-12-08-gemini-voice-consistency.md) | Gemini の声の揺れは CLI で抑えず、SPEC・README・SKILL で限界と使い方を案内する。seed・temperature・previous_interaction_id・声を作る API は使わない | docs/spec/tts.md, docs/spec/skill.md, skill/SKILL.md, README.md |
| [2026-12-08-irodori-first-slide-reference](../2026-12-08-irodori-first-slide-reference.md) | Irodori-TTS で voice.firstSlideAsReference が true のとき、基準のスライド（skip でない最初のスライド）の音声を POST /v1/audio/voices で登録し、残りのスライドをその声で合成する（既定は false）。irodori.seed の固定（voice.seed、既定 42、0〜2147483647）とキーの並び、undici・待ち・通信の失敗の分け方は引き継ぐ | docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, src/tts/irodori.ts, src/tts/engine.ts, src/tts/audio.ts, src/script.ts, src/commands/render.ts, src/fetch/draft.ts, skill/SKILL.md, README.md |
| [2026-12-08-irodori-reference-voice](../2026-12-08-irodori-reference-voice.md) | Irodori-TTS の参照音声は、作業フォルダの中のファイルを POST /v1/audio/voices でサーバに登録して渡し、ID（banger2movie-<中身の SHA-256 の先頭 16 文字>）と音声のキーの欄を中身のハッシュで決める。許可は CLI では確かめず、知らせる行と SKILL の決まりで人に確かめさせる | docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, docs/spec/operations.md, src/tts/irodori.ts, src/tts/engine.ts, src/script.ts, src/commands/render.ts, skill/SKILL.md |
