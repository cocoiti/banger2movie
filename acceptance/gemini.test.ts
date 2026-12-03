import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, Sandbox } from "./helpers/cli.js";
import { probe } from "./helpers/ffmpeg.js";
import { audioReply, errorReply, sentText, sentVoiceName, silentPcm, startGemini, type FakeGemini, type GeminiReply } from "./helpers/gemini.js";
import { deadUrl, startEngine as startVoicevox, type FakeEngine } from "./helpers/voicevox.js";
import { SOURCE, writeWork, type SlideSpec } from "./helpers/work.js";

// render は子プロセスで ffmpeg まで動かすので、既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 30_000 });

// 本物の形（AIza…）にしないダミーのキー。
const KEY = "dummy-gemini-key-for-acceptance";

let sandbox: Sandbox;
let work: string;
const gemini: FakeGemini[] = [];
const voicevox: FakeEngine[] = [];

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  await mkdir(join(work, "slides"), { recursive: true });
});

afterEach(async () => {
  await Promise.all([...gemini.splice(0).map((g) => g.close()), ...voicevox.splice(0).map((v) => v.close())]);
  await sandbox.dispose();
});

async function startFake(reply?: FakeGemini["reply"]): Promise<FakeGemini> {
  const fake = await startGemini(reply);
  gemini.push(fake);
  return fake;
}

async function startVoicevoxFake(): Promise<FakeEngine> {
  const engine = await startVoicevox();
  voicevox.push(engine);
  return engine;
}

const twoSlides: SlideSpec[] = [{ narration: "一枚目の台本" }, { narration: "二枚目の台本" }];
const GEMINI_VOICE = "voice:\n  engine: gemini\n";

function writeScript(slides: SlideSpec[], voice = GEMINI_VOICE): Promise<void> {
  return writeWork(work, slides, `video:\n  width: 320\n  height: 180\n${voice}`);
}

/** 既定では、キーと模した Gemini の URL を渡す。`undefined` を渡した環境変数は外す。 */
function render(fake: { url: string } | string, extra: string[] = [], env: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    PATH: process.env.PATH ?? "",
    GEMINI_API_KEY: KEY,
    BANGER2MOVIE_GEMINI_API_URL: typeof fake === "string" ? fake : fake.url,
    BANGER2MOVIE_GEMINI_RETRY_WAIT_MS: "1",
    ...env,
  };
  const merged = Object.fromEntries(Object.entries(base).filter((entry): entry is [string, string] => entry[1] !== undefined));
  return sandbox.run(["render", work, ...extra], { env: merged });
}

interface Err {
  ok: boolean;
  error: { code: string; message: string };
}

