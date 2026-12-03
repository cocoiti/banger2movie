import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import type { GeminiVoice } from "../script.js";
import { SpeakerNotFoundError } from "./engine.js";
import {
  createGeminiEngine,
  GEMINI_DEFAULT_MODEL,
  GEMINI_DEFAULT_ORIGIN,
  GEMINI_TIMEOUT_MS,
  GEMINI_VOICES,
  geminiKeyParts,
  geminiPrompt,
  openGeminiEngine,
  readAudio,
  resolveGeminiModel,
  resolveGeminiOrigin,
  retryMsPerSecond,
} from "./gemini.js";
import { audioResponse, DUMMY_GEMINI_KEY, sendJson, sentText, silentPcm, startFakeGemini, type FakeGemini } from "./test-gemini.js";
import { makeWav } from "./test-wav.js";
import { wavDuration } from "./wav.js";

const voice: GeminiVoice = { engine: "gemini", speaker: "Puck", speed: 1, instruction: "", model: undefined };

let fake: FakeGemini;
let stderr: string;

beforeEach(async () => {
  fake = await startFakeGemini();
  stderr = "";
});

afterEach(async () => {
  await fake.close();
});

function engine(options: { model?: string; timeoutMs?: number; origin?: string } = {}) {
  return createGeminiEngine({
    origin: options.origin ?? fake.url,
    model: options.model ?? "m-test",
    apiKey: DUMMY_GEMINI_KEY,
    msPerSecond: 1,
    timeoutMs: options.timeoutMs,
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

/** いつも同じ状態コードと本文で応える。 */
function always(status: number, body: unknown, headers: Record<string, string> = {}): void {
  fake.respond = (res) => sendJson(res, status, body, headers);
}

describe("geminiPrompt", () => {
  test("指示と速さの指定を . でつなぎ、: のあとに台本を置く。どちらもなければ台本だけ", () => {
    expect(geminiPrompt("台本", voice)).toBe("台本");
    expect(geminiPrompt("台本", { ...voice, instruction: "明るく" })).toBe("明るく: 台本");
    expect(geminiPrompt("台本", { ...voice, speed: 1.2 })).toBe("Speak at about 1.2x the normal speed: 台本");
    expect(geminiPrompt("台本", { ...voice, instruction: "明るく", speed: 0.5 })).toBe("明るく. Speak at about 0.5x the normal speed: 台本");
    expect(geminiPrompt("台本", { ...voice, instruction: "  " })).toBe("台本");
  });
});

describe("createGeminiEngine", () => {
  test("generateContent に声の名前と送る文を送り、キーはヘッダーだけで送り、PCM を WAV にして長さを返す", async () => {
    const speech = await engine().synthesize("こんにちは", { ...voice, instruction: "明るく" }, 1);
    expect(speech.duration).toBe(1.5);
    expect(wavDuration(speech.wav)).toBe(1.5);
    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe("/v1beta/models/m-test:generateContent");
    expect(request?.headers["x-goog-api-key"]).toBe(DUMMY_GEMINI_KEY);
    expect(request?.url).not.toContain(DUMMY_GEMINI_KEY);
    expect(JSON.parse(request?.body ?? "")).toEqual({
      contents: [{ parts: [{ text: "明るく: こんにちは" }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } } },
    });
    expect(sentText(request!)).toBe("明るく: こんにちは");
  });

  test("モデルの名前は path の1つの区切りに収める", async () => {
    await engine({ model: "a/../b?x" }).synthesize("a", voice, 1);
    expect(fake.requests[0]?.url).toBe("/v1beta/models/a%2F..%2Fb%3Fx:generateContent");
  });

  test("429・500・503 は 2・4・8 秒を待って再試行し、知らせを1回ごとに1行出す", async () => {
    const statuses = [429, 500, 503];
    fake.respond = (res, index) => {
      const status = statuses[index];
      if (status === undefined) res.setHeader("content-type", "application/json").end(audioResponse(silentPcm(1).toString("base64")));
      else sendJson(res, status, { error: { message: "busy" } });
    };
    const speech = await engine().synthesize("a", voice, 1);
    expect(speech.duration).toBe(1);
    expect(fake.requests).toHaveLength(4);
    expect(stderr).toBe(
      [
        "Gemini が混み合っています。2秒待って再試行します（1/3）",
        "Gemini が混み合っています。4秒待って再試行します（2/3）",
        "Gemini が混み合っています。8秒待って再試行します（3/3）",
        "",
      ].join("\n"),
    );
  });

  test("429 が続けば4回で止めて tts-quota-exceeded", async () => {
    always(429, { error: { message: "quota" } });
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-quota-exceeded");
    expect(error.message).toContain("HTTP 429");
    expect(fake.requests).toHaveLength(4);
  });

  test("500・503 が続けば4回で止めて、状態コードを入れた tts-failed", async () => {
    for (const status of [500, 503]) {
      fake.requests.length = 0;
      always(status, {});
      const error = await errorOf(engine().synthesize("a", voice, 1));
      expect(error.code).toBe("tts-failed");
      expect(error.message).toContain(String(status));
      expect(fake.requests).toHaveLength(4);
    }
  });

  test("Retry-After と retryDelay の秒を使い、60 秒で切り詰め、合計が 60 秒を超える前に止める", async () => {
    always(429, {}, { "retry-after": "120" });
    expect((await errorOf(engine().synthesize("a", voice, 1))).code).toBe("tts-quota-exceeded");
    expect(stderr).toBe("Gemini が混み合っています。60秒待って再試行します（1/3）\n");
    expect(fake.requests).toHaveLength(2);

    stderr = "";
    fake.requests.length = 0;
    always(429, { error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "5s" }] } });
    await errorOf(engine().synthesize("a", voice, 1));
    expect(stderr.split("\n")[0]).toBe("Gemini が混み合っています。5秒待って再試行します（1/3）");
    expect(fake.requests).toHaveLength(4);
  });

  test("日時の形の Retry-After と読めない retryDelay は使わず、既定の待ちにする", async () => {
    always(429, { error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "soon" }] } }, {
      "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT",
    });
    await errorOf(engine().synthesize("a", voice, 1));
    expect(stderr.split("\n")[0]).toBe("Gemini が混み合っています。2秒待って再試行します（1/3）");
  });

  test("400 は応答の error.message を入れた tts-failed で、再試行しない", async () => {
    always(400, { error: { message: "bad request" } });
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe("Gemini が誤りを返しました（HTTP 400: bad request）");
    expect(fake.requests).toHaveLength(1);
  });

  test("401・403・API_KEY_INVALID の 400 は API キーが使えない tts-failed で、再試行しない", async () => {
    const cases: [number, unknown][] = [
      [401, {}],
      [403, {}],
      [400, { error: { message: "key", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }] } }],
    ];
    for (const [status, body] of cases) {
      fake.requests.length = 0;
      always(status, body);
      const error = await errorOf(engine().synthesize("a", voice, 1));
      expect(error.code).toBe("tts-failed");
      expect(error.message).toBe(`Gemini の API キーが使えません（HTTP ${status}）。キーを確かめてください`);
      expect(fake.requests).toHaveLength(1);
    }
  });

  test("404 はモデルの名前を入れた tts-failed", async () => {
    always(404, {});
    const error = await errorOf(engine({ model: "m-none" }).synthesize("a", voice, 1));
    expect(error.message).toBe("モデルが見つかりません: m-none。voice.model か config set geminiModel で変えてください");
    expect(fake.requests).toHaveLength(1);
  });

  test("誤りの応答の error.message にキーがあれば *** に伏せる", async () => {
    always(400, { error: { message: `bad key ${DUMMY_GEMINI_KEY}` } });
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.message).toContain("bad key ***");
    expect(error.message).not.toContain(DUMMY_GEMINI_KEY);
  });

  test("つながらない・タイムアウトしたときは接続先を入れた tts-unavailable", async () => {
    const url = await closedUrl();
    const error = await errorOf(engine({ origin: url }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-unavailable");
    expect(error.message).toBe(`Gemini につながりません。ネットワークを確かめてから、もう一度実行してください（接続先: ${url}）`);
    fake.respond = () => undefined;
    const timeout = await errorOf(engine({ timeoutMs: 50 }).synthesize("a", voice, 1));
    expect(timeout.code).toBe("tts-unavailable");
  });

  test("タイムアウトの既定は 120 秒", () => {
    expect(GEMINI_TIMEOUT_MS).toBe(120_000);
  });

  test("声の名前の一覧は固定の表の 30 の名前", async () => {
    const speakers = await engine().speakers();
    expect(speakers).toHaveLength(30);
    expect(speakers.map((s) => s.name)).toEqual([...GEMINI_VOICES]);
    expect(speakers.every((s) => s.styles.length === 0)).toBe(true);
  });
});

