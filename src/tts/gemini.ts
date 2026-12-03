import { setTimeout as sleep } from "node:timers/promises";
import { configPath, readConfig } from "../config.js";
import { CliError, ExitCode } from "../errors.js";
import type { GeminiVoice, Voice } from "../script.js";
import { SpeakerNotFoundError, type EngineContext, type Speaker, type Speech, type TtsEngine } from "./engine.js";
import { pcmToWav, wavDuration } from "./wav.js";

/**
 * Google の Gemini API の音声生成（docs/spec/tts.md の「Gemini」）。
 * 依存を足さずに組み込みの fetch で REST の generateContent を呼ぶ。
 */

export const GEMINI_API_KEY_ENV = "GEMINI_API_KEY";
export const GEMINI_API_URL_ENV = "BANGER2MOVIE_GEMINI_API_URL";
export const GEMINI_RETRY_WAIT_MS_ENV = "BANGER2MOVIE_GEMINI_RETRY_WAIT_MS";
export const GEMINI_DEFAULT_ORIGIN = "https://generativelanguage.googleapis.com";
/** 既定のモデル（docs/adr/2026-12-03-gemini-tts-engine.md に確かめた日と出典）。 */
export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash-tts";
export const GEMINI_CREDIT = "読み上げ: Google Gemini TTS";
/** 要求ごとのタイムアウト。 */
export const GEMINI_TIMEOUT_MS = 120_000;
/** PCM のサンプリング周波数が分からないときの値。 */
export const GEMINI_DEFAULT_SAMPLE_RATE = 24_000;

/** 再試行する HTTP の状態コード。 */
const RETRY_STATUSES = new Set([429, 500, 503]);
/** 再試行の回数の上限（最初と合わせて最大 4 回の要求）。 */
export const GEMINI_MAX_RETRIES = 3;
/** 再試行の前の待ち（秒）。 */
const RETRY_WAITS = [2, 4, 8] as const;
/** 1回の待ちと、待ちの合計の上限（秒）。 */
const RETRY_WAIT_LIMIT = 60;
const DEFAULT_MS_PER_SECOND = 1000;

/**
 * 使える声の名前。Google の公式の文書（Gemini API の音声生成の「Voice options」）の一覧を固定の表として持つ。
 * 大文字と小文字を区別する。
 */
export const GEMINI_VOICES = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
  "Algieba",
  "Despina",
  "Erinome",
  "Algenib",
  "Rasalgethi",
  "Laomedeia",
  "Achernar",
  "Alnilam",
  "Schedar",
  "Gacrux",
  "Pulcherrima",
  "Achird",
  "Zubenelgenubi",
  "Vindemiatrix",
  "Sadachbia",
  "Sadaltager",
  "Sulafat",
] as const;

/** 使うモデル。`voice.model` → 設定の `geminiModel` → 既定の順に最初にあるもの。 */
export async function resolveGeminiModel(voice: GeminiVoice, env: NodeJS.ProcessEnv): Promise<string> {
  return voice.model ?? (await readConfig(configPath(env))).geminiModel ?? GEMINI_DEFAULT_MODEL;
}

/** 音声のキーの、台本の前までの値（エンジン・モデル・声の名前・指示・速さ）。 */
export async function geminiKeyParts(voice: GeminiVoice, env: NodeJS.ProcessEnv): Promise<unknown[]> {
  return [voice.engine, await resolveGeminiModel(voice, env), voice.speaker, voice.instruction, voice.speed];
}

/** 呼び先の origin。環境変数が空でなければそれ（末尾の `/` は除く）、なければ既定。 */
export function resolveGeminiOrigin(env: NodeJS.ProcessEnv): string {
  const fromEnv = env[GEMINI_API_URL_ENV];
  return fromEnv !== undefined && fromEnv !== "" ? fromEnv.replace(/\/+$/, "") : GEMINI_DEFAULT_ORIGIN;
}

/** 「1 秒に当たるミリ秒」。環境変数が正の整数ならそれ、なければ 1000。 */
export function retryMsPerSecond(env: NodeJS.ProcessEnv): number {
  const value = env[GEMINI_RETRY_WAIT_MS_ENV];
  if (value === undefined || !/^\d+$/.test(value)) return DEFAULT_MS_PER_SECOND;
  const ms = Number(value);
  return Number.isSafeInteger(ms) && ms > 0 ? ms : DEFAULT_MS_PER_SECOND;
}

/** 送る文。指示（`voice.instruction` と速さの指定を `. ` でつないだもの）があれば `<指示>: <台本>`。 */
export function geminiPrompt(text: string, voice: GeminiVoice): string {
  const instructions: string[] = [];
  if (voice.instruction.trim() !== "") instructions.push(voice.instruction);
  if (voice.speed !== 1) instructions.push(`Speak at about ${voice.speed}x the normal speed`);
  return instructions.length === 0 ? text : `${instructions.join(". ")}: ${text}`;
}

