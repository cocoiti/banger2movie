# 読み上げ

## 概要

`render`（[video.md](video.md)）は、まずスライドごとの台本を読み上げの音声にする。既定のエンジンは、使う人の手元で動く VOICEVOX エンジンの HTTP API で、既定の話者はずんだもん。`voice.engine` で、Google の Gemini API の音声生成（Gemini TTS）と、使う人の手元で動く Irodori-TTS のサーバも選べる。どのエンジンも共通の形で呼ぶ。台本を直したスライドだけ音声を作り直す。

## 用語

- **エンジン**: 読み上げの実装。共通の形は「台本と声の設定（`voice`）→ 音声ファイルと長さ（秒）」「声の設定 → クレジットの文言」「話者とスタイル（Gemini では声の名前）の一覧」の3つ。エンジンの名前（`voice.engine`）から実装を選ぶ。使えるエンジンの名前は `voicevox`・`gemini`・`irodori`。`voice.engine` を省くと `voicevox`。`irodori` には話者とスタイルの一覧がない（一覧は空で、`speaker-not-found` は起きない）。
- **スライドの番号**: `script.yaml` の `slides` の順に1から振る番号。`skip: true` のスライドも数える。ファイル名では3桁にする（例 `001`）。
- **音声のファイル**: 作業フォルダの `audio/<3桁の番号>.wav` と、作ったときの情報 `audio/<3桁の番号>.json`。`.json` は `{"key": "<キー>", "duration": <秒>}` で、`duration` は小数3桁までの秒。
- **キー**: 次の値（どれも既定値と設定を埋めたあとの値）を、この順の配列にして JSON の文字列にしたものの SHA-256 の16進。同じキーなら同じ音声とみなす。配列の先頭がエンジンの名前なので、エンジンが違えばキーはぶつからない。
  - `voicevox`: エンジン・話者・スタイル・速さ・台本
  - `gemini`: エンジン・モデル・声の名前・指示（`voice.instruction`）・速さ・台本。話し方（「Gemini」の「話し方（style）」）が空でないときだけ、台本の直前に送る形の版 `speech-metadata-v1` を足す（エンジン・モデル・声の名前・指示・速さ・`speech-metadata-v1`・台本）。話し方が空（指示なしで速さが `1.0`）のときは版を足さない
  - `irodori`: エンジン・モデル・声の説明・話し方（話し方なしのときは `""`）・参照音声の欄・速さ・シード・台本。シードは `voice.seed`（省いたときは既定の `42`）で、数として入る（例 `42`）。参照音声（`voice.reference`）がないときは、参照音声の欄が `""`。参照音声があるときは、声の説明が `""` で、参照音声の欄がそのファイルの中身の SHA-256（16進の小文字、64 桁すべて）。`voice.firstSlideAsReference` が `true` のとき（省いて既定で `true` のときを含む。下の「基準のスライド」）の残りのスライドは、声の説明が `""` で、参照音声の欄が基準のスライドの `audio/<番号>.wav` の中身の SHA-256（16進の小文字、64 桁すべて）。基準のスライドのキーは、`voice.firstSlideAsReference` が `false` のときと同じ
- **参照音声**: Irodori-TTS で声の手本にする音声のファイル。`script.yaml` の `voice.reference` に、作業フォルダの中の相対パスで書く（[script.md](script.md) の「項目の決まり」）。任意で、書かなければ使わない。
- **参照音声の ID**: `banger2movie-<参照音声のファイルの中身の SHA-256 の16進（小文字）の先頭 16 文字>`。サーバに登録する声の名前として使う。基準のスライドの音声を登録するとき（「Irodori-TTS」の「1 枚目の音声を参照音声にする」）は、その `audio/<番号>.wav` の中身の SHA-256 から同じ計算で決める。
- **基準のスライド**: `skip` が `false` のスライドのうち、番号がいちばん小さいもの。`voice.firstSlideAsReference` が `true` のとき、その音声を残りのスライドの声の手本にする。**残りのスライド**は、基準のスライドのほかの、`skip` が `false` のスライド。`voice.firstSlideAsReference` を省いたときの値は、`voice.reference` を書いていなければ `true`、書いていれば `false`（[script.md](script.md) の「項目の決まり」）。この文書で `voice.firstSlideAsReference` が `true`・`false` のときと書くのは、断らないかぎり、この既定を埋めたあとの値のこと。
- **シード**: Irodori-TTS の合成で、初めの雑音を決める整数。`script.yaml` の `voice.seed` に書く（[script.md](script.md) の「項目の決まり」）。省くと `42`。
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

- 使うモデルは、`script.yaml` の `voice.model` → 設定の `geminiModel`（[cli.md](cli.md) の「設定」）→ 既定 `gemini-3.8-flash-tts` の順に、最初にあるもの。既定の値は Google の公式の文書で確かめたもの（確かめた日と出典は docs/adr/2026-12-08-gemini-speech-metadata-style.md）。

#### 呼び方

- 呼び先の origin は、環境変数 `BANGER2MOVIE_GEMINI_API_URL` が空でなければその値（末尾の `/` は除く）、なければ `https://generativelanguage.googleapis.com`。
- スライドは `script.yaml` の順に1枚ずつ（並列にせず）、Gemini の Interactions API `POST <origin>/v1beta/interactions` で合成する。モデルは URL に入れず、本文の `model` で渡す。本文は次の形の JSON。

  ```json
  {
    "model": "<モデル>",
    "input": [
      {
        "type": "user_input",
        "content": [
          {
            "type": "text",
            "text": "<台本>",
            "annotations": [{"type": "speech_metadata", "style": "<話し方>"}]
          }
        ]
      }
    ],
    "response_format": {"type": "audio"},
    "generation_config": {"speech_config": [{"voice": "<声の名前>"}]}
  }
  ```

- `input[0].content[0].text` には台本だけを、書かれたままの文字列で入れる。指示と速さは台本に混ぜず、`annotations[0].style` にだけ入れる（API は `text` をそのまま読み上げるので、`text` に入れた指示は読み上げられる）。
- 話し方（下の「話し方（style）」）が空のときは `annotations` を付けない。
- `response_format` に `mime_type` は付けない。`stream`・`contents`・`systemInstruction`・`generationConfig` は送らない。
- 要求ごとのタイムアウトは 120 秒。

#### 話し方（style）

- 話し方（`annotations[0].style` に入れる文字列）は、次の2つを、あるものだけ、この順に `. ` でつないだもの。どちらもなければ空。
  1. 指示: `voice.instruction`。空文字・空白だけは指示なし。指示があるときは、書かれたままの文字列（訳したり切り詰めたりしない）。
  2. 速さの句: `voice.speed` が `1.0` でないときの `Speak at about <speed>x the normal speed`（例 `Speak at about 1.2x the normal speed`）。`1.0` のときはなし。
- 例: `voice.instruction: 明るく`・`voice.speed: 1.2` のとき `明るく. Speak at about 1.2x the normal speed`。
- Gemini の API には速さの数値の項目がないため、速さは話し方の句で伝える。音声の時間を伸び縮みさせる処理はしない。句で伝えるため、実際の速さの効き方には幅がある。

#### 音声の読み取り

- 応答の `steps[]` のうち `type` が `model_output` のものの `content[]` で、`type` が `audio` のものを順に集め、最後のものの `data`（base64）を読む。
- 読んだバイト列の先頭 4 バイトが `RIFF` のときは、そのまま `audio/<番号>.wav` にする。
- そうでないときは PCM（16 bit・リトルエンディアン・1チャンネル）として読み、44 バイトの RIFF/WAV のヘッダーを付けて `audio/<番号>.wav` にする。サンプリング周波数は、その content の `mime_type`（例 `audio/L16;codec=pcm;rate=24000`）に `rate=<正の整数>` があればその値、なければ 24000。
- 長さは「音声のキャッシュ」と同じく WAV のヘッダーから求める。
- 音声の content がない、`data` が base64 として読めない、読んだバイト列が 0 バイト、WAV として読めないときは、再試行せずに終了コード 1、`error.code` が `tts-failed` で終わる。`error.message` は `Gemini から音声が返りませんでした（スライド <番号>、finishReason: <値>）`。`<値>` は、応答の最上位の `status` が文字列ならその値、なければ `なし`。

#### 再試行

- HTTP の 429・500・503 のときだけ再試行する。再試行は最大 3 回（最初と合わせて最大 4 回の要求）。429 と 500・503 が混ざるときも、回数は共通で数える。
- 429（1 分あたりの要求数の上限が主なので、待って続ける）:
  - 待ちの秒数は、応答の `Retry-After`（整数の秒。日時の形は使わない）があればその値、なければ本文の `error.details` の `google.rpc.RetryInfo` の `retryDelay`（`^\d+(\.\d+)?s$` の形だけを読み、小数は切り上げる。例 `30s`）、どちらもない・読めない・0 以下のときは 60 秒。そのうえで 1 秒を足す（例: `retryDelay: 5s` なら 6 秒、どちらもなければ 61 秒、`Retry-After: 10` と `retryDelay: 30s` の両方があれば 11 秒）。
  - 1 回の待ちの上限は 65 秒（1 秒を足したあとの値で比べる）。上限を超えるとき（例 `retryDelay: 300s`。1 日の枠などで、待っても続かない）は、待たずにそこで止める。`retryDelay: 64s` は 65 秒待って続け、`retryDelay: 65s` は待たずに止める。
  - 日の上限: 本文の `error.details` の `google.rpc.QuotaFailure` の `violations[]` に、`quotaId` が `PerDay` を含むもの（例 `GenerateRequestsPerDayPerProjectPerModel-FreeTier`）があるとき、または上の「1 回の待ちの上限」を超えるときは、日の上限として扱い、待たずにそこで止める（`待って続けます` の行は出さない）。`quotaId` が `PerDay` を含むときは、待ちの秒数が短くても止める。
  - 待つ前に、標準エラーに `Gemini の 1 分あたりの要求数の上限に達しました。<秒>秒待って続けます（<回数>/3）` を1回ごとに1行出す（`--json` のときも出す。標準出力は JSON 1つだけのまま）。`<秒>` は 1 秒を足したあとの値。
- 500・503:
  - 待ちは、再試行の 1・2・3 回目でそれぞれ 2・4・8 秒。応答に `Retry-After`（整数の秒。日時の形は使わない）か、本文の `error.details` の `google.rpc.RetryInfo` の `retryDelay`（例 `30s`）があれば、その秒数（60 秒を上限に切り詰める）を使う。
  - 500・503 の待ちの合計の上限は 60 秒で、次の待ちを足すと上限を超えるときは、待たずにそこで止める。この合計には 429 の待ちを足さない（429 の待ちは 1 回 65 秒の上限だけで比べる）。
  - 再試行の前に、標準エラーに `Gemini が混み合っています。<秒>秒待って再試行します（<回数>/3）` を1回ごとに1行出す（`--json` のときも出す）。
- どちらの行の `<回数>` も、共通で数えた再試行の回数（1〜3）。
- 環境変数 `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS`（正の整数。既定 1000）を「1 秒に当たるミリ秒」とし、429 と 500・503 の実際に待つ時間に掛ける。標準エラーに出す秒数と、上限との比較は、掛ける前の秒で行う。
- 日の上限で止めたときは、終了コード 1、`error.code` が `tts-quota-exceeded`、`error.message` が `今日の Gemini の無料枠（1 日 <回数> 回）を使い切りました。<再開できる時刻> 以降にもう一度実行してください。作り終えたスライドの音声は残るので、次は続きから作れます（HTTP 429）`。
  - `<回数>` は、`quotaId` が `PerDay` を含む最初の violation の `quotaValue`（数字だけの文字列か正の整数。例 `10`）。読めなければ `（1 日 <回数> 回）` を省く。
  - `<再開できる時刻>` は、今の時刻に待ちの指定（`Retry-After`、なければ `retryDelay`。小数は切り上げ、1 秒は足さない）を足した手元の時刻の `YYYY-MM-DD HH:MM`（秒は分に切り上げる）。待ちの指定がない・読めない・0 以下のときは `明日（太平洋時間の 0 時）`。
  - それまでに作り終えたスライドの音声は「音声のキャッシュ」のとおり残り、次の `render` は続きから作る。
- 再試行をやめたとき（3 回の再試行を使い切った、または 500・503 の合計の上限で待たずに止めた）の誤りは、最後の応答の状態コードで決める。429 なら終了コード 1、`error.code` が `tts-quota-exceeded`、`error.message` が `Gemini の割り当て（クォータ）を超えました。しばらく待つか、Google AI Studio で利用の枠を確かめてください（HTTP 429）`。500・503 なら `tts-failed` で、`error.message` に状態コードを入れる。

#### 誤りの形

- 接続を拒まれた、名前を解決できない、タイムアウトしたときは、終了コード 1、`error.code` が `tts-unavailable`。`error.message` は `Gemini につながりません。ネットワークを確かめてから、もう一度実行してください（接続先: <origin>）`。
- 次は再試行せずに、終了コード 1、`error.code` が `tts-failed` で終わる。
  - 401・403、または 400 で `error.details` の `reason` が `API_KEY_INVALID`: `Gemini の API キーが使えません（HTTP <状態コード>）。キーを確かめてください`
  - 404: `モデルが見つかりません: <モデル>。voice.model か config set geminiModel で変えてください`
  - そのほかの 4xx: 状態コードと、応答の `error.message`（キーを伏せたもの）
