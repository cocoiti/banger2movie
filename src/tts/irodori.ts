import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Agent, FormData, fetch, type RequestInit, type Response } from "undici";
import { configPath, readConfig } from "../config.js";
import { CliError, ExitCode } from "../errors.js";
import type { IrodoriVoice, Voice } from "../script.js";
import { timeoutMsFrom } from "../timeout.js";
import type { EngineContext, Speaker, Speech, TtsEngine } from "./engine.js";
import { DEFAULT_MS_PER_SECOND, retryMsPerSecond } from "./retry.js";
import { wavDuration } from "./wav.js";

/**
 * 使う人が手元で動かす Irodori-TTS のサーバ（docs/spec/tts.md の「Irodori-TTS」）。
 * 公式の OpenAI 互換サーバ（Aratako/Irodori-TTS-Server）の `POST /v1/audio/speech` を、`undici` の fetch で呼ぶ。
 * 組み込みの fetch は、応答のヘッダーと本文の待ちが 300 秒で切れ、600 秒の合成を待てない。
 * そのため Irodori の要求だけ、待ちを延ばした接続の設定（`Agent`）を通して送る（`FormData` も `undici` のものにそろえる）。
 * API キーは扱わない（環境変数からも設定からも読まず、`Authorization` のヘッダーも付けない）。
 * 参照音声（`voice.reference`）があるときは、合成の前に `POST /v1/audio/voices` でサーバに登録し、登録した声で読み上げる。
 * 合成の要求には、シード（`irodori.seed`）を必ず入れる（1本の動画の中で声をそろえるため）。
 * `voice.firstSlideAsReference` が `true` のとき（省いて `voice.reference` がないときを含む）は、基準のスライドの音声を同じ口で登録し、残りのスライドをその声で読み上げる。
 * 決定の経緯は docs/adr/2026-12-08-irodori-first-slide-reference-default.md と docs/adr/2026-12-08-irodori-reference-voice.md。
 */

export const IRODORI_URL_ENV = "IRODORI_URL";
export const IRODORI_RETRY_WAIT_MS_ENV = "BANGER2MOVIE_IRODORI_RETRY_WAIT_MS";
/** 合成の要求の待ち（ミリ秒）を変える環境変数。`/health` と参照音声の登録の待ちは変えない。 */
export const IRODORI_TIMEOUT_MS_ENV = "BANGER2MOVIE_IRODORI_TIMEOUT_MS";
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

/** `AbortSignal.timeout` で切れたときの誤りの `name`。 */
const TIMEOUT_ERROR_NAME = "TimeoutError";
/** URL として使えないときの `code`。 */
const INVALID_URL_CODE = "ERR_INVALID_URL";

/** 再試行する HTTP の状態コード（サーバがモデルを読み込み中か、合成の順番を待つ時間を過ぎた）。 */
const RETRY_STATUS = 503;
/** 再試行の前の待ち（秒）。この数が再試行の回数の上限（最初と合わせて最大 4 回の要求）。`Retry-After` は読まない。 */
const RETRY_WAITS = [5, 10, 20] as const;
/** 誤りの文言に入れる、サーバの説明の長さの上限（コードポイントで数える）。 */
const DETAIL_MAX_LENGTH = 200;
/** 誤りの文言に入れる、通信が切れた原因の長さの上限（コードポイントで数える）。 */
const REASON_MAX_LENGTH = 100;

/** 通信の層のヘッダーの待ち・本文の待ちで切れたときの `cause.code`。 */
const TIMEOUT_CODES: ReadonlySet<string> = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
/** つながらないときの `cause.code`（接続を拒まれた・名前を解決できない・相手に届かない・接続を始める待ちを過ぎた・URL として使えない）。 */
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  INVALID_URL_CODE,
]);
/** fetch が送る前に拒む URL（禁止のポート・知らないスキーム）の `cause.message`。`code` は付かない。 */
const REJECTED_URL_MESSAGES: ReadonlySet<string> = new Set(["bad port", "unknown scheme"]);

