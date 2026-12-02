import { CliError, ExitCode } from "../errors.js";
import { createVoicevoxEngine, resolveVoicevoxUrl } from "./voicevox.js";
import type { Script } from "../script.js";

/**
 * 読み上げのエンジンの共通の形（docs/spec/tts.md の「用語」の「エンジン」）。
 * エンジンの名前（`voice.engine`）から実装を選ぶ。
 */

export type Voice = Script["voice"];

/** 合成した音声。 */
export interface Speech {
  /** WAV のバイト列。 */
  wav: Uint8Array;
  /** 長さ（秒、小数3桁まで）。 */
  duration: number;
}

/** 話者とそのスタイルの名前。 */
export interface Speaker {
  name: string;
  styles: string[];
}

export interface TtsEngine {
  /** 台本を声の設定で読み上げる。 */
  synthesize(text: string, voice: Voice): Promise<Speech>;
  /** 話者とスタイルの一覧。 */
  speakers(): Promise<Speaker[]>;
  /** 説明欄に入れるクレジットの文言。 */
  credit(voice: Voice): string;
}

/** 話者とスタイルが一覧にないときの誤り。`speakers` は使える話者の一覧。 */
export class SpeakerNotFoundError extends CliError {
  readonly speakers: Speaker[];

  constructor(voice: Voice, speakers: Speaker[]) {
    super("speaker-not-found", `話者が見つかりません: ${voice.speaker}（${voice.style}）`, ExitCode.failure);
    this.name = "SpeakerNotFoundError";
    this.speakers = speakers;
  }
}

/** 使える話者を1話者1行、`<話者の名前>（<スタイルの名前>、…）` の形にする。 */
export function formatSpeakers(speakers: readonly Speaker[]): string[] {
  return speakers.map((speaker) => `${speaker.name}（${speaker.styles.join("、")}）`);
}

/** エンジンの名前から実装を選ぶ表（今は voicevox だけ）。 */
const ENGINES: Record<string, (env: NodeJS.ProcessEnv) => Promise<TtsEngine>> = {
  voicevox: async (env) => createVoicevoxEngine({ url: await resolveVoicevoxUrl(env) }),
};

/** `voice.engine` のエンジンを開く。 */
export async function openEngine(voice: Voice, env: NodeJS.ProcessEnv): Promise<TtsEngine> {
  const open = ENGINES[voice.engine];
  if (open === undefined) throw new CliError("internal-error", `知らないエンジン: ${voice.engine}`, ExitCode.failure);
  return open(env);
}