- 途中で失敗したときの音声のファイルの扱いは「音声のキャッシュ」のとおり。

#### クレジット

- クレジットの文言は `読み上げ: Google Gemini TTS`（モデルと声の名前は入れない）。

#### 声のそろい方

Gemini では、1本の動画の中でスライドが変わっても声がそろうことを保証しない。CLI はスライドごとに別の要求で合成する。

- 定義済みの声（`Kore` など）でも、声の高さ・調子が要求ごと（スライドごと）に揺れうる。
- CLI は揺れを抑える項目を送らない。要求の本文に `seed`・`temperature` を足さず、前のスライドの回を引き継がず（`previous_interaction_id` を送らない）、声を作る API（`POST /v1beta/voices`）を使わない。`generation_config` は `speech_config` だけのまま。理由・公式の文書で確かめたこと・実測は docs/adr/2026-12-08-gemini-voice-consistency.md。
- 揺れを小さくする使い方: `voice.instruction` を空か短い 1 句にして全スライドで同じにする。長い指示や箇条の多い指示を書かない。
- 揺れが気になるときの選び方: `voicevox`（話者が固定）か、すべてのスライドに seed を送る `irodori`（下の「Irodori-TTS」の「声のそろい方」）。
- 台本を 1 枚だけ直すと、その 1 枚だけを別の要求で作り直すので、その 1 枚の調子が前後と変わりうる。全部を同じ回で作り直したいときは `audio/` を消す。
- CLI は声のそろい方を測らず、揺れを知らせる行も出さない。

#### README と SKILL への記載

- リポジトリの `README.md`（英語）の Gemini の読み上げの説明に、次を書く。
  - `voice.instruction` は話し方の短い指示で、台本には混ざらず、読み上げられないこと（`not read aloud`）。多くの場合は指示なしで足りること。例 `落ち着いた、聞き取りやすい声で`。
  - 指示か速さを使って、話し方を台本と分けて送る前の版で作った音声は、次の `render` で作り直されること（`re-synthesized`）。
  - 無料枠などで 1 分あたりの要求数の上限（`rate limit`）に達したときは、1 分ほど待って（`wait`）続け、待ちの行が標準エラーに出ること。
  - 無料枠は 1 日 1 モデル 10 回（`10 requests per day`。2026-12-08 時点で、変わりうる）で、1 枚 1 回なので 10 枚の資料なら 1 日 1 本が目安であること。日の上限（`daily limit`）では止まり、次の日に続きから作れること。
  - 声がスライドごとに揺れうること（`vary`。声の高さがスライドごとに目立って変わることがある、と書き、実測の数値は書かない）と、公式の文書に声を固定する方法（`seed`）が見つからなかったこと（確かめた日 `2026-12-08` を同じ段落に）。
  - 揺れを小さくする使い方: `voice.instruction` を空か短い（`short`）1 句にして全スライドで同じにすること。
  - 揺れが気になるときは `voicevox` か `irodori` を選ぶこと。
  - 台本を 1 枚だけ直すとその 1 枚の調子が変わりうること。全部を同じ回で作り直したいときは `audio/` を消すこと。
- スキル（`SKILL.md`）に書くことは [skill.md](skill.md) の「スキルの中身」。

### Irodori-TTS

`voice.engine` が `irodori` のとき、使う人が手元で動かす Irodori-TTS のサーバで台本を読み上げる。声は、名前の一覧から選ぶのでなく、声の説明（文）と話し方（文）で決める。声の説明の代わりに、参照音声（下の「参照音声」）で決めることもできる。話者とスタイルの一覧がないので、`speaker-not-found` は起きない。

#### 置き場所と URL

- エンジンは、公式の Aratako/Irodori-TTS-Server（OpenAI 互換の HTTP サーバ）で、使う人が手元で立てる別のプロセス。CLI はサーバを起動も停止もしない。起動の例は `uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088`。
- サーバの URL は、環境変数 `IRODORI_URL` が空でなければその値、なければ設定の `irodoriUrl`（[cli.md](cli.md) の「設定」）、どちらもなければ `http://127.0.0.1:8088`。末尾の `/` は除いて使う。
- API キーは扱わない。サーバはキーなしで立てる前提で、環境変数 `IRODORI_API_KEY` は読まず、設定にキーのためのキーもない。要求に `Authorization` のヘッダーは付けない。

#### 声の説明と話し方

- 声の説明は `voice.voiceCaption`。省くと `落ち着いた、聞き取りやすい女性の声`。書かれたままの文字列で送る（前後の空白も除かない）。空文字・空白だけは `validate` の誤り（[script.md](script.md) の「検証（validate）」）。参照音声があるときは、声の説明を書けず、既定も使わない（下の「参照音声」）。
- 話し方は `voice.styleCaption`。省くと `穏やかに、はっきりと話す`。書かれたままの文字列で送る。空文字・空白だけは「話し方なし」。
- 速さは `voice.speed` の数を、そのままサーバの `speed` に渡す。CLI は音声の時間を伸び縮みさせず、効き方はサーバに任せる。
- 声の説明と話し方は台本と別の項目で送るので、読み上げられない。

#### モデル

- サーバに渡すモデルの名前は、`script.yaml` の `voice.model`、なければ `irodori-tts`。設定の `geminiModel` は使わない（モデルのための設定のキーはない）。
- モデルの実体（チェックポイント）はサーバの起動のしかたで決まり、CLI からは見えない。サーバのチェックポイントを変えたときは、使う人が作業フォルダの `audio/` を消すか、`voice.model` の名前を変えて、音声を作り直す。

#### 呼び方

- 合成が要るスライドを、`script.yaml` の順に1枚ずつ（並列にせず）、`POST <URL>/v1/audio/speech` で合成する。ヘッダーは `Content-Type: application/json`。本文は次の形の JSON。

  ```json
  {
    "model": "<モデル>",
    "input": "<台本>",
    "voice": "none",
    "response_format": "wav",
    "speed": <voice.speed>,
    "irodori": {"voice_caption": "<声の説明>", "style_caption": "<話し方>", "seed": <voice.seed>}
  }
  ```

- `input` には台本だけを、書かれたままの文字列で入れる。声の説明・話し方・速さの句は足さない。
- 話し方なしのときは `irodori.style_caption` を入れない。
- `irodori.seed` は必ず送る。値はシード（`voice.seed`、省いたときは `42`）で、JSON の整数で入れる（`0` も整数の `0` のまま送る）。参照音声のあり・なし、話し方のあり・なしによらず送るので、`irodori` は常に本文に入る。1回の `render` のどのスライドにも同じ値を送る（下の「声のそろい方」）。
- 参照音声がないとき、基準のスライドと、`voice.firstSlideAsReference` が `false` のときのすべてのスライドは、`voice` を `"none"` で送る。省くとサーバの既定の声の設定に左右されるため。参照音声があるときの `voice` と `irodori` の中身は、下の「参照音声」のとおり。`voice.firstSlideAsReference` が `true` のとき（省いて既定で `true` のときを含む）の残りのスライドの `voice` と `irodori` の中身は、下の「1 枚目の音声を参照音声にする」のとおり。
- `stream_format` と、`irodori` のそのほかの項目（`num_steps` など）は送らない。`irodori` に入るのは `voice_caption`・`style_caption`・`seed` だけ。応答のヘッダー `X-Irodori-Seed` は読まない。
- 要求ごとのタイムアウトは、合成が 600 秒（初回のモデルの読み込みと、サーバの側の待ちを含むため）、`/health` が 30 秒、参照音声の登録が 60 秒。この待ちは、書いたとおりの長さで効く。
  - 通信の層には、応答のヘッダーを待つ時間と本文を待つ時間に、それぞれ既定の上限（300 秒）がある。これに先に切られないよう、Irodori の要求（`/health`・参照音声の登録・合成）は、どれも1回の `render` で1つの接続の設定を通して送り、その設定のヘッダーの待ちと本文の待ちを、合成・`/health`・参照音声の登録の待ちのうち最も長いものにする（既定では 600 000 ミリ秒。合成の待ちを 1 500 ミリ秒にしたときは 60 000、900 000 にしたときは 900 000）。接続を始めるときの待ちは指定せず、通信の層の既定（10 秒）のままにする。
  - 合成の待ちだけ、環境変数 `BANGER2MOVIE_IRODORI_TIMEOUT_MS`（ミリ秒）で変えられる（CPU で動かして遅いサーバで延ばすため、テストで縮めるため）。値が数字だけ（`0`〜`9`）で 1 以上のとき、その値を使う（先頭の `0` は許す。2 147 483 647 を超える値は 2 147 483 647 にする）。それ以外（未設定・空・`0`・負の数・小数・数字以外）は 600 000 として扱う。`/health` と参照音声の登録の待ちは変わらず、合成の待ちを縮めても一緒に縮まない。再試行の待ちの `BANGER2MOVIE_IRODORI_RETRY_WAIT_MS`（「誤りと再試行」）とは別で、掛け合わせない。
  - `render` は、成功しても失敗しても、終わる前に Irodori への接続を閉じる。時間切れのあともサーバが応答を返し続けていても、その応答を待たずに終わる。
- VOICEVOX・Gemini の要求と資料の取得（[fetch.md](fetch.md)）は、通信の層の既定の上限のまま送る。それぞれの要求ごとの待ち（120 秒・120 秒・30 秒）は、その上限（300 秒）より短くしておく。

#### 参照音声

`voice.reference` があるとき、そのファイルをサーバに登録し、登録した声で読み上げる。使ってよいのは、本人の許可がある声だけ。CLI は許可があるかを確かめられないので、下の知らせる行を出し、エージェントには人に確かめる決まりを課す（[skill.md](skill.md) の「スキルの中身」）。

- 登録は、合成が要るスライドがある `render` で、`GET <URL>/health` が通ったあと、最初の合成の要求の前に、1回の `render` で1回だけ行う。合成が要るスライドが1つもないときは登録しない（「音声のキャッシュ」）。`validate` は登録しない。
- 登録の要求は `POST <URL>/v1/audio/voices`。本文は `multipart/form-data` で、次の2つの部分だけを持つ。`Authorization` のヘッダーは付けない。
  - `voice_id`: 参照音声の ID（「用語」）。
  - `file`: 参照音声のファイルの中身（バイト列をそのまま）。ファイル名は `reference<元の拡張子を小文字にしたもの>`（例 `ref/Me.WAV` なら `reference.wav`）。元のファイル名とフォルダの名前はサーバに送らない。
- 応答は、状態コードが 2xx か 409 なら成功とし、本文は読まない。409 は、同じ ID の声がすでにサーバにあるときの応答（公式のサーバは、初めての ID に 201、すでにある ID に 409 を返す）。ID は中身の SHA-256 から決まるので、同じ ID があるのは同じ中身が前の `render`（台本を1枚直す前の `render` や、別の作業フォルダの `render`）で登録されているときで、登録し直さずにそのまま合成に進む。知らせる行（下）は 409 のときも出す。
- サーバ側のファイルのパスを渡す `irodori.ref_wav` は使わない。
- 合成の本文（「呼び方」）は、参照音声があるとき次のようになる。ほかの項目は参照音声がないときと同じ。
  - `voice` は参照音声の ID。
  - `irodori.voice_caption` は入れない。
  - `irodori.style_caption` は話し方（話し方なしのときは入れない）。
  - `irodori.seed` は参照音声がないときと同じく必ず入れる（参照音声があっても、合成の初めの雑音はシードで決まるため）。話し方なしのときは `irodori` が `{"seed": <voice.seed>}` だけになる。
- 登録した声はサーバの `voices/` に残る。CLI は消さず、置き換え（`PUT`）・削除（`DELETE`）の要求も送らない。ID を中身から決めるので、同じファイルは同じ ID になり、ID の接頭辞 `banger2movie-` で、人が手でサーバに置いた声とぶつからないようにする。
- 知らせる行: 登録の要求の直前に、標準エラーに `参照音声を使います: <voice.reference に書かれたパス>。本人の許可がある声だけを使ってください` を、1回の `render` で1行だけ出す（登録を再試行しても1行）。`--json` のときも出し、標準出力は JSON 1つだけのまま。登録しない `render`（合成が要るスライドがない）では出さない。この行に `upload` の文字列は入れない。
- 登録の誤りは次のとおり。どれも、合成を1回も頼まずに終了コード 1 で終わり、`audio/` に新しい音声を作らない。
  - 通信の失敗（HTTP の応答を受け取れなかったとき）: 「誤りと再試行」の分け方のとおり、つながらなければ `tts-unavailable`、時間切れ（60 秒）なら `tts-timeout`、途中で切れたなら `tts-failed`。`error.message` も「誤りと再試行」のとおりで、対象は `参照音声の登録`。どれも再試行しない。
  - 503: 合成と同じ回数・待ち（最大 3 回、5・10・20 秒、`BANGER2MOVIE_IRODORI_RETRY_WAIT_MS`）で再試行し、同じ待ちの行を標準エラーに出す。再試行を使い切ったときは `tts-failed` で、`error.message` は `参照音声をサーバに登録できませんでした（HTTP 503）`。
  - 401・403: `tts-failed` で、`error.message` は合成のときと同じ `Irodori-TTS のサーバが認証を求めています（HTTP <状態コード>）。IRODORI_API_KEY を設定せずにサーバを起動してください`。
  - そのほかの 4xx・5xx（409 は上のとおり成功なので除く）: 再試行も置き換えの要求もせず、`tts-failed` で、`error.message` は `参照音声をサーバに登録できませんでした（HTTP <状態コード>）`。
