# 中間ファイル script.yaml

## 概要

`script.yaml` は、1つの資料から動画を作るための中間ファイルで、作業フォルダの直下に置く。元の資料の情報、動画と声の設定、スライドごとの画像・元のテキスト・読み上げの台本・間を持つ。`fetch` が下書きを書き、人かエージェント（[skill.md](skill.md)）が台本を埋め、`render`（[video.md](video.md)）がこれだけを読んで音声と動画を作る。人が直してから作り直せるよう、手で読み書きしやすい YAML にする。

## 用語

- **台本**: スライドごとの読み上げの文章（`narration`）。
- **未記入**: `narration` が空文字か空白だけのこと。

## 振る舞い

### 形

```yaml
version: 1
source:
  url: https://banger.page/alice/talk/v/2   # 資料の URL
  user: alice                               # 作者のユーザー名
  slug: talk
  version: 2                                # 資料の版
  title: 資料の題名
  author: Alice                             # 作者の表示名
  lang: ja                                  # 資料の言語（fetch の --lang）
  # local: true                            # 手元の資料のときだけ（fetch.md の「手元の資料」）
video:
  width: 1920
  height: 1080
  fps: 30
voice:
  engine: voicevox                          # 読み上げのエンジン（tts.md）。voicevox・gemini・irodori
  speaker: ずんだもん                         # 話者の名前（gemini では声の名前。例 Kore。irodori では書けない）
  style: ノーマル                             # 話者のスタイル（voicevox だけ）
  speed: 1.0                                # 話す速さ
  # instruction: 明るく、少しゆっくり         # 話し方の指示（gemini だけ）
  # model: gemini-3.8-flash-tts             # モデル（gemini と irodori だけ。irodori の既定は irodori-tts）
  # voiceCaption: 落ち着いた、聞き取りやすい女性の声  # 声の説明（irodori だけ）
  # styleCaption: 穏やかに、はっきりと話す    # 話し方（irodori だけ）
  # reference: ref/me.wav                 # 参照音声（irodori だけ。script.yaml からの相対パス。本人の許可がある声だけ）
  # seed: 42                              # シード（irodori だけ。全スライドに同じ値を送り、声をそろえる）
  # firstSlideAsReference: false          # 既定は true。false で 1 枚目を参照音声にしない（irodori だけ。true のとき登録した声はサーバに残る）
slides:
  - image: slides/001.png                   # script.yaml からの相対パス
    text: |                                 # 元のテキスト（参考。render は使わない）
      ...
    notes: |                                # スピーカーノート（参考。render は使わない）
      ...
    narration: |                            # 台本
      ...
    pause: 0.5                              # 読み上げのあとの間（秒）
    skip: false                             # true なら動画に入れない
```

### 項目の決まり

