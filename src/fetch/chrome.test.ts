import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { browserFailed, findChrome, MACOS_CHROME } from "./chrome.js";

function fakeFs(...executables: string[]) {
  const set = new Set(executables);
  return async (path: string) => set.has(path);
}

async function expectNotFound(promise: Promise<string>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CliError);
  expect((error as CliError).code).toBe("browser-not-found");
  expect((error as CliError).exitCode).toBe(1);
  return error as CliError;
}

describe("findChrome", () => {
  test("CHROME_PATH があればそれだけを使う", async () => {
    const path = await findChrome({
      env: { CHROME_PATH: "/opt/chrome", PATH: "/usr/bin" },
      platform: "linux",
      isExecutable: fakeFs("/opt/chrome", "/usr/bin/google-chrome"),
    });
    expect(path).toBe("/opt/chrome");
  });

  test("SNAP-009: CHROME_PATH が実行できなければ、ほかに Chrome があっても browser-not-found", async () => {
    const error = await expectNotFound(
      findChrome({
        env: { CHROME_PATH: "/nope/chrome", PATH: "/usr/bin" },
        platform: "darwin",
        isExecutable: fakeFs("/usr/bin/google-chrome", MACOS_CHROME),
      }),
    );
    expect(error.message).toContain("/nope/chrome");
    expect(error.message).toContain("CHROME_PATH で場所を指定できます");
  });

  test("PATH の中は名前の順で探す（google-chrome が chromium より先）", async () => {
    const path = await findChrome({
      env: { PATH: ["/a", "/b"].join(delimiter) },
      platform: "linux",
      isExecutable: fakeFs("/a/chromium", "/b/google-chrome"),
    });
    expect(path).toBe("/b/google-chrome");
  });

  test("CHROME_PATH が空なら PATH から探す", async () => {
    const path = await findChrome({
      env: { CHROME_PATH: "", PATH: "/usr/bin" },
      platform: "linux",
      isExecutable: fakeFs("/usr/bin/chromium-browser"),
    });
    expect(path).toBe("/usr/bin/chromium-browser");
  });

  test("macOS では最後にアプリケーションの Chrome を見る", async () => {
    const isExecutable = fakeFs(MACOS_CHROME);
    expect(await findChrome({ env: {}, platform: "darwin", isExecutable })).toBe(MACOS_CHROME);
    await expectNotFound(findChrome({ env: {}, platform: "linux", isExecutable }));
  });

  test("SNAP-006: どこにもなければ入れ方を添えて browser-not-found", async () => {
    const error = await expectNotFound(findChrome({ env: { PATH: "/usr/bin" }, platform: "linux", isExecutable: fakeFs() }));
    expect(error.message).toContain("macOS: Google Chrome を入れてください");
    expect(error.message).toContain(
      "Ubuntu: https://www.google.com/chrome/ から Google Chrome の .deb を落として、sudo apt install ./<落とした .deb> で入れてください",
    );
    expect(error.message).not.toContain("sudo apt install chromium-browser");
  });
});

describe("browserFailed", () => {
  test("ブラウザのパスと理由で始め、案内の3行を続ける。終了コード 1 の browser-failed", () => {
    const error = browserFailed("/opt/chrome", "No usable sandbox!");
    expect(error.code).toBe("browser-failed");
    expect(error.exitCode).toBe(1);
    expect(error.message.split("\n")).toEqual([
      "ブラウザを起動できませんでした（/opt/chrome）: No usable sandbox!",
      "CHROME_PATH で別の Chrome を指定できます",
      "root やコンテナなど、サンドボックスが使えない環境では起動できないことがあります",
      "Ubuntu: snap 版の Chromium は起動できないことがあります。https://www.google.com/chrome/ から Google Chrome の .deb を入れてください",
    ]);
  });
});

describe("実際のファイルで確かめる", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "banger2movie-chrome-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("実行できるファイルだけを使い、実行権のないファイルやフォルダは使わない", async () => {
    const exe = join(dir, "chromium");
    await writeFile(exe, "#!/bin/sh\n");
    await chmod(exe, 0o755);
    await writeFile(join(dir, "google-chrome"), "not executable");
    expect(await findChrome({ env: { PATH: dir }, platform: "linux" })).toBe(exe);
    await expectNotFound(findChrome({ env: { CHROME_PATH: dir }, platform: "linux" }));
  });
});