describe("readAudio", () => {
  const pcm = silentPcm(0.5, 16000).toString("base64");

  test("mimeType の rate をサンプリング周波数にし、なければ 24000", () => {
    const wav16k = readAudio(JSON.parse(audioResponse(pcm, "audio/L16;codec=pcm;rate=16000")), 1);
    expect(new DataView(wav16k.buffer).getUint32(24, true)).toBe(16000);
    expect(wavDuration(wav16k)).toBe(0.5);
    const wavDefault = readAudio(JSON.parse(audioResponse(pcm, "audio/L16")), 1);
    expect(new DataView(wavDefault.buffer).getUint32(24, true)).toBe(24000);
    const wavZero = readAudio(JSON.parse(audioResponse(pcm, "audio/L16;rate=0")), 1);
    expect(new DataView(wavZero.buffer).getUint32(24, true)).toBe(24000);
  });

  test("mimeType が WAV なら、受け取ったバイト列をそのまま使う", () => {
    const wav = makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1.25 });
    const result = readAudio(JSON.parse(audioResponse(Buffer.from(wav).toString("base64"), "audio/wav")), 1);
    expect(Buffer.from(result).equals(Buffer.from(wav))).toBe(true);
  });

  test("inlineData がない・base64 でない・0 バイトのときは、スライドの番号と finishReason を入れた tts-failed", () => {
    const cases: [unknown, string][] = [
      [{ candidates: [{ content: { parts: [{ text: "no" }] }, finishReason: "SAFETY" }] }, "finishReason: SAFETY"],
      [{ candidates: [] }, "finishReason: なし"],
      [JSON.parse(audioResponse("not base64!")), "finishReason: STOP"],
      [JSON.parse(audioResponse("")), "finishReason: STOP"],
      [undefined, "finishReason: なし"],
    ];
    for (const [body, reason] of cases) {
      let error: unknown;
      try {
        readAudio(body, 2);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(CliError);
      expect((error as CliError).code).toBe("tts-failed");
      expect((error as CliError).message).toBe(`Gemini から音声が返りませんでした（スライド 2、${reason}）`);
    }
  });
});

