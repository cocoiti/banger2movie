import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cliEntry, Sandbox } from "./helpers/cli.js";
import { startEngine as startFakeEngine, type FakeEngine } from "./helpers/voicevox.js";
import { startIrodori } from "./helpers/irodori.js";
import { writeWork } from "./helpers/work.js";

// render を子プロセスで動かして止めるので、既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 30_000 });

let sandbox: Sandbox;
let work: string;
let tmpDir: string;
let engine: FakeEngine;
const children: ChildProcess[] = [];
const slowServers: Server[] = [];

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  tmpDir = join(sandbox.root, "tmp");
  await mkdir(work, { recursive: true });
  await mkdir(tmpDir, { recursive: true });
  engine = await startFakeEngine();
});

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  await Promise.all(slowServers.splice(0).map((s) => new Promise<void>((resolve) => { s.closeAllConnections(); s.close(() => resolve()); })));
  await engine.close();
  await sandbox.dispose();
});

const SMALL = "video:\n  width: 320\n  height: 180\n";

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/** 条件が満ちるまで待つ（実時間の上限はテストのタイムアウトに任せる）。 */
async function until(condition: () => Promise<boolean> | boolean): Promise<void> {
  while (!(await condition())) await new Promise((resolve) => setTimeout(resolve, 20));
}

/** 自分の pid を書いて、そのまま長く待つ ffmpeg の代わり。 */
async function writeWaitingFfmpeg(): Promise<{ path: string; pidFile: string }> {
  const path = join(sandbox.root, "waiting-ffmpeg");
  const pidFile = join(sandbox.root, "ffmpeg.pid");
  await writeFile(path, `#!/bin/sh\necho $$ > '${pidFile}.part'\nmv '${pidFile}.part' '${pidFile}'\nexec sleep 600\n`);
  await chmod(path, 0o755);
  return { path, pidFile };
}

interface Running {
  child: ChildProcess;
  result: Promise<{ code: number | null; stdout: string }>;
}

/** render を始める。シグナルは、この node のプロセスだけに送る。 */
function start(args: string[], env: Record<string, string>): Running {
  const child = spawn(process.execPath, [cliEntry, ...args], {
    cwd: sandbox.root,
    env: { HOME: sandbox.home, XDG_CONFIG_HOME: sandbox.configHome, PATH: process.env.PATH ?? "", TMPDIR: tmpDir, ...env },
  });
  children.push(child);
  let stdout = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.resume();
  const result = new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout }));
  });
  return { child, result };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** ffmpeg の代わりが起動するまで待ち、シグナルを送って、終わりを待つ。 */
async function stopWhileFfmpegRuns(signal: NodeJS.Signals, extraArgs: string[] = []) {
  const ffmpeg = await writeWaitingFfmpeg();
  const running = start(["render", work, ...extraArgs], { FFMPEG_PATH: ffmpeg.path, VOICEVOX_URL: engine.url });
  await until(async () => (await exists(ffmpeg.pidFile)) && (await readFile(ffmpeg.pidFile, "utf8")).trim() !== "");
  const pid = Number((await readFile(ffmpeg.pidFile, "utf8")).trim());
  running.child.kill(signal);
  const result = await running.result;
  return { ...result, pid };
}

async function expectNoLeftovers(): Promise<void> {
  expect((await readdir(tmpDir)).filter((name) => name.startsWith("banger2movie-video-"))).toEqual([]);
  expect(await exists(join(work, ".video.tmp.mp4"))).toBe(false);
}