async function renderError(fake: { url: string } | string, env: Record<string, string | undefined> = {}) {
  const result = await render(fake, ["--json"], env);
  return { ...result, json: parseSingleJson(result.stdout) as unknown as Err };
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function audioFiles(): Promise<string[]> {
  return (await readdir(join(work, "audio")).catch(() => [])).sort();
}

async function readJson(name: string): Promise<{ key: string; duration: number }> {
  return JSON.parse(await readFile(join(work, "audio", name), "utf8")) as { key: string; duration: number };
}

const MODEL_PATH = "/v1beta/models/gemini-3.8-flash-tts:generateContent";

describe("Gemini で音声を作る", () => {
  test("TTS-021: gemini・Puck・指示ありの2枚から音声ができ、模した Gemini に2回届き、声・台本・指示が本文に入る", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speaker: Puck\n  instruction: 明るく\n");
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    for (const n of ["001", "002"]) {
      expect(await exists(join(work, "audio", `${n}.wav`))).toBe(true);
      const info = await readJson(`${n}.json`);
      expect(typeof info.key).toBe("string");
      expect(typeof info.duration).toBe("number");
    }
    expect(fake.requests).toHaveLength(2);
    for (const [i, request] of fake.requests.entries()) {
      expect(request.method).toBe("POST");
      expect(request.path).toBe(MODEL_PATH);
      expect(sentVoiceName(request)).toBe("Puck");
      const text = sentText(request);
      expect(text).toContain(["一枚目の台本", "二枚目の台本"][i] as string);
      expect(text).toContain("明るく");
    }
  });

  test("TTS-022: PCM が 24000 Hz・1チャンネルの WAV になり、duration が 1.5 で、動画の長さが音声と pause の合計に合う", async () => {
    const fake = await startFake(() => audioReply(silentPcm(1.5), "audio/L16;codec=pcm;rate=24000"));
    await writeScript(twoSlides);
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    for (const n of ["001", "002"]) {
      const stream = (await probe(join(work, "audio", `${n}.wav`))).streams.find((s) => s.codec_type === "audio");
      expect(Number(stream?.sample_rate)).toBe(24000);
      expect(stream?.channels).toBe(1);
      expect((await readJson(`${n}.json`)).duration).toBe(1.5);
    }
    // pause は既定の 0.5 秒（writeWork は pause を書かない）。
    const expected = 2 * (1.5 + 0.5);
    const duration = Number((await probe(join(work, "video.mp4"))).format.duration);
    expect(Math.abs(duration - expected)).toBeLessThanOrEqual(0.2);
  });

  test("TTS-023: voice.speed が 1.2 なら速さの指定が入り、1.0 と省いたときは入らない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speed: 1.2\n");
    expect((await render(fake)).code).toBe(0);
    expect(fake.requests).toHaveLength(2);
    for (const request of fake.requests) {
      expect(sentText(request)).toContain("1.2");
      expect(sentText(request)).toContain("Speak at about 1.2x the normal speed");
    }
    for (const voice of ["voice:\n  engine: gemini\n  speed: 1.0\n", "voice:\n  engine: gemini\n"]) {
      await rm(join(work, "audio"), { recursive: true, force: true });
      fake.requests.length = 0;
      await writeScript(twoSlides, voice);
      expect((await render(fake)).code, voice).toBe(0);
      expect(fake.requests, voice).toHaveLength(2);
      for (const request of fake.requests) {
        expect(sentText(request), voice).toContain("台本");
        expect(sentText(request), voice).not.toContain("Speak at");
      }
    }
  });

  test("TTS-024: voice.engine を省くと VOICEVOX だけが使われ、Gemini への要求は0回", async () => {
    const fake = await startFake();
    const engine = await startVoicevoxFake();
    await writeScript(twoSlides, "");
    const result = await render(fake, [], { VOICEVOX_URL: engine.url });
    expect(result.code, result.stderr).toBe(0);
    expect(fake.requests).toHaveLength(0);
    expect(engine.count("/synthesis")).toBe(2);
  });

  test("TTS-037: voice.model を省いて設定もないと既定のモデル、config set geminiModel で m-config、voice.model で m-script になる", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    expect((await render(fake)).code).toBe(0);
    expect(fake.requests.map((r) => r.path)).toEqual([MODEL_PATH, MODEL_PATH]);

    expect((await sandbox.run(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    fake.requests.length = 0;
    expect((await render(fake)).code).toBe(0);
    expect(fake.requests.map((r) => r.path)).toEqual(["/v1beta/models/m-config:generateContent", "/v1beta/models/m-config:generateContent"]);

    await writeScript(twoSlides, "voice:\n  engine: gemini\n  model: m-script\n");
    fake.requests.length = 0;
    expect((await render(fake)).code).toBe(0);
    expect(fake.requests.map((r) => r.path)).toEqual(["/v1beta/models/m-script:generateContent", "/v1beta/models/m-script:generateContent"]);
  });
});

