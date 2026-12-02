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

### Uploading to YouTube

`banger2movie upload <dir>` uploads `video.mp4` with the YouTube Data API v3. It uses your own Google Cloud project and OAuth client; the credentials and tokens stay on your machine. Videos are uploaded as private unless you pass `--privacy unlisted` or `--privacy public`, and the command asks before uploading (`--yes` skips the question).

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/).
2. In that project, enable the **YouTube Data API v3** (APIs & Services → Library).
3. Configure the OAuth consent screen, then create an OAuth client ID of type **Desktop app** (APIs & Services → Credentials). Download its JSON and save it, unchanged, as `~/.config/banger2movie/youtube-client.json` (or `$XDG_CONFIG_HOME/banger2movie/youtube-client.json` if you set `XDG_CONFIG_HOME`). The file must contain `installed.client_id`, `installed.client_secret`, `installed.auth_uri` and `installed.token_uri`.
4. Run the first `upload` in a terminal without `--json`. It prints an authorization URL and opens it in your browser (set `BANGER2MOVIE_NO_BROWSER=1` to only print it); after you allow access, the token is saved next to the client file as `youtube-token.json`, readable only by you (`0600`), and the upload continues. Later runs reuse and refresh the token. The only permission requested is `https://www.googleapis.com/auth/youtube.upload`. If the token is missing or revoked and you run with `--json` or without a terminal, `upload` stops with exit code 3 and `authorization-required`; run it once more in a terminal to authorize again.

Never commit `youtube-client.json` or `youtube-token.json`, and never paste their contents into issues or logs.

**API quota.** By the [YouTube Data API quota rules](https://developers.google.com/youtube/v3/determine_quota_cost), a project gets by default 100 `videos.insert` calls per day in their own quota bucket (each upload costs 1), separate from the 10,000 units per day shared by the other endpoints. When the quota is used up, `upload` stops with `youtube-quota-exceeded`; try again after the daily reset or request more quota from Google.

**Unverified projects upload private videos only.** Videos uploaded from an API project that has not passed Google's [API audit](https://support.google.com/youtube/contact/yt_api_form) are locked to private, whatever `--privacy` you pass. You can change the visibility in YouTube Studio, or have the project audited.

**Decks from a local folder.** If you made the video from a local deck folder (`source.url` starts with `local:`), `upload` stops with `source-local`. Publish the deck on banger.page, change `source.url` in `script.yaml` to the published URL, run `banger2movie render` again (so `description.txt` links to the deck), and then upload.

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