| 項目 | 必須 | 決まり | 既定 |
|---|---|---|---|
| `version` | 必須 | 整数の `1` | - |
| `source.url`・`source.user`・`source.slug`・`source.title`・`source.author` | 必須 | 文字列 | - |
| `source.version` | 必須 | 1以上の整数。`source.local` が `true` のときだけ `0` も可 | - |
| `source.lang` | 任意 | 文字列 | `ja` |
| `source.local` | 任意 | 真偽値（手元の資料なら `true`） | `false` |
| `video.width`・`video.height` | 任意 | 2以上の偶数の整数 | `1920`・`1080` |
| `video.fps` | 任意 | 1以上60以下の整数 | `30` |
| `voice.engine` | 任意 | 使えるエンジンの名前（[tts.md](tts.md)）。`voicevox`・`gemini`・`irodori` のどれか | `voicevox` |
| `voice.speaker` | 任意 | 空でない文字列。`voicevox` では話者の名前、`gemini` では声の名前。`voicevox`・`gemini` のときだけ書ける | `voicevox` は `ずんだもん`、`gemini` は `Kore` |
| `voice.style` | 任意 | 空でない文字列。`voicevox` のときだけ書ける | `ノーマル` |
| `voice.speed` | 任意 | 0.5以上2.0以下の数。どのエンジンでも書ける | `1.0` |
| `voice.instruction` | 任意 | 文字列で、500 文字以下（コードポイントで数える）。空文字・空白だけは指示なしと同じ。`gemini` のときだけ書ける | 空（指示なし） |
| `voice.model` | 任意 | 空でない文字列。`gemini`・`irodori` のときだけ書ける。`irodori` ではサーバに渡すモデルの名前 | `gemini` は設定の `geminiModel`、なければ [tts.md](tts.md) の「Gemini」の既定。`irodori` は `irodori-tts`（設定の `geminiModel` は使わない） |
| `voice.voiceCaption` | 任意 | 声の説明。文字列で、500 文字以下（コードポイントで数える）。空文字・空白だけは誤り（声が定まらないため）。`irodori` のときだけ書ける。`voice.reference` と併せては書けない | `落ち着いた、聞き取りやすい女性の声`。`voice.reference` があるときは既定を埋めない（声の説明なし） |
| `voice.styleCaption` | 任意 | 話し方。文字列で、500 文字以下（コードポイントで数える）。空文字・空白だけは話し方なしと同じ。`irodori` のときだけ書ける | `穏やかに、はっきりと話す` |
| `voice.reference` | 任意 | 参照音声（声の手本にする音声のファイル。[tts.md](tts.md) の「参照音声」）。空でない文字列で、`script.yaml` からの相対パス。ファイルがあり、拡張子と大きさが下の決まりに合う。`irodori` のときだけ書ける。`voice.voiceCaption` と併せては書けない | なし（参照音声を使わない） |
| `voice.seed` | 任意 | シード（Irodori-TTS の合成の初めの雑音を決める数。[tts.md](tts.md) の「声のそろい方」）。0 以上 2147483647 以下の整数（`0` も使える）。`irodori` のときだけ書ける。`voice.reference` と併せても書ける | `42` |
| `voice.firstSlideAsReference` | 任意 | 真偽値（`true` か `false`）。`true` のとき、動画に入れる最初のスライドの音声をサーバに参照音声として登録し、残りのスライドをその声で合成する（[tts.md](tts.md) の「1 枚目の音声を参照音声にする」）。`irodori` のときだけ書ける。`true` を書いたときは `voice.reference` と併せては書けない。省いて `voice.reference` を書いたときは誤りにせず、参照音声を使い、1 枚目は参照音声にしない。`voice.voiceCaption`・`voice.styleCaption`・`voice.seed` とは併せて書ける | `true`（`voice.reference` を書いたときは `false`） |
| `slides` | 必須 | 1つ以上の要素を持つ配列 | - |
| `slides[].image` | 必須 | `script.yaml` からの相対パスで、ファイルがある | - |
| `slides[].text`・`slides[].notes` | 任意 | 文字列 | 空 |
| `slides[].narration` | 必須 | 文字列（未記入でもよいが、`render` はできない） | - |
| `slides[].pause` | 任意 | 0以上10以下の数 | `0.5` |
| `slides[].skip` | 任意 | 真偽値 | `false` |