/**
 * 合成の要求の待ち。環境変数 `BANGER2MOVIE_IRODORI_TIMEOUT_MS` が数字だけで 1 以上ならその値、それ以外は 600 000 ミリ秒。
 * 再試行の待ち（`BANGER2MOVIE_IRODORI_RETRY_WAIT_MS`）とは別で、掛け合わせない。
 */
export function irodoriTimeoutMs(env: NodeJS.ProcessEnv): number {
  return timeoutMsFrom(env[IRODORI_TIMEOUT_MS_ENV], IRODORI_SYNTHESIS_TIMEOUT_MS);
}

/** 合成・`/health`・参照音声の登録の待ち（ミリ秒）。 */
export interface IrodoriTimeouts {
  timeoutMs: number;
  healthTimeoutMs: number;
  registerTimeoutMs: number;
}

/**
 * 接続の設定（`Agent`）に渡す値。ヘッダーの待ちと本文の待ちを、要求ごとの待ちのうち最も長いものにする
 * （通信の層の既定の 300 秒に先に切られず、合成の待ちを縮めても `/health` と登録が一緒に縮まないように）。
 * 接続を始めるときの待ち（`connectTimeout`）は指定せず、通信の層の既定のままにする。
 */
export function irodoriAgentOptions(timeouts: IrodoriTimeouts): { headersTimeout: number; bodyTimeout: number } {
  const longest = Math.max(timeouts.timeoutMs, timeouts.healthTimeoutMs, timeouts.registerTimeoutMs);
  return { headersTimeout: longest, bodyTimeout: longest };
}

/** 通信の失敗（HTTP の応答を最後まで受け取れなかったとき）の種類。 */
export type IrodoriFailureKind = "timeout" | "unavailable" | "broken";

/**
 * 通信の失敗を、時間切れ・つながらない・途中で切れた（そのほか）に分ける（docs/spec/tts.md の「誤りと再試行」の表を上から順に当てはめる）。
 * `cause` は1段だけたどる。`cause` が誤りをまとめたもの（`AggregateError`）のときは、中の誤り（`errors`）の `code` も見る。
 */
export function classifyIrodoriFailure(error: unknown): IrodoriFailureKind {
  const cause = isRecord(error) ? error.cause : undefined;
  const causeCode = textField(cause, "code");
  if (textField(error, "name") === TIMEOUT_ERROR_NAME || textField(cause, "name") === TIMEOUT_ERROR_NAME) return "timeout";
  if (causeCode !== undefined && TIMEOUT_CODES.has(causeCode)) return "timeout";

  const inner = isRecord(cause) && Array.isArray(cause.errors) ? (cause.errors as unknown[]).map((each) => textField(each, "code")) : [];
  if ([causeCode, ...inner].some((code) => code !== undefined && UNAVAILABLE_CODES.has(code))) return "unavailable";
  if (textField(error, "code") === INVALID_URL_CODE) return "unavailable";
  if (REJECTED_URL_MESSAGES.has(textField(cause, "message") ?? "")) return "unavailable";
  return "broken";
}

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

/** サーバに登録する声の手本（参照音声のファイル、または基準のスライドの音声）。ID とキーの欄は中身だけで決まる。 */
export interface IrodoriVoiceSample {
  /** 音声の中身。 */
  bytes: Uint8Array;
  /** 中身の SHA-256（16進の小文字、64 桁）。音声のキーの参照音声の欄。 */
  sha256: string;
  /** 参照音声の ID（`banger2movie-<sha256 の先頭 16 文字>`）。サーバに登録する声の名前。 */
  voiceId: string;
  /** サーバに送るファイル名（`reference<拡張子>`）。元のファイル名とフォルダの名前は送らない。 */
  filename: string;
}

/** 手元から読んだ参照音声（docs/spec/tts.md の「参照音声」）。`filename` の拡張子は、元の拡張子を小文字にしたもの。 */
export interface IrodoriReference extends IrodoriVoiceSample {
  /** `voice.reference` に書かれたままのパス（知らせる行に使う。サーバには送らない）。 */
  path: string;
}

/** 音声の中身から、声の手本（ID・キーの欄）を決める。 */
function voiceSample(bytes: Uint8Array, extension: string): IrodoriVoiceSample {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { bytes, sha256, voiceId: `${IRODORI_VOICE_ID_PREFIX}${sha256.slice(0, VOICE_ID_HASH_LENGTH)}`, filename: `reference${extension}` };
}

