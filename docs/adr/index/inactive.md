# ADR の目次: 置き換え済み・廃止・取り下げ

普段は読まない。決定の経緯を追うときだけ開く。

| ADR | 決定の要点 | 状態 |
|-----|-----------|------|
| [2026-12-02-agent-writes-narration](../2026-12-02-agent-writes-narration.md) | 台本はスキルを入れたエージェントか人が script.yaml に書き、CLI は LLM の API を呼ばない（generate コマンドを持たない） | 置き換え済み → [2026-12-03-gemini-tts-engine](../2026-12-03-gemini-tts-engine.md) |
| [2026-12-02-fetch-local-deck-folder](../2026-12-02-fetch-local-deck-folder.md) | まだ公開していない資料は手元の資料のフォルダとして fetch に渡し、CLI が 127.0.0.1 で配って入口の HTML を直接開き、ビューポートそのものを撮る。CLI は banger.page の認証を持たない | 置き換え済み → [2026-12-02-upload-local-source-url](../2026-12-02-upload-local-source-url.md) |
| [2026-12-02-headless-browser-puppeteer-core](../2026-12-02-headless-browser-puppeteer-core.md) | ヘッドレスブラウザの操作には puppeteer-core 24 系を使い、ブラウザ本体は同梱せずシステムの Chrome か Chromium を CDP で動かす | 置き換え済み → [2026-12-02-node-22-minimum](../2026-12-02-node-22-minimum.md) |
| [2026-12-02-test-runner-vitest](../2026-12-02-test-runner-vitest.md) | 単体テストと受け入れテストは Vitest 3 系で書き、受け入れテストの名前はソースの文字列から集めて確かめる | 置き換え済み → [2026-12-02-node-22-minimum](../2026-12-02-node-22-minimum.md) |
