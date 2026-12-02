# banger2movie

Turn a [banger.page](https://banger.page/) presentation into a narrated video and upload it to YouTube. (Work in progress.)

Design notes: [docs/design/concept.md](docs/design/concept.md) (in Japanese).

## Usage

### Text-to-speech (VOICEVOX)

`banger2movie render` reads the narration aloud with a [VOICEVOX](https://voicevox.hiroshiba.jp/) engine running on your machine. Start the official engine image (CPU version, port 50021; the `cpu-latest` tag supports both arm64 and amd64) with Docker:

```sh
docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest
```

The engine URL defaults to `http://127.0.0.1:50021`. To use another one, set the `VOICEVOX_URL` environment variable, or save it in the config (`VOICEVOX_URL` takes precedence):

```sh
banger2movie config set voicevoxUrl http://127.0.0.1:50021
```

Audio for each slide is cached in `audio/` of the working folder; only slides whose narration or voice settings changed are synthesized again.

### Video (ffmpeg)

`banger2movie render` then joins the slide images and audio into `video.mp4` with [ffmpeg](https://ffmpeg.org/), and writes `description.txt` (the text for the YouTube description, including the VOICEVOX credit). Install ffmpeg first (`brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Ubuntu). To use an ffmpeg that is not on `PATH`, set the `FFMPEG_PATH` environment variable. Check the video before you upload it.

## Development

Requires Node.js 20 or later.

```sh
npm ci
npm test          # build, typecheck, unit tests (src/**/*.test.ts), acceptance tests (acceptance/)
npm run lint
```

Specs live in [docs/spec/](docs/spec/README.md) and design decisions in [docs/adr/](docs/adr/README.md).

## License

[MIT](LICENSE)
