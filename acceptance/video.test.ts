import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, repoRoot, Sandbox } from "./helpers/cli.js";
import { frameAt, probe, writeFailingFfmpeg } from "./helpers/ffmpeg.js";
import { startEngine as startFakeEngine, type FakeEngine } from "./helpers/voicevox.js";
import { SOURCE, writeWork, type Rgb, type SlideSpec } from "./helpers/work.js";

// render は子プロセスで ffmpeg まで動かすので、既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 30_000 });

let sandbox: Sandbox;
let work: string;
let engine: FakeEngine;

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  await mkdir(work, { recursive: true });
  // 合成の要求には1秒の音声を返す。スライドの長さは 1 ＋ pause（既定 0.5）＝ 1.5 秒。
  engine = await startFakeEngine();
});

afterEach(async () => {
  await engine.close();
  await sandbox.dispose();
});

const RED: Rgb = [220, 30, 30];
const BLUE: Rgb = [30, 30, 220];
const SLIDE_SECONDS = 1.5;

/** 速く済ませるための小さな動画の設定（大きさを確かめないテストで使う）。 */
const SMALL = "video:\n  width: 320\n  height: 180\n";

/** 3枚（2枚目は skip: true）。 */
const threeSlides: SlideSpec[] = [
  { narration: "一枚目", color: RED },
  { narration: "飛ばす", skip: true },
  { narration: "三枚目", color: BLUE },
];

/** 動画の組み立てには、`FFMPEG_PATH` を渡さなければ PATH の ffmpeg を使う。 */
function render(extra: string[] = [], env: Record<string, string> = {}) {
  return sandbox.run(["render", work, ...extra], { env: { PATH: process.env.PATH ?? "", VOICEVOX_URL: engine.url, ...env } });
}

interface Ok {
  ok: true;
  video: string;
  description: string;
  duration: number;
  slides: number;
}

interface Err {
  ok: false;
  error: { code: string; message: string };
}

function near(actual: Rgb, expected: Rgb, tolerance = 40): boolean {
  return actual.every((value, i) => Math.abs(value - (expected[i] as number)) <= tolerance);
}

const expectedDescription = `${SOURCE.title}\n\n元の資料: ${SOURCE.url}\n作者: ${SOURCE.author}（@${SOURCE.user}）\n\nVOICEVOX:ずんだもん\n`;

