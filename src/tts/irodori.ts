import { setTimeout as sleep } from "node:timers/promises";
import { configPath, readConfig } from "../config.js";
import { CliError, ExitCode } from "../errors.js";
import type { IrodoriVoice, Voice } from "../script.js";
import type { EngineContext, Speaker, Speech, TtsEngine } from "./engine.js";
import { DEFAULT_MS_PER_SECOND, retryMsPerSecond } from "./retry.js";
import { wavDuration } from "./wav.js";

/**
 * 使う人が手元で動かす Irodori-TTS のサーバ（docs/spec/tts.md の「Irodori-TTS」）。
 * 公式の OpenAI 互換サーバ（Aratako/Irodori-TTS-Server）の `POST /v1/audio/speech` を、依存を足さずに組み込みの fetch で呼ぶ。
 * API キーは扱わない（環境変数からも設定からも読まず、`Authorization` のヘッダーも付けない）。
 * 決定の経緯は docs/adr/2026-12-08-irodori-tts-engine.md。
 */

export const IRODORI_URL_ENV = "IRODORI_URL";
export const IRODORI_RETRY_WAIT_MS_ENV = "BANGER2MOVIE_IRODORI_RETRY_WAIT_MS";
export const IRODORI_DEFAULT_URL = "http://127.0.0.1:8088";
/** サーバに渡すモデルの名前の既定。モデルの実体はサーバの起動のしかたで決まる。 */
export const IRODORI_DEFAULT_MODEL = "irodori-tts";
export const IRODORI_CREDIT = "読み上げ: Irodori-TTS";
/** 合成の要求のタイムアウト（初回のモデルの読み込みと、サーバの側の待ちを含む）。 */
export const IRODORI_SYNTHESIS_TIMEOUT_MS = 600_000;
/** `/health` のタイムアウト。 */
export const IRODORI_HEALTH_TIMEOUT_MS = 30_000;
/** サーバの起動の例。 */
export const IRODORI_SERVER_EXAMPLE = "uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088";

export const IRODORI_HEALTH_PATH = "/health";
export const IRODORI_SPEECH_PATH = "/v1/audio/speech";

/** 再試行する HTTP の状態コード（サーバがモデルを読み込み中か、合成の順番を待つ時間を過ぎた）。 */
const RETRY_STATUS = 503;
/** 再試行の前の待ち（秒）。この数が再試行の回数の上限（最初と合わせて最大 4 回の要求）。`Retry-After` は読まない。 */
const RETRY_WAITS = [5, 10, 20] as const;
/** 誤りの文言に入れる、サーバの説明の長さの上限（コードポイントで数える）。 */
const DETAIL_MAX_LENGTH = 200;

/**
 * サーバの URL。環境変数 `IRODORI_URL` が空でなければそれ、なければ設定の `irodoriUrl`、
 * どちらもなければ既定の URL。末尾の `/` は除く。設定ファイルは環境変数が空のときだけ読む。
 */
export async function resolveIrodoriUrl(env: NodeJS.ProcessEnv): Promise<string> {
  const fromEnv = env[IRODORI_URL_ENV];
  const url =
    fromEnv !== undefined && fromEnv !== "" ? fromEnv : ((await readConfig(configPath(env))).irodoriUrl ?? IRODORI_DEFAULT_URL);
  return url.replace(/\/+$/, "");
}

/** サーバに渡すモデルの名前。`voice.model`、なければ既定（設定の `geminiModel` は使わない）。 */
export function irodoriModel(voice: IrodoriVoice): string {
  return voice.model ?? IRODORI_DEFAULT_MODEL;
}

/**
 * 音声のキーの、台本の前までの値（エンジン・モデル・声の説明・話し方・参照音声の欄・速さ）。
 * 参照音声の欄は常に `""`（参照音声を使えるようにしたときに、作ってある音声のキーを変えないための欄）。
 */
export function irodoriKeyParts(voice: IrodoriVoice): unknown[] {
  return [voice.engine, irodoriModel(voice), voice.voiceCaption, voice.styleCaption, "", voice.speed];
}

/**
 * `POST /v1/audio/speech` に送る本文。`input` は台本だけ。`voice` は常に `"none"`（参照音声なし）。
 * 話し方なしのときは `irodori.style_caption` を入れない。
 */
export function irodoriRequestBody(text: string, voice: IrodoriVoice): unknown {
  return {
    model: irodoriModel(voice),
    input: text,
    voice: "none",
    response_format: "wav",
    speed: voice.speed,
    irodori: { voice_caption: voice.voiceCaption, ...(voice.styleCaption === "" ? {} : { style_caption: voice.styleCaption }) },
  };
}

export interface IrodoriOptions {
  /** サーバの URL（末尾の `/` を除いたもの）。 */
  url: string;
  /** 「1 秒に当たるミリ秒」。 */
  msPerSecond?: number;
  /** 合成の要求のタイムアウト。 */
  timeoutMs?: number;
  /** `/health` のタイムアウト。 */
  healthTimeoutMs?: number;
  /** 再試行の知らせを出す。 */
  stderr(text: string): void;
}

export interface IrodoriEngine extends TtsEngine {
  /** サーバにつながるかを `GET /health` で確かめる。本文は読まず、2xx ならよい。 */
  health(): Promise<void>;
}

