import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { parseSingleJson, repoRoot, Sandbox } from "./helpers/cli.js";

let sandbox: Sandbox;

beforeEach(async () => {
  sandbox = await Sandbox.create();
});

afterEach(async () => {
  await sandbox.dispose();
});

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

describe("ヘルプとバージョン", () => {
  test("CLI-001: --version は package.json の version を1行出して 0", async () => {
    const pkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { version: string };
    const result = await sandbox.run(["--version"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${pkg.version}\n`);
  });

  test("CLI-002: --help は全コマンドの名前を含む使い方を出して 0", async () => {
    const result = await sandbox.run(["--help"]);
    expect(result.code).toBe(0);
    for (const name of ["fetch", "validate", "generate", "render", "upload", "skill", "config"]) {
      expect(result.stdout).toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  test("CLI-003: 引数なしは標準エラーに使い方を出して 2", async () => {
    const result = await sandbox.run([]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("使い方");
  });

  test("CLI-003: 知らないコマンドは標準エラーに誤りを出して 2", async () => {
    const result = await sandbox.run(["nope"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("nope");
  });
});

describe("--json の出力", () => {
  test("CLI-006: 成功したときは ok が true の JSON 1つだけを出す", async () => {
    const result = await sandbox.run(["config", "set", "username", "alice", "--json"]);
    expect(result.code).toBe(0);
    expect(parseSingleJson(result.stdout).ok).toBe(true);
  });

  test("CLI-007: 失敗したときは ok が false で error.code と error.message を持つ JSON 1つだけを出す", async () => {
    const result = await sandbox.run(["config", "set", "nope", "x", "--json"]);
    expect(result.code).not.toBe(0);
    const json = parseSingleJson(result.stdout);
    expect(json.ok).toBe(false);
    const error = json.error as { code?: unknown; message?: unknown };
    expect(typeof error.code).toBe("string");
    expect(typeof error.message).toBe("string");
  });

  test("CLI-012: 知らないコマンドに --json なら usage-error の JSON 1つだけを出して 2", async () => {
    const result = await sandbox.run(["nope", "--json"]);
    expect(result.code).toBe(2);
    const json = parseSingleJson(result.stdout);
    expect(json.ok).toBe(false);
    expect((json.error as { code?: unknown }).code).toBe("usage-error");
  });
});

describe("まだ本体のないコマンド", () => {
  const stubs = ["fetch", "validate", "generate", "render", "upload", "skill"];
  const validArgs: Record<string, string[]> = {
    fetch: ["https://example.com/deck"],
    validate: ["work"],
    generate: ["work"],
    render: ["work"],
    upload: ["work"],
    skill: ["install"],
  };

  test("CLI-007: 本体のないコマンドは not-implemented の JSON を出して 1", async () => {
    for (const name of stubs) {
      const result = await sandbox.run([name, ...(validArgs[name] ?? []), "--json"]);
      expect(result.code, name).toBe(1);
      const json = parseSingleJson(result.stdout);
      expect(json.ok, name).toBe(false);
      const error = json.error as { code?: string; message?: string };
      expect(error.code, name).toBe("not-implemented");
      expect(error.message, name).toMatch(new RegExp(`${name} はまだ実装されていません$`));
    }
  });

  test("CLI-002: 各コマンドの --help は 0", async () => {
    for (const name of [...stubs, "config"]) {
      const result = await sandbox.run([name, "--help"]);
      expect(result.code, name).toBe(0);
      expect(result.stdout, name).toContain(name);
    }
  });
});

describe("設定", () => {
  test("CLI-009: config set username alice のあと config get username で alice を出し、XDG_CONFIG_HOME の下に設定ファイルを作る", async () => {
    const set = await sandbox.run(["config", "set", "username", "alice"]);
    expect(set.code).toBe(0);
    expect(await exists(sandbox.configFile)).toBe(true);
    const get = await sandbox.run(["config", "get", "username"]);
    expect(get.code).toBe(0);
    expect(get.stdout).toBe("alice\n");
  });

  test("CLI-011: 設定ファイルがない状態で config set nope x は 2 で、設定ファイルを作らない", async () => {
    const result = await sandbox.run(["config", "set", "nope", "x"]);
    expect(result.code).toBe(2);
    expect(await exists(sandbox.configFile)).toBe(false);
    expect(await exists(dirname(sandbox.configFile))).toBe(false);
  });

  test("CLI-011: 設定ファイルがある状態で config set nope x は 2 で、設定ファイルの中身は変わらない", async () => {
    const original = "# 手で書いた設定\nusername: alice\n";
    await mkdir(dirname(sandbox.configFile), { recursive: true });
    await writeFile(sandbox.configFile, original);
    const result = await sandbox.run(["config", "set", "nope", "x"]);
    expect(result.code).toBe(2);
    expect(await readFile(sandbox.configFile, "utf8")).toBe(original);
  });

  test("CLI-013: 設定ファイルがない状態で config get username は標準出力が空で 1", async () => {
    const result = await sandbox.run(["config", "get", "username"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
  });
});
