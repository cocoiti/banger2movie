---
status: accepted
domain: tts
summary: 音声の長さは依存を足さずに自前で WAV のヘッダー（fmt のバイトレートと data の大きさ）から求め、VOICEVOX は Node.js の組み込みの fetch で呼ぶ
related: [docs/spec/tts.md, src/tts/wav.ts, src/tts/voicevox.ts]
---

# 音声の長さは自前で WAV のヘッダーから求め、VOICEVOX は組み込みの fetch で呼ぶ

## 背景

`render` はスライドごとの音声の長さを `audio/<番号>.json` の `duration` に残し、動画の組み立て（video.md）でスライドの長さに使う。VOICEVOX が返す音声は PCM の WAV で、長さは `data` のバイト数 ÷ `fmt` のバイトレートで決まる。受け取った中身が WAV かどうか（`tts-failed`）も同じところで確かめる。CI は Node.js 20 の `ubuntu-latest` で、テストは本物の VOICEVOX も Docker も使わない。

## 決定

- WAV のヘッダーは `src/tts/wav.ts` で自前に読む（RIFF/WAVE、チャンクを順にたどって `fmt` のバイトレートと `data` の大きさを読む。読めなければ WAV でないとみなす）。
- VOICEVOX の HTTP API は Node.js の組み込みの `fetch` と `AbortSignal.timeout`（要求ごと 120 秒）で呼ぶ。npm の依存は足さない。

## 却下した案

- ffprobe で長さを読む: 動画の組み立てで ffmpeg は要るが、音声を作るたびに子プロセスを起こすのは遅く、ffmpeg がない環境では音声のキャッシュの単体テストもできなくなる。
- npm の WAV のライブラリ（`wavefile`・`wav-decoder` など）: 要るのはヘッダーの2つの値だけで、依存と配る大きさが見合わない。
- HTTP のクライアントのライブラリ（`axios`・`undici` を直接など）: 要求は3種類だけで、組み込みの `fetch` で足り、取得（fetch.md）の既存のコードとも同じ書き方になる。

## 影響

- TTS-013・TTS-017（WAV として読めない中身、長さ）、`src/tts/wav.ts`、`src/tts/voicevox.ts`。
- PCM 以外の WAV（圧縮）を返すエンジンを足すときは、長さの求め方を見直す。