describe("API キー", () => {
  test("TTS-025: キーがない・空白だけのときは、--json あり・なしのどちらでも要求0回で gemini-api-key-missing", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    const sentence = "Gemini の API キーがありません。環境変数 GEMINI_API_KEY に設定してから、もう一度実行してください";
    for (const key of [undefined, "   "]) {
      const json = await renderError(fake, { GEMINI_API_KEY: key });
      expect(json.code, String(key)).toBe(1);
      expect(json.json.error.code).toBe("gemini-api-key-missing");
      expect(json.json.error.message).toContain(sentence);

      const plain = await render(fake, [], { GEMINI_API_KEY: key });
      expect(plain.code, String(key)).toBe(1);
      expect(plain.stderr).toContain(sentence);
    }
    expect(fake.requests).toHaveLength(0);
    expect(await audioFiles()).toEqual([]);
  });

  test("TTS-026: キーの値が出力・作業フォルダ・設定のフォルダのどこにも現れない（成功・401・429・500・応答がキーを含むとき）", async () => {
    const cases: { name: string; reply: FakeGemini["reply"] }[] = [
      { name: "成功", reply: () => audioReply(silentPcm(0.5)) },
      { name: "401", reply: () => errorReply(401, `bad key ${KEY}`) },
      { name: "429", reply: () => errorReply(429, `quota ${KEY}`) },
      { name: "500", reply: () => errorReply(500, `broken ${KEY}`) },
      { name: "400 でキーを含む", reply: () => errorReply(400, `invalid ${KEY} given`) },
    ];
    for (const { name, reply } of cases) {
      const fake = await startFake(reply);
      await writeScript(twoSlides);
      const outputs: string[] = [];
      for (const extra of [["--json"], []]) {
        await rm(join(work, "audio"), { recursive: true, force: true });
        const result = await render(fake, extra);
        outputs.push(result.stdout, result.stderr);
      }
      for (const output of outputs) expect(output, name).not.toContain(KEY);
      for (const entry of await readdir(sandbox.root, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile()) continue;
        const content = await readFile(join(entry.parentPath, entry.name));
        expect(content.includes(KEY), `${name}: ${join(entry.parentPath, entry.name)}`).toBe(false);
      }
    }
  });

  test("TTS-027: キーは x-goog-api-key のヘッダーで届き、path と query には入らない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    expect((await render(fake)).code).toBe(0);
    expect(fake.requests.length).toBeGreaterThan(0);
    for (const request of fake.requests) {
      expect(request.headers["x-goog-api-key"]).toBe(KEY);
      expect(request.path).not.toContain(KEY);
      expect(request.query.toString()).not.toContain(KEY);
    }
  });
});

