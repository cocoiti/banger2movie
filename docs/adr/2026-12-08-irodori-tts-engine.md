---
status: superseded
superseded_by: 2026-12-08-irodori-undici-timeout
domain: tts
summary: Irodori-TTS は、人が手元で立てる公式の OpenAI 互換サーバの /v1/audio/speech に組み込みの fetch でつなぐ別プロセスのエンジンにし、voice は none で声の説明と話し方の文で話す。再試行は 503 だけ、返った WAV は加工せず、音声のキーには参照音声の欄を先に入れておく
related: [docs/spec/tts.md, docs/spec/script.md, docs/spec/fetch.md, docs/spec/cli.md, docs/spec/video.md, docs/spec/operations.md, docs/design/concept.md, src/tts/irodori.ts, src/tts/engine.ts, src/tts/retry.ts, src/script.ts, src/config.ts, acceptance/helpers/irodori.ts]
---

# Irodori-TTS は手元の OpenAI 互換サーバにつなぎ、声の説明と話し方で話す

## 背景

人の決定（2026-12-08、docs/design/concept.md）で、VOICEVOX・Gemini に加えて Irodori-TTS を選べる 3 つ目のエンジンにする（既定は VOICEVOX のまま。Issue #56）。Irodori-TTS は Python・torch と約 5GB のモデルで動き、声は名前の表でなく、声の説明（voice caption）・話し方（style caption）・参照音声で決まる。公式の Aratako/Irodori-TTS-Server は OpenAI 互換の HTTP サーバで、文書にある状態コードは 503（モデルの読み込み中か、合成の順番を待つ時間を過ぎた）だけ。誤りの本文・`/health` の本文・WAV の形式は文書にない（2026-12-08 に README で確かめた）。置き換える ADR はない。エンジンごとのキーの並びとクレジットの決め方（2026-12-08-gemini-speech-metadata-style）、組み込みの fetch と WAV のヘッダー（2026-12-02-wav-duration-from-header）はそのまま使う。

## 決定

- **リポジトリの外の別プロセス**: サーバは人が手元で立てる。CLI は起動も停止もしない（VOICEVOX と同じ）。接続先は `IRODORI_URL` → 設定の `irodoriUrl` → `http://127.0.0.1:8088`。API キーは扱わない（`IRODORI_API_KEY` を読まず、設定のキーも作らず、`Authorization` を付けない）。
- **公式の OpenAI 互換サーバの `POST /v1/audio/speech` につなぐ**: 依存を足さずに組み込みの fetch で呼ぶ。前提の確認は、合成が要るときだけ1回の `GET /health`（本文は読まない）。タイムアウトは合成 600 秒（初回のモデルの読み込みとサーバの側の待ち 300 秒を含む）、`/health` 30 秒。
- **`voice: "none"` と声の説明で話す**: `voice` は常に `"none"`（参照音声なし）で送り、声は `irodori.voice_caption`（`voice.voiceCaption`）、話し方は `irodori.style_caption`（`voice.styleCaption`）で決める。`input` は台本だけ。`voice.speaker`・`voice.style`・`voice.instruction` は `irodori` では書けない。モデルの名前は `voice.model`、なければ `irodori-tts`。
- **503 だけを再試行する**: 5・10・20 秒で最大 3 回。`Retry-After` は読まない（文書にない）。ほかの 4xx・5xx とつながらないときは、再試行せずに止める。
- **透かしを CLI が加工しない**: 先頭が `RIFF` の応答を、そのまま `audio/<番号>.wav` に置く（サーバが入れる SilentCipher の透かしを壊さない。有無は確かめない）。
- **キーに参照音声の欄を先に用意する**: 並びは `["irodori", モデル, 声の説明, 話し方, 参照音声の欄, 速さ, 台本]`。参照音声の欄は今は常に `""`。参照音声（次の Issue）を足しても、作ってある音声を作り直さない。

## 却下した案

1. CLI から `infer.py` を子プロセスで呼ぶ: 実行のたびに Python・torch・約 5GB のモデルを読み直すので遅い。CLI の実行に Python・uv の依存を持ち込み、テストで模せない。
2. CLI がサーバを起動・停止する: 別プロセスは人が立てる決まり（VOICEVOX と同じ）に反し、重いモデルを人の許可なく読み込む。
3. Python の部品を npm の依存にする、またはモデルを同梱する: 約 5GB になり、ライセンスの別の確認も要る。
4. API キーを設定に置く: 手元で立てる前提で要らず、秘密を扱う面が増える。
5. 声の説明を `voice.speaker` に入れる: `speaker` は名前の表で確かめる項目で、500 文字までの文とは性質が違う。
6. `voice` を省いてサーバの既定の声に任せる: サーバの設定で声が変わるのに、音声のキーに入らない。
7. `irodoriModel` という設定のキーを足す: モデルの実体はサーバの起動で決まり、名前は `voice.model` で足りる。

## 影響

- TTS-053〜TTS-060、SCRIPT-014・SCRIPT-016、FETCH-043、CLI-024、VIDEO-024・VIDEO-025。`src/tts/irodori.ts`、`src/tts/engine.ts`、`src/script.ts`、`src/config.ts`、`acceptance/helpers/irodori.ts`。
- 再試行の待ちを短くする環境変数の読み方は Gemini と共通にした（`src/tts/retry.ts`）。
- サーバのチェックポイントを変えても音声のキーは変わらない。人が `audio/` を消すか `voice.model` の名前を変える。
- 既定の声の説明・話し方の文を変えると、省いて作った音声はすべて作り直しになる。
- 本物のサーバの WAV の形式・誤りの本文・`/health` は、人がマージのあとで確かめる。違えば別の Issue で直す。テストは模したサーバだけを使う。
