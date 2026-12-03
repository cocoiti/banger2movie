---
status: superseded
superseded_by: 2026-12-03-gemini-tts-engine
domain: cross
summary: 台本はスキルを入れたエージェントか人が script.yaml に書き、CLI は LLM の API を呼ばない（generate コマンドを持たない）
related: [docs/spec/cli.md, docs/spec/script.md, docs/spec/skill.md, docs/spec/video.md, docs/spec/operations.md, docs/design/concept.md, src/commands/index.ts]
---

# 台本はエージェントが書き、CLI は LLM の API を呼ばない

## 背景

企画では、スキルを入れたエージェントが台本を書く道に加え、CLI だけで使う人向けに `generate` で LLM の API（Anthropic）を呼んで台本を埋める道を残していた（旧 docs/spec/generate.md、GEN-001〜014）。`generate` は本体がないまま（not-implemented）だった。

主な使い手は Claude Code などのエージェントで、エージェントは自分で台本を書けるので API のキーが要らない。`generate` を持つと、API のキーの扱い、プロバイダーの差し替え、プロンプトの文言、答えの読み取りと誤りの形、模したサーバーでのテストを CLI が抱え続けることになる。

## 決定

- 台本は、スキルを入れたエージェントか人が `script.yaml` に書く。長さ・口調・言語・事実を足さないことはスキルの手順で伝える。
- CLI は LLM の API を呼ばない。`generate` コマンドを持たず、`banger2movie generate` は知らないコマンド（終了コード 2）になる。
- CLI は `ANTHROPIC_API_KEY`・`ANTHROPIC_BASE_URL`・`BANGER2MOVIE_LLM_MODEL` を読まない。

## 却下した案

- `generate` を残して実装する: CLI だけで使う人には便利だが、API のキー・プロバイダー・プロンプトの保守とテストの重さに見合わない。エージェントを使えば同じことがキーなしでできる。
- `generate` を残し、プロンプトを出すだけにする（LLM は呼ばない）: エージェントはスキルの手順で足りるので、コマンドを増やす理由が弱い。
- 本体のないまま `generate` を一覧に残す: 使えないコマンドが一覧と `--help` に出続け、使う人を迷わせる。

## 影響

- GEN-001〜014 と docs/spec/generate.md、VIDEO-008（`render` が LLM を呼ばない）、CLI-002（`generate` を含む `--help`）は欠番。CLI-018・CLI-019 で置き換える。
- `src/commands/generate.ts` を消し、コマンドの一覧（`src/commands/index.ts`）から外した。
- 2026-12-02-yaml-library の related にある docs/spec/generate.md は消えたファイルを指す（ADR の本文は書き換えない）。
- 2026-12-02-yaml-library の本文にある `generate` の書き戻しは起きなくなるが、決定（コメントと並びを保って書き戻す）は `config set` のために変わらない。