export function apiKeyMissing(): CliError {
  return new CliError(
    "gemini-api-key-missing",
    `Gemini の API キーがありません。環境変数 ${GEMINI_API_KEY_ENV} に設定してから、もう一度実行してください`,
    ExitCode.failure,
  );
}

export interface GeminiOptions {
  /** 呼び先の origin（末尾の `/` を除いたもの）。 */
  origin: string;
  model: string;
  /** 前後の空白を除いた、空でない API キー。 */
  apiKey: string;
  /** 「1 秒に当たるミリ秒」。 */
  msPerSecond?: number;
  timeoutMs?: number;
  /** 再試行の知らせを出す。 */
  stderr(text: string): void;
}

/**
 * Gemini のエンジンを開く。API キー、続けて声の名前を、API に要求する前に確かめる。
 */
export async function openGeminiEngine(voice: GeminiVoice, context: EngineContext): Promise<TtsEngine> {
  const apiKey = (context.env[GEMINI_API_KEY_ENV] ?? "").trim();
  if (apiKey === "") throw apiKeyMissing();
  if (!isGeminiVoice(voice.speaker)) throw new SpeakerNotFoundError(voice, geminiSpeakers());
  return createGeminiEngine({
    origin: resolveGeminiOrigin(context.env),
    model: await resolveGeminiModel(voice, context.env),
    apiKey,
    msPerSecond: retryMsPerSecond(context.env),
    stderr: context.stderr,
  });
}

function isGeminiVoice(name: string): boolean {
  return (GEMINI_VOICES as readonly string[]).includes(name);
}

function geminiSpeakers(): Speaker[] {
  return GEMINI_VOICES.map((name) => ({ name, styles: [] }));
}

/** 1回の要求の結果。 */
type Attempt = { kind: "ok"; body: unknown } | { kind: "error"; status: number; retryAfter: number | undefined; body: unknown };

