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
  GEMINI_STYLE_KEY_VERSION,
  GEMINI_DEFAULT_MODEL,
  GEMINI_DEFAULT_ORIGIN,
  GEMINI_TIMEOUT_MS,
  GEMINI_VOICES,
  geminiKeyParts,
  geminiRequestBody,
  geminiStyle,
  openGeminiEngine,
  readAudio,
  resolveGeminiModel,
  resolveGeminiOrigin,
  retryMsPerSecond,
} from "./gemini.js";
import { audioResponse, DUMMY_GEMINI_KEY, INTERACTIONS_PATH, quotaBody, sendJson, sentContent, silentPcm, startFakeGemini, type FakeGemini } from "./test-gemini.js";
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

function engine(options: { model?: string; timeoutMs?: number; origin?: string; now?: () => Date } = {}) {
  return createGeminiEngine({
    origin: options.origin ?? fake.url,
    model: options.model ?? "m-test",
    apiKey: DUMMY_GEMINI_KEY,
    msPerSecond: 1,
    timeoutMs: options.timeoutMs,
    now: options.now,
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

/** `retryDelay` を持つ `google.rpc.RetryInfo` の誤りの本文。 */
function retryInfo(retryDelay: unknown): unknown {
  return { error: { message: "quota", details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] } };
}

/** 標準エラーの行（最後の空行を除く）。 */
function stderrLines(): string[] {
  return stderr.split("\n").filter((line) => line !== "");
}

describe("geminiStyle", () => {
  test("指示と速さの句を、あるものだけ . でつなぐ。どちらもなければ空", () => {
    expect(geminiStyle(voice)).toBe("");
    expect(geminiStyle({ ...voice, instruction: "明るく" })).toBe("明るく");
    expect(geminiStyle({ ...voice, speed: 1.2 })).toBe("Speak at about 1.2x the normal speed");
    expect(geminiStyle({ ...voice, instruction: "明るく", speed: 0.5 })).toBe("明るく. Speak at about 0.5x the normal speed");
    expect(geminiStyle({ ...voice, instruction: "  " })).toBe("");
    expect(geminiStyle({ ...voice, instruction: " \t", speed: 1.2 })).toBe("Speak at about 1.2x the normal speed");
  });

  test("指示は書かれたままの文字列で入れる（前後の空白も削らない）", () => {
    expect(geminiStyle({ ...voice, instruction: " 明るく: 元気に " })).toBe(" 明るく: 元気に ");
  });
});

describe("geminiRequestBody", () => {
  test("台本は text にそのまま、話し方は annotations の style にだけ入れる", () => {
    expect(geminiRequestBody("こんにちは", { ...voice, instruction: "明るく", speed: 1.2 }, "m-test")).toEqual({
      model: "m-test",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: "こんにちは",
              annotations: [{ type: "speech_metadata", style: "明るく. Speak at about 1.2x the normal speed" }],
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: "Puck" }] },
    });
  });

  test("話し方が空のときは annotations を付けない", () => {
    for (const instruction of ["", "  "]) {
      expect(geminiRequestBody("こんにちは", { ...voice, instruction }, "m-test")).toEqual({
        model: "m-test",
        input: [{ type: "user_input", content: [{ type: "text", text: "こんにちは" }] }],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice: "Puck" }] },
      });
    }
  });
});