- 上の表にない項目は誤りとする（書き間違いに気づくため）。
- `skip` が `false` のスライドが1つもないときは誤りとする。
- 値の型が決まりと違うときは誤りとする（例 `pause: "a"`、`skip: "yes"`）。暗黙の変換はしない。文字列の項目に数や真偽値を書いたとき、数の項目に文字列を書いたときも誤り。
- 同じ連想配列の中でキーが重なるときは誤りとする。
- `slides[].image` は `script.yaml` のあるフォルダからの相対パスとして解決する。絶対パスと、`..` でそのフォルダの外に出るパスは誤りとする。
- `voice.reference` のパスの決まりは `slides[].image` と同じで、`script.yaml` のあるフォルダからの相対パスとして解決する。絶対パスと、`..` でそのフォルダの外に出るパスは誤りとする（作業フォルダをそのまま持ち運べるようにし、手元のフォルダのパスを `script.yaml` に書かせないため）。
- `voice.reference` の拡張子は `.wav`・`.flac`・`.mp3`・`.m4a`・`.ogg`・`.opus`・`.aac`・`.webm` のどれか（大文字と小文字は区別しない。例 `ME.WAV` もよい）。大きさは 1 バイト以上 20MB（20971520 バイト）以下。パスにあるのがファイルでない（フォルダなど）ときは、ファイルがないときと同じ誤りにする。
- `voice.reference` そのものの確かめは、パス（絶対パス・フォルダの外）→ 拡張子 → ファイルがあるか → 大きさの順に行い、最初に当たった1件だけを報告する（例: フォルダにない `me.txt` は拡張子の誤りだけになる）。`voice.voiceCaption` と併せて書いた誤りは、これとは別に報告する。
- `voice.reference` があるときは `voice.voiceCaption` を書けない（参照音声が声を決めるため）。両方を書いたときの誤りの場所は `voice.reference`。このとき `voice.voiceCaption` の既定は埋めない。`voice.styleCaption` は参照音声があっても書け、省けば既定を埋める。
- `voice.firstSlideAsReference` は YAML の真偽値だけを受ける。`"true"`（文字列）・`1`（数）・`null` は型の誤り。省いたときの値は、`voice` に `reference` のキーがなければ `true`、あれば `false`（キーがあるかで決め、`voice.reference` の値が誤りでも同じ）。`validate` と `render` は同じ決まりで値を決める。`true` を書いたときは `voice.reference` を書けない（声の手本が2つになるため）。両方を書いたときの誤りの場所は `voice.firstSlideAsReference`。この誤りにするのは `true` を書いたときだけで、省いたときは `voice.reference` と併せても誤りにしない（`voice.reference` だけを書いた `script.yaml` をそのまま使えるようにするため）。`false` を書いたときは、使わないのと同じなので、`voice.reference` と併せても誤りにしない。型の誤りのときは、`voice.reference` と併せた誤りは報告しない。`voice.reference` そのものの確かめ（パス・拡張子など）と、`voice.reference` と `voice.voiceCaption` を併せた誤りは、これとは別に報告する。
- `voice.engine` に使えるのは [tts.md](tts.md) の「用語」の「エンジン」に挙げた名前だけ。
- 項目とエンジンの組み合わせは次のとおり（`voice.engine` を省いたときは `voicevox` とみなす）。エンジンに合わない項目を書いたときは誤りとする。`voice.speed` はどのエンジンでも書ける。

  | 項目 | `voicevox` | `gemini` | `irodori` |
  |---|---|---|---|
  | `voice.speaker` | 書ける | 書ける | 書けない |
  | `voice.style` | 書ける | 書けない | 書けない |
  | `voice.instruction` | 書けない | 書ける | 書けない |
  | `voice.model` | 書けない | 書ける | 書ける |
  | `voice.voiceCaption`・`voice.styleCaption` | 書けない | 書けない | 書ける |
  | `voice.reference` | 書けない | 書けない | 書ける |
  | `voice.seed` | 書けない | 書けない | 書ける |
  | `voice.firstSlideAsReference` | 書けない | 書けない | 書ける |

- エンジンに合わない `voice.reference` は、その誤りだけを報告し、ファイルは確かめない。
- エンジンに合わない `voice.seed` は、その誤りだけを報告し、型と範囲は確かめない。
- エンジンに合わない `voice.firstSlideAsReference` は、その誤りだけを報告し、型は確かめない。
- `gemini` の声の名前が使えるかは `validate` では確かめず、`render` で確かめる（[tts.md](tts.md) の「Gemini」）。`validate` はどのエンジンにもつながない（`irodori` のときも、サーバにつながず、`IRODORI_URL` も読まない）。`voice.reference` は手元のファイルを見るだけで、サーバには送らない。`voice.firstSlideAsReference` が `true`（既定を含む）でも、`validate` は何も登録しない。

