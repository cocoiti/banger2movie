import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { DEFAULTS, type IrodoriVoice } from "../script.js";
import {
  createIrodoriEngine,
  IRODORI_DEFAULT_MODEL,
  IRODORI_DEFAULT_URL,
  IRODORI_HEALTH_TIMEOUT_MS,
  IRODORI_SYNTHESIS_TIMEOUT_MS,
  irodoriKeyParts,
  irodoriRequestBody,
  openIrodoriEngine,
  resolveIrodoriUrl,
} from "./irodori.js";
import { HEALTH_PATH, irodoriWav, SPEECH_PATH, startFakeIrodori, type FakeIrodori } from "./test-irodori.js";

const voice: IrodoriVoice = { ...DEFAULTS.irodoriVoice, model: undefined };

let fake: FakeIrodori;
let stderr: string;
let dir: string;

beforeEach(async () => {
  fake = await startFakeIrodori();
  stderr = "";
  dir = await mkdtemp(join(tmpdir(), "banger2movie-irodori-"));
});

afterEach(async () => {
  await fake.close();
  await rm(dir, { recursive: true, force: true });
});

function engine(options: { url?: string; timeoutMs?: number; healthTimeoutMs?: number } = {}) {
  return createIrodoriEngine({
    url: options.url ?? fake.url,
    msPerSecond: 1,
    timeoutMs: options.timeoutMs,
    healthTimeoutMs: options.healthTimeoutMs,
    stderr: (text) => {
      stderr += text;
    },
  });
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
  test("合成の要求は 600 秒、/health は 30 秒", () => {
    expect(IRODORI_SYNTHESIS_TIMEOUT_MS).toBe(600_000);
    expect(IRODORI_HEALTH_TIMEOUT_MS).toBe(30_000);
  });

  test("合成の要求が時間内に返らなければ、再試行せずに tts-unavailable", async () => {
    fake.respond = () => undefined;
    const error = await errorOf(engine({ timeoutMs: 50 }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-unavailable");
    expect(error.message).toBe(UNAVAILABLE(fake.url));
    expect(fake.to(SPEECH_PATH)).toHaveLength(1);
  });

  test("/health が時間内に返らなければ tts-unavailable", async () => {
    fake.health = () => undefined;
    const error = await errorOf(engine({ healthTimeoutMs: 50 }).health());
    expect(error.code).toBe("tts-unavailable");
    expect(fake.to(HEALTH_PATH)).toHaveLength(1);
  });
});

describe("irodoriKeyParts", () => {
  test("エンジン・モデル・声の説明・話し方・参照音声の欄（空）・速さの順で、モデルは既定で埋める", () => {
    expect(IRODORI_DEFAULT_MODEL).toBe("irodori-tts");
    expect(irodoriKeyParts(voice)).toEqual(["irodori", "irodori-tts", "落ち着いた、聞き取りやすい女性の声", "穏やかに、はっきりと話す", "", 1]);
    expect(irodoriKeyParts({ engine: "irodori", speed: 1.2, model: "m", voiceCaption: "低め", styleCaption: "" })).toEqual(["irodori", "m", "低め", "", "", 1.2]);
  });
});

describe("irodoriRequestBody", () => {
  test("input は台本だけで、voice は none、声の説明と話し方は irodori に入れる", () => {
    expect(irodoriRequestBody("こんにちは", { ...voice, speed: 1.2, model: "m-script" })).toEqual({
      model: "m-script",
      input: "こんにちは",
      voice: "none",
      response_format: "wav",
      speed: 1.2,
      irodori: { voice_caption: "落ち着いた、聞き取りやすい女性の声", style_caption: "穏やかに、はっきりと話す" },
    });
  });

  test("話し方なしのときは style_caption を入れず、声の説明は書かれたまま（前後の空白も削らない）", () => {
    expect(irodoriRequestBody("a", { ...voice, voiceCaption: " 低めの声 ", styleCaption: "" })).toEqual({
      model: "irodori-tts",
      input: "a",
      voice: "none",
      response_format: "wav",
      speed: 1,
      irodori: { voice_caption: " 低めの声 " },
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
  const context = (env: NodeJS.ProcessEnv) => ({
    env: { XDG_CONFIG_HOME: dir, ...env },
    stderr: (text: string) => {
      stderr += text;
    },
  });

  test("開くときに /health を1回だけ確かめ、合成のたびには確かめない", async () => {
    const opened = await openIrodoriEngine(voice, context({ IRODORI_URL: `${fake.url}/` }));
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
    const opened = await openIrodoriEngine(voice, context({ IRODORI_URL: fake.url, IRODORI_API_KEY: "test-dummy-key" }));
    await opened.synthesize("a", voice, 1);
    expect(fake.requests).toHaveLength(2);
    for (const request of fake.requests) {
      expect(request.headers).not.toHaveProperty("authorization");
      expect(JSON.stringify(request)).not.toContain("test-dummy-key");
    }
  });

  test("再試行の待ちは BANGER2MOVIE_IRODORI_RETRY_WAIT_MS を 1 秒に当たるミリ秒として掛ける", async () => {
    fake.respond = (res, index) => (index === 0 ? res.writeHead(503).end() : res.end(irodoriWav(1)));
    const opened = await openIrodoriEngine(voice, context({ IRODORI_URL: fake.url, BANGER2MOVIE_IRODORI_RETRY_WAIT_MS: "1" }));
    const started = Date.now();
    await opened.synthesize("a", voice, 1);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(stderr).toContain("5秒待って再試行します（1/3）");
  });
});
