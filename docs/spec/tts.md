# 読み上げ

## 概要

`render`（[video.md](video.md)）は、まずスライドごとの台本を読み上げの音声にする。既定のエンジンは、使う人の手元で動く VOICEVOX エンジンの HTTP API で、既定の話者はずんだもん。`voice.engine` で、Google の Gemini API の音声生成（Gemini TTS）も選べる。どちらのエンジンも共通の形で呼ぶ。台本を直したスライドだけ音声を作り直す。

## 用語

- **エンジン**: 読み上げの実装。共通の形は「台本と声の設定（`voice`）→ 音声ファイルと長さ（秒）」「声の設定 → クレジットの文言」「話者とスタイル（Gemini では声の名前）の一覧」の3つ。エンジンの名前（`voice.engine`）から実装を選ぶ。使えるエンジンの名前は `voicevox` と `gemini`。`voice.engine` を省くと `voicevox`。
- **スライドの番号**: `script.yaml` の `slides` の順に1から振る番号。`skip: true` のスライドも数える。ファイル名では3桁にする（例 `001`）。
- **音声のファイル**: 作業フォルダの `audio/<3桁の番号>.wav` と、作ったときの情報 `audio/<3桁の番号>.json`。`.json` は `{"key": "<キー>", "duration": <秒>}` で、`duration` は小数3桁までの秒。
- **キー**: 次の値（どれも既定値と設定を埋めたあとの値）を、この順の配列にして JSON の文字列にしたものの SHA-256 の16進。同じキーなら同じ音声とみなす。配列の先頭がエンジンの名前なので、エンジンが違えばキーはぶつからない。
  - `voicevox`: エンジン・話者・スタイル・速さ・台本
  - `gemini`: エンジン・モデル・声の名前・指示（`voice.instruction`）・速さ・台本
- **Gemini の API キー**: 環境変数 `GEMINI_API_KEY` の値（前後の空白を除いたもの）。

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

### Gemini

`voice.engine` が `gemini` のとき、Google の Gemini API の音声生成で台本を読み上げる。話者は1人だけ（複数の話者の掛け合いは扱わない）。

#### キー

- API キーは環境変数 `GEMINI_API_KEY` だけから読み、前後の空白を除いて使う。設定ファイル・`script.yaml`・引数・`GOOGLE_API_KEY` からは読まない（設定に API キーのキーはない。[cli.md](cli.md) の「設定」）。
- 合成が要るスライドがあって、`GEMINI_API_KEY` が未設定か空（空白だけを含む）のときは、音声を1つも作らず、API に1回も要求せずに、終了コード 1、`error.code` が `gemini-api-key-missing` で終わる。`error.message`（`--json` でないときは標準エラー）は `Gemini の API キーがありません。環境変数 GEMINI_API_KEY に設定してから、もう一度実行してください`。
- キーは HTTP のヘッダー `x-goog-api-key` で送り、要求の URL（path と query）には入れない。
- キーの値は、標準出力・標準エラー・`--json` の出力・`error.message`・`audio/*.json`・作業フォルダと設定のフォルダのファイル・一時ファイルのどこにも書かない。`error.message` に API の応答の `error.message` を入れるときは、キーの値と同じ文字列を `***` に置き換える。

#### 声

- `voice.speaker` は Gemini の声の名前。既定は `Kore`。使える名前は、Google の公式の文書（Gemini API の音声生成の「Voice options」）の一覧を固定の表として持つ次の名前で、大文字と小文字を区別する: `Zephyr`・`Puck`・`Charon`・`Kore`・`Fenrir`・`Leda`・`Orus`・`Aoede`・`Callirrhoe`・`Autonoe`・`Enceladus`・`Iapetus`・`Umbriel`・`Algieba`・`Despina`・`Erinome`・`Algenib`・`Rasalgethi`・`Laomedeia`・`Achernar`・`Alnilam`・`Schedar`・`Gacrux`・`Pulcherrima`・`Achird`・`Zubenelgenubi`・`Vindemiatrix`・`Sadachbia`・`Sadaltager`・`Sulafat`。
- 表にない名前のときは、ネットワークを使わず、API に要求する前に、音声を1つも作らずに終了コード 1、`error.code` が `speaker-not-found` で終わり、使える声の名前を標準エラーに1行に1つ出す。

#### モデル

- 使うモデルは、`script.yaml` の `voice.model` → 設定の `geminiModel`（[cli.md](cli.md) の「設定」）→ 既定 `gemini-3.8-flash-tts` の順に、最初にあるもの。既定の値は Google の公式の文書で確かめたもの（確かめた日と出典は docs/adr/2026-12-03-gemini-tts-engine.md）。

