import { configPath, readConfig } from "../config.js";
import { CliError, ExitCode } from "../errors.js";
import type { Voice, VoicevoxVoice } from "../script.js";
import { SpeakerNotFoundError, type Speaker, type Speech, type TtsEngine } from "./engine.js";
import { wavDuration } from "./wav.js";

/**
 * VOICEVOX エンジンの HTTP API（docs/spec/tts.md の「VOICEVOX」）。
 */

export const VOICEVOX_URL_ENV = "VOICEVOX_URL";
export const VOICEVOX_DEFAULT_URL = "http://127.0.0.1:50021";
/** 要求ごとのタイムアウト。 */
export const VOICEVOX_TIMEOUT_MS = 120_000;
/** VOICEVOX の起動の例（arm64 と amd64 の両方に対応するタグ）。 */
export const VOICEVOX_DOCKER_EXAMPLE = "docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest";

/**
 * エンジンの URL。環境変数 `VOICEVOX_URL` が空でなければそれ、なければ設定の `voicevoxUrl`、
 * どちらもなければ既定の URL。末尾の `/` は除く。設定ファイルは環境変数が空のときだけ読む。
 */
export async function resolveVoicevoxUrl(env: NodeJS.ProcessEnv): Promise<string> {
  const fromEnv = env[VOICEVOX_URL_ENV];
  const url =
    fromEnv !== undefined && fromEnv !== ""
      ? fromEnv
      : ((await readConfig(configPath(env))).voicevoxUrl ?? VOICEVOX_DEFAULT_URL);
  return url.replace(/\/+$/, "");
}

export interface VoicevoxOptions {
  /** エンジンの URL（末尾の `/` を除いたもの）。 */
  url: string;
  timeoutMs?: number;
}

interface VoicevoxSpeaker {
  name: string;
  styles: { name: string; id: number }[];
}

/**
 * VOICEVOX のエンジンを作る。話者の一覧は最初に要るときに1回だけ取る。
 */
export function createVoicevoxEngine(options: VoicevoxOptions): TtsEngine {
  const { url } = options;
  const timeoutMs = options.timeoutMs ?? VOICEVOX_TIMEOUT_MS;
  let speakerList: Promise<VoicevoxSpeaker[]> | undefined;

  async function request(method: "GET" | "POST", path: string, body?: unknown): Promise<Uint8Array> {
    let response: Response;
    let bytes: Uint8Array;
    try {
      response = await fetch(`${url}${path}`, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      // 接続を拒まれた・名前を解決できない・タイムアウトした（URL が正しくないときも含む）。
      throw ttsUnavailable(url);
    }
    if (!response.ok) {
      throw ttsFailed(`VOICEVOX が誤りを返しました（HTTP ${response.status}: ${method} ${path.split("?")[0]}）`);
    }
    return bytes;
  }

  async function requestJson(method: "GET" | "POST", path: string, what: string): Promise<unknown> {
    const bytes = await request(method, path);
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw ttsFailed(`VOICEVOX から受け取った${what}が JSON として読めません`);
    }
  }

  function loadSpeakers(): Promise<VoicevoxSpeaker[]> {
    speakerList ??= requestJson("GET", "/speakers", "話者の一覧").then((data) => {
      const speakers = parseSpeakers(data);
      if (speakers === undefined) throw ttsFailed("VOICEVOX から受け取った話者の一覧が読めません");
      return speakers;
    });
    return speakerList;
  }

  async function styleId(voice: VoicevoxVoice): Promise<number> {
    const speakers = await loadSpeakers();
    for (const speaker of speakers) {
      if (speaker.name !== voice.speaker) continue;
      const style = speaker.styles.find((candidate) => candidate.name === voice.style);
      if (style !== undefined) return style.id;
    }
    throw new SpeakerNotFoundError(voice, speakers.map(toSpeaker));
  }

  return {
    async synthesize(text: string, voice: Voice): Promise<Speech> {
      if (voice.engine !== "voicevox") throw new CliError("internal-error", `VOICEVOX で読めない声の設定: ${voice.engine}`, ExitCode.failure);
      const id = await styleId(voice);
      const queryParams = new URLSearchParams({ text, speaker: String(id) });
      const query = await requestJson("POST", `/audio_query?${queryParams.toString()}`, "合成の設定");
      if (typeof query !== "object" || query === null || Array.isArray(query)) {
        throw ttsFailed("VOICEVOX から受け取った合成の設定が読めません");
      }
      const wav = await request("POST", `/synthesis?${new URLSearchParams({ speaker: String(id) }).toString()}`, {
        ...query,
        speedScale: voice.speed,
      });
      const duration = wavDuration(wav);
      if (duration === undefined) throw ttsFailed("VOICEVOX から受け取った音声が WAV として読めません");
      return { wav, duration };
    },
    async speakers(): Promise<Speaker[]> {
      return (await loadSpeakers()).map(toSpeaker);
    },
  };
}

/** クレジットの文言（例 `VOICEVOX:ずんだもん`）。 */
export function voicevoxCredit(voice: VoicevoxVoice): string {
  return `VOICEVOX:${voice.speaker}`;
}

export function ttsUnavailable(url: string): CliError {
  return new CliError(
    "tts-unavailable",
    `VOICEVOX が起動していません。VOICEVOX を起動してから、もう一度実行してください（接続先: ${url}）。起動の例: ${VOICEVOX_DOCKER_EXAMPLE}`,
    ExitCode.failure,
  );
}

function ttsFailed(message: string): CliError {
  return new CliError("tts-failed", message, ExitCode.failure);
}

/** `GET /speakers` の中身を読む。形が違えば undefined。 */
function parseSpeakers(data: unknown): VoicevoxSpeaker[] | undefined {
  if (!Array.isArray(data)) return undefined;
  const speakers: VoicevoxSpeaker[] = [];
  for (const item of data) {
    if (!isRecord(item) || typeof item.name !== "string" || !Array.isArray(item.styles)) return undefined;
    const styles: VoicevoxSpeaker["styles"] = [];
    for (const style of item.styles) {
      if (!isRecord(style) || typeof style.name !== "string" || typeof style.id !== "number") return undefined;
      styles.push({ name: style.name, id: style.id });
    }
    speakers.push({ name: item.name, styles });
  }
  return speakers;
}

function toSpeaker(speaker: VoicevoxSpeaker): Speaker {
  return { name: speaker.name, styles: speaker.styles.map((style) => style.name) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
