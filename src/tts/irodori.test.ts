import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import type { TtsEngine } from "./engine.js";
import { DECK_TIMEOUT_MS } from "../fetch/page.js";
import { DEFAULTS, type IrodoriVoice } from "../script.js";
import { GEMINI_TIMEOUT_MS } from "./gemini.js";
import {
  classifyIrodoriFailure,
  createIrodoriEngine,
  IRODORI_DEFAULT_MODEL,
  IRODORI_DEFAULT_URL,
  IRODORI_HEALTH_TIMEOUT_MS,
  IRODORI_REGISTER_TIMEOUT_MS,
  IRODORI_SYNTHESIS_TIMEOUT_MS,
  IRODORI_TIMEOUT_MS_ENV,
  irodoriAgentOptions,
  irodoriBaseSample,
  irodoriKeyParts,
  irodoriRequestBody,
  irodoriTimeoutMs,
  openIrodoriEngine,
  readIrodoriReference,
  resolveIrodoriUrl,
  type IrodoriReference,
} from "./irodori.js";
import { HEALTH_PATH, irodoriWav, multipartOf, SPEECH_PATH, startFakeIrodori, VOICES_PATH, type FakeIrodori } from "./test-irodori.js";
import { VOICEVOX_TIMEOUT_MS } from "./voicevox.js";

const voice: IrodoriVoice = { ...DEFAULTS.irodoriVoice, model: undefined, reference: undefined, firstSlideAsReference: false };

let fake: FakeIrodori;
let stderr: string;
let dir: string;
/** テストが作ったエンジン（終わりに接続を閉じる）。 */
const engines: TtsEngine[] = [];

beforeEach(async () => {
  fake = await startFakeIrodori();
  stderr = "";
  dir = await mkdtemp(join(tmpdir(), "banger2movie-irodori-"));
});

afterEach(async () => {
  await Promise.all(engines.splice(0).map((each) => each.close?.()));
  await fake.close();
  await rm(dir, { recursive: true, force: true });
});

function engine(
  options: { url?: string; timeoutMs?: number; healthTimeoutMs?: number; registerTimeoutMs?: number; reference?: IrodoriReference } = {},
) {
  const created = createIrodoriEngine({
    url: options.url ?? fake.url,
    msPerSecond: 1,
    timeoutMs: options.timeoutMs,
    healthTimeoutMs: options.healthTimeoutMs,
    registerTimeoutMs: options.registerTimeoutMs,
    reference: options.reference,
    stderr: (text) => {
      stderr += text;
    },
  });
  engines.push(created);
  return created;
}

