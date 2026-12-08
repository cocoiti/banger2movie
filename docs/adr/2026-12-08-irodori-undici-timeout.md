---
status: superseded
superseded_by: 2026-12-08-irodori-seed-fixed
domain: tts
summary: Irodori-TTS の要求だけ undici 7 系の fetch・Agent・FormData で送り、Agent の headersTimeout・bodyTimeout を要求ごとの待ちの最大に合わせて 600 秒の合成を待てるようにする。通信の失敗は時間切れ（tts-timeout）・つながらない（tts-unavailable）・途中で切れた（tts-failed）に分ける
related: [docs/spec/tts.md, docs/spec/video.md, docs/spec/skill.md, docs/spec/operations.md, src/tts/irodori.ts, src/tts/engine.ts, src/tts/audio.ts, src/timeout.ts, package.json, .github/dependabot.yml, skill/SKILL.md]
---

# Irodori-TTS の要求は undici の Agent を通して送り、待ちを書いたとおり効かせて、通信の失敗を 3 つに分ける

## 背景

2026-12-08-irodori-tts-engine は「依存を足さずに組み込みの fetch で呼ぶ。タイムアウトは合成 600 秒」と決めた。本物のサーバで確かめると（2026-12-08、Issue #66）、組み込みの fetch（undici）の `headersTimeout`・`bodyTimeout` の既定 300 秒が `AbortSignal.timeout` より先に効き、合成は約 300 秒で切れた。CPU の Irodori は 15 秒の音声に 213 秒かかるので、現実に起きる。また、通信の失敗をどれも `tts-unavailable`（「サーバが起動していません」）にしていたので、サーバが動いているのに、人もエージェントも起動を頼む誤った対処に進んだ。`Agent` は `node:` から取れず、Node.js に同梱の undici と別の版の `Agent` を組み込みの fetch に渡すと、内部の API が合わず壊れることがある。CLI の最低版は Node.js 22.12（2026-12-02-node-22-minimum）。

## 決定

- **Irodori の要求だけ `undici` の `fetch`・`Agent`・`FormData` で送る**: `undici` を `dependencies` に足す。版は 7 系（`^7.30.5`、`engines.node >=20.18.1`。2026-12-08 に `npm view` で確かめた）。Dependabot は `undici` のメジャーの更新を無視し、最低版を上げるときに人が上げる。VOICEVOX・Gemini・資料の取得は組み込みの fetch のまま（待ちが 300 秒より短い）。
- **`Agent` は1回の `render` に1つ**: `/health`・参照音声の登録・合成のどれもそれで送る。`headersTimeout`・`bodyTimeout` は、要求ごとの待ち（合成・`/health`・登録）のうち最も長いものにする。`connectTimeout` は指定しない（既定の 10 秒）。各要求は今までどおり `AbortSignal.timeout` で切る。
- **合成の待ちだけ環境変数で変えられる**: `BANGER2MOVIE_IRODORI_TIMEOUT_MS`（ミリ秒）。読み方は `BANGER2MOVIE_SNAPSHOT_TIMEOUT_MS` と同じ（`src/timeout.ts`）。
- **通信の失敗を 3 つに分ける**: 時間切れは新しい `error.code` の `tts-timeout`（Irodori だけが使う）、つながらないは `tts-unavailable`（文言は変えない）、途中で切れた・そのほかは `tts-failed`。どれも再試行しない。
- **使い終えたら接続を閉じる**: `TtsEngine` に任意の `close` を足し、Irodori は `Agent` を `destroy()` する（応答を待たない）。VOICEVOX・Gemini は持たない。
- **引き継ぐ決定**（2026-12-08-irodori-tts-engine から変えない）: サーバはリポジトリの外の別プロセスで人が立てる。URL の決め方（`IRODORI_URL` → 設定の `irodoriUrl` → 既定）と API キーを扱わないこと。参照音声がないときの `voice: "none"` と声の説明・話し方。503 だけを 5・10・20 秒で再試行する。返った WAV（透かし）を加工しない。音声のキーの並び。待ちの秒数（合成 600 秒、`/health` 30 秒。登録の 60 秒は 2026-12-08-irodori-reference-voice）。

## 却下した案

1. 別の版の `Agent` を `setGlobalDispatcher` や組み込みの fetch の `dispatcher` に渡す: 同梱の undici と版が合わず壊れることがあり、`setGlobalDispatcher` では全エンジンの待ちが一斉に変わる。
2. `node:http`・`node:https` で自前に送る: 依存は足さずに済むが、`multipart/form-data` の組み立て・https の切り替え・応答の読み取りを自前で書くことになる。1 つの依存のほうが小さい。
3. `undici` 8 系: `engines.node >=22.19.0` が CLI の最低版 22.12 と合わない。
4. 待ちを 300 秒未満に直して SPEC を合わせる: CPU では少し長い台本で 300 秒を超える。
5. 時間切れを `tts-unavailable` のまま文言だけ変える: スキルが `tts-unavailable` を「サーバの起動を頼む」に結び付けているので、`error.code` で見分けられないとエージェントが誤る。
6. `AbortSignal` を使わず `Agent` の値だけで切る: `/health`・登録・合成で待ちを変えられない。
7. `Agent` の値を合成の待ちと同じにする: 環境変数で合成の待ちを縮めると `/health`・登録まで縮む。
8. `Agent` の `headersTimeout`・`bodyTimeout` を `0`（無効）にする: `AbortSignal` を付け忘れた要求が無期限に待つので、最大の待ちで上限を残す。

## 影響

- TTS-068〜TTS-078、SKILL-022、OPS-012・OPS-013。TTS-053〜TTS-067 の要求の本文・ヘッダーは変わらない。`src/tts/irodori.ts`、`src/tts/engine.ts`、`src/tts/audio.ts`（開いたエンジンを閉じる）、`src/timeout.ts`、`package.json`、`.github/dependabot.yml`、`skill/SKILL.md`、`README.md`。
- 組み込みの fetch で送る待ちの定数（VOICEVOX・Gemini・資料の取得）は 300 秒より短く保つ（単体テストで守る）。300 秒を超える待ちが要るエンジンを足すときは、この決定と同じく `Agent` を通す。
- 300 秒を超えて待てることは CI では確かめない（`Agent` の設定の値だけを確かめる）。人がマージのあとに、遅い模したサーバか本物の CPU の Irodori で確かめる。
- Node.js の最低版を 22.19 以上に上げるときは、`undici` を 8 系に上げられる。