### 検証（validate）

`banger2movie validate <target> [--json]` は `<target>`（[cli.md](cli.md) の「対象の指定」）の `script.yaml` を読み、上の決まりで検証する。`render` が前提として行う検証も、これと同じ決まりと同じ誤りの形を使う。

- 誤りはすべてまとめて報告する。1つの誤りは、項目の場所 `path` と内容 `message` の組にする。`path` はルートからの場所で、連想配列のキーは `.` でつなぎ、配列の番号は 0 から `[ ]` で書く（例 `version`、`voice.speed`、`slides[2].pause`）。ファイル全体に当たる誤りの `path` は `$`。
- 誤りがあれば終了コード 1、なければ 0。
- 未記入のスライド（`skip` が `true` のものを除く）は誤りではないが、その番号（1から）を報告する。

誤りの `message` は次のとおり。

| 場合 | `path` | `message` |
|---|---|---|
| YAML として読めない（この1件だけを報告する） | `$` | `<行番号> 行目: <読めない理由>` |
| 最上位が連想配列でない（空のファイル・配列など。この1件だけを報告する） | `$` | `script.yaml の最上位は連想配列にしてください` |
| 必須の項目がない | その項目 | `必須の項目です` |
| 表にない項目 | その項目 | `知らない項目です` |
| キーが重なる | その項目 | `項目が重なっています` |
| 型が違う | その項目 | 期待する型を示す文言（例 `数にしてください（"a"）`） |
| 範囲の外 | その項目 | 範囲と書かれた値を示す文言（例 `0 以上 10 以下の数にしてください（11）`） |
| `version` が `1` でない | `version` | `1 にしてください（<値>）` |
| `voice.engine` が使えない名前 | `voice.engine` | `使えるエンジン: voicevox, gemini, irodori` |
| エンジンに合わない項目（`voice.speaker`・`voice.style`・`voice.instruction`・`voice.model`・`voice.voiceCaption`・`voice.styleCaption`・`voice.reference`・`voice.seed`・`voice.firstSlideAsReference`） | その項目 | `<エンジンの名前> では指定できません`（例 `gemini では指定できません`） |
| `voice.instruction`・`voice.voiceCaption`・`voice.styleCaption` が 500 文字を超える | その項目 | `500 文字以下にしてください（<文字数>）` |
| `voice.voiceCaption` が空文字か空白だけ | `voice.voiceCaption` | `声の説明は空にできません（省くと既定の声の説明を使います。参照音声を使うときは voiceCaption を書かないでください）` |
| `voice.reference` が空文字か空白だけ | `voice.reference` | 型が違うときと同じ（`空でない文字列にしてください（<値>）`） |
| `voice.reference` が絶対パスか、フォルダの外を指す | `voice.reference` | `script.yaml のあるフォルダの中の相対パスにしてください` |
| `voice.reference` の拡張子が違う | `voice.reference` | `対応する拡張子は .wav, .flac, .mp3, .m4a, .ogg, .opus, .aac, .webm です` |
| `voice.reference` のファイルがない | `voice.reference` | `ファイルがありません: <書かれたパス>` |
| `voice.reference` のファイルが 0 バイトか、20MB（20971520 バイト）を超える | `voice.reference` | `1 バイト以上 20MB 以下のファイルにしてください（<バイト数> バイト）` |
| `voice.reference` と `voice.voiceCaption` の両方を書いた | `voice.reference` | `voice.voiceCaption と併せては指定できません` |
| `voice.seed` が数でない（文字列・真偽値・null） | `voice.seed` | `整数にしてください（<値>）`（例 `整数にしてください（"a"）`、`整数にしてください（true）`） |
| `voice.seed` が数だが、整数でないか 0 以上 2147483647 以下でない | `voice.seed` | `0 以上 2147483647 以下の整数にしてください（<値>）`（例 `-1`・`2147483648`・`1.5`） |
| `voice.firstSlideAsReference` が真偽値でない（文字列・数・null） | `voice.firstSlideAsReference` | `true か false にしてください（<値>）`（値の書き方は `voice.seed` の誤りと同じ。例 `true か false にしてください（"a"）`、`true か false にしてください（1）`、`true か false にしてください（null）`） |
| `voice.firstSlideAsReference` に `true` を書き、`voice.reference` も書いた（省いたときは誤りにしない） | `voice.firstSlideAsReference` | `voice.reference と併せては指定できません` |
| `slides[].image` が絶対パスか、フォルダの外を指す | `slides[<番号>].image` | `script.yaml のあるフォルダの中の相対パスにしてください` |
| `slides[].image` のファイルがない | `slides[<番号>].image` | `ファイルがありません: <書かれたパス>` |
| `slides` が空 | `slides` | `1 つ以上のスライドが要ります` |
| `skip` が `false` のスライドがない | `slides` | `動画に入れるスライドがありません（すべて skip: true です）` |

