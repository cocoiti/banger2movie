# 動画の組み立て

## 概要

`banger2movie render <target>` は、`script.yaml` だけを読んで、スライドごとの音声を作り（[tts.md](tts.md)）、スライドの画像と音声を ffmpeg でつないで動画 `video.mp4` にする。あわせて YouTube の説明欄に使う文章 `description.txt` を書く。人はこの動画を手元で確かめてから、YouTube Studio で上げる（下の「動画を上げる（人の作業）」）。

## 用語

- **スライドの長さ**: そのスライドの音声の長さ ＋ `pause`。
- **成果物**: 作業フォルダの `video.mp4` と `description.txt`。

## 振る舞い

### 動画

- `skip` が `false` のスライドだけを、`script.yaml` の順に並べる。`skip` が `true` のスライドは入れない。
- 各スライドは、画像をスライドの長さのあいだ映し、その間に音声を流す。音声のあとの `pause` の間は無音にする。
- 画像は縦横の比を保って `video.width`×`video.height` に収め、余りは黒で埋める（中央に置く）。
- 映像は H.264（`libx264`、`yuv420p`）、フレームレートは `video.fps`。音声は AAC（44100 Hz、ステレオ、128 kbps）。コンテナは MP4 で、先頭に索引を置く（`-movflags +faststart`）。
- 動画の長さは、スライドの長さの合計になる（差は 0.2 秒以内）。
- 途中で作るファイル（スライドごとの区間など）は作業フォルダの外の一時フォルダに置き、成功しても失敗しても終わったら消す。
- 書き出しは作業フォルダの一時ファイル `.video.tmp.mp4` に行い、成功したら `video.mp4` に置き換える。途中で失敗したときは、一時ファイルを消し、前の `video.mp4` を変えない（書きかけのファイルを作業フォルダに残さない）。
- `render` が SIGINT（端末の Ctrl+C）か SIGTERM で止められたときも、同じ後始末をしてから終わる。一時フォルダと `.video.tmp.mp4` を消し、動いている ffmpeg の子プロセスを止め、前の `video.mp4` と `description.txt` は変えない。シグナルが `render` のプロセスだけに届いたとき（ffmpeg に届いていないとき）も、ffmpeg を止める。終了コードと出力は [cli.md](cli.md) の「シグナルで止められたとき」、音声の書きかけは [tts.md](tts.md) の「音声のキャッシュ」。捕まえられない強制終了（SIGKILL）のときの後始末は決めない。

### ffmpeg

- ffmpeg は、環境変数 `FFMPEG_PATH` が空でなければそのパス、なければ `PATH` の `ffmpeg` を使う。
- 「見つからない」とは、`FFMPEG_PATH` のファイルがない・実行できない、または（`FFMPEG_PATH` が空のとき）`PATH` のどのフォルダにも実行できる `ffmpeg` がないこと。確かめるのはファイルの有無と実行の権限だけで、ffmpeg を実行して確かめはしない。
- 見つからないときは、音声を作る前に終了コード 1、`error.code` が `ffmpeg-not-found` で終わり、入れ方を標準エラーに出す（`macOS: brew install ffmpeg`、`Ubuntu: sudo apt install ffmpeg`）。
- ffmpeg が 0 以外の終了コードで終わったときは、終了コード 1、`error.code` が `ffmpeg-failed` で終わり、`error.message` に ffmpeg の標準エラーの末尾 10 行を入れる。

### 確認の順

`render` は始める前に、次の順に確かめ、最初に当たった誤りで終わる（どれも、エンジンに合成を頼む前）。

1. `<target>` の解決（[cli.md](cli.md) の「対象の指定」）
2. `script.yaml` の検証（`invalid-script`）と未記入（`narration-missing`）（[tts.md](tts.md) の「前提の確認」）
3. ffmpeg があるか（`ffmpeg-not-found`）
4. 合成が要るスライドがあれば、エンジンの前提（[tts.md](tts.md) の「前提の確認」）。`voicevox` はエンジンにつながるか（`tts-unavailable`）と話者（`speaker-not-found`）、`gemini` は API キー（`gemini-api-key-missing`）と声の名前（`speaker-not-found`）をこの順に、どちらも API に要求する前に確かめる。`irodori` はサーバにつながるか（`GET /health`。つながらなければ `tts-unavailable`、応答が時間切れなら `tts-timeout`、応答の途中で切れたときと 4xx・5xx のときは `tts-failed`）を確かめ、参照音声があれば続けてサーバに登録する（[tts.md](tts.md) の「参照音声」）。`voice.firstSlideAsReference` が `true` のとき（省いて既定で `true` のときを含む）の登録は、音声を作る途中で行う（[tts.md](tts.md) の「1 枚目の音声を参照音声にする」）。すべてのスライドの音声がキャッシュにあれば、エンジンにはつながず、API キーも確かめない

### 説明欄の文章

`video.mp4` を置き換えたあとに、`description.txt` に次を書く（UTF-8、末尾に改行を1つ）。動画の組み立てに失敗したときは `description.txt` に触らない。

