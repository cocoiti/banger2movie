import { CliError, ExitCode } from "../errors.js";
import type { GeminiVoice, Voice, VoicevoxVoice } from "../script.js";
import { GEMINI_CREDIT, geminiKeyParts, openGeminiEngine } from "./gemini.js";
import {
  IRODORI_CREDIT,
  irodoriBaseSample,
  irodoriKeyParts,
  openIrodoriEngine,
  readIrodoriReference,
  type IrodoriReference,
} from "./irodori.js";
import { createVoicevoxEngine, resolveVoicevoxUrl, voicevoxCredit } from "./voicevox.js";

/**
 * 読み上げのエンジンの共通の形（docs/spec/tts.md の「用語」の「エンジン」）。
 * エンジンの名前（`voice.engine`）から実装を選ぶ。
 */

export type { Voice };

/** 合成した音声。 */
export interface Speech {
  /** WAV のバイト列。 */
  wav: Uint8Array;
  /** 長さ（秒、小数3桁まで）。 */
  duration: number;
}

/** 話者とそのスタイルの名前（Gemini では声の名前で、スタイルは空）。Irodori-TTS には一覧がない。 */
export interface Speaker {
  name: string;
  styles: string[];
}

export interface TtsEngine {
  /** 台本を声の設定で読み上げる。`slide` はスライドの番号（1から。誤りの文言に使う）。 */
  synthesize(text: string, voice: Voice, slide: number): Promise<Speech>;
  /** 話者とスタイルの一覧。 */
  speakers(): Promise<Speaker[]>;
  /**
   * 基準のスライドの音声（WAV のバイト列）をエンジンに登録し、このあとの合成をその声で行う
   * （基準のスライドの音声を声の手本にできるエンジンだけが持つ。Irodori-TTS）。
   */
  useBaseAudio?(wav: Uint8Array): Promise<void>;
  /** エンジンへの接続を閉じる（つないだままの接続を持つエンジンだけが持つ。Irodori-TTS）。使い終えたら1回だけ呼ぶ。 */
  close?(): Promise<void>;
}

/** エンジンを開くときに使う外との口。 */
export interface EngineContext {
  env: NodeJS.ProcessEnv;
  /** 人に向けた文章（再試行の知らせなど）を標準エラーに出す。`--json` のときも出す。 */
  stderr(text: string): void;
  /** `readVoiceReference` で読んだ参照音声（Irodori-TTS で `voice.reference` があるときだけ）。 */
  reference?: IrodoriReference | undefined;
}

/** 話者（Gemini では声の名前）が使えないときの誤り。`speakers` は使えるものの一覧。 */
export class SpeakerNotFoundError extends CliError {
  readonly speakers: Speaker[];
  /** 一覧の前に出す見出し。 */
  readonly heading: string;

  constructor(voice: VoicevoxVoice | GeminiVoice, speakers: Speaker[]) {
    const message =
      voice.engine === "voicevox"
        ? `話者が見つかりません: ${voice.speaker}（${voice.style}）`
        : `声の名前が見つかりません: ${voice.speaker}`;
    super("speaker-not-found", message, ExitCode.failure);
    this.name = "SpeakerNotFoundError";
    this.speakers = speakers;
    this.heading = voice.engine === "voicevox" ? "使える話者:" : "使える声の名前:";
  }
}

/** 使えるものを1行に1つ、`<話者の名前>（<スタイルの名前>、…）`（スタイルがなければ名前だけ）の形にする。 */
export function formatSpeakers(speakers: readonly Speaker[]): string[] {
  return speakers.map((speaker) => (speaker.styles.length === 0 ? speaker.name : `${speaker.name}（${speaker.styles.join("、")}）`));
}

/**
 * 声の設定が指す参照音声を、手元のファイルから読む（Irodori-TTS で `voice.reference` があるときだけ。ほかは undefined）。
 * 1回の `render` で1回だけ読み、音声のキー（`voiceKeyParts`）とサーバへの登録（`openEngine`）に同じものを渡す。
 */
export async function readVoiceReference(voice: Voice): Promise<IrodoriReference | undefined> {
  return voice.engine === "irodori" ? readIrodoriReference(voice) : undefined;
}

/**
 * 音声のキー（docs/spec/tts.md の「用語」の「キー」）の、台本の前までの値。既定値と設定を埋めたあとの値で、先頭はエンジンの名前。
 * エンジンにはつながず、API キーも読まない。
 * @param reference `readVoiceReference` で読んだ参照音声
 */
export async function voiceKeyParts(voice: Voice, env: NodeJS.ProcessEnv, reference?: IrodoriReference): Promise<unknown[]> {
  switch (voice.engine) {
    case "gemini":
      return geminiKeyParts(voice, env);
    case "irodori":
      return irodoriKeyParts(voice, reference);
    case "voicevox":
      // voicevox のキーの並びは変えない（作ってある音声を作り直さないため）。
      return [voice.engine, voice.speaker, voice.style, voice.speed];
  }
}

/**
 * 基準のスライドの音声を残りのスライドの声の手本にするとき（Irodori-TTS で `voice.firstSlideAsReference` が `true`）だけ、
 * 基準のスライドの WAV の中身から残りのスライドのキー（台本の前までの値）を決める関数を返す。ほかは undefined。
 */
export function restVoiceKeyParts(voice: Voice): ((baseWav: Uint8Array) => unknown[]) | undefined {
  if (voice.engine !== "irodori" || !voice.firstSlideAsReference) return undefined;
  return (baseWav) => irodoriKeyParts(voice, irodoriBaseSample(baseWav));
}

/** 説明欄に入れるクレジットの文言。エンジンを開かずに決まる。 */
export function engineCredit(voice: Voice): string {
  switch (voice.engine) {
    case "gemini":
      return GEMINI_CREDIT;
    case "irodori":
      return IRODORI_CREDIT;
    case "voicevox":
      return voicevoxCredit(voice);
  }
}

/**
 * `voice.engine` のエンジンを開く。VOICEVOX は開くだけではつながない。
 * Gemini は開くときに API キーと声の名前を確かめる（どちらも API に要求する前）。
 * Irodori-TTS は開くときに、サーバにつながるかを `GET /health` で1回だけ確かめ、参照音声があれば続けて1回だけ登録する
 * （基準のスライドの音声は、ここでは登録しない。音声を作る途中で `useBaseAudio` で登録する）。
 */
export async function openEngine(voice: Voice, context: EngineContext): Promise<TtsEngine> {
  switch (voice.engine) {
    case "voicevox":
      return createVoicevoxEngine({ url: await resolveVoicevoxUrl(context.env) });
    case "gemini":
      return openGeminiEngine(voice, context);
    case "irodori":
      return openIrodoriEngine(voice, context);
    default:
      throw new CliError("internal-error", `知らないエンジン: ${(voice as { engine: string }).engine}`, ExitCode.failure);
  }
}
