import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, Sandbox } from "./helpers/cli.js";
import { deadUrl, makeWav, startEngine as startFakeEngine, type FakeEngine, type FakeOptions } from "./helpers/voicevox.js";
import { writeWork, type SlideSpec } from "./helpers/work.js";

// render は子プロセスで ffmpeg まで動かすので、1つのテストで何度か render すると既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 30_000 });

let sandbox: Sandbox;
let work: string;
const engines: FakeEngine[] = [];

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  await mkdir(join(work, "slides"), { recursive: true });
});

afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.close()));
  await sandbox.dispose();
});

async function startEngine(options: FakeOptions = {}): Promise<FakeEngine> {
  const engine = await startFakeEngine(options);
  engines.push(engine);
  return engine;
}

/** 動画の組み立てを速く済ませるため、動画は小さくする。 */
function writeScript(slides: SlideSpec[], voice = ""): Promise<void> {
  return writeWork(work, slides, `video:\n  width: 320\n  height: 180\n${voice}`);
}

const twoSlides: SlideSpec[] = [{ narration: "一枚目の台本" }, { narration: "二枚目の台本" }];

/** 動画の組み立てには PATH の ffmpeg を使う。 */
function render(engineUrl: string, extra: string[] = [], env: Record<string, string> = {}) {
  return sandbox.run(["render", work, ...extra], { env: { PATH: process.env.PATH ?? "", VOICEVOX_URL: engineUrl, ...env } });
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function readJson(name: string): Promise<{ key: string; duration: number }> {
  return JSON.parse(await readFile(join(work, "audio", name), "utf8")) as { key: string; duration: number };
}

interface Err {
  ok: boolean;
  error: { code: string; message: string };
  errors?: { path: string; message: string }[];
}

describe("音声を作る", () => {
  test("TTS-001: 2枚の台本から audio/001・002 の .wav と .json ができ、台本がエンジンに渡る", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    const result = await render(engine.url);
    expect(result.code).toBe(0);
    for (const n of ["001", "002"]) {
      expect(await exists(join(work, "audio", `${n}.wav`))).toBe(true);
      const info = await readJson(`${n}.json`);
      expect(typeof info.key).toBe("string");
      expect(typeof info.duration).toBe("number");
    }
    const texts = engine.requests.filter((r) => r.path === "/audio_query").map((r) => r.query.get("text"));
    expect(texts).toEqual(["一枚目の台本", "二枚目の台本"]);
  });

  test("TTS-002: 話者・スタイル・速さの設定が合成の要求に使われる", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides, "voice:\n  speaker: ずんだもん\n  style: ノーマル\n  speed: 1.2\n");
    const result = await render(engine.url);
    expect(result.code).toBe(0);
    const synth = engine.requests.filter((r) => r.path === "/synthesis");
    expect(synth).toHaveLength(2);
    for (const r of synth) {
      expect(r.query.get("speaker")).toBe("3");
      expect((JSON.parse(r.body) as { speedScale: number }).speedScale).toBe(1.2);
    }
  });

  test("TTS-003: 何も変えずにもう一度 render すると合成の要求は0回", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    engine.requests.length = 0;
    expect((await render(engine.url)).code).toBe(0);
    expect(engine.count("/synthesis")).toBe(0);
  });

  test("TTS-004: 2枚目の台本だけを直すと合成の要求は2枚目の分の1回だけ", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    engine.requests.length = 0;
    await writeScript([twoSlides[0] as SlideSpec, { narration: "直した二枚目" }]);
    expect((await render(engine.url)).code).toBe(0);
    expect(engine.count("/synthesis")).toBe(1);
    expect(engine.requests.filter((r) => r.path === "/audio_query").map((r) => r.query.get("text"))).toEqual(["直した二枚目"]);
  });

  test("TTS-005: voice.speed を変えるとすべてのスライドの音声が作り直される", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    engine.requests.length = 0;
    await writeScript(twoSlides, "voice:\n  speed: 1.5\n");
    expect((await render(engine.url)).code).toBe(0);
    expect(engine.count("/synthesis")).toBe(2);
  });

  test("TTS-009: skip: true のスライドの音声は作らない", async () => {
    const engine = await startEngine();
    await writeScript([{ narration: "一枚目" }, { narration: "二枚目", skip: true }, { narration: "三枚目" }]);
    const result = await render(engine.url);
    expect(result.code).toBe(0);
    const files = await readdir(join(work, "audio"));
    expect(files.filter((f) => f.startsWith("002"))).toEqual([]);
    expect(files).toContain("001.wav");
    expect(files).toContain("003.wav");
    expect(engine.count("/synthesis")).toBe(2);
  });

  test("TTS-016: 何も変えずにもう一度 render すると話者の一覧を含む要求が0回", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    engine.requests.length = 0;
    expect((await render(engine.url)).code).toBe(0);
    expect(engine.requests).toHaveLength(0);
  });

  test("TTS-017: 24000 Hz・モノラル・16 bit で 1.5 秒の WAV の duration は 1.5", async () => {
    const engine = await startEngine({ wav: makeWav(1.5) });
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    expect((await readJson("001.json")).duration).toBe(1.5);
  });

  test("TTS-018: 2枚の render で話者の一覧の要求は1回だけ", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    expect(engine.count("/speakers")).toBe(1);
  });
});

