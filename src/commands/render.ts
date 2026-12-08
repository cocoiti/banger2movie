import { join, relative } from "node:path";
import { CliError, ExitCode } from "../errors.js";
import { writeFileAtomic } from "../files.js";
import { loadScript } from "../script.js";
import { resolveTarget } from "../target.js";
import { buildAudio, type SlideAudio } from "../tts/audio.js";
import {
  engineCredit,
  formatSpeakers,
  openEngine,
  readVoiceReference,
  restVoiceKeyParts,
  SpeakerNotFoundError,
  voiceKeyParts,
  type TtsEngine,
} from "../tts/engine.js";
import { GEMINI_API_KEY_ENV } from "../tts/gemini.js";
import { IRODORI_DEFAULT_URL, IRODORI_URL_ENV } from "../tts/irodori.js";
import { buildVideo, roundDuration, videoSlides } from "../video/assemble.js";
import { DESCRIPTION_FILE, descriptionText } from "../video/description.js";
import { FFMPEG_PATH_ENV, resolveFfmpeg } from "../video/ffmpeg.js";
import type { Command } from "./types.js";
import { assertNoScriptErrors, missingNarrationMessage } from "./validate.js";

export const renderCommand: Command = {
  name: "render",
  summary: "音声と動画を作る",
  usage: ["render <target> [--json]"],
  optionHelp: [
    "<target>  作業フォルダか script.yaml のパス",
    "VOICEVOX の接続先は環境変数 VOICEVOX_URL、なければ設定の voicevoxUrl（既定 http://127.0.0.1:50021）",
    `Irodori-TTS（voice.engine: irodori）の接続先は環境変数 ${IRODORI_URL_ENV}、なければ設定の irodoriUrl（既定 ${IRODORI_DEFAULT_URL}）`,
    `Gemini（voice.engine: gemini）の API キーは環境変数 ${GEMINI_API_KEY_ENV} だけから読む。モデルは voice.model、なければ設定の geminiModel`,
    `ffmpeg は環境変数 ${FFMPEG_PATH_ENV}、なければ PATH の ffmpeg を使う`,
  ],
  options: {},
  arity: { min: 1, max: 1 },
  stopsOnSignal: true,
  async run({ positionals, out, io, signal }) {
    const { scriptPath, workDir } = await resolveTarget(positionals[0] as string);
    const { script, missingNarration } = assertNoScriptErrors(await loadScript(scriptPath), out);
    if (missingNarration.length > 0) {
      throw new CliError("narration-missing", missingNarrationMessage(missingNarration), ExitCode.failure);
    }
    const ffmpeg = await resolveFfmpeg(io.env);

    // 参照音声は1回だけ読み、音声のキーとサーバへの登録に同じ中身を使う。
    const reference = await readVoiceReference(script.voice);
    // エンジンは合成が要るスライドがあるときだけ開く（Gemini の API キーも、Irodori-TTS のサーバにつながるかも、そのときだけ確かめ、参照音声もそのときだけ登録する）。
    let audio: SlideAudio[];
    try {
      audio = await buildAudio({
        workDir,
        script,
        voiceKey: await voiceKeyParts(script.voice, io.env, reference),
        restVoiceKey: restVoiceKeyParts(script.voice),
        openEngine: (): Promise<TtsEngine> => openEngine(script.voice, { env: io.env, stderr: (text) => io.stderr(text), reference }),
        signal,
        onSlide: (slide) => {
          const path = relative(workDir, slide.wav);
          out.info(slide.cached ? `作ってある音声を使います: ${path}` : `音声を作りました: ${path}（${slide.duration} 秒）`);
        },
      });
    } catch (error) {
      if (error instanceof SpeakerNotFoundError) {
        // 使える話者は --json のときも人の目に触れるよう標準エラーに出す。
        io.stderr(`${[error.message, error.heading, ...formatSpeakers(error.speakers)].join("\n")}\n`);
        throw new CliError(error.code, error.message, error.exitCode, { reported: true });
      }
      throw error;
    }
    const credit = engineCredit(script.voice);

    const slides = videoSlides(script, audio);
    out.info("動画を組み立てています");
    const video = await buildVideo({ ffmpeg, workDir, video: script.video, slides, signal });
    // 動画を置き換えたあとに書く。組み立てに失敗したとき・シグナルで止められたときは前の description.txt に触らない。
    // 動画を置き換えたあとは中止を見ずに書き終える（video.mp4 と description.txt を食い違わせない）。
    const description = join(workDir, DESCRIPTION_FILE);
    await writeFileAtomic(description, descriptionText(script.source, credit));

    const duration = roundDuration(slides);
    out.info(`動画を作りました: ${video}（${duration.toFixed(1)} 秒）`);
    out.info(`説明欄の文章: ${description}`);
    out.info("動画を確かめてから YouTube Studio で上げてください");
    return { video, description, duration, slides: slides.length };
  },
};
