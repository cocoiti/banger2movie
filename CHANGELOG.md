# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-08

### Added

- `fetch`: get a deck from a banger.page URL or from a local deck folder (`--user <name>`), and write the deck info, `deck.html` and a draft `script.yaml`.
- Snapshots: render each stop of the deck to a 1920x1080 PNG.
- `validate`: check `script.yaml` against the deck.
- `render`: synthesize the narration with VOICEVOX and assemble `video.mp4` with ffmpeg, and write `description.txt` (with the `VOICEVOX:ずんだもん` credit).
- `skill install` / `skill uninstall`: install the banger2movie skill so a coding agent (Claude Code) can write the narration and drive the commands.
- A notice and a confirmation when fetching a deck made by someone else.
- Requires Node.js 22.12 or later.
- `config` for settings such as `username` and `voicevoxUrl`, and `--json` output with documented exit codes.
- `render`: Gemini API text-to-speech as an optional engine (`voice.engine: gemini`, `GEMINI_API_KEY`, `voice.instruction`, `voice.model`, `config set geminiModel`), with retries on rate limits and the `読み上げ: Google Gemini TTS` credit. `fetch` gains `--engine` and `--speaker` for the draft `voice`.
- Docs: README compares the two voice engines (VOICEVOX and Gemini), and the skill tells the agent to follow the human's choice of engine and voice, default to VOICEVOX, tell the human about cost, data sent to Google and free-tier use before choosing Gemini, have the human set `GEMINI_API_KEY`, and write the narration differently per engine.
- `render`: Irodori-TTS as a third, optional engine (`voice.engine: irodori`, `voice.voiceCaption`, `voice.styleCaption`, `voice.reference`, `IRODORI_URL`, `config set irodoriUrl`, `fetch --engine irodori`). It runs as a separate server on your machine that you start yourself, and nothing is sent outside. The credit is `読み上げ: Irodori-TTS`. VOICEVOX stays the default. Use reference audio only for a voice whose owner has given permission. The server puts a SilentCipher watermark into its output. README and the skill explain the setup, the choice of engine and how to write the narration.
- `render` (Irodori-TTS): `voice.reference` takes an audio file inside the work folder as a reference voice. `render` registers it on the Irodori-TTS server before synthesis (the voice stays on the server), prints `参照音声を使います: <path>。本人の許可がある声だけを使ってください` to standard error, and re-synthesizes only when the file's content changes. It cannot be combined with `voice.voiceCaption`. Use only a voice whose owner has given permission; the skill tells the agent not to write `voice.reference` without asking the human.
- `render` (Irodori-TTS): `voice.firstSlideAsReference: true` registers the audio of the first slide that goes into the video on the Irodori-TTS server as a reference voice and synthesizes the remaining slides in that voice, to keep the voice the same within one video. `render` prints `1 枚目の音声を参照音声として登録します（ID: <ID>）。登録した声はサーバに残ります` to standard error; the registered voice stays on the server. Fixing the first slide re-synthesizes all the remaining slides. Writing `true` cannot be combined with `voice.reference`. The skill tells the agent to tell the human, before choosing `irodori`, that the first slide's audio is registered on the server and stays there, and not to write `voice.firstSlideAsReference` unless the human asks.
- Docs: README shows three demo videos (VOICEVOX, Gemini TTS and Irodori-TTS, the same deck) and sets out the two ways to run the Irodori-TTS server (`uv` directly, or Docker) side by side.

### Changed

- `fetch`: when the browser is found but cannot be started (`browser-failed`), standard error now also shows three lines of guidance (set `CHROME_PATH` to another Chrome; it may not start as root or in a container where the sandbox is unavailable; on Ubuntu the snap Chromium may not start, so install the Google Chrome .deb). With `--json` the guidance still goes to standard error. The browser is always started with its sandbox on. When no browser is found, the Ubuntu line now says to download the Google Chrome .deb from https://www.google.com/chrome/ and install it with `sudo apt install ./<the .deb>` (it was `sudo apt install chromium-browser`).