describe("キャッシュ", () => {
  test("TTS-028: 何も変えずにもう一度 render すると要求0回で、キーなし・つながらない先でも 0 で動画ができる", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    expect((await render(fake)).code).toBe(0);
    fake.requests.length = 0;
    expect((await render(fake)).code).toBe(0);
    expect(fake.requests).toHaveLength(0);

    await rm(join(work, "video.mp4"));
    const result = await render(await deadUrl(), [], { GEMINI_API_KEY: undefined });
    expect(result.code, result.stderr).toBe(0);
    expect((await stat(join(work, "video.mp4"))).size).toBeGreaterThan(0);
  });

  test("TTS-029: 台本・声・指示・速さ・モデル・設定・エンジンのどれかが変わったスライドだけが作り直される", async () => {
    const fake = await startFake();
    const engine = await startVoicevoxFake();
    const run = () => render(fake, [], { VOICEVOX_URL: engine.url });
    async function expectCalls(n: number, label: string): Promise<void> {
      fake.requests.length = 0;
      const result = await run();
      expect(result.code, `${label}: ${result.stderr}`).toBe(0);
      expect(fake.requests, label).toHaveLength(n);
    }

    await writeScript(twoSlides);
    await expectCalls(2, "最初");
    await writeScript([twoSlides[0] as SlideSpec, { narration: "直した二枚目" }]);
    await expectCalls(1, "2枚目の台本");

    const edits: [string, string][] = [
      ["voice.speaker", "voice:\n  engine: gemini\n  speaker: Puck\n"],
      ["voice.instruction", "voice:\n  engine: gemini\n  speaker: Puck\n  instruction: ゆっくり\n"],
      ["voice.speed", "voice:\n  engine: gemini\n  speaker: Puck\n  instruction: ゆっくり\n  speed: 1.2\n"],
    ];
    const slides = [twoSlides[0] as SlideSpec, { narration: "直した二枚目" }];
    for (const [label, voice] of edits) {
      await writeScript(slides, voice);
      await expectCalls(2, label);
    }
    expect((await sandbox.run(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    await expectCalls(2, "設定の geminiModel");
    await writeScript(slides, "voice:\n  engine: gemini\n  speaker: Puck\n  instruction: ゆっくり\n  speed: 1.2\n  model: m-script\n");
    await expectCalls(2, "voice.model");

    // エンジンだけを voicevox に戻す。
    await writeScript(slides, "voice:\n  engine: voicevox\n");
    fake.requests.length = 0;
    expect((await run()).code).toBe(0);
    expect(fake.requests).toHaveLength(0);
    expect(engine.count("/synthesis")).toBe(2);

    // 同じ作業フォルダで gemini に切り替える。
    await writeScript(slides, GEMINI_VOICE);
    engine.requests.length = 0;
    await expectCalls(2, "voicevox から gemini");
    expect(engine.count("/synthesis")).toBe(0);
  });
});

describe("再試行", () => {
  test("TTS-030: 429 のあと成功すると 0 で、要求2回・再試行の行が1行・標準出力は JSON 1つ", async () => {
    const fake = await startFake((_request, index) => (index === 0 ? errorReply(429, "busy") : audioReply(silentPcm(1))));
    await writeScript([{ narration: "一枚だけ" }]);
    const result = await render(fake, ["--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(fake.requests).toHaveLength(2);
    const lines = result.stderr.split("\n").filter((l) => l.includes("Gemini が混み合っています"));
    expect(lines).toEqual(["Gemini が混み合っています。2秒待って再試行します（1/3）"]);
    expect(parseSingleJson(result.stdout).ok).toBe(true);
  });

  test("TTS-031: 429 が続くと要求がちょうど4回で止まり、tts-quota-exceeded で、前の音声を壊さない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    expect((await render(fake)).code).toBe(0);
    const before = await readJson("002.json");

    await writeScript([twoSlides[0] as SlideSpec, { narration: "直した二枚目" }]);
    fake.reply = () => errorReply(429, "quota");
    fake.requests.length = 0;
    const { code, json } = await renderError(fake);
    expect(code).toBe(1);
    expect(fake.requests).toHaveLength(4);
    expect(json.error.code).toBe("tts-quota-exceeded");
    expect(json.error.message).toContain("429");
    expect(await audioFiles()).toEqual(["001.json", "001.wav", "002.json", "002.wav"]);
    expect((await readJson("002.json")).key).toBe(before.key);
  });

  test("TTS-032: Retry-After 120 は 60 秒に切り詰められ合計も 60 秒以下で、RetryInfo の retryDelay 5s が使われる", async () => {
    await writeScript([{ narration: "一枚だけ" }]);
    const long = await startFake(() => errorReply(429, "quota", { headers: { "Retry-After": "120" } }));
    const first = await renderError(long);
    expect(first.json.error.code).toBe("tts-quota-exceeded");
    const seconds = first.stderr
      .split("\n")
      .map((line) => /Gemini が混み合っています。(\d+)秒待って/.exec(line)?.[1])
      .filter((value): value is string => value !== undefined)
      .map(Number);
    for (const s of seconds) expect(s).toBeLessThanOrEqual(60);
    expect(seconds.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60);

    const info = await startFake(() =>
      errorReply(429, "quota", { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "5s" }] }),
    );
    const second = await renderError(info);
    const firstLine = second.stderr.split("\n").find((line) => line.includes("Gemini が混み合っています"));
    expect(firstLine).toContain("5秒待って");
  });

  test("TTS-033: 500 は4回で tts-failed、400・401・API_KEY_INVALID・404 は1回で tts-failed", async () => {
    await writeScript([{ narration: "一枚だけ" }]);
    const cases: { name: string; reply: GeminiReply; requests: number; message: string }[] = [
      { name: "500", reply: errorReply(500, "broken"), requests: 4, message: "500" },
      { name: "400", reply: errorReply(400, "bad request"), requests: 1, message: "400" },
      { name: "401", reply: errorReply(401, "unauthorized"), requests: 1, message: "API キーが使えません" },
      {
        name: "400 API_KEY_INVALID",
        reply: errorReply(400, "API key not valid", { details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }] }),
        requests: 1,
        message: "API キーが使えません",
      },
      { name: "404", reply: errorReply(404, "not found"), requests: 1, message: "gemini-3.8-flash-tts" },
    ];
    for (const { name, reply, requests, message } of cases) {
      const fake = await startFake(() => reply);
      const { code, json } = await renderError(fake);
      expect(code, name).toBe(1);
      expect(json.error.code, name).toBe("tts-failed");
      expect(json.error.message, name).toContain(message);
      expect(fake.requests, name).toHaveLength(requests);
    }
  });
});