- 参照音声のファイルは `render` のはじめの検証でも確かめる（「前提の確認」）。ファイルがなくなっていれば、すべての音声がキャッシュにあっても `invalid-script` で終わる。

#### 1 枚目の音声を参照音声にする

`voice.firstSlideAsReference`（[script.md](script.md) の「項目の決まり」）が `true` のとき（省いたときも、`voice.reference` を書いていなければ `true`）、基準のスライド（「用語」）の音声をサーバに参照音声として登録し、残りのスライドをその声で読み上げる。1本の動画の中の声を、1つの音声にそろえるための手（下の「声のそろい方」）。`false` を書いたときと、省いて `voice.reference` を書いたときの本文・キー・要求の順は、この小節によらず上の「呼び方」「参照音声」のとおり。`true` を書いたときは `voice.reference` と併せて書けない。省いて `voice.reference` を書いたときは誤りにせず、その参照音声を使い、基準のスライドの音声は登録しない。

- 順序は次のとおり。
  1. 基準のスライドを、「呼び方」のいつもの要求（`voice` は `"none"`、`irodori.voice_caption` は声の説明、`irodori.style_caption` は話し方、`irodori.seed` はシード）で合成する。キーの合うキャッシュがあれば、合成せずにそれを使う。
  2. 基準のスライドの `audio/<番号>.wav`（キャッシュのもの、または今作ったもの）を読み、残りのスライドのキーを決める（「用語」の「キー」）。
  3. 残りのスライドに合成が要るものがあれば、その最初の合成の前に、基準のスライドの WAV を `POST <URL>/v1/audio/voices` で、1回の `render` で1回だけ登録する。基準のスライドの合成が要らなかったときは、`GET <URL>/health` の次の要求が登録になる。
  4. 残りのスライドのうち合成が要るものを、`script.yaml` の順に1枚ずつ合成する。
- 登録の要求は「参照音声」と同じ形にする。
  - 本文は `multipart/form-data` で、部分は `voice_id` と `file` の2つだけ。`voice_id` は、基準のスライドの WAV の中身から決めた参照音声の ID（「用語」）。`file` は、ファイル名が `reference.wav` で、中身は基準のスライドの `audio/<番号>.wav` のバイト列そのまま。`Authorization` のヘッダーは付けない。
  - 2xx と 409 は成功とし、本文は読まない。置き換え（`PUT`）・削除（`DELETE`）の要求は送らない。
  - 待ちは参照音声の登録と同じ 60 秒（「呼び方」）。
- 残りのスライドの合成の本文は次のようになる。ほかの項目は「呼び方」と同じ。
  - `voice` は登録した ID。
  - `irodori.voice_caption` は入れない（サーバは参照音声と声の説明を併せないので、声の説明は基準のスライドにだけ効く）。
  - `irodori.style_caption` は話し方（話し方なしのときは入れない）。
  - `irodori.seed` は必ず入れる。基準のスライドと同じ値。話し方なしのときは `irodori` が `{"seed": <voice.seed>}` だけになる。
  - 前の音声に続けて合成する項目（`irodori.continuation_wav`・`irodori.original_text`・`irodori.continuation_latent`）と `irodori.ref_wav` は送らない。`irodori` に入るのは `voice_caption`・`style_caption`・`seed` だけのまま。
- 基準のスライドは、登録した声で作り直さない（声の説明で作った音声をそのまま動画に使う）。
- 基準のスライドの WAV の長さは調べず、そのまま渡す。サーバの参照音声の長さの上限（v5 Small で 120 秒）を超えると、サーバが先頭を切って使う。
- 登録した声はサーバの `voices/` に残り、CLI は消さない。ID は基準のスライドの WAV の中身から決まるので、同じ中身は同じ ID になる（`voice.reference` に同じ中身のファイルを指したときとも同じ ID になる）。
- 知らせる行: 登録の要求の直前に、標準エラーに `1 枚目の音声を参照音声として登録します（ID: <参照音声の ID>）。登録した声はサーバに残ります` を、1回の `render` で1行だけ出す（登録を再試行しても、409 のときも1行）。`--json` のときも出し、標準出力は JSON 1つだけのまま。登録しない `render` では出さない。この行に `upload` の文字列は入れず、本人の許可を求める文言も入れない（人の声でなく、合成した音声を登録するため）。
- 登録しないのは次のとき。どのときも知らせる行を出さない。
  - `voice.firstSlideAsReference` が `false` のとき、または省いて `voice.reference` を書いたとき。
  - `skip` が `false` のスライドが1つだけのとき。本文もキーも、`false` のときと同じになる。
  - 残りのスライドがすべてキャッシュにあるとき（「音声のキャッシュ」）。基準のスライドだけを合成したときも登録しない。
- 失敗したとき:
  - 基準のスライドの合成が失敗したら、登録も残りのスライドの合成もせずに、合成の誤り（「誤りと再試行」）で終わる。
  - 登録の誤りの種類・`error.code`・`error.message`・再試行は「参照音声」の登録の誤りと同じ（通信の失敗の3種で対象は `参照音声の登録`、503 は再試行、401・403 の案内、そのほかの 4xx・5xx は `参照音声をサーバに登録できませんでした（HTTP <状態コード>）`、409 は成功）。
  - 登録が失敗したら、残りのスライドは1枚も合成せずに終了コード 1 で終わる。基準のスライドの `.wav` と `.json`（前からあるもの、または今作ったもの）は残し、残りのスライドの `.wav` と `.json` は作らない（前からあるものは前のまま）。次の `render` は、基準のスライドを作り直さずに登録からやり直す。
  - 登録や合成の途中で SIGINT か SIGTERM で止められたときは、「音声のキャッシュ」の止められたときの決まりのとおり。登録の応答は待たずに終わり、書き終えた基準のスライドの `.wav` と `.json` は残り、残りのスライドは作らない。
- `validate` はサーバにつながず、何も登録しない。

#### 声のそろい方

1本の動画の中で、スライドが変わっても読み上げの声がそろうよう、シードを固定して送り、既定で 1 枚目の音声を参照音声にする（上の「1 枚目の音声を参照音声にする」）。

- 1回の `render` のすべてのスライドの合成の要求に、同じ `irodori.seed`（`voice.seed`、省いたときは `42`）を送る。サーバが長い台本を句読点で分けて合成するときも、分けた各部分に同じ要求のシードが使われる。
- シードを送らないと、サーバは要求ごと（スライドごと）に乱数のシードを選ぶので、スライドごとに声が揺れる。そのため CLI はシードを省かない（出典と確かめた日は docs/adr/2026-12-08-irodori-first-slide-reference-default.md）。
- 既定の `42` は、どの資料・どの作業フォルダでも同じ値。要求ごとに乱数を変えないことだけが目的で、特別な値ではない。
- シードは合成の初めの雑音を決めるだけなので、台本（長さ）が違うスライドの声がそろう保証はない。シードを固定しただけではそろわないことが、本物のサーバの実測で分かっている（同じ資料の 7 枚で、スライドごとの基本周波数の中央値の差が 75 Hz。シードを送る前は 72 Hz。測った日と条件は同じ ADR）。
- そろわないときは、次の順に試す。
  1. `voice.seed` を別の整数に変える。
  2. 人が許可のある声を指定したときだけ、参照音声（`voice.reference`。上の「参照音声」）を使う。このとき、1 枚目の音声は参照音声にしない。
- `voice.seed` を変えると、すべてのスライドを作り直す（「音声のキャッシュ」）。
- `voice.firstSlideAsReference: false` を書くと、1 枚目の音声を参照音声にせず、シードだけでそろえる合成になる（基準のスライドの音声を登録しない）。
- 既定の `true` の注意:
  - 登録した声はサーバの `voices/` に残り、CLI は消さない。
  - 基準のスライドを直すと、残りのスライドはすべて作り直しになる（「音声のキャッシュ」）。
  - 基準のスライドは声の説明で作り、残りのスライドはその音声をまねて作るので、完全には同じ声にならないことがある。
- CLI は声のそろい方を測らない（音声の高さや話者の埋め込みなどを調べず、そろっていないことを知らせる行も出さない）。
- シードを受け付けないサーバが 4xx を返したときも、特別な案内は足さず、「誤りと再試行」のそのほかの 4xx と同じに扱う。

##### 本物の確認の手順（受け入れ条件にしない）

声がそろうかは、模したサーバでは確かめられない。人が本物の Irodori-TTS のサーバで次の手順で確かめる。CI では行わず、リポジトリに依存もスクリプトも足さない。

- 測るもの: 基本周波数（F0）ではなく、話者の埋め込みを測る。F0 の中央値は目安に使わない（測り方が粗く、オクターブの取り違えがあるため）。
  - SpeechBrain の `speechbrain/spkrec-ecapa-voxceleb`（ECAPA-TDNN）の `encode_batch` を使う。各スライドの `audio/<番号>.wav` を 16kHz・モノラルに変えてから埋め込みを作り、L2 で正規化する（`encode_batch` は入力を変換しないので、測る側でそろえる）。
  - 音声が 1.0 秒より短いスライドは測らない。
- 報告する値は次の3つ。
  1. 各スライドの埋め込みと、全スライドの埋め込みの平均（正規化したもの）とのコサイン類似度の、最小と平均
  2. 各スライドと基準のスライドとのコサイン類似度の最小
  3. 測ったスライドの数
- 記録すること: 資料、声の設定（`voice` の中身）、シード、speechbrain・torch・soundfile・torchaudio の版、モデルを取った日、サーバのコミット。
- 比べ方: 同じ作業フォルダの同じ台本で、次の3つを同じ測り方で測り、並べる。
  - (A) VOICEVOX の既定の話者（声が固定なので、台本の中身だけで埋め込みが動く幅を表す）
  - (B) Irodori でシードだけ（`voice.firstSlideAsReference: false` を書く）
  - (C) Irodori で既定（`voice.firstSlideAsReference` を書かない、または `true`）
  - 望ましいのは、(C) の最小が (B) の最小より大きく、(A) の最小に近づくこと。(A) との差を記録する。
  - 加えてよい比べ: (B) を同じ設定で2回合成し（`audio/` を消して作り直す）、シードで決まる部分の揺れを分ける。
- 絶対のしきい値は決めない。モデルカードに数値のしきい値がなく、SpeechBrain のコードの既定（`0.25`）は別の録音どうしが同じ人かを判定するための値で、学習も英語が中心のため。値は、同じ条件での比べ合いにだけ使う。
- 合否は数値だけで決めない。人が聞いた感想と併せて、人が決める。
- 測り方の最小の例（Python。`speechbrain`・`torch`・`soundfile` は測る人が別の環境に入れる。リポジトリには足さない。版の例: speechbrain 1.1.2・torch 2.15.0・soundfile 0.14.0。`torchaudio`（例 2.11.1）は speechbrain と一緒に入り、`torchaudio.functional.resample` だけを使う）。`torchaudio` 2.9 以降は `torchaudio.load` が torchcodec を要し、torchcodec がないと失敗するので、`soundfile` で読む:

  ```python
  import sys
  import soundfile as sf
  import torch
  import torchaudio
  from speechbrain.inference.speaker import EncoderClassifier

  enc = EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb")
  embs = []
  for path in sys.argv[1:]:  # audio/001.wav audio/002.wav ...（1 つ目が基準のスライド）
      wav, sr = sf.read(path, dtype="float32", always_2d=True)
      wav = torch.from_numpy(wav.T.copy())  # 形は (チャンネル, サンプル)
      wav = wav.mean(dim=0, keepdim=True)  # モノラル
      if wav.shape[1] / sr < 1.0:
          continue  # 1.0 秒より短い音声は測らない
      wav = torchaudio.functional.resample(wav, sr, 16000)
      e = enc.encode_batch(wav).squeeze()
      embs.append(e / e.norm())
  m = torch.stack(embs)
  mean = m.mean(dim=0)
  mean = mean / mean.norm()
  to_mean = m @ mean
  to_base = m @ m[0]
  print(f"平均との類似度: 最小 {to_mean.min():.3f} 平均 {to_mean.mean():.3f}")
  print(f"基準のスライドとの類似度: 最小 {to_base[1:].min():.3f}")
  print(f"測ったスライドの数: {len(embs)}")
  ```

  基準のスライドが 1.0 秒より短いとき、測れたスライドが 1 つ以下のときは、この例では測れない。

#### 音声の読み取り