/**
 * Irodori-TTS のエンジンを開く。サーバにつながるかを、合成を頼む前に1回だけ確かめる。
 */
export async function openIrodoriEngine(_voice: IrodoriVoice, context: EngineContext): Promise<TtsEngine> {
  const engine = createIrodoriEngine({
    url: await resolveIrodoriUrl(context.env),
    msPerSecond: retryMsPerSecond(context.env, IRODORI_RETRY_WAIT_MS_ENV),
    stderr: context.stderr,
  });
  await engine.health();
  return engine;
}

export function createIrodoriEngine(options: IrodoriOptions): IrodoriEngine {
  const { url } = options;
  const msPerSecond = options.msPerSecond ?? DEFAULT_MS_PER_SECOND;
  const timeoutMs = options.timeoutMs ?? IRODORI_SYNTHESIS_TIMEOUT_MS;
  const healthTimeoutMs = options.healthTimeoutMs ?? IRODORI_HEALTH_TIMEOUT_MS;

  /** 1回の合成の要求。応答の状態コードと本文のバイト列を返す。 */
  async function attempt(body: string): Promise<{ status: number; ok: boolean; bytes: Uint8Array }> {
    try {
      const response = await fetch(`${url}${IRODORI_SPEECH_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { status: response.status, ok: response.ok, bytes: new Uint8Array(await response.arrayBuffer()) };
    } catch {
      // 接続を拒まれた・名前を解決できない・タイムアウトした（URL が正しくないときも含む）。
      throw ttsUnavailable(url);
    }
  }

  /** 503 の再試行を含めて要求し、成功した応答の本文を返す。 */
  async function request(body: string): Promise<Uint8Array> {
    for (let retry = 0; ; retry += 1) {
      const result = await attempt(body);
      if (result.ok) return result.bytes;
      if (result.status !== RETRY_STATUS) throw failure(result.status, result.bytes);
      const wait = RETRY_WAITS[retry];
      if (wait === undefined) throw ttsFailed(`Irodori-TTS のサーバが誤りを返しました（HTTP ${result.status}）`);
      options.stderr(
        `Irodori-TTS のサーバがモデルを読み込み中か混み合っています。${wait}秒待って再試行します（${retry + 1}/${RETRY_WAITS.length}）\n`,
      );
      await sleep(wait * msPerSecond);
    }
  }

  return {
    async health(): Promise<void> {
      let response: Response;
      try {
        response = await fetch(`${url}${IRODORI_HEALTH_PATH}`, { signal: AbortSignal.timeout(healthTimeoutMs) });
        // 本文は読まずに捨てる（接続を残さないため）。
        await response.body?.cancel();
      } catch {
        throw ttsUnavailable(url);
      }
      if (!response.ok) throw ttsFailed(`Irodori-TTS のサーバが誤りを返しました（HTTP ${response.status}: GET ${IRODORI_HEALTH_PATH}）`);
    },
    async synthesize(text: string, voice: Voice, slide: number): Promise<Speech> {
      if (voice.engine !== "irodori") throw new CliError("internal-error", `Irodori-TTS で読めない声の設定: ${voice.engine}`, ExitCode.failure);
      const wav = await request(JSON.stringify(irodoriRequestBody(text, voice)));
      // 受け取った WAV は加工しない（サーバが入れた透かしを壊さないため）。
      const duration = startsWithRiff(wav) ? wavDuration(wav) : undefined;
      if (duration === undefined) throw ttsFailed(`Irodori-TTS から WAV が返りませんでした（スライド ${slide}）`);
      return { wav, duration };
    },
    async speakers(): Promise<Speaker[]> {
      return [];
    },
  };
}

function startsWithRiff(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF";
}

/** 再試行しない誤りの応答。 */
function failure(status: number, bytes: Uint8Array): CliError {
  if (status === 401 || status === 403) {
    return ttsFailed(`Irodori-TTS のサーバが認証を求めています（HTTP ${status}）。IRODORI_API_KEY を設定せずにサーバを起動してください`);
  }
  const detail = errorDetail(bytes);
  return ttsFailed(`Irodori-TTS のサーバが誤りを返しました（HTTP ${status}${detail === undefined ? "" : `: ${detail}`}）`);
}

/**
 * 誤りの応答の説明。JSON の最上位の `detail` か `error.message` が空でない文字列のとき、その先頭 200 文字（コードポイント）。
 * JSON でない・文字列でない（例 `detail` が配列）ときは undefined。
 */
function errorDetail(bytes: Uint8Array): string | undefined {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
  if (!isRecord(body)) return undefined;
  const candidates = [body.detail, isRecord(body.error) ? body.error.message : undefined];
  const text = candidates.find((value): value is string => typeof value === "string" && value !== "");
  return text === undefined ? undefined : [...text].slice(0, DETAIL_MAX_LENGTH).join("");
}

function ttsUnavailable(url: string): CliError {
  return new CliError(
    "tts-unavailable",
    `Irodori-TTS のサーバが起動していません。サーバを起動してから、もう一度実行してください（接続先: ${url}）。起動の例: ${IRODORI_SERVER_EXAMPLE}`,
    ExitCode.failure,
  );
}

function ttsFailed(message: string): CliError {
  return new CliError("tts-failed", message, ExitCode.failure);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
