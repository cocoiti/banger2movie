---
status: accepted
domain: video
summary: 動画は ffmpeg の CLI を子プロセスで直接呼び、スライドごとに映像と PCM 音声の区間を作ってから concat の demuxer でつなぎ、映像は写し・音声は最後に1回だけ AAC にする
related: [docs/spec/video.md, src/video/assemble.ts, src/video/ffmpeg.ts]
---

# 動画は ffmpeg の CLI でスライドごとの区間を作り、concat でつなぐ

## 背景

`render` はスライドの画像と音声から `video.mp4` を作る（video.md）。動画の長さはスライドの長さの合計と 0.2 秒以内で合う必要があり、資料は数十枚になりうる。ffmpeg は使う人が入れ（`FFMPEG_PATH` か `PATH`）、CI は `apt-get` の ffmpeg（Ubuntu の版）を使う。失敗したときは ffmpeg の標準エラーの末尾を `error.message` に入れる。

## 決定

- ffmpeg は `child_process.spawn` で直接呼ぶ。npm の依存（ラッパーや同梱のバイナリ）は足さない。
- スライドごとに1回 ffmpeg を呼び、一時フォルダに映像だけの H.264 の区間（`<番号>.mp4`）と、スライドの長さに無音を足して切りそろえた PCM の音声の区間（`<番号>.wav`、44100 Hz・ステレオ）を作る。
- 最後に1回、映像と音声をそれぞれ concat の demuxer でつなぎ、映像は写し（`-c:v copy`）、音声だけを AAC にして作業フォルダの一時ファイルに書き、成功したら `video.mp4` に置き換える。
- 各スライドのフレームの数は、始まりと終わりの時刻をフレームに丸めた差にする（丸めの誤差をためない）。

## 却下した案

- 1回の ffmpeg で全スライドを `filter_complex` の concat でつなぐ: 入力がスライドの数の2倍になり、数十枚でコマンドが長く、どのスライドで失敗したかも分かりにくい。
- 区間を AAC の音声つきの MP4 にしてから写しでつなぐ: AAC は区間ごとに先頭の無音（priming）が入り、枚数が多いと音と映像がずれる。PCM で区間を作れば、つなぎ目がサンプル単位で合う。
- `fluent-ffmpeg`・`ffmpeg-static` などの npm の依存: 要るのは引数の組み立てと終了コード・標準エラーの扱いだけで、`fluent-ffmpeg` は保守が止まっており、`ffmpeg-static` は配る大きさが大きく `FFMPEG_PATH` の決まりとも合わない。

## 影響

- VIDEO-001〜004・VIDEO-007・VIDEO-010・VIDEO-015・VIDEO-016、`src/video/assemble.ts`、`src/video/ffmpeg.ts`。
- スライドの数だけ ffmpeg を起動するので、枚数に比例して時間がかかる。区間の映像のエンコードの設定を変えるときは、写しでつなげるよう全区間で同じにする。
