import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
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
 * 参照音声（`voice.reference`）があるときは、合成の前に `POST /v1/audio/voices` でサーバに登録し、登録した声で読み上げる。
 * 決定の経緯は docs/adr/2026-12-08-irodori-tts-engine.md と docs/adr/2026-12-08-irodori-reference-voice.md。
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
/** 参照音声の登録のタイムアウト。 */
export const IRODORI_REGISTER_TIMEOUT_MS = 60_000;
/** サーバの起動の例。 */
export const IRODORI_SERVER_EXAMPLE = "uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088";

export const IRODORI_HEALTH_PATH = "/health";
export const IRODORI_SPEECH_PATH = "/v1/audio/speech";
export const IRODORI_VOICES_PATH = "/v1/audio/voices";

/** 参照音声の ID の接頭辞。人が手でサーバに置いた声とぶつからないようにする。 */
export const IRODORI_VOICE_ID_PREFIX = "banger2movie-";
/** 参照音声の ID に使う、中身の SHA-256（16進）の先頭の文字数。 */
const VOICE_ID_HASH_LENGTH = 16;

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

/** 手元から読んだ参照音声（docs/spec/tts.md の「参照音声」）。 */
export interface IrodoriReference {
  /** `voice.reference` に書かれたままのパス（知らせる行に使う。サーバには送らない）。 */
  path: string;
  /** ファイルの中身。 */
  bytes: Uint8Array;
  /** 中身の SHA-256（16進の小文字、64 桁）。音声のキーの参照音声の欄。 */
  sha256: string;
  /** 参照音声の ID（`banger2movie-<sha256 の先頭 16 文字>`）。サーバに登録する声の名前。 */
  voiceId: string;
  /** サーバに送るファイル名（`reference<元の拡張子を小文字にしたもの>`）。元のファイル名とフォルダの名前は送らない。 */
  filename: string;
}

/**
 * 参照音声のファイルを1回だけ読み、中身から ID とキーの欄を決める。`voice.reference` がなければ undefined。
 * キーと登録が同じ中身を指すよう、1回の `render` でこの結果を使い回す。
 * 検証のあとでファイルが消えたときは、検証と同じ文言の `invalid-script`。
 */
export async function readIrodoriReference(voice: IrodoriVoice): Promise<IrodoriReference | undefined> {
  if (voice.reference === undefined) return undefined;
  const { path, absolutePath } = voice.reference;
  let bytes: Uint8Array;
  try {
    bytes = await readFile(absolutePath);
  } catch {
    throw new CliError("invalid-script", `voice.reference: ファイルがありません: ${path}`, ExitCode.failure);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    path,
    bytes,
    sha256,
    voiceId: `${IRODORI_VOICE_ID_PREFIX}${sha256.slice(0, VOICE_ID_HASH_LENGTH)}`,
    filename: `reference${extname(absolutePath).toLowerCase()}`,
  };
}

/** 声の設定と、読んだ参照音声が食い違っていないかを確かめる（参照音声を読まずにキーや本文を作らないため）。 */
function assertReferenceRead(voice: IrodoriVoice, reference: IrodoriReference | undefined): void {
  if ((voice.reference === undefined) !== (reference === undefined)) {
    throw new CliError("internal-error", "Irodori-TTS の参照音声が、声の設定と合いません", ExitCode.failure);
  }
}

/**
 * 音声のキーの、台本の前までの値（エンジン・モデル・声の説明・話し方・参照音声の欄・速さ）。
 * 参照音声の欄は、参照音声がなければ `""`（参照音声を使わずに作ってある音声のキーを変えない）、あれば中身の SHA-256。
 * 参照音声があるときの声の説明は `""`（`voice.voiceCaption` は書けない）。
 */
export function irodoriKeyParts(voice: IrodoriVoice, reference?: IrodoriReference): unknown[] {
  assertReferenceRead(voice, reference);
  return [voice.engine, irodoriModel(voice), voice.voiceCaption, voice.styleCaption, reference?.sha256 ?? "", voice.speed];
}

/**
 * `POST /v1/audio/speech` に送る本文。`input` は台本だけ。話し方なしのときは `irodori.style_caption` を入れない。
 * 参照音声がないときは `voice` が `"none"` で、声の説明を `irodori.voice_caption` に入れる。
 * 参照音声があるときは `voice` が参照音声の ID で、`irodori.voice_caption` を入れない（話し方もなければ `irodori` そのものを入れない）。
 */
