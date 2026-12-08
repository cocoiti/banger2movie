import { setTimeout as sleep } from "node:timers/promises";
import { configPath, readConfig } from "../config.js";
import { CliError, ExitCode } from "../errors.js";
import type { GeminiVoice, Voice } from "../script.js";
import { SpeakerNotFoundError, type EngineContext, type Speaker, type Speech, type TtsEngine } from "./engine.js";
import { pcmToWav, wavDuration } from "./wav.js";

/**
 * Google の Gemini API の音声生成（docs/spec/tts.md の「Gemini」）。
 * 依存を足さずに組み込みの fetch で REST の Interactions API（`POST /v1beta/interactions`）を呼ぶ。
 */

export const GEMINI_API_KEY_ENV = "GEMINI_API_KEY";
export const GEMINI_API_URL_ENV = "BANGER2MOVIE_GEMINI_API_URL";
export const GEMINI_RETRY_WAIT_MS_ENV = "BANGER2MOVIE_GEMINI_RETRY_WAIT_MS";
export const GEMINI_DEFAULT_ORIGIN = "https://generativelanguage.googleapis.com";
/** 既定のモデル（docs/adr/2026-12-08-gemini-speech-metadata-style.md に確かめた日と出典）。 */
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
/** 500・503 の再試行の前の待ち（秒）。 */
const RETRY_WAITS = [2, 4, 8] as const;
/** 500・503 の1回の待ちと、待ちの合計の上限（秒）。 */
const RETRY_WAIT_LIMIT = 60;
/** 429 で、待ちの指定がない・読めない・0 以下のときの待ち（秒）。 */
const RATE_LIMIT_DEFAULT_WAIT = 60;
/** 429 の待ちに足す秒。 */
const RATE_LIMIT_MARGIN = 1;
/** 429 の1回の待ちの上限（秒。足したあとの値で比べる）。超えるときは待たずに止める。 */
const RATE_LIMIT_WAIT_LIMIT = 65;
/** 話し方を台本と分けて送る形の版。話し方が空でないときだけ音声のキーに入れる。 */
export const GEMINI_STYLE_KEY_VERSION = "speech-metadata-v1";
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

/**
 * 音声のキーの、台本の前までの値（エンジン・モデル・声の名前・指示・速さ）。話し方が空でないときだけ、最後に送る形の版を足す。
 * 話し方が空のときの並びは変えない（指示なし・速さ 1.0 で作ってある音声を作り直さないため）。
 */
export async function geminiKeyParts(voice: GeminiVoice, env: NodeJS.ProcessEnv): Promise<unknown[]> {
  const parts: unknown[] = [voice.engine, await resolveGeminiModel(voice, env), voice.speaker, voice.instruction, voice.speed];
  if (geminiStyle(voice) !== "") parts.push(GEMINI_STYLE_KEY_VERSION);
  return parts;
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

/**
 * 話し方（`annotations[0].style` に入れる文字列）。指示（`voice.instruction`。空白だけは指示なし）と速さの句（`1.0` のときはなし）を、
 * あるものだけ `. ` でつなぐ。どちらもなければ空。台本には混ぜない（API は `text` をそのまま読み上げる）。
 */
export function geminiStyle(voice: GeminiVoice): string {
  const parts: string[] = [];
  if (voice.instruction.trim() !== "") parts.push(voice.instruction);
  if (voice.speed !== 1) parts.push(`Speak at about ${voice.speed}x the normal speed`);
  return parts.join(". ");
}

/** Interactions API に送る本文。話し方が空のときは `annotations` を付けない。 */
export function geminiRequestBody(text: string, voice: GeminiVoice, model: string): unknown {
  const style = geminiStyle(voice);
  return {
    model,
    input: [
      {
        type: "user_input",
        content: [{ type: "text", text, ...(style === "" ? {} : { annotations: [{ type: "speech_metadata", style }] }) }],
      },
    ],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice: voice.speaker }] },
  };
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
  /** 今の時刻（日の上限で、再開できる時刻を出すのに使う）。省けば手元の時計。 */
  now?: () => Date;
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
  const now = options.now ?? (() => new Date());
  const endpoint = `${origin}/v1beta/interactions`;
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
    // 500・503 の待ちの合計。429 の待ちは足さない。
    let waited = 0;
    for (let retry = 0; ; retry += 1) {
      const result = await attempt(body);
      if (result.kind === "ok") return result.body;
      if (!RETRY_STATUSES.has(result.status)) throw failure(result.status, result.body);
      if (retry >= GEMINI_MAX_RETRIES) throw exhausted(result.status);
      const hint = result.retryAfter ?? retryDelaySeconds(result.body);
      const count = `（${retry + 1}/${GEMINI_MAX_RETRIES}）`;
      let wait: number;
      if (result.status === 429) {
        // 1 分あたりの要求数の上限は待って続ける。日の上限（quotaId に PerDay、または長い待ち）は待たずに止める。
        const delay = hint !== undefined && hint > 0 ? Math.ceil(hint) : undefined;
        const daily = dailyQuota(result.body);
        wait = (delay ?? RATE_LIMIT_DEFAULT_WAIT) + RATE_LIMIT_MARGIN;
        if (daily !== undefined || wait > RATE_LIMIT_WAIT_LIMIT) throw dailyLimit(delay, daily?.value);
        options.stderr(`Gemini の 1 分あたりの要求数の上限に達しました。${wait}秒待って続けます${count}\n`);
      } else {
        wait = Math.min(hint ?? (RETRY_WAITS[retry] as number), RETRY_WAIT_LIMIT);
        if (waited + wait > RETRY_WAIT_LIMIT) throw exhausted(result.status);
        waited += wait;
        options.stderr(`Gemini が混み合っています。${wait}秒待って再試行します${count}\n`);
      }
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

  /** 日の上限で、待たずに止めたときの誤り。`delay` は再開できるまでの秒、`value` は 1 日の回数（どちらも読めなければ undefined）。 */
  function dailyLimit(delay: number | undefined, value: string | undefined): CliError {
    const count = value === undefined ? "" : `（1 日 ${value} 回）`;
    const resume = delay === undefined ? "明日（太平洋時間の 0 時）" : localMinute(new Date(now().getTime() + delay * 1000));
    return new CliError(
      "tts-quota-exceeded",
      `今日の Gemini の無料枠${count}を使い切りました。${resume} 以降にもう一度実行してください。作り終えたスライドの音声は残るので、次は続きから作れます（HTTP 429）`,
      ExitCode.failure,
    );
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
      const response = await request(JSON.stringify(geminiRequestBody(text, voice, model)));
      const wav = readAudio(response, slide);
      const duration = wavDuration(wav);
      if (duration === undefined) throw noAudio(slide, responseStatus(response));
      return { wav, duration };
    },
    async speakers(): Promise<Speaker[]> {
      return geminiSpeakers();
    },
  };
}

