---
status: accepted
domain: cross
summary: render は SIGINT・SIGTERM をプロセスの中で受けて AbortSignal で各段に伝え、失敗のときと同じ後始末（一時フォルダは作業フォルダの外のまま）をしてから 130・143 で終わる。ffmpeg は SIGKILL で止め、エンジンの応答は待たずに process.exit で終わる
related: [docs/spec/cli.md, docs/spec/video.md, docs/spec/tts.md, src/main.ts, src/cli.ts, src/io.ts, src/stop.ts, src/commands/types.ts, src/commands/render.ts, src/video/assemble.ts, src/video/ffmpeg.ts, src/tts/audio.ts]
---

# render はシグナルをプロセスの中で受け、失敗のときと同じ後始末をしてから 130・143 で終わる

## 背景

`render` を Ctrl+C や SIGTERM で止めると、`try`/`finally` の後始末が走らずにプロセスが終わり、`TMPDIR` の `banger2movie-video-*`（区間の映像と PCM。数十枚で大きくなる）が残った。シグナルが `render` だけに届くと（エージェントや CI が pid に送るとき）、ffmpeg は動き続けた（Issue #63）。区間の一時フォルダは作業フォルダの外に置くと決めてある（video.md、2026-12-02-video-ffmpeg-segments-concat）。Irodori は `close()` で undici の `Agent` を `destroy()` する（2026-12-08-irodori-undici-timeout、応答を待たない）。VOICEVOX・Gemini は組み込みの fetch を使い、Gemini は 429 で 61 秒待つことがある。

## 決定

- **シグナルは `Io.onStopSignal` で受け、`AbortSignal` で伝える**: `Command.stopsOnSignal`（`render` だけ）のコマンドを走らせる間だけ `src/main.ts` が SIGINT・SIGTERM を受け、`CommandContext.signal` を中止にする。コマンドが後始末を終えて戻るのを待ち、成功でも失敗でも標準出力に何も出さずに 130・143 を返す。重ねて受けたシグナルは無視し、最初のシグナルの終了コードにする。
- **後始末は失敗のときと同じ道**: `buildVideo` の `catch`/`finally`、`writeFileAtomic` をそのまま使う。一時フォルダの場所（作業フォルダの外）と 2026-12-02-video-ffmpeg-segments-concat は変えない。
- **ffmpeg は SIGKILL で止め、プロセスの終わり（`exit`）を待ってから消す**: 書きかけは `render` が消すので、ffmpeg に片付けさせない。
- **エンジンの応答は待たない**: `buildAudio` は合成（とエンジンを開くこと）を `AbortSignal` と競わせ、中止になったら待つのをやめる。合成のあとの書き込み（`.json` を消す・`.wav`・`.json`）は中止を見ずに終える。`video.mp4` を置き換えたあとの `description.txt` も同じ。
- **`close()` は中止のときも呼ぶ**: `buildAudio` の `finally` のまま。Irodori の `destroy()` は応答を待たない。
- **止められたときだけ `src/cli.ts` が `process.exit` で終わる**: 待つのをやめた fetch や再試行の待ちがイベントループに残り、プロセスが最長 600 秒終わらないため。後始末は `run` の中で済んでいる。

## 却下した案

1. 区間を作業フォルダの中の `.video.tmp/` に置き、次の `render` の最初に掃除する（Issue の案 B）: SIGKILL のあとも次で消せるが、止めた直後は残り、ffmpeg の子は止まらない。作業フォルダに大きな PCM が残ると、作業フォルダをまるごと扱う人やエージェントを驚かせる。SPEC が SIGKILL の後始末を決めないので、利点が要らない。
2. `AbortSignal` を各エンジンの fetch と再試行の待ちまで通す: 3 つのエンジンの口（`synthesize`・`speakers`・開く処理）を変えることになり、エンジンを足すたびに守る決まりが増える。通し忘れると終わらないプロセスになる。
3. ffmpeg に SIGTERM・SIGINT を送って待つ: ffmpeg は書きかけを仕上げようとして時間がかかることがあり、捕まえて無視する子では終わらない。仕上げた出力はどうせ消す。
4. プロセスグループごと止める（`detached` で起動して `kill(-pid)`）: ffmpeg は子を作らないので要らず、端末の Ctrl+C が ffmpeg に届かなくなる。
5. 後始末のあと、同じシグナルを自分に送り直して終わる: 親には終了コードでなくシグナルでの終了に見え、SPEC の「130・143」を `--json` で使うエージェントが数字で受け取れない。

## 影響

- VIDEO-026〜029、CLI-025、TTS-087。`src/stop.ts`（`StopExitCode`・`untilStopped`）。
- `Io` に `onStopSignal` が加わる。ほかのコマンドにシグナルの後始末を足すときは、`stopsOnSignal` を付けて `signal` を見る。
- `video.mp4` を置き換えたあとにシグナルを受けたときは、`description.txt` まで書き終えてから 130・143 で終わる（新しい動画と説明欄は残る）。
- 待つのをやめた合成はサーバの側では続く。Gemini では、その 1 回分の要求は数えられる。
