# banger2movie

Turn a [banger.page](https://banger.page/) presentation into a narrated video. The narration is written by an AI agent (Claude Code), read aloud by [VOICEVOX](https://voicevox.hiroshiba.jp/) (or another engine you choose), and joined with the slides into `video.mp4` by ffmpeg. You then put the video on YouTube yourself, in YouTube Studio. (Work in progress.)

This README has two parts: [For humans](#for-humans) (what you do and decide) and [For agents](#for-agents) (what an AI agent running the skill must follow). Design notes: [docs/design/concept.md](docs/design/concept.md) (in Japanese).

## For humans

### Demo videos

Three videos made from the same deck, [banger.page/cocoiti/banger2movie](https://banger.page/cocoiti/banger2movie). Only the voice differs. Watch them to hear what each engine sounds like (each voice is one example; you can change it in the settings):

| Voice | Watch | How to change the voice |
|---|---|---|
| VOICEVOX (ずんだもん) | https://youtu.be/OebtwvzSEvw | Choose the speaker with `voice.speaker` (or `fetch --speaker`). |
| Gemini TTS (Kore) | https://youtu.be/lDaQ2dcsAaM | `voice.speaker` is the voice name (default `Kore`), and `voice.instruction` is the way of speaking. |
| Irodori-TTS | https://youtu.be/7gNW68pM2eM | The voice is described in words. This video used `voice.voiceCaption: 若くてかわいらしい、明るい女の子の声` and `voice.styleCaption: 明るく元気に、にこやかに話す`, which differ from the defaults (`落ち着いた、聞き取りやすい女性の声`). |

### What it does

1. You give the presentation (a banger.page URL, or a local deck folder) to your AI agent.
2. The agent fetches it, writes the narration, and renders `video.mp4` and `description.txt`.
3. You check the video, and put it on YouTube yourself in YouTube Studio.

You never need an LLM API key for the narration: the agent writes it itself. (A Gemini API key is needed only if you choose the optional Gemini text-to-speech; the optional Irodori-TTS needs no key.)

### Requirements

- Node.js 22.12 or later
- Google Chrome or Chromium (to draw the slides; set `CHROME_PATH` if it is not found)
- ffmpeg (`brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Ubuntu)
- a text-to-speech engine: a VOICEVOX engine running on your machine, a Gemini API key, or an Irodori-TTS server running on your machine (see [Choosing a voice engine](#choosing-a-voice-engine))
- Claude Code, to use the skill

Supported environments: macOS (arm64 and amd64) and Ubuntu. Windows is not supported for now. If you use Windows, run everything inside WSL2 with Ubuntu. That setup has not been checked yet: whether it works on WSL2 is still to be confirmed by a person, so treat it as untested.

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

### Update

To update a clone you already built:

```sh
git pull
npm ci
npm run build
banger2movie skill install
```

Run `npm ci` every time: when a new version needs a new dependency (for example `undici`), `npm run build` fails with `Cannot find module` without it. `banger2movie skill install` renews the installed skill.

### Ask the agent

In Claude Code, ask in your own words, for example:

> Make a video from this presentation: https://banger.page/...

or, for a deck that is not published yet, give the path of the deck folder. The agent runs the commands and writes the narration. You only do three things: ask, check the video, and put it on YouTube in YouTube Studio.

### Choosing a voice engine

Three engines can read the narration aloud. If you say nothing, the agent uses VOICEVOX. Tell the agent which one you want (and which voice), or set it yourself with `fetch --engine <voicevox|gemini|irodori> [--speaker <name>]` or `voice` in `script.yaml`.

| | VOICEVOX (default) | Gemini TTS (optional) | Irodori-TTS (optional) |
|---|---|---|---|
| What you need | Docker, to run the VOICEVOX engine on your machine | A Gemini API key in the `GEMINI_API_KEY` environment variable | An Irodori-TTS server running on your machine (no API key), started either with `uv` directly (Python and `uv`; fast on a GPU or Apple Silicon) or with Docker (CPU, slow). About 5GB of disk for the model. See [the two ways to run the server](#text-to-speech-irodori-tts-optional). Synthesis worked on Apple Silicon (MPS) on 2026-12-08 |
| Cost | Free | Calls to the Gemini API may be billed by Google | Free (it uses your machine's power) |
| Where the text goes | Stays on your machine | The narration text of each slide (and `voice.instruction`) is sent to Google. On the free tier, Google may use what you send to improve its products; the paid tier is handled differently (see the [Gemini API terms](https://ai.google.dev/gemini-api/terms)) | Stays on your machine |
| Default voice | ずんだもん | `Kore` (default model `gemini-3.8-flash-tts`) | A voice described in words (`voice.voiceCaption`), or your own reference audio (`voice.reference`) |
| Credit in `description.txt` | `VOICEVOX:<voice>` | `読み上げ: Google Gemini TTS` | `読み上げ: Irodori-TTS` |
| Setup | [Text-to-speech (VOICEVOX)](#text-to-speech-voicevox) | [Text-to-speech (Gemini, optional)](#text-to-speech-gemini-optional) | [Text-to-speech (Irodori-TTS, optional)](#text-to-speech-irodori-tts-optional) |

### Check the result

The agent shows you the output files in the working folder (`out/<user>-<slug>/` by default):

- `video.mp4`: watch it all the way through. If something is off, tell the agent what to change; it edits `script.yaml` and renders again.
- `description.txt`: the text for the YouTube description. It includes the link to the original deck and the VOICEVOX credit.

Neither banger2movie nor the agent puts the video on YouTube. You do that yourself, in your browser.

### Putting the video on YouTube

1. Watch `video.mp4` and check it (see above).
2. If the deck was a local folder, publish it on banger.page first, change `source.url` in `script.yaml` to the published URL, and run `banger2movie render` again, so that `description.txt` links to the deck. While `source.url` starts with `local:`, `description.txt` has no link to the deck.
3. Open [YouTube Studio](https://studio.youtube.com/) in your browser, choose **Create**, and select `video.mp4`.
4. Paste the contents of `description.txt` into the description box. Keep the credit line (for example `VOICEVOX:ずんだもん`).
5. Choose the visibility (`Visibility` on the screen):
   - `Private`: only you and the people you invite can watch it.
   - `Unlisted`: anyone with the link can watch it; it does not appear in search or on your channel.
   - `Public`: anyone can watch it, and it appears in search.
6. First publish it as `Private` or `Unlisted`, then check playback, captions and the description on YouTube, and only then switch it to `Public`.

YouTube's screens and rules change from time to time; see YouTube Help on [video privacy settings](https://support.google.com/youtube/answer/157177) for the current details.

### Terms and credits

- The copyright of a banger.page presentation stays with its author. Use other people's presentations only with their permission. When a deck may not be yours, `fetch` shows a notice and asks you to confirm.
- Follow the [VOICEVOX terms of use](https://voicevox.hiroshiba.jp/term/) and the terms of the voice you use (the default is ずんだもん). The credit (for example `VOICEVOX:ずんだもん`) is written to `description.txt`; keep it in the video description.
- Follow the [YouTube Terms of Service](https://www.youtube.com/t/terms).
- Irodori-TTS (checked in the primary sources on 2026-12-08; the licenses may change, so read them again before you rely on this):
  - The model `Aratako/Irodori-TTS-v5-Small` is under the MIT license ([model card](https://huggingface.co/Aratako/Irodori-TTS-v5-Small)). The model card adds ethical restrictions: do not clone or impersonate an individual's voice (a voice actor, a celebrity, a public figure and so on) without their explicit consent; do not use it for deepfakes or to deceive or spread misinformation. A voice made from text alone can happen to resemble a real person. You are responsible for checking that what you make is lawful where you are.
  - The audio codec `Aratako/Semantic-DACVAE-Japanese-32dim` is under the MIT license ([model card](https://huggingface.co/Aratako/Semantic-DACVAE-Japanese-32dim)).
  - The watermark library SilentCipher: its code is under the MIT license ([LICENSE](https://github.com/sony/silentcipher/blob/master/LICENSE)). The license of its model weights ([Sony/SilentCipher](https://huggingface.co/Sony/SilentCipher)) has not been checked.
  - Not checked: the license conditions of the weights of `facebook/dacvae-watermarked`, which the codec comes from (its model card says `apache-2.0`). The server code `Aratako/Irodori-TTS` is under the MIT license, but its README says to see the model card for the weights.
  - banger2movie does not include or distribute any of these models. Use reference audio (`voice.reference`) only for a voice whose owner has allowed it. The credit `読み上げ: Irodori-TTS` is written to `description.txt`; keep it in the video description.

### Using the CLI without an agent

```sh
banger2movie fetch <banger.page URL or deck folder>   # makes out/<user>-<slug>/ with script.yaml
$EDITOR out/<user>-<slug>/script.yaml                 # write each slide's "narration"
banger2movie validate out/<user>-<slug>
banger2movie render out/<user>-<slug>                 # video.mp4 and description.txt
# then check video.mp4 and put it on YouTube in YouTube Studio
```

`banger2movie <command> --help` shows the options. Settings are read with `banger2movie config get <key>` and written with `config set <key> <value>` (`username`, `voicevoxUrl`, `geminiModel`, `irodoriUrl`). API keys are never stored in the config.

### Where files live, and how to remove them

- Settings (`config set`) are in `$XDG_CONFIG_HOME/banger2movie`, or `~/.config/banger2movie` when `XDG_CONFIG_HOME` is not set. Delete that folder to forget them.
- The working folder (`out/<user>-<slug>/`) holds `script.yaml`, `video.mp4` and `description.txt`, plus three folders made by the commands: `audio/` (the speech for each slide), `slides/` (the slide images) and `source/` (the saved deck). `audio/` is only a cache: you can delete it at any time, and the next `render` synthesizes the speech again. `slides/` is needed by `render`, and only `fetch` makes `slides/` and `source/` again. When `script.yaml` is already there, `fetch` needs `--force`, and `--force` writes `script.yaml` again as a draft, so copy your `script.yaml` somewhere first and put it back afterwards. Keep `script.yaml` unless you want to throw the narration away.
- The skill is removed with `banger2movie skill uninstall` (add `--project` if you installed it with `--project`).
- To remove the command itself, delete the cloned folder. If you ran `npm link`, run `npm unlink -g banger2movie` first (in the cloned folder, `npm unlink` also works).

### Setup details

#### Text-to-speech (VOICEVOX)

`banger2movie render` reads the narration aloud with a [VOICEVOX](https://voicevox.hiroshiba.jp/) engine running on your machine. Start the official engine image (CPU version, port 50021; the `cpu-latest` tag supports both arm64 and amd64) with Docker. `--rm` removes the container when you stop it, and `127.0.0.1:` opens the port only to your own machine (without it, other machines on your network could reach the engine):

```sh
docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest
```

The engine URL defaults to `http://127.0.0.1:50021`. To use another one, set the `VOICEVOX_URL` environment variable, or save it in the config (`VOICEVOX_URL` takes precedence):

```sh
banger2movie config set voicevoxUrl http://127.0.0.1:50021
```

Audio for each slide is cached in `audio/` of the working folder; only slides whose narration or voice settings changed are synthesized again.

#### Text-to-speech (Gemini, optional)

Instead of VOICEVOX, you can use Google's Gemini API text-to-speech by setting `voice.engine: gemini` in `script.yaml` (or `banger2movie fetch ... --engine gemini [--speaker <voice>]` for the draft). `voice.speaker` is a Gemini voice name (default `Kore`), `voice.instruction` is an optional short instruction for the speaking style (for example `落ち着いた、聞き取りやすい声で`), and `voice.model` (or `config set geminiModel <model>`) changes the model. The API key is read only from the `GEMINI_API_KEY` environment variable. Calls to the Gemini API may be billed (see Google's [pricing page](https://ai.google.dev/gemini-api/docs/pricing) for the free tier and prices) and are subject to Google's terms. The narration text and `voice.instruction` are sent to Google, and on the free tier Google may use them to improve its products; the paid tier is handled differently (check the [Gemini API terms](https://ai.google.dev/gemini-api/terms)). For confidential decks, use VOICEVOX, which runs on your machine and sends nothing out. Because Gemini reads English words and numbers well, the narration can keep them as written, and the tone is set with `voice.instruction` rather than with sentence endings; the credit `読み上げ: Google Gemini TTS` is written to `description.txt`.

- `voice.instruction` is kept apart from the narration and is not read aloud; it only tells Gemini how to speak. In most cases you do not need an instruction at all. `voice.speed` other than `1.0` is passed the same way, as a short phrase about the speed, so how much it changes the pace varies.
- Earlier versions put the instruction and the speed in front of the narration, and Gemini read them aloud. Audio that was made with an instruction or a speed other than `1.0` is therefore re-synthesized on the next `render`; audio made with neither is kept.
- The voice can vary from slide to slide: each slide is synthesized in its own request, and even a preset voice such as `Kore` can change its pitch and tone noticeably between requests. banger2movie does not try to prevent this: as of 2026-12-08 the official Gemini documentation has no `seed` (or other way to fix the voice) for the preset voices, so none is sent. To keep it small, leave `voice.instruction` empty or make it one short phrase, the same for every slide; long or bulleted instructions make the voice vary more. If it still bothers you, choose `voicevox` (the speaker is fixed) or `irodori` (it sends the same seed with every slide; see below). If you fix the narration of one slide only, only that slide is made again, in a new request, so its tone may differ from its neighbors; to make all slides again in the same run, delete the `audio/` folder.
- When you reach the requests-per-minute rate limit (common on the free tier), `render` does not stop: it will wait about a minute and continue, up to three times per slide, and prints a line such as `Gemini の 1 分あたりの要求数の上限に達しました。61秒待って続けます（1/3）` to standard error. A wait is only for the per-minute limit.
- The free tier allows about 10 requests per day per model (as of 2026-12-08; this can change). One slide is one request, so a 10-slide deck is roughly one video per day. When the daily limit is reached, `render` stops at once with an error instead of waiting, and the message tells you the local time from which you can run it again. The audio already made stays in `audio/`, so the next `render` (the next day) continues from where it stopped.

#### Text-to-speech (Irodori-TTS, optional)

[Irodori-TTS](https://github.com/Aratako/Irodori-TTS) is a Japanese text-to-speech model. Instead of VOICEVOX, you can have a server of [Aratako/Irodori-TTS-Server](https://github.com/Aratako/Irodori-TTS-Server) (an OpenAI-compatible HTTP server) on your machine read the narration, by setting `voice.engine: irodori` in `script.yaml` (or `banger2movie fetch ... --engine irodori` for the draft). banger2movie neither starts nor stops the server, needs no API key (start the server without one; `IRODORI_API_KEY` is not read), and sends nothing outside your machine.

- Set up the server (as in the official README of Aratako/Irodori-TTS-Server, read on 2026-12-08): clone it, then run `uv sync` in its folder. You need Python and `uv`, and a GPU or Apple Silicon (a CPU works, but slowly). On first start the server gets the model, about 4.8GB (allow about 5GB of disk; it is kept in the Hugging Face cache). If the build of `sentencepiece` fails during `uv sync`, `CMAKE_POLICY_VERSION_MINIMUM=3.5 uv sync` was needed on a Mac on 2026-12-08 (this can change).
- Running the server: you can choose between two ways (as checked on 2026-12-08). Speed is the main difference.

  | | `uv` directly | Docker (the official image) |
  |---|---|---|
  | Speed | Uses an Apple Silicon (MPS) or other GPU, so it is fast: about 7 seconds of speech took 21 seconds the first time. | Runs on a CPU, so it is slow: 6.9 seconds of speech took about 140 seconds. |
  | You need | Python and `uv` (the steps above). | Docker. On Apple Silicon, the official image cannot be built on linux/arm64, because there is no wheel of torchcodec for it. It builds as linux/amd64 (under Rosetta) once `cmake` is added to the Dockerfile, because there is no wheel of sentencepiece 0.1.99 for Python 3.12. |
  | Start it | `uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088` | Use `--rm` and open the port only to your machine (`-p 127.0.0.1:8088:8088`), as with VOICEVOX. |

  On Apple Silicon, running it with `uv` is much faster than Docker.
- Start the server yourself, for example `uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088` in the server's folder. The URL defaults to `http://127.0.0.1:8088`. To use another one, set the `IRODORI_URL` environment variable or `banger2movie config set irodoriUrl <URL>` (`IRODORI_URL` takes precedence). "Nothing is sent outside your machine" holds only while the URL points to your own machine: if you point it to another machine, the narration and the reference audio go to that machine with no encryption and no key. Keep the server on `--host 127.0.0.1`; to use a server on another machine, bring its port to `127.0.0.1` with something like SSH port forwarding.
- The voice is decided by words, not by a list of names: `voice.voiceCaption` describes the voice (default `落ち着いた、聞き取りやすい女性の声`) and `voice.styleCaption` the way of speaking (default `穏やかに、はっきりと話す`). Neither is read aloud. `voice.model` (default `irodori-tts`) is the model name passed to the server; which model is really used depends on how you started the server.
- An example of `voice` in `script.yaml`:

  ```yaml
  voice:
    engine: irodori
    voiceCaption: 落ち着いた、聞き取りやすい女性の声
    styleCaption: 穏やかに、はっきりと話す
    speed: 1.0
  ```

  Keep the two apart: `voiceCaption` says who is speaking (age, gender, pitch of the voice), and `styleCaption` says how they speak (tone, mood). Both are sent apart from the narration and are not read aloud.
- Writing the narration: put the tone in `voice.styleCaption`, not in the sentence endings of the narration. How proper nouns, English words, numbers and symbols are read depends on the model, so `render` only the first two or three slides (set `skip: true` on the others), listen, rewrite what sounds wrong in hiragana or katakana, and then make the whole video.
- If you change the checkpoint the server uses, delete the `audio/` folder or change `voice.model`: the audio already made is reused as long as the text and the `voice` settings are the same.
- Watermark: the server puts a SilentCipher watermark (a mark that the audio is synthesized) into its output. When the server cannot load the SilentCipher model, there is no watermark. banger2movie does not check for it.
- Credit: `読み上げ: Irodori-TTS` is written into `description.txt` automatically.
- Keeping the voice the same across slides: `voice.seed` is the seed (random seed) of the synthesis, an integer from 0 to 2147483647. It is not `voice.speed` (the speaking rate). The default `42` is sent with every slide, so that the voice stays the same within one video. If the voice still changes partway, set `voice.seed` to another integer; when you change `voice.seed`, all slides are re-synthesized on the next `render`. The seed only fixes the starting noise, so slides of different lengths are not guaranteed to match; that is why the first slide is also used as the voice model by default (next item). If the voice still changes after you change `voice.seed`, the next thing to try is reference audio (below). Irodori-TTS audio made before banger2movie sent a fixed seed is re-synthesized once, on the next `render`.
- Using the first slide as the voice model: `voice.firstSlideAsReference` (`true` or `false`, default `true`; it is not used when you write `voice.reference`) keeps the voice the same within one video. With `true`, `render` synthesizes the first slide that goes into the video as usual (from `voice.voiceCaption`), registers that audio with the server as a reference voice, and synthesizes the remaining slides in that voice. The registered voice will remain on the server (banger2movie does not delete it), and if you later fix the first slide, all the remaining slides are re-synthesized. Write `voice.firstSlideAsReference: false` to turn it off: nothing is registered, and only the seed keeps the voice the same. Turning it on or off makes the remaining slides (not the first one) again on the next `render`, so audio made by a version whose default was `false` (a working folder without this line and without `voice.reference`) is re-synthesized once, from the second slide on, on the next `render`. Writing `true` cannot be combined with `voice.reference`, and the remaining slides imitate the first slide's audio, so the voices may still not match exactly.
- Reference audio: `voice.reference` is the path (relative to `script.yaml`, inside the working folder) of an audio file whose voice is the model for the narration. It replaces `voice.voiceCaption`: remove `voiceCaption` when you write `reference`, because writing both is an error. `render` registers the file with the server, and the registered voice stays on the server (banger2movie does not delete it). Use only a voice whose owner has given permission, and do not imitate someone else's voice (see [Terms and credits](#terms-and-credits)).
- Timeout: `render` waits up to 600 seconds for the server to synthesize one slide; if your server is slow (for example on a CPU), set the `BANGER2MOVIE_IRODORI_TIMEOUT_MS` environment variable (in milliseconds) to make it wait longer.
- To check that the server is up: `GET /health` answers 200 with JSON (`status` is `ok`, and `runtime.loaded` tells whether the model is loaded). The reply is a WAV of 48 kHz, mono, 16 bit.
- When the server is busy or still loading the model (HTTP 503), `render` waits and tries again, up to three times per slide. When it cannot connect, `render` stops and tells you the URL.

#### Video (ffmpeg)

`banger2movie render` then joins the slide images and audio into `video.mp4` with [ffmpeg](https://ffmpeg.org/), and writes `description.txt` (the text for the YouTube description, including the VOICEVOX credit). Install ffmpeg first (`brew install ffmpeg` on macOS, `sudo apt install ffmpeg` on Ubuntu). To use an ffmpeg that is not on `PATH`, set the `FFMPEG_PATH` environment variable. Check the video before you put it on YouTube.

## For agents

This section is for an AI agent (Claude Code) that has the skill. The full rules are in [skill/SKILL.md](skill/SKILL.md), which is the source of truth: it is installed by `banger2movie skill install`, and this section does not repeat it. If they differ, follow `skill/SKILL.md`.

### Install the skill

`banger2movie skill install [--project] [--yes] [--json]` puts `SKILL.md` in `~/.claude/skills/banger2movie/` (or `.claude/skills/banger2movie/` with `--project`). `banger2movie skill uninstall` removes it.

### Command order

1. `banger2movie fetch <URL or deck folder> --json` makes a working folder with a draft `script.yaml` and slide images.
2. Write each slide's `narration` in `script.yaml` (from its `text`, `notes` and image).
3. `banger2movie validate <dir> --json` until `{"ok": true, "errors": [], "missingNarration": []}`.
4. `banger2movie render <dir> --json` makes `video.mp4` and `description.txt`.
5. Show the human the paths of `video.mp4` and `description.txt` and wait for them to check the video. Go back to 3 for fixes.
6. The human puts the video on YouTube in YouTube Studio. The agent does not.

### `--json` output

With `--json`, stdout is exactly one JSON value plus a newline. Success is `{"ok": true, ...}` and failure is `{"ok": false, "error": {"code": "<id>", "message": "<text>"}}`; notices come as `"warnings": [...]`. Exit codes: 0 success, 1 failure while running, 2 usage error, 3 a human must confirm (`confirmation-required`). When `render` is stopped with Ctrl+C (SIGINT) or SIGTERM, it exits with 130 or 143 and prints nothing to stdout, not even with `--json`. The success shapes are:

- `fetch`: `{"ok": true, "dir", "script", "slides", "source": {...}}`
- `validate`: `{"ok": true, "errors": [], "missingNarration": []}`
- `render`: `{"ok": true, "video", "description", "duration", "slides"}`

Details per command are in [docs/spec/](docs/spec/README.md) ([cli.md](docs/spec/cli.md) for the common rules).

### `script.yaml` and writing the narration

The fields and their rules are in the table in [skill/SKILL.md](skill/SKILL.md). The rules for the narration:

- Write in the language of `source.lang`.
- Do not add facts that are not in the slide's `text`, `notes` or image.
- Keep each slide to a few sentences.
- The style depends on the engine (`voice.engine`). For `voicevox` (default), write English words, abbreviations and symbols in katakana or hiragana, since VOICEVOX often misreads them, and use the tone of the speaker (`voice.speaker`; for the default ずんだもん, end sentences with 「〜のだ」). For `gemini`, English words can stay as they are; set the tone, emotion and pace with a short phrase in `voice.instruction` (it is not read aloud; often none is needed), not with sentence endings, and do not use ずんだもん's endings.
- Slides with `skip: true` are not in the video and need no narration.
- Do not change other fields unless the human asks.

### A URL or a local folder

- A published deck: pass its URL to `fetch`.
- A deck that is not published: pass the deck folder (with `index.html`) to `fetch`; banger.page is not contacted. Add `--url <the URL it will have>` if you know it, and `--user <name>` if `username-required` stops you. `skill/SKILL.md` explains how to get a deck that is on banger.page but not public through its MCP.
- Before the human puts a video made from a local deck on YouTube, the deck is published, you set `source.url` in `script.yaml` to the published URL, and run `render` again (while `source.url` starts with `local:`, `description.txt` has no link to the deck).

### What an agent must not do

- Do not try to put the video on YouTube yourself; the human does that in YouTube Studio.
- Do not leave out the notice that `fetch` prints for someone else's deck: show its text to the human as is, and do not add `--yes` without their consent (and do not rerun with `--yes` on your own).
- Do not delete a written `script.yaml` (`--force`) unless the human says it may be discarded.
- Do not switch `voice.engine` to `gemini` unless the human asked for it and agreed after being told about the cost, that the text is sent to Google, and how the free tier may use it.
- Do not write `voice.reference` (reference audio) unless the human named the file and said that the owner of the voice has allowed it. Tell them first that the registered voice stays on the Irodori-TTS server. If the permission cannot be confirmed, suggest `voice.voiceCaption` instead.
- Do not write `voice.firstSlideAsReference` (neither `true` nor `false`) unless the human asked for it. Before choosing `irodori`, tell the human that by default the first slide's audio is registered with the Irodori-TTS server and stays there.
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