describe("設定と環境変数", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "banger2movie-gemini-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("モデルは voice.model・設定の geminiModel・既定の順", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    expect(await resolveGeminiModel(voice, env)).toBe(GEMINI_DEFAULT_MODEL);
    await mkdir(join(dir, "banger2movie"), { recursive: true });
    await writeFile(join(dir, "banger2movie", "config.yaml"), "geminiModel: m-config\n");
    expect(await resolveGeminiModel(voice, env)).toBe("m-config");
    expect(await resolveGeminiModel({ ...voice, model: "m-script" }, env)).toBe("m-script");
  });

  test("音声のキーの値はエンジン・モデル・声の名前・指示・速さの順", async () => {
    expect(await geminiKeyParts({ ...voice, instruction: "明るく", speed: 1.2 }, { XDG_CONFIG_HOME: dir })).toEqual([
      "gemini",
      GEMINI_DEFAULT_MODEL,
      "Puck",
      "明るく",
      1.2,
    ]);
  });

  test("origin は環境変数が空でなければそれ（末尾の / を除く）、なければ既定", () => {
    expect(resolveGeminiOrigin({})).toBe(GEMINI_DEFAULT_ORIGIN);
    expect(resolveGeminiOrigin({ BANGER2MOVIE_GEMINI_API_URL: "" })).toBe(GEMINI_DEFAULT_ORIGIN);
    expect(resolveGeminiOrigin({ BANGER2MOVIE_GEMINI_API_URL: "http://h:1//" })).toBe("http://h:1");
  });

  test("再試行の 1 秒に当たるミリ秒は正の整数のときだけ使い、ほかは 1000", () => {
    expect(retryMsPerSecond({})).toBe(1000);
    expect(retryMsPerSecond({ BANGER2MOVIE_GEMINI_RETRY_WAIT_MS: "1" })).toBe(1);
    for (const value of ["", "0", "-1", "1.5", "abc", "99999999999999999999"]) {
      expect(retryMsPerSecond({ BANGER2MOVIE_GEMINI_RETRY_WAIT_MS: value }), value).toBe(1000);
    }
  });

  test("開くときに、API キーがない・空白だけなら gemini-api-key-missing、続けて声の名前を確かめる", async () => {
    const context = (key?: string) => ({
      env: { XDG_CONFIG_HOME: dir, BANGER2MOVIE_GEMINI_API_URL: fake.url, ...(key === undefined ? {} : { GEMINI_API_KEY: key }) },
      stderr: () => undefined,
    });
    for (const key of [undefined, "", "  \t"]) {
      const error = await errorOf(openGeminiEngine({ ...voice, speaker: "ずんだもん" }, context(key)));
      expect(error.code).toBe("gemini-api-key-missing");
      expect(error.message).toBe("Gemini の API キーがありません。環境変数 GEMINI_API_KEY に設定してから、もう一度実行してください");
    }
    const notFound = await errorOf(openGeminiEngine({ ...voice, speaker: "kore" }, context(DUMMY_GEMINI_KEY)));
    expect(notFound).toBeInstanceOf(SpeakerNotFoundError);
    expect((notFound as SpeakerNotFoundError).heading).toBe("使える声の名前:");
    expect(fake.requests).toHaveLength(0);

    const opened = await openGeminiEngine(voice, context(` ${DUMMY_GEMINI_KEY} `));
    await opened.synthesize("a", voice, 1);
    expect(fake.requests[0]?.headers["x-goog-api-key"]).toBe(DUMMY_GEMINI_KEY);
    expect(fake.requests[0]?.url).toBe(`/v1beta/models/${GEMINI_DEFAULT_MODEL}:generateContent`);
  });
});