- 受け取ったバイト列の先頭 4 バイトが `RIFF` のときは、加工せずにそのまま `audio/<番号>.wav` にする。
- 長さは「音声のキャッシュ」と同じく WAV のヘッダーから求める（サンプリング周波数とビット深度によらない）。
- 受け取ったバイト列が 0 バイト、先頭が `RIFF` でない、WAV として読めないときは、再試行せずに終了コード 1、`error.code` が `tts-failed` で終わる。`error.message` は `Irodori-TTS から WAV が返りませんでした（スライド <番号>）`。

#### 誤りと再試行

- 通信の失敗（HTTP の応答を最後まで受け取れなかったとき）は、`/health` でも参照音声の登録でも合成の要求でも、次の表で3つに分ける。表を上から順に当てはめ、最初に当たった種類にする。どの種類も、その要求を再試行せずに終了コード 1 で終わる。`/health` と参照音声の登録の失敗は、合成を1回も頼まずに終わる。

  | 順 | 種類 | 当たるもの | `error.code` |
  |---|---|---|---|
  | 1 | 時間切れ | 要求ごとのタイムアウト（「呼び方」）で切れたとき（誤りそのもの、またはその `cause` の `name` が `TimeoutError`）。通信の層のヘッダーの待ち・本文の待ちで切れたとき（`cause.code` が `UND_ERR_HEADERS_TIMEOUT`・`UND_ERR_BODY_TIMEOUT`） | `tts-timeout` |
  | 2 | つながらない | 接続を拒まれた、名前を解決できない、相手に届かない、接続を始める待ちを過ぎた、URL として使えない（`cause.code` が `ECONNREFUSED`・`ENOTFOUND`・`EAI_AGAIN`・`EHOSTUNREACH`・`ENETUNREACH`・`UND_ERR_CONNECT_TIMEOUT`・`ERR_INVALID_URL`、または誤りそのものの `code` が `ERR_INVALID_URL`）。送る前に拒まれる URL（`cause.message` が `bad port`・`unknown scheme`。例 `http://127.0.0.1:1`） | `tts-unavailable` |
  | 3 | 途中で切れた・そのほか | 上のどれでもないもの（応答の途中で接続が切れた `UND_ERR_SOCKET`・`ECONNRESET`・`EPIPE` など） | `tts-failed` |

  - `cause` は1段だけたどる。`cause` がいくつかの誤りをまとめたもの（`AggregateError`）のときは、その `code` と、中の誤り（`errors`）のどれかの `code` を見る。
  - 上の2つに当たらない失敗を `tts-unavailable` にしない（サーバは動いているのに、起動を頼む案内になるため）。
  - `error.message`（`--json` でないときは標準エラー）は種類ごとに次のとおり。`<対象>` は、合成が `スライド <番号> の合成`、`/health` が `/health の応答`、参照音声の登録が `参照音声の登録`。
    - つながらない: `Irodori-TTS のサーバが起動していません。サーバを起動してから、もう一度実行してください（接続先: <URL>）。起動の例: uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088`。
    - 時間切れ: `Irodori-TTS のサーバにはつながっていますが、<対象>が <N> 秒で終わりませんでした（接続先: <URL>）。サーバのログと負荷（CPU で動かすと遅くなります）を確かめてください。`。合成のときだけ、続けて `待ちを延ばすには BANGER2MOVIE_IRODORI_TIMEOUT_MS（ミリ秒）を設定してください` を足す。`<N>` は、その要求の待ちの秒数（ミリ秒 ÷ 1000）で、整数ならそのまま、そうでなければ小数第 1 位に丸める（600 000 ミリ秒は `600`、1 500 ミリ秒は `1.5`、200 ミリ秒は `0.2`）。
    - 途中で切れた・そのほか: `Irodori-TTS のサーバとの通信が途中で切れました（<対象>。原因: <原因>）。サーバが落ちていないか、ログを確かめてください`。`<原因>` は `cause.code`、なければ `cause.message` の先頭 100 文字（コードポイントで数える）、`cause` がなければ誤りそのものの `message` の先頭 100 文字。
  - 時間切れのあともサーバが合成を続けていることがあるが、CLI は取り消しの要求も、やり直しの要求も送らない。
- `/health` が 4xx・5xx を返したときは、合成を1回も頼まずに終了コード 1、`error.code` が `tts-failed` で終わり、`error.message` に状態コードを入れる。
- 合成の要求が 503 を返したとき（サーバがモデルを読み込み中か、合成の順番を待つ時間を過ぎた）だけ再試行する。再試行は最大 3 回（最初と合わせて最大 4 回の要求）。
  - 待ちは、再試行の 1・2・3 回目でそれぞれ 5・10・20 秒。`Retry-After` は読まない。
  - 再試行の前に、標準エラーに `Irodori-TTS のサーバがモデルを読み込み中か混み合っています。<秒>秒待って再試行します（<回数>/3）` を1回ごとに1行出す（`--json` のときも出す。標準出力は JSON 1つだけのまま）。
  - 環境変数 `BANGER2MOVIE_IRODORI_RETRY_WAIT_MS`（正の整数。既定 1000。正の整数でない値は既定として扱う）を「1 秒に当たるミリ秒」とし、実際に待つ時間に掛ける。標準エラーに出す秒数は、掛ける前の秒。
  - 再試行を使い切ったときは、終了コード 1、`error.code` が `tts-failed` で終わり、`error.message` に `503` を入れる。
- 合成の要求へのそのほかの 4xx・5xx は、再試行せずに終了コード 1、`error.code` が `tts-failed` で終わる。
  - 401・403: `error.message` は `Irodori-TTS のサーバが認証を求めています（HTTP <状態コード>）。IRODORI_API_KEY を設定せずにサーバを起動してください`。
  - そのほか: `error.message` に状態コードを入れる。応答が JSON で、最上位の `detail` か `error.message` が文字列のときは、その先頭 200 文字（コードポイントで数える）も入れる。文字列でないとき（例 `detail` が配列）は状態コードだけにする。
- 途中で失敗したときの音声のファイルの扱いは「音声のキャッシュ」のとおり。

#### 透かし

- Irodori-TTS は、サーバで SilentCipher が使えるとき、出力に合成した音声であることを示す透かしを入れる。サーバが SilentCipher のモデルを読めないときは透かしが入らず、サーバが警告を出す。
- CLI は透かしがあるかを確かめない。受け取った WAV は加工せずに `audio/` に置く（動画にするときの ffmpeg の再エンコードは別。[video.md](video.md)）。

#### クレジット

- クレジットの文言は `読み上げ: Irodori-TTS`（モデルの名前と声の説明は入れない）。

#### ライセンスと使い方の決まり

一次の資料を 2026-12-08 に読んで確かめた事実。CLI はモデルも透かしの部品も同梱せず配らない（サーバは人が手元で立てる）ので、次のライセンスの条件（著作権表示の同梱）は CLI の成果物に及ばない。クレジットは上の文言のままにする。

- **モデル本体 `Aratako/Irodori-TTS-v5-Small`**: ライセンスは MIT。モデルカードの「License & Ethical Restrictions」に、MIT に加えて次の倫理上の決まりがある。出典: <https://huggingface.co/Aratako/Irodori-TTS-v5-Small>
  - 本人の明示的な同意なしに、個人（声優・有名人・公人など）の声を複製・なりすましに使わない。
  - 人を欺く・誤情報を広める目的の合成音声（ディープフェイク）に使わない。
  - 参照音声を使わずに文だけで作った声が、偶然、実在の人に似ることがある（モデルは特定の個人を再現するようには学習していない）。
  - 生成物が各地域の法令に合うことを確かめる責任は使う人にある。
- **音声の符号化 `Aratako/Semantic-DACVAE-Japanese-32dim`**: ライセンスは MIT（モデルカードの `license: mit` と本文の `License: MIT`）。元は `facebook/dacvae-watermarked` の重み。出典: <https://huggingface.co/Aratako/Semantic-DACVAE-Japanese-32dim>
- **透かし SilentCipher**: コードのライセンスは MIT（Copyright (c) 2024 Sony Research Inc.）。出典: <https://github.com/sony/silentcipher/blob/master/LICENSE>。透かしのモデルの重み（<https://huggingface.co/Sony/SilentCipher>）のライセンスは未確認。
- **未確認**: `facebook/dacvae-watermarked` のモデルカードは `license: apache-2.0` と書くが、重みの派生の条件までは読んでいない。サーバのコード `Aratako/Irodori-TTS` は MIT（GitHub の LICENSE）だが、README は「重みのライセンスはモデルカードを見る」と書く。
- 参照音声を使うときの人への注意（本人の許可がある声だけ）は、モデルカードの倫理上の決まりに合わせたものとして [skill.md](skill.md) の「スキルの中身」に従う。

#### README と SKILL への記載

- リポジトリの `README.md`（英語）に、次を書く。[video.md](video.md) の VIDEO-023 が禁じる語は書かない（参照音声をサーバに送ることは `register` か `send` と書く）。
  - エンジンの比べ表の Irodori-TTS の列: 要るもの（Python・`uv`・約 5GB のモデル（`5GB`）・GPU か `Apple Silicon`。CPU でも動くが遅い。2026-12-08 に Apple Silicon（MPS）で合成できたこと）、料金がないこと、手元で動き外に送らないこと、声を声の説明・参照音声で決めること、クレジット `読み上げ: Irodori-TTS`。
  - サーバの立て方: 公式の Aratako/Irodori-TTS-Server を手元で立てること（`uv sync` と、起動の例 `uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088`）。既定のポートは `8088`。`IRODORI_URL` か `banger2movie config set irodoriUrl <URL>` で指すこと。外に送らないのは接続先が自分のマシンのときだけで、ほかのマシンを指すと台本と参照音声が暗号化も認証もなしでそのマシンに送られること。モデルは初回に約 4.8GB を取ること。`sentencepiece` のビルドに `CMAKE_POLICY_VERSION_MINIMUM=3.5` が要ることがあること（2026-12-08 の Mac で。変わりうる）。サーバは `IRODORI_API_KEY` なしで立てること。確かめたのは 2026-12-08 の公式の README であること。
  - `voice` の例（`voice.engine: irodori` にする書き方、`voiceCaption`・`styleCaption`・`speed`）。声の説明には話し手の性質（年齢・性別・声の高さ）を、話し方には話す調子を書いて分けること。どちらも台本と分かれていて読み上げられないこと（`not read aloud`）。サーバのチェックポイントを変えたら `audio/` を消すか `voice.model` を変えること。
  - 台本の書き方: 口調は台本の語尾でなく `voice.styleCaption` に書くこと。固有名詞・英語・数字・記号の読みはモデルしだいなので、最初に 2〜3 枚だけ `render` して聞いて確かめ、おかしければ台本をひらがな・カタカナに書き直してから全部を作ること。
  - 合成の待ち: 環境変数 `BANGER2MOVIE_IRODORI_TIMEOUT_MS`（ミリ秒）で合成の待ちを変えられること（既定は 600 秒。CPU で遅いときは延ばせる）を1文で。
  - 速さの目安: 約 7 秒の音声に初回は約 21 秒（Apple Silicon で `uv`、MPS）、公式の Docker の CPU では 6.9 秒の音声に約 140 秒（2026-12-08、環境による）。
  - 透かしとクレジット: 出力に `SilentCipher` の透かし（合成音声であることの印）が入り、サーバで SilentCipher のモデルを読めないときは入らないこと。説明欄の文章に `読み上げ: Irodori-TTS` が自動で入ること。
  - ライセンス: 上の「ライセンスと使い方の決まり」の事実（モデルは `MIT`）を、出典と確かめた日（2026-12-08）と一緒に書くこと。
  - 声のそろい方: `voice.seed`（`seed (random seed)` と書き、`voice.speed` と取り違えないようにする）は既定の `42` をすべてのスライドに送って 1 本の動画の中の声をそろえること、途中で声が変わるときは別の整数に変えられること、変えるとすべてのスライドが作り直されること（`re-synthesized`。`voice.seed` と同じ行に書く）、シードを固定して送る前の版で作った Irodori の音声は次の `render` で 1 回だけ作り直されること。
  - 参照音声: `voice.reference` は作業フォルダの中のファイルであること。本人の許可（`permission`）がある声だけを使い、他人の声（`someone else's voice`）を真似ないこと。`voiceCaption` とは併せて使えないこと。サーバに登録した声はサーバに残ること。
  - 1 枚目の音声を参照音声にすること: `voice.firstSlideAsReference` が `true` のとき、動画に入れる最初のスライドの音声をサーバに登録し、残りのスライドをその声で合成すること。既定は `true`（``default `true` ``。`voice.reference` を書いたときは使わない）であること。`voice.firstSlideAsReference: false` で使わなくできること。既定を `false` にしていた版で作った音声は、次の `render` で 2 枚目以降が 1 回作り直しになること（`re-synthesized once`）。登録した声がサーバに残ること（`remain`）。最初のスライドを直すと残りのスライドがすべて作り直されること（`re-synthesized`）。`true` を書いたときは `voice.reference` と併せて使えないこと。`voice.firstSlideAsReference` のある行のどれかに、`remain` と `re-synthesized` の両方を書き、``default `true` ``・`voice.firstSlideAsReference: false`・`re-synthesized once` も `voice.firstSlideAsReference` のある行に書く。
  - エージェントがしてはいけないこと: 人が頼んでいないのに `voice.firstSlideAsReference` を書かないこと（`true` にも `false` にもしない）。`irodori` を選ぶ前に、1 枚目の音声がサーバに登録されて残ることを人に伝えること。``Do not set `voice.firstSlideAsReference` to `true` `` の文は書かない。