describe("動画", () => {
  test("VIDEO-001: VIDEO-015: 3枚（1枚は skip）の render で、H.264・yuv420p の映像と 44100 Hz・2チャンネルの AAC の音声を持ち、大きさとフレームレートが video の設定どおりの video.mp4 ができる", async () => {
    await writeWork(work, threeSlides, "video:\n  width: 640\n  height: 360\n  fps: 24\n");
    const result = await render();
    expect(result.code).toBe(0);
    const info = await probe(join(work, "video.mp4"));
    const videoStream = info.streams.find((s) => s.codec_type === "video");
    const audioStream = info.streams.find((s) => s.codec_type === "audio");
    expect(videoStream?.codec_name).toBe("h264");
    expect(videoStream?.width).toBe(640);
    expect(videoStream?.height).toBe(360);
    expect(videoStream?.r_frame_rate).toBe("24/1");
    expect(videoStream?.pix_fmt).toBe("yuv420p");
    expect(audioStream?.codec_name).toBe("aac");
    expect(audioStream?.sample_rate).toBe("44100");
    expect(audioStream?.channels).toBe(2);
  });

  test("VIDEO-002: VIDEO-016: 動画の長さが skip でない2枚の「音声の長さ ＋ pause」の合計と 0.2 秒以内で一致し、--json の video・description が絶対パス、slides が 2、duration が小数1桁以下でその長さと合う", async () => {
    await writeWork(work, threeSlides, SMALL);
    const result = await render(["--json"]);
    expect(result.code).toBe(0);
    const json = parseSingleJson(result.stdout) as unknown as Ok;
    const seconds = Number((await probe(join(work, "video.mp4"))).format.duration);
    expect(Math.abs(seconds - 2 * SLIDE_SECONDS)).toBeLessThanOrEqual(0.2);
    expect(json.video).toBe(join(work, "video.mp4"));
    expect(json.description).toBe(join(work, "description.txt"));
    expect(json.slides).toBe(2);
    expect(Math.round(json.duration * 10) / 10).toBe(json.duration);
    expect(Math.abs(json.duration - seconds)).toBeLessThanOrEqual(0.2);
  });

  test("VIDEO-003: 1枚目と2枚目の色が違うとき、それぞれの長さの中ほどのフレームがその色になる", async () => {
    await writeWork(work, [
      { narration: "赤", color: RED },
      { narration: "青", color: BLUE },
    ], SMALL);
    expect((await render()).code).toBe(0);
    const video = join(work, "video.mp4");
    const first = await frameAt(video, SLIDE_SECONDS / 2, sandbox.root);
    const second = await frameAt(video, SLIDE_SECONDS * 1.5, sandbox.root);
    const center = (image: typeof first) => image.pixel(Math.floor(image.width / 2), Math.floor(image.height / 2));
    expect(near(center(first), RED)).toBe(true);
    expect(near(center(second), BLUE)).toBe(true);
  });

  test("VIDEO-004: 4:3 の画像を 1920x1080 の動画にすると、フレームの左右の端が黒になる", async () => {
    await writeWork(work, [{ narration: "四対三", color: RED, size: [800, 600] }]);
    expect((await render()).code).toBe(0);
    const frame = await frameAt(join(work, "video.mp4"), SLIDE_SECONDS / 2, sandbox.root);
    expect([frame.width, frame.height]).toEqual([1920, 1080]);
    expect(near(frame.pixel(5, 540), [0, 0, 0], 16)).toBe(true);
    expect(near(frame.pixel(1914, 540), [0, 0, 0], 16)).toBe(true);
    expect(near(frame.pixel(960, 540), RED)).toBe(true);
  });

  test("VIDEO-009: --json 付きの render の出力に video・description・duration・slides がある", async () => {
    await writeWork(work, threeSlides, SMALL);
    const result = await render(["--json"]);
    expect(result.code).toBe(0);
    const json = parseSingleJson(result.stdout);
    for (const key of ["video", "description", "duration", "slides"]) expect(json).toHaveProperty(key);
  });

  test("VIDEO-022: --json なしで成功すると、標準エラーに video.mp4 の絶対パスと YouTube Studio で上げる案内が出て、upload を含まない", async () => {
    await writeWork(work, threeSlides, SMALL);
    const result = await render();
    expect(result.code).toBe(0);
    expect(result.stderr).toContain(join(work, "video.mp4"));
    expect(result.stderr).toContain("動画を確かめてから YouTube Studio で上げてください");
    expect(result.stderr).not.toContain("upload");
  });
});

describe("説明欄の文章", () => {
  test("VIDEO-005: VIDEO-018: description.txt が題名・元の資料・作者・@ユーザー・VOICEVOX:ずんだもん を説明欄の形で持ち、末尾が改行1つで終わる", async () => {
    await writeWork(work, threeSlides, SMALL);
    expect((await render()).code).toBe(0);
    const text = await readFile(join(work, "description.txt"), "utf8");
    for (const part of [SOURCE.title, SOURCE.url, SOURCE.author, `@${SOURCE.user}`, "VOICEVOX:ずんだもん"]) expect(text).toContain(part);
    expect(text).toBe(expectedDescription);
    expect(text.endsWith("\n") && !text.endsWith("\n\n")).toBe(true);
  });
});

describe("手元の資料の説明欄", () => {
  test("VIDEO-019: source.url が local: のとき、description.txt に local:・パス・元の資料: を書かない", async () => {
    await writeWork(work, threeSlides, SMALL);
    const path = join(work, "script.yaml");
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace(/^ {2}url: .*$/m, "  url: local:/tmp/decks/talk").replace(/^ {2}version: 2$/m, "  version: 0").replace(/^ {2}author: .*$/m, (m) => `${m}\n  local: true`));
    const result = await render();
    expect(result.code, result.stderr).toBe(0);
    const description = await readFile(join(work, "description.txt"), "utf8");
    for (const part of ["local:", "/tmp/decks/talk", "元の資料:"]) expect(description).not.toContain(part);
    for (const part of [SOURCE.title, SOURCE.author, `@${SOURCE.user}`, "VOICEVOX:ずんだもん"]) expect(description).toContain(part);
  });
});

