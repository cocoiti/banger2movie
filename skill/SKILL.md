---
name: banger2movie
description: banger.page の資料の URL か手元の資料のフォルダから、読み上げ付きの動画を作る。資料から動画を作る依頼で使う。
version: {{version}}
---

# banger2movie

`banger2movie` コマンドで、banger.page の資料から読み上げ付きの動画を作る。台本（読み上げの文章）はあなたが書く。YouTube には人が YouTube Studio で上げる（あなたは上げない）。

## いつ使うか

banger.page の資料の URL か、手元の banger の資料のフォルダから、読み上げ付きの動画を作る依頼のとき。

## 資料の取り方

公開している資料は、資料の URL を `banger2movie fetch <banger.page の URL>` に渡して取る。CLI は banger.page の認証を持たない。

まだ公開していない資料は、手元の資料のフォルダ（入口の `index.html` と、それが読む画像などのファイルを持つフォルダ）を `banger2movie fetch <フォルダ>` に渡して取る。このとき CLI は banger.page にアクセスしない。

- **banger.page に上げてあるが公開していない自分の資料**: banger.page の MCP の `get` を `include_html: true` で呼び、入口の HTML と資料のファイルを取る。それを手元のフォルダに書き（入口は `index.html`）、`banger2movie fetch <フォルダ> --url <公開予定の URL> --json` に渡す。資料の一覧は MCP の `list` で見る（公開していない資料・公開を止めた資料が `list` に出るかは確かめていない）。
- **一度も上げていない資料**: MCP では取れない。`index.html` のあるフォルダをそのまま `banger2movie fetch <フォルダ> --json` に渡す。
- 使う人のユーザー名が設定されていないと `username-required`（終了コード 2）で止まる。人にユーザー名を聞き、`--user <名前>` を付けて実行し直す。
- `--url` がないと、`source.url` は `local:<フォルダのパス>` になる。手元の資料から作った動画を人が上げる前に、資料を公開してもらい、`script.yaml` の `source.url` を公開後の URL に直して `render` をやり直す（`local:` のままだと、説明欄の文章に元の資料の行が入らない）。公開後の URL が分かっていれば、最初の `fetch` から `--url` を付けておく。
- 手元の資料では、他人の資料かもしれないときの注意は出ない。

## 手順

1. `banger2movie fetch <URL> --json`（手元の資料なら `banger2movie fetch <フォルダ> --json`）で資料を取り、作業フォルダに下書きを作る。成功すると `{"ok": true, "dir": "<作業フォルダ>", "script": "<script.yaml のパス>", "slides": <スライドの数>, "source": {...}}` が出る。作業フォルダの既定は今のディレクトリの下の `out/<ユーザー名>-<スラッグ>/`（`--out <dir>` で変えられる）。作業フォルダにもう `script.yaml` があるときは `script-exists` で止まる。書いた台本を消してよいと人が言ったときだけ `--force` を付ける。
2. `script.yaml` の各スライドの `text`・`notes` と、`image` のスライドの画像（`slides/<番号>.png`）を見て、各スライドの `narration` に台本を書く（下の「台本の書き方」）。`narration` のほかの項目は、人の指示がなければ変えない。
3. `banger2movie validate <dir> --json` で、誤りと未記入がないことを確かめる。`{"ok": true, "errors": [], "missingNarration": []}` になるまで直す。誤りがあれば終了コード 1 で、`errors` に `{"path": "<項目の場所>", "message": "<内容>"}` が並ぶ。`missingNarration` は台本が未記入のスライドの番号（1 から）。
4. `banger2movie render <dir> --json` で音声と動画を作る。成功すると `{"ok": true, "video": "<video.mp4 のパス>", "description": "<description.txt のパス>", "duration": <秒>, "slides": <動画に入れたスライドの数>}` が出る。
5. 動画のパス（`video`）と説明欄の文章のパス（`description`）を人に示し、動画を確かめてもらう。直したいところがあれば `script.yaml` を直して 3 から繰り返す。
6. YouTube には人が YouTube Studio でブラウザから上げる。あなたは上げない。人には、`video.mp4` を上げ、`description.txt` の中身を説明欄に貼り、まず `Private` か `Unlisted` で確かめてから `Public` にするよう伝える。

