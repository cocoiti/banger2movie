import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CliError } from "../errors.js";
import { DEFAULTS, type Script, type Slide } from "../script.js";
import { buildVideo, concatArgs, roundDuration, segmentArgs, slideFrames, videoSlides, type VideoSlide } from "./assemble.js";
import { isAlive, readPid, writeFakeFfmpeg, writesLastArg, writesPidAndWaits } from "./test-ffmpeg.js";

let dir: string;
let bin: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-video-test-"));
  bin = await mkdtemp(join(tmpdir(), "banger2movie-video-bin-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(bin, { recursive: true, force: true });
});

function slide(pause: number, skip = false, image = "slides/001.png"): Slide {
  return { image, imagePath: join("/work", image), text: "", notes: "", narration: "台本", pause, skip };
}

function script(slides: Slide[]): Script {
  return {
    version: 1,
    source: { url: "", user: "", slug: "", version: 1, title: "", author: "", lang: "ja", local: false },
    video: { ...DEFAULTS.video },
    voice: { ...DEFAULTS.voice },
    slides,
  };
}

const video = { width: 1920, height: 1080, fps: 30 };
const twoSlides: VideoSlide[] = [
  { image: "/work/slides/001.png", wav: "/work/audio/001.wav", duration: 1.8 },
  { image: "/work/slides/003.png", wav: "/work/audio/003.wav", duration: 1.5 },
];

describe("videoSlides・roundDuration", () => {
  test("skip でないスライドの画像と、音声の長さ ＋ pause を、音声の順に並べる", () => {
    const s = script([slide(0.5, false, "slides/001.png"), slide(0.5, true, "slides/002.png"), slide(0, false, "slides/003.png")]);
    const slides = videoSlides(s, [
      { slide: 1, wav: "/work/audio/001.wav", duration: 1.25, cached: false },
      { slide: 3, wav: "/work/audio/003.wav", duration: 2, cached: true },
    ]);
    expect(slides).toEqual([
      { image: "/work/slides/001.png", wav: "/work/audio/001.wav", duration: 1.75 },
      { image: "/work/slides/003.png", wav: "/work/audio/003.wav", duration: 2 },
    ]);
    expect(roundDuration(slides)).toBe(3.8);
  });

  test("合計を小数1桁に丸める", () => {
    expect(roundDuration([{ image: "", wav: "", duration: 1.234 }, { image: "", wav: "", duration: 2.0 }])).toBe(3.2);
    expect(roundDuration([{ image: "", wav: "", duration: 0.05 }])).toBe(0.1);
  });
});

describe("slideFrames", () => {
  test("各スライドの長さをフレームにし、合計は全体の長さを丸めたものになる", () => {
    expect(slideFrames([1.8, 1.5], 30)).toEqual([54, 45]);
    const durations = Array.from({ length: 100 }, () => 1.01);
    const frames = slideFrames(durations, 30);
    expect(frames.reduce((a, b) => a + b, 0)).toBe(Math.round(101 * 30));
  });

  test("1フレームより短いスライドも少なくとも1フレーム映し、あとのスライドで取り戻す", () => {
    expect(slideFrames([0.01, 1], 30)).toEqual([1, 29]);
  });
});

describe("ffmpeg の引数", () => {
  test("区間は縦横の比を保って黒で埋め、H.264・yuv420p の映像と 44100 Hz ステレオの音声をスライドの長さで作る", () => {
    const args = segmentArgs(twoSlides[0] as VideoSlide, video, 54, "001");
    const filter = args[args.indexOf("-filter_complex") + 1] as string;
    expect(filter).toContain("scale=1920:1080:force_original_aspect_ratio=decrease");
    expect(filter).toContain("pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black");
    expect(filter).toContain("aresample=44100");
    expect(filter).toContain("channel_layouts=stereo");
    expect(filter).toContain("apad=whole_dur=1.800,atrim=end=1.800");
    expect(args.slice(args.indexOf("-frames:v"), args.indexOf("-frames:v") + 4)).toEqual(["-frames:v", "54", "-r", "30"]);
    expect(args).toContain("libx264");
    expect(args[args.indexOf("-pattern_type") + 1]).toBe("none");
    expect(args.at(-1)).toBe("001.wav");
  });

  test("つなぐときは映像をそのまま写し、音声を AAC 128 kbps にし、索引を先頭に置く", () => {
    const args = concatArgs("/work/.video.tmp.mp4");
    expect(args.join(" ")).toContain("-c:v copy -c:a aac -b:a 128k -ar 44100 -ac 2 -movflags +faststart");
    expect(args.at(-1)).toBe("/work/.video.tmp.mp4");
  });
});