```
<source.title>

元の資料: <source.url>
作者: <source.author>（@<source.user>）

<エンジンのクレジットの文言>
```

- `source.url` が `local:` で始まるとき（手元の資料。[fetch.md](fetch.md) の「手元の資料」）は、`元の資料: <source.url>` の行を書かない（手元のパスを外に出さないため）。ほかの行はそのまま。
- エンジンのクレジットの文言は [tts.md](tts.md) のもので、エンジンごとに違う。必ず入れる。
  - `voicevox`: `VOICEVOX:<話者の名前>`（例 `VOICEVOX:ずんだもん`）。VOICEVOX と話者の利用規約に従うため。
  - `gemini`: `読み上げ: Google Gemini TTS`。合成した音声であることを見る人に示すため。VOICEVOX のクレジットは入れない。
  - `irodori`: `読み上げ: Irodori-TTS`。合成した音声であることを見る人に示すため。VOICEVOX と Gemini のクレジットは入れない。

### 結果

- 終わったら、標準エラーに `video.mp4` の絶対パス、動画の長さ（秒、小数1桁）、`動画を確かめてから YouTube Studio で上げてください` を出す。
- `--json` のときは `{"ok": true, "video": "<video.mp4 の絶対パス>", "description": "<description.txt の絶対パス>", "duration": <秒、小数1桁>, "slides": <動画に入れたスライドの数>}` を出す。`duration` は動画の長さ（スライドの長さの合計）を小数1桁に丸めたもの。

### 動画を上げる（人の作業）

YouTube へは人がブラウザの YouTube Studio で上げる。`banger2movie` とスキルを入れたエージェントは YouTube に上げず、YouTube のアカウント・認可・API を扱わない。手順はリポジトリの `README.md`（英語）に書く。

- 人が `video.mp4` を再生して確かめる。
- 人が YouTube Studio でブラウザから `video.mp4` を上げ、`description.txt` の中身を説明欄に貼る。
- 公開範囲（画面の項目名は `Visibility`）の違いを書く: `Private`（自分と招待した人だけが見られる）、`Unlisted`（リンクを知っている人が見られ、検索やチャンネルには出ない）、`Public`（だれでも見られ、検索に出る）。
- まず `Private` か `Unlisted` で上げて、再生・字幕・説明欄を確かめてから `Public` に切り替える手順を書く。
- YouTube の画面と仕様は変わりうるので、細部は断定せず、YouTube の公式ヘルプ（公開範囲の説明のページ）へのリンクを付ける。
- `README.md` には、YouTube に上げるための準備（Google Cloud のプロジェクト、OAuth、クライアントの情報のファイル、API の割り当て）を書かない。

## 受け入れ条件