- スキル（`SKILL.md`）に書くことは [skill.md](skill.md) の「スキルの中身」。
- `CHANGELOG.md` に書くことは SPEC では決めない（受け入れ条件にしない）。

### 音声のキャッシュ

- `skip` が `false` のスライドごとにキーを作り、`audio/<番号>.json` の `key` が同じで `audio/<番号>.wav` があれば、エンジンを呼ばずにそれを使う。
- キーが違う、どちらかのファイルがないときは、エンジンを呼んで作り直し、`.wav` と `.json` を書く。
- `skip` が `true` のスライドは音声を作らず、`audio/` にその番号のファイルを作らない。
- 音声の長さは、作った WAV のヘッダー（`fmt` のバイトレートと `data` の大きさ）から求める。
- 書き込みは、`.wav` を一時ファイルに書いてから置き換え、そのあとで `.json` を書く。`.json` があれば、対になる `.wav` は書き終わっている。途中で失敗したときは、書きかけのファイルを `audio/` に残さず、作り直せなかったスライドの `.json` は前のまま（または無いまま）にする。次の `render` はそのスライドを作り直す。
- `render` が SIGINT か SIGTERM で止められたとき（[cli.md](cli.md) の「シグナルで止められたとき」）も同じで、書きかけのファイルを `audio/` に残さず、合成の途中だったスライドの `.json` は前のまま（または無いまま）にする。エンジンの応答は待たずに終わる。それまでに書き終えたスライドの `.wav` と `.json` は残り、次の `render` はそれを使う。
- キーはエンジンごとの並びなので、`voice.engine` を切り替えるとすべてのスライドを作り直す。Gemini では、モデル（設定の `geminiModel` の変更を含む）・声・指示・速さ・台本のどれかが変わったスライドを作り直す。Irodori では、モデルの名前（`voice.model`）・声の説明・話し方・参照音声の中身・速さ・シード（`voice.seed`）・台本のどれかが変わったスライドを作り直す（参照音声を足す・外すことも含む）。シードはすべてのスライドに共通なので、`voice.seed` を変えるとすべてのスライドを作り直す。台本を1枚だけ直したときは、そのスライドだけを作り直す（先頭のスライドを直しても、ほかのスライドは作り直さない。ただし Irodori で `voice.firstSlideAsReference` が `true` のときは下のとおりで、これが成り立つのは `false` のとき（`false` を書いたときと、省いて `voice.reference` を書いたとき）だけ）。設定の `geminiModel` を変えても、Irodori の音声は作り直さない。
- Irodori のキーの声の説明・話し方・シードは、既定を埋めたあとの値（`voice.voiceCaption`・`voice.styleCaption` を省いたときは既定の文、`voice.seed` を省いたときは `42`）。`voice.seed` を省いたときと `voice.seed: 42` を書いたときは同じキーになり、書き足しても作り直さない。参照音声があるときの声の説明は `""`。
- Irodori のキーの参照音声の欄は、ファイルの中身だけで決まる。ファイルの名前や置き場所だけを変えて `voice.reference` を書き直しても作り直さず、中身を変えるとすべてのスライドを作り直す。参照音声がないときの並びは、参照音声の欄が `""` で、参照音声の欄のない並びにはならない。
- Irodori で `voice.firstSlideAsReference` が `true` のとき、基準のスライドのキーは `false` のときと同じで、残りのスライドのキーは基準のスライドの WAV の中身で決まる（「用語」の「キー」）。そのため次のようになる。
  - 残りのスライドのキーを求めるため、`true` のときに限って、基準のスライドの `audio/<番号>.wav`（キャッシュのもの、または今作ったもの）を読む。
  - 基準のスライドを作り直して WAV の中身が変わると、残りのスライドはすべて作り直しになる。基準のスライドを作り直すのは、基準のスライドを直した（台本・声の説明など、そのキーが変わった）ときと、その音声を `audio/` から消したとき。作り直した WAV が前と同じバイト列なら、残りのスライドのキーは変わらず、作り直さない（本物のサーバが同じバイト列を返す保証はない）。基準のスライドの `.json` があって `.wav` がないときは、上の決まりのとおりキャッシュなしとして基準のスライドを作り直す。
  - 残りのスライドを1枚だけ直すと、作り直すのはその1枚だけ。登録は同じ ID なので、公式のサーバでは 409 になり、成功として扱う。
  - `false` と `true`（省いたときを含む）を切り替えると、残りのスライドだけを作り直し、基準のスライドは作り直さない。
  - 既定を `false` にしていた版で作った作業フォルダ（`voice.firstSlideAsReference` を書かず、`voice.reference` もない `irodori` の作業フォルダ）は、キーが `false` を書いたときと同じなので、次の `render` で残りのスライドだけが 1 回作り直しになり、基準のスライドは作り直さない。このとき、基準のスライドの音声を登録し、いつもの知らせる行を出す。作り直しのための別の知らせる行は出さず、作業フォルダに印や記録も足さない。
  - `skip` が `false` のスライドが1つだけのときは、`true` でも `false` でも同じキーになる。
  - 基準のスライドが変わる（先頭のスライドの `skip` を切り替えるなど）と、新しい基準のスライドのキーは `false` のときの並びになり、残りのスライドのキーは新しい基準の WAV の中身で決まる。
- シードのない並び（エンジン・モデル・声の説明・話し方・参照音声の欄・速さ・台本）のキーで作ってある Irodori の音声は、キーが合わずにすべて作り直す（シードを送らずに合成していたころの音声で、スライドごとに声がそろっていないため）。VOICEVOX と Gemini のキーの並びにシードは入らず、それらの音声は作り直さない。
- Gemini のキーには、話し方が空でないときだけ送る形の版が入る（「用語」の「キー」）。そのため、版のない並び（エンジン・モデル・声の名前・指示・速さ・台本）のキーで作ってある音声のうち、指示か速さ（`1.0` 以外）を使ったものは、キーが合わずに作り直す（指示や速さの句を台本の前に足して送っていたころの音声で、指示が読み上げられているため）。指示なしで速さが `1.0` の音声は、並びが同じなので作り直さない。
- 合成が要るスライドが1つもない（すべてキャッシュにある）ときは、エンジンにつながない（VOICEVOX の話者の一覧も取りに行かず、Gemini の API キーも確かめず、Irodori の `/health` にも要求せず、参照音声も登録せず、参照音声の知らせる行も出さない。`voice.firstSlideAsReference` が `true` のときも、基準のスライドの音声を登録せず、その知らせる行も出さない）。VOICEVOX が止まっていても、`GEMINI_API_KEY` がなく Gemini につながらなくても、Irodori-TTS のサーバが止まっていても、台本と声の設定を変えていなければ `render` できる。

### 前提の確認

`render` は音声を作る前に `<target>`（[cli.md](cli.md) の「対象の指定」）を解決し、`script.yaml` を検証する（[script.md](script.md) の「検証（validate）」）。誤りがあるか未記入のスライドがあれば、エンジンに1回も要求せずに終了コード 1 で終わる。

- 誤りなら `error.code` は `invalid-script`。`--json` のときは、`validate` と同じ `errors` と `missingNarration` を出力に足す。`--json` でないときは、`validate` と同じ形で誤りを標準エラーに出す。
- 誤りがなく未記入のスライドがあれば `error.code` は `narration-missing` で、`error.message` に `未記入のスライド: <番号>, <番号>`（例 `未記入のスライド: 2, 5`）を入れる。

そのあと合成が要るスライドがあれば、エンジンの前提を確かめる（ffmpeg の確認との順は [video.md](video.md) の「確認の順」）。

