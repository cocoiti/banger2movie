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

  test("CLI-022: --help は全コマンドの名前を含み upload と generate を含まない使い方を出して 0", async () => {
    const result = await sandbox.run(["--help"]);
    expect(result.code).toBe(0);
    for (const name of ["fetch", "validate", "render", "skill", "config"]) {
      expect(result.stdout).toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(result.stdout).not.toContain("upload");
    expect(result.stdout).not.toContain("generate");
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

describe("やめたコマンド", () => {
  test("CLI-019: generate は知らないコマンドとして標準エラーに誤りを出して 2", async () => {
    const result = await sandbox.run(["generate"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("不明なコマンド: generate");
  });

  test("CLI-023: upload は知らないコマンドとして標準エラーに誤りを出して 2", async () => {
    const result = await sandbox.run(["upload", "out/w"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("不明なコマンド: upload");
  });

  test("CLI-023: upload に --json なら usage-error の JSON 1つだけを出して 2", async () => {
    const result = await sandbox.run(["upload", "out/w", "--json"]);
    expect(result.code).toBe(2);
    const json = parseSingleJson(result.stdout);
    expect(json.ok).toBe(false);
    expect((json.error as { code?: unknown }).code).toBe("usage-error");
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

describe("Gemini のモデルの設定", () => {
  test("CLI-021: config set geminiModel のあと config get で同じ値を出して 0、geminiApiKey は unknown-config-key で 2 になり設定ファイルは変わらない", async () => {
    expect((await sandbox.run(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    const get = await sandbox.run(["config", "get", "geminiModel"]);
    expect(get.code).toBe(0);
    expect(get.stdout.trim()).toBe("m-config");

    const original = await readFile(sandbox.configFile, "utf8");
    const result = await sandbox.run(["config", "set", "geminiApiKey", "x", "--json"]);
    expect(result.code).toBe(2);
    expect((parseSingleJson(result.stdout).error as { code?: unknown }).code).toBe("unknown-config-key");
    expect(await readFile(sandbox.configFile, "utf8")).toBe(original);
  });
});

describe("Irodori-TTS の URL の設定", () => {
  test("CLI-024: config set irodoriUrl のあと config get で同じ値を出して 0、irodoriApiKey・irodoriModel は unknown-config-key で 2 になり設定ファイルは変わらない", async () => {
    expect((await sandbox.run(["config", "set", "irodoriUrl", "http://127.0.0.1:1"])).code).toBe(0);
    const get = await sandbox.run(["config", "get", "irodoriUrl"]);
    expect(get.code).toBe(0);
    expect(get.stdout.trim()).toBe("http://127.0.0.1:1");

    const original = await readFile(sandbox.configFile, "utf8");
    for (const key of ["irodoriApiKey", "irodoriModel"]) {
      const result = await sandbox.run(["config", "set", key, "x", "--json"]);
      expect(result.code, key).toBe(2);
      expect((parseSingleJson(result.stdout).error as { code?: unknown }).code, key).toBe("unknown-config-key");
      expect(await readFile(sandbox.configFile, "utf8"), key).toBe(original);
    }
  });
});
