# ADR の目次: video

このファイルは scripts/adr-index.py が作る。手で書き換えない。

| ADR | 決定の要点 | 関連 |
|-----|-----------|------|
| [2026-12-02-video-ffmpeg-segments-concat](../2026-12-02-video-ffmpeg-segments-concat.md) | 動画は ffmpeg の CLI を子プロセスで直接呼び、スライドごとに映像と PCM 音声の区間を作ってから concat の demuxer でつなぎ、映像は写し・音声は最後に1回だけ AAC にする | docs/spec/video.md, src/video/assemble.ts, src/video/ffmpeg.ts |
