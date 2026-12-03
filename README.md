# banger2movie

Turn a [banger.page](https://banger.page/) presentation into a narrated video and upload it to YouTube. The narration is written by an AI agent (Claude Code), read aloud by [VOICEVOX](https://voicevox.hiroshiba.jp/), and joined with the slides into `video.mp4` by ffmpeg. (Work in progress.)

This README has two parts: [For humans](#for-humans) (what you do and decide) and [For agents](#for-agents) (what an AI agent running the skill must follow). Design notes: [docs/design/concept.md](docs/design/concept.md) (in Japanese).

## For humans

### What it does

1. You give the presentation (a banger.page URL, or a local deck folder) to your AI agent.
2. The agent fetches it, writes the narration, and renders `video.mp4` and `description.txt`.
3. You check the video, and decide whether it may be uploaded to YouTube.

You never need an LLM API key for the narration: the agent writes it itself. (A Gemini API key is needed only if you choose the optional Gemini text-to-speech.)

### Requirements

- Node.js 22.12 or later
- Google Chrome or Chromium (to draw the slides; set `CHROME_PATH` if it is not found)
- ffmpeg (`brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Ubuntu)
- a text-to-speech engine: a VOICEVOX engine running on your machine, or a Gemini API key (see [Choosing a voice engine](#choosing-a-voice-engine))
- for uploading: your own Google Cloud project (see [Uploading to YouTube](#uploading-to-youtube-setup-and-limits))
- Claude Code, to use the skill

### Install

banger2movie is not published to npm yet. Build it from a clone and link the command:

```sh
git clone https://github.com/cocoiti/banger2movie.git
cd banger2movie
npm ci
npm run build
npm link
```

Then install the skill into Claude Code (it goes to `~/.claude/skills/banger2movie/`; add `--project` to put it in the current project's `.claude/skills/` instead):

```sh
banger2movie skill install
```

### Ask the agent

In Claude Code, ask in your own words, for example:

> Make a video from this presentation: https://banger.page/...

or, for a deck that is not published yet, give the path of the deck folder. The agent runs the commands and writes the narration. You only do three things: ask, check the video, and decide whether to upload.

### Choosing a voice engine

Two engines can read the narration aloud. If you say nothing, the agent uses VOICEVOX. Tell the agent which one you want (and which voice), or set it yourself with `fetch --engine <voicevox|gemini> [--speaker <name>]` or `voice` in `script.yaml`.

| | VOICEVOX (default) | Gemini TTS (optional) |
|---|---|---|
| What you need | Docker, to run the VOICEVOX engine on your machine | A Gemini API key in the `GEMINI_API_KEY` environment variable |
| Cost | Free | Calls to the Gemini API may be billed by Google |
| Where the text goes | Stays on your machine | The narration text of each slide (and `voice.instruction`) is sent to Google. On the free tier, Google may use what you send to improve its products; the paid tier is handled differently (see the [Gemini API terms](https://ai.google.dev/gemini-api/terms)) |
| Default voice | ずんだもん | `Kore` (default model `gemini-3.8-flash-tts`) |
| Credit in `description.txt` | `VOICEVOX:<voice>` | `読み上げ: Google Gemini TTS` |
| Setup | [Text-to-speech (VOICEVOX)](#text-to-speech-voicevox) | [Text-to-speech (Gemini, optional)](#text-to-speech-gemini-optional) |

### Check the result

The agent shows you the output files in the working folder (`out/<user>-<slug>/` by default):

- `video.mp4`: watch it all the way through. If something is off, tell the agent what to change; it edits `script.yaml` and renders again.
- `description.txt`: the text for the YouTube description. It includes the link to the original deck and the VOICEVOX credit.

The agent does not upload until you say so.

### Uploading to YouTube

When you approve, the agent runs `banger2movie upload`. Videos are uploaded as **private** unless you explicitly ask for `unlisted` or `public`. Videos uploaded from a Google Cloud project that Google has not audited stay private whatever you ask. The one-time setup (your own Google Cloud project and OAuth client) is described in [Uploading to YouTube (setup and limits)](#uploading-to-youtube-setup-and-limits) below. If the deck was a local folder, publish it on banger.page first (see "Decks from a local folder" below).

### Terms and credits

- The copyright of a banger.page presentation stays with its author. Use other people's presentations only with their permission. When a deck may not be yours, `fetch` shows a notice and asks you to confirm.
- Follow the [VOICEVOX terms of use](https://voicevox.hiroshiba.jp/term/) and the terms of the voice you use (the default is ずんだもん). The credit (for example `VOICEVOX:ずんだもん`) is written to `description.txt`; keep it in the video description.
- Follow the [YouTube Terms of Service](https://www.youtube.com/t/terms) and the [YouTube API Services Terms](https://developers.google.com/youtube/terms/api-services-terms-of-service).

### Using the CLI without an agent

```sh
banger2movie fetch <banger.page URL or deck folder>   # makes out/<user>-<slug>/ with script.yaml
$EDITOR out/<user>-<slug>/script.yaml                 # write each slide's "narration"
banger2movie validate out/<user>-<slug>
banger2movie render out/<user>-<slug>                 # video.mp4 and description.txt
banger2movie upload out/<user>-<slug>                 # asks first; private by default
```

`banger2movie <command> --help` shows the options. Settings are read with `banger2movie config get <key>` and written with `config set <key> <value>` (`username`, `voicevoxUrl`, `geminiModel`). API keys are never stored in the config.

### Setup details

#### Text-to-speech (VOICEVOX)

`banger2movie render` reads the narration aloud with a [VOICEVOX](https://voicevox.hiroshiba.jp/) engine running on your machine. Start the official engine image (CPU version, port 50021; the `cpu-latest` tag supports both arm64 and amd64) with Docker:

```sh
docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest
```

The engine URL defaults to `http://127.0.0.1:50021`. To use another one, set the `VOICEVOX_URL` environment variable, or save it in the config (`VOICEVOX_URL` takes precedence):

```sh
banger2movie config set voicevoxUrl http://127.0.0.1:50021
```

Audio for each slide is cached in `audio/` of the working folder; only slides whose narration or voice settings changed are synthesized again.

#### Text-to-speech (Gemini, optional)

Instead of VOICEVOX, you can use Google's Gemini API text-to-speech by setting `voice.engine: gemini` in `script.yaml` (or `banger2movie fetch ... --engine gemini [--speaker <voice>]` for the draft). `voice.speaker` is a Gemini voice name (default `Kore`), `voice.instruction` is an optional style instruction, and `voice.model` (or `config set geminiModel <model>`) changes the model. The API key is read only from the `GEMINI_API_KEY` environment variable. Calls to the Gemini API may be billed (see Google's [pricing page](https://ai.google.dev/gemini-api/docs/pricing) for the free tier and prices) and are subject to Google's terms. The narration text and `voice.instruction` are sent to Google, and on the free tier Google may use them to improve its products; the paid tier is handled differently (check the [Gemini API terms](https://ai.google.dev/gemini-api/terms)). For confidential decks, use VOICEVOX, which runs on your machine and sends nothing out. Because Gemini reads English words and numbers well, the narration can keep them as written, and the tone is set with `voice.instruction` rather than with sentence endings; the credit `読み上げ: Google Gemini TTS` is written to `description.txt`.

#### Video (ffmpeg)

`banger2movie render` then joins the slide images and audio into `video.mp4` with [ffmpeg](https://ffmpeg.org/), and writes `description.txt` (the text for the YouTube description, including the VOICEVOX credit). Install ffmpeg first (`brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Ubuntu). To use an ffmpeg that is not on `PATH`, set the `FFMPEG_PATH` environment variable. Check the video before you upload it.

#### Uploading to YouTube (setup and limits)

`banger2movie upload <dir>` uploads `video.mp4` with the YouTube Data API v3. It uses your own Google Cloud project and OAuth client; the credentials and tokens stay on your machine. Videos are uploaded as private unless you pass `--privacy unlisted` or `--privacy public`, and the command asks before uploading (`--yes` skips the question).

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/).
2. In that project, enable the **YouTube Data API v3** (APIs & Services → Library).
3. Configure the OAuth consent screen, then create an OAuth client ID of type **Desktop app** (APIs & Services → Credentials). Download its JSON and save it, unchanged, as `~/.config/banger2movie/youtube-client.json` (or `$XDG_CONFIG_HOME/banger2movie/youtube-client.json` if you set `XDG_CONFIG_HOME`). The file must contain `installed.client_id`, `installed.client_secret`, `installed.auth_uri` and `installed.token_uri`.
4. Run the first `upload` in a terminal without `--json`. It prints an authorization URL and opens it in your browser (set `BANGER2MOVIE_NO_BROWSER=1` to only print it); after you allow access, the token is saved next to the client file as `youtube-token.json`, readable only by you (`0600`), and the upload continues. Later runs reuse and refresh the token. The only permission requested is `https://www.googleapis.com/auth/youtube.upload`. If the token is missing or revoked and you run with `--json` or without a terminal, `upload` stops with exit code 3 and `authorization-required`; run it once more in a terminal to authorize again.

Never commit `youtube-client.json` or `youtube-token.json`, and never paste their contents into issues or logs.

**API quota.** By the [YouTube Data API quota rules](https://developers.google.com/youtube/v3/determine_quota_cost), a project gets by default 100 `videos.insert` calls per day in their own quota bucket (each upload costs 1), separate from the 10,000 units per day shared by the other endpoints. When the quota is used up, `upload` stops with `youtube-quota-exceeded`; try again after the daily reset or request more quota from Google.

**Unverified projects upload private videos only.** Videos uploaded from an API project that has not passed Google's [API audit](https://support.google.com/youtube/contact/yt_api_form) are locked to private, whatever `--privacy` you pass. You can change the visibility in YouTube Studio, or have the project audited.

**Decks from a local folder.** If you made the video from a local deck folder (`source.url` starts with `local:`), `upload` stops with `source-local`. Publish the deck on banger.page, change `source.url` in `script.yaml` to the published URL, run `banger2movie render` again (so `description.txt` links to the deck), and then upload.

## For agents

This section is for an AI agent (Claude Code) that has the skill. The full rules are in [skill/SKILL.md](skill/SKILL.md), which is the source of truth: it is installed by `banger2movie skill install`, and this section does not repeat it. If they differ, follow `skill/SKILL.md`.

### Install the skill

`banger2movie skill install [--project] [--yes] [--json]` puts `SKILL.md` in `~/.claude/skills/banger2movie/` (or `.claude/skills/banger2movie/` with `--project`). `banger2movie skill uninstall` removes it.

### Command order

1. `banger2movie fetch <URL or deck folder> --json` makes a working folder with a draft `script.yaml` and slide images.
2. Write each slide's `narration` in `script.yaml` (from its `text`, `notes` and image).
3. `banger2movie validate <dir> --json` until `{"ok": true, "errors": [], "missingNarration": []}`.
4. `banger2movie render <dir> --json` makes `video.mp4` and `description.txt`.
5. Show the human the video path and wait for them to check it. Go back to 3 for fixes.
6. Only after the human says it may be uploaded: `banger2movie upload <dir>`.

### `--json` output

With `--json`, stdout is exactly one JSON value plus a newline. Success is `{"ok": true, ...}` and failure is `{"ok": false, "error": {"code": "<id>", "message": "<text>"}}`; notices come as `"warnings": [...]`. Exit codes: 0 success, 1 failure while running, 2 usage error, 3 a human is needed (`confirmation-required`, `authorization-required`). The success shapes are:

- `fetch`: `{"ok": true, "dir", "script", "slides", "source": {...}}`
- `validate`: `{"ok": true, "errors": [], "missingNarration": []}`
- `render`: `{"ok": true, "video", "description", "duration", "slides"}`

Details per command are in [docs/spec/](docs/spec/README.md) ([cli.md](docs/spec/cli.md) for the common rules).

### `script.yaml` and writing the narration

The fields and their rules are in the table in [skill/SKILL.md](skill/SKILL.md). The rules for the narration:

- Write in the language of `source.lang`.
- Do not add facts that are not in the slide's `text`, `notes` or image.
- Keep each slide to a few sentences.
- The style depends on the engine (`voice.engine`). For `voicevox` (default), write English words, abbreviations and symbols in katakana or hiragana, since VOICEVOX often misreads them, and use the tone of the speaker (`voice.speaker`; for the default ずんだもん, end sentences with 「〜のだ」). For `gemini`, English words can stay as they are; set the tone and emotion with `voice.instruction`, not with sentence endings, and do not use ずんだもん's endings.
- Slides with `skip: true` are not in the video and need no narration.
- Do not change other fields unless the human asks.

### A URL or a local folder

- A published deck: pass its URL to `fetch`.
- A deck that is not published: pass the deck folder (with `index.html`) to `fetch`; banger.page is not contacted. Add `--url <the URL it will have>` if you know it, and `--user <name>` if `username-required` stops you. `skill/SKILL.md` explains how to get a deck that is on banger.page but not public through its MCP.
- A video made from a local deck cannot be uploaded while `source.url` starts with `local:` (`upload` stops with `source-local`). The human publishes the deck, you set `source.url` to the published URL, and run `render` again.

### What an agent must not do

- Do not run `upload` before the human has checked the video and said to upload it.
- Do not leave out the notice that `fetch` prints for someone else's deck: show its text to the human as is, and do not add `--yes` without their consent (and do not rerun with `--yes` on your own).
- Do not pass `--privacy unlisted` or `--privacy public` unless the human asked for it.
- Do not delete a written `script.yaml` (`--force`) unless the human says it may be discarded.
- Do not commit or print `youtube-client.json` or `youtube-token.json`.
- Do not switch `voice.engine` to `gemini` unless the human asked for it and agreed after being told about the cost, that the text is sent to Google, and how the free tier may use it.
- Do not ask for the Gemini API key, and do not write or print it (in `script.yaml`, the config, the conversation or command arguments); the human sets `GEMINI_API_KEY` in their own environment.

## Development

Requires Node.js 22.12 or later.

```sh
npm ci
npm test          # build, typecheck, unit tests (src/**/*.test.ts), acceptance tests (acceptance/)
npm run lint
```

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

Specs live in [docs/spec/](docs/spec/README.md) and design decisions in [docs/adr/](docs/adr/README.md).

## License

[MIT](LICENSE)
