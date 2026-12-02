# ADR の目次: cross

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-agent-writes-narration](../2026-12-02-agent-writes-narration.md) | 台本はスキルを入れたエージェントか人が script.yaml に書き、CLI は LLM の API を呼ばない（generate コマンドを持たない） | docs/spec/cli.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, docs/spec/operations.md, docs/design/concept.md, src/commands/index.ts |
| [2026-12-02-yaml-library](../2026-12-02-yaml-library.md) | YAML の読み書きには npm の yaml パッケージを使い、書き戻すときは Document の API でコメントと並びを残す | docs/spec/cli.md, docs/spec/script.md, docs/spec/generate.md, src/config.ts |