- `render` (Gemini): on a requests-per-minute rate limit (HTTP 429), `render` now waits for the time Google asks for plus one second (61 seconds when none is given) and continues, up to three times, printing `Gemini の 1 分あたりの要求数の上限に達しました。<秒>秒待って続けます（<回数>/3）` to standard error. The daily limit (a `quotaId` with `PerDay`, or a wait longer than 65 seconds) stops at once with `tts-quota-exceeded`, and the message says that today's free tier is used up, the local time from which to run again, and that the next `render` continues from the slides already made. Retries on 500 and 503 are unchanged.

- Dependencies: `undici` is now a dependency (used for the Irodori-TTS requests). When you update a clone, run `npm ci` before `npm run build`, or the build fails with `Cannot find module`.

- `render` (Irodori-TTS): the voice could differ from slide to slide, because the server picked a new random seed for each request. `render` now sends the same seed with every slide (`voice.seed` in `script.yaml`, an integer from 0 to 2147483647, default `42`). The seed is now part of the audio cache key, so Irodori-TTS audio made before this change is re-synthesized once on the next `render`, and changing `voice.seed` re-synthesizes all slides. VOICEVOX and Gemini audio is not affected.

- `render` (Irodori-TTS): `voice.firstSlideAsReference` now defaults to `true` (it is not used when `voice.reference` is written). A working folder whose `script.yaml` does not write it is re-synthesized once, from the second slide on, on the next `render`, and the audio of the first slide is registered on the Irodori-TTS server and stays there. Write `voice.firstSlideAsReference: false` to go back to the previous behavior.

### Fixed

- `render`: stopping it with Ctrl+C (SIGINT) or SIGTERM left the temporary folder (`banger2movie-video-*` under the system temporary directory) behind, and a running ffmpeg kept running when the signal reached only `render`. `render` now cleans up before it ends: it stops ffmpeg, removes the temporary folder and `.video.tmp.mp4`, leaves no half-written file in `audio/`, and does not change the previous `video.mp4` and `description.txt`. It does not wait for the voice engine to answer. Audio of the slides already finished is kept and used by the next `render`. The exit code is 130 for SIGINT and 143 for SIGTERM, and nothing is printed to standard output, not even with `--json`.
- `render` (Irodori-TTS): the synthesis of one slide was cut off after about 300 seconds instead of the documented 600, and a timeout was reported as `tts-unavailable` ("the server is not running") although the server was running. `render` now waits the full 600 seconds (change it with the `BANGER2MOVIE_IRODORI_TIMEOUT_MS` environment variable, in milliseconds), and tells three failures apart: the server cannot be reached (`tts-unavailable`), the server did not answer in time (the new `tts-timeout`), and the connection broke in the middle (`tts-failed`).
- `render` (Gemini): `voice.instruction` and the speed were read aloud at the start of every slide. They are now sent apart from the narration (Interactions API, `speech_metadata.style`), so only the narration is spoken. Only audio that was made with an instruction or a speed other than `1.0` is re-synthesized on the next `render`.

### Removed

- `upload` and the YouTube integration (YouTube Data API, OAuth, `youtube-client.json`): you check `video.mp4` and put it on YouTube yourself in YouTube Studio, pasting `description.txt` into the description; `render` now ends with `動画を確かめてから YouTube Studio で上げてください`, and README explains the steps and the `Private`/`Unlisted`/`Public` visibility.
  - Files left behind: `youtube-token.json` and `youtube-client.json` in the banger2movie config folder (`$XDG_CONFIG_HOME/banger2movie`, or `~/.config/banger2movie`). Nothing reads them any more, so you can delete them by hand. To revoke the access you granted, remove banger2movie under "Third-party apps & services" in your Google Account.

[Unreleased]: https://github.com/cocoiti/banger2movie/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/cocoiti/banger2movie/releases/tag/v0.1.0