export function irodoriRequestBody(text: string, voice: IrodoriVoice, reference?: IrodoriReference): unknown {
  assertReferenceRead(voice, reference);
  const irodori = {
    ...(reference === undefined ? { voice_caption: voice.voiceCaption } : {}),
    ...(voice.styleCaption === "" ? {} : { style_caption: voice.styleCaption }),
  };
  return {
    model: irodoriModel(voice),
    input: text,
    voice: reference?.voiceId ?? "none",
    response_format: "wav",
    speed: voice.speed,
    ...(Object.keys(irodori).length === 0 ? {} : { irodori }),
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
  /** 参照音声の登録のタイムアウト。 */
  registerTimeoutMs?: number;
  /** 手元から読んだ参照音声。`voice.reference` がなければ省く。 */
  reference?: IrodoriReference | undefined;
  /** 再試行の知らせと、参照音声の知らせる行を出す。 */
  stderr(text: string): void;
}

export interface IrodoriEngine extends TtsEngine {
  /** サーバにつながるかを `GET /health` で確かめる。本文は読まず、2xx ならよい。 */
  health(): Promise<void>;
  /**
   * 参照音声を `POST /v1/audio/voices` でサーバに登録する。参照音声がなければ何もしない。
   * 要求の直前に、知らせる行を1行だけ出す（再試行しても1行）。置き換え（`PUT`）・削除（`DELETE`）はしない。
   */
  registerReference(): Promise<void>;
}

/**
 * Irodori-TTS のエンジンを開く。サーバにつながるかを、合成を頼む前に1回だけ確かめ、
 * 参照音声（`context.reference`）があれば、続けて1回だけサーバに登録する。
 */
export async function openIrodoriEngine(voice: IrodoriVoice, context: EngineContext): Promise<TtsEngine> {
  assertReferenceRead(voice, context.reference);
  const engine = createIrodoriEngine({
    url: await resolveIrodoriUrl(context.env),
    msPerSecond: retryMsPerSecond(context.env, IRODORI_RETRY_WAIT_MS_ENV),
    reference: context.reference,
    stderr: context.stderr,
  });
  await engine.health();
  await engine.registerReference();
  return engine;
}

export function createIrodoriEngine(options: IrodoriOptions): IrodoriEngine {
  const { url, reference } = options;
  const msPerSecond = options.msPerSecond ?? DEFAULT_MS_PER_SECOND;
  const timeoutMs = options.timeoutMs ?? IRODORI_SYNTHESIS_TIMEOUT_MS;
  const healthTimeoutMs = options.healthTimeoutMs ?? IRODORI_HEALTH_TIMEOUT_MS;
  const registerTimeoutMs = options.registerTimeoutMs ?? IRODORI_REGISTER_TIMEOUT_MS;

  /** 1回の要求。応答の状態コードと本文のバイト列を返す。 */
  async function attempt(path: string, init: RequestInit, timeout: number): Promise<IrodoriResponse> {
    try {
      const response = await fetch(`${url}${path}`, { ...init, method: "POST", signal: AbortSignal.timeout(timeout) });
      return { status: response.status, ok: response.ok, bytes: new Uint8Array(await response.arrayBuffer()) };
    } catch {
      // 接続を拒まれた・名前を解決できない・タイムアウトした（URL が正しくないときも含む）。
      throw ttsUnavailable(url);
    }
  }

  /**
   * 503 の再試行を含めて要求し、成功した応答の本文を返す。
   * @param send 1回の要求
   * @param failed 再試行しない誤りの応答と、再試行を使い切った 503 から、誤りを作る
   */
  async function request(send: () => Promise<IrodoriResponse>, failed: (response: IrodoriResponse) => CliError): Promise<Uint8Array> {
    for (let retry = 0; ; retry += 1) {
      const result = await send();
      if (result.ok) return result.bytes;
      const wait = result.status === RETRY_STATUS ? RETRY_WAITS[retry] : undefined;
      if (wait === undefined) throw failed(result);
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
    async registerReference(): Promise<void> {
      if (reference === undefined) return;
      options.stderr(`参照音声を使います: ${reference.path}。本人の許可がある声だけを使ってください\n`);
      const file = new Blob([reference.bytes]);
      await request(() => {
        // 本文の部分は voice_id と file の2つだけ。
        const form = new FormData();
        form.append("voice_id", reference.voiceId);
        form.append("file", file, reference.filename);
        return attempt(IRODORI_VOICES_PATH, { body: form }, registerTimeoutMs).then(alreadyRegisteredIsOk);
      }, registerFailure);
    },
    async synthesize(text: string, voice: Voice, slide: number): Promise<Speech> {
      if (voice.engine !== "irodori") throw new CliError("internal-error", `Irodori-TTS で読めない声の設定: ${voice.engine}`, ExitCode.failure);
      const body = JSON.stringify(irodoriRequestBody(text, voice, reference));
      const wav = await request(
        () => attempt(IRODORI_SPEECH_PATH, { headers: { "content-type": "application/json" }, body }, timeoutMs),
        synthesisFailure,
      );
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

/** 応答の状態コードと本文のバイト列。 */
interface IrodoriResponse {
  status: number;
  ok: boolean;
  bytes: Uint8Array;
}

/** 合成の要求の、再試行しない誤りの応答と、再試行を使い切った 503。 */
function synthesisFailure({ status, bytes }: IrodoriResponse): CliError {
  if (status === 401 || status === 403) return authRequired(status);
  // 再試行を使い切った 503 は、本文の説明を入れない。
  const detail = status === RETRY_STATUS ? undefined : errorDetail(bytes);
  return ttsFailed(`Irodori-TTS のサーバが誤りを返しました（HTTP ${status}${detail === undefined ? "" : `: ${detail}`}）`);
}

/** 登録の `POST` に、同じ ID の声がすでにあるときにサーバが返す状態コード。 */
const ALREADY_REGISTERED_STATUS = 409;

/**
 * 登録の 409（同じ ID の声がすでにある）を成功として扱う。ID は中身の SHA-256 から決まるので、
 * 同じ ID があるのは、同じ中身が前の `render` で登録されているとき（docs/adr/2026-12-08-irodori-reference-voice.md）。
 */
function alreadyRegisteredIsOk(response: IrodoriResponse): IrodoriResponse {
  return response.status === ALREADY_REGISTERED_STATUS ? { ...response, ok: true } : response;
}

/** 参照音声の登録の、再試行しない誤りの応答と、再試行を使い切った 503。本文は読まない。 */
function registerFailure({ status }: IrodoriResponse): CliError {
  if (status === 401 || status === 403) return authRequired(status);
  return ttsFailed(`参照音声をサーバに登録できませんでした（HTTP ${status}）`);
}

function authRequired(status: number): CliError {
  return ttsFailed(`Irodori-TTS のサーバが認証を求めています（HTTP ${status}）。IRODORI_API_KEY を設定せずにサーバを起動してください`);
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
