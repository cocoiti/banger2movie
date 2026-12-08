import { createHash } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { CliError, ExitCode } from "../errors.js";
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
  /**
   * 基準のスライド（`skip` でない最初のスライド）の音声を、残りのスライドの声の手本にするときだけ渡す（`restVoiceKeyParts` で作る）。
   * 基準のスライドの WAV の中身から、残りのスライドのキーの、台本の前までの値を決める。
   * 渡したときは、残りのスライドの最初の合成の前に、基準のスライドの WAV をエンジンに1回だけ登録する（`TtsEngine.useBaseAudio`）。
   */
  restVoiceKey?: ((baseWav: Uint8Array) => readonly unknown[]) | undefined;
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
 * `restVoiceKey` があり、`skip` でないスライドが2つ以上のときは、基準のスライドの音声ができてから残りのスライドのキーを決め、
 * 残りのスライドに合成が要るものがあれば、その最初の合成の前に基準のスライドの WAV をエンジンに登録する
 * （docs/spec/tts.md の「1 枚目の音声を参照音声にする」）。
 * @returns `skip` でないスライドの音声（`script.yaml` の順）
 */
export async function buildAudio(options: BuildAudioOptions): Promise<SlideAudio[]> {
  const { workDir, script, signal, restVoiceKey } = options;
  const dir = join(workDir, AUDIO_DIR);
  const targets: { slide: number; narration: string; wav: string; json: string }[] = [];
  for (const [index, slide] of script.slides.entries()) {
    if (slide.skip) continue;
    const number = slideNumber(index + 1);
    targets.push({ slide: index + 1, narration: slide.narration, wav: join(dir, `${number}.wav`), json: join(dir, `${number}.json`) });
  }

  let engine: TtsEngine | undefined;
  let voiceKey = options.voiceKey;
  /** まだエンジンに登録していない基準のスライドの WAV。残りのスライドの最初の合成の前に登録して、undefined に戻す。 */
  let unregisteredBase: Uint8Array | undefined;
  const results: SlideAudio[] = [];
  try {
    for (const [position, target] of targets.entries()) {
      signal?.throwIfAborted();
      const key = audioKey(voiceKey, target.narration);
      const cached = await cachedDuration(target.wav, target.json, key);
      let audio: SlideAudio;
      let made: Uint8Array | undefined;
      if (cached !== undefined) {
        audio = { slide: target.slide, wav: target.wav, duration: cached, cached: true };
      } else {
        engine ??= await untilStopped(options.openEngine(), signal);
        if (unregisteredBase !== undefined) {
          await untilStopped(useBaseAudio(engine, unregisteredBase), signal);
          unregisteredBase = undefined;
        }
        const speech = await untilStopped(engine.synthesize(target.narration, script.voice, target.slide), signal);
        // ここから先は中止を見ない（3つの書き込みはすぐ終わり、書きかけを残さない）。
        // 古い .json を先に消してから .wav を置き換える。途中で失敗しても、.json があれば対の .wav は書き終わっている。
        await rm(target.json, { force: true });
        await writeFileAtomic(target.wav, speech.wav);
        await writeFileAtomic(target.json, `${JSON.stringify({ key, duration: speech.duration })}\n`);
        audio = { slide: target.slide, wav: target.wav, duration: speech.duration, cached: false };
        made = speech.wav;
      }
      results.push(audio);
      options.onSlide?.(audio);
      // 基準のスライドの音声（キャッシュのもの、または今作ったもの）から、残りのスライドのキーを決める。残りのスライドがなければ何もしない。
      if (restVoiceKey !== undefined && position === 0 && targets.length > 1) {
        unregisteredBase = made ?? (await readFile(target.wav));
        voiceKey = restVoiceKey(unregisteredBase);
      }
    }
  } finally {
    await engine?.close?.();
  }
  return results;
}

/** 基準のスライドの WAV をエンジンに登録する。登録の口のないエンジンに頼むのは、呼び出し側の誤り。 */
function useBaseAudio(engine: TtsEngine, wav: Uint8Array): Promise<void> {
  if (engine.useBaseAudio === undefined) {
    throw new CliError("internal-error", "基準のスライドの音声を登録できないエンジンです", ExitCode.failure);
  }
  return engine.useBaseAudio(wav);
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
