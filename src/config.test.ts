import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { configPath, isConfigKey, readConfig, resolveUsername, writeConfigValue } from "./config.js";
import { CliError } from "./errors.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-config-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("configPath", () => {
  test("XDG_CONFIG_HOME の下に置く", () => {
    expect(configPath({ XDG_CONFIG_HOME: "/x", HOME: "/h" })).toBe(join("/x", "banger2movie", "config.yaml"));
  });

  test("XDG_CONFIG_HOME が空なら $HOME/.config の下に置く", () => {
    expect(configPath({ XDG_CONFIG_HOME: "", HOME: "/h" })).toBe(join("/h", ".config", "banger2movie", "config.yaml"));
    expect(configPath({ HOME: "/h" })).toBe(join("/h", ".config", "banger2movie", "config.yaml"));
  });
});

describe("readConfig と writeConfigValue", () => {
  test("ファイルがなければ空の設定", async () => {
    expect(await readConfig(join(dir, "none.yaml"))).toEqual({});
  });

  test("フォルダを作って書き、読み戻せる", async () => {
    const path = join(dir, "a", "b", "config.yaml");
    await writeConfigValue(path, "username", "alice");
    expect(await readConfig(path)).toEqual({ username: "alice" });
    expect(await readFile(path, "utf8")).toBe("username: alice\n");
  });

  test("ほかのキーとコメントを残して書き換える", async () => {
    const path = join(dir, "config.yaml");
    await writeFile(path, "# メモ\nusername: alice\nother: 1\n");
    await writeConfigValue(path, "username", "bob");
    const text = await readFile(path, "utf8");
    expect(text).toContain("# メモ");
    expect(text).toContain("username: bob");
    expect(text).toContain("other: 1");
  });

  test("voicevoxUrl も書いて読み戻せる", async () => {
    const path = join(dir, "config.yaml");
    await writeConfigValue(path, "username", "alice");
    await writeConfigValue(path, "voicevoxUrl", "http://127.0.0.1:50999");
    expect(await readConfig(path)).toEqual({ username: "alice", voicevoxUrl: "http://127.0.0.1:50999" });
  });

  test("geminiModel も書いて読み戻せ、API キーの設定のキーはない", async () => {
    const path = join(dir, "config.yaml");
    await writeConfigValue(path, "geminiModel", "m-config");
    expect(await readConfig(path)).toEqual({ geminiModel: "m-config" });
    expect(isConfigKey("geminiApiKey")).toBe(false);
  });

  test("irodoriUrl も書いて読み戻せ、Irodori の API キーとモデルの設定のキーはない", async () => {
    const path = join(dir, "config.yaml");
    await writeConfigValue(path, "irodoriUrl", "http://127.0.0.1:1");
    expect(await readConfig(path)).toEqual({ irodoriUrl: "http://127.0.0.1:1" });
    expect(isConfigKey("irodoriApiKey")).toBe(false);
    expect(isConfigKey("irodoriModel")).toBe(false);
  });

  test("空のファイルは空の設定として扱う", async () => {
    const path = join(dir, "config.yaml");
    await writeFile(path, "");
    expect(await readConfig(path)).toEqual({});
  });

  test.each([
    ["YAML として読めない", "username: [\n"],
    ["最上位が連想配列でない", "- alice\n"],
    ["値が文字列でない", "username:\n  name: alice\n"],
  ])("%s ときは config-invalid", async (_label, text) => {
    const path = join(dir, "config.yaml");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    const error = await readConfig(path).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe("config-invalid");
    expect((error as CliError).exitCode).toBe(1);
  });
});

describe("resolveUsername", () => {
  test("環境変数 BANGER2MOVIE_USERNAME が設定ファイルより優先する", () => {
    expect(resolveUsername({ BANGER2MOVIE_USERNAME: "bob" }, { username: "alice" })).toBe("bob");
  });

  test("環境変数が空なら設定ファイルの値", () => {
    expect(resolveUsername({ BANGER2MOVIE_USERNAME: "" }, { username: "alice" })).toBe("alice");
    expect(resolveUsername({}, { username: "alice" })).toBe("alice");
  });

  test("どちらもなければ未設定", () => {
    expect(resolveUsername({}, {})).toBeUndefined();
  });
});