#### 呼び方

- 呼び先の origin は、環境変数 `BANGER2MOVIE_GEMINI_API_URL` が空でなければその値（末尾の `/` は除く）、なければ `https://generativelanguage.googleapis.com`。
- スライドは `script.yaml` の順に1枚ずつ（並列にせず）、`POST <origin>/v1beta/models/<モデル>:generateContent` で合成する。本文は JSON で、`contents` に送る文、`generationConfig.responseModalities` に `["AUDIO"]`、`generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` に声の名前を入れる。
- 送る文: 指示があれば `<指示>: <台本>`、なければ台本だけ。指示は、`voice.instruction`（空文字・空白だけは指示なし）と速さの指定を、この順に `. ` でつないだもの。
- 速さ: Gemini の API には速さの項目がないため、`voice.speed` が `1.0` でないときは、速さの指定 `Speak at about <speed>x the normal speed`（例 `Speak at about 1.2x the normal speed`）を指示に足す。`1.0` のときは何も足さない。音声の時間を伸び縮みさせる処理はしない。指示の文で伝えるため、実際の速さの効き方には幅がある。
- 要求ごとのタイムアウトは 120 秒。

#### 音声の読み取り

- 応答の `candidates[0].content.parts[]` のうち `inlineData` を持つものの `data`（base64）を読む。
- `inlineData.mimeType` が `audio/wav`（または `audio/x-wav`）のときは、読んだバイト列をそのまま `audio/<番号>.wav` にする（モデルによっては既定で RIFF/WAV を返すため）。
- ほかのときは PCM（16 bit・リトルエンディアン・1チャンネル）として読む。サンプリング周波数は `inlineData.mimeType`（例 `audio/L16;codec=pcm;rate=24000`）の `rate`（正の整数）、なければ 24000。PCM に 44 バイトの RIFF/WAV のヘッダーを付けて `audio/<番号>.wav` にする。
- 長さは「音声のキャッシュ」と同じく WAV のヘッダーから求める。WAV として読めないときは、下の音声がないときと同じ誤りにする。
- 応答に `inlineData` がない（`finishReason` が `SAFETY`・`OTHER` などのとき）、PCM が 0 バイト、`data` が base64 として読めないときは、再試行せずに終了コード 1、`error.code` が `tts-failed` で終わる。`error.message` は `Gemini から音声が返りませんでした（スライド <番号>、finishReason: <値、なければ なし>）`。

#### 再試行

- HTTP の 429・500・503 のときだけ再試行する。再試行は最大 3 回（最初と合わせて最大 4 回の要求）。
- 待ちは 2・4・8 秒。応答に `Retry-After`（整数の秒。日時の形は使わない）か、本文の `error.details` の `google.rpc.RetryInfo` の `retryDelay`（例 `30s`）があれば、その秒数（60 秒を上限に切り詰める）を使う。
- 待ちの合計の上限は 60 秒で、次の待ちを足すと上限を超えるときは、待たずにそこで止める。
- 再試行の前に、標準エラーに `Gemini が混み合っています。<秒>秒待って再試行します（<回数>/3）` を1回ごとに1行出す（`--json` のときも出す）。
- 環境変数 `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS`（正の整数。既定 1000）を「1 秒に当たるミリ秒」とし、待ち・`Retry-After`・`retryDelay`・合計の上限のすべてに掛ける。標準エラーに出す秒数は掛ける前の値。
- 再試行をやめたとき、最後の応答が 429 なら終了コード 1、`error.code` が `tts-quota-exceeded`、`error.message` が `Gemini の割り当て（クォータ）を超えました。しばらく待つか、Google AI Studio で利用の枠を確かめてください（HTTP 429）`。500・503 なら `tts-failed` で、`error.message` に状態コードを入れる。

#### 誤りの形

- 接続を拒まれた、名前を解決できない、タイムアウトしたときは、終了コード 1、`error.code` が `tts-unavailable`。`error.message` は `Gemini につながりません。ネットワークを確かめてから、もう一度実行してください（接続先: <origin>）`。
- 次は再試行せずに、終了コード 1、`error.code` が `tts-failed` で終わる。
  - 401・403、または 400 で `error.details` の `reason` が `API_KEY_INVALID`: `Gemini の API キーが使えません（HTTP <状態コード>）。キーを確かめてください`
  - 404: `モデルが見つかりません: <モデル>。voice.model か config set geminiModel で変えてください`
  - そのほかの 4xx: 状態コードと、応答の `error.message`（キーを伏せたもの）