出力は次のとおり。

- `--json` がないとき、標準エラーに誤りを1つにつき `<path>: <message>` の1行で出す。未記入のスライドがあれば `未記入のスライド: <番号>, <番号>`（例 `未記入のスライド: 2, 5`）の1行を足す。誤りがなければ、`誤りはありません` の1行を出す（未記入の行はその後に足す）。
- `--json` のとき、誤りがなければ `{"ok": true, "errors": [], "missingNarration": [<番号>, ...]}` を出す。誤りがあれば、[cli.md](cli.md) の失敗の形に `errors` と `missingNarration` を足した `{"ok": false, "error": {"code": "invalid-script", "message": "<誤りの数> 件の誤りがあります"}, "errors": [{"path": "...", "message": "..."}], "missingNarration": [<番号>, ...]}` を出す。YAML として読めないときと最上位が連想配列でないときの `missingNarration` は `[]`。

### fetch が作る下書き

`fetch`（[fetch.md](fetch.md)）は、次の内容の `script.yaml` を書く。

- 先頭に、台本を書いてから `banger2movie render` を実行することを示すコメント `# 各スライドの narration（台本）を書いてから、banger2movie render <このフォルダ> を実行してください。` を置く。
- `source` は取得した資料の情報。`source.lang` は `source/page.json` の `lang`（[fetch.md](fetch.md) の「資料の情報」）。手元の資料のときは `source.version` が `0` で、`source.local: true` を `source.lang` のあとに書く（[fetch.md](fetch.md) の「手元の資料の情報」）。資料の URL のときは `source.local` を書かない。
- `video` は既定の値。
- `voice` は、`fetch` の `--engine`・`--speaker`（[fetch.md](fetch.md) の「読み上げの指定」）から書く。
  - どちらもないときは `voicevox` の既定の値（`engine: voicevox`・`speaker: ずんだもん`・`style: ノーマル`・`speed: 1.0`）。
  - `--engine gemini` のときは `engine: gemini`・`speaker: <--speaker の値、なければ Kore>`・`speed: 1.0` で、`style`・`instruction`・`model` は書かない。
  - `--engine irodori` のときは `engine: irodori`・`speed: 1.0`・`voiceCaption: 落ち着いた、聞き取りやすい女性の声`・`styleCaption: 穏やかに、はっきりと話す` で、`speaker`・`style`・`instruction`・`model`・`reference`・`seed`・`firstSlideAsReference` は書かない（`--speaker` は付けられない。[fetch.md](fetch.md) の「読み上げの指定」）。
  - `--engine voicevox`（または `--engine` なし）で `--speaker` があるときは、`speaker` だけをその値にし、ほかは `voicevox` の既定の値。
