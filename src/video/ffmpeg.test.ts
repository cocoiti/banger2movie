import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { lastLines, resolveFfmpeg, runFfmpeg } from "./ffmpeg.js";
import { writeFakeFfmpeg } from "./test-ffmpeg.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-ffmpeg-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function rejection(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

describe("resolveFfmpeg", () => {
  test("FFMPEG_PATH が実行できるファイルならそのパスを使い、PATH は見ない", async () => {
    const path = await writeFakeFfmpeg(dir, "exit 0\n", "my-ffmpeg");
    const other = join(dir, "bin");
    await mkdir(other);
    await writeFakeFfmpeg(other, "exit 0\n");
    expect(await resolveFfmpeg({ FFMPEG_PATH: path, PATH: other })).toBe(path);
  });

  test("FFMPEG_PATH がない・実行できない・フォルダのときは、PATH に ffmpeg があっても ffmpeg-not-found で入れ方を案内する", async () => {
    const bin = join(dir, "bin");
    await mkdir(bin);
    await writeFakeFfmpeg(bin, "exit 0\n");
    const noExec = join(dir, "no-exec");
    await writeFile(noExec, "#!/bin/sh\n");
    await chmod(noExec, 0o644);
    for (const path of [join(dir, "none"), noExec, bin]) {
      const error = await rejection(resolveFfmpeg({ FFMPEG_PATH: path, PATH: bin }));
      expect(error.code).toBe("ffmpeg-not-found");
      expect(error.message).toContain(path);
      expect(error.message).toContain("brew install ffmpeg");
      expect(error.message).toContain("sudo apt install ffmpeg");
    }
  });

  test("FFMPEG_PATH が空なら、PATH の空の項目と実行できない ffmpeg を飛ばして最初に実行できるものを使う", async () => {
    const first = join(dir, "first");
    const second = join(dir, "second");
    await mkdir(first);
    await mkdir(second);
    await writeFile(join(first, "ffmpeg"), "");
    await chmod(join(first, "ffmpeg"), 0o644);
    const expected = await writeFakeFfmpeg(second, "exit 0\n");
    const PATH = ["", join(dir, "none"), first, second].join(delimiter);
    expect(await resolveFfmpeg({ FFMPEG_PATH: "", PATH })).toBe(expected);
  });

  test("PATH がないか、どのフォルダにも ffmpeg がなければ ffmpeg-not-found", async () => {
    expect((await rejection(resolveFfmpeg({}))).code).toBe("ffmpeg-not-found");
    expect((await rejection(resolveFfmpeg({ PATH: dir }))).code).toBe("ffmpeg-not-found");
  });
});

describe("runFfmpeg", () => {
  test("0 で終われば成功し、引数と作業フォルダを渡す", async () => {
    const ffmpeg = await writeFakeFfmpeg(dir, 'printf "%s|" "$@" > args.txt\n');
    await runFfmpeg(ffmpeg, ["-i", "a b", "out.mp4"], { cwd: dir });
    expect(await readFile(join(dir, "args.txt"), "utf8")).toBe("-i|a b|out.mp4|");
  });

  test("0 以外で終わると ffmpeg-failed で、標準エラーの末尾10行を message に入れる", async () => {
    const ffmpeg = await writeFakeFfmpeg(dir, 'for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo "line $i" >&2; done\nexit 3\n');
    const error = await rejection(runFfmpeg(ffmpeg, []));
    expect(error.code).toBe("ffmpeg-failed");
    expect(error.message).toContain("終了コード 3");
    expect(error.message.split("\n").slice(1)).toEqual(["line 3", "line 4", "line 5", "line 6", "line 7", "line 8", "line 9", "line 10", "line 11", "line 12"]);
  });

  test("標準エラーに何も出さずに失敗しても ffmpeg-failed", async () => {
    const ffmpeg = await writeFakeFfmpeg(dir, "exit 1\n");
    const error = await rejection(runFfmpeg(ffmpeg, []));
    expect(error.code).toBe("ffmpeg-failed");
    expect(error.message).toBe("ffmpeg が失敗しました（終了コード 1）");
  });

  test("シグナルで止まったときも ffmpeg-failed", async () => {
    const ffmpeg = await writeFakeFfmpeg(dir, "kill -TERM $$\n");
    const error = await rejection(runFfmpeg(ffmpeg, []));
    expect(error.code).toBe("ffmpeg-failed");
    expect(error.message).toContain("SIGTERM");
  });

  test("起動できないときも ffmpeg-failed", async () => {
    const error = await rejection(runFfmpeg(join(dir, "none"), []));
    expect(error.code).toBe("ffmpeg-failed");
    expect(error.message).toContain(join(dir, "none"));
  });
});

describe("lastLines", () => {
  test("\\r と \\n を区切りとし、空の行を除いた末尾を返す", () => {
    expect(lastLines("a\r\nb\rframe=1\rframe=2\n\n  \nc\n", 3)).toEqual(["frame=1", "frame=2", "c"]);
    expect(lastLines("", 10)).toEqual([]);
  });
});