describe("ffmpeg が見つからない", () => {
  test("VIDEO-006: FFMPEG_PATH が存在しないパスのとき、合成の要求0回で ffmpeg-not-found の 1 になる", async () => {
    await writeWork(work, threeSlides);
    const result = await render(["--json"], { FFMPEG_PATH: join(sandbox.root, "no-ffmpeg") });
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("ffmpeg-not-found");
    expect(engine.count("/synthesis")).toBe(0);
  });

  test("VIDEO-012: FFMPEG_PATH が実行の権限のないファイルのとき、合成の要求0回で ffmpeg-not-found の 1 になる", async () => {
    await writeWork(work, threeSlides);
    const path = join(sandbox.root, "not-executable");
    await writeFile(path, "#!/bin/sh\nexit 0\n");
    await chmod(path, 0o644);
    const result = await render(["--json"], { FFMPEG_PATH: path });
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("ffmpeg-not-found");
    expect(engine.count("/synthesis")).toBe(0);
  });

  test("VIDEO-013: FFMPEG_PATH が存在しないパスのとき、--json なしでは標準エラーに入れ方が出る", async () => {
    await writeWork(work, threeSlides);
    const result = await render([], { FFMPEG_PATH: join(sandbox.root, "no-ffmpeg") });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("brew install ffmpeg");
    expect(result.stderr).toContain("sudo apt install ffmpeg");
  });

  test("VIDEO-014: 誤りのある script.yaml で FFMPEG_PATH も存在しないとき、invalid-script になる", async () => {
    await writeWork(work, threeSlides, "voice:\n  speed: 3\n");
    const result = await render(["--json"], { FFMPEG_PATH: join(sandbox.root, "no-ffmpeg") });
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("invalid-script");
  });
});

describe("ffmpeg の失敗", () => {
  const lines = ["first line", "Error opening input file", "Conversion failed!"];

  test("VIDEO-007: VIDEO-011: ffmpeg が失敗すると 1 で、前の video.mp4 と description.txt の中身が変わらず、書きかけのファイルが残らない", async () => {
    await writeWork(work, threeSlides, SMALL);
    await writeFile(join(work, "video.mp4"), "前の動画");
    await writeFile(join(work, "description.txt"), "前の説明\n");
    const before = (await readdir(work)).sort();
    const result = await render([], { FFMPEG_PATH: await writeFailingFfmpeg(sandbox.root, lines) });
    expect(result.code).toBe(1);
    expect(await readFile(join(work, "video.mp4"), "utf8")).toBe("前の動画");
    expect(await readFile(join(work, "description.txt"), "utf8")).toBe("前の説明\n");
    // 増えてよいのは音声のフォルダだけ。
    expect((await readdir(work)).sort()).toEqual([...before, "audio"].sort());
  });

  test("VIDEO-010: ffmpeg が失敗すると、--json で ffmpeg-failed になり、message に ffmpeg の標準エラーの最後の行が入る", async () => {
    await writeWork(work, threeSlides, SMALL);
    const result = await render(["--json"], { FFMPEG_PATH: await writeFailingFfmpeg(sandbox.root, lines) });
    expect(result.code).toBe(1);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.error.code).toBe("ffmpeg-failed");
    expect(json.error.message).toContain("Conversion failed!");
  });
});

describe("動画を上げる（人の作業）", () => {
  test("VIDEO-023: README.md に YouTube Studio で人が上げる手順と公開範囲があり、YouTube 連携の準備と upload がない", async () => {
    const readme = await readFile(join(repoRoot, "README.md"), "utf8");
    for (const part of ["YouTube Studio", "video.mp4", "description.txt", "Private", "Unlisted", "Public"]) {
      expect(readme, part).toContain(part);
    }
    expect(readme).toMatch(/(watch|check|review)[^\n]*`video\.mp4`/i);
    expect(readme).toMatch(/`description\.txt`[^\n]*description (box|field)/i);
    expect(readme).toMatch(/first[^\n]*`Private` or `Unlisted`[^\n]*`Public`/i);
    for (const absent of ["google cloud", "oauth", "youtube-client.json", "quota", "upload"]) {
      expect(readme.toLowerCase(), absent).not.toContain(absent);
    }
  });
});