describe("createGeminiEngine", () => {
  test("interactions に声の名前・モデル・台本・話し方を送り、キーはヘッダーだけで送り、PCM を WAV にして長さを返す", async () => {
    const speech = await engine().synthesize("こんにちは", { ...voice, instruction: "明るく" }, 1);
    expect(speech.duration).toBe(1.5);
    expect(wavDuration(speech.wav)).toBe(1.5);
    expect(fake.requests).toHaveLength(1);
    const [request] = fake.requests;
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe(INTERACTIONS_PATH);
    expect(request?.headers["x-goog-api-key"]).toBe(DUMMY_GEMINI_KEY);
    expect(request?.url).not.toContain(DUMMY_GEMINI_KEY);
    expect(JSON.parse(request?.body ?? "")).toEqual(geminiRequestBody("こんにちは", { ...voice, instruction: "明るく" }, "m-test"));
    expect(sentContent(request!)).toEqual({ type: "text", text: "こんにちは", annotations: [{ type: "speech_metadata", style: "明るく" }] });
  });

  test("モデルの名前は path に入れず、書かれたまま本文の model で渡す", async () => {
    await engine({ model: "a/../b?x" }).synthesize("a", voice, 1);
    expect(fake.requests[0]?.url).toBe(INTERACTIONS_PATH);
    expect((JSON.parse(fake.requests[0]?.body ?? "") as { model: unknown }).model).toBe("a/../b?x");
  });

  test("500・503 は 2・4・8 秒を待って再試行し、知らせを1回ごとに1行出す", async () => {
    const statuses = [500, 503, 500];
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

  test("500・503 は Retry-After と retryDelay の秒を使い、60 秒で切り詰め、合計が 60 秒を超える前に止める", async () => {
    always(503, {}, { "retry-after": "120" });
    expect((await errorOf(engine().synthesize("a", voice, 1))).code).toBe("tts-failed");
    expect(stderr).toBe("Gemini が混み合っています。60秒待って再試行します（1/3）\n");
    expect(fake.requests).toHaveLength(2);

    stderr = "";
    fake.requests.length = 0;
    always(500, retryInfo("5s"));
    await errorOf(engine().synthesize("a", voice, 1));
    expect(stderrLines()[0]).toBe("Gemini が混み合っています。5秒待って再試行します（1/3）");
    expect(fake.requests).toHaveLength(4);
  });

  test("500・503 は、日時の形の Retry-After と読めない retryDelay を使わず、既定の待ちにする", async () => {
    always(500, retryInfo("soon"), { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" });
    await errorOf(engine().synthesize("a", voice, 1));
    expect(stderrLines()[0]).toBe("Gemini が混み合っています。2秒待って再試行します（1/3）");
  });

  test("429 は待ちの指定に 1 秒を足して待ち、続ける。Retry-After を retryDelay より先に使い、小数は切り上げる", async () => {
    const cases: { body: unknown; headers?: Record<string, string>; seconds: number }[] = [
      { body: retryInfo("5s"), seconds: 6 },
      { body: retryInfo("4.2s"), seconds: 6 },
      { body: retryInfo("30s"), headers: { "retry-after": "10" }, seconds: 11 },
      { body: { error: { message: "quota" } }, seconds: 61 },
    ];
    for (const { body, headers, seconds } of cases) {
      stderr = "";
      fake.requests.length = 0;
      fake.respond = (res, index) => {
        if (index === 0) sendJson(res, 429, body, headers);
        else res.setHeader("content-type", "application/json").end(audioResponse(silentPcm(1).toString("base64")));
      };
      expect((await engine().synthesize("a", voice, 1)).duration).toBe(1);
      expect(fake.requests).toHaveLength(2);
      expect(stderr).toBe(`Gemini の 1 分あたりの要求数の上限に達しました。${seconds}秒待って続けます（1/3）\n`);
    }
  });

  test("429 の待ちの指定が読めない・0 以下のときは 60 秒に 1 秒を足す", async () => {
    const cases: { body: unknown; headers?: Record<string, string> }[] = [
      { body: retryInfo("soon"), headers: { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" } },
      { body: retryInfo("0s") },
      { body: retryInfo("-5s") },
      { body: retryInfo("5") },
      { body: retryInfo(5) },
      { body: {}, headers: { "retry-after": "0" } },
      { body: {}, headers: { "retry-after": "-3" } },
      { body: undefined },
    ];
    for (const [index, { body, headers }] of cases.entries()) {
      stderr = "";
      always(429, body, headers);
      await errorOf(engine().synthesize("a", voice, 1));
      expect(stderrLines()[0], String(index)).toBe("Gemini の 1 分あたりの要求数の上限に達しました。61秒待って続けます（1/3）");
    }
  });

  test("429 の待ちが 65 秒を超えるときは、待たずに1回で止めて tts-quota-exceeded。65 秒ちょうどは待って続ける", async () => {
    const stops: { body: unknown; headers?: Record<string, string> }[] = [
      { body: retryInfo("300s") },
      { body: retryInfo("65s") },
      { body: retryInfo("64.5s") },
      { body: retryInfo("99999999999999999999999s") },
      { body: {}, headers: { "retry-after": "300" } },
      { body: {}, headers: { "retry-after": "65" } },
    ];
    for (const [index, { body, headers }] of stops.entries()) {
      stderr = "";
      fake.requests.length = 0;
      always(429, body, headers);
      const error = await errorOf(engine().synthesize("a", voice, 1));
      expect(error.code, String(index)).toBe("tts-quota-exceeded");
      expect(fake.requests, String(index)).toHaveLength(1);
      expect(stderr, String(index)).toBe("");
    }

    fake.requests.length = 0;
    always(429, retryInfo("64s"));
    await errorOf(engine().synthesize("a", voice, 1));
    expect(stderrLines()[0]).toBe("Gemini の 1 分あたりの要求数の上限に達しました。65秒待って続けます（1/3）");
    expect(fake.requests).toHaveLength(4);
  });

  test("日の上限（quotaId に PerDay）は待ちが短くても1回で止め、回数と再開できる手元の時刻を文言に入れる", async () => {
    const DAILY = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
    // 手元の時刻で 2026-12-08 10:00:30。
    const now = (): Date => new Date(2026, 11, 8, 10, 0, 30);
    const tail = " 以降にもう一度実行してください。作り終えたスライドの音声は残るので、次は続きから作れます（HTTP 429）";
    const cases: { body: unknown; headers?: Record<string, string>; message: string }[] = [
      // 19074 秒 = 5 時間 17 分 54 秒。10:00:30 に足すと 15:18:24 で、分に切り上げて 15:19。
      { body: quotaBody(DAILY, "10", "19074s"), message: `今日の Gemini の無料枠（1 日 10 回）を使い切りました。2026-12-08 15:19${tail}` },
      { body: quotaBody(DAILY, 10, "5s"), message: `今日の Gemini の無料枠（1 日 10 回）を使い切りました。2026-12-08 10:01${tail}` },
      { body: quotaBody(DAILY, undefined, "30s"), message: `今日の Gemini の無料枠を使い切りました。2026-12-08 10:01${tail}` },
      { body: quotaBody(DAILY, "ten", "30s"), message: `今日の Gemini の無料枠を使い切りました。2026-12-08 10:01${tail}` },
      { body: quotaBody(DAILY, "10"), message: `今日の Gemini の無料枠（1 日 10 回）を使い切りました。明日（太平洋時間の 0 時）${tail}` },
      { body: quotaBody(DAILY, "10", "0s"), message: `今日の Gemini の無料枠（1 日 10 回）を使い切りました。明日（太平洋時間の 0 時）${tail}` },
      // Retry-After を retryDelay より先に使う。50400 秒 = 14 時間で、日をまたぐ。
      { body: quotaBody(DAILY, "10", "5s"), headers: { "retry-after": "50400" }, message: `今日の Gemini の無料枠（1 日 10 回）を使い切りました。2026-12-09 00:01${tail}` },
      // quotaId がなくても、65 秒を超える待ちは日の上限として扱う。
      { body: retryInfo("300s"), message: `今日の Gemini の無料枠を使い切りました。2026-12-08 10:06${tail}` },
      // 1 分あたりの quotaId の quotaValue は回数に使わない。
      { body: quotaBody("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "3", "300s"), message: `今日の Gemini の無料枠を使い切りました。2026-12-08 10:06${tail}` },
    ];
    for (const [index, { body, headers, message }] of cases.entries()) {
      stderr = "";
      fake.requests.length = 0;
      always(429, body, headers);
      const error = await errorOf(engine({ now }).synthesize("a", voice, 1));
      expect(error.code, String(index)).toBe("tts-quota-exceeded");
      expect(error.message, String(index)).toBe(message);
      expect(fake.requests, String(index)).toHaveLength(1);
      expect(stderr, String(index)).toBe("");
    }
  });

  test("1 分あたりの quotaId（PerDay を含まない）で待ちが短ければ、待って続ける", async () => {
    fake.respond = (res, index) =>
      index === 0
        ? sendJson(res, 429, quotaBody("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "3", "20s"))
        : res.setHeader("content-type", "application/json").end(audioResponse(silentPcm(1).toString("base64")));
    await engine().synthesize("a", voice, 1);
    expect(stderrLines()).toEqual(["Gemini の 1 分あたりの要求数の上限に達しました。21秒待って続けます（1/3）"]);
    expect(fake.requests).toHaveLength(2);
  });

  test("429 が続けば4回で止めて tts-quota-exceeded。429 の待ちは 500・503 の合計の上限に足さない", async () => {
    always(429, retryInfo("40s"));
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-quota-exceeded");
    expect(error.message).toBe("Gemini の割り当て（クォータ）を超えました。しばらく待つか、Google AI Studio で利用の枠を確かめてください（HTTP 429）");
    expect(fake.requests).toHaveLength(4);
    expect(stderrLines()).toEqual([1, 2, 3].map((n) => `Gemini の 1 分あたりの要求数の上限に達しました。41秒待って続けます（${n}/3）`));
  });

  test("429 と 500 が混ざるとき、回数は共通で数え、最後の応答の状態コードで誤りを決める", async () => {
    fake.respond = (res, index) => (index === 0 ? sendJson(res, 429, retryInfo("59s")) : sendJson(res, 500, {}, { "retry-after": "30" }));
    const error = await errorOf(engine().synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toContain("500");
    // 429 の 60 秒は合計に入らないので、500 の 30 秒を 2 回待てる。
    expect(stderrLines()).toEqual([
      "Gemini の 1 分あたりの要求数の上限に達しました。60秒待って続けます（1/3）",
      "Gemini が混み合っています。30秒待って再試行します（2/3）",
      "Gemini が混み合っています。30秒待って再試行します（3/3）",
    ]);
    expect(fake.requests).toHaveLength(4);

    stderr = "";
    fake.requests.length = 0;
    fake.respond = (res, index) => (index < 3 ? sendJson(res, 500, {}) : sendJson(res, 429, {}));
    expect((await errorOf(engine().synthesize("a", voice, 1))).code).toBe("tts-quota-exceeded");
    expect(fake.requests).toHaveLength(4);
  });

  test("RIFF で始まるが WAV として読めない音声は、再試行せずに status を入れた tts-failed", async () => {
    fake.respond = (res) => res.setHeader("content-type", "application/json").end(audioResponse(Buffer.from("RIFFxxxx").toString("base64")));
    const error = await errorOf(engine().synthesize("a", voice, 3));
    expect(error.code).toBe("tts-failed");
    expect(error.message).toBe("Gemini から音声が返りませんでした（スライド 3、finishReason: completed）");
    expect(fake.requests).toHaveLength(1);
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

  test("mime_type の rate をサンプリング周波数にし、なければ 24000", () => {
    const wav16k = readAudio(JSON.parse(audioResponse(pcm, "audio/L16;codec=pcm;rate=16000")), 1);
    expect(new DataView(wav16k.buffer).getUint32(24, true)).toBe(16000);
    expect(wavDuration(wav16k)).toBe(0.5);
    for (const mimeType of [undefined, "audio/L16", "audio/L16;rate=0", "audio/L16;rate=-1", "audio/L16;rate=99999999999999999999"]) {
      const wav = readAudio(JSON.parse(audioResponse(pcm, mimeType)), 1);
      expect(new DataView(wav.buffer).getUint32(24, true), String(mimeType)).toBe(24000);
    }
  });

  test("先頭が RIFF なら、mime_type によらず受け取ったバイト列をそのまま使う", () => {
    const wav = makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1.25 });
    for (const mimeType of [undefined, "audio/wav", "audio/L16;rate=16000"]) {
      const result = readAudio(JSON.parse(audioResponse(Buffer.from(wav).toString("base64"), mimeType)), 1);
      expect(Buffer.from(result).equals(Buffer.from(wav)), String(mimeType)).toBe(true);
    }
  });

  test("model_output の音声の content を順に集め、最後のものを使う", () => {
    const first = silentPcm(0.5).toString("base64");
    const last = silentPcm(1).toString("base64");
    expect(wavDuration(readAudio(JSON.parse(audioResponse([first, last])), 1))).toBe(1);
    const steps = {
      status: "completed",
      steps: [
        { type: "model_output", content: [{ type: "text", text: "no" }, { type: "audio", data: first }] },
        { type: "thought", content: [{ type: "audio", data: first }] },
        { type: "model_output", content: [{ type: "audio", data: last }, { type: "text", text: "no" }] },
        { type: "user_input", content: [{ type: "audio", data: first }] },
      ],
    };
    expect(wavDuration(readAudio(steps, 1))).toBe(1);
  });

  test("音声の content がない・base64 でない・0 バイトのときは、スライドの番号と status を入れた tts-failed", () => {
    const cases: [unknown, string][] = [
      [{ status: "failed", steps: [{ type: "model_output", content: [{ type: "text", text: "no" }] }] }, "finishReason: failed"],
      [{ status: "failed" }, "finishReason: failed"],
      [{ steps: [] }, "finishReason: なし"],
      [{ status: 1, steps: "x" }, "finishReason: なし"],
      [{ steps: [{ type: "user_input", content: [{ type: "audio", data: pcm }] }] }, "finishReason: なし"],
      [{ status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", data: 1 }] }] }, "finishReason: completed"],
      [JSON.parse(audioResponse("not base64!")), "finishReason: completed"],
      [JSON.parse(audioResponse("")), "finishReason: completed"],
      [JSON.parse(audioResponse([pcm, ""])), "finishReason: completed"],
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

  test("音声のキーの値はエンジン・モデル・声の名前・指示・速さの順で、話し方が空でないときだけ最後に版を足す", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    expect(GEMINI_STYLE_KEY_VERSION).toBe("speech-metadata-v1");
    expect(await geminiKeyParts(voice, env)).toEqual(["gemini", GEMINI_DEFAULT_MODEL, "Puck", "", 1]);
    expect(await geminiKeyParts({ ...voice, instruction: "  " }, env)).toEqual(["gemini", GEMINI_DEFAULT_MODEL, "Puck", "  ", 1]);
    expect(await geminiKeyParts({ ...voice, instruction: "明るく" }, env)).toEqual(["gemini", GEMINI_DEFAULT_MODEL, "Puck", "明るく", 1, "speech-metadata-v1"]);
    expect(await geminiKeyParts({ ...voice, speed: 1.2 }, env)).toEqual(["gemini", GEMINI_DEFAULT_MODEL, "Puck", "", 1.2, "speech-metadata-v1"]);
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
    expect(fake.requests[0]?.url).toBe(INTERACTIONS_PATH);
    expect((JSON.parse(fake.requests[0]?.body ?? "") as { model: unknown }).model).toBe(GEMINI_DEFAULT_MODEL);
  });
});