/**
 * 基準のスライドの `audio/<番号>.wav` の中身を、残りのスライドの声の手本にする（docs/spec/tts.md の「1 枚目の音声を参照音声にする」）。
 * 同じ中身のファイルを `voice.reference` に指したときと同じ ID になる。
 */
export function irodoriBaseSample(wav: Uint8Array): IrodoriVoiceSample {
  return voiceSample(wav, ".wav");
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
  return { path, ...voiceSample(bytes, extname(absolutePath).toLowerCase()) };
}

/**
 * 声の設定と、声の手本が食い違っていないかを確かめる（参照音声を読まずにキーや本文を作らないため）。
 * 手本なしでよいのは `voice.reference` がないとき。手本があってよいのは、`voice.reference` があるときと、
 * `voice.firstSlideAsReference` が `true` のとき（残りのスライド）。
 */
function assertSampleMatches(voice: IrodoriVoice, sample: IrodoriVoiceSample | undefined): void {
  const expected = sample === undefined ? voice.reference === undefined : voice.reference !== undefined || voice.firstSlideAsReference;
  if (!expected) throw new CliError("internal-error", "Irodori-TTS の参照音声が、声の設定と合いません", ExitCode.failure);
}

/**
 * 音声のキーの、台本の前までの値（エンジン・モデル・声の説明・話し方・参照音声の欄・速さ・シード）。
 * 参照音声の欄は、声の手本（`sample`。参照音声、または基準のスライドの音声）がなければ `""`、あれば中身の SHA-256。
 * 声の手本があるときの声の説明は `""`（参照音声では `voice.voiceCaption` は書けず、基準のスライドの音声では残りのスライドに声の説明を送らない）。
 * シードは数のまま入る。シードのない並びで作ってある音声（シードを送らずに合成したもの）は、キーが合わずに作り直す。
 */
export function irodoriKeyParts(voice: IrodoriVoice, sample?: IrodoriVoiceSample): unknown[] {
  assertSampleMatches(voice, sample);
  const voiceCaption = sample === undefined ? voice.voiceCaption : "";
  return [voice.engine, irodoriModel(voice), voiceCaption, voice.styleCaption, sample?.sha256 ?? "", voice.speed, voice.seed];
}

/**
 * `POST /v1/audio/speech` に送る本文。`input` は台本だけ。話し方なしのときは `irodori.style_caption` を入れない。
 * `irodori.seed` は、参照音声と話し方のあり・なしによらず必ず入れる（省くと、サーバが要求ごとに乱数のシードを選び、スライドごとに声が揺れる）。
 * 声の手本（`sample`）がないときは `voice` が `"none"` で、声の説明を `irodori.voice_caption` に入れる。
 * 声の手本があるときは `voice` が参照音声の ID で、`irodori.voice_caption` を入れない。
 */