describe("話者と接続", () => {
  test("TTS-006: 一覧にない話者は合成の要求0回で speaker-not-found、使える話者が標準エラーに出る", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides, "voice:\n  speaker: いない人\n");
    const result = await render(engine.url, ["--json"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("speaker-not-found");
    expect(engine.count("/synthesis")).toBe(0);
    expect(result.stderr).toContain("ずんだもん");
    expect(result.stderr).toContain("四国めたん");
  });

  test("TTS-019: 一覧にない話者のとき、標準エラーに <話者>（<スタイル>、…）の行が出る", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides, "voice:\n  speaker: いない人\n");
    const result = await render(engine.url);
    expect(result.code).toBe(1);
    const lines = result.stderr.split("\n");
    expect(lines).toContain("ずんだもん（ノーマル、あまあま）");
    expect(lines).toContain("四国めたん（ノーマル）");
  });

  test("TTS-010: 一度 render した作業フォルダで、VOICEVOX_URL をつながらない先にして render すると 0 で動画ができる", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    await rm(join(work, "video.mp4"));
    const result = await render(await deadUrl());
    expect(result.code).toBe(0);
    expect((await stat(join(work, "video.mp4"))).size).toBeGreaterThan(0);
  });

  test("TTS-007: つながらない先は tts-unavailable で 1", async () => {
    await writeScript(twoSlides);
    const result = await render(await deadUrl(), ["--json"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("tts-unavailable");
  });

  test("TTS-015: つながらないとき、error.message と標準エラーに docker run の例と接続先が入る", async () => {
    await writeScript(twoSlides);
    const url = await deadUrl();
    const json = await render(url, ["--json"]);
    const message = (parseSingleJson(json.stdout) as unknown as Err).error.message;
    expect(message).toContain("docker run");
    expect(message).toContain(url);
    const plain = await render(url);
    expect(plain.code).toBe(1);
    expect(plain.stderr).toContain("docker run");
    expect(plain.stderr).toContain(url);
  });

  test("TTS-014: VOICEVOX_URL が空なら設定の voicevoxUrl に、あれば VOICEVOX_URL の側にだけ届く", async () => {
    const fromConfig = await startEngine();
    const fromEnv = await startEngine();
    await writeScript(twoSlides);
    expect((await sandbox.run(["config", "set", "voicevoxUrl", fromConfig.url])).code).toBe(0);

    const first = await render("");
    expect(first.code).toBe(0);
    expect(fromConfig.count("/synthesis")).toBe(2);

    await writeScript([{ narration: "別の台本" }, { narration: "別の台本その2" }]);
    fromConfig.requests.length = 0;
    const second = await render(fromEnv.url);
    expect(second.code).toBe(0);
    expect(fromConfig.requests).toHaveLength(0);
    expect(fromEnv.count("/synthesis")).toBe(2);
  });
});