export function createGeminiEngine(options: GeminiOptions): TtsEngine {
  const { origin, model, apiKey } = options;
  const msPerSecond = options.msPerSecond ?? DEFAULT_MS_PER_SECOND;
  const timeoutMs = options.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const endpoint = `${origin}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  /** 外に出す文言からキーの値を伏せる。 */
  const redact = (text: string): string => text.replaceAll(apiKey, "***");

  async function attempt(body: string): Promise<Attempt> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await response.text();
    } catch {
      // 接続を拒まれた・名前を解決できない・タイムアウトした（URL が正しくないときも含む）。
      throw new CliError(
        "tts-unavailable",
        redact(`Gemini につながりません。ネットワークを確かめてから、もう一度実行してください（接続先: ${origin}）`),
        ExitCode.failure,
      );
    }
    const parsed = parseJson(text);
    if (response.ok) return { kind: "ok", body: parsed };
    return { kind: "error", status: response.status, retryAfter: retryAfterSeconds(response.headers.get("retry-after")), body: parsed };
  }

  /** 再試行を含めて要求し、成功した応答の本文を返す。 */
  async function request(body: string): Promise<unknown> {
    let waited = 0;
    for (let retry = 0; ; retry += 1) {
      const result = await attempt(body);
      if (result.kind === "ok") return result.body;
      if (!RETRY_STATUSES.has(result.status)) throw failure(result.status, result.body);
      if (retry >= GEMINI_MAX_RETRIES) throw exhausted(result.status);
      const wait = Math.min(result.retryAfter ?? retryDelaySeconds(result.body) ?? (RETRY_WAITS[retry] as number), RETRY_WAIT_LIMIT);
      if (waited + wait > RETRY_WAIT_LIMIT) throw exhausted(result.status);
      waited += wait;
      options.stderr(`Gemini が混み合っています。${wait}秒待って再試行します（${retry + 1}/${GEMINI_MAX_RETRIES}）\n`);
      await sleep(wait * msPerSecond);
    }
  }

  /** 再試行しない誤りの応答。 */
  function failure(status: number, body: unknown): CliError {
    if (status === 401 || status === 403 || (status === 400 && errorReasons(body).includes("API_KEY_INVALID"))) {
      return ttsFailed(`Gemini の API キーが使えません（HTTP ${status}）。キーを確かめてください`);
    }
    if (status === 404) return ttsFailed(redact(`モデルが見つかりません: ${model}。voice.model か config set geminiModel で変えてください`));
    const message = errorMessage(body);
    return ttsFailed(redact(`Gemini が誤りを返しました（HTTP ${status}${message === undefined ? "" : `: ${message}`}）`));
  }

  /** 再試行をやめたときの誤り。 */
  function exhausted(status: number): CliError {
    if (status === 429) {
      return new CliError(
        "tts-quota-exceeded",
        "Gemini の割り当て（クォータ）を超えました。しばらく待つか、Google AI Studio で利用の枠を確かめてください（HTTP 429）",
        ExitCode.failure,
      );
    }
    return ttsFailed(`Gemini が誤りを返しました（HTTP ${status}）`);
  }

  return {
    async synthesize(text: string, voice: Voice, slide: number): Promise<Speech> {
      if (voice.engine !== "gemini") throw new CliError("internal-error", `Gemini で読めない声の設定: ${voice.engine}`, ExitCode.failure);
      const body = JSON.stringify({
        contents: [{ parts: [{ text: geminiPrompt(text, voice) }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.speaker } } },
        },
      });
      const wav = readAudio(await request(body), slide);
      const duration = wavDuration(wav);
      if (duration === undefined) throw noAudio(slide, finishReason(undefined));
      return { wav, duration };
    },
    async speakers(): Promise<Speaker[]> {
      return geminiSpeakers();
    },
  };
}

/**
 * 応答から音声を読み、WAV にする。`inlineData` の `mimeType` が WAV ならそのまま、ほかは PCM（16 bit・1チャンネル）として
 * `rate`（なければ 24000）でヘッダーを付ける。音声がなければ `tts-failed`。
 */
export function readAudio(body: unknown, slide: number): Uint8Array {
  const candidate = isRecord(body) && Array.isArray(body.candidates) ? (body.candidates[0] as unknown) : undefined;
  const content = isRecord(candidate) ? candidate.content : undefined;
  const parts = isRecord(content) && Array.isArray(content.parts) ? (content.parts as unknown[]) : [];
  const inline = parts.map((part) => (isRecord(part) ? part.inlineData : undefined)).find(isRecord);
  const reason = finishReason(candidate);
  if (inline === undefined || typeof inline.data !== "string") throw noAudio(slide, reason);
  const bytes = decodeBase64(inline.data);
  if (bytes === undefined || bytes.length === 0) throw noAudio(slide, reason);
  const mimeType = typeof inline.mimeType === "string" ? inline.mimeType.toLowerCase() : "";
  if (/^audio\/(x-)?wav\b/.test(mimeType)) return bytes;
  const rate = /(?:^|;)\s*rate=(\d+)/.exec(mimeType)?.[1];
  const sampleRate = rate !== undefined && Number(rate) > 0 && Number.isSafeInteger(Number(rate)) ? Number(rate) : GEMINI_DEFAULT_SAMPLE_RATE;
  return pcmToWav(bytes, sampleRate);
}

function noAudio(slide: number, reason: string): CliError {
  return ttsFailed(`Gemini から音声が返りませんでした（スライド ${slide}、finishReason: ${reason}）`);
}

function finishReason(candidate: unknown): string {
  return isRecord(candidate) && typeof candidate.finishReason === "string" && candidate.finishReason !== "" ? candidate.finishReason : "なし";
}

/** 標準の base64 として読む。読めなければ undefined。 */
function decodeBase64(data: string): Uint8Array | undefined {
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return undefined;
  return new Uint8Array(Buffer.from(data, "base64"));
}

/** `Retry-After` の整数の秒。日時の形などは使わない。 */
function retryAfterSeconds(header: string | null): number | undefined {
  if (header === null || !/^\d+$/.test(header.trim())) return undefined;
  const seconds = Number(header.trim());
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}

/** 本文の `error.details` の `google.rpc.RetryInfo` の `retryDelay`（例 `30s`）の秒。 */
function retryDelaySeconds(body: unknown): number | undefined {
  for (const detail of errorDetails(body)) {
    if (detail["@type"] !== "type.googleapis.com/google.rpc.RetryInfo" || typeof detail.retryDelay !== "string") continue;
    const match = /^(\d+(?:\.\d+)?)s$/.exec(detail.retryDelay);
    if (match !== null) return Number(match[1]);
  }
  return undefined;
}

function errorDetails(body: unknown): Record<string, unknown>[] {
  const error = isRecord(body) ? body.error : undefined;
  const details = isRecord(error) && Array.isArray(error.details) ? (error.details as unknown[]) : [];
  return details.filter(isRecord);
}

function errorReasons(body: unknown): string[] {
  return errorDetails(body).flatMap((detail) => (typeof detail.reason === "string" ? [detail.reason] : []));
}

function errorMessage(body: unknown): string | undefined {
  const error = isRecord(body) ? body.error : undefined;
  return isRecord(error) && typeof error.message === "string" && error.message !== "" ? error.message : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function ttsFailed(message: string): CliError {
  return new CliError("tts-failed", message, ExitCode.failure);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