export function irodoriRequestBody(text: string, voice: IrodoriVoice, sample?: IrodoriVoiceSample): unknown {
  assertSampleMatches(voice, sample);
  const irodori = {
    ...(sample === undefined ? { voice_caption: voice.voiceCaption } : {}),
    ...(voice.styleCaption === "" ? {} : { style_caption: voice.styleCaption }),
    seed: voice.seed,
  };
  return {
    model: irodoriModel(voice),
    input: text,
    voice: sample?.voiceId ?? "none",
    response_format: "wav",
    speed: voice.speed,
    irodori,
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
  /**
   * 基準のスライドの音声を `POST /v1/audio/voices` でサーバに登録し、このあとの合成をその声で行う。
   * 要求の直前に、知らせる行を1行だけ出す（再試行しても1行）。登録に失敗したら、このあとの合成の声は変えない。
   */
  useBaseAudio(wav: Uint8Array): Promise<void>;
  /** サーバへの接続を閉じる。進行中の要求の応答は待たない。 */
  close(): Promise<void>;
}

/**
 * Irodori-TTS のエンジンを開く。サーバにつながるかを、合成を頼む前に1回だけ確かめ、
 * 参照音声（`context.reference`）があれば、続けて1回だけサーバに登録する。
 * 合成の待ちは環境変数から読む。
 * @param timeouts `/health` と参照音声の登録の待ち（省けば既定。環境変数では変えられず、テストで縮めるための口）
 */
export async function openIrodoriEngine(
  voice: IrodoriVoice,
  context: EngineContext,
  timeouts: Pick<IrodoriOptions, "healthTimeoutMs" | "registerTimeoutMs"> = {},
): Promise<TtsEngine> {
  assertSampleMatches(voice, context.reference);
  const engine = createIrodoriEngine({
    url: await resolveIrodoriUrl(context.env),
    msPerSecond: retryMsPerSecond(context.env, IRODORI_RETRY_WAIT_MS_ENV),
    timeoutMs: irodoriTimeoutMs(context.env),
    ...timeouts,
    reference: context.reference,
    stderr: context.stderr,
  });
  try {
    await engine.health();
    await engine.registerReference();
  } catch (error) {
    // 開けなかったエンジンは呼び出し側に渡らないので、ここで接続を閉じる。
    await engine.close();
    throw error;
  }
  return engine;
}

export function createIrodoriEngine(options: IrodoriOptions): IrodoriEngine {
  const { url, reference } = options;
  /** 合成に使う声の手本。参照音声、または登録を終えた基準のスライドの音声。 */
  let sample: IrodoriVoiceSample | undefined = reference;
  const msPerSecond = options.msPerSecond ?? DEFAULT_MS_PER_SECOND;
  const timeoutMs = options.timeoutMs ?? IRODORI_SYNTHESIS_TIMEOUT_MS;
  const healthTimeoutMs = options.healthTimeoutMs ?? IRODORI_HEALTH_TIMEOUT_MS;
  const registerTimeoutMs = options.registerTimeoutMs ?? IRODORI_REGISTER_TIMEOUT_MS;
  // /health・参照音声の登録・合成のどれも、この1つの接続の設定を通して送る。
  const dispatcher = new Agent(irodoriAgentOptions({ timeoutMs, healthTimeoutMs, registerTimeoutMs }));
  const healthTarget: RequestTarget = { label: `${IRODORI_HEALTH_PATH} の応答`, timeoutMs: healthTimeoutMs, extendable: false };
  const registerTarget: RequestTarget = { label: "参照音声の登録", timeoutMs: registerTimeoutMs, extendable: false };

  /**
   * 1回の要求を、要求ごとの待ちで切って送る。通信の失敗（HTTP の応答を最後まで受け取れなかったとき）は、種類に分けた誤りにする。
   * @param read 応答から要るものを読む（本文の読み取りも待ちの中で行う）
   */
  async function send<T>(path: string, init: RequestInit, target: RequestTarget, read: (response: Response) => Promise<T>): Promise<T> {
    try {
      return await read(await fetch(`${url}${path}`, { ...init, dispatcher, signal: AbortSignal.timeout(target.timeoutMs) }));
    } catch (error) {
      throw communicationFailure(error, url, target);
    }
  }

  /** 1回の `POST`。応答の状態コードと本文のバイト列を返す。 */
  function attempt(path: string, init: RequestInit, target: RequestTarget): Promise<IrodoriResponse> {
    return send(path, { ...init, method: "POST" }, target, async (response) => ({
      status: response.status,
      ok: response.ok,
      bytes: new Uint8Array(await response.arrayBuffer()),
    }));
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

  /** 声の手本を `POST /v1/audio/voices` で登録する。409（同じ ID の声がすでにある）は成功。置き換え・削除はしない。 */
  async function register(voice: IrodoriVoiceSample): Promise<void> {
    const file = new Blob([voice.bytes]);
    await request(() => {
      // 本文の部分は voice_id と file の2つだけ。
      const form = new FormData();
      form.append("voice_id", voice.voiceId);
      form.append("file", file, voice.filename);
      return attempt(IRODORI_VOICES_PATH, { body: form }, registerTarget).then(alreadyRegisteredIsOk);
    }, registerFailure);
  }

  return {
    async health(): Promise<void> {
      const { ok, status } = await send(IRODORI_HEALTH_PATH, {}, healthTarget, async (response) => {
        // 本文は読まずに捨てる（接続を残さないため）。
        await response.body?.cancel();
        return { ok: response.ok, status: response.status };
      });
      if (!ok) throw ttsFailed(`Irodori-TTS のサーバが誤りを返しました（HTTP ${status}: GET ${IRODORI_HEALTH_PATH}）`);
    },
    async registerReference(): Promise<void> {
      if (reference === undefined) return;
      options.stderr(`参照音声を使います: ${reference.path}。本人の許可がある声だけを使ってください\n`);
      await register(reference);
    },
    async useBaseAudio(wav: Uint8Array): Promise<void> {
      const base = irodoriBaseSample(wav);
      options.stderr(`1 枚目の音声を参照音声として登録します（ID: ${base.voiceId}）。登録した声はサーバに残ります\n`);
      await register(base);
      sample = base;
    },
    async synthesize(text: string, voice: Voice, slide: number): Promise<Speech> {
      if (voice.engine !== "irodori") throw new CliError("internal-error", `Irodori-TTS で読めない声の設定: ${voice.engine}`, ExitCode.failure);
      const body = JSON.stringify(irodoriRequestBody(text, voice, sample));
      const target: RequestTarget = { label: `スライド ${slide} の合成`, timeoutMs, extendable: true };
      const wav = await request(
        () => attempt(IRODORI_SPEECH_PATH, { headers: { "content-type": "application/json" }, body }, target),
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
    async close(): Promise<void> {
      // 時間切れのあともサーバが応答を返し続けていても待たない（つないだままの接続にプロセスの終了を引き止められないため）。
      await dispatcher.destroy();
    },
  };
}

/** 誤りの文言に入れる、要求の対象とその待ち。 */
interface RequestTarget {
  /** 対象（`スライド <番号> の合成`・`/health の応答`・`参照音声の登録`）。 */
  label: string;
  /** その要求の待ち（ミリ秒）。 */
  timeoutMs: number;
  /** 環境変数で待ちを延ばせるか（合成だけ）。 */
  extendable: boolean;
}

/** 通信の失敗を、種類ごとの `error.code` と文言の誤りにする（docs/spec/tts.md の「誤りと再試行」）。 */
function communicationFailure(error: unknown, url: string, target: RequestTarget): CliError {
  switch (classifyIrodoriFailure(error)) {
    case "timeout":
      return new CliError(
        "tts-timeout",
        `Irodori-TTS のサーバにはつながっていますが、${target.label}が ${timeoutSeconds(target.timeoutMs)} 秒で終わりませんでした（接続先: ${url}）。サーバのログと負荷（CPU で動かすと遅くなります）を確かめてください。${
          target.extendable ? `待ちを延ばすには ${IRODORI_TIMEOUT_MS_ENV}（ミリ秒）を設定してください` : ""
        }`,
        ExitCode.failure,
      );
    case "unavailable":
      return ttsUnavailable(url);
    case "broken":
      return ttsFailed(
        `Irodori-TTS のサーバとの通信が途中で切れました（${target.label}。原因: ${failureReason(error)}）。サーバが落ちていないか、ログを確かめてください`,
      );
  }
}

/** 待ちの秒数。整数ならそのまま、そうでなければ小数第 1 位に丸める（600 000 ミリ秒は `600`、1 500 ミリ秒は `1.5`）。 */
function timeoutSeconds(ms: number): string {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}

/** 通信が切れた原因。`cause.code`、なければ `cause.message`、`cause` がなければ誤りそのものの `message` の先頭 100 文字（コードポイント）。 */
function failureReason(error: unknown): string {
  const cause = isRecord(error) ? error.cause : undefined;
  const code = textField(cause, "code");
  if (code !== undefined) return code;
  const message = cause === undefined ? (textField(error, "message") ?? String(error)) : (textField(cause, "message") ?? String(cause));
  return [...message].slice(0, REASON_MAX_LENGTH).join("");
}

/** `value` の `key` が空でない文字列なら、その値。 */
function textField(value: unknown, key: string): string | undefined {
  const field = isRecord(value) ? value[key] : undefined;
  return typeof field === "string" && field !== "" ? field : undefined;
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
