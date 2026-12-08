import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, repoRoot, Sandbox } from "./helpers/cli.js";
import { probe } from "./helpers/ffmpeg.js";
import {
  audioReply,
  errorReply,
  INTERACTIONS_PATH,
  quotaFailure,
  retryInfo,
  sentBody,
  sentContent,
  silentPcm,
  startGemini,
  type FakeGemini,
  type GeminiReply,
} from "./helpers/gemini.js";
import { deadUrl, makeWav, startEngine as startVoicevox, type FakeEngine } from "./helpers/voicevox.js";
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

const DEFAULT_MODEL = "gemini-3.8-flash-tts";
const NARRATIONS = ["一枚目の台本", "二枚目の台本"];
const WAIT_LINE = "待って続けます";
const BUSY_LINE = "Gemini が混み合っています。";

/** 標準エラーのうち、`part` を含む行。 */
function linesWith(stderr: string, part: string): string[] {
  return stderr.split("\n").filter((line) => line.includes(part));
}

/** 音声を消して `voice` で render し、模した Gemini に届いた要求を返す。 */
async function renderFresh(fake: FakeGemini, voice: string) {
  await rm(join(work, "audio"), { recursive: true, force: true });
  fake.requests.length = 0;
  await writeScript(twoSlides, voice);
  const result = await render(fake);
  expect(result.code, `${voice}: ${result.stderr}`).toBe(0);
  expect(fake.requests, voice).toHaveLength(2);
  return fake.requests;
}

