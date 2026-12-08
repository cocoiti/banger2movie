import { createHash } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../files.js";
import type { Script } from "../script.js";
import { untilStopped } from "../stop.js";
import type { TtsEngine } from "./engine.js";

/**
 * スライドごとの音声とそのキャッシュ（docs/spec/tts.md の「音声のキャッシュ」）。
 */

export const AUDIO_DIR = "audio";

/** 1枚のスライドの音声。 */
export interface SlideAudio {
  /** スライドの番号（1から）。 */
  slide: number;
  /** `.wav` の絶対パス。 */
  wav: string;
  /** 長さ（秒、小数3桁まで）。 */
  duration: number;
  /** 作ってあった音声を使ったか。 */
  cached: boolean;
}

export interface BuildAudioOptions {
  workDir: string;
  script: Script;
  /** 音声のキーの、台本の前までの値（`voiceKeyParts` で作る）。 */
  voiceKey: readonly unknown[];
  /** エンジンを開く。合成が要るスライドがあるときだけ、1回だけ呼ぶ。開いたエンジンは、成功しても失敗しても、終わる前に閉じる。 */
  openEngine: () => Promise<TtsEngine>;
  /** 1枚の音声ができるたびに呼ぶ。 */
  onSlide?: (audio: SlideAudio) => void;
  /**
   * 中止になったら、エンジンの応答を待たずに中止の理由で失敗する。合成の途中だったスライドのファイルには触らない。
   * 待つのをやめた要求は止めない（プロセスを終えるのは呼び出し側）。
   */
  signal?: AbortSignal | undefined;
}

/** ファイル名に使う3桁の番号（例 `001`）。 */
export function slideNumber(slide: number): string {
  return String(slide).padStart(3, "0");
}

/**
 * 音声のキー。声の設定の値（`voiceKey`。先頭はエンジンの名前）に台本を続けた配列の JSON の SHA-256（16進）。
 */
export function audioKey(voiceKey: readonly unknown[], narration: string): string {
  const json = JSON.stringify([...voiceKey, narration]);
  return createHash("sha256").update(json).digest("hex");
}

/**
 * `skip` でないスライドの音声をそろえる。キーが同じ音声はそのまま使い、ほかはエンジンで作り直す。
 * 合成が要るスライドが1つもなければエンジンを開かない。
 * @returns `skip` でないスライドの音声（`script.yaml` の順）
 */
export async function buildAudio(options: BuildAudioOptions): Promise<SlideAudio[]> {
  const { workDir, script, signal } = options;
  const dir = join(workDir, AUDIO_DIR);
  const plans: { slide: number; narration: string; key: string; wav: string; json: string; cached?: number }[] = [];
  for (const [index, slide] of script.slides.entries()) {
    if (slide.skip) continue;
    const number = slideNumber(index + 1);
    const key = audioKey(options.voiceKey, slide.narration);
    const wav = join(dir, `${number}.wav`);
    const json = join(dir, `${number}.json`);
    plans.push({ slide: index + 1, narration: slide.narration, key, wav, json, cached: await cachedDuration(wav, json, key) });
  }

  let engine: TtsEngine | undefined;
  const results: SlideAudio[] = [];
  try {
    for (const plan of plans) {
      signal?.throwIfAborted();
      let audio: SlideAudio;
      if (plan.cached !== undefined) {
        audio = { slide: plan.slide, wav: plan.wav, duration: plan.cached, cached: true };
      } else {
        engine ??= await untilStopped(options.openEngine(), signal);
        const speech = await untilStopped(engine.synthesize(plan.narration, script.voice, plan.slide), signal);
        // ここから先は中止を見ない（3つの書き込みはすぐ終わり、書きかけを残さない）。
        // 古い .json を先に消してから .wav を置き換える。途中で失敗しても、.json があれば対の .wav は書き終わっている。
        await rm(plan.json, { force: true });
        await writeFileAtomic(plan.wav, speech.wav);
        await writeFileAtomic(plan.json, `${JSON.stringify({ key: plan.key, duration: speech.duration })}\n`);
        audio = { slide: plan.slide, wav: plan.wav, duration: speech.duration, cached: false };
      }
      results.push(audio);
      options.onSlide?.(audio);
    }
  } finally {
    await engine?.close?.();
  }
  return results;
}

/** キーが同じ `.json` と `.wav` があれば、その音声の長さ。なければ undefined。 */
async function cachedDuration(wav: string, json: string, key: string): Promise<number | undefined> {
  let info: unknown;
  try {
    info = JSON.parse(await readFile(json, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof info !== "object" || info === null) return undefined;
  const { key: cachedKey, duration } = info as Record<string, unknown>;
  if (cachedKey !== key || typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) return undefined;
  try {
    return (await stat(wav)).isFile() ? duration : undefined;
  } catch {
    return undefined;
  }
}
