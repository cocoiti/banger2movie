# ADR の目次: tts

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-wav-duration-from-header](../2026-12-02-wav-duration-from-header.md) | 音声の長さは依存を足さずに自前で WAV のヘッダー（fmt のバイトレートと data の大きさ）から求め、VOICEVOX は Node.js の組み込みの fetch で呼ぶ | docs/spec/tts.md, src/tts/wav.ts, src/tts/voicevox.ts |
| [2026-12-08-irodori-reference-voice](../2026-12-08-irodori-reference-voice.md) | Irodori-TTS の参照音声は、作業フォルダの中のファイルを POST /v1/audio/voices でサーバに登録して渡し、ID（banger2movie-<中身の SHA-256 の先頭 16 文字>）と音声のキーの欄を中身のハッシュで決める。許可は CLI では確かめず、知らせる行と SKILL の決まりで人に確かめさせる | docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, docs/spec/operations.md, src/tts/irodori.ts, src/tts/engine.ts, src/script.ts, src/commands/render.ts, skill/SKILL.md |
| [2026-12-08-irodori-undici-timeout](../2026-12-08-irodori-undici-timeout.md) | Irodori-TTS の要求だけ undici 7 系の fetch・Agent・FormData で送り、Agent の headersTimeout・bodyTimeout を要求ごとの待ちの最大に合わせて 600 秒の合成を待てるようにする。通信の失敗は時間切れ（tts-timeout）・つながらない（tts-unavailable）・途中で切れた（tts-failed）に分ける | docs/spec/tts.md, docs/spec/video.md, docs/spec/skill.md, docs/spec/operations.md, src/tts/irodori.ts, src/tts/engine.ts, src/tts/audio.ts, src/timeout.ts, package.json, .github/dependabot.yml, skill/SKILL.md |
