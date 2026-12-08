import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Io } from "./io.js";
import { run } from "./main.js";
import { packageVersion } from "./version.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-main-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** コマンドがシグナルを受け始めた回数。 */
let stopListeners = 0;

async function exec(...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const io: Io = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin: new PassThrough(),
    stdinIsTTY: false,
    onStopSignal: () => {
      stopListeners += 1;
      return () => {};
    },
    env: { HOME: dir, XDG_CONFIG_HOME: join(dir, "xdg") },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

describe("run", () => {
  test("--version は package.json の版を1行出す", async () => {
    expect(await exec("--version")).toEqual({ code: 0, stdout: `${packageVersion()}\n`, stderr: "" });
  });

  test("--help は全コマンドを出し、upload と generate は出さない", async () => {
    const { code, stdout } = await exec("--help");
    expect(code).toBe(0);
    for (const name of ["fetch", "validate", "render", "skill", "config"]) {
      expect(stdout).toContain(name);
    }
    expect(stdout).not.toContain("upload");
    expect(stdout).not.toContain("generate");
  });

  test("引数なしは使い方を標準エラーに出して 2", async () => {
    const { code, stdout, stderr } = await exec();
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("使い方");
  });

  test("知らないコマンドは誤りと使い方を標準エラーに出して 2", async () => {
    const { code, stdout, stderr } = await exec("nope");
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr.split("\n")[0]).toBe("不明なコマンド: nope");
    expect(stderr).toContain("使い方");
  });

  test("知らないコマンドに --json なら usage-error の JSON だけを出す", async () => {
    const { code, stdout, stderr } = await exec("nope", "--json");
    expect(code).toBe(2);
    expect(stderr).toBe("");
    expect(stdout).toBe(`${JSON.stringify({ ok: false, error: { code: "usage-error", message: "不明なコマンド: nope" } })}\n`);
  });

  test("generate は知らないコマンドとして 2", async () => {
    const { code, stdout, stderr } = await exec("generate", "work");
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr.split("\n")[0]).toBe("不明なコマンド: generate");
  });

  test("upload は知らないコマンドとして 2", async () => {
    const { code, stdout, stderr } = await exec("upload", "out/w");
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr.split("\n")[0]).toBe("不明なコマンド: upload");
  });

  test("upload に --json なら usage-error の JSON だけを出す", async () => {
    const { code, stdout, stderr } = await exec("upload", "out/w", "--json");
    expect(code).toBe(2);
    expect(stderr).toBe("");
    expect(stdout).toBe(`${JSON.stringify({ ok: false, error: { code: "usage-error", message: "不明なコマンド: upload" } })}\n`);
  });

  test("コマンドの前の知らないオプションは 2", async () => {
    expect((await exec("--nope")).code).toBe(2);
  });

  test.each(["fetch", "validate", "render", "skill", "config"])(
    "%s --help は使い方を出して 0",
    async (name) => {
      const { code, stdout } = await exec(name, "--help");
      expect(code).toBe(0);
      expect(stdout).toContain(`banger2movie ${name}`);
    },
  );

  test("--help をコマンドの前に置いてもそのコマンドの使い方", async () => {
    const { code, stdout } = await exec("--help", "fetch");
    expect(code).toBe(0);
    expect(stdout).toContain("--engine");
  });

  test("コマンドの前の --json は、コマンドのあとに -- があっても JSON にする", async () => {
    const missing = join(dir, "missing");
    const { code, stdout, stderr } = await exec("--json", "render", "--", missing);
    expect(code).toBe(2);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      ok: false,
      error: { code: "target-not-found", message: `対象が見つかりません: ${missing}` },
    });
  });

  test("コマンドの前の --help は、コマンドのあとに -- があってもそのコマンドの使い方", async () => {
    const { code, stdout, stderr } = await exec("--help", "config", "--", "x");
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("banger2movie config");
  });

  test.each([
    [["fetch"], "引数が足りません"],
    [["validate", "a", "b"], "余分な引数: b"],
    [["fetch", "u", "--bogus"], "不明なオプション: --bogus"],
    [["fetch", "u", "--out"], undefined],
    [["skill", "nope"], "不明なサブコマンド: skill nope"],
    [["skill", "uninstall", "--yes"], undefined],
    [["config"], undefined],
    [["config", "get"], undefined],
    [["config", "set", "username"], undefined],
    [["config", "set", "username", ""], "値が空です"],
  ])("%j は usage-error で 2", async (argv, message) => {
    const { code, stdout } = await exec(...argv, "--json");
    expect(code).toBe(2);
    const json = JSON.parse(stdout);
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("usage-error");
    if (message !== undefined) expect(json.error.message).toBe(message);
  });

  test("-- のあとの --json は JSON にしない", async () => {
    const { code, stdout, stderr } = await exec("render", "--", "--json");
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe("対象が見つかりません: --json\n");
  });
});

describe("シグナル", () => {
  test("render だけがシグナルを受け、ほかのコマンド・--help・使い方の誤りでは受けない", async () => {
    stopListeners = 0;
    await exec("config", "get", "username");
    await exec("validate", join(dir, "none"));
    await exec("render", "--help");
    await exec("render");
    expect(stopListeners).toBe(0);
    await exec("render", join(dir, "none"));
    expect(stopListeners).toBe(1);
  });
});

describe("config", () => {
  test("set のあと get で値を出す", async () => {
    expect(await exec("config", "set", "username", "alice", "--json")).toEqual({
      code: 0,
      stdout: `${JSON.stringify({ ok: true, key: "username", value: "alice" })}\n`,
      stderr: "",
    });
    expect(await readFile(join(dir, "xdg", "banger2movie", "config.yaml"), "utf8")).toBe("username: alice\n");
    const get = await exec("config", "get", "username");
    expect(get.code).toBe(0);
    expect(get.stdout).toBe("alice\n");
    const getJson = await exec("config", "get", "username", "--json");
    expect(JSON.parse(getJson.stdout)).toEqual({ ok: true, key: "username", value: "alice" });
  });

  test("set は人に向けた知らせを標準エラーに出す", async () => {
    const { code, stdout, stderr } = await exec("config", "set", "username", "alice");
    expect(code).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain("alice");
  });

  test("値がなければ get は何も出さず 1", async () => {
    const { code, stdout } = await exec("config", "get", "username");
    expect(code).toBe(1);
    expect(stdout).toBe("");
    const json = await exec("config", "get", "username", "--json");
    expect(json.code).toBe(1);
    expect(JSON.parse(json.stdout).error.code).toBe("config-not-set");
  });

  test.each([["get", "nope"], ["set", "nope", "x"]])("知らないキー %j は unknown-config-key で 2", async (...argv) => {
    const { code, stdout } = await exec("config", ...argv, "--json");
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("unknown-config-key");
  });
});