function sha256(values: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

describe("Gemini で音声を作る", () => {
  test("TTS-038: gemini・Puck・指示ありの2枚から音声ができ、模した Gemini の interactions に2回届き、声と response_format が本文に入る", async () => {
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
    for (const request of fake.requests) {
      expect(request.method).toBe("POST");
      expect(request.path).toBe(INTERACTIONS_PATH);
      const body = sentBody(request);
      expect(body.generation_config?.speech_config?.[0]?.voice).toBe("Puck");
      expect(body.response_format?.type).toBe("audio");
    }
  });

  test("TTS-039: text は台本とちょうど等しく、指示は annotations の style にだけ入り、指示がなければ annotations がなく、前の形の項目がない", async () => {
    const fake = await startFake();
    const absent = ["contents", "systemInstruction", "generationConfig"];
    const withInstruction = await renderFresh(fake, "voice:\n  engine: gemini\n  speaker: Puck\n  instruction: 明るく\n");
    for (const [i, request] of withInstruction.entries()) {
      const content = sentContent(request);
      expect(content.text).toBe(NARRATIONS[i]);
      expect(content.annotations?.[0]).toEqual({ type: "speech_metadata", style: "明るく" });
      for (const key of absent) expect(sentBody(request), key).not.toHaveProperty(key);
    }

    const none = ["voice:\n  engine: gemini\n", 'voice:\n  engine: gemini\n  instruction: ""\n', 'voice:\n  engine: gemini\n  instruction: "   "\n', "voice:\n  engine: gemini\n  instruction: \"   \"\n  speed: 1.0\n"];
    for (const voice of none) {
      for (const [i, request] of (await renderFresh(fake, voice)).entries()) {
        const content = sentContent(request);
        expect(content.text, voice).toBe(NARRATIONS[i]);
        expect(content, voice).not.toHaveProperty("annotations");
        for (const key of absent) expect(sentBody(request), `${voice}: ${key}`).not.toHaveProperty(key);
      }
    }
  });

  test("TTS-040: voice.speed が 1.2 なら style に速さの句が入り、指示があれば . でつながり、text は台本のままで、1.0 と省いたときは句が入らない", async () => {
    const fake = await startFake();
    const cases: [string, string][] = [
      ["voice:\n  engine: gemini\n  speed: 1.2\n", "Speak at about 1.2x the normal speed"],
      ["voice:\n  engine: gemini\n  speed: 1.2\n  instruction: 明るく\n", "明るく. Speak at about 1.2x the normal speed"],
      // 1.0 と省いたときは、指示だけが style になる。
      ["voice:\n  engine: gemini\n  speed: 1.0\n  instruction: 明るく\n", "明るく"],
      ["voice:\n  engine: gemini\n  instruction: 明るく\n", "明るく"],
    ];
    for (const [voice, style] of cases) {
      for (const [i, request] of (await renderFresh(fake, voice)).entries()) {
        const content = sentContent(request);
        expect(content.annotations?.[0]?.style, voice).toBe(style);
        expect(content.text, voice).toBe(NARRATIONS[i]);
      }
    }
    for (const voice of ["voice:\n  engine: gemini\n  speed: 1.0\n", "voice:\n  engine: gemini\n"]) {
      for (const request of await renderFresh(fake, voice)) expect(request.body, voice).not.toContain("Speak at about");
    }
  });

  test("TTS-041: 本文の model は、省いて設定もないと既定、config set geminiModel で m-config、voice.model で m-script になり、path にモデルが入らない", async () => {
    const fake = await startFake();
    async function expectModel(model: string): Promise<void> {
      fake.requests.length = 0;
      const result = await render(fake);
      expect(result.code, `${model}: ${result.stderr}`).toBe(0);
      expect(fake.requests, model).toHaveLength(2);
      for (const request of fake.requests) {
        expect(sentBody(request).model).toBe(model);
        expect(request.path).toBe(INTERACTIONS_PATH);
        expect(`${request.path}?${request.query.toString()}`).not.toContain(model);
      }
    }
    await writeScript(twoSlides);
    await expectModel(DEFAULT_MODEL);

    expect((await sandbox.run(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    await expectModel("m-config");

    await writeScript(twoSlides, "voice:\n  engine: gemini\n  model: m-script\n");
    await expectModel("m-script");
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
      expect(fake.requests.length, name).toBeGreaterThan(0);
      for (const request of fake.requests) expect(request.path, name).toBe(INTERACTIONS_PATH);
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
      expect(request.path).toBe(INTERACTIONS_PATH);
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

describe("版のないキーで作ってある音声", () => {
  /** 版のない並びのキーの `.json` と `.wav` を、すべてのスライドの分だけ置く。 */
  async function placeOldAudio(instruction: string, speed: number): Promise<void> {
    await rm(join(work, "audio"), { recursive: true, force: true });
    await mkdir(join(work, "audio"), { recursive: true });
    for (const [i, narration] of NARRATIONS.entries()) {
      const n = String(i + 1).padStart(3, "0");
      const key = sha256(["gemini", DEFAULT_MODEL, "Kore", instruction, speed, narration]);
      await writeFile(join(work, "audio", `${n}.wav`), makeWav(1));
      await writeFile(join(work, "audio", `${n}.json`), `${JSON.stringify({ key, duration: 1 })}\n`);
    }
  }

  test("TTS-042: 指示なし・速さ 1.0 は作り直さず、指示か速さ 1.2 を使ったものは枚数分作り直して key に版が入る", async () => {
    const fake = await startFake();

    await writeScript(twoSlides);
    await placeOldAudio("", 1);
    const kept = await render(fake);
    expect(kept.code, kept.stderr).toBe(0);
    expect(fake.requests).toHaveLength(0);

    await writeScript(twoSlides, "voice:\n  engine: gemini\n  instruction: 明るく\n");
    await placeOldAudio("明るく", 1);
    const instructed = await render(fake);
    expect(instructed.code, instructed.stderr).toBe(0);
    expect(fake.requests).toHaveLength(2);
    for (const [i, narration] of NARRATIONS.entries()) {
      const info = await readJson(`${String(i + 1).padStart(3, "0")}.json`);
      expect(info.key).toBe(sha256(["gemini", DEFAULT_MODEL, "Kore", "明るく", 1, "speech-metadata-v1", narration]));
    }

    fake.requests.length = 0;
    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speed: 1.2\n");
    await placeOldAudio("", 1.2);
    const fast = await render(fake);
    expect(fast.code, fast.stderr).toBe(0);
    expect(fake.requests).toHaveLength(2);
  });
});

describe("再試行", () => {
  const oneSlide: SlideSpec[] = [{ narration: "一枚だけ" }];
  /** 1回目だけ `first` を返し、あとは成功する。 */
  const firstThenOk = (first: GeminiReply) => startFake((_request, index) => (index === 0 ? first : audioReply(silentPcm(1))));

  test("TTS-045: 429 と retryDelay 5s のあと成功すると 0 で、要求2回・6秒の待ちの行が1行・標準出力は JSON 1つ", async () => {
    const fake = await firstThenOk(errorReply(429, "busy", { details: retryInfo("5s") }));
    await writeScript(oneSlide);
    const result = await render(fake, ["--json"]);
    expect(result.code, result.stderr).toBe(0);
    expect(fake.requests).toHaveLength(2);
    expect(linesWith(result.stderr, "Gemini")).toEqual(["Gemini の 1 分あたりの要求数の上限に達しました。6秒待って続けます（1/3）"]);
    expect(parseSingleJson(result.stdout).ok).toBe(true);
  });

  test("TTS-046: 待ちの指定のない 429 は 61 秒、Retry-After 10 と retryDelay 30s の両方があれば 11 秒待って続け、どちらも 0 で終わる", async () => {
    await writeScript(oneSlide);
    const plain = await firstThenOk(errorReply(429, "busy"));
    const first = await render(plain, ["--json"]);
    expect(first.code, first.stderr).toBe(0);
    const firstLines = linesWith(first.stderr, WAIT_LINE);
    expect(firstLines).toHaveLength(1);
    expect(firstLines[0]).toContain("61秒待って続けます（1/3）");

    await rm(join(work, "audio"), { recursive: true, force: true });
    const both = await firstThenOk(errorReply(429, "busy", { headers: { "Retry-After": "10" }, details: retryInfo("30s") }));
    const second = await render(both, ["--json"]);
    expect(second.code, second.stderr).toBe(0);
    const secondLines = linesWith(second.stderr, WAIT_LINE);
    expect(secondLines).toHaveLength(1);
    expect(secondLines[0]).toContain("11秒待って");
  });

  test("TTS-047: 65 秒を超える待ちの 429 は待たずに1回で tts-quota-exceeded、retryDelay 64s は 65 秒待って続ける", async () => {
    await writeScript(oneSlide);
    const stops: [string, GeminiReply][] = [
      ["retryDelay: 300s", errorReply(429, "quota", { details: retryInfo("300s") })],
      ["Retry-After: 300", errorReply(429, "quota", { headers: { "Retry-After": "300" } })],
      ["retryDelay: 65s", errorReply(429, "quota", { details: retryInfo("65s") })],
    ];
    for (const [name, reply] of stops) {
      const fake = await startFake(() => reply);
      const { code, json, stderr } = await renderError(fake);
      expect(code, name).toBe(1);
      expect(fake.requests, name).toHaveLength(1);
      expect(json.error.code, name).toBe("tts-quota-exceeded");
      expect(stderr, name).not.toContain(WAIT_LINE);
    }

    const fake = await firstThenOk(errorReply(429, "quota", { details: retryInfo("64s") }));
    const result = await render(fake, ["--json"]);
    expect(result.code, result.stderr).toBe(0);
    const lines = linesWith(result.stderr, WAIT_LINE);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("65秒待って");
  });

  test("TTS-048: retryDelay 1s の 429 が続くと要求がちょうど4回で止まり、待ちの行が3行で、tts-quota-exceeded になり、前の音声を壊さない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    expect((await render(fake)).code).toBe(0);
    const before = await readJson("002.json");

    await writeScript([twoSlides[0] as SlideSpec, { narration: "直した二枚目" }]);
    fake.reply = () => errorReply(429, "quota", { details: retryInfo("1s") });
    fake.requests.length = 0;
    const { code, json, stderr } = await renderError(fake);
    expect(code).toBe(1);
    expect(fake.requests).toHaveLength(4);
    const lines = linesWith(stderr, WAIT_LINE);
    expect(lines).toHaveLength(3);
    for (const [i, line] of lines.entries()) expect(line.endsWith(`（${i + 1}/3）`), line).toBe(true);
    expect(json.error.code).toBe("tts-quota-exceeded");
    expect(json.error.message).toContain("429");
    expect(await audioFiles()).toEqual(["001.json", "001.wav", "002.json", "002.wav"]);
    expect((await readJson("002.json")).key).toBe(before.key);
  });

  test("TTS-051: 日の上限の 429 は待たずに止まり、回数・再開できる時刻・続きから作れることを伝え、作り終えた音声から続けられる", async () => {
    const DAILY = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
    const HEAD = "今日の Gemini の無料枠（1 日 10 回）を使い切りました。";
    const DELAY = 19074;
    const daily = errorReply(429, "quota", { details: [...quotaFailure(DAILY, "10"), ...retryInfo(`${DELAY}s`)] });
    await writeScript([...twoSlides, { narration: "三枚目の台本" }]);
    const fake = await startFake((_request, index) => (index < 2 ? audioReply(silentPcm(1)) : daily));
    const before = Date.now();
    const { code, json, stderr } = await renderError(fake);
    const after = Date.now();
    expect(code).toBe(1);
    expect(fake.requests).toHaveLength(3);
    expect(json.error.code).toBe("tts-quota-exceeded");
    expect(stderr).not.toContain(WAIT_LINE);
    const { message } = json.error;
    expect(message.startsWith(HEAD), message).toBe(true);
    const stamp = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) 以降にもう一度実行してください/.exec(message.slice(HEAD.length));
    expect(stamp, message).not.toBeNull();
    const [year, month, day, hour, minute] = (stamp as RegExpExecArray).slice(1).map(Number) as [number, number, number, number, number];
    const resume = new Date(year, month - 1, day, hour, minute).getTime();
    const MINUTE = 60_000;
    const ceilMinute = (ms: number): number => Math.ceil(ms / MINUTE) * MINUTE;
    expect(resume).toBeGreaterThanOrEqual(ceilMinute(before + DELAY * 1000));
    expect(resume).toBeLessThanOrEqual(ceilMinute(after + DELAY * 1000));
    expect(message).toContain("続きから作れます");
    expect(message).toContain("HTTP 429");
    expect(await audioFiles()).toEqual(["001.json", "001.wav", "002.json", "002.wav"]);

    fake.reply = () => audioReply(silentPcm(1));
    const again = await render(fake, ["--json"]);
    expect(again.code, again.stderr).toBe(0);
    expect(fake.requests).toHaveLength(4);

    await writeScript(oneSlide);
    await rm(join(work, "audio"), { recursive: true, force: true });
    const short = await startFake(() => errorReply(429, "quota", { details: [...quotaFailure(DAILY), ...retryInfo("5s")] }));
    const second = await renderError(short);
    expect(second.code).toBe(1);
    expect(short.requests).toHaveLength(1);
    expect(second.json.error.code).toBe("tts-quota-exceeded");
    expect(second.stderr).not.toContain(WAIT_LINE);
    expect(second.json.error.message.startsWith("今日の Gemini の無料枠を使い切りました。"), second.json.error.message).toBe(true);

    const noDelay = await startFake(() => errorReply(429, "quota", { details: quotaFailure(DAILY, "10") }));
    const third = await renderError(noDelay);
    expect(third.code).toBe(1);
    expect(noDelay.requests).toHaveLength(1);
    expect(third.json.error.code).toBe("tts-quota-exceeded");
    expect(third.json.error.message).toContain("明日（太平洋時間の 0 時） 以降にもう一度実行してください");
  });

  test("TTS-049: 503 の Retry-After 120 は 60 秒に切り詰められ合計も 60 秒以下で tts-failed、429 のあとの 500 は回数を共通で数えて tts-failed になる", async () => {
    await writeScript(oneSlide);
    const long = await startFake(() => errorReply(503, "busy", { headers: { "Retry-After": "120" } }));
    const first = await renderError(long);
    expect(first.json.error.code).toBe("tts-failed");
    const seconds = linesWith(first.stderr, BUSY_LINE).map((line) => Number(/混み合っています。(\d+)秒待って/.exec(line)?.[1]));
    expect(seconds.length).toBeGreaterThan(0);
    for (const s of seconds) expect(s).toBeLessThanOrEqual(60);
    expect(seconds.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60);

    const mixed = await startFake((_request, index) => (index === 0 ? errorReply(429, "quota", { details: retryInfo("1s") }) : errorReply(500, "broken")));
    const second = await renderError(mixed);
    expect(second.code).toBe(1);
    expect(mixed.requests).toHaveLength(4);
    const lines = second.stderr.split("\n").filter((line) => line.includes(WAIT_LINE) || line.includes(BUSY_LINE));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("上限に達しました。2秒待って続けます（1/3）");
    expect(lines[1]).toContain("混み合っています。");
    expect(lines[1]?.endsWith("（2/3）")).toBe(true);
    expect(lines[2]).toContain("混み合っています。");
    expect(lines[2]?.endsWith("（3/3）")).toBe(true);
    expect(second.json.error.code).toBe("tts-failed");
    expect(second.json.error.message).toContain("500");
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
  test("TTS-043: 音声の content がない・base64 でない・0 バイトの応答は、1回で tts-failed になり、message に status の値か「なし」が入る", async () => {
    await writeScript([{ narration: "一枚だけ" }]);
    const head = "Gemini から音声が返りませんでした（スライド 1、finishReason: ";
    const cases: { name: string; reply: GeminiReply; message: string }[] = [
      { name: "status: failed", reply: { json: { status: "failed", steps: [{ type: "model_output", content: [] }] } }, message: `${head}failed` },
      { name: "status なし", reply: { json: { steps: [] } }, message: `${head}なし` },
      { name: "base64 でない", reply: audioReply("!!!これは base64 ではない!!!"), message: head },
      { name: "0 バイト", reply: audioReply(""), message: head },
    ];
    for (const { name, reply, message } of cases) {
      const fake = await startFake(() => reply);
      const { code, json } = await renderError(fake);
      expect(code, name).toBe(1);
      expect(json.error.code, name).toBe("tts-failed");
      expect(json.error.message.startsWith(message), `${name}: ${json.error.message}`).toBe(true);
      expect(fake.requests, name).toHaveLength(1);
    }
  });

  test("TTS-044: ヘッダーなしの PCM は 24000 Hz・1チャンネルの WAV になり動画の長さが合い、RIFF の WAV はそのまま使い、音声が2つなら最後を使う", async () => {
    const pcm = await startFake(() => audioReply(silentPcm(1.5)));
    await writeScript(twoSlides);
    const result = await render(pcm);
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

    const wav = makeWav(1.5);
    const riff = await startFake(() => audioReply(wav));
    await rm(join(work, "audio"), { recursive: true, force: true });
    expect((await render(riff)).code).toBe(0);
    for (const n of ["001", "002"]) {
      expect((await readFile(join(work, "audio", `${n}.wav`))).equals(wav), n).toBe(true);
      expect((await readJson(`${n}.json`)).duration).toBe(1.5);
    }

    const last = makeWav(0.5);
    const two = await startFake(() => audioReply([wav, last]));
    await rm(join(work, "audio"), { recursive: true, force: true });
    expect((await render(two)).code).toBe(0);
    for (const n of ["001", "002"]) expect((await readFile(join(work, "audio", `${n}.wav`))).equals(last), n).toBe(true);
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

describe("README の Gemini の説明", () => {
  test("TTS-050: README.md に、指示が読み上げられないこと・例・作り直されること・上限では待って続けることが書かれている", async () => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    for (const part of ["voice.instruction", "not read aloud", "落ち着いた、聞き取りやすい声で", "re-synthesized", "rate limit", "wait"]) {
      expect(readme, part).toContain(part);
    }
    expect(readme).toMatch(/`voice\.instruction`[^\n]*not read aloud/);
    expect(readme).toMatch(/(instruction|speed)[^\n]*re-synthesized[^\n]*`render`/);
    expect(readme).toMatch(/rate limit[^\n]*wait/);
  });
});

describe("README の Gemini の無料枠の目安", () => {
  test("TTS-052: README.md に、無料枠の 1 日の回数の目安・確かめた日・日の上限では止まり続きから作れることが書かれている", async () => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    for (const part of ["10 requests per day", "2026-12-08", "daily limit"]) expect(readme, part).toContain(part);
    expect(readme).toMatch(/free tier[^\n]*10 requests per day[^\n]*2026-12-08/);
    expect(readme).toMatch(/daily limit[^\n]*stops[^\n]*continues/);
  });
});

describe("Gemini の声のそろい方", () => {
  test("TTS-085: README.md の Gemini の説明に、声がスライドごとに揺れうること・seed が見つからなかったこと・指示を短くすること・voicevox と irodori・audio/ が書かれ、禁じる語がない", async () => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    for (const part of ["vary", "seed", "2026-12-08", "voice.instruction", "short", "voicevox", "irodori", "audio/"]) expect(readme, part).toContain(part);
    expect(readme).toMatch(/can vary from slide to slide[^\n]*2026-12-08[^\n]*`seed`/);
    expect(readme).toMatch(/`voice\.instruction`[^\n]*short phrase[^\n]*`voicevox`[^\n]*`irodori`[^\n]*`audio\/`/);
    for (const word of ["google cloud", "oauth", "youtube-client.json", "quota", "upload"]) expect(readme.toLowerCase(), word).not.toContain(word);
  });

  test("TTS-086: 2枚の render で、模した Gemini に届く本文のどの階層にも seed・temperature・previous_interaction_id がなく、generation_config のキーは speech_config だけ", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, "voice:\n  engine: gemini\n  speaker: Puck\n  instruction: 明るく\n");
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    expect(fake.requests).toHaveLength(2);
    const keys = (value: unknown): string[] =>
      Array.isArray(value) ? value.flatMap(keys) : value !== null && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]) : [];
    for (const request of fake.requests) {
      const found = keys(JSON.parse(request.body));
      for (const key of ["seed", "temperature", "previous_interaction_id"]) expect(found, key).not.toContain(key);
      expect(Object.keys(sentBody(request).generation_config ?? {})).toEqual(["speech_config"]);
    }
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