- `slides` はストップの順に1つずつで、`image` はスライドの画像のパス（`slides/<3桁の番号>.png`。[snapshot.md](snapshot.md)）、`text` と `notes` は取り出したテキスト、`narration` は空文字、`pause` は `0.5`、`skip` は `overview` のストップなら `true`、それ以外は `false`。
- 複数行の文字列は YAML のブロックの形（`|`）で書く。

## 受け入れ条件

- **SCRIPT-001**: `fetch` が書いた `script.yaml` を `validate` したとき、誤りがなく終了コード 0 になり、`skip` が `false` のすべてのスライドの番号が未記入として報告される（`skip: true` の `overview` のスライドは入らない。SCRIPT-008）
- **SCRIPT-002**: `fetch` が書いた `script.yaml` の `slides` の数がストップの数と同じで、各 `image` が `slides/` の画像を指し、`text`・`notes` が [fetch.md](fetch.md) の「ストップごとのテキスト」で取り出したものと同じになる
- **SCRIPT-003**: `fetch` が書いた `script.yaml` で、`overview` のストップのスライドの `skip` が `true`、それ以外が `false` になる
- **SCRIPT-004**: 改行を含む `text` を持つ下書きが、YAML のブロックの形（`|`）で書かれ、読み直したときに元の文字列と同じになる
- **SCRIPT-005**: `version: 2`、知らない項目（`slides[0].narraton`）、範囲外の値（`slides[1].pause: 11`、`voice.speed: 3`）、ない画像（`slides[2].image`）を含む `script.yaml` を `validate` したとき、終了コード 1 になり、4つ以上の誤りがそれぞれ場所付きで一度に報告される
- **SCRIPT-006**: YAML として読めない `script.yaml` を `validate` したとき、終了コード 1 になり、行番号が報告される
- **SCRIPT-007**: 3枚のうち2枚目だけが未記入の `script.yaml` を `--json` 付きで `validate` したとき、`ok` が `true`、`missingNarration` が `[2]` になる
- **SCRIPT-008**: 未記入のスライドが `skip: true` のとき、`missingNarration` に入らない
- **SCRIPT-009**: すべてのスライドが `skip: true` の `script.yaml` を `validate` したとき、終了コード 1 になる
- **SCRIPT-010**: 省略できる項目（`video`・`voice`・`pause`・`skip` など）を省いた `script.yaml` を `validate` したとき、誤りにならない
- **SCRIPT-011**: `slides[0].image` が `../x.png` の `script.yaml` を `--json` 付きで `validate` したとき、終了コード 1 になり、`errors` に `path` が `slides[0].image` の誤りが入る
- **SCRIPT-012**: `slides[0].pause` が `"a"`（文字列）の `script.yaml` を `--json` 付きで `validate` したとき、終了コード 1 になり、`errors` に `path` が `slides[0].pause` の誤りが入る
- **SCRIPT-013**: `source.version` が `0` で `source.local` が `true` の `script.yaml` を `validate` したとき、誤りにならない。`source.version` が `0` で `source.local` がない（または `false`）とき、`--json` 付きの `validate` は終了コード 1 になり、`errors` に `path` が `source.version` の誤りが入る
- **SCRIPT-014**: `--json` 付きの `validate` で、`voice: {engine: gemini}` だけを持つ `script.yaml` は誤りにならない。`voice.engine: nope` は `path` が `voice.engine`、`message` が `使えるエンジン: voicevox, gemini, irodori` の誤りになる。`voice.engine: gemini` に `voice.style` を書くと `path` が `voice.style`・`message` が `gemini では指定できません`、`voice.engine` を省くか `voicevox` にして `voice.instruction`・`voice.model` を書くと、それぞれその `path` で `message` が `voicevox では指定できません` の誤りになる。`gemini` で `voice.instruction` が空文字なら誤りにならず、501 文字なら `path` が `voice.instruction` の誤りになる。`voice.model` が空文字なら `path` が `voice.model` の誤りになる
- **SCRIPT-015**: 資料の URL と手元の資料のフォルダのそれぞれを `fetch --engine gemini` で取得したとき、`script.yaml` の `voice` が `engine: gemini`・`speaker: Kore`・`speed: 1.0` で `style` を持たず、その `script.yaml` を `validate` すると誤りがない。`--engine gemini --speaker Puck` のときは `speaker` が `Puck`、`--speaker 四国めたん`（`--engine` なし）のときは `engine: voicevox`・`speaker: 四国めたん`・`style: ノーマル` になる。`--engine`・`--speaker` のどちらもないときは、`voice` が `engine: voicevox`・`speaker: ずんだもん`・`style: ノーマル`・`speed: 1.0` になる
- **SCRIPT-016**: `IRODORI_URL` を模した Irodori に向けた `--json` 付きの `validate` で、`voice: {engine: irodori}` だけを持つ `script.yaml` は誤りにならず、`voice.engine: irodori` に `voice.model: m` を書いても誤りにならない。`voice.engine: irodori` に `voice.speaker`・`voice.style`・`voice.instruction` を書くと、それぞれその `path` で `message` が `irodori では指定できません` の誤りになる。`voice.engine` を省くか `voicevox` にして、また `gemini` にして `voice.voiceCaption`・`voice.styleCaption` を書くと、それぞれその `path` で `message` が `voicevox では指定できません`・`gemini では指定できません` の誤りになる。`irodori` で `voice.voiceCaption`・`voice.styleCaption` が 501 文字のとき、それぞれその `path` で `message` が `500 文字以下にしてください（501）` の誤りになる。`voice.voiceCaption` が空文字のときと空白だけのときは `path` が `voice.voiceCaption` の誤りになり、`voice.styleCaption` が空文字のときは誤りにならない。どのときも模した Irodori への要求が0回になる
- **SCRIPT-017**: `IRODORI_URL` を模した Irodori に向けた `--json` 付きの `validate` で、`voice.engine: irodori` の `voice.reference` が次のとき、それぞれ終了コード 1 になり、`errors` に `path` が `voice.reference` の誤りが入る。`/abs/me.wav` と `../me.wav` は `message` が `script.yaml のあるフォルダの中の相対パスにしてください`、作業フォルダにない `ref/none.wav` は `ファイルがありません: ref/none.wav`、作業フォルダにある `me.txt` は `対応する拡張子は .wav, .flac, .mp3, .m4a, .ogg, .opus, .aac, .webm です`、0 バイトの `empty.wav` は `1 バイト以上 20MB 以下のファイルにしてください（0 バイト）`、20971521 バイトの `big.wav` は `1 バイト以上 20MB 以下のファイルにしてください（20971521 バイト）`、空文字は `空でない文字列にしてください` で始まる。作業フォルダにある `me.wav` を `voice.reference` に書き、`voice.voiceCaption: 低めの男性の声` も書くと、`path` が `voice.reference`・`message` が `voice.voiceCaption と併せては指定できません` の誤りになる。`voice.engine` を省くか `voicevox` にして、また `gemini` にして `voice.reference: me.wav` を書くと、`path` が `voice.reference` で `message` がそれぞれ `voicevox では指定できません`・`gemini では指定できません` の誤りになる。作業フォルダにある 1 バイト以上の `ME.WAV`（大文字の拡張子）、ちょうど 20971520 バイトの `max.wav`、`voice.styleCaption: 明るく` と併せた `ref/me.wav` は、どれも誤りにならず終了コード 0 になる。`voice.engine: irodori` で `voice.voiceCaption` が空文字のときの `message` は `声の説明は空にできません（省くと既定の声の説明を使います。参照音声を使うときは voiceCaption を書かないでください）` になる。どのときも模した Irodori への要求が0回になる
- **SCRIPT-018**: `IRODORI_URL` を模した Irodori に向けた `--json` 付きの `validate` で、`voice.engine: irodori` の `voice.seed` が `0`・`42`・`2147483647` のとき、また作業フォルダにある `ref/me.wav` を `voice.reference` に書いて `voice.seed: 7` と併せたときは、誤りにならず終了コード 0 になる。`voice.seed` が `-1`・`2147483648`・`1.5` のときは、それぞれ終了コード 1 で、`errors` に `path` が `voice.seed`、`message` が `0 以上 2147483647 以下の整数にしてください（-1）`・`0 以上 2147483647 以下の整数にしてください（2147483648）`・`0 以上 2147483647 以下の整数にしてください（1.5）` の誤りが入る。`"a"`（文字列）・`true` のときは、`message` がそれぞれ `整数にしてください（"a"）`・`整数にしてください（true）` になる。`voice.engine` を省くか `voicevox` にして、また `gemini` にして `voice.seed: 1` を書くと、`path` が `voice.seed` で `message` がそれぞれ `voicevox では指定できません`・`gemini では指定できません` の誤りになる。どのときも模した Irodori への要求が0回になる
- **SCRIPT-019**: `IRODORI_URL` を模した Irodori に向けた `--json` 付きの `validate` で、`voice.engine: irodori` の `voice.firstSlideAsReference` が `true` のとき、`false` のとき、`false` を作業フォルダにある `ref/me.wav` を指す `voice.reference` と併せたとき、`true` を `voice.voiceCaption: 低めの男性の声`・`voice.styleCaption: 明るく`・`voice.seed: 7` と併せたときは、どれも誤りにならず終了コード 0 になる。`voice.firstSlideAsReference` が `"a"`（文字列）・`1`・`null` のときは、それぞれ終了コード 1 で、`errors` に `path` が `voice.firstSlideAsReference`、`message` が `true か false にしてください（"a"）`・`true か false にしてください（1）`・`true か false にしてください（null）` の誤りが入る。`true` を `voice.reference: ref/me.wav` と併せると、`path` が `voice.firstSlideAsReference`、`message` が `voice.reference と併せては指定できません` の誤りになる。`"a"` を `voice.reference: ref/me.wav` と併せたときは、`errors` が型の誤りの1件だけになる。`voice.engine` を省くか `voicevox` にして、また `gemini` にして `voice.firstSlideAsReference: true` を書くと、`path` が `voice.firstSlideAsReference` で `message` がそれぞれ `voicevox では指定できません`・`gemini では指定できません` の誤りになり、値が `"a"` のときも `path` が `voice.firstSlideAsReference` の誤りはこの1件だけになる。どのときも模した Irodori への要求が0回になる
- **SCRIPT-020**: 資料の URL と手元の資料のフォルダのそれぞれを `fetch --engine irodori` で取得したとき、`script.yaml` の `voice` に `firstSlideAsReference` と `seed` のキーがなく、その `script.yaml` を `validate` すると誤りがない
- **SCRIPT-021**: `IRODORI_URL` を模した Irodori に向けた `--json` 付きの `validate` で、`voice.engine: irodori` に、作業フォルダにある `ref/me.wav` を指す `voice.reference` を書き、`voice.firstSlideAsReference` を省いたとき、誤りにならず終了コード 0 になる。同じ `voice.reference` に `voice.firstSlideAsReference: true` を書き足すと、終了コード 1 で、`errors` に `path` が `voice.firstSlideAsReference`、`message` が `voice.reference と併せては指定できません` の誤りが入る。`voice: {engine: irodori}` だけ（`voice.firstSlideAsReference` も `voice.reference` も省く）の `script.yaml` は誤りにならない。どのときも模した Irodori への要求が0回になる
