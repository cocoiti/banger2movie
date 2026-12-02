import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "./errors.js";
import { resolveTarget } from "./target.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-target-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function rejection(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

describe("resolveTarget", () => {
  test("フォルダならその中の script.yaml を使う", async () => {
    await writeFile(join(dir, "script.yaml"), "");
    expect(await resolveTarget(dir)).toEqual({ scriptPath: join(dir, "script.yaml"), workDir: dir });
  });

  test("ファイルならそのファイルを使い、名前は問わない", async () => {
    await mkdir(join(dir, "work"));
    await writeFile(join(dir, "work", "other.yaml"), "");
    expect(await resolveTarget(join(dir, "work", "other.yaml"))).toEqual({
      scriptPath: join(dir, "work", "other.yaml"),
      workDir: join(dir, "work"),
    });
  });

  test("相対パスは cwd から解決する", async () => {
    await mkdir(join(dir, "work"));
    await writeFile(join(dir, "work", "script.yaml"), "");
    expect(await resolveTarget("work", dir)).toEqual({
      scriptPath: join(dir, "work", "script.yaml"),
      workDir: join(dir, "work"),
    });
  });

  test("存在しないパスは target-not-found で 2、メッセージに渡されたパスを含む", async () => {
    const error = await rejection(resolveTarget("nope", dir));
    expect(error.code).toBe("target-not-found");
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain("nope");
  });

  test("script.yaml のないフォルダは target-not-found で 2", async () => {
    const error = await rejection(resolveTarget(dir));
    expect(error.code).toBe("target-not-found");
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain(dir);
  });

  test("フォルダの中の script.yaml がフォルダなら target-not-found", async () => {
    await mkdir(join(dir, "script.yaml"));
    expect((await rejection(resolveTarget(dir))).code).toBe("target-not-found");
  });

  test("ファイルの下のパスは target-not-found", async () => {
    await writeFile(join(dir, "file"), "");
    expect((await rejection(resolveTarget(join(dir, "file", "script.yaml")))).code).toBe("target-not-found");
  });
});
