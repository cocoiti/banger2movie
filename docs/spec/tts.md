# 読み上げ

## 概要

`render`（[video.md](video.md)）は、まずスライドごとの台本を読み上げの音声にする。既定のエンジンは、使う人の手元で動く VOICEVOX エンジンの HTTP API で、既定の話者はずんだもん。ほかの TTS も使えるよう、エンジンは共通の形で呼ぶ。台本を直したスライドだけ音声を作り直す。

## 用語

- **エンジン**: 読み上げの実装。共通の形は「台本と声の設定（`voice`）→ 音声ファイルと長さ（秒）」「声の設定 → クレジットの文言」「話者とスタイルの一覧」の3つ。エンジンの名前（`voice.engine`）から実装を選ぶ。使えるエンジンの名前は今は `voicevox` だけ。
- **スライドの番号**: `script.yaml` の `slides` の順に1から振る番号。`skip: true` のスライドも数える。ファイル名では3桁にする（例 `001`）。
- **音声のファイル**: 作業フォルダの `audio/<3桁の番号>.wav` と、作ったときの情報 `audio/<3桁の番号>.json`。`.json` は `{"key": "<キー>", "duration": <秒>}` で、`duration` は小数3桁までの秒。
- **キー**: エンジン・話者・スタイル・速さ・台本（どれも既定値を埋めたあとの値）を、この順の配列にして JSON の文字列にしたものの SHA-256 の16進。同じキーなら同じ音声とみなす。

## 振る舞い

### VOICEVOX

- VOICEVOX エンジンは使う人が手元で動かす。公式のエンジンの Docker イメージ `voicevox/voicevox_engine`（CPU 版、ポート 50021）を前提にし、起動の例は `docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest`。
- エンジンの URL は、環境変数 `VOICEVOX_URL` が空でなければその値、なければ設定の `voicevoxUrl`（[cli.md](cli.md) の「設定」）、どちらもなければ `http://127.0.0.1:50021`。末尾の `/` は除いて使う。
- 呼び方は次のとおり。スライドは `script.yaml` の順に1枚ずつ合成する。
  1. `GET <URL>/speakers` で話者の一覧を取る。1回の `render` で取るのは1回だけ。
  2. 一覧の話者の `name` が `voice.speaker` に、その `styles[].name` が `voice.style` に一致するスタイルの `id` を、話者の ID として使う。
  3. `POST <URL>/audio_query?text=<台本>&speaker=<ID>` で合成の設定の JSON を受け取り、その `speedScale` を `voice.speed` に書き換える。
  4. `POST <URL>/synthesis?speaker=<ID>` に 3 の JSON を渡し、WAV を受け取る。
- 話者とスタイルが一覧に見つからないときは、音声を1つも作らずに終了コード 1、`error.code` が `speaker-not-found` で終わり、使える話者とスタイルを標準エラーに1話者1行、`<話者の名前>（<スタイルの名前>、<スタイルの名前>、…）`（例 `ずんだもん（ノーマル、あまあま）`）の形で出す。
- 話者の確認（一覧を取ること）は、合成が要るスライドがあるときだけ行う。
- 要求ごとのタイムアウトは 120 秒。接続を拒まれた、名前を解決できない、タイムアウトしたときは、終了コード 1、`error.code` が `tts-unavailable` で終わる。`error.message`（`--json` でないときは標準エラー）は `VOICEVOX が起動していません。VOICEVOX を起動してから、もう一度実行してください（接続先: <URL>）。起動の例: docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest`。
- エンジンが HTTP の 4xx か 5xx を返したとき、または受け取った音声が WAV として読めないときは、終了コード 1、`error.code` が `tts-failed` で終わる。HTTP の誤りなら `error.message` に状態コードを入れる。
- クレジットの文言は `VOICEVOX:<話者の名前>`（例 `VOICEVOX:ずんだもん`）。

### 音声のキャッシュ

- `skip` が `false` のスライドごとにキーを作り、`audio/<番号>.json` の `key` が同じで `audio/<番号>.wav` があれば、エンジンを呼ばずにそれを使う。
- キーが違う、どちらかのファイルがないときは、エンジンを呼んで作り直し、`.wav` と `.json` を書く。
- `skip` が `true` のスライドは音声を作らず、`audio/` にその番号のファイルを作らない。
- 音声の長さは、作った WAV のヘッダー（`fmt` のバイトレートと `data` の大きさ）から求める。
- 書き込みは、`.wav` を一時ファイルに書いてから置き換え、そのあとで `.json` を書く。`.json` があれば、対になる `.wav` は書き終わっている。途中で失敗したときは、書きかけのファイルを `audio/` に残さず、作り直せなかったスライドの `.json` は前のまま（または無いまま）にする。次の `render` はそのスライドを作り直す。
- 合成が要るスライドが1つもない（すべてキャッシュにある）ときは、エンジンにつながない（話者の一覧も取りに行かない）。VOICEVOX が止まっていても、台本を変えていなければ `render` できる。

### 前提の確認