## 台本の書き方

- `source.lang` の言語で書く。
- 資料・ノートに書かれていない事実を足さない。`text` と `notes` とスライドの画像にあることだけを話す。
- 1 枚あたり数文にする。
- 書き方はエンジン（`voice.engine`）ごとに違う。
  - `voicevox`（既定）: 英単語・略語・記号は読み違えやすいので、読みをカタカナ・ひらがなで書く（例 `API` は「エーピーアイ」）。口調は話者（`voice.speaker`）に合わせる。既定の話者のずんだもんなら、語尾を「〜のだ」「〜なのだ」にする。
  - `gemini`: 英単語・略語・数字はカタカナに直さず、そのまま書いてよい。口調・感情・速さは台本の語尾ではなく `voice.instruction` に短い句で指定する（例 `落ち着いた、聞き取りやすい声で`）。ずんだもんの語尾（「〜のだ」）にしない。
    - 指示は台本に混ざらず、読み上げられない。話し方だけを伝える。多くの場合は指示なしで足りる。
    - 指示に書かないもの: 年齢・性別・名前・恒久の訛りと、「声を変えない」のような話し方でない指示。声そのものは `voice.speaker` で選ぶ。
    - 指示は長く書かない（短い 1 句か、空にする）。長い指示や箇条の多い指示は、声の揺れを増やす。
    - `gemini` では、声の高さや調子がスライドごとに揺れうる（Gemini には声をそろえる手を使っていない）。選ぶ前の説明で人に伝える。
  - `irodori`: 口調・感情・速さは台本の語尾ではなく `voice.styleCaption` に短い句で書く（例 `穏やかに、はっきりと話す`）。ずんだもんの語尾（「〜のだ」）にしない。
    - `voice.voiceCaption`（声の説明）は人が決めた声なので、人に確かめずに変えない。
    - 声の説明と話し方は台本と別に送られ、読み上げられない。台本に話し方の指示を混ぜない。
    - 固有名詞・英語・数字・記号の読みはモデルしだい。最初の数枚だけを `render` して（ほかのスライドは一時的に `skip: true` にする）、人に聞いて読みを確かめてもらう。おかしいところは台本をひらがな・カタカナに書き直してから、全部を作る。
- `overview` などの `skip: true` のスライドは動画に入らないので、`narration` を書かなくてよい。
- 複数行の文章は YAML のブロックの形（`|`）で書く。

## 読み上げのエンジンと声