describe("応答と接続の誤り", () => {
  test("TTS-034: inlineData がない・base64 でない・0 バイトの応答は、1回で tts-failed になる", async () => {
    await writeScript([{ narration: "一枚だけ" }]);
    const cases: { name: string; reply: GeminiReply; message?: string }[] = [
      { name: "inlineData なし", reply: { json: { candidates: [{ content: { parts: [] }, finishReason: "SAFETY" }] } }, message: "SAFETY" },
      { name: "base64 でない", reply: audioReply("!!!これは base64 ではない!!!") },
      { name: "0 バイト", reply: audioReply("") },
    ];
    for (const { name, reply, message } of cases) {
      const fake = await startFake(() => reply);
      const { code, json } = await renderError(fake);
      expect(code, name).toBe(1);
      expect(json.error.code, name).toBe("tts-failed");
      if (message) expect(json.error.message, name).toContain(message);
      expect(fake.requests, name).toHaveLength(1);
    }
  });

  test("TTS-035: つながらない先は tts-unavailable で、message に接続先が入りキーが入らない", async () => {
    await writeScript(twoSlides);
    const url = await deadUrl();
    const { code, json } = await renderError(url);
    expect(code).toBe(1);
    expect(json.error.code).toBe("tts-unavailable");
    expect(json.error.message).toContain(url);
    expect(json.error.message).not.toContain(KEY);
  });

  test("TTS-036: Gemini にない声の名前は要求0回で speaker-not-found になり、使える声が1行ずつ出る", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speaker: ずんだもん\n");
    const { code, json, stderr } = await renderError(fake);
    expect(code).toBe(1);
    expect(json.error.code).toBe("speaker-not-found");
    expect(fake.requests).toHaveLength(0);
    const lines = stderr.split("\n");
    expect(lines).toContain("Kore");
    expect(lines).toContain("Puck");
    expect(await audioFiles()).toEqual([]);
  });
});

describe("動画の説明欄と確認の順", () => {
  const credit = "読み上げ: Google Gemini TTS";

  test("VIDEO-020: gemini の description.txt は Gemini のクレジットの形で、VOICEVOX を含まず、手元の資料では元の資料の行がない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    const description = await readFile(join(work, "description.txt"), "utf8");
    expect(description).toBe(`${SOURCE.title}\n\n元の資料: ${SOURCE.url}\n作者: ${SOURCE.author}（@${SOURCE.user}）\n\n${credit}\n`);
    expect(description).not.toContain("VOICEVOX");

    const path = join(work, "script.yaml");
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace(/^ {2}url: .*$/m, "  url: local:/tmp/decks/talk").replace(/^ {2}version: 2$/m, "  version: 0").replace(/^ {2}author: .*$/m, (m) => `${m}\n  local: true`));
    expect((await render(fake)).code).toBe(0);
    const local = await readFile(join(work, "description.txt"), "utf8");
    for (const part of ["元の資料:", "local:", "/tmp/decks/talk", "VOICEVOX"]) expect(local).not.toContain(part);
    expect(local).toContain(credit);
    expect(local.endsWith(`${credit}\n`)).toBe(true);
  });

  test("VIDEO-021: キーがないとき、ffmpeg なしは ffmpeg-not-found、誤りは invalid-script、使えない声は gemini-api-key-missing で、要求は0回", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    const noFfmpeg = await renderError(fake, { GEMINI_API_KEY: undefined, FFMPEG_PATH: join(sandbox.root, "no-ffmpeg") });
    expect(noFfmpeg.json.error.code).toBe("ffmpeg-not-found");

    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speed: 3\n");
    const invalid = await renderError(fake, { GEMINI_API_KEY: undefined });
    expect(invalid.json.error.code).toBe("invalid-script");

    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speaker: ずんだもん\n");
    const missing = await renderError(fake, { GEMINI_API_KEY: undefined });
    expect(missing.json.error.code).toBe("gemini-api-key-missing");
    expect(fake.requests).toHaveLength(0);
  });
});