`render` は音声を作る前に `<target>`（[cli.md](cli.md) の「対象の指定」）を解決し、`script.yaml` を検証する（[script.md](script.md) の「検証（validate）」）。誤りがあるか未記入のスライドがあれば、エンジンに1回も要求せずに終了コード 1 で終わる。

- 誤りなら `error.code` は `invalid-script`。`--json` のときは、`validate` と同じ `errors` と `missingNarration` を出力に足す。`--json` でないときは、`validate` と同じ形で誤りを標準エラーに出す。
- 誤りがなく未記入のスライドがあれば `error.code` は `narration-missing` で、`error.message` に `未記入のスライド: <番号>, <番号>`（例 `未記入のスライド: 2, 5`）を入れる。

## 受け入れ条件

- **TTS-001**: 模した VOICEVOX（`VOICEVOX_URL` で指す）で、`skip` が `false` の2枚の `script.yaml` を `render` したとき、`audio/001.wav`・`audio/002.wav` と、`key` と `duration` を持つ `.json` ができ、模したエンジンに各スライドの台本が渡る
- **TTS-002**: `voice.speaker: ずんだもん`・`voice.style: ノーマル`・`voice.speed: 1.2` のとき、模したエンジンへの合成の要求が、話者の一覧で「ずんだもん」「ノーマル」に当たる ID と、速さ 1.2 を使う
- **TTS-003**: 一度 `render` した作業フォルダで、何も変えずにもう一度 `render` したとき、模したエンジンへの合成の要求が0回になる
- **TTS-004**: TTS-003 のあと2枚目の台本だけを直して `render` したとき、合成の要求は2枚目の分の1回だけになる
- **TTS-005**: TTS-003 のあと `voice.speed` を変えて `render` したとき、すべてのスライドの音声が作り直される
- **TTS-006**: 話者の一覧にない `voice.speaker` のとき、合成の要求が0回で、終了コード 1、`error.code` が `speaker-not-found` になり、標準エラーに使える話者の名前が出る
- **TTS-007**: `VOICEVOX_URL` がつながらない先のとき、終了コード 1、`error.code` が `tts-unavailable` になる
- **TTS-008**: 未記入のスライドがある `script.yaml` を `render` したとき、合成の要求が0回で、終了コード 1、`error.code` が `narration-missing` になり、`error.message` にそのスライドの番号が入る
- **TTS-009**: `skip: true` のスライドの音声は作らない（`audio/` にそのスライドの番号のファイルができない）
- **TTS-010**: 一度 `render` した作業フォルダで、何も変えずに `VOICEVOX_URL` をつながらない先にして `render` したとき、終了コード 0 で動画ができる
- **TTS-011**: `voice.speed: 3` の（誤りのある）`script.yaml` を `--json` 付きで `render` したとき、模したエンジンへの要求が0回で、終了コード 1、`error.code` が `invalid-script` になり、出力の `errors` に `path` が `voice.speed` の誤りが入る
- **TTS-012**: 模したエンジンが合成の要求に 500 を返すとき、`--json` 付きで `render` すると、終了コード 1、`error.code` が `tts-failed` になり、`error.message` に `500` が入る
- **TTS-013**: 模したエンジンが合成の要求に WAV でない中身を返すとき、`--json` 付きで `render` すると、終了コード 1、`error.code` が `tts-failed` になる
- **TTS-014**: `VOICEVOX_URL` が空で、設定の `voicevoxUrl` が模したエンジンの URL のとき、`render` の要求がその模したエンジンに届く。`VOICEVOX_URL` も別の模したエンジンを指すときは、`VOICEVOX_URL` の側にだけ届く
- **TTS-015**: `VOICEVOX_URL` がつながらない先のとき、`--json` 付きの `error.message` と、`--json` なしの標準エラーに、`docker run` で始まる VOICEVOX の起動の例と接続先の URL が入る
- **TTS-016**: 一度 `render` した作業フォルダで、何も変えずにもう一度 `render` したとき、模したエンジンへの要求（話者の一覧を含む）が0回になる
- **TTS-017**: 模したエンジンが 24000 Hz・モノラル・16 bit で 1.5 秒の WAV を返すとき、その音声の `.json` の `duration` が `1.5` になる
- **TTS-018**: 2枚の `script.yaml` を `render` したとき、模したエンジンへの話者の一覧の要求は1回だけになる
- **TTS-019**: 話者の一覧にない `voice.speaker` のとき、標準エラーに、模したエンジンの各話者が `<話者の名前>（<スタイルの名前>、…）` の形の1行で出る（例 `ずんだもん（ノーマル、あまあま）`）
- **TTS-020**: 一度 `render` した作業フォルダで2枚目の台本を直し、模したエンジンが合成の要求に 500 を返すとき、`render` は終了コード 1 になり、`audio/` には `001`・`002` の `.wav` と `.json` 以外のファイルが残らず、`audio/002.json` の `key` は前のままになる。そのあと模したエンジンを直して `render` すると、合成の要求は2枚目の分の1回になる