describe("render を止める", () => {
  test("VIDEO-026: VIDEO-028: ffmpeg の起動後に SIGINT を送ると 130 で終わり、一時フォルダと .video.tmp.mp4 が残らず、ffmpeg のプロセスも生きていない", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    const { code, pid } = await stopWhileFfmpegRuns("SIGINT");
    expect(code).toBe(130);
    await expectNoLeftovers();
    expect(alive(pid)).toBe(false);
  });

  test("VIDEO-027: VIDEO-028: ffmpeg の起動後に SIGTERM を送ると 143 で終わり、一時フォルダと .video.tmp.mp4 が残らず、ffmpeg のプロセスも生きていない", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    const { code, pid } = await stopWhileFfmpegRuns("SIGTERM");
    expect(code).toBe(143);
    await expectNoLeftovers();
    expect(alive(pid)).toBe(false);
  });

  test("VIDEO-029: 前の video.mp4 と description.txt がある作業フォルダを SIGINT で止めても、2つの中身が変わらない", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    await writeFile(join(work, "video.mp4"), "前の動画");
    await writeFile(join(work, "description.txt"), "前の説明\n");
    const { code } = await stopWhileFfmpegRuns("SIGINT");
    expect(code).toBe(130);
    expect(await readFile(join(work, "video.mp4"), "utf8")).toBe("前の動画");
    expect(await readFile(join(work, "description.txt"), "utf8")).toBe("前の説明\n");
    await expectNoLeftovers();
  });

  test("CLI-025: render --json を SIGINT で止めると 130 で終わり、標準出力が空", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    const { code, stdout } = await stopWhileFfmpegRuns("SIGINT", ["--json"]);
    expect(code).toBe(130);
    expect(stdout).toBe("");
  });

  test("CLI-025: render --json を SIGTERM で止めると 143 で終わり、標準出力が空", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    const { code, stdout } = await stopWhileFfmpegRuns("SIGTERM", ["--json"]);
    expect(code).toBe(143);
    expect(stdout).toBe("");
  });

  /** 合成の要求に答えない模した VOICEVOX。要求が届くたびに `requested` が増える。 */
  async function startSlowEngine(): Promise<{ url: string; requested: () => number }> {
    let requested = 0;
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      req.resume();
      if (url.pathname === "/synthesis") {
        requested += 1; // 答えない
      } else if (url.pathname === "/speakers") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify([{ name: "ずんだもん", styles: [{ name: "ノーマル", id: 3 }] }]));
      } else if (url.pathname === "/audio_query") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ speedScale: 1, accent_phrases: [] }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    slowServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requested: () => requested };
  }

  test("TTS-087: 合成の途中で SIGTERM を送ると 143 で終わり、audio/ に .tmp が残らず、途中だったスライドの audio/<番号>.json ができない", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    const slow = await startSlowEngine();
    const running = start(["render", work], { VOICEVOX_URL: slow.url });
    await until(() => slow.requested() >= 1);
    running.child.kill("SIGTERM");
    const { code } = await running.result;
    expect(code).toBe(143);
    const audio = (await readdir(join(work, "audio")).catch(() => [])) as string[];
    expect(audio.filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(audio).not.toContain("001.json");
  });

  test("TTS-087: 合成の途中のスライドの audio/<番号>.json が前からあるとき、SIGTERM で止めても中身が変わらない", async () => {
    await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }], SMALL);
    await mkdir(join(work, "audio"), { recursive: true });
    const previous = `${JSON.stringify({ key: "古いキー", duration: 1 })}\n`;
    await writeFile(join(work, "audio", "001.json"), previous);
    await writeFile(join(work, "audio", "001.wav"), "古い音声");
    const slow = await startSlowEngine();
    const running = start(["render", work], { VOICEVOX_URL: slow.url });
    await until(() => slow.requested() >= 1);
    running.child.kill("SIGTERM");
    const { code } = await running.result;
    expect(code).toBe(143);
    expect(await readFile(join(work, "audio", "001.json"), "utf8")).toBe(previous);
    expect((await readdir(join(work, "audio"))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
  test("TTS-100: 1枚目の音声の登録の途中で SIGTERM を送ると 143 で終わり、基準の音声が残り、残りのファイルと .tmp がない", async () => {
    const fake = await startIrodori();
    try {
      fake.voices = () => ({ json: { ok: true }, delayMs: 600_000 });
      await writeWork(work, [{ narration: "一枚目" }, { narration: "二枚目" }, { narration: "三枚目" }], `${SMALL}voice:\n  engine: irodori\n  firstSlideAsReference: true\n`);
      const running = start(["render", work], { IRODORI_URL: fake.url });
      await until(() => fake.registrations().length >= 1);
      running.child.kill("SIGTERM");
      const { code } = await running.result;
      expect(code).toBe(143);
      expect(fake.speech()).toHaveLength(1);
      const audio = await readdir(join(work, "audio"));
      expect(audio).toContain("001.wav");
      expect(audio).toContain("001.json");
      expect(audio.filter((name) => /^00[23]/.test(name) || name.endsWith(".tmp"))).toEqual([]);
    } finally {
      await fake.close();
    }
  });
});
