# 中間ファイル script.yaml

## 概要

`script.yaml` は、1つの資料から動画を作るための中間ファイルで、作業フォルダの直下に置く。元の資料の情報、動画と声の設定、スライドごとの画像・元のテキスト・読み上げの台本・間を持つ。`fetch` が下書きを書き、人・エージェント・`generate`（[generate.md](generate.md)）が台本を埋め、`render`（[video.md](video.md)）がこれだけを読んで音声と動画を作る。人が直してから作り直せるよう、手で読み書きしやすい YAML にする。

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
video:
  width: 1920
  height: 1080
  fps: 30
voice:
  engine: voicevox                          # 読み上げのエンジン（tts.md）
  speaker: ずんだもん                         # 話者の名前
  style: ノーマル                             # 話者のスタイル
  speed: 1.0                                # 話す速さ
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
| `source.version` | 必須 | 1以上の整数 | - |
| `source.lang` | 任意 | 文字列 | `ja` |
| `video.width`・`video.height` | 任意 | 2以上の偶数の整数 | `1920`・`1080` |
| `video.fps` | 任意 | 1以上60以下の整数 | `30` |
| `voice.engine` | 任意 | 使えるエンジンの名前（[tts.md](tts.md)） | `voicevox` |
| `voice.speaker` | 任意 | 空でない文字列 | `ずんだもん` |
| `voice.style` | 任意 | 空でない文字列 | `ノーマル` |
| `voice.speed` | 任意 | 0.5以上2.0以下の数 | `1.0` |
| `slides` | 必須 | 1つ以上の要素を持つ配列 | - |
| `slides[].image` | 必須 | `script.yaml` からの相対パスで、ファイルがある | - |
| `slides[].text`・`slides[].notes` | 任意 | 文字列 | 空 |
| `slides[].narration` | 必須 | 文字列（未記入でもよいが、`render` はできない） | - |
| `slides[].pause` | 任意 | 0以上10以下の数 | `0.5` |
| `slides[].skip` | 任意 | 真偽値 | `false` |

- 上の表にない項目は誤りとする（書き間違いに気づくため）。
- `skip` が `false` のスライドが1つもないときは誤りとする。

### 検証（validate）

`banger2movie validate <target>` は `script.yaml` を読み、上の決まりで検証する。

- 誤りはすべてまとめて報告する。1つの誤りは、項目の場所（例 `slides[2].pause`、番号は 0 から）と内容の1行にする。
- 誤りがあれば終了コード 1、なければ 0。YAML として読めないときも終了コード 1 で、行番号を報告する。
- 未記入のスライド（`skip` が `true` のものを除く）は誤りではないが、その番号（1から）を報告する。
- `--json` のときは `{"ok": <誤りがないか>, "errors": [{"path": "...", "message": "..."}], "missingNarration": [<番号>, ...]}` を出す。誤りがあるときは [cli.md](cli.md) の失敗の形に `errors` と `missingNarration` を足し、`error.code` は `invalid-script`。

### fetch が作る下書き

`fetch`（[fetch.md](fetch.md)）は、次の内容の `script.yaml` を書く。

- 先頭に、台本を書いてから `banger2movie render` を実行することを示すコメントを置く。
- `source` は取得した資料の情報。`source.lang` は `source/page.json` の `lang`（[fetch.md](fetch.md) の「資料の情報」）。
- `video` と `voice` は既定の値。
- `slides` はストップの順に1つずつで、`image` はスライドの画像のパス、`text` と `notes` は取り出したテキスト、`narration` は空文字、`pause` は `0.5`、`skip` は `overview` のストップなら `true`、それ以外は `false`。
- 複数行の文字列は YAML のブロックの形（`|`）で書く。

## 受け入れ条件

- **SCRIPT-001**: `fetch` が書いた `script.yaml` を `validate` したとき、誤りがなく終了コード 0 になり、すべてのスライドの番号が未記入として報告される
- **SCRIPT-002**: `fetch` が書いた `script.yaml` の `slides` の数がストップの数と同じで、各 `image` が `slides/` の画像を指し、`text`・`notes` が [fetch.md](fetch.md) の「ストップごとのテキスト」で取り出したものと同じになる
- **SCRIPT-003**: `fetch` が書いた `script.yaml` で、`overview` のストップのスライドの `skip` が `true`、それ以外が `false` になる
- **SCRIPT-004**: 改行を含む `text` を持つ下書きが、YAML のブロックの形（`|`）で書かれ、読み直したときに元の文字列と同じになる
- **SCRIPT-005**: `version: 2`、知らない項目（`slides[0].narraton`）、範囲外の値（`slides[1].pause: 11`、`voice.speed: 3`）、ない画像（`slides[2].image`）を含む `script.yaml` を `validate` したとき、終了コード 1 になり、4つ以上の誤りがそれぞれ場所付きで一度に報告される
- **SCRIPT-006**: YAML として読めない `script.yaml` を `validate` したとき、終了コード 1 になり、行番号が報告される
- **SCRIPT-007**: 3枚のうち2枚目だけが未記入の `script.yaml` を `--json` 付きで `validate` したとき、`ok` が `true`、`missingNarration` が `[2]` になる
- **SCRIPT-008**: 未記入のスライドが `skip: true` のとき、`missingNarration` に入らない
- **SCRIPT-009**: すべてのスライドが `skip: true` の `script.yaml` を `validate` したとき、終了コード 1 になる
- **SCRIPT-010**: 省略できる項目（`video`・`voice`・`pause`・`skip` など）を省いた `script.yaml` を `validate` したとき、誤りにならない