- 途中で失敗したときの音声のファイルの扱いは「音声のキャッシュ」のとおり。

#### クレジット

- クレジットの文言は `読み上げ: Google Gemini TTS`（モデルと声の名前は入れない）。

### 音声のキャッシュ

- `skip` が `false` のスライドごとにキーを作り、`audio/<番号>.json` の `key` が同じで `audio/<番号>.wav` があれば、エンジンを呼ばずにそれを使う。
- キーが違う、どちらかのファイルがないときは、エンジンを呼んで作り直し、`.wav` と `.json` を書く。
- `skip` が `true` のスライドは音声を作らず、`audio/` にその番号のファイルを作らない。
- 音声の長さは、作った WAV のヘッダー（`fmt` のバイトレートと `data` の大きさ）から求める。
- 書き込みは、`.wav` を一時ファイルに書いてから置き換え、そのあとで `.json` を書く。`.json` があれば、対になる `.wav` は書き終わっている。途中で失敗したときは、書きかけのファイルを `audio/` に残さず、作り直せなかったスライドの `.json` は前のまま（または無いまま）にする。次の `render` はそのスライドを作り直す。
- キーはエンジンごとの並びなので、`voice.engine` を切り替えるとすべてのスライドを作り直す。Gemini では、モデル（設定の `geminiModel` の変更を含む）・声・指示・速さ・台本のどれかが変わったスライドを作り直す。
- 合成が要るスライドが1つもない（すべてキャッシュにある）ときは、エンジンにつながない（VOICEVOX の話者の一覧も取りに行かず、Gemini の API キーも確かめない）。VOICEVOX が止まっていても、`GEMINI_API_KEY` がなく Gemini につながらなくても、台本と声の設定を変えていなければ `render` できる。

### 前提の確認

`render` は音声を作る前に `<target>`（[cli.md](cli.md) の「対象の指定」）を解決し、`script.yaml` を検証する（[script.md](script.md) の「検証（validate）」）。誤りがあるか未記入のスライドがあれば、エンジンに1回も要求せずに終了コード 1 で終わる。

- 誤りなら `error.code` は `invalid-script`。`--json` のときは、`validate` と同じ `errors` と `missingNarration` を出力に足す。`--json` でないときは、`validate` と同じ形で誤りを標準エラーに出す。
- 誤りがなく未記入のスライドがあれば `error.code` は `narration-missing` で、`error.message` に `未記入のスライド: <番号>, <番号>`（例 `未記入のスライド: 2, 5`）を入れる。

そのあと合成が要るスライドがあれば、エンジンの前提を確かめる（ffmpeg の確認との順は [video.md](video.md) の「確認の順」）。

