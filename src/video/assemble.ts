import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Script } from "../script.js";
import { slideNumber, type SlideAudio } from "../tts/audio.js";
import { runFfmpeg } from "./ffmpeg.js";

/**
 * スライドの画像と音声から動画を組み立てる（docs/spec/video.md の「動画」）。
 * スライドごとに映像と音声の区間を一時フォルダに作り、concat でつないで作業フォルダの一時ファイルに書き、
 * 成功したら `video.mp4` に置き換える。
 */

export const VIDEO_FILE = "video.mp4";
export const VIDEO_TMP_FILE = ".video.tmp.mp4";
export const AUDIO_SAMPLE_RATE = 44100;
export const AUDIO_BITRATE = "128k";

/** 動画に入れる1枚のスライド。 */
export interface VideoSlide {
  /** 画像の絶対パス。 */
  image: string;
  /** 音声（`.wav`）の絶対パス。 */
  wav: string;
  /** スライドの長さ（音声の長さ ＋ `pause`、秒）。 */
  duration: number;
}

export interface BuildVideoOptions {
  ffmpeg: string;
  workDir: string;
  video: Script["video"];
  slides: readonly VideoSlide[];
  /** 中止になったら、ffmpeg を止め、失敗したときと同じ後始末をして、中止の理由で失敗する。 */
  signal?: AbortSignal | undefined;
}

/** 動画に入れるスライド（`skip` でない音声の順）と、それぞれの長さ。 */
export function videoSlides(script: Script, audio: readonly SlideAudio[]): VideoSlide[] {
  return audio.map((slideAudio) => {
    const slide = script.slides[slideAudio.slide - 1];
    if (slide === undefined) throw new Error(`スライド ${slideAudio.slide} が script.yaml にありません`);
    return { image: slide.imagePath, wav: slideAudio.wav, duration: slideAudio.duration + slide.pause };
  });
}

/** 動画の長さ（スライドの長さの合計）を小数1桁に丸めたもの。 */
export function roundDuration(slides: readonly VideoSlide[]): number {
  const total = slides.reduce((sum, slide) => sum + slide.duration, 0);
  return Math.round(total * 10) / 10;
}

/**
 * スライドごとのフレームの数。始まりと終わりの時刻をそれぞれフレームに丸めて差を取るので、
 * 丸めの誤差がたまらず、合計は全体の長さを丸めたものになる。どのスライドも少なくとも1フレーム映す。
 */
export function slideFrames(durations: readonly number[], fps: number): number[] {
  const frames: number[] = [];
  let end = 0;
  let endFrame = 0;
  for (const duration of durations) {
    end += duration;
    const count = Math.max(1, Math.round(end * fps) - endFrame);
    frames.push(count);
    endFrame += count;
  }
  return frames;
}

/** 1枚のスライドの映像の区間（`<番号>.mp4`）と音声の区間（`<番号>.wav`）を作る ffmpeg の引数。 */
export function segmentArgs(slide: VideoSlide, video: Script["video"], frames: number, name: string): string[] {
  const { width, height, fps } = video;
  const duration = slide.duration.toFixed(3);
  const filter = [
    `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p[v]`,
    `[1:a]aresample=${AUDIO_SAMPLE_RATE},aformat=sample_fmts=s16:channel_layouts=stereo,` +
      `apad=whole_dur=${duration},atrim=end=${duration}[a]`,
  ].join(";");
  return [
    ...COMMON_ARGS,
    // パスの `%` を連番の指定と読まないよう、画像は1つのファイルとして読む。
    ...["-f", "image2", "-pattern_type", "none", "-loop", "1", "-framerate", String(fps), "-i", slide.image],
    ...["-i", slide.wav],
    ...["-filter_complex", filter],
    ...["-map", "[v]", "-frames:v", String(frames), "-r", String(fps)],
    ...["-c:v", "libx264", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-an", `${name}.mp4`],
    ...["-map", "[a]", "-c:a", "pcm_s16le", `${name}.wav`],
  ];
}

/** 区間をつないで `output` に書く ffmpeg の引数。 */
export function concatArgs(output: string): string[] {
  return [
    ...COMMON_ARGS,
    ...["-f", "concat", "-i", "video.txt"],
    ...["-f", "concat", "-i", "audio.txt"],
    ...["-map", "0:v", "-map", "1:a", "-c:v", "copy"],
    ...["-c:a", "aac", "-b:a", AUDIO_BITRATE, "-ar", String(AUDIO_SAMPLE_RATE), "-ac", "2"],
    ...["-movflags", "+faststart", "-f", "mp4", output],
  ];
}

const COMMON_ARGS = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"];

/**
 * 動画を組み立てて作業フォルダの `video.mp4` に置き換える。
 * 失敗したとき・`signal` で中止になったときは一時ファイルを消し、前の `video.mp4` を変えない。途中の区間は一時フォルダに置き、終わったら消す。
 * @returns `video.mp4` の絶対パス
 */
export async function buildVideo(options: BuildVideoOptions): Promise<string> {
  const { ffmpeg, workDir, video, slides, signal } = options;
  signal?.throwIfAborted();
  const output = join(workDir, VIDEO_FILE);
  const tmpOutput = join(workDir, VIDEO_TMP_FILE);
  const segments = await mkdtemp(join(tmpdir(), "banger2movie-video-"));
  try {
    const frames = slideFrames(
      slides.map((slide) => slide.duration),
      video.fps,
    );
    const names: string[] = [];
    for (const [index, slide] of slides.entries()) {
      const name = slideNumber(index + 1);
      await runFfmpeg(ffmpeg, segmentArgs(slide, video, frames[index] as number, name), { cwd: segments, signal });
      names.push(name);
    }
    await writeFile(join(segments, "video.txt"), names.map((name) => `file '${name}.mp4'\n`).join(""));
    await writeFile(join(segments, "audio.txt"), names.map((name) => `file '${name}.wav'\n`).join(""));
    await runFfmpeg(ffmpeg, concatArgs(tmpOutput), { cwd: segments, signal });
    // 置き換える直前に中止になっていたら、前の video.mp4 を変えない。
    signal?.throwIfAborted();
    await rename(tmpOutput, output);
  } catch (error) {
    await rm(tmpOutput, { force: true });
    throw error;
  } finally {
    await rm(segments, { recursive: true, force: true });
  }
  return output;
}