- **VIDEO-001**: 模した VOICEVOX で、3枚（うち1枚は `skip: true`）の `script.yaml` を `render` したとき、`video.mp4` ができ、ffprobe で見て H.264 の映像と AAC の音声を持ち、大きさが `video.width`×`video.height`、フレームレートが `video.fps` である
- **VIDEO-002**: VIDEO-001 の動画の長さが、`skip` でない2枚の「音声の長さ ＋ `pause`」の合計と 0.2 秒以内で一致する
- **VIDEO-003**: 1枚目と2枚目の画像の色が違う `script.yaml` で `render` したとき、動画の1枚目の長さの中ほどのフレームが1枚目の色、2枚目の長さの中ほどのフレームが2枚目の色になる
- **VIDEO-004**: 縦横の比が 4:3 の画像を 1920x1080 の動画にしたとき、フレームの左右の端が黒になる
- **VIDEO-005**: `render` したとき、`description.txt` に `source.title`・`source.url`・`source.author`・`@<source.user>` と `VOICEVOX:ずんだもん` が含まれる
- **VIDEO-006**: `FFMPEG_PATH` が存在しないパスのとき、模したエンジンへの合成の要求が0回で、終了コード 1、`error.code` が `ffmpeg-not-found` になる
- **VIDEO-007**: 前の `video.mp4` がある作業フォルダで、ffmpeg が失敗する（`FFMPEG_PATH` を失敗するスクリプトに向ける）とき、終了コード 1 になり、前の `video.mp4` の中身が変わらず、作業フォルダに書きかけのファイルが残らない
- **VIDEO-009**: `--json` 付きで `render` したとき、出力に `video`・`description`・`duration`・`slides` がある
- **VIDEO-010**: VIDEO-007 と同じく ffmpeg が失敗するとき、`--json` 付きで `render` すると、`error.code` が `ffmpeg-failed` になり、`error.message` に ffmpeg が標準エラーに出した最後の行が入る
- **VIDEO-011**: 前の `description.txt` がある作業フォルダで ffmpeg が失敗するとき、`description.txt` の中身が変わらない
- **VIDEO-012**: `FFMPEG_PATH` が実行の権限のないファイルのとき、模したエンジンへの合成の要求が0回で、終了コード 1、`error.code` が `ffmpeg-not-found` になる
- **VIDEO-013**: `FFMPEG_PATH` が存在しないパスのとき、`--json` を付けずに `render` すると、標準エラーに `brew install ffmpeg` と `sudo apt install ffmpeg` が出る
- **VIDEO-014**: 誤りのある `script.yaml` で、かつ `FFMPEG_PATH` が存在しないパスのとき、`--json` 付きで `render` すると、`error.code` が `invalid-script` になる
- **VIDEO-015**: VIDEO-001 の `video.mp4` を ffprobe で見ると、映像の画素の形式が `yuv420p`、音声のサンプリング周波数が 44100 Hz、チャンネル数が 2 である
- **VIDEO-016**: VIDEO-001 を `--json` 付きで行ったとき、`video` と `description` がそれぞれ作業フォルダの `video.mp4` と `description.txt` の絶対パス、`slides` が 2、`duration` が小数1桁以下の数で ffprobe で見た長さと 0.2 秒以内で一致する
- **VIDEO-018**: `render` したとき、`description.txt` の全文が「説明欄の文章」の形（`source` の値とクレジットの文言を入れたもの）と一致し、末尾が改行1つで終わる
- **VIDEO-019**: `source.url` が `local:/tmp/decks/talk` の `script.yaml` を `render` したとき、`description.txt` に `local:`・`/tmp/decks/talk`・`元の資料:` が含まれず、`source.title`・`source.author`・`@<source.user>` と `VOICEVOX:ずんだもん` が含まれる
- **VIDEO-020**: `voice.engine: gemini` の `script.yaml` を模した Gemini で `render` したとき、`description.txt` の全文が「説明欄の文章」の形でクレジットの行が `読み上げ: Google Gemini TTS` のものと一致し、`VOICEVOX` を含まず、末尾が改行1つで終わる。`source.url` が `local:/tmp/decks/talk` のときは、`元の資料:`・`local:` を含まない
- **VIDEO-021**: `voice.engine: gemini` で `GEMINI_API_KEY` がなく `FFMPEG_PATH` が存在しないパスのとき、`--json` 付きの `render` の `error.code` が `ffmpeg-not-found` になる。誤りのある `script.yaml` で `GEMINI_API_KEY` がないとき `invalid-script` になる。`GEMINI_API_KEY` がなく `voice.speaker` も使えない声の名前のとき `gemini-api-key-missing` になる。どれも模した Gemini への要求が0回になる
- **VIDEO-022**: `--json` を付けずに `render` して成功したとき、標準エラーに `video.mp4` の絶対パスと `動画を確かめてから YouTube Studio で上げてください` が出て、`upload` の文字列を含まない
- **VIDEO-023**: リポジトリの `README.md` に、`YouTube Studio`、`video.mp4` を確かめること、`description.txt` を説明欄に貼ること、`Private`・`Unlisted`・`Public` の3つの語と、まず `Private` か `Unlisted` で確かめてから `Public` にすることが書かれ、`Google Cloud`・`OAuth`・`youtube-client.json`・`quota` と `upload`（大文字と小文字を区別しない）の文字列がない
- **VIDEO-024**: `voice.engine: irodori` の `script.yaml` を模した Irodori で `render` したとき、`description.txt` の全文が「説明欄の文章」の形でクレジットの行が `読み上げ: Irodori-TTS` のものと一致し、`VOICEVOX`・`Gemini` を含まず、末尾が改行1つで終わる。`source.url` が `local:/tmp/decks/talk` のときは、`元の資料:`・`local:` を含まない
- **VIDEO-025**: `voice.engine: irodori` で `FFMPEG_PATH` が存在しないパスのとき、`--json` 付きの `render` の `error.code` が `ffmpeg-not-found` になる。誤りのある `script.yaml` のとき `invalid-script` になる。どちらも模した Irodori への要求（`/health` を含む）が0回になる
- **VIDEO-026**: 長く待つ模した ffmpeg（`FFMPEG_PATH` を長く待つスクリプトに向ける）で `render` を始め、ffmpeg が起動したあとに `render` のプロセスだけへ SIGINT を送ったとき、終了コード 130 で終わり、`TMPDIR` の下に `banger2movie-video-` で始まるフォルダが残らず、作業フォルダに `.video.tmp.mp4` が残らない
- **VIDEO-027**: VIDEO-026 と同じ状況で SIGTERM を送ったとき、終了コード 143 で終わり、`TMPDIR` の下に `banger2movie-video-` で始まるフォルダが残らず、作業フォルダに `.video.tmp.mp4` が残らない
- **VIDEO-028**: VIDEO-026・VIDEO-027 のそれぞれで、模した ffmpeg のプロセス（スクリプトが自分の pid をファイルに書く）が、`render` の終了後に生きていない
- **VIDEO-029**: 前の `video.mp4` と `description.txt` がある作業フォルダで、VIDEO-026 と同じく SIGINT で止めたとき、`video.mp4` と `description.txt` の中身が変わらない
