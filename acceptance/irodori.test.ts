import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, repoRoot, Sandbox } from "./helpers/cli.js";
import { HEALTH_PATH, VOICES_PATH, sentSpeech, startIrodori, statusesThenWav, wavReply, type FakeIrodori, type IrodoriReply } from "./helpers/irodori.js";
import { startGemini, type FakeGemini } from "./helpers/gemini.js";
import { deadUrl, makeWav, startEngine as startVoicevox, type FakeEngine } from "./helpers/voicevox.js";
import { SOURCE, writeWork, type SlideSpec } from "./helpers/work.js";

// render は子プロセスで ffmpeg まで動かすので、既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 60_000 });

let sandbox: Sandbox;
let work: string;
const irodori: FakeIrodori[] = [];
const gemini: FakeGemini[] = [];
const voicevox: FakeEngine[] = [];

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  await mkdir(join(work, "slides"), { recursive: true });
});

afterEach(async () => {
  await Promise.all([...irodori.splice(0), ...gemini.splice(0), ...voicevox.splice(0)].map((fake) => fake.close()));
  await sandbox.dispose();
});

async function startFake(reply?: FakeIrodori["reply"]): Promise<FakeIrodori> {
  const fake = await startIrodori(reply);
  irodori.push(fake);
  return fake;
}

const twoSlides: SlideSpec[] = [{ narration: "一枚目の台本" }, { narration: "二枚目の台本" }];
const oneSlide: SlideSpec[] = [{ narration: "一枚目の台本" }];
const IRODORI_VOICE = "voice:\n  engine: irodori\n";
const DEFAULT_VOICE_CAPTION = "落ち着いた、聞き取りやすい女性の声";
const DEFAULT_STYLE_CAPTION = "穏やかに、はっきりと話す";

function writeScript(slides: SlideSpec[], voice = IRODORI_VOICE): Promise<void> {
  return writeWork(work, slides, `video:\n  width: 320\n  height: 180\n${voice}`);
}