describe("前提の確認", () => {
  test("TTS-008: 未記入のスライドは narration-missing で、要求0回、message に番号が入る", async () => {
    const engine = await startEngine();
    await writeScript([{ narration: "あり" }, { narration: "" }]);
    const result = await render(engine.url, ["--json"]);
    expect(result.code).toBe(1);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.error.code).toBe("narration-missing");
    expect(json.error.message).toContain("2");
    expect(engine.requests).toHaveLength(0);
  });

  test("TTS-011: voice.speed: 3 は invalid-script で、要求0回、errors に voice.speed が入る", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides, "voice:\n  speed: 3\n");
    const result = await render(engine.url, ["--json"]);
    expect(result.code).toBe(1);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.error.code).toBe("invalid-script");
    expect(json.errors?.some((e) => e.path === "voice.speed")).toBe(true);
    expect(engine.requests).toHaveLength(0);
  });
});

describe("エンジンの失敗", () => {
  test("TTS-012: 合成が 500 のとき tts-failed で、message に 500 が入る", async () => {
    const engine = await startEngine({ synthesisStatus: 500 });
    await writeScript(twoSlides);
    const result = await render(engine.url, ["--json"]);
    expect(result.code).toBe(1);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.error.code).toBe("tts-failed");
    expect(json.error.message).toContain("500");
  });

  test("TTS-013: 合成が WAV でない中身を返すとき tts-failed", async () => {
    const engine = await startEngine({ synthesisBody: Buffer.from("これはWAVではない") });
    await writeScript(twoSlides);
    const result = await render(engine.url, ["--json"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("tts-failed");
  });

  test("TTS-020: 2枚目の再合成が 500 でも前の音声を壊さず、直したあとは2枚目の1回だけ合成する", async () => {
    const engine = await startEngine();
    await writeScript(twoSlides);
    expect((await render(engine.url)).code).toBe(0);
    const before = await readJson("002.json");

    await writeScript([twoSlides[0] as SlideSpec, { narration: "直した二枚目" }]);
    engine.options.synthesisStatus = 500;
    const failed = await render(engine.url);
    expect(failed.code).toBe(1);
    expect((await readdir(join(work, "audio"))).sort()).toEqual(["001.json", "001.wav", "002.json", "002.wav"]);
    expect((await readJson("002.json")).key).toBe(before.key);

    engine.options.synthesisStatus = 200;
    engine.requests.length = 0;
    expect((await render(engine.url)).code).toBe(0);
    expect(engine.count("/synthesis")).toBe(1);
  });
});

describe("CLI", () => {
  test("CLI-016: config set voicevoxUrl のあと config get で同じ値を出して 0", async () => {
    const set = await sandbox.run(["config", "set", "voicevoxUrl", "http://127.0.0.1:50999"]);
    expect(set.code).toBe(0);
    const get = await sandbox.run(["config", "get", "voicevoxUrl"]);
    expect(get.code).toBe(0);
    expect(get.stdout.trim()).toBe("http://127.0.0.1:50999");
  });

  test("CLI-017: render --json に存在しないパスは target-not-found の JSON 1つだけを出して 2", async () => {
    const result = await sandbox.run(["render", join(sandbox.root, "nothing"), "--json"]);
    expect(result.code).toBe(2);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("target-not-found");
  });

  test("CLI-017: render --json に script.yaml のないフォルダは target-not-found の JSON 1つだけを出して 2", async () => {
    const result = await sandbox.run(["render", work, "--json"]);
    expect(result.code).toBe(2);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("target-not-found");
  });
});
