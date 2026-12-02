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
    env: { HOME: dir, XDG_CONFIG_HOME: join(dir, "xdg") },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

describe("run", () => {
  test("--version は package.json の版を1行出す", async () => {
    expect(await exec("--version")).toEqual({ code: 0, stdout: `${packageVersion()}\n`, stderr: "" });
  });

  test("--help は全コマンドを出し、generate は出さない", async () => {
    const { code, stdout } = await exec("--help");
    expect(code).toBe(0);
    for (const name of ["fetch", "validate", "render", "upload", "skill", "config"]) {
      expect(stdout).toContain(name);
    }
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

  test("コマンドの前の知らないオプションは 2", async () => {
    expect((await exec("--nope")).code).toBe(2);
  });

  test.each([
    ["upload", "work"],
    ["skill", "install"],
    ["skill", "uninstall"],
  ])("%s %s は not-implemented で 1", async (name, arg) => {
    const { code, stdout } = await exec(name, arg, "--json");
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toEqual({
      ok: false,
      error: { code: "not-implemented", message: `${name} はまだ実装されていません` },
    });
  });

  test.each(["fetch", "validate", "render", "upload", "skill", "config"])(
    "%s --help は使い方を出して 0",
    async (name) => {
      const { code, stdout } = await exec(name, "--help");
      expect(code).toBe(0);
      expect(stdout).toContain(`banger2movie ${name}`);
    },
  );

  test("--help をコマンドの前に置いてもそのコマンドの使い方", async () => {
    const { code, stdout } = await exec("--help", "upload");
    expect(code).toBe(0);
    expect(stdout).toContain("--privacy");
  });

  test("コマンドの前の --json は、コマンドのあとに -- があっても JSON にする", async () => {
    const { code, stdout, stderr } = await exec("--json", "skill", "--", "install");
    expect(code).toBe(1);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      ok: false,
      error: { code: "not-implemented", message: "skill はまだ実装されていません" },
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
    [["upload", "w", "--privacy", "secret"], undefined],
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

  test("選べる値のオプションは正しい値なら通る", async () => {
    const { code, stdout } = await exec("upload", "w", "--privacy", "public", "--json");
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("not-implemented");
  });

  test("-- のあとの --json は JSON にしない", async () => {
    const { code, stdout, stderr } = await exec("upload", "--", "--json");
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe("upload はまだ実装されていません\n");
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