- `voicevox`: エンジンにつながるか（`tts-unavailable`）と話者（`speaker-not-found`）。
- `gemini`: API キー（`gemini-api-key-missing`）、続けて声の名前（`speaker-not-found`）。どちらも API に要求する前に確かめる。`validate` は API キーを確かめない。
- `irodori`: サーバにつながるか。1回の `render` で1回だけ `GET <URL>/health` を送り、本文は読まずに、2xx ならよいとする。つながらなければ `tts-unavailable`、30 秒で応答が終わらなければ `tts-timeout`、応答の途中で切れたときと 4xx・5xx のときは `tts-failed`（「Irodori-TTS」の「誤りと再試行」）。参照音声があるときは、続けて参照音声を1回だけ登録する（「Irodori-TTS」の「参照音声」）。`voice.firstSlideAsReference` が `true` のとき（省いて既定で `true` のときを含む）の登録は、ここでは行わず、「Irodori-TTS」の「1 枚目の音声を参照音声にする」の順序で行う（基準のスライドの音声ができたあと、残りのスライドの最初の合成の前）。`validate` はサーバにつながず、`IRODORI_URL` も読まない。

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
- **TTS-024**: `voice.engine` を省いた `script.yaml` を、模した VOICEVOX と模した Gemini の両方を向けて `render` したとき、模した Gemini への要求が0回で、模した VOICEVOX に合成の要求が届く
- **TTS-025**: `voice.engine: gemini` で `GEMINI_API_KEY` がないとき、または空白だけのとき、`--json` あり・なしのどちらでも、模した Gemini への要求が0回で、終了コード 1、`error.code` が `gemini-api-key-missing` になり、`error.message`（`--json` なしは標準エラー）が `Gemini の API キーがありません。環境変数 GEMINI_API_KEY に設定してから、もう一度実行してください` を含み、`audio/` に音声ができない
- **TTS-026**: `voice.engine: gemini` でダミーの `GEMINI_API_KEY` を渡し、成功したとき、および模した Gemini が 401・429（再試行の上限まで）・500 を返したときのそれぞれで、キーの値が標準出力・標準エラー・`--json` の出力・作業フォルダ（`audio/*.json` を含む）と `XDG_CONFIG_HOME` の下のどのファイルにも現れない。模した Gemini が誤りの応答の `error.message` にキーの値を入れて返すときも同じ
- **TTS-027**: `voice.engine: gemini` で `render` したとき、模した Gemini の記録で、キーが `x-goog-api-key` のヘッダーで届き、要求の path と query にキーが含まれない
- **TTS-028**: `voice.engine: gemini` で一度 `render` した作業フォルダで、何も変えずにもう一度 `render` したとき、模した Gemini への要求が0回になる。`GEMINI_API_KEY` を外し、`BANGER2MOVIE_GEMINI_API_URL` をつながらない先にしても、終了コード 0 で動画ができる
- **TTS-029**: `voice.engine: gemini` の2枚の作業フォルダを一度 `render` したあと、2枚目の台本だけを直すと模した Gemini への要求が1回、`voice.speaker`・`voice.instruction`・`voice.model`・`voice.speed`・設定の `geminiModel` をそれぞれ1つずつ変えると要求がそのたびに2回になる。`script.yaml` の `voice.engine` だけを `voicevox` から `gemini` に書き換えて `render` すると模した Gemini に2回、`gemini` から `voicevox` に戻して `render` すると模した VOICEVOX に合成の要求が2回届く
- **TTS-033**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が 500 を返し続けるとき要求が4回で `error.code` が `tts-failed`（`error.message` に `500`）になる。400 のとき要求が1回で `tts-failed`（`error.message` に `400`）、401 のときと `reason` が `API_KEY_INVALID` の 400 のとき要求が1回で `tts-failed`（`error.message` に `API キーが使えません`）、404 のとき要求が1回で `tts-failed`（`error.message` にモデルの名前）になる
- **TTS-035**: `voice.engine: gemini` で `BANGER2MOVIE_GEMINI_API_URL` がつながらない先のとき、終了コード 1、`error.code` が `tts-unavailable` になり、`error.message` に接続先が入り、キーの値が入らない
- **TTS-036**: `voice.engine: gemini` で `voice.speaker: ずんだもん` のとき、模した Gemini への要求が0回で、終了コード 1、`error.code` が `speaker-not-found` になり、標準エラーに `Kore` と `Puck` がそれぞれ1行で出る
- **TTS-038**: `voice.engine: gemini`・`voice.speaker: Puck`・`voice.instruction: 明るく` の2枚の `script.yaml` を、ダミーの `GEMINI_API_KEY` と模した Gemini（`BANGER2MOVIE_GEMINI_API_URL` で指す）で `render` したとき、`audio/001.wav`・`audio/002.wav` と、`key` と `duration` を持つ `.json` ができ、模した Gemini に `POST /v1beta/interactions` が2回届き、本文の `generation_config.speech_config[0].voice` が `Puck`、`response_format.type` が `audio` になる
- **TTS-039**: TTS-038 と同じ `render` で、模した Gemini に届く本文の `input[0].content[0].text` が各スライドの台本とちょうど等しく、`input[0].content[0].annotations[0]` が `{"type": "speech_metadata", "style": "明るく"}` になる。`voice.instruction` を省いたとき・空文字のとき・空白だけのとき（どれも `voice.speed` は `1.0`）は、本文に `annotations` がない。どのときも本文に `contents`・`systemInstruction`・`generationConfig` がない
- **TTS-040**: `voice.engine: gemini` で `voice.speed: 1.2`・指示なしのとき、模した Gemini に届く本文の `style` が `Speak at about 1.2x the normal speed` になる。`voice.instruction: 明るく` もあるときは `明るく. Speak at about 1.2x the normal speed` になる。どちらも `text` は台本とちょうど等しい。`voice.speed` が `1.0` のとき、または省いたときは、`style` に `Speak at about` が入らない
- **TTS-041**: `voice.engine: gemini` で `voice.model` を省き、設定がないとき、模した Gemini に届く本文の `model` が `gemini-3.8-flash-tts` になる。`config set geminiModel m-config` のあとは `m-config`、さらに `voice.model: m-script` を書くと `m-script` になる。どのときも path は `/v1beta/interactions` で、モデルの名前を含まない
- **TTS-042**: `voice.engine: gemini` の作業フォルダの `audio/` に、版のない並び `["gemini", <モデル>, <声の名前>, <指示>, <速さ>, <台本>]` の JSON の文字列の SHA-256 を `key` に持つ `.json` と `.wav` を、すべてのスライドの分だけ置いて `render` する。指示なし・速さ `1.0` の `script.yaml` のときは、模した Gemini への要求が0回になる。`voice.instruction` がある `script.yaml` のとき（その指示で計算したキーを置く）は、要求がスライドの枚数分届き、`audio/*.json` の `key` が版 `speech-metadata-v1` を台本の直前に入れた並びの SHA-256 になる。`voice.speed: 1.2`・指示なしの `script.yaml` のときも、要求がスライドの枚数分届く
- **TTS-043**: 模した Gemini が、`model_output` の音声の content がなく最上位に `status: "failed"` を持つ応答、`status` も音声の content もない応答、base64 でない `data`、0 バイトの `data` を返すとき、それぞれ `--json` 付きの `render` で要求が1回、終了コード 1、`error.code` が `tts-failed` になり、`error.message` が `Gemini から音声が返りませんでした（スライド 1、finishReason: ` で始まる。1つ目は `error.message` に `failed`、2つ目は `なし` が入る
- **TTS-044**: 模した Gemini が音声の content の `data` に 1.5 秒分のヘッダーなしの PCM（24000 Hz・16 bit・1チャンネル。`mime_type` なし）を返すとき、`audio/<番号>.wav` を ffprobe で見るとサンプリング周波数が 24000 Hz・1チャンネルで、`.json` の `duration` が `1.5` になり、`video.mp4` の長さが音声の長さと `pause` の合計と 0.2 秒以内で一致する。RIFF の WAV（1.5 秒）を返すときは、`audio/<番号>.wav` のバイト列が返した WAV と同じで、`duration` が `1.5` になる。音声の content が2つある応答のときは、最後のものが `audio/<番号>.wav` になる
- **TTS-045**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が1回目に 429 と `RetryInfo` の `retryDelay: 5s`、2回目に成功を返すとき、`--json` 付きの `render` が終了コード 0 になり、要求が2回で、標準エラーに `Gemini の 1 分あたりの要求数の上限に達しました。6秒待って続けます（1/3）` が1行出て、標準出力は JSON 1つだけになる
- **TTS-046**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が1回目に `retryDelay` も `Retry-After` もない 429、2回目に成功を返すとき、標準エラーの行が `61秒待って続けます（1/3）` を含み、終了コード 0 になる。1回目の 429 に `Retry-After: 10` と `retryDelay: 30s` の両方があるときは、行が `11秒待って` を含み、終了コード 0 になる
- **TTS-047**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が 429 と `retryDelay: 300s` を返すとき、また 429 と `Retry-After: 300` を返すとき、`--json` 付きの `render` は要求が1回で止まり、終了コード 1、`error.code` が `tts-quota-exceeded` になり、標準エラーに `待って続けます` の行が出ない。1回目が 429 と `retryDelay: 64s`、2回目が成功のときは、`65秒待って` を含む行が出て終了コード 0 になる。429 と `retryDelay: 65s` のときは、要求が1回で止まり、`待って続けます` の行が出ず、`error.code` が `tts-quota-exceeded` になる
- **TTS-048**: `voice.engine: gemini` で一度 `render` した作業フォルダで2枚目の台本を直し、模した Gemini が `retryDelay: 1s` つきの 429 を返し続けるとき（`BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1`）、要求がちょうど4回で止まり、標準エラーの `待って続けます` の行が `（1/3）`・`（2/3）`・`（3/3）` の3行で、終了コード 1、`error.code` が `tts-quota-exceeded` になり、`error.message` に `429` が入り、`audio/` に `001`・`002` の `.wav` と `.json` 以外のファイルが残らず、`audio/002.json` の `key` が前のままになる
- **TTS-049**: `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS=1` で、模した Gemini が 503 と `Retry-After: 120` を返し続けるとき、標準エラーの `Gemini が混み合っています。` の行の秒数がどれも 60 以下で、合計も 60 以下になり、`error.code` が `tts-failed` になる。模した Gemini が1回目に 429（`retryDelay: 1s`）、2〜4回目に 500 を返すときは、要求が4回で、標準エラーの待ちの行は1行目が `上限に達しました。2秒待って続けます（1/3）` を含み、2・3行目が `混み合っています。` を含んでそれぞれ `（2/3）`・`（3/3）` で終わり、`error.code` が `tts-failed` で `error.message` に `500` が入る
- **TTS-050**: リポジトリの `README.md` に、`voice.instruction`、`not read aloud`、例 `落ち着いた、聞き取りやすい声で`、`re-synthesized`、`rate limit`、`wait` の文字列がある（指示が読み上げられないこと、指示か速さを使って作った音声が次の `render` で作り直されること、1 分あたりの要求数の上限では待って続けることの説明として）
- **TTS-051**: 3枚の台本で、模した Gemini が1・2回目に成功、3回目から 429 と `google.rpc.QuotaFailure`（`violations[0]` の `quotaId` が `GenerateRequestsPerDayPerProjectPerModel-FreeTier`、`quotaValue` が `10`）と `RetryInfo` の `retryDelay: 19074s` を返すとき、`--json` 付きの `render` は要求が3回で止まり、終了コード 1、`error.code` が `tts-quota-exceeded`、標準エラーに `待って続けます` の行が出ず、`error.message` が `今日の Gemini の無料枠（1 日 10 回）を使い切りました。` で始まり、続く `YYYY-MM-DD HH:MM` が実行の前後の時刻に 19074 秒を足した手元の時刻の範囲（分に切り上げ）に入り、`続きから作れます` と `HTTP 429` を含む。`audio/` に `001`・`002` の `.wav` と `.json` が残り、模した Gemini を成功に戻してもう一度 `render` すると要求が1回だけ増えて終了コード 0 になる。同じ `quotaId` で `quotaValue` がなく `retryDelay: 5s` のときは、要求1回で止まり、`error.message` が `今日の Gemini の無料枠を使い切りました。` で始まる。同じ `quotaId` で `RetryInfo` も `Retry-After` もないときは、`error.message` が `明日（太平洋時間の 0 時） 以降にもう一度実行してください` を含む
- **TTS-052**: リポジトリの `README.md` の Gemini の読み上げの説明に、`10 requests per day`、`2026-12-08`、`daily limit` の文字列がある（無料枠の目安と、日の上限では止まり次の日に続きから作れることの説明として）
- **TTS-054**: `voice.engine: irodori` で `voice.voiceCaption: 低めの男性の声`・`voice.styleCaption: 明るく`・`voice.speed: 1.2`・`voice.model: m-script` のとき、模した Irodori に届く本文の `irodori.voice_caption` が `低めの男性の声`、`irodori.style_caption` が `明るく`、`speed` が `1.2`、`model` が `m-script` になる。`voice.styleCaption` が空文字のときと空白だけのときは、本文に `irodori.style_caption` がない。`config set geminiModel m-config` のあとでも、`voice.model` を省けば本文の `model` は `irodori-tts` になる
- **TTS-055**: `voice.engine: irodori` で `IRODORI_URL` がつながらない先のとき、`--json` あり・なしのどちらでも、終了コード 1、`error.code` が `tts-unavailable` になり、`error.message`（`--json` なしは標準エラー）に接続先の URL と `uv run --no-sync python -m irodori_openai_tts` が入り、`audio/` に音声ができない。模した Irodori が `GET /health` に 500 を返すときは、合成の要求が0回で、終了コード 1、`error.code` が `tts-failed` になり、`error.message` に `500` が入る。成功した2枚の `render` では、模した Irodori への `GET /health` が1回だけになる
- **TTS-056**: `voice.engine: irodori` で、`IRODORI_URL` が空で、設定の `irodoriUrl` が模した Irodori の URL のとき、`render` の要求がその模した Irodori に届く。`IRODORI_URL` も別の模した Irodori を指すときは、`IRODORI_URL` の側にだけ届く
- **TTS-058**: `voice.engine: irodori`・`BANGER2MOVIE_IRODORI_RETRY_WAIT_MS=1` で、模した Irodori が合成の要求に 503 を2回返してから成功するとき、`--json` 付きの `render` が終了コード 0 になり、合成の要求が3回で、標準エラーに `5秒待って再試行します（1/3）` を含む行と `10秒待って再試行します（2/3）` を含む行が出て、標準出力は JSON 1つだけになる。503 を返し続けるときは、合成の要求が4回で、終了コード 1、`error.code` が `tts-failed` になり、`error.message` に `503` が入る。400 と本文 `{"detail": "bad"}` を返すときは、合成の要求が1回で `tts-failed`、`error.message` に `400` と `bad` が入る。422 と `detail` が配列の本文を返すときは、合成の要求が1回で `tts-failed`、`error.message` に `422` が入る。401 を返すときは、合成の要求が1回で `tts-failed`、`error.message` に `認証を求めています` が入る。1枚目に成功、2枚目に 500 を返すときは、終了コード 1 で、`audio/` に `001` の `.wav` と `.json` だけが残る
- **TTS-059**: `voice.engine: irodori` で、模した Irodori が 24000 Hz・モノラル・16 bit で 1.5 秒の WAV を返すとき、`audio/001.wav` のバイト列が返した WAV と同じで、`audio/001.json` の `duration` が `1.5` になる。模した Irodori が `RIFF` で始まらない中身を返すとき、また 0 バイトを返すとき、それぞれ `--json` 付きの `render` で合成の要求が1回、終了コード 1、`error.code` が `tts-failed` になり、`error.message` が `Irodori-TTS から WAV が返りませんでした（スライド 1）` になる
- **TTS-060**: `voice.engine` を省いた `script.yaml` を、模した VOICEVOX・模した Gemini・模した Irodori のすべてを向けて `render` したとき、模した Gemini と模した Irodori への要求が0回で、模した VOICEVOX に合成の要求が届く
- **TTS-061**: 作業フォルダに WAV のファイル `ref/me.wav` を置き、`voice: {engine: irodori, reference: ref/me.wav, styleCaption: 明るく}` を持つ2枚の `script.yaml` を、模した Irodori で `render` したとき、模した Irodori の記録で、`GET /health` のあと、最初の `POST /v1/audio/speech` の前に `POST /v1/audio/voices` が1回だけ届く。その本文は `multipart/form-data` で、`file` の中身が `ref/me.wav` のバイト列と等しく、`file` のファイル名が `reference.wav`、`voice_id` が `banger2movie-<ref/me.wav の中身の SHA-256 の16進の先頭 16 文字>` で、`Authorization` のヘッダーがなく、本文に `me.wav` の文字列を含まない。2回の合成の本文は、`voice` がその `voice_id` と等しく、`irodori.voice_caption` がなく、`irodori.style_caption` が `明るく` になる。`PUT`・`DELETE` の要求は届かない。`voice.styleCaption` を空文字にしたときは、合成の本文に `irodori.voice_caption` も `irodori.style_caption` もない
- **TTS-062**: TTS-061 と同じ `render` を `--json` 付きで行ったとき、終了コード 0 で、標準エラーに `参照音声を使います: ref/me.wav。本人の許可がある声だけを使ってください` がちょうど1行出て、標準出力は JSON 1つだけになる。`--json` なしで成功したときも、その行がちょうど1行出て、標準エラーに `upload` の文字列を含まない
- **TTS-064**: TTS-061 と同じ `script.yaml` で、模した Irodori が `POST /v1/audio/voices` に 500 を返すとき、`--json` 付きの `render` は合成の要求が0回で、終了コード 1、`error.code` が `tts-failed` になり、`error.message` に `参照音声をサーバに登録できませんでした（HTTP 500）` が入り、`audio/` に音声ができない。404 を返すときは、`POST /v1/audio/voices` が1回だけで `PUT` の要求がなく、`tts-failed`、`error.message` に `参照音声をサーバに登録できませんでした（HTTP 404）` が入る。401 を返すときは、合成の要求が0回で `tts-failed`、`error.message` に `認証を求めています` が入る。`BANGER2MOVIE_IRODORI_RETRY_WAIT_MS=1` で、`POST /v1/audio/voices` に1回 503、次に成功を返すときは、終了コード 0 で、`POST /v1/audio/voices` が2回、標準エラーに `5秒待って再試行します（1/3）` を含む行が1行、`参照音声を使います` の行がちょうど1行出る。503 を返し続けるときは、`POST /v1/audio/voices` が4回、合成の要求が0回で、`tts-failed`、`error.message` に `参照音声をサーバに登録できませんでした（HTTP 503）` が入る。一度 `render` したあと `ref/me.wav` を消して `render` すると、模した Irodori への要求が0回で、終了コード 1、`error.code` が `invalid-script` になり、`errors` に `path` が `voice.reference` の誤りが入る
- **TTS-065**: 模した Irodori が、初めての `voice_id` の `POST /v1/audio/voices` に 201、すでにある `voice_id` に 409 を返すとき、TTS-061 と同じ `script.yaml` を一度 `render` したあと、2枚目の台本だけを直して `--json` 付きで `render` すると、終了コード 0 で、`POST /v1/audio/voices` が1回（`voice_id` は1回目と同じ）、合成の要求が直した1枚の1回だけ届き、その本文の `voice` がその `voice_id` と等しく、`PUT`・`DELETE` と `/v1/audio/voices` への `GET` の要求がなく、標準エラーに `参照音声を使います` の行がちょうど1行出て、`登録できませんでした` の文字列が出ない。模した Irodori が `POST /v1/audio/voices` にいつも 409 を返すときも、初めての `render` は終了コード 0 で、`POST /v1/audio/voices` が1回、合成の要求が2回届き、`PUT` の要求がなく、`audio/` に WAV が2つできる
- **TTS-066**: リポジトリの `README.md` に、`voice.engine: irodori`、`IRODORI_URL`、`irodoriUrl`、`voiceCaption`、`styleCaption`、`irodori_openai_tts`、`8088`、`5GB`、`Apple Silicon`、`uv sync`、`CMAKE_POLICY_VERSION_MINIMUM`、`SilentCipher`、`読み上げ: Irodori-TTS`、`MIT` の文字列があり、`google cloud`・`oauth`・`youtube-client.json`・`quota`・`upload`（大文字と小文字を区別しない）の文字列がない
- **TTS-067**: リポジトリの `README.md` に、`voice.reference`、`permission`、`someone else's voice` の文字列があり、`voice.reference` の説明の同じ行に `permission` と `someone else's voice` がある（参照音声は本人の許可がある声だけに使い、他人の声を真似ないことの説明として）
- **TTS-068**: `voice.engine: irodori`・`BANGER2MOVIE_IRODORI_TIMEOUT_MS=1500` で、模した Irodori が合成の要求に 10 秒遅れて WAV を返すとき、`--json` 付きの `render` が終了コード 1、`error.code` が `tts-timeout` になり、`error.message` に `つながっています`・`スライド 1 の合成`・`1.5 秒`・`BANGER2MOVIE_IRODORI_TIMEOUT_MS` が入り、`起動していません` が入らず、標準出力は JSON 1つだけになる。合成の要求は1回で、`audio/001.wav` ができず、`render` は始めてから 8 秒以内に終わる（模した Irodori の応答を待たない）。`--json` なしのときは、同じ文言が標準エラーに出る
- **TTS-069**: `voice.engine: irodori`・`BANGER2MOVIE_IRODORI_TIMEOUT_MS=1500` で、模した Irodori が合成の要求に 0.3 秒遅れて WAV を返すとき、`render` が終了コード 0 で `audio/001.wav` ができる。参照音声（`voice.reference`）があり、模した Irodori が `POST /v1/audio/voices` に 2 秒遅れて 201 を返すときも、終了コード 0 で、`GET /health`・`POST /v1/audio/voices`・合成の要求がこの順に届き、`audio/001.wav` ができる
- **TTS-070**: `voice.engine: irodori` で、模した Irodori が合成の要求に、ヘッダーと本文の一部を返したあと接続を壊すとき、また何も返さずに接続を壊すとき、それぞれ `--json` 付きの `render` が終了コード 1、`error.code` が `tts-failed` になり、`error.message` に `途中で切れました` と `スライド 1 の合成` が入り、`起動していません` と `つながっています` が入らない。合成の要求はどちらも1回になる
- **TTS-071**: `voice.engine: irodori` で `IRODORI_URL` が `http://127.0.0.1:1` のとき、`--json` 付きの `render` が終了コード 1、`error.code` が `tts-unavailable` になり、`error.message` に `http://127.0.0.1:1` と `起動していません` が入る
- **TTS-072**: Irodori のエンジンを `/health` の待ち 200 ミリ秒で作り、模した Irodori が `GET /health` に 1 秒遅れて返すとき、前提の確認が `error.code` `tts-timeout` の誤りになり、`error.message` に `/health の応答` と `0.2 秒` が入り、`BANGER2MOVIE_IRODORI_TIMEOUT_MS` が入らない。模した Irodori への合成の要求は0回になる
- **TTS-073**: Irodori のエンジンを参照音声の登録の待ち 200 ミリ秒で作り、模した Irodori が `POST /v1/audio/voices` に 1 秒遅れて返すとき、参照音声の登録が `error.code` `tts-timeout` の誤りになり、`error.message` に `参照音声の登録` と `0.2 秒` が入り、`BANGER2MOVIE_IRODORI_TIMEOUT_MS` が入らない。`POST /v1/audio/voices` は1回で、合成の要求は0回になる
- **TTS-074**: `BANGER2MOVIE_IRODORI_TIMEOUT_MS` が未設定・空・`0`・`-5`・`1.5`・`abc` のとき、合成の待ちが 600 000 ミリ秒、`005000` のとき 5 000 ミリ秒、`99999999999999999999` のとき 2 147 483 647 ミリ秒になる
- **TTS-075**: Irodori の接続の設定が、合成・`/health`・参照音声の登録の待ちが 600 000・30 000・60 000 ミリ秒のとき、ヘッダーの待ちと本文の待ち（`headersTimeout`・`bodyTimeout`）を 600 000 にし、合成の待ちが 1 500 のとき 60 000、900 000 のとき 900 000 にし、どのときも接続を始めるときの待ち（`connectTimeout`）を指定しない
- **TTS-076**: VOICEVOX の要求・Gemini の要求・資料の取得の待ちの定数が、どれも 300 000 ミリ秒より小さい
- **TTS-077**: Irodori の通信の失敗を分ける処理に、`name` が `TimeoutError` の誤り、`cause` の `name` が `TimeoutError` の誤り、`cause.code` が `UND_ERR_HEADERS_TIMEOUT`・`UND_ERR_BODY_TIMEOUT` の誤りを渡すと時間切れになる。`cause.code` が `ECONNREFUSED`・`ENOTFOUND`・`EAI_AGAIN`・`EHOSTUNREACH`・`ENETUNREACH`・`UND_ERR_CONNECT_TIMEOUT`・`ERR_INVALID_URL` の誤り、誤りそのものの `code` が `ERR_INVALID_URL` の誤り、`cause` が `errors` に `code` `ECONNREFUSED` の誤りを持つ `AggregateError` の誤り、`cause.message` が `bad port`・`unknown scheme` の誤りを渡すとつながらないになる。`cause.code` が `UND_ERR_SOCKET`・`ECONNRESET`・`EPIPE` の誤りと、`cause` のない `Error` を渡すと途中で切れた・そのほかになる
- **TTS-078**: リポジトリの `README.md` に `BANGER2MOVIE_IRODORI_TIMEOUT_MS` の文字列があり、`google cloud`・`oauth`・`youtube-client.json`・`quota`・`upload`（大文字と小文字を区別しない）の文字列がない
- **TTS-079**: 模した Irodori（`IRODORI_URL` で指す）で、`voice: {engine: irodori}` だけを持つ3枚の `script.yaml` を `render` したとき、模した Irodori に届く3回の `POST /v1/audio/speech` の本文の `irodori.seed` が、どれも JSON の整数 `42` になる。`voice.seed: 7` を書いたときは3回とも `7`、`voice.seed: 0` を書いたときは3回とも `0` になる。どの本文の `irodori` にも、`seed`・`voice_caption`・`style_caption` 以外のキーがない
- **TTS-080**: TTS-061 と同じ `ref/me.wav` で、`voice: {engine: irodori, reference: ref/me.wav, styleCaption: ""}` の `script.yaml` を模した Irodori で `render` したとき、合成の本文の `irodori` が `{"seed": 42}` とちょうど等しい。`styleCaption: 明るく`・`seed: 9` のときは、`irodori` が `{"style_caption": "明るく", "seed": 9}` とちょうど等しい
- **TTS-084**: リポジトリの `README.md` に `voice.seed` の文字列があり、`voice.seed` のある行のどれかに `re-synthesized` がある（シードを変えるとすべてのスライドが作り直されることの説明として）。`google cloud`・`oauth`・`youtube-client.json`・`quota`・`upload`（大文字と小文字を区別しない）の文字列がない
- **TTS-085**: リポジトリの `README.md` の Gemini の読み上げの説明に、`vary`、`seed`、`2026-12-08`、`voice.instruction`、`short`、`voicevox`、`irodori`、`audio/` の文字列がある（声がスライドごとに揺れうること、公式の文書に声を固定する方法が見つからなかったこと、指示を短くすること、揺れが気になるときの選び方、1 枚だけ直したときの調子の変わりと全部の作り直し方の説明として）。`google cloud`・`oauth`・`youtube-client.json`・`quota`・`upload`（大文字と小文字を区別しない）の文字列がない
- **TTS-086**: TTS-038 と同じ2枚の `script.yaml` を `render` したとき、模した Gemini に届く2回の本文のどの階層にも `seed`・`temperature`・`previous_interaction_id` のキーがなく、`generation_config` のキーが `speech_config` だけになる
- **TTS-087**: 応答を遅らせる模した VOICEVOX で2枚の `script.yaml` の `render` を始め、合成の要求が届いたあとに `render` のプロセスへ SIGTERM を送ったとき、終了コード 143 で終わり、`audio/` に `.tmp` で終わるファイルが残らず、合成の途中だったスライドの `audio/<番号>.json` ができない。そのスライドの `audio/<番号>.json` が前からあるときは、中身が変わらない
- **TTS-088**: 模した Irodori（`IRODORI_URL` で指す。合成のたびに `input` から決まる 24000 Hz・モノラル・16 bit の短い WAV を返し、台本が違えば違うバイト列を返す）で、`voice: {engine: irodori, firstSlideAsReference: true}` を持つ3枚の `script.yaml` を `render` したとき、模した Irodori の記録が `GET /health`、1枚目の `POST /v1/audio/speech`、`POST /v1/audio/voices`、2枚目の `POST /v1/audio/speech`、3枚目の `POST /v1/audio/speech` の順に並び、`POST /v1/audio/voices` はちょうど1回になる。登録の本文は `multipart/form-data` で、部分が `voice_id` と `file` の2つだけ、`voice_id` が `banger2movie-<audio/001.wav の中身の SHA-256 の16進の先頭 16 文字>`、`file` のファイル名が `reference.wav`、`file` の中身が `audio/001.wav` のバイト列と等しく、`Authorization` のヘッダーがない。`PUT`・`DELETE` の要求は届かない
- **TTS-089**: TTS-088 と同じ `render` で、1枚目の合成の本文は `voice` が `none`、`irodori` が `{"voice_caption": "落ち着いた、聞き取りやすい女性の声", "style_caption": "穏やかに、はっきりと話す", "seed": 42}` とちょうど等しい。2枚目と3枚目の合成の本文は、`voice` が TTS-088 の `voice_id` と等しく、`irodori` が `{"style_caption": "穏やかに、はっきりと話す", "seed": 42}` とちょうど等しい。どの本文のどの階層にも `continuation_wav`・`original_text`・`continuation_latent`・`ref_wav` のキーがない
- **TTS-090**: `voice: {engine: irodori, firstSlideAsReference: true, voiceCaption: 低めの男性の声, styleCaption: "", seed: 7}` を持つ3枚の `script.yaml` を模した Irodori で `render` したとき、1枚目の合成の本文の `irodori` が `{"voice_caption": "低めの男性の声", "seed": 7}` とちょうど等しく、2枚目と3枚目の `irodori` が `{"seed": 7}` とちょうど等しい
- **TTS-092**: TTS-088 の `render` のあと、`audio/001.json` の `key` が `["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1, 42, <1枚目の台本>]` の JSON の文字列の SHA-256 と等しく、`audio/002.json`・`audio/003.json` の `key` が `["irodori", "irodori-tts", "", "穏やかに、はっきりと話す", <audio/001.wav の中身の SHA-256 の16進（小文字、64 桁）>, 1, 42, <そのスライドの台本>]` の JSON の文字列の SHA-256 と等しい
- **TTS-093**: TTS-088 の `render` のあと、何も変えずにもう一度 `render` すると、模した Irodori への要求（`/health` と `/v1/audio/voices` を含む）が0回で、標準エラーに `参照音声として登録します` が出ない。`IRODORI_URL` をつながらない先にしても、終了コード 0 で動画ができる
- **TTS-094**: 模した Irodori が、初めての `voice_id` の `POST /v1/audio/voices` に 201、すでにある `voice_id` に 409 を返すとき、TTS-088 と同じ `script.yaml` を一度 `render` したあと、2枚目の台本だけを直して `--json` 付きで `render` すると、終了コード 0 で、この `render` の記録が `GET /health`、`POST /v1/audio/voices`（`voice_id` は1回目と同じ）、2枚目の合成1回の順に並び、標準エラーに `登録できませんでした` の文字列が出ず、`audio/001.json` と `audio/003.json` は変わらない。続けて1枚目の台本だけを直して `render` すると、合成の要求が3回（1枚目、そのあとに `POST /v1/audio/voices` が1回、そのあと2枚目・3枚目）届き、登録の `voice_id` が前の `render` のものと違い、新しい `audio/001.wav` の中身の SHA-256 の先頭 16 文字のものになる
- **TTS-096**: TTS-088 と同じ `render` を `--json` 付きで行ったとき、終了コード 0 で、標準エラーに `1 枚目の音声を参照音声として登録します（ID: <TTS-088 の voice_id>）。登録した声はサーバに残ります` がちょうど1行出て、標準エラーに `upload` と `許可` の文字列がなく、標準出力は JSON 1つだけになる。`--json` なしで成功したときも、その行がちょうど1行出る
- **TTS-097**: TTS-088 と同じ `script.yaml` で、模した Irodori が `POST /v1/audio/voices` に 500 を返すとき、`--json` 付きの `render` は終了コード 1、`error.code` が `tts-failed` で、`error.message` に `参照音声をサーバに登録できませんでした（HTTP 500）` が入り、合成の要求は1枚目の1回だけ（2枚目・3枚目は0回）で、`audio/001.wav` と `audio/001.json` が残り、`audio/` に `002`・`003` のファイルができない。そのあと模した Irodori を直して `render` すると、合成の要求は2枚目と3枚目の2回になる。401 を返すときは、`tts-failed` で、`error.message` に `IRODORI_API_KEY を設定せずにサーバを起動してください` が入り、2枚目・3枚目の合成は0回になる。`BANGER2MOVIE_IRODORI_RETRY_WAIT_MS=1` で、`POST /v1/audio/voices` に1回 503、次に 201 を返すときは、終了コード 0 で、`POST /v1/audio/voices` が2回、標準エラーに `5秒待って再試行します（1/3）` を含む行が1行、`参照音声として登録します` を含む行がちょうど1行出る
- **TTS-098**: `voice: {engine: irodori, firstSlideAsReference: true}` で、`skip` が `false` のスライドが1つだけ（1枚だけ、または3枚のうち2枚が `skip: true`）の `script.yaml` を模した Irodori で `render` したとき、`POST /v1/audio/voices` が0回で、標準エラーに `参照音声として登録します` が出ず、合成の本文の `voice` が `none`、`irodori` が `{"voice_caption": "落ち着いた、聞き取りやすい女性の声", "style_caption": "穏やかに、はっきりと話す", "seed": 42}` とちょうど等しく、`.json` の `key` が `firstSlideAsReference` を省いたときと等しい。1枚目が `skip: true` の3枚の `script.yaml` を `render` したときは、2枚目の合成の本文の `voice` が `none`、登録の `file` の中身が `audio/002.wav` のバイト列と等しく、`voice_id` が `audio/002.wav` の中身の SHA-256 の先頭 16 文字のもので、3枚目の合成の本文の `voice` がその `voice_id` と等しく、`audio/` に `001` のファイルができない
- **TTS-099**: リポジトリの `README.md` に `voice.firstSlideAsReference` の文字列があり、`voice.firstSlideAsReference` のある行のどれかに `re-synthesized` と `remain` の両方がある（最初のスライドを直すと残りのスライドが作り直されることと、登録した声がサーバに残ることの説明として）。`google cloud`・`oauth`・`youtube-client.json`・`quota`・`upload`（大文字と小文字を区別しない）の文字列がない
- **TTS-100**: `voice: {engine: irodori, firstSlideAsReference: true}` を持つ3枚の `script.yaml` の `render` を、`POST /v1/audio/voices` の応答を遅らせる模した Irodori で始め、登録の要求が届いたあとに `render` のプロセスへ SIGTERM を送ったとき、終了コード 143 で終わり、合成の要求は1枚目の1回だけで、`audio/001.wav` と `audio/001.json` が残り、`audio/` に `002`・`003` のファイルと `.tmp` で終わるファイルがない
- **TTS-101**: 模した Irodori（TTS-088 と同じもの）で、`voice: {engine: irodori}` だけを持つ3枚の `script.yaml`（`voice.firstSlideAsReference` を省く）を `render` したとき、模した Irodori の記録が `GET /health`、1枚目の `POST /v1/audio/speech`、`POST /v1/audio/voices`、2枚目の `POST /v1/audio/speech`、3枚目の `POST /v1/audio/speech` の順に並び、`POST /v1/audio/voices` はちょうど1回で、その `file` の中身が `audio/001.wav` のバイト列と等しい。1枚目の合成の本文の `voice` が `none`、2枚目と3枚目の合成の本文の `voice` が登録の `voice_id` と等しく、`irodori` が `{"style_caption": "穏やかに、はっきりと話す", "seed": 42}` とちょうど等しい。`audio/001.json` の `key` が `["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1, 42, <1枚目の台本>]` の JSON の文字列の SHA-256 と等しく、`audio/002.json`・`audio/003.json` の `key` が `["irodori", "irodori-tts", "", "穏やかに、はっきりと話す", <audio/001.wav の中身の SHA-256 の16進（小文字、64 桁）>, 1, 42, <そのスライドの台本>]` の JSON の文字列の SHA-256 と等しい。標準エラーに `1 枚目の音声を参照音声として登録します（ID: <登録の voice_id>）。登録した声はサーバに残ります` がちょうど1行出る。同じ `voice` で1枚だけの `script.yaml` を `render` したときは、`POST /v1/audio/voices` が0回で、標準エラーに `参照音声として登録します` が出ない
- **TTS-102**: `voice: {engine: irodori, firstSlideAsReference: false}` を持つ3枚の `script.yaml` を模した Irodori で `render` したとき、`POST /v1/audio/voices` が0回で、3回の合成の本文の `voice` がどれも `none`、`audio/*.json` の `key` がどれも `["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1, 42, <台本>]` の JSON の文字列の SHA-256 と等しく、標準エラーに `参照音声として登録します` が出ない
- **TTS-103**: 作業フォルダに WAV のファイル `ref/me.wav` を置き、`voice: {engine: irodori, reference: ref/me.wav}`（`voice.voiceCaption` と `voice.firstSlideAsReference` を書かない）を持つ3枚の `script.yaml` を模した Irodori で `render` したとき、終了コード 0 で、`POST /v1/audio/voices` がちょうど1回で、その `file` の中身が `ref/me.wav` のバイト列と等しく（`audio/001.wav` を登録しない）、3回の合成の本文の `voice` がどれも `banger2movie-<ref/me.wav の中身の SHA-256 の16進の先頭 16 文字>` と等しい。標準エラーに `参照音声を使います: ref/me.wav。本人の許可がある声だけを使ってください` が出て、`1 枚目の音声を参照音声として登録します` が出ない
- **TTS-104**: `voice: {engine: irodori, firstSlideAsReference: true}` で一度 `render` した3枚の作業フォルダの `voice.firstSlideAsReference` を `false` に書き換えて `render` すると、合成の要求が2枚目と3枚目の2回で、その本文の `voice` が `none`、`POST /v1/audio/voices` が0回になる。`voice: {engine: irodori, firstSlideAsReference: false}` で一度 `render` した3枚の作業フォルダ（既定を `false` にしていた版で作った作業フォルダと同じキー）から `firstSlideAsReference` の行を消して `render` すると、合成の要求が2枚目と3枚目の2回（1枚目は0回）で、`POST /v1/audio/voices` が1回、その `file` の中身が前からある `audio/001.wav` と等しく、`audio/001.wav` と `audio/001.json` のバイト列が前と変わらず、標準エラーに `1 枚目の音声を参照音声として登録します` を含む行がちょうど1行出る。そのあと何も変えずにもう一度 `render` すると、模した Irodori への要求（`/health` を含む）が0回になる
- **TTS-105**: リポジトリの `README.md` の `voice.firstSlideAsReference` のある行のどれかに ``default `true` `` があり、どれかに `voice.firstSlideAsReference: false` があり、どれかに `re-synthesized once` がある（既定が `true` であること、`false` で使わなくできること、既定を `false` にしていた版で作った音声が 1 回作り直されることの説明として）。`README.md` に ``Do not set `voice.firstSlideAsReference` to `true` `` の文字列がなく、`google cloud`・`oauth`・`youtube-client.json`・`quota`・`upload`（大文字と小文字を区別しない）の文字列がない
- **TTS-106**: 模した Irodori（`IRODORI_URL` で指す）で、`voice: {engine: irodori, firstSlideAsReference: false}` を持つ2枚の `script.yaml` を `render` したとき、`audio/001.wav`・`audio/002.wav` と、`key` と `duration` を持つ `.json` ができ、模した Irodori に `POST /v1/audio/speech` が2回届く。本文は、`input` が各スライドの台本とちょうど等しく、`model` が `irodori-tts`、`voice` が `none`、`response_format` が `wav`、`speed` が `1`、`irodori.voice_caption` が `落ち着いた、聞き取りやすい女性の声`、`irodori.style_caption` が `穏やかに、はっきりと話す` で、`stream_format` がない。どの要求にも `Authorization` のヘッダーがない
- **TTS-107**: `voice: {engine: irodori, firstSlideAsReference: false}` の2枚の作業フォルダを一度 `render` すると、`audio/*.json` の `key` が `["irodori", "irodori-tts", <声の説明>, <話し方>, "", <速さ>, 42, <台本>]` の JSON の文字列の SHA-256 と等しい。何も変えずにもう一度 `render` すると、模した Irodori への要求（`/health` を含む）が0回になり、`IRODORI_URL` をつながらない先にしても終了コード 0 で動画ができる。`voice.seed` を省いた状態から `voice.seed: 42` を書き足して `render` すると、合成の要求が0回になる。2枚目の台本だけを直すと合成の要求が1回になり、1枚目の台本だけを直すと合成の要求が1回で、その本文の `input` が1枚目の台本と等しい（2枚目の台本は届かない）。`voice.voiceCaption`・`voice.styleCaption`・`voice.speed`・`voice.model`・`voice.seed` をそれぞれ1つずつ変えると（`firstSlideAsReference: false` は書いたまま）合成の要求がそのたびに2回、設定の `geminiModel` を変えると0回になる。`script.yaml` の `voice` を `{engine: voicevox}` から `{engine: irodori, firstSlideAsReference: false}` に書き換えて `render` すると模した Irodori に合成の要求が2回、`{engine: voicevox}` に戻して `render` すると模した VOICEVOX に合成の要求が2回届く
- **TTS-108**: `voice: {engine: irodori, firstSlideAsReference: false}` の2枚の作業フォルダの `audio/` に、シードのない並び `["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1, <台本>]` の JSON の文字列の SHA-256 を `key` に持つ `001.json`・`002.json` と、対になる `.wav` を置いて、模した Irodori で `render` すると、合成の要求が2回届き、`audio/*.json` の `key` が、シードを入れた並び `["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1, 42, <台本>]` の SHA-256 になる
- **TTS-109**: TTS-061 の `render` のあと、`audio/*.json` の `key` が `["irodori", "irodori-tts", "", "明るく", <ref/me.wav の中身の SHA-256 の16進>, 1, 42, <台本>]` の JSON の文字列の SHA-256 と等しい。何も変えずにもう一度 `render` すると、模した Irodori への要求（`/health` と `/v1/audio/voices` を含む）が0回で、標準エラーに `参照音声を使います` が出ない。ファイルの名前だけを `ref/me2.wav` に変えて `voice.reference` を書き直して `render` すると、要求が0回になる。参照音声の中身を別の WAV に変えて `render` すると、`POST /v1/audio/voices` が1回、合成の要求が2回届き、`voice_id` が新しい中身の SHA-256 の先頭 16 文字のものになる。`voice.reference` を消し、`voice.firstSlideAsReference: false` を書いて `render` すると、合成の要求が2回届き、`POST /v1/audio/voices` は届かず、本文の `voice` が `none` になる。`voice.reference` を消し、`voice.firstSlideAsReference` を書かずに `render` したときは、合成の要求が2回届き、1枚目の本文の `voice` が `none`、`POST /v1/audio/voices` が1回でその `file` の中身が新しい `audio/001.wav` のバイト列と等しく（参照音声だったファイルは登録しない）、2枚目の本文の `voice` がその登録の `voice_id` と等しく、標準エラーに `参照音声を使います` が出ない