- 人が声やエンジンを指定したら、それに従う。下書きの段階なら `banger2movie fetch <資料> --engine <voicevox|gemini> --speaker <声の名前>`（Irodori-TTS なら `banger2movie fetch <資料> --engine irodori`。`--speaker` は付けない）で指定し、取ったあとなら `script.yaml` の `voice`（`engine`・`speaker` など）を直す。
- 指定がなければ VOICEVOX（`voice.engine` を書かない）にする。
- `gemini` を選ぶときは、環境変数 `GEMINI_API_KEY` が設定されているかを `render` の前に確かめる（値は出力しない）。ないときは `render` する前に、人にキーの設定を頼む。選ぶ前に、次のことをそのまま人に伝え、了承を得てから `voice.engine` を `gemini` にする: Gemini の呼び出しには料金がかかることがある、台本の文（`narration`）と `voice.instruction` が Google に送られる、無料枠では送った文が Google の製品の改善に使われうる（有料枠とは扱いが違う）。機密の資料なら VOICEVOX（手元で動き、外に送らない）を勧める。`render` が `gemini-api-key-missing` で止まったときも、人にキーの設定を頼み、設定してもらってから実行し直す。
- `gemini` で、人が「途中で声が変わる」「スライドごとに声が違う」と言ったら、揺れがこのエンジンの限界であることを伝え、`voicevox`（話者が固定）か `irodori`（seed を固定して送る）を提案する。`irodori` を勧めるときは、下の選ぶ前に人に伝えることを伝えて了承を得る。人が言い出していないのにエンジンを変えない。1 枚だけ台本を直すとその 1 枚の調子が前後と変わりうる。全部を同じ回で作り直したいときは、人に確かめてから `audio/` を消す。
- `irodori`（Irodori-TTS。料金はなく、接続先が手元のサーバ（既定の `127.0.0.1`）のときは外に送らない）を勧めるのは、外に送りたくない・料金を避けたいときで、VOICEVOX より自然な声がほしいとき、または声を説明の文（`voice.voiceCaption`）で決めたいとき。
  - 選ぶ前に、次のことをそのまま人に伝え、了承を得てから `voice.engine` を `irodori` にする: Python と uv が要る、モデルに約 5GB の空きが要る、GPU か Apple Silicon が要る（CPU でも動くが遅い）、サーバは人が自分で立てる、初回はモデルを取って読み込むので遅い、既定で 1 枚目の音声が Irodori-TTS のサーバに登録されて、サーバに残る（消すのは人がサーバで行う。`voice.firstSlideAsReference: false` を書けば登録しない）。
  - `render` が `tts-unavailable` で止まったときは、Irodori-TTS のサーバが起動していない。`error.message` にある接続先と起動の例を人に示して、サーバの起動を頼み、起動してもらってから実行し直す。あなたはサーバを起動しない（重いモデルを人の許可なく読み込まないため）。
  - `render` が `tts-timeout` で止まったときは、Irodori-TTS のサーバは動いているので、サーバの起動は頼まない。人に、サーバの負荷で合成が待ちの時間に終わらなかったこと（CPU で動かすと遅い）を伝え、環境変数 `BANGER2MOVIE_IRODORI_TIMEOUT_MS`（ミリ秒）で待ちを延ばすか、台本を短くするかを人に確かめる。確かめずに、同じ `render` を繰り返さない。
  - 人が「途中で声が変わる」「スライドごとに声が違う」と言ったときは、次のとおりにする。既定で、1 枚目の音声を参照音声にして 2 枚目以降を合成している（`voice.firstSlideAsReference`）。まず `voice.seed`（seed (random seed)。合成の初めの雑音を決める整数で、`voice.speed`（速さ）とは別の項目）を別の整数に変えると声が変わることを伝える。`voice.seed` を変えるとすべてのスライドを作り直す（時間がかかる）ので、人の了承を得てから変える。`voice.seed` を変えてもそろわないときは、参照音声（`voice.reference`）を提案する。ただし参照音声は、下の「参照音声の決まり」のとおり、人が許可のある声を指定したときだけ使う（`voice.reference` を書くと、1 枚目の音声は参照音声にしない）。既定の注意として、次の 2 点を人に伝える。(1) 1 枚目を直すと、2 枚目以降が全部作り直しになる（時間がかかる）。(2) 1 枚目は声の説明で作り、2 枚目以降はその音声をまねて作るので、完全には同じ声にならないことがある。人が「1 枚目を参照音声にしたくない」「サーバに残したくない」と言ったら、`voice.firstSlideAsReference: false` を書く。書くと 2 枚目以降を作り直す（時間がかかる）ことを伝え、了承を得てから書く。人が言い出していないのに `voice.seed` を変えず、`voice.firstSlideAsReference` を書かない（`false` にも `true` にもしない）。
  - 台本の書き方は上の「台本の書き方」の `irodori`、参照音声は下の「参照音声の決まり」に従う。


## script.yaml の項目と決まり