/** 既定では、模した Irodori の URL を渡し、待ちを 1 ミリ秒にする。`undefined` を渡した環境変数は外す。 */
function render(fake: { url: string } | string, extra: string[] = [], env: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    PATH: process.env.PATH ?? "",
    IRODORI_URL: typeof fake === "string" ? fake : fake.url,
    BANGER2MOVIE_IRODORI_RETRY_WAIT_MS: "1",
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

function sha256(values: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

function linesWith(stderr: string, part: string): string[] {
  return stderr.split("\n").filter((line) => line.includes(part));
}

describe("Irodori-TTS で音声を作る", () => {
  test("TTS-053: 既定の irodori の2枚から音声ができ、模した Irodori の /v1/audio/speech に2回届き、本文とヘッダーが決まりどおり", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    for (const n of ["001", "002"]) {
      expect(await exists(join(work, "audio", `${n}.wav`))).toBe(true);
      const info = await readJson(`${n}.json`);
      expect(typeof info.key).toBe("string");
      expect(typeof info.duration).toBe("number");
    }
    const speech = fake.speech();
    expect(speech).toHaveLength(2);
    for (const [i, request] of speech.entries()) {
      const body = sentSpeech(request);
      expect(body.input).toBe(["一枚目の台本", "二枚目の台本"][i]);
      expect(body.model).toBe("irodori-tts");
      expect(body.voice).toBe("none");
      expect(body.response_format).toBe("wav");
      expect(body.speed).toBe(1);
      expect(body.irodori?.voice_caption).toBe(DEFAULT_VOICE_CAPTION);
      expect(body.irodori?.style_caption).toBe(DEFAULT_STYLE_CAPTION);
      expect("stream_format" in body).toBe(false);
      expect(String(request.headers["content-type"])).toContain("application/json");
    }
    for (const request of fake.requests) expect(request.headers.authorization).toBeUndefined();
  });

  test("TTS-054: voiceCaption・styleCaption・speed・model が本文に入り、話し方なしでは style_caption がなく、geminiModel は使わない", async () => {
    const fake = await startFake();
    await writeScript(oneSlide, "voice:\n  engine: irodori\n  voiceCaption: 低めの男性の声\n  styleCaption: 明るく\n  speed: 1.2\n  model: m-script\n");
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    const body = sentSpeech(fake.speech()[0]!);
    expect(body.irodori?.voice_caption).toBe("低めの男性の声");
    expect(body.irodori?.style_caption).toBe("明るく");
    expect(body.speed).toBe(1.2);
    expect(body.model).toBe("m-script");

    for (const style of ['""', '"   "']) {
      await rm(join(work, "audio"), { recursive: true, force: true });
      fake.requests.length = 0;
      await writeScript(oneSlide, `voice:\n  engine: irodori\n  styleCaption: ${style}\n`);
      const none = await render(fake);
      expect(none.code, `${style}: ${none.stderr}`).toBe(0);
      expect(fake.speech(), style).toHaveLength(1);
      const irodoriBody = sentSpeech(fake.speech()[0]!).irodori ?? {};
      expect("style_caption" in irodoriBody, style).toBe(false);
      expect(irodoriBody.voice_caption, style).toBe(DEFAULT_VOICE_CAPTION);
    }

    await rm(join(work, "audio"), { recursive: true, force: true });
    fake.requests.length = 0;
    expect((await sandbox.run(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    await writeScript(oneSlide);
    expect((await render(fake)).code).toBe(0);
    expect(sentSpeech(fake.speech()[0]!).model).toBe("irodori-tts");
  });

  test("TTS-055: つながらないと tts-unavailable（接続先と起動の例）、/health が 500 なら tts-failed で合成は0回、成功時の /health は1回だけ", async () => {
    await writeScript(twoSlides);
    const dead = await deadUrl();
    const json = await renderError(dead);
    expect(json.code).toBe(1);
    expect(json.json.error.code).toBe("tts-unavailable");
    expect(json.json.error.message).toContain(dead);
    expect(json.json.error.message).toContain("uv run --no-sync python -m irodori_openai_tts");
    expect(await audioFiles()).toEqual([]);

    const plain = await render(dead);
    expect(plain.code).toBe(1);
    expect(plain.stderr).toContain(dead);
    expect(plain.stderr).toContain("uv run --no-sync python -m irodori_openai_tts");
    expect(await audioFiles()).toEqual([]);

    const sick = await startFake();
    sick.health = () => ({ status: 500, json: { detail: "down" } });
    const failed = await renderError(sick);
    expect(failed.code).toBe(1);
    expect(failed.json.error.code).toBe("tts-failed");
    expect(failed.json.error.message).toContain("500");
    expect(sick.speech()).toHaveLength(0);

    const fake = await startFake();
    expect((await render(fake)).code).toBe(0);
    expect(fake.count(HEALTH_PATH)).toBe(1);
    expect(fake.speech()).toHaveLength(2);
  });

  test("TTS-056: IRODORI_URL が空なら設定の irodoriUrl に、IRODORI_URL があればそちらだけに要求が届く", async () => {
    const configured = await startFake();
    const fromEnv = await startFake();
    expect((await sandbox.run(["config", "set", "irodoriUrl", configured.url])).code).toBe(0);
    await writeScript(oneSlide);
    const viaConfig = await render("", [], {});
    expect(viaConfig.code, viaConfig.stderr).toBe(0);
    expect(configured.speech()).toHaveLength(1);
    expect(fromEnv.requests).toHaveLength(0);

    await rm(join(work, "audio"), { recursive: true, force: true });
    configured.requests.length = 0;
    const viaEnv = await render(fromEnv);
    expect(viaEnv.code, viaEnv.stderr).toBe(0);
    expect(fromEnv.speech()).toHaveLength(1);
    expect(configured.requests).toHaveLength(0);
  });
});

describe("音声のキャッシュ", () => {
  test("TTS-057: キーの並び、何も変えなければつながない、変えた項目だけ作り直し、エンジンの切り替えで作り直す", async () => {
    const fake = await startFake();
    const engine = await startVoicevox();
    voicevox.push(engine);
    const run = (env: Record<string, string | undefined> = {}) => render(fake, [], { VOICEVOX_URL: engine.url, ...env });
    async function expectCalls(n: number, label: string): Promise<void> {
      fake.requests.length = 0;
      const result = await run();
      expect(result.code, `${label}: ${result.stderr}`).toBe(0);
      expect(fake.speech(), label).toHaveLength(n);
    }

    await writeScript(twoSlides);
    await expectCalls(2, "最初");
    for (const [i, narration] of ["一枚目の台本", "二枚目の台本"].entries()) {
      const info = await readJson(`00${i + 1}.json`);
      expect(info.key).toBe(sha256(["irodori", "irodori-tts", DEFAULT_VOICE_CAPTION, DEFAULT_STYLE_CAPTION, "", 1, narration]));
    }

    // 何も変えない。つながない先にしても動画ができる。
    await rm(join(work, "video.mp4"));
    fake.requests.length = 0;
    const offline = await render(await deadUrl());
    expect(offline.code, offline.stderr).toBe(0);
    expect((await stat(join(work, "video.mp4"))).size).toBeGreaterThan(0);
    expect(fake.requests).toHaveLength(0);
    await expectCalls(0, "何も変えない");
    expect(fake.requests).toHaveLength(0);

    await writeScript([twoSlides[0]!, { narration: "直した二枚目" }]);
    await expectCalls(1, "2枚目の台本");

    const slides = [twoSlides[0]!, { narration: "直した二枚目" }];
    const edits: [string, string][] = [
      ["voice.voiceCaption", "voice:\n  engine: irodori\n  voiceCaption: 低めの男性の声\n"],
      ["voice.styleCaption", "voice:\n  engine: irodori\n  voiceCaption: 低めの男性の声\n  styleCaption: 明るく\n"],
      ["voice.speed", "voice:\n  engine: irodori\n  voiceCaption: 低めの男性の声\n  styleCaption: 明るく\n  speed: 1.2\n"],
      ["voice.model", "voice:\n  engine: irodori\n  voiceCaption: 低めの男性の声\n  styleCaption: 明るく\n  speed: 1.2\n  model: m-script\n"],
    ];
    for (const [label, voice] of edits) {
      await writeScript(slides, voice);
      await expectCalls(2, label);
    }
    expect((await sandbox.run(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    await expectCalls(0, "設定の geminiModel");
  });

  test("TTS-057: voice.engine だけを voicevox から irodori に書き換えると模した Irodori に2回、戻すと模した VOICEVOX に2回届く", async () => {
    const fake = await startFake();
    const engine = await startVoicevox();
    voicevox.push(engine);
    const run = () => render(fake, [], { VOICEVOX_URL: engine.url });

    await writeScript(twoSlides, "voice:\n  engine: voicevox\n");
    expect((await run()).code).toBe(0);
    expect(engine.count("/synthesis")).toBe(2);
    expect(fake.requests).toHaveLength(0);

    await writeScript(twoSlides, IRODORI_VOICE);
    engine.requests.length = 0;
    expect((await run()).code).toBe(0);
    expect(fake.speech()).toHaveLength(2);
    expect(engine.count("/synthesis")).toBe(0);

    await writeScript(twoSlides, "voice:\n  engine: voicevox\n");
    fake.requests.length = 0;
    expect((await run()).code).toBe(0);
    expect(engine.count("/synthesis")).toBe(2);
    expect(fake.requests).toHaveLength(0);
  });
});

describe("誤りと再試行", () => {
  test("TTS-058: 503 だけを5・10・20秒（待ちの行つき）で再試行し、そのほかの誤りは1回で止まって形が決まっている", async () => {
    await writeScript(oneSlide);

    // 503 を2回返してから成功。
    const recovering = await startFake(statusesThenWav([503, 503]));
    const ok = await render(recovering, ["--json"]);
    expect(ok.code, ok.stderr).toBe(0);
    expect(recovering.speech()).toHaveLength(3);
    expect(linesWith(ok.stderr, "5秒待って再試行します（1/3）")).toHaveLength(1);
    expect(linesWith(ok.stderr, "10秒待って再試行します（2/3）")).toHaveLength(1);
    expect(parseSingleJson(ok.stdout).ok).toBe(true);
    expect(ok.stderr.toLowerCase()).not.toContain("upload");

    // 503 を返し続ける。
    await rm(join(work, "audio"), { recursive: true, force: true });
    const busy = await startFake(() => ({ status: 503, json: { detail: "loading" } }));
    const exhausted = await renderError(busy);
    expect(busy.speech()).toHaveLength(4);
    expect(exhausted.code).toBe(1);
    expect(exhausted.json.error.code).toBe("tts-failed");
    expect(exhausted.json.error.message).toContain("503");
    for (const part of ["5秒待って再試行します（1/3）", "10秒待って再試行します（2/3）", "20秒待って再試行します（3/3）"]) {
      expect(linesWith(exhausted.stderr, part), part).toHaveLength(1);
    }

    // 400・422・401 は1回で止まる。
    const cases: [IrodoriReply, string[]][] = [
      [{ status: 400, body: '{"detail": "bad"}', headers: { "content-type": "application/json" } }, ["400", "bad"]],
      [{ status: 422, json: { detail: [{ msg: "secret-detail-array" }] } }, ["422"]],
      [{ status: 401, json: { detail: "unauthorized" } }, ["認証を求めています"]],
    ];
    for (const [reply, parts] of cases) {
      await rm(join(work, "audio"), { recursive: true, force: true });
      const fake = await startFake(() => reply);
      const failed = await renderError(fake);
      expect(fake.speech(), String(reply.status)).toHaveLength(1);
      expect(failed.code, String(reply.status)).toBe(1);
      expect(failed.json.error.code, String(reply.status)).toBe("tts-failed");
      for (const part of parts) expect(failed.json.error.message, String(reply.status)).toContain(part);
      expect(failed.json.error.message, String(reply.status)).not.toContain("secret-detail-array");
    }
  });

  test("TTS-058: 1枚目に成功し2枚目に 500 を返すと終了コード 1 で、audio/ に 001 の .wav と .json だけが残る", async () => {
    await writeScript(twoSlides);
    const fake = await startFake((_request, index) => (index === 0 ? wavReply() : { status: 500, json: { detail: "boom" } }));
    const failed = await renderError(fake);
    expect(failed.code).toBe(1);
    expect(failed.json.error.code).toBe("tts-failed");
    expect(failed.json.error.message).toContain("500");
    expect(fake.speech()).toHaveLength(2);
    expect(await audioFiles()).toEqual(["001.json", "001.wav"]);
  });
});

describe("返った音声", () => {
  test("TTS-059: 返った WAV を加工せずに置き、duration は 1.5 になる", async () => {
    const wav = makeWav(1.5);
    const fake = await startFake(() => wavReply(1.5));
    await writeScript(oneSlide);
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    expect((await readFile(join(work, "audio", "001.wav"))).equals(wav)).toBe(true);
    expect((await readJson("001.json")).duration).toBe(1.5);
  });

  test("TTS-059: RIFF で始まらない中身と 0 バイトは、1回で tts-failed の決まった文言になる", async () => {
    await writeScript(oneSlide);
    for (const body of [Buffer.from("this is not a wav"), Buffer.alloc(0)]) {
      await rm(join(work, "audio"), { recursive: true, force: true });
      const fake = await startFake(() => ({ body }));
      const failed = await renderError(fake);
      expect(fake.speech(), String(body.length)).toHaveLength(1);
      expect(failed.code).toBe(1);
      expect(failed.json.error.code).toBe("tts-failed");
      expect(failed.json.error.message).toBe("Irodori-TTS から WAV が返りませんでした（スライド 1）");
    }
  });
});

describe("エンジンの選び方", () => {
  test("TTS-060: voice.engine を省くと VOICEVOX だけに要求が届く", async () => {
    const fake = await startFake();
    const gem = await startGemini();
    gemini.push(gem);
    const engine = await startVoicevox();
    voicevox.push(engine);
    await writeWork(work, twoSlides, "video:\n  width: 320\n  height: 180\n");
    const result = await render(fake, [], { VOICEVOX_URL: engine.url, GEMINI_API_KEY: "dummy-gemini-key-for-acceptance", BANGER2MOVIE_GEMINI_API_URL: gem.url });
    expect(result.code, result.stderr).toBe(0);
    expect(fake.requests).toHaveLength(0);
    expect(gem.requests).toHaveLength(0);
    expect(engine.count("/synthesis")).toBe(2);
  });
});

describe("動画の説明欄と確認の順", () => {
  const credit = "読み上げ: Irodori-TTS";

  test("VIDEO-024: irodori の description.txt のクレジットが「読み上げ: Irodori-TTS」で、手元の資料では元の資料の行がない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    const description = await readFile(join(work, "description.txt"), "utf8");
    expect(description).toBe(`${SOURCE.title}\n\n元の資料: ${SOURCE.url}\n作者: ${SOURCE.author}（@${SOURCE.user}）\n\n${credit}\n`);
    for (const part of ["VOICEVOX", "Gemini"]) expect(description).not.toContain(part);

    const path = join(work, "script.yaml");
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace(/^ {2}url: .*$/m, "  url: local:/tmp/decks/talk").replace(/^ {2}version: 2$/m, "  version: 0").replace(/^ {2}author: .*$/m, (m) => `${m}\n  local: true`));
    expect((await render(fake)).code).toBe(0);
    const local = await readFile(join(work, "description.txt"), "utf8");
    for (const part of ["元の資料:", "local:", "/tmp/decks/talk", "VOICEVOX", "Gemini"]) expect(local).not.toContain(part);
    expect(local.endsWith(`${credit}\n`)).toBe(true);
  });

  test("VIDEO-025: ffmpeg-not-found と invalid-script は、模した Irodori への要求（/health を含む）より先に決まる", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    const noFfmpeg = await renderError(fake, { FFMPEG_PATH: join(sandbox.root, "no-ffmpeg") });
    expect(noFfmpeg.json.error.code).toBe("ffmpeg-not-found");

    await writeScript(twoSlides, "voice:\n  engine: irodori\n  speed: 3\n");
    const invalid = await renderError(fake);
    expect(invalid.json.error.code).toBe("invalid-script");
    expect(fake.requests).toHaveLength(0);
  });
});

interface Part {
  name: string;
  filename?: string;
  content: Buffer;
}

/** multipart/form-data の本文を部分に分ける。 */
function parseMultipart(contentType: string, raw: Buffer): Part[] {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const mark = Buffer.from(`--${boundary?.[1] ?? boundary?.[2] ?? ""}`);
  const parts: Part[] = [];
  let at = raw.indexOf(mark);
  while (at >= 0) {
    const start = at + mark.length;
    const next = raw.indexOf(mark, start);
    if (next < 0) break;
    const chunk = raw.subarray(start + 2, next - 2); // 前の CRLF と後ろの CRLF を除く
    const split = chunk.indexOf("\r\n\r\n");
    const head = chunk.subarray(0, split).toString("utf8");
    parts.push({
      name: /name="([^"]*)"/.exec(head)?.[1] ?? "",
      filename: /filename="([^"]*)"/.exec(head)?.[1],
      content: Buffer.from(chunk.subarray(split + 4)),
    });
    at = next;
  }
  return parts;
}