- `voicevox`: エンジンにつながるか（`tts-unavailable`）と話者（`speaker-not-found`）。
- `gemini`: API キー（`gemini-api-key-missing`）、続けて声の名前（`speaker-not-found`）。どちらも API に要求する前に確かめる。`validate` は API キーを確かめない。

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
- **TTS-021**: `voice.engine: gemini`・`voice.speaker: Puck`・`voice.instruction: 明るく` の2枚の `script.yaml` を、ダミーの `GEMINI_API_KEY` と模した Gemini（`BANGER2MOVIE_GEMINI_API_URL` で指す）で `render` したとき、`audio/001.wav`・`audio/002.wav` と、`key` と `duration` を持つ `.json` ができ、模した Gemini に `POST /v1beta/models/gemini-3.8-flash-tts:generateContent` が2回届き、本文の `voiceName` が `Puck`、送る文に各スライドの台本と `明るく` が入る
- **TTS-022**: 模した Gemini が `mimeType` `audio/L16;codec=pcm;rate=24000` で 1.5 秒分の PCM を返すとき、`audio/<番号>.wav` を ffprobe で見るとサンプリング周波数が 24000 Hz・1チャンネルで、`.json` の `duration` が `1.5` になり、`video.mp4` の長さが音声の長さと `pause` の合計と 0.2 秒以内で一致する
- **TTS-023**: `voice.engine: gemini` で `voice.speed: 1.2` のとき、模した Gemini に届く送る文に `1.2` を含む速さの指定が入る。`voice.speed` が `1.0` のとき、または省いたときは、速さの指定が入らない
- **TTS-024**: `voice.engine` を省いた `script.yaml` を、模した VOICEVOX と模した Gemini の両方を向けて `render` したとき、模した Gemini への要求が0回で、模した VOICEVOX に合成の要求が届く
- **TTS-025**: `voice.engine: gemini` で `GEMINI_API_KEY` がないとき、または空白だけのとき、`--json` あり・なしのどちらでも、模した Gemini への要求が0回で、終了コード 1、`error.code` が `gemini-api-key-missing` になり、`error.message`（`--json` なしは標準エラー）が `Gemini の API キーがありません。環境変数 GEMINI_API_KEY に設定してから、もう一度実行してください` を含み、`audio/` に音声ができない
- **TTS-026**: `voice.engine: gemini` でダミーの `GEMINI_API_KEY` を渡し、成功したとき、および模した Gemini が 401・429（再試行の上限まで）・500 を返したときのそれぞれで、キーの値が標準出力・標準エラー・`--json` の出力・作業フォルダ（`audio/*.json` を含む）と `XDG_CONFIG_HOME` の下のどのファイルにも現れない。模した Gemini が誤りの応答の `error.message` にキーの値を入れて返すときも同じ
- **TTS-027**: `voice.engine: gemini` で `render` したとき、模した Gemini の記録で、キーが `x-goog-api-key` のヘッダーで届き、要求の path と query にキーが含まれない
- **TTS-028**: `voice.engine: gemini` で一度 `render` した作業フォルダで、何も変えずにもう一度 `render` したとき、模した Gemini への要求が0回になる。`GEMINI_API_KEY` を外し、`BANGER2MOVIE_GEMINI_API_URL` をつながらない先にしても、終了コード 0 で動画ができる
- **TTS-029**: `voice.engine: gemini` の2枚の作業フォルダを一度 `render` したあと、2枚目の台本だけを直すと模した Gemini への要求が1回、`voice.speaker`・`voice.instruction`・`voice.model`・`voice.speed`・設定の `geminiModel` をそれぞれ1つずつ変えると要求がそのたびに2回になる。`script.yaml` の `voice.engine` だけを `voicevox` から `gemini` に書き換えて `render` すると模した Gemini に2回、`gemini` から `voicevox` に戻して `render` すると模した VOICEVOX に合成の要求が2回届く
- **TTS-030**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が1回目に 429、2回目に成功を返すとき、`--json` 付きの `render` が終了コード 0 になり、要求が2回で、標準エラーに `Gemini が混み合っています。2秒待って再試行します（1/3）` が1行出て、標準出力は JSON 1つだけになる
- **TTS-031**: `voice.engine: gemini` で一度 `render` した作業フォルダで2枚目の台本を直し、模した Gemini が 429 を返し続けるとき（`BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1`）、要求がちょうど4回で止まり、終了コード 1、`error.code` が `tts-quota-exceeded` になり、`error.message` に `429` が入り、`audio/` に `001`・`002` の `.wav` と `.json` 以外のファイルが残らず、`audio/002.json` の `key` が前のままになる
- **TTS-032**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が 429 と `Retry-After: 120` を返し続けるとき、標準エラーの再試行の行の秒数がどれも 60 以下で、合計も 60 以下になり、`error.code` が `tts-quota-exceeded` になる。模した Gemini が 429 と `RetryInfo` の `retryDelay: 5s` を返すときは、1回目の再試行の行が `5秒待って` を含む
- **TTS-033**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が 500 を返し続けるとき要求が4回で `error.code` が `tts-failed`（`error.message` に `500`）になる。400 のとき要求が1回で `tts-failed`（`error.message` に `400`）、401 のときと `reason` が `API_KEY_INVALID` の 400 のとき要求が1回で `tts-failed`（`error.message` に `API キーが使えません`）、404 のとき要求が1回で `tts-failed`（`error.message` にモデルの名前）になる
- **TTS-034**: 模した Gemini が、`inlineData` のない応答（`finishReason: SAFETY`）、base64 でない `data`、0 バイトの `data` を返すとき、それぞれ要求が1回で、終了コード 1、`error.code` が `tts-failed` になる。1つ目は `error.message` に `SAFETY` が入る
- **TTS-035**: `voice.engine: gemini` で `BANGER2MOVIE_GEMINI_API_URL` がつながらない先のとき、終了コード 1、`error.code` が `tts-unavailable` になり、`error.message` に接続先が入り、キーの値が入らない
- **TTS-036**: `voice.engine: gemini` で `voice.speaker: ずんだもん` のとき、模した Gemini への要求が0回で、終了コード 1、`error.code` が `speaker-not-found` になり、標準エラーに `Kore` と `Puck` がそれぞれ1行で出る
- **TTS-037**: `voice.engine: gemini` で `voice.model` を省き、設定がないとき、模した Gemini に届く path のモデルが `gemini-3.8-flash-tts` になる。`config set geminiModel m-config` のあとは `m-config`、さらに `voice.model: m-script` を書くと `m-script` になる
