import { relative } from "node:path";
import { CliError, ExitCode } from "../errors.js";
import type { Io } from "../io.js";
import { loadScript } from "../script.js";
import { resolveTarget } from "../target.js";
import { buildAudio, type SlideAudio } from "../tts/audio.js";
import { formatSpeakers, SpeakerNotFoundError, type TtsEngine, type Voice } from "../tts/engine.js";
import { createVoicevoxEngine, resolveVoicevoxUrl } from "../tts/voicevox.js";
import type { Command } from "./types.js";
import { assertNoScriptErrors, missingNarrationMessage } from "./validate.js";

export const renderCommand: Command = {
  name: "render",
  summary: "音声と動画を作る",
  usage: ["render <target> [--json]"],
  optionHelp: [
    "<target>  作業フォルダか script.yaml のパス",
    "VOICEVOX の接続先は環境変数 VOICEVOX_URL、なければ設定の voicevoxUrl（既定 http://127.0.0.1:50021）",
  ],
  options: {},
  arity: { min: 1, max: 1 },
  async run({ positionals, out, io }) {
    const { scriptPath, workDir } = await resolveTarget(positionals[0] as string);
    const { script, missingNarration } = assertNoScriptErrors(await loadScript(scriptPath), out);
    if (missingNarration.length > 0) {
      throw new CliError("narration-missing", missingNarrationMessage(missingNarration), ExitCode.failure);
    }

    let audio: SlideAudio[];
    try {
      audio = await buildAudio({
        workDir,
        script,
        openEngine: () => openEngine(script.voice, io),
        onSlide: (slide) => {
          const path = relative(workDir, slide.wav);
          out.info(slide.cached ? `作ってある音声を使います: ${path}` : `音声を作りました: ${path}（${slide.duration} 秒）`);
        },
      });
    } catch (error) {
      if (error instanceof SpeakerNotFoundError) {
        // 使える話者は --json のときも人の目に触れるよう標準エラーに出す。
        io.stderr(`${[error.message, "使える話者:", ...formatSpeakers(error.speakers)].join("\n")}\n`);
        throw new CliError(error.code, error.message, error.exitCode, { reported: true });
      }
      throw error;
    }
    // 動画の組み立て（docs/spec/video.md）はまだない。音声だけを作って終える。
    out.info("動画の組み立てはまだ実装されていません（音声だけを作りました）");
    return {
      audio: audio.map((slide) => ({ slide: slide.slide, path: slide.wav, duration: slide.duration, cached: slide.cached })),
    };
  },
};

/** `voice.engine` のエンジンを開く。使えるエンジンは検証で `voicevox` に限っている。 */
async function openEngine(voice: Voice, io: Io): Promise<TtsEngine> {
  switch (voice.engine) {
    case "voicevox":
      return createVoicevoxEngine({ url: await resolveVoicevoxUrl(io.env) });
    default:
      throw new CliError("internal-error", `知らないエンジン: ${voice.engine}`, ExitCode.failure);
  }
}