| 項目 | 必須 | 決まり | 既定 |
|---|---|---|---|
| `version` | 必須 | 整数の `1` | - |
| `source.url`・`source.user`・`source.slug`・`source.title`・`source.author` | 必須 | 文字列 | - |
| `source.version` | 必須 | 1以上の整数。`source.local` が `true` のときだけ `0` も可 | - |
| `source.lang` | 任意 | 文字列 | `ja` |
| `source.local` | 任意 | 真偽値（手元の資料なら `true`） | `false` |
| `video.width`・`video.height` | 任意 | 2以上の偶数の整数 | `1920`・`1080` |
| `video.fps` | 任意 | 1以上60以下の整数 | `30` |
| `voice.engine` | 任意 | 使えるエンジンの名前。`voicevox`・`gemini`・`irodori` のどれか | `voicevox` |
| `voice.speaker` | 任意 | 空でない文字列。`voicevox` では話者の名前、`gemini` では声の名前。`voicevox`・`gemini` のときだけ書ける | `voicevox` は `ずんだもん`、`gemini` は `Kore` |
| `voice.style` | 任意 | 空でない文字列。`voicevox` のときだけ書ける | `ノーマル` |
| `voice.speed` | 任意 | 0.5以上2.0以下の数。どのエンジンでも書ける | `1.0` |
| `voice.instruction` | 任意 | 話し方（口調・感情・速さ）の短い指示。台本とは別に送られ、読み上げられない。文字列で、500 文字以下。空文字・空白だけは指示なしと同じ。`gemini` のときだけ書ける | 空（指示なし） |
| `voice.model` | 任意 | 空でない文字列。`gemini`・`irodori` のときだけ書ける。`irodori` ではサーバに渡すモデルの名前 | `gemini` は設定の `geminiModel`、なければ既定のモデル。`irodori` は `irodori-tts` |
| `voice.voiceCaption` | 任意 | 声の説明。文字列で、500 文字以下。空文字・空白だけは誤り。`irodori` のときだけ書ける。`voice.reference` と併せては書けない | `落ち着いた、聞き取りやすい女性の声`。`voice.reference` があるときは既定を埋めない |
| `voice.styleCaption` | 任意 | 話し方。文字列で、500 文字以下。空文字・空白だけは話し方なしと同じ。`irodori` のときだけ書ける | `穏やかに、はっきりと話す` |
| `voice.reference` | 任意 | 参照音声（声の手本にする音声のファイル）。空でない文字列で、`script.yaml` からの相対パス。ファイルがあり、拡張子が `.wav`・`.flac`・`.mp3`・`.m4a`・`.ogg`・`.opus`・`.aac`・`.webm` のどれかで、1 バイト以上 20MB 以下。`irodori` のときだけ書ける。`voice.voiceCaption` と併せては書けない。下の「参照音声の決まり」を守る | なし（参照音声を使わない） |
| `voice.seed` | 任意 | シード（Irodori-TTS の合成の初めの雑音を決める数。すべてのスライドに同じ値を送り、声をそろえる）。0 以上 2147483647 以下の整数（`0` も使える）。`irodori` のときだけ書ける。`voice.reference` と併せても書ける | `42` |
| `voice.firstSlideAsReference` | 任意 | 真偽値（`true` か `false`）。`true` のとき、動画に入れる最初のスライドの音声をサーバに参照音声として登録し、残りのスライドをその声で合成する。`irodori` のときだけ書ける。`true` を書いたときは `voice.reference` と併せては書けない。省いて `voice.reference` を書いたときは誤りにせず、参照音声を使い、1 枚目は参照音声にしない。`voice.voiceCaption`・`voice.styleCaption`・`voice.seed` とは併せて書ける | `true`（`voice.reference` を書いたときは `false`） |
| `slides` | 必須 | 1つ以上の要素を持つ配列 | - |
| `slides[].image` | 必須 | `script.yaml` からの相対パスで、ファイルがある | - |
| `slides[].text`・`slides[].notes` | 任意 | 文字列 | 空 |
| `slides[].narration` | 必須 | 文字列（未記入でもよいが、`render` はできない） | - |
| `slides[].pause` | 任意 | 0以上10以下の数 | `0.5` |
| `slides[].skip` | 任意 | 真偽値 | `false` |

