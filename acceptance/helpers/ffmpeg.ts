import { execFile } from "node:child_process";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { readPng, type PngImage } from "./png.js";

/** 受け入れテストで作った動画を ffprobe・ffmpeg（PATH のもの）で確かめる。 */

const run = promisify(execFile);

export interface Probe {
  streams: {
    codec_type: string;
    codec_name: string;
    width?: number;
    height?: number;
    r_frame_rate?: string;
    pix_fmt?: string;
    sample_rate?: string;
    channels?: number;
  }[];
  format: { duration: string };
}

export async function probe(path: string): Promise<Probe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", path]);
  return JSON.parse(stdout) as Probe;
}

/** 動画の `seconds` 秒のフレームを PNG にして読む。 */
export async function frameAt(video: string, seconds: number, dir: string): Promise<PngImage> {
  const out = join(dir, `frame-${seconds}.png`);
  await run("ffmpeg", ["-v", "error", "-y", "-ss", String(seconds), "-i", video, "-frames:v", "1", out]);
  return readPng(out);
}

/** 標準エラーに `lines` を出して終了コード 1 で終わる ffmpeg の代わりのスクリプトを `dir` に書く。 */
export async function writeFailingFfmpeg(dir: string, lines: readonly string[]): Promise<string> {
  const path = join(dir, "failing-ffmpeg");
  await writeFile(path, `#!/bin/sh\n${lines.map((line) => `echo '${line}' >&2\n`).join("")}exit 1\n`);
  await chmod(path, 0o755);
  return path;
}
