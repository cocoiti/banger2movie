# ADR の目次: 置き換え済み・廃止・取り下げ

普段は読まない。決定の経緯を追うときだけ開く。

| ADR | 決定の要点 | 状態 |
|-----|-----------|------|
| [2026-12-02-agent-writes-narration](../2026-12-02-agent-writes-narration.md) | 台本はスキルを入れたエージェントか人が script.yaml に書き、CLI は LLM の API を呼ばない（generate コマンドを持たない） | 置き換え済み → [2026-12-03-gemini-tts-engine](../2026-12-03-gemini-tts-engine.md) |
| [2026-12-02-fetch-local-deck-folder](../2026-12-02-fetch-local-deck-folder.md) | まだ公開していない資料は手元の資料のフォルダとして fetch に渡し、CLI が 127.0.0.1 で配って入口の HTML を直接開き、ビューポートそのものを撮る。CLI は banger.page の認証を持たない | 置き換え済み → [2026-12-02-upload-local-source-url](../2026-12-02-upload-local-source-url.md) |
| [2026-12-02-headless-browser-puppeteer-core](../2026-12-02-headless-browser-puppeteer-core.md) | ヘッドレスブラウザの操作には puppeteer-core 24 系を使い、ブラウザ本体は同梱せずシステムの Chrome か Chromium を CDP で動かす | 置き換え済み → [2026-12-02-node-22-minimum](../2026-12-02-node-22-minimum.md) |
| [2026-12-02-test-runner-vitest](../2026-12-02-test-runner-vitest.md) | 単体テストと受け入れテストは Vitest 3 系で書き、受け入れテストの名前はソースの文字列から集めて確かめる | 置き換え済み → [2026-12-02-node-22-minimum](../2026-12-02-node-22-minimum.md) |
| [2026-12-02-upload-local-source-url](../2026-12-02-upload-local-source-url.md) | 手元の資料から作った動画は、upload が source-local で止め、人が script.yaml の source.url を公開後の URL に直して render をやり直す。upload に --url を足さず、upload は script.yaml・description.txt を書き換えない。2026-12-02-fetch-local-deck-folder を置き換える（手元の資料の受け取り方は引き継ぎ、「上げる前に --url で入れ直す」の方針を変える） | 置き換え済み → [2026-12-03-no-upload-command](../2026-12-03-no-upload-command.md) |
| [2026-12-02-upload-oauth-loopback-pkce](../2026-12-02-upload-oauth-loopback-pkce.md) | YouTube の認可は、使う人の Desktop app の OAuth クライアントで、127.0.0.1 のループバックの受け口と PKCE（S256）の流れを Node の標準の機能だけで自前に書き、ブラウザは open・xdg-open で開き（BANGER2MOVIE_NO_BROWSER=1 で開かない）、トークンは youtube-token.json に 0600 で置き、更新の invalid_grant はトークンがないものとして扱う | 置き換え済み → [2026-12-03-no-upload-command](../2026-12-03-no-upload-command.md) |
| [2026-12-03-gemini-tts-engine](../2026-12-03-gemini-tts-engine.md) | 読み上げのエンジンに Gemini TTS を VOICEVOX に加えて選べる形で足し、CLI が LLM の API を呼ばないという決まりを「台本を書くこと」に絞る。キーは環境変数 GEMINI_API_KEY だけから読む。2026-12-02-agent-writes-narration を置き換える（generate なし・ANTHROPIC_* を読まないは引き継ぐ） | 置き換え済み → [2026-12-08-gemini-speech-metadata-style](../2026-12-08-gemini-speech-metadata-style.md) |
| [2026-12-08-irodori-tts-engine](../2026-12-08-irodori-tts-engine.md) | Irodori-TTS は、人が手元で立てる公式の OpenAI 互換サーバの /v1/audio/speech に組み込みの fetch でつなぐ別プロセスのエンジンにし、voice は none で声の説明と話し方の文で話す。再試行は 503 だけ、返った WAV は加工せず、音声のキーには参照音声の欄を先に入れておく | 置き換え済み → [2026-12-08-irodori-undici-timeout](../2026-12-08-irodori-undici-timeout.md) |
| [2026-12-08-irodori-undici-timeout](../2026-12-08-irodori-undici-timeout.md) | Irodori-TTS の要求だけ undici 7 系の fetch・Agent・FormData で送り、Agent の headersTimeout・bodyTimeout を要求ごとの待ちの最大に合わせて 600 秒の合成を待てるようにする。通信の失敗は時間切れ（tts-timeout）・つながらない（tts-unavailable）・途中で切れた（tts-failed）に分ける | 置き換え済み → [2026-12-08-irodori-seed-fixed](../2026-12-08-irodori-seed-fixed.md) |