/**
 * 応答から音声を読み、WAV にする。`steps[]` の `model_output` の `content[]` の音声のうち最後のものを使う。
 * 先頭が `RIFF` ならそのまま、ほかは PCM（16 bit・1チャンネル）として `mime_type` の `rate`（なければ 24000）でヘッダーを付ける。
 * 音声がなければ `tts-failed`。
 */
export function readAudio(body: unknown, slide: number): Uint8Array {
  const steps = isRecord(body) && Array.isArray(body.steps) ? (body.steps as unknown[]) : [];
  const audio = steps
    .filter(isRecord)
    .filter((step) => step.type === "model_output")
    .flatMap((step) => (Array.isArray(step.content) ? (step.content as unknown[]) : []))
    .filter(isRecord)
    .filter((content) => content.type === "audio")
    .at(-1);
  const status = responseStatus(body);
  if (audio === undefined || typeof audio.data !== "string") throw noAudio(slide, status);
  const bytes = decodeBase64(audio.data);
  if (bytes === undefined || bytes.length === 0) throw noAudio(slide, status);
  if (Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF") return bytes;
  const mimeType = typeof audio.mime_type === "string" ? audio.mime_type.toLowerCase() : "";
  const rate = /(?:^|;)\s*rate=(\d+)/.exec(mimeType)?.[1];
  const sampleRate = rate !== undefined && Number(rate) > 0 && Number.isSafeInteger(Number(rate)) ? Number(rate) : GEMINI_DEFAULT_SAMPLE_RATE;
  return pcmToWav(bytes, sampleRate);
}

function noAudio(slide: number, reason: string): CliError {
  return ttsFailed(`Gemini から音声が返りませんでした（スライド ${slide}、finishReason: ${reason}）`);
}

/** 誤りの文言に入れる、応答の最上位の `status`。文字列でなければ `なし`。 */
function responseStatus(body: unknown): string {
  return isRecord(body) && typeof body.status === "string" ? body.status : "なし";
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

/** 本文の `error.details` の `google.rpc.RetryInfo` の `retryDelay`（`^\d+(\.\d+)?s$` の形だけ。例 `30s`）の秒。 */
function retryDelaySeconds(body: unknown): number | undefined {
  for (const detail of errorDetails(body)) {
    if (detail["@type"] !== "type.googleapis.com/google.rpc.RetryInfo" || typeof detail.retryDelay !== "string") continue;
    const match = /^(\d+(?:\.\d+)?)s$/.exec(detail.retryDelay);
    if (match !== null) return Number(match[1]);
  }
  return undefined;
}

/**
 * 本文の `error.details` の `google.rpc.QuotaFailure` の `violations[]` のうち、`quotaId` に `PerDay` を含む最初のもの。
 * `value` は `quotaValue`（数字だけの文字列か正の整数のときだけ）。日の上限でなければ undefined。
 */
function dailyQuota(body: unknown): { value: string | undefined } | undefined {
  for (const detail of errorDetails(body)) {
    if (detail["@type"] !== "type.googleapis.com/google.rpc.QuotaFailure" || !Array.isArray(detail.violations)) continue;
    for (const violation of (detail.violations as unknown[]).filter(isRecord)) {
      if (typeof violation.quotaId !== "string" || !violation.quotaId.includes("PerDay")) continue;
      const raw = violation.quotaValue;
      const value = typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? String(raw) : typeof raw === "string" && /^\d+$/.test(raw) ? raw : undefined;
      return { value };
    }
  }
  return undefined;
}

/** 手元の時刻の `YYYY-MM-DD HH:MM`。秒は分に切り上げる（書いた時刻には再開できるように）。 */
function localMinute(date: Date): string {
  const MINUTE = 60_000;
  const rounded = new Date(Math.ceil(date.getTime() / MINUTE) * MINUTE);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${rounded.getFullYear()}-${pad(rounded.getMonth() + 1)}-${pad(rounded.getDate())} ${pad(rounded.getHours())}:${pad(rounded.getMinutes())}`;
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