describe("buildVideo", () => {
  test("成功したら video.mp4 に置き換え、作業フォルダに一時ファイルを残さず、区間の一時フォルダを消す", async () => {
    await writeFile(join(dir, "video.mp4"), "old");
    const log = join(bin, "cwd.txt");
    const ffmpeg = await writeFakeFfmpeg(bin, `pwd >> '${log}'\n${writesLastArg("new")}`);
    const path = await buildVideo({ ffmpeg, workDir: dir, video, slides: twoSlides });
    expect(path).toBe(join(dir, "video.mp4"));
    expect(await readFile(path, "utf8")).toBe("new");
    expect(await readdir(dir)).toEqual(["video.mp4"]);
    const cwds = [...new Set((await readFile(log, "utf8")).trim().split("\n"))];
    expect(cwds).toHaveLength(1);
    expect(await readdir(cwds[0] as string).catch(() => "gone")).toBe("gone");
  });

  test("区間に失敗したら ffmpeg-failed で、前の video.mp4 を変えない", async () => {
    await writeFile(join(dir, "video.mp4"), "old");
    const ffmpeg = await writeFakeFfmpeg(bin, "echo broken >&2\nexit 1\n");
    const error = await buildVideo({ ffmpeg, workDir: dir, video, slides: twoSlides }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe("ffmpeg-failed");
    expect(await readdir(dir)).toEqual(["video.mp4"]);
    expect(await readFile(join(dir, "video.mp4"), "utf8")).toBe("old");
  });

  test("つなぐときに書きかけで失敗したら、一時ファイルを消して前の video.mp4 を変えない", async () => {
    await writeFile(join(dir, "video.mp4"), "old");
    const ffmpeg = await writeFakeFfmpeg(bin, `${writesLastArg("partial")}case "$last" in *.mp4) case "$last" in /*) exit 1;; esac;; esac\n`);
    const error = await buildVideo({ ffmpeg, workDir: dir, video, slides: twoSlides }).catch((e: unknown) => e);
    expect((error as CliError).code).toBe("ffmpeg-failed");
    expect(await readdir(dir)).toEqual(["video.mp4"]);
    expect(await readFile(join(dir, "video.mp4"), "utf8")).toBe("old");
  });
});

describe("buildVideo（中止）", () => {
  const reason = new Error("stopped");

  test("区間を作っている間に中止になったら、ffmpeg を止め、区間の一時フォルダを消し、前の video.mp4 を変えない", async () => {
    await writeFile(join(dir, "video.mp4"), "old");
    const log = join(bin, "cwd.txt");
    const pidFile = join(bin, "pid");
    const ffmpeg = await writeFakeFfmpeg(bin, `pwd > '${log}'\n${writesPidAndWaits(pidFile)}`);
    const stop = new AbortController();
    const building = buildVideo({ ffmpeg, workDir: dir, video, slides: twoSlides, signal: stop.signal });
    const pid = await vi.waitFor(() => readPid(pidFile));
    stop.abort(reason);
    await expect(building).rejects.toBe(reason);
    expect(isAlive(pid)).toBe(false);
    expect(await readdir(dir)).toEqual(["video.mp4"]);
    expect(await readFile(join(dir, "video.mp4"), "utf8")).toBe("old");
    const segments = (await readFile(log, "utf8")).trim();
    expect(await readdir(segments).catch(() => "gone")).toBe("gone");
  });

  test("つないでいる間に中止になったら、書きかけの一時ファイルを消し、前の video.mp4 を変えない", async () => {
    await writeFile(join(dir, "video.mp4"), "old");
    const pidFile = join(bin, "pid");
    // 区間（相対パスの出力）はすぐ終わり、つなぐとき（絶対パスの出力）だけ、書きかけを残して待ち続ける。
    const waits = writesPidAndWaits(pidFile).replaceAll("\n", "; ");
    const ffmpeg = await writeFakeFfmpeg(bin, `${writesLastArg("partial")}case "$last" in /*) ${waits};; esac\n`);
    const stop = new AbortController();
    const building = buildVideo({ ffmpeg, workDir: dir, video, slides: twoSlides, signal: stop.signal });
    await vi.waitFor(() => readPid(pidFile));
    expect((await readdir(dir)).sort()).toEqual([".video.tmp.mp4", "video.mp4"]);
    stop.abort(reason);
    await expect(building).rejects.toBe(reason);
    expect(await readdir(dir)).toEqual(["video.mp4"]);
    expect(await readFile(join(dir, "video.mp4"), "utf8")).toBe("old");
  });

  test("もう中止になっていたら、ffmpeg を起動せずに中止の理由で失敗する", async () => {
    const log = join(bin, "cwd.txt");
    const ffmpeg = await writeFakeFfmpeg(bin, `pwd >> '${log}'\n${writesLastArg("new")}`);
    const stop = new AbortController();
    stop.abort(reason);
    await expect(buildVideo({ ffmpeg, workDir: dir, video, slides: twoSlides, signal: stop.signal })).rejects.toBe(reason);
    expect(await readFile(log, "utf8").catch(() => "none")).toBe("none");
    expect(await readdir(dir)).toEqual([]);
  });
});