async function errorOf(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

/** つながらない URL（使ってすぐ閉じたポート）。 */
async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

/** 合成の要求に、いつも同じ状態コードと本文で応える。 */
function always(status: number, body: string | Uint8Array): void {
  fake.respond = (res) => res.writeHead(status).end(body);
}

/** 設定ファイルに `irodoriUrl` を書いた環境変数。 */
async function envWithConfig(text: string): Promise<NodeJS.ProcessEnv> {
  await mkdir(join(dir, "banger2movie"), { recursive: true });
  await writeFile(join(dir, "banger2movie", "config.yaml"), text);
  return { XDG_CONFIG_HOME: dir };
}

/** 参照音声の中身（テストが作る無音の WAV。実在の人の声は使わない）。 */
const REFERENCE_WAV = irodoriWav(0.5);
const REFERENCE_SHA256 = createHash("sha256").update(REFERENCE_WAV).digest("hex");
const REFERENCE_ID = `banger2movie-${REFERENCE_SHA256.slice(0, 16)}`;

/** 作業フォルダの `ref/<name>` に参照音声を置き、それを指す声の設定と、読んだ参照音声を返す。 */
async function withReference(name = "me.wav", styleCaption = "明るく"): Promise<{ voice: IrodoriVoice; reference: IrodoriReference }> {
  await mkdir(join(dir, "ref"), { recursive: true });
  await writeFile(join(dir, "ref", name), REFERENCE_WAV);
  const referenced: IrodoriVoice = {
    ...voice,
    voiceCaption: "",
    styleCaption,
    reference: { path: `ref/${name}`, absolutePath: join(dir, "ref", name) },
  };
  const reference = await readIrodoriReference(referenced);
  if (reference === undefined) throw new Error("参照音声を読めていない");
  return { voice: referenced, reference };
}

const TIMED_OUT = (url: string, target: string, seconds: string) =>
  `Irodori-TTS のサーバにはつながっていますが、${target}が ${seconds} 秒で終わりませんでした（接続先: ${url}）。サーバのログと負荷（CPU で動かすと遅くなります）を確かめてください。`;

const UNAVAILABLE = (url: string) =>
  `Irodori-TTS のサーバが起動していません。サーバを起動してから、もう一度実行してください（接続先: ${url}）。起動の例: uv run --no-sync python -m irodori_openai_tts --host 127.0.0.1 --port 8088`;

describe("resolveIrodoriUrl", () => {
  test("環境変数も設定もなければ既定の http://127.0.0.1:8088", async () => {
    expect(IRODORI_DEFAULT_URL).toBe("http://127.0.0.1:8088");
    expect(await resolveIrodoriUrl({ XDG_CONFIG_HOME: dir })).toBe("http://127.0.0.1:8088");
    expect(await resolveIrodoriUrl({ XDG_CONFIG_HOME: dir, IRODORI_URL: "" })).toBe("http://127.0.0.1:8088");
  });

  test("IRODORI_URL が空でなければそれ、なければ設定の irodoriUrl で、末尾の / は除く", async () => {
    const env = await envWithConfig("irodoriUrl: http://config:2/\n");
    expect(await resolveIrodoriUrl(env)).toBe("http://config:2");
    expect(await resolveIrodoriUrl({ ...env, IRODORI_URL: "" })).toBe("http://config:2");
    expect(await resolveIrodoriUrl({ ...env, IRODORI_URL: "http://env:1//" })).toBe("http://env:1");
  });

  test("IRODORI_URL があれば設定ファイルを読まない（設定が壊れていても決まる）", async () => {
    const env = await envWithConfig("irodoriUrl: [\n");
    expect(await resolveIrodoriUrl({ ...env, IRODORI_URL: "http://env:1" })).toBe("http://env:1");
    await expect(resolveIrodoriUrl(env)).rejects.toMatchObject({ code: "config-invalid" });
  });
});

describe("タイムアウト", () => {
  test("合成の要求は 600 秒、/health は 30 秒、参照音声の登録は 60 秒", () => {
    expect(IRODORI_SYNTHESIS_TIMEOUT_MS).toBe(600_000);
    expect(IRODORI_HEALTH_TIMEOUT_MS).toBe(30_000);
    expect(IRODORI_REGISTER_TIMEOUT_MS).toBe(60_000);
  });

  test("参照音声の登録が待ちの時間に返らなければ、再試行せず、合成も頼まずに tts-timeout（対象と秒数を伝え、環境変数は案内しない）", async () => {
    const { voice: referenced, reference } = await withReference();
    fake.voices = (res) => void setTimeout(() => res.writeHead(201).end("{}"), 1000);
    const error = await errorOf(
      openIrodoriEngine(referenced, { env: { IRODORI_URL: fake.url }, stderr: () => undefined, reference }, { registerTimeoutMs: 200 }),
    );
    expect(error.code).toBe("tts-timeout");
    expect(error.exitCode).toBe(1);
    expect(error.message).toBe(TIMED_OUT(fake.url, "参照音声の登録", "0.2"));
    expect(error.message).not.toContain(IRODORI_TIMEOUT_MS_ENV);
    expect(fake.to(VOICES_PATH)).toHaveLength(1);
    expect(fake.to(SPEECH_PATH)).toHaveLength(0);
  });

  test("合成の要求が待ちの時間に返らなければ、再試行せずに tts-timeout（スライドの番号と秒数を伝え、環境変数を案内する）", async () => {
    fake.respond = () => undefined;
    const error = await errorOf(engine({ timeoutMs: 1500 }).synthesize("a", voice, 3));
    expect(error.code).toBe("tts-timeout");
    expect(error.message).toBe(
      `${TIMED_OUT(fake.url, "スライド 3 の合成", "1.5")}待ちを延ばすには BANGER2MOVIE_IRODORI_TIMEOUT_MS（ミリ秒）を設定してください`,
    );
    expect(error.message).not.toContain("起動していません");
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
  });

  test("合成の応答の本文が待ちの時間に終わらなくても tts-timeout", async () => {
    fake.respond = (res) => void res.writeHead(200, { "content-type": "audio/wav" }).write("RIFF");
    const error = await errorOf(engine({ timeoutMs: 200 }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-timeout");
    expect(error.message).toContain("スライド 1 の合成が 0.2 秒で終わりませんでした");
  });

  test("/health が待ちの時間に返らなければ、合成を頼まずに tts-timeout（対象と秒数を伝え、環境変数は案内しない）", async () => {
    fake.health = (res) => void setTimeout(() => res.end("{}"), 1000);
    const error = await errorOf(openIrodoriEngine(voice, { env: { IRODORI_URL: fake.url }, stderr: () => undefined }, { healthTimeoutMs: 200 }));
    expect(error.code).toBe("tts-timeout");
    expect(error.message).toBe(TIMED_OUT(fake.url, "/health の応答", "0.2"));
    expect(error.message).not.toContain(IRODORI_TIMEOUT_MS_ENV);
    expect(fake.to(HEALTH_PATH)).toHaveLength(1);
    expect(fake.to(SPEECH_PATH)).toHaveLength(0);
  });

  test("合成の待ちを縮めても、/health と参照音声の登録の待ちは縮まない", async () => {
    const { voice: referenced, reference } = await withReference();
    fake.health = (res) => void setTimeout(() => res.end("{}"), 400);
    fake.voices = (res) => void setTimeout(() => res.writeHead(201).end("{}"), 400);
    const created = engine({ timeoutMs: 200, reference });
    await created.health();
    await created.registerReference();
    fake.respond = (res) => void setTimeout(() => res.end(irodoriWav(1)), 50);
    expect((await created.synthesize("a", referenced, 1)).duration).toBe(1);
  });

  test("待ちの秒数は、整数ならそのまま、そうでなければ小数第 1 位に丸める", async () => {
    fake.respond = () => undefined;
    expect((await errorOf(engine({ timeoutMs: 1000 }).synthesize("a", voice, 1))).message).toContain("の合成が 1 秒で");
    expect((await errorOf(engine({ timeoutMs: 1250 }).synthesize("a", voice, 1))).message).toContain("の合成が 1.3 秒で");
  });
});

describe("irodoriTimeoutMs", () => {
  test.each([undefined, "", "0", "-5", "1.5", "abc", " 5000", "1e3"])("%j は 600 000 ミリ秒", (value) => {
    expect(irodoriTimeoutMs(value === undefined ? {} : { [IRODORI_TIMEOUT_MS_ENV]: value })).toBe(600_000);
  });

  test("数字だけで 1 以上ならその値で、先頭の 0 は許す", () => {
    expect(IRODORI_TIMEOUT_MS_ENV).toBe("BANGER2MOVIE_IRODORI_TIMEOUT_MS");
    expect(irodoriTimeoutMs({ [IRODORI_TIMEOUT_MS_ENV]: "1" })).toBe(1);
    expect(irodoriTimeoutMs({ [IRODORI_TIMEOUT_MS_ENV]: "005000" })).toBe(5_000);
    expect(irodoriTimeoutMs({ [IRODORI_TIMEOUT_MS_ENV]: "900000" })).toBe(900_000);
  });

  test("タイマーが扱えない大きな値は 2 147 483 647 ミリ秒にする", () => {
    expect(irodoriTimeoutMs({ [IRODORI_TIMEOUT_MS_ENV]: "2147483648" })).toBe(2_147_483_647);
    expect(irodoriTimeoutMs({ [IRODORI_TIMEOUT_MS_ENV]: "99999999999999999999" })).toBe(2_147_483_647);
  });

  test("再試行の待ちの環境変数は、合成の待ちに掛からない", () => {
    expect(irodoriTimeoutMs({ [IRODORI_TIMEOUT_MS_ENV]: "1500", BANGER2MOVIE_IRODORI_RETRY_WAIT_MS: "1" })).toBe(1500);
  });
});

describe("irodoriAgentOptions", () => {
  const timeouts = { timeoutMs: 600_000, healthTimeoutMs: 30_000, registerTimeoutMs: 60_000 };

  test("ヘッダーの待ちと本文の待ちを、要求ごとの待ちのうち最も長いものにする", () => {
    expect(irodoriAgentOptions(timeouts)).toEqual({ headersTimeout: 600_000, bodyTimeout: 600_000 });
    expect(irodoriAgentOptions({ ...timeouts, timeoutMs: 1_500 })).toEqual({ headersTimeout: 60_000, bodyTimeout: 60_000 });
    expect(irodoriAgentOptions({ ...timeouts, timeoutMs: 900_000 })).toEqual({ headersTimeout: 900_000, bodyTimeout: 900_000 });
    expect(irodoriAgentOptions({ timeoutMs: 1_500, healthTimeoutMs: 30_000, registerTimeoutMs: 200 }).headersTimeout).toBe(30_000);
  });

  test("接続を始めるときの待ち（connectTimeout）は指定しない", () => {
    for (const timeoutMs of [600_000, 1_500, 900_000]) {
      expect(irodoriAgentOptions({ ...timeouts, timeoutMs })).not.toHaveProperty("connectTimeout");
    }
  });
});

describe("組み込みの fetch で送る要求の待ち", () => {
  test("VOICEVOX・Gemini・資料の取得の待ちは、通信の層の既定の上限（300 秒）より短い", () => {
    for (const timeoutMs of [VOICEVOX_TIMEOUT_MS, GEMINI_TIMEOUT_MS, DECK_TIMEOUT_MS]) {
      expect(timeoutMs).toBeGreaterThan(0);
      expect(timeoutMs).toBeLessThan(300_000);
    }
  });
});

/** `cause` を持つ、fetch が投げる形の誤り。 */
function fetchFailed(cause: unknown, message = "fetch failed"): TypeError {
  return new TypeError(message, { cause });
}

function withCode(code: string, message = "x"): Error {
  return Object.assign(new Error(message), { code });
}

describe("classifyIrodoriFailure", () => {
  test("name が TimeoutError の誤りと、cause の name が TimeoutError の誤りは時間切れ", () => {
    expect(classifyIrodoriFailure(new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toBe("timeout");
    expect(classifyIrodoriFailure(fetchFailed(new DOMException("timeout", "TimeoutError")))).toBe("timeout");
  });

  test.each(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"])("cause.code が %s の誤りは時間切れ", (code) => {
    expect(classifyIrodoriFailure(fetchFailed(withCode(code)))).toBe("timeout");
  });

  test.each(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "ERR_INVALID_URL"])(
    "cause.code が %s の誤りはつながらない",
    (code) => {
      expect(classifyIrodoriFailure(fetchFailed(withCode(code)))).toBe("unavailable");
    },
  );

  test("誤りそのものの code が ERR_INVALID_URL ならつながらない", () => {
    expect(classifyIrodoriFailure(withCode("ERR_INVALID_URL", "Invalid URL"))).toBe("unavailable");
  });

  test("cause が AggregateError のときは、その code と、中の誤りのどれかの code を見る", () => {
    const inner = [withCode("EADDRNOTAVAIL"), withCode("ECONNREFUSED")];
    expect(classifyIrodoriFailure(fetchFailed(new AggregateError(inner, "connect failed")))).toBe("unavailable");
    expect(classifyIrodoriFailure(fetchFailed(Object.assign(new AggregateError([]), { code: "ECONNREFUSED" })))).toBe("unavailable");
    expect(classifyIrodoriFailure(fetchFailed(new AggregateError([withCode("ECONNRESET")])))).toBe("broken");
  });

  test.each(["bad port", "unknown scheme"])("cause.message が %s の誤り（送る前に拒まれる URL）はつながらない", (message) => {
    expect(classifyIrodoriFailure(fetchFailed(new Error(message)))).toBe("unavailable");
  });

  test.each(["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"])("cause.code が %s の誤りは途中で切れた", (code) => {
    expect(classifyIrodoriFailure(fetchFailed(withCode(code), "terminated"))).toBe("broken");
  });

  test("cause のない Error と、誤りでない値は途中で切れた（つながらないに寄せない）", () => {
    expect(classifyIrodoriFailure(new Error("boom"))).toBe("broken");
    expect(classifyIrodoriFailure(fetchFailed(new Error("bad port number")))).toBe("broken");
    expect(classifyIrodoriFailure(withCode("ECONNREFUSED"))).toBe("broken");
    expect(classifyIrodoriFailure("boom")).toBe("broken");
    expect(classifyIrodoriFailure(undefined)).toBe("broken");
  });

  test("cause は1段だけたどる", () => {
    expect(classifyIrodoriFailure(fetchFailed(fetchFailed(withCode("ECONNREFUSED"))))).toBe("broken");
    expect(classifyIrodoriFailure(fetchFailed(fetchFailed(new DOMException("timeout", "TimeoutError"))))).toBe("broken");
  });

  test("時間切れとつながらないの両方に当たるときは時間切れ（表を上から当てはめる）", () => {
    const timeout = Object.assign(new DOMException("timeout", "TimeoutError"), { cause: withCode("ECONNREFUSED") });
    expect(classifyIrodoriFailure(timeout)).toBe("timeout");
  });
});

describe("通信の失敗", () => {
  const BROKEN = (target: string, reason: string) =>
    `Irodori-TTS のサーバとの通信が途中で切れました（${target}。原因: ${reason}）。サーバが落ちていないか、ログを確かめてください`;

  test("合成の応答の途中で接続が壊れたら、再試行せずに tts-failed（対象と原因を伝える）", async () => {
    fake.respond = (res) => {
      res.writeHead(200, { "content-type": "audio/wav", "content-length": "1000" });
      res.write("RIFF");
      setTimeout(() => res.socket?.destroy(), 20);
    };
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
    expect(error.exitCode).toBe(1);
    expect(error.message).toBe(BROKEN("スライド 1 の合成", "UND_ERR_SOCKET"));
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
  });

  test("合成の要求に何も返さず接続が壊れたら、再試行せずに tts-failed", async () => {
    fake.respond = (res) => void res.socket?.destroy();
    const error = await errorOf(engine().synthesize("a", voice, 2));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toContain("途中で切れました（スライド 2 の合成。原因: ");
    expect(error.message).not.toContain("起動していません");
    expect(error.message).not.toContain("つながっています");
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
  });

  test("/health と参照音声の登録の途中で接続が壊れても tts-failed で、対象が変わる", async () => {
    const { reference } = await withReference();
    fake.health = (res) => void res.socket?.destroy();
    fake.voices = (res) => void res.socket?.destroy();
    const health = await errorOf(engine().health());
    expect(health.code).toBe("tts-failed");
    expect(health.message).toContain("途中で切れました（/health の応答。原因: ");
    const register = await errorOf(engine({ reference }).registerReference());
    expect(register.code).toBe("tts-failed");
    expect(register.message).toContain("途中で切れました（参照音声の登録。原因: ");
    expect(fake.to(VOICES_PATH)).toHaveLength(1);
  });

  test("つながらない先は、/health でも合成でも tts-unavailable で、接続先と起動の例を伝える", async () => {
    const url = await closedUrl();
    for (const failing of [engine({ url }).health(), engine({ url }).synthesize("a", voice, 1)]) {
      const error = await errorOf(failing);
      expect(error.code).toBe("tts-unavailable");
      expect(error.message).toBe(UNAVAILABLE(url));
    }
  });

  test.each(["http://127.0.0.1:1", "htp://127.0.0.1:8088", "not a url"])("送る前に拒まれる URL %s は tts-unavailable", async (url) => {
    const error = await errorOf(engine({ url }).health());
    expect(error.code).toBe("tts-unavailable");
    expect(error.message).toBe(UNAVAILABLE(url));
    expect(fake.requests).toHaveLength(0);
  });
});

describe("close", () => {
  test("閉じたあとは要求を送らず、2回閉じてもよい", async () => {
    const created = engine();
    await created.health();
    await created.close();
    await created.close();
    await expect(created.health()).rejects.toBeInstanceOf(CliError);
    expect(fake.to(HEALTH_PATH)).toHaveLength(1);
  });

  test("応答を待っている要求があっても、待たずに閉じる", async () => {
    fake.respond = () => undefined;
    const created = engine({ timeoutMs: 60_000 });
    const pending = errorOf(created.synthesize("a", voice, 1));
    await expect.poll(() => fake.to(SPEECH_PATH).length).toBe(1);
    const started = Date.now();
    await created.close();
    expect((await pending).code).toBe("tts-failed");
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("irodoriKeyParts", () => {
  test("エンジン・モデル・声の説明・話し方・参照音声の欄（空）・速さ・シードの順で、モデルは既定で埋める", () => {
    expect(IRODORI_DEFAULT_MODEL).toBe("irodori-tts");
    expect(irodoriKeyParts(voice)).toEqual(["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1, 42]);
    expect(irodoriKeyParts({ engine: "irodori", speed: 1.2, model: "m", voiceCaption: "低め", styleCaption: "", reference: undefined, seed: 7, firstSlideAsReference: false })).toEqual(["irodori", "m", "低め", "", "", 1.2, 7]);
  });

  test("シードは数のまま入り、0 も 0 のまま入る", () => {
    expect(irodoriKeyParts({ ...voice, seed: 0 }).at(-1)).toBe(0);
    expect(irodoriKeyParts({ ...voice, seed: 2_147_483_647 }).at(-1)).toBe(2_147_483_647);
  });
});

describe("readIrodoriReference", () => {
  test("参照音声がなければ undefined", async () => {
    expect(await readIrodoriReference(voice)).toBeUndefined();
  });

  test("中身の SHA-256 から ID を決め、ファイル名は reference と小文字の拡張子にする", async () => {
    const { reference } = await withReference("Me.WAV");
    expect(Buffer.from(reference.bytes).equals(Buffer.from(REFERENCE_WAV))).toBe(true);
    expect(reference).toMatchObject({ path: "ref/Me.WAV", sha256: REFERENCE_SHA256, voiceId: REFERENCE_ID, filename: "reference.wav" });
    expect(REFERENCE_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("検証のあとでファイルが消えていれば invalid-script", async () => {
    const { voice: referenced } = await withReference();
    await rm(join(dir, "ref", "me.wav"));
    const error = await errorOf(readIrodoriReference(referenced));
    expect(error.code).toBe("invalid-script");
    expect(error.message).toBe("voice.reference: ファイルがありません: ref/me.wav");
  });
});

describe("参照音声のキーと本文", () => {
  test("キーは声の説明が空で、参照音声の欄が中身の SHA-256（ファイルの名前は入らない）", async () => {
    const first = await withReference("me.wav");
    const renamed = await withReference("me2.wav");
    const expected = ["irodori", "irodori-tts", "", "明るく", REFERENCE_SHA256, 1, 42];
    expect(irodoriKeyParts(first.voice, first.reference)).toEqual(expected);
    expect(irodoriKeyParts(renamed.voice, renamed.reference)).toEqual(expected);
  });

  test("本文の voice は参照音声の ID で、voice_caption を入れず、話し方とシードだけを irodori に入れる", async () => {
    const { voice: referenced, reference } = await withReference();
    expect(irodoriRequestBody("こんにちは", referenced, reference)).toEqual({
      model: "irodori-tts",
      input: "こんにちは",
      voice: REFERENCE_ID,
      response_format: "wav",
      speed: 1,
      irodori: { style_caption: "明るく", seed: 42 },
    });
  });

  test("話し方なしのときも irodori を入れ、中身はシードだけになる", async () => {
    const { voice: referenced, reference } = await withReference("me.wav", "");
    expect(irodoriRequestBody("a", { ...referenced, seed: 9 }, reference)).toEqual({
      model: "irodori-tts",
      input: "a",
      voice: REFERENCE_ID,
      response_format: "wav",
      speed: 1,
      irodori: { seed: 9 },
    });
  });

  test("声の設定と読んだ参照音声が食い違うときは internal-error", async () => {
    const { voice: referenced, reference } = await withReference();
    for (const call of [
      () => irodoriKeyParts(referenced),
      () => irodoriKeyParts(voice, reference),
      () => irodoriRequestBody("a", referenced),
      () => irodoriRequestBody("a", voice, reference),
    ]) {
      expect(call).toThrowError(expect.objectContaining({ code: "internal-error" }));
    }
  });
});

describe("基準のスライドの音声のキーと本文", () => {
  const based: IrodoriVoice = { ...voice, firstSlideAsReference: true };

  test("ID とキーの欄は WAV の中身だけで決まり、同じ中身の参照音声と同じ ID で、ファイル名は reference.wav", async () => {
    const sample = irodoriBaseSample(REFERENCE_WAV);
    expect(sample).toEqual({ bytes: REFERENCE_WAV, sha256: REFERENCE_SHA256, voiceId: REFERENCE_ID, filename: "reference.wav" });
    expect((await withReference("me.flac")).reference.voiceId).toBe(sample.voiceId);
  });

  test("残りのスライドのキーは声の説明が空で、参照音声の欄が基準の WAV の中身の SHA-256。基準のスライドのキーは書かないときと同じ", () => {
    expect(irodoriKeyParts(based, irodoriBaseSample(REFERENCE_WAV))).toEqual(["irodori", "irodori-tts", "", "穏やかに、はっきりと話す", REFERENCE_SHA256, 1, 42]);
    expect(irodoriKeyParts(based)).toEqual(irodoriKeyParts(voice));
  });

  test("残りのスライドの本文は voice が登録した ID で、voice_caption を入れず、話し方とシードだけを irodori に入れる", () => {
    const sample = irodoriBaseSample(REFERENCE_WAV);
    expect(irodoriRequestBody("a", based, sample)).toEqual({
      model: "irodori-tts",
      input: "a",
      voice: REFERENCE_ID,
      response_format: "wav",
      speed: 1,
      irodori: { style_caption: "穏やかに、はっきりと話す", seed: 42 },
    });
    expect(irodoriRequestBody("a", { ...based, voiceCaption: "低めの男性の声", styleCaption: "", seed: 7 }, sample)).toMatchObject({
      irodori: { seed: 7 },
    });
    // 基準のスライドの本文は、書かないときと同じ。
    expect(irodoriRequestBody("a", based)).toEqual(irodoriRequestBody("a", voice));
  });

  test("firstSlideAsReference が false の声の設定に基準の音声を渡したら internal-error", () => {
    const sample = irodoriBaseSample(REFERENCE_WAV);
    expect(() => irodoriKeyParts(voice, sample)).toThrowError(expect.objectContaining({ code: "internal-error" }));
    expect(() => irodoriRequestBody("a", voice, sample)).toThrowError(expect.objectContaining({ code: "internal-error" }));
  });
});

describe("useBaseAudio", () => {
  const based: IrodoriVoice = { ...voice, firstSlideAsReference: true };
  const NOTICE = `1 枚目の音声を参照音声として登録します（ID: ${REFERENCE_ID}）。登録した声はサーバに残ります\n`;
  const sentVoices = (): unknown[] => fake.to(SPEECH_PATH).map((request) => (JSON.parse(request.body) as { voice: unknown }).voice);

  test("/v1/audio/voices に multipart で voice_id と file（reference.wav）だけを送り、Authorization を付けず、知らせる行を1行出す", async () => {
    await engine().useBaseAudio(REFERENCE_WAV);
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([["POST", VOICES_PATH]]);
    const [request] = fake.requests;
    if (request === undefined) throw new Error("要求が届いていない");
    expect(request.headers).not.toHaveProperty("authorization");
    const form = await multipartOf(request);
    expect([...form.keys()]).toEqual(["voice_id", "file"]);
    expect(form.get("voice_id")).toBe(REFERENCE_ID);
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("file がファイルでない");
    expect(file.name).toBe("reference.wav");
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(REFERENCE_WAV))).toBe(true);
    expect(stderr).toBe(NOTICE);
    expect(stderr).not.toContain("upload");
    expect(stderr).not.toContain("許可");
  });

  test("登録の前の合成は voice が none で、登録のあとの合成は登録した ID になり、声の説明を送らない", async () => {
    const created = engine();
    await created.synthesize("一枚目", based, 1);
    await created.useBaseAudio(REFERENCE_WAV);
    await created.synthesize("二枚目", based, 2);
    expect(sentVoices()).toEqual(["none", REFERENCE_ID]);
    const bodies = fake.to(SPEECH_PATH).map((request) => JSON.parse(request.body) as { irodori: unknown });
    expect(bodies.map((body) => body.irodori)).toEqual([
      { voice_caption: "落ち着いた、聞き取りやすい女性の声", style_caption: "穏やかに、はっきりと話す", seed: 42 },
      { style_caption: "穏やかに、はっきりと話す", seed: 42 },
    ]);
  });

  test("409（同じ ID がすでにある）は成功として扱い、その声で合成する", async () => {
    await engine().useBaseAudio(REFERENCE_WAV);
    const created = engine();
    await created.useBaseAudio(REFERENCE_WAV);
    await created.synthesize("二枚目", based, 2);
    expect(fake.to(VOICES_PATH)).toHaveLength(2);
    expect(sentVoices()).toEqual([REFERENCE_ID]);
  });

  test("503 は再試行し、知らせる行は1行のまま", async () => {
    fake.voices = (res, index) => (index < 1 ? res.writeHead(503).end("{}") : res.writeHead(201).end("{}"));
    await engine().useBaseAudio(REFERENCE_WAV);
    expect(fake.to(VOICES_PATH)).toHaveLength(2);
    expect(stderr).toBe(`${NOTICE}Irodori-TTS のサーバがモデルを読み込み中か混み合っています。5秒待って再試行します（1/3）\n`);
  });

  test.each([
    [500, "参照音声をサーバに登録できませんでした（HTTP 500）"],
    [401, "Irodori-TTS のサーバが認証を求めています（HTTP 401）。IRODORI_API_KEY を設定せずにサーバを起動してください"],
  ])("%d は参照音声の登録と同じ tts-failed で、このあとの合成の声を変えない", async (status, message) => {
    fake.voices = (res) => res.writeHead(status).end();
    const created = engine();
    const error = await errorOf(created.useBaseAudio(REFERENCE_WAV));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe(message);
    expect(fake.to(VOICES_PATH)).toHaveLength(1);
    await created.synthesize("一枚目", based, 1);
    expect(sentVoices()).toEqual(["none"]);
  });

  test("登録が待ちの時間に返らなければ tts-timeout で、対象は参照音声の登録", async () => {
    fake.voices = () => undefined;
    const error = await errorOf(engine({ registerTimeoutMs: 50 }).useBaseAudio(REFERENCE_WAV));
    expect(error.code).toBe("tts-timeout");
    expect(error.message).toContain("参照音声の登録が 0.1 秒で終わりませんでした");
  });
});

describe("registerReference", () => {
  const NOTICE = "参照音声を使います: ref/Me.WAV。本人の許可がある声だけを使ってください\n";
  const WAITING = (wait: number, retry: number) =>
    `Irodori-TTS のサーバがモデルを読み込み中か混み合っています。${wait}秒待って再試行します（${retry}/3）\n`;

  test("参照音声がなければ、要求も知らせる行も出さない", async () => {
    await engine().registerReference();
    expect(fake.requests).toHaveLength(0);
    expect(stderr).toBe("");
  });

  test("/v1/audio/voices に multipart で voice_id と file だけを送り、元のファイル名と Authorization を送らず、知らせる行を1行出す", async () => {
    const { reference } = await withReference("Me.WAV");
    await engine({ reference }).registerReference();
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([["POST", VOICES_PATH]]);
    const [request] = fake.requests;
    if (request === undefined) throw new Error("要求が届いていない");
    expect(request.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(request.headers).not.toHaveProperty("authorization");
    expect(request.raw.toString("latin1")).not.toContain("Me.WAV");
    const form = await multipartOf(request);
    expect([...form.keys()]).toEqual(["voice_id", "file"]);
    expect(form.get("voice_id")).toBe(REFERENCE_ID);
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("file がファイルでない");
    expect(file.name).toBe("reference.wav");
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(REFERENCE_WAV))).toBe(true);
    expect(stderr).toBe(NOTICE);
    expect(stderr).not.toContain("upload");
  });

  test("2xx なら成功で、本文が JSON でなくてもよい", async () => {
    const { reference } = await withReference("Me.WAV");
    fake.voices = (res) => res.writeHead(200).end("not json");
    await engine({ reference }).registerReference();
    expect(fake.to(VOICES_PATH)).toHaveLength(1);
  });

  test("503 は合成と同じ待ちで再試行し、知らせる行は1行のまま", async () => {
    const { reference } = await withReference("Me.WAV");
    fake.voices = (res, index) => (index < 3 ? res.writeHead(503, { "retry-after": "120" }).end("{}") : res.writeHead(201).end("{}"));
    await engine({ reference }).registerReference();
    expect(fake.to(VOICES_PATH)).toHaveLength(4);
    // 再試行のたびに、同じ中身を送り直す。
    for (const request of fake.to(VOICES_PATH)) {
      const file = (await multipartOf(request)).get("file");
      expect(file instanceof File && Buffer.from(await file.arrayBuffer()).equals(Buffer.from(REFERENCE_WAV))).toBe(true);
    }
    expect(stderr).toBe([NOTICE, WAITING(5, 1), WAITING(10, 2), WAITING(20, 3)].join(""));
  });

  test("503 が続けば4回で止めて、登録できなかったことを伝える tts-failed", async () => {
    const { reference } = await withReference("Me.WAV");
    fake.voices = (res) => res.writeHead(503).end(JSON.stringify({ detail: "loading" }));
    const error = await errorOf(engine({ reference }).registerReference());
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe("参照音声をサーバに登録できませんでした（HTTP 503）");
    expect(fake.to(VOICES_PATH)).toHaveLength(4);
  });

  test.each([400, 404, 413, 422, 500])("%d は再試行も置き換えもせず、本文を読まずに状態コードだけを入れた tts-failed", async (status) => {
    const { reference } = await withReference("Me.WAV");
    fake.voices = (res) => res.writeHead(status).end(JSON.stringify({ detail: "bad" }));
    const error = await errorOf(engine({ reference }).registerReference());
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe(`参照音声をサーバに登録できませんでした（HTTP ${status}）`);
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([["POST", VOICES_PATH]]);
    expect(stderr).toBe(NOTICE);
  });

  test("409（同じ ID がすでにある）は成功として扱い、再試行も置き換えもしない", async () => {
    const { reference } = await withReference("Me.WAV");
    // 模したサーバの既定: 1回目は 201、同じ voice_id の2回目は 409。
    await engine({ reference }).registerReference();
    await engine({ reference }).registerReference();
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([
      ["POST", VOICES_PATH],
      ["POST", VOICES_PATH],
    ]);
    expect(stderr).toBe(NOTICE + NOTICE);
  });

  test.each([401, 403])("%d は合成と同じ文言で、認証を求められたことを伝える", async (status) => {
    const { reference } = await withReference("Me.WAV");
    fake.voices = (res) => res.writeHead(status).end();
    const error = await errorOf(engine({ reference }).registerReference());
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe(
      `Irodori-TTS のサーバが認証を求めています（HTTP ${status}）。IRODORI_API_KEY を設定せずにサーバを起動してください`,
    );
    expect(fake.to(VOICES_PATH)).toHaveLength(1);
  });

  test("つながらない先は tts-unavailable で、接続先と起動の例を伝える", async () => {
    const { reference } = await withReference("Me.WAV");
    const url = await closedUrl();
    const error = await errorOf(engine({ url, reference }).registerReference());
    expect(error.code).toBe("tts-unavailable");
    expect(error.message).toBe(UNAVAILABLE(url));
  });
});

describe("irodoriRequestBody", () => {
  test("input は台本だけで、voice は none、声の説明・話し方・シードは irodori に入れる", () => {
    expect(irodoriRequestBody("こんにちは", { ...voice, speed: 1.2, model: "m-script" })).toEqual({
      model: "m-script",
      input: "こんにちは",
      voice: "none",
      response_format: "wav",
      speed: 1.2,
      irodori: { voice_caption: "落ち着いた、聞き取りやすい女性の声", style_caption: "穏やかに、はっきりと話す", seed: 42 },
    });
  });

  test("シードは書かれた値を JSON の整数で入れ、0 も省かない", () => {
    for (const seed of [0, 7, 2_147_483_647]) {
      const body = JSON.stringify(irodoriRequestBody("a", { ...voice, seed }));
      expect(body).toContain(`"seed":${seed}}`);
    }
  });

  test("話し方なしのときは style_caption を入れず、声の説明は書かれたまま（前後の空白も削らない）", () => {
    expect(irodoriRequestBody("a", { ...voice, voiceCaption: " 低めの声 ", styleCaption: "" })).toEqual({
      model: "irodori-tts",
      input: "a",
      voice: "none",
      response_format: "wav",
      speed: 1,
      irodori: { voice_caption: " 低めの声 ", seed: 42 },
    });
  });
});

describe("createIrodoriEngine", () => {
  test("/v1/audio/speech に JSON で送り、Authorization を付けず、返った WAV をそのまま返して長さを求める", async () => {
    const wav = irodoriWav(1.5);
    fake.respond = (res) => res.end(wav);
    const speech = await engine().synthesize("こんにちは", voice, 1);
    expect(Buffer.from(speech.wav).equals(Buffer.from(wav))).toBe(true);
    expect(speech.duration).toBe(1.5);
    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe(SPEECH_PATH);
    expect(request?.headers["content-type"]).toBe("application/json");
    expect(request?.headers).not.toHaveProperty("authorization");
    expect(JSON.parse(request?.body ?? "")).toEqual(irodoriRequestBody("こんにちは", voice));
  });

  test("話者の一覧は空で、サーバに要求しない", async () => {
    expect(await engine().speakers()).toEqual([]);
    expect(fake.requests).toHaveLength(0);
  });

  test("ほかのエンジンの声の設定は internal-error で、サーバに要求しない", async () => {
    const error = await errorOf(engine().synthesize("a", { ...DEFAULTS.voice }, 1));
    expect(error.code).toBe("internal-error");
    expect(fake.requests).toHaveLength(0);
  });

  test("503 は 5・10・20 秒を待って再試行し、知らせを1回ごとに1行出す（Retry-After は読まない）", async () => {
    fake.respond = (res, index) => {
      if (index < 3) res.writeHead(503, { "retry-after": "120" }).end("{}");
      else res.end(irodoriWav(1));
    };
    const speech = await engine().synthesize("a", voice, 1);
    expect(speech.duration).toBe(1);
    expect(fake.to(SPEECH_PATH)).toHaveLength(4);
    expect(stderr).toBe(
      [
        "Irodori-TTS のサーバがモデルを読み込み中か混み合っています。5秒待って再試行します（1/3）",
        "Irodori-TTS のサーバがモデルを読み込み中か混み合っています。10秒待って再試行します（2/3）",
        "Irodori-TTS のサーバがモデルを読み込み中か混み合っています。20秒待って再試行します（3/3）",
        "",
      ].join("\n"),
    );
  });

  test("503 が続けば4回で止めて、503 を入れた tts-failed", async () => {
    always(503, "{}");
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toContain("503");
    expect(fake.to(SPEECH_PATH)).toHaveLength(4);
  });

  test.each([400, 404, 422, 429, 500, 502, 504])("%d は再試行せずに、状態コードを入れた tts-failed", async (status) => {
    always(status, "");
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe(`Irodori-TTS のサーバが誤りを返しました（HTTP ${status}）`);
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
    expect(stderr).toBe("");
  });

  test.each([401, 403])("%d は認証を求められたことを伝え、本文の説明は入れない", async (status) => {
    always(status, JSON.stringify({ detail: "Invalid API key" }));
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe(
      `Irodori-TTS のサーバが認証を求めています（HTTP ${status}）。IRODORI_API_KEY を設定せずにサーバを起動してください`,
    );
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
  });

  test("誤りの本文の detail か error.message が文字列なら、先頭 200 文字（コードポイント）を入れる", async () => {
    always(400, JSON.stringify({ detail: "bad" }));
    expect((await errorOf(engine().synthesize("a", voice, 1))).message).toBe("Irodori-TTS のサーバが誤りを返しました（HTTP 400: bad）");

    always(400, JSON.stringify({ error: { message: "worse" } }));
    expect((await errorOf(engine().synthesize("a", voice, 1))).message).toBe("Irodori-TTS のサーバが誤りを返しました（HTTP 400: worse）");

    always(400, JSON.stringify({ detail: "𩸽".repeat(201) }));
    expect((await errorOf(engine().synthesize("a", voice, 1))).message).toBe(
      `Irodori-TTS のサーバが誤りを返しました（HTTP 400: ${"𩸽".repeat(200)}）`,
    );
  });

  test.each([
    ["detail が配列", JSON.stringify({ detail: [{ loc: ["body", "input"], msg: "field required" }] })],
    ["detail が空文字", JSON.stringify({ detail: "" })],
    ["error が文字列", JSON.stringify({ error: "bad" })],
    ["最上位が配列", JSON.stringify(["bad"])],
    ["JSON でない", "<html>bad</html>"],
  ])("誤りの本文の %s ときは状態コードだけにする", async (_name, body) => {
    always(422, body);
    expect((await errorOf(engine().synthesize("a", voice, 1))).message).toBe("Irodori-TTS のサーバが誤りを返しました（HTTP 422）");
  });

  test.each([
    ["0 バイト", new Uint8Array()],
    ["RIFF で始まらない", new TextEncoder().encode("not a wav file")],
    ["RIFF で始まるが WAV として読めない", new TextEncoder().encode("RIFFxxxxWAVE")],
    ["ヘッダーのない PCM", new Uint8Array(4800)],
  ])("%s 応答は、再試行せずに tts-failed でスライドの番号を伝える", async (_name, body) => {
    always(200, body);
    const error = await errorOf(engine().synthesize("a", voice, 3));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe("Irodori-TTS から WAV が返りませんでした（スライド 3）");
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
  });

  test.each([
    ["つながらない先", closedUrl],
    ["URL として読めない値", async () => "nope"],
  ])("%s は、/health でも合成の要求でも tts-unavailable で、接続先と起動の例を伝える", async (_name, makeUrl) => {
    const url = await makeUrl();
    for (const call of [() => engine({ url }).health(), () => engine({ url }).synthesize("a", voice, 1)]) {
      const error = await errorOf(call());
      expect(error.code).toBe("tts-unavailable");
      expect(error.message).toBe(UNAVAILABLE(url));
    }
    expect(stderr).toBe("");
  });
});

describe("health", () => {
  test("GET /health が 2xx ならよく、本文は読まない（JSON でなくてもよい）", async () => {
    fake.health = (res) => res.writeHead(204).end();
    await engine().health();
    fake.health = (res) => res.end("not json");
    await engine().health();
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([
      ["GET", HEALTH_PATH],
      ["GET", HEALTH_PATH],
    ]);
    expect(fake.requests[0]?.headers).not.toHaveProperty("authorization");
  });

  test.each([401, 404, 500, 503])("%d なら、再試行せずに状態コードを入れた tts-failed", async (status) => {
    fake.health = (res) => res.writeHead(status).end("{}");
    const error = await errorOf(engine().health());
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe(`Irodori-TTS のサーバが誤りを返しました（HTTP ${status}: GET /health）`);
    expect(fake.to(HEALTH_PATH)).toHaveLength(1);
  });
});

describe("openIrodoriEngine", () => {
  /** エンジンを開き、テストの終わりに閉じるよう覚えておく。 */
  async function open(...args: Parameters<typeof openIrodoriEngine>): Promise<TtsEngine> {
    const opened = await openIrodoriEngine(...args);
    engines.push(opened);
    return opened;
  }

  const context = (env: NodeJS.ProcessEnv) => ({
    env: { XDG_CONFIG_HOME: dir, ...env },
    stderr: (text: string) => {
      stderr += text;
    },
  });

  test("開くときに /health を1回だけ確かめ、合成のたびには確かめない", async () => {
    const opened = await open(voice, context({ IRODORI_URL: `${fake.url}/` }));
    await opened.synthesize("a", voice, 1);
    await opened.synthesize("b", voice, 2);
    expect(fake.to(HEALTH_PATH)).toHaveLength(1);
    expect(fake.to(SPEECH_PATH)).toHaveLength(2);
  });

  test("/health が誤りなら開かず、合成を頼まない", async () => {
    fake.health = (res) => res.writeHead(500).end();
    const error = await errorOf(openIrodoriEngine(voice, context({ IRODORI_URL: fake.url })));
    expect(error.code).toBe("tts-failed");
    expect(fake.to(SPEECH_PATH)).toHaveLength(0);
  });

  test("IRODORI_API_KEY があっても読まず、Authorization を付けない", async () => {
    const opened = await open(voice, context({ IRODORI_URL: fake.url, IRODORI_API_KEY: "test-dummy-key" }));
    await opened.synthesize("a", voice, 1);
    expect(fake.requests).toHaveLength(2);
    for (const request of fake.requests) {
      expect(request.headers).not.toHaveProperty("authorization");
      expect(JSON.stringify(request)).not.toContain("test-dummy-key");
    }
  });

  test("参照音声があれば、/health のあと、合成の前に1回だけ登録し、登録した声で合成する", async () => {
    const { voice: referenced, reference } = await withReference();
    const opened = await open(referenced, { ...context({ IRODORI_URL: fake.url }), reference });
    await opened.synthesize("a", referenced, 1);
    await opened.synthesize("b", referenced, 2);
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([
      ["GET", HEALTH_PATH],
      ["POST", VOICES_PATH],
      ["POST", SPEECH_PATH],
      ["POST", SPEECH_PATH],
    ]);
    for (const request of fake.to(SPEECH_PATH)) {
      expect(JSON.parse(request.body)).toMatchObject({ voice: REFERENCE_ID, irodori: { style_caption: "明るく" } });
      expect(JSON.parse(request.body).irodori).not.toHaveProperty("voice_caption");
    }
    expect(stderr).toBe("参照音声を使います: ref/me.wav。本人の許可がある声だけを使ってください\n");
  });

  test("/health が誤りなら、参照音声を登録せず、知らせる行も出さない", async () => {
    const { voice: referenced, reference } = await withReference();
    fake.health = (res) => res.writeHead(500).end();
    const error = await errorOf(openIrodoriEngine(referenced, { ...context({ IRODORI_URL: fake.url }), reference }));
    expect(error.code).toBe("tts-failed");
    expect(fake.to(VOICES_PATH)).toHaveLength(0);
    expect(stderr).toBe("");
  });

  test("登録が誤りなら開かず、合成を頼まない", async () => {
    const { voice: referenced, reference } = await withReference();
    fake.voices = (res) => res.writeHead(500).end();
    const error = await errorOf(openIrodoriEngine(referenced, { ...context({ IRODORI_URL: fake.url }), reference }));
    expect(error.message).toBe("参照音声をサーバに登録できませんでした（HTTP 500）");
    expect(fake.to(SPEECH_PATH)).toHaveLength(0);
  });

  test("参照音声を読まずに開こうとしたら internal-error で、サーバに要求しない", async () => {
    const { voice: referenced } = await withReference();
    const error = await errorOf(openIrodoriEngine(referenced, context({ IRODORI_URL: fake.url })));
    expect(error.code).toBe("internal-error");
    expect(fake.requests).toHaveLength(0);
  });

  test("合成の待ちは BANGER2MOVIE_IRODORI_TIMEOUT_MS から読み、/health と登録の待ちは変えない", async () => {
    const { voice: referenced, reference } = await withReference();
    fake.health = (res) => void setTimeout(() => res.end("{}"), 400);
    fake.voices = (res) => void setTimeout(() => res.writeHead(201).end("{}"), 400);
    fake.respond = () => undefined;
    const opened = await open(referenced, { ...context({ IRODORI_URL: fake.url, [IRODORI_TIMEOUT_MS_ENV]: "200" }), reference });
    const error = await errorOf(opened.synthesize("a", referenced, 1));
    expect(error.code).toBe("tts-timeout");
    expect(error.message).toContain("スライド 1 の合成が 0.2 秒で終わりませんでした");
  });

  test("再試行の待ちは BANGER2MOVIE_IRODORI_RETRY_WAIT_MS を 1 秒に当たるミリ秒として掛ける", async () => {
    fake.respond = (res, index) => (index === 0 ? res.writeHead(503).end() : res.end(irodoriWav(1)));
    const opened = await open(voice, context({ IRODORI_URL: fake.url, BANGER2MOVIE_IRODORI_RETRY_WAIT_MS: "1" }));
    const started = Date.now();
    await opened.synthesize("a", voice, 1);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(stderr).toContain("5秒待って再試行します（1/3）");
  });
});