describe("参照音声（voice.reference）", () => {
  const REF_VOICE = "voice:\n  engine: irodori\n  reference: ref/me.wav\n  styleCaption: 明るく\n";
  const NOTICE = "参照音声を使います: ref/me.wav。本人の許可がある声だけを使ってください";
  let refWav: Buffer;

  beforeEach(async () => {
    refWav = makeWav(1.25);
    await mkdir(join(work, "ref"), { recursive: true });
    await writeFile(join(work, "ref", "me.wav"), refWav);
  });

  const idOf = (bytes: Buffer): string => `banger2movie-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;

  test("TTS-061: 登録が health のあと最初の合成の前に1回だけ届き、本文が決まりどおりで、合成が登録した声を使う", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, REF_VOICE);
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);

    const paths = fake.requests.map((r) => `${r.method} ${r.path}`);
    expect(paths.filter((p) => p === "POST /v1/audio/voices")).toHaveLength(1);
    expect(paths.some((p) => p === "PUT /v1/audio/voices" || p.startsWith("DELETE"))).toBe(false);
    const health = paths.indexOf(`GET ${HEALTH_PATH}`);
    const register = paths.indexOf("POST /v1/audio/voices");
    const firstSpeech = paths.indexOf("POST /v1/audio/speech");
    expect(health).toBeGreaterThanOrEqual(0);
    expect(health).toBeLessThan(register);
    expect(register).toBeLessThan(firstSpeech);

    const request = fake.registrations()[0]!;
    expect(String(request.headers["content-type"])).toContain("multipart/form-data");
    expect(request.headers.authorization).toBeUndefined();
    const parts = parseMultipart(String(request.headers["content-type"]), request.raw);
    const file = parts.find((p) => p.name === "file");
    const voiceId = parts.find((p) => p.name === "voice_id");
    expect(file?.content.equals(refWav)).toBe(true);
    expect(file?.filename).toBe("reference.wav");
    expect(voiceId?.content.toString("utf8")).toBe(idOf(refWav));
    expect(request.raw.toString("latin1")).not.toContain("me.wav");

    expect(fake.speech()).toHaveLength(2);
    for (const speech of fake.speech()) {
      const body = sentSpeech(speech);
      expect(body.voice).toBe(idOf(refWav));
      expect("voice_caption" in (body.irodori ?? {})).toBe(false);
      expect(body.irodori?.style_caption).toBe("明るく");
    }
  });

  test("TTS-061: styleCaption が空文字のとき、合成の本文に voice_caption も style_caption もない", async () => {
    const fake = await startFake();
    await writeScript(oneSlide, 'voice:\n  engine: irodori\n  reference: ref/me.wav\n  styleCaption: ""\n');
    const result = await render(fake);
    expect(result.code, result.stderr).toBe(0);
    const irodoriBody = sentSpeech(fake.speech()[0]!).irodori ?? {};
    expect("voice_caption" in irodoriBody).toBe(false);
    expect("style_caption" in irodoriBody).toBe(false);
  });

  test("TTS-062: --json 付きで成功し、知らせる行がちょうど1行で標準出力は JSON 1つ。--json なしでも1行で upload がない", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, REF_VOICE);
    const json = await render(fake, ["--json"]);
    expect(json.code, json.stderr).toBe(0);
    expect(linesWith(json.stderr, NOTICE)).toHaveLength(1);
    expect(parseSingleJson(json.stdout).ok).toBe(true);

    await rm(join(work, "audio"), { recursive: true, force: true });
    const plain = await render(fake);
    expect(plain.code, plain.stderr).toBe(0);
    expect(linesWith(plain.stderr, NOTICE)).toHaveLength(1);
    expect(plain.stderr.toLowerCase()).not.toContain("upload");
  });

  test("TTS-063: key の並び、何も変えなければ要求0回、名前だけの変更は0回、中身の変更は再登録と再合成、reference を消すと none に戻る", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, REF_VOICE);
    expect((await render(fake)).code).toBe(0);
    const refHash = createHash("sha256").update(refWav).digest("hex");
    for (const [i, narration] of ["一枚目の台本", "二枚目の台本"].entries()) {
      expect((await readJson(`00${i + 1}.json`)).key).toBe(sha256(["irodori", "irodori-tts", "", "明るく", refHash, 1, narration]));
    }

    fake.requests.length = 0;
    const again = await render(fake);
    expect(again.code, again.stderr).toBe(0);
    expect(fake.requests).toHaveLength(0);
    expect(again.stderr).not.toContain("参照音声を使います");

    await rename(join(work, "ref", "me.wav"), join(work, "ref", "me2.wav"));
    await writeScript(twoSlides, REF_VOICE.replace("ref/me.wav", "ref/me2.wav"));
    const renamed = await render(fake);
    expect(renamed.code, renamed.stderr).toBe(0);
    expect(fake.requests).toHaveLength(0);

    const other = makeWav(2.5);
    await writeFile(join(work, "ref", "me2.wav"), other);
    const changed = await render(fake, [], {});
    expect(changed.code, changed.stderr).toBe(0);
    expect(fake.registrations()).toHaveLength(1);
    expect(fake.speech()).toHaveLength(2);
    const parts = parseMultipart(String(fake.registrations()[0]!.headers["content-type"]), fake.registrations()[0]!.raw);
    expect(parts.find((p) => p.name === "voice_id")?.content.toString("utf8")).toBe(idOf(other));

    fake.requests.length = 0;
    await writeScript(twoSlides, "voice:\n  engine: irodori\n  styleCaption: 明るく\n");
    const removed = await render(fake);
    expect(removed.code, removed.stderr).toBe(0);
    expect(fake.speech()).toHaveLength(2);
    expect(fake.registrations()).toHaveLength(0);
    for (const speech of fake.speech()) expect(sentSpeech(speech).voice).toBe("none");
  });

  test("TTS-063: 参照音声のない irodori の key は従来の並びのまま", async () => {
    const fake = await startFake();
    await writeScript(twoSlides);
    expect((await render(fake)).code).toBe(0);
    expect((await readJson("001.json")).key).toBe(sha256(["irodori", "irodori-tts", DEFAULT_VOICE_CAPTION, DEFAULT_STYLE_CAPTION, "", 1, "一枚目の台本"]));
  });

  test("TTS-064: 登録が 500・404 で止まり、401 は認証の文言で、合成は0回で audio に音声ができない", async () => {
    await writeScript(twoSlides, REF_VOICE);
    for (const status of [500, 404]) {
      const fake = await startFake();
      fake.voices = () => ({ status, json: { detail: "x" } });
      const failed = await renderError(fake);
      expect(failed.code, String(status)).toBe(1);
      expect(failed.json.error.code).toBe("tts-failed");
      expect(failed.json.error.message).toContain(`参照音声をサーバに登録できませんでした（HTTP ${status}）`);
      expect(fake.speech()).toHaveLength(0);
      expect(fake.registrations()).toHaveLength(1);
      expect(fake.requests.some((r) => r.method === "PUT" || r.method === "DELETE")).toBe(false);
      expect((await audioFiles()).filter((f) => f.endsWith(".wav"))).toEqual([]);
    }
    const auth = await startFake();
    auth.voices = () => ({ status: 401, json: { detail: "no" } });
    const denied = await renderError(auth);
    expect(denied.code).toBe(1);
    expect(denied.json.error.code).toBe("tts-failed");
    expect(denied.json.error.message).toContain("認証を求めています");
    expect(auth.speech()).toHaveLength(0);
  });

  test("TTS-065: 一度 render したあと台本を1枚直して render すると、登録の 409 を成功として扱い、直した1枚だけを合成する", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, REF_VOICE);
    expect((await render(fake)).code).toBe(0);
    expect(fake.registrations()).toHaveLength(1);

    fake.requests.length = 0;
    await writeScript([twoSlides[0]!, { narration: "直した二枚目の台本" }], REF_VOICE);
    const second = await render(fake, ["--json"]);
    expect(second.code, second.stderr).toBe(0);
    expect(JSON.parse(second.stdout).error).toBeUndefined();
    // 同じ中身を同じ ID で登録し直し、模した Irodori（本物と同じ形）は 409 を返す。
    expect(fake.registrations()).toHaveLength(1);
    const parts = parseMultipart(String(fake.registrations()[0]!.headers["content-type"]), fake.registrations()[0]!.raw);
    expect(parts.find((p) => p.name === "voice_id")?.content.toString("utf8")).toBe(idOf(refWav));
    expect(fake.speech()).toHaveLength(1);
    expect(sentSpeech(fake.speech()[0]!).voice).toBe(idOf(refWav));
    expect(sentSpeech(fake.speech()[0]!).input).toBe("直した二枚目の台本");
    expect(fake.requests.some((r) => r.method === "PUT" || r.method === "DELETE" || (r.method === "GET" && r.path.startsWith(VOICES_PATH)))).toBe(false);
    expect(linesWith(second.stderr, NOTICE)).toHaveLength(1);
    expect(second.stderr).not.toContain("登録できませんでした");
  });

  test("TTS-065: 登録にいつも 409 を返すサーバ（別の作業フォルダで登録済み）でも、初めての render が成功する", async () => {
    const fake = await startFake();
    fake.voices = () => ({ status: 409, json: { error: { message: "Voice 'x' already exists. Use PUT to replace it.", type: "invalid_request_error" } } });
    await writeScript(twoSlides, REF_VOICE);
    const first = await render(fake, ["--json"]);
    expect(first.code, first.stderr).toBe(0);
    expect(fake.registrations()).toHaveLength(1);
    expect(fake.speech()).toHaveLength(2);
    expect(fake.requests.some((r) => r.method === "PUT")).toBe(false);
    expect((await audioFiles()).filter((f) => f.endsWith(".wav"))).toHaveLength(2);
  });

  test("TTS-064: 登録の 503 は再試行し、1回で成功すれば知らせる行は1行、返し続ければ4回で tts-failed", async () => {
    await writeScript(twoSlides, REF_VOICE);
    const recovering = await startFake();
    recovering.voices = (_request, index) => (index === 0 ? { status: 503, json: { detail: "busy" } } : { json: { ok: true } });
    const ok = await render(recovering);
    expect(ok.code, ok.stderr).toBe(0);
    expect(recovering.registrations()).toHaveLength(2);
    expect(linesWith(ok.stderr, "5秒待って再試行します（1/3）")).toHaveLength(1);
    expect(linesWith(ok.stderr, "参照音声を使います")).toHaveLength(1);

    await rm(join(work, "audio"), { recursive: true, force: true });
    const busy = await startFake();
    busy.voices = () => ({ status: 503, json: { detail: "busy" } });
    const failed = await renderError(busy);
    expect(busy.registrations()).toHaveLength(4);
    expect(busy.speech()).toHaveLength(0);
    expect(failed.code).toBe(1);
    expect(failed.json.error.code).toBe("tts-failed");
    expect(failed.json.error.message).toContain("参照音声をサーバに登録できませんでした（HTTP 503）");
  });

  test("TTS-064: 一度 render したあと参照音声のファイルを消すと、要求0回で invalid-script（voice.reference）", async () => {
    const fake = await startFake();
    await writeScript(twoSlides, REF_VOICE);
    expect((await render(fake)).code).toBe(0);
    await rm(join(work, "ref", "me.wav"));
    fake.requests.length = 0;
    const result = await render(fake, ["--json"]);
    expect(result.code).toBe(1);
    const json = parseSingleJson(result.stdout) as unknown as { error: { code: string }; errors: { path: string }[] };
    expect(json.error.code).toBe("invalid-script");
    expect(json.errors.map((e) => e.path)).toContain("voice.reference");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("README の Irodori-TTS の説明", () => {
  test("TTS-066: README.md に、Irodori-TTS の立て方・接続先・声の説明と話し方・要るもの・透かし・クレジット・ライセンスが書かれ、禁じる語がない", async () => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    for (const part of [
      "voice.engine: irodori",
      "IRODORI_URL",
      "irodoriUrl",
      "voiceCaption",
      "styleCaption",
      "irodori_openai_tts",
      "8088",
      "5GB",
      "Apple Silicon",
      "uv sync",
      "CMAKE_POLICY_VERSION_MINIMUM",
      "SilentCipher",
      "読み上げ: Irodori-TTS",
      "MIT",
    ]) {
      expect(readme, part).toContain(part);
    }
    for (const absent of ["google cloud", "oauth", "youtube-client.json", "quota", "upload"]) {
      expect(readme.toLowerCase(), absent).not.toContain(absent);
    }
  });

  test("TTS-067: README.md の voice.reference の説明に、本人の許可がある声だけを使い他人の声を真似ないことが書かれている", async () => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    for (const part of ["voice.reference", "permission", "someone else's voice"]) expect(readme, part).toContain(part);
    const line = readme.split("\n").find((l) => l.includes("`voice.reference`") && l.includes("permission") && l.includes("someone else's voice"));
    expect(line).toBeDefined();
  });
});
