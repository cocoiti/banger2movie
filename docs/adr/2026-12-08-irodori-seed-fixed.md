---
status: superseded
superseded_by: 2026-12-08-irodori-first-slide-reference
domain: tts
summary: Irodori-TTS の合成には irodori.seed（voice.seed、既定 42、0〜2147483647 の整数）を常に送って 1 本の動画の中の声をそろえ、音声のキーの速さと台本の間にシードを入れる。undici・待ち・通信の失敗の分け方などのほかの決定は引き継ぐ
related: [docs/spec/tts.md, docs/spec/script.md, docs/spec/skill.md, src/tts/irodori.ts, src/script.ts, src/fetch/draft.ts, skill/SKILL.md, README.md]
---

# Irodori-TTS の合成にはシードを常に送り、音声のキーにシードを入れる

## 背景

1 本の動画の中で、スライドが変わると Irodori の声が変わった（Issue #67。スライドごとの基本周波数の中央値が 177〜249 Hz、差 72 Hz）。CLI はスライドごとに別の要求で合成し、シードを送っていなかった（2026-12-08-irodori-tts-engine と、それを引き継いだ 2026-12-08-irodori-undici-timeout は `irodori` のそのほかの項目を送らないとし、キーの並びをエンジン・モデル・声の説明・話し方・参照音声の欄・速さ・台本と決めていた）。一次の資料で確かめたこと（2026-12-08）:

- サーバの README（https://github.com/Aratako/Irodori-TTS-Server）: 合成の本文の `irodori.seed` は「Fixed random seed for reproducible output」。型と、省いたときの動きは書かれていない。
- サーバのコード（Aratako/Irodori-TTS-Server a469e35 の `src/irodori_openai_tts/app.py`）: `seed: int | None = None`。`null`・省略のときだけシードなし。長い台本を句読点で分けるときも、各部分に同じ要求のシードを使う。使ったシードを応答のヘッダー `X-Irodori-Seed` で返す。
- 推論の本体（Aratako/Irodori-TTS 2cb61fb の `irodori_tts/inference_runtime.py`）: シードが `None` のとき、要求ごとに `secrets.randbits(63)` で選ぶ。`0` はシードなしでなく、ふつうのシード。

確かめられなかったこと: 同じシードでも、台本（長さ）が違うスライドの声がどこまでそろうか（シードは初めの雑音を決めるだけ）。

## 決定

- **シードを常に送る**: 合成の本文の `irodori.seed` に、`script.yaml` の `voice.seed`（任意。0 以上 2147483647 以下の整数。省くと `42`）を JSON の整数で入れる。参照音声・話し方のあり・なしによらず送るので、`irodori` は常に本文に入る。1回の `render` のすべてのスライドに同じ値を送る。`num_steps` などは送らず、`X-Irodori-Seed` は読まない。
- **キーにシードを入れる**: 並びをエンジン・モデル・声の説明・話し方・参照音声の欄・速さ・シード・台本にする。シードは既定を埋めたあとの数。シードのない並びで作ってある Irodori の音声は、キーが合わずに 1 回だけすべて作り直す（そろっていない音声なので意図どおり）。VOICEVOX・Gemini のキーは変えない。
- **範囲と既定**: 上限は符号付き 32 bit の最大（JavaScript・JSON・Python で正確に扱え、サーバが候補ごとに足す数を足しても収まる）。既定の `42` は要求ごとに乱数を変えないことだけが目的で、特別な値ではない。`fetch` の下書きには書かない。
- **引き継ぐ決定**（2026-12-08-irodori-undici-timeout から変えない）: サーバはリポジトリの外の別プロセスで人が立てる。URL の決め方と API キーを扱わないこと。参照音声がないときの `voice: "none"` と声の説明・話し方。503 だけを 5・10・20 秒で再試行する。返った WAV（透かし）を加工しない。待ち（合成 600 秒・`/health` 30 秒・登録 60 秒）と `BANGER2MOVIE_IRODORI_TIMEOUT_MS`。Irodori の要求だけ `undici` 7 系の `fetch`・`Agent`・`FormData` で送り、`Agent` は1回の `render` に1つで、使い終えたら閉じること。通信の失敗を `tts-timeout`・`tts-unavailable`・`tts-failed` に分けること。却下した案もその ADR のまま。2026-12-08-irodori-reference-voice は変えない。

## 却下した案

- (a) 最初のスライドの音声を `POST /v1/audio/voices` で登録して、残りのスライドの参照音声にする: 1 枚目を直すと全部作り直しになり、登録した声がサーバに残り、`voice.voiceCaption` と併せられない決まりとも合わせる必要がある。シードで足りなかったときの次の手。
- (b) 全スライドを 1 要求で作って分ける: 分ける位置を知る手がなく、1 枚直すと全部作り直しになる。
- (c) シードを設定ファイルや環境変数で渡す: 声は台本に付くものなので `script.yaml` の `voice` にそろえる（キーにも入れられる）。
- (d) シードを毎回乱数で選び、応答の `X-Irodori-Seed` を記録して 2 枚目から使う: 1 枚目を直すとシードが変わって全部作り直しになり、キャッシュとの関係が複雑になる。
- (e) `irodori.continuation_wav` で前のスライドの音声に続けて合成する: 順に依存し、1 枚だけの作り直しができない。測った結果が目安に届かないときの候補。

## 影響

- TTS-079〜TTS-084、SCRIPT-018、SKILL-023。TTS-057・TTS-063 は退役し、TTS-081・TTS-082 にした。`src/tts/irodori.ts`（`irodoriRequestBody`・`irodoriKeyParts`）、`src/script.ts`（`voice.seed` の検証と既定）、`src/fetch/draft.ts`（下書きに書かない）、`skill/SKILL.md`、`README.md`、`CHANGELOG.md`。
- `voice.seed` を変えるとすべてのスライドを作り直す。台本を 1 枚直したときは、その 1 枚だけ（先頭でも同じ）。
- 声がそろうことは CI では確かめない（模した Irodori に届く値とキーだけを確かめる）。人がマージのあとに本物のサーバで確かめる: 10 枚ほどを既定のまま `render` し、スライドごとの有声音の基本周波数（F0）の中央値の最大と最小の差と標準偏差を記録する（比べる元は差 72 Hz、目安は 36 Hz 以内）。届かないときは、同じ seed・同じ台本で 2 回合成して差を確かめ（シードで決まる部分かどうかを分ける）、参照音声に登録する案 (a) か `continuation_wav` の案 (e) を新しい Issue にする。測定の実施はこの Issue の範囲外（PMO がマージ後に行う）。
