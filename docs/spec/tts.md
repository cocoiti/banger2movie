# 読み上げ

## 概要

`render`（[video.md](video.md)）は、まずスライドごとの台本を読み上げの音声にする。既定のエンジンは、使う人の手元で動く VOICEVOX エンジンの HTTP API で、既定の話者はずんだもん。ほかの TTS も使えるよう、エンジンは共通の形で呼ぶ。台本を直したスライドだけ音声を作り直す。

## 用語

- **エンジン**: 読み上げの実装。共通の形は「台本と声の設定（`voice`）→ 音声ファイルと長さ（秒）」と「声の設定 → クレジットの文言」。使えるエンジンの名前は今は `voicevox` だけ。
- **音声のファイル**: 作業フォルダの `audio/<3桁の番号>.wav`（番号はスライドの番号）と、作ったときの情報 `audio/<3桁の番号>.json`（`key` と長さ `duration`）。
- **キー**: エンジン・話者・スタイル・速さ・台本から作る SHA-256 の値。同じキーなら同じ音声とみなす。

## 振る舞い

### VOICEVOX

- エンジンの URL は環境変数 `VOICEVOX_URL`、なければ `http://127.0.0.1:50021`。
- 話者とスタイルは、エンジンの話者の一覧から `voice.speaker` と `voice.style` の名前で選ぶ。見つからないときは、音声を1つも作らずに終了コード 1、`error.code` が `speaker-not-found` で終わり、使える話者とスタイルの名前を標準エラーに出す。
- 話す速さは `voice.speed` をエンジンの速さの設定に渡す。
- エンジンにつながらないときは、終了コード 1、`error.code` が `tts-unavailable` で終わり、VOICEVOX を起動するよう標準エラーに出す。
- クレジットの文言は `VOICEVOX:<話者の名前>`（例 `VOICEVOX:ずんだもん`）。

### 音声のキャッシュ

- `skip` が `false` のスライドごとにキーを作り、`audio/<番号>.json` の `key` が同じで `audio/<番号>.wav` があれば、エンジンを呼ばずにそれを使う。
- キーが違う、どちらかのファイルがないときは、エンジンを呼んで作り直し、`.wav` と `.json` を書く。
- 音声の長さは、作った音声ファイルから求める。
- 合成が要るスライドが1つもない（すべてキャッシュにある）ときは、エンジンにつながない（話者の一覧も取りに行かない）。VOICEVOX が止まっていても、台本を変えていなければ `render` できる。

### 前提の確認

`render` は音声を作る前に `script.yaml` を検証し（[script.md](script.md) の「検証（validate）」）、誤りがあるか未記入のスライドがあれば、エンジンを1回も呼ばずに終了コード 1 で終わる。誤りなら `error.code` は `invalid-script`、未記入なら `narration-missing` で、未記入のスライドの番号を `error.message` に書く。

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