- 上の表にない項目は誤り（書き間違いに気づくため）。
- `skip` が `false` のスライドが 1 つもないときは誤り。
- 値の型が決まりと違うときは誤り（例 `pause: "a"`、`skip: "yes"`）。暗黙の変換はしない。
- 同じ連想配列の中でキーが重なるときは誤り。
- `slides[].image`・`voice.reference` の絶対パスと、`..` で `script.yaml` のあるフォルダの外に出るパスは誤り。
- `voice.speaker` は `voicevox`・`gemini` のときだけ、`voice.style` は `voicevox` のときだけ、`voice.instruction` は `gemini` のときだけ、`voice.model` は `gemini`・`irodori` のときだけ、`voice.voiceCaption`・`voice.styleCaption`・`voice.reference`・`voice.seed`・`voice.firstSlideAsReference` は `irodori` のときだけ書ける（`voice.engine` を省いたときは `voicevox`）。エンジンに合わない項目は誤り。

## 参照音声の決まり

参照音声（`voice.reference`）は、`voice.engine` が `irodori` のときに、声の手本にする音声のファイル。使ってよいのは、その声の本人の許可がある声だけ。

- `voice.reference` を、人に確かめずに書かない。書いてよいのは、人が「このファイルの声を使う」と指定し、その声の本人の許可がある、と人が答えたときだけ（2 つともそろうこと）。
- 他人の声（有名人・知人・資料の作者など）を、許可なく真似る目的では使わない。許可を確かめられないときは `voice.reference` を書かず、`voice.voiceCaption`（声の説明）で代えるよう人に勧める。
- 参照音声のファイルは作業フォルダの中に置く（`script.yaml` からの相対パスで書く）。
- `render` は、そのファイルを Irodori-TTS のサーバに登録する。登録した声はサーバに残る（CLI は消さない）。書く前に、このことを人に伝える。
- `voice.reference` と `voice.voiceCaption` は併せて書けない（参照音声が声を決める）。話し方の `voice.styleCaption` は併せて書ける。

## 他人の資料かもしれないときの注意

資料の作者が使う人自身でないかもしれないとき、`fetch` は `注意: この資料（<URL>）の作者は @<ユーザー名> です。…` という注意を出し、確認を求める。banger.page の規約では、資料の著作権は作者に残る。

- 注意が出たら、その文言をそのまま人に示す（`--json` のときは `warnings` に入っている）。
- 人が進めてよいと言うまで `--yes` を付けない。人の了承なしに `--yes` を付けて実行し直さない。

## 終了コードと `--json` の形

| 終了コード | 意味 |
|---|---|
| 0 | 成功 |
| 1 | 実行中の失敗（取得・検証・外部のツールやサービスの失敗など） |
| 2 | 使い方の誤り（知らないコマンド・オプション、引数の不足、対象が見つからない） |
| 3 | 人の確認が要る |

- `--json` を付けると、標準出力に JSON がちょうど 1 つ出る。成功なら `{"ok": true, ...}`、失敗なら `{"ok": false, "error": {"code": "<識別子>", "message": "<説明>"}}`。注意があるときは `"warnings": ["<文言>", ...]` が加わる。
- 終了コード 3 で `error.code` が `confirmation-required` のときは、`warnings` と `error.message` を人に示し、人が了承してから `--yes` を付けて実行し直す。
- `render` が `tts-unavailable` で止まったときは、読み上げのエンジン（`voicevox` なら VOICEVOX、`irodori` なら Irodori-TTS のサーバ）が起動していない。`error.message` にある起動の例を人に示し、起動してもらってから実行し直す。Irodori-TTS のサーバは、あなたが起動しない。
- `render` が `gemini-api-key-missing` で止まったときは、`GEMINI_API_KEY` が未設定。人に環境変数の設定を頼み、設定してもらってから実行し直す。
- `render` が `invalid-script` で止まったときは、`validate` と同じ `errors` を見て `script.yaml` を直す。
