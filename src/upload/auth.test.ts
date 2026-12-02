import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { accessTokenIfValid, clientPath, hasClient, tokenPath, validAccessToken } from "./auth.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-auth-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-02T00:00:00Z");

describe("パス", () => {
  test("クライアントの情報とトークンは設定のフォルダに置く", () => {
    expect(clientPath({ XDG_CONFIG_HOME: "/x", HOME: "/h" })).toBe(join("/x", "banger2movie", "youtube-client.json"));
    expect(tokenPath({ XDG_CONFIG_HOME: "", HOME: "/h" })).toBe(join("/h", ".config", "banger2movie", "youtube-token.json"));
  });
});

describe("hasClient", () => {
  test("ファイルがあるときだけ true（フォルダは false）", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    expect(await hasClient(env)).toBe(false);
    await mkdir(clientPath(env), { recursive: true });
    expect(await hasClient(env)).toBe(false);
    await rm(clientPath(env), { recursive: true });
    await writeFile(clientPath(env), "{}");
    expect(await hasClient(env)).toBe(true);
  });
});

describe("accessTokenIfValid", () => {
  const token = (expiresAt: unknown, accessToken: unknown = "test-access-token-not-real") => ({
    access_token: accessToken,
    refresh_token: "test-refresh-token-not-real",
    expires_at: expiresAt,
    scope: "https://www.googleapis.com/auth/youtube.upload",
  });

  test("期限の 60 秒前より前なら access_token を返す", () => {
    expect(accessTokenIfValid(token("2026-12-02T00:01:01Z"), NOW)).toBe("test-access-token-not-real");
  });

  test("期限の 60 秒前ちょうど・それ以後・期限切れはトークンがない", () => {
    expect(accessTokenIfValid(token("2026-12-02T00:01:00Z"), NOW)).toBeUndefined();
    expect(accessTokenIfValid(token("2026-12-02T00:00:30Z"), NOW)).toBeUndefined();
    expect(accessTokenIfValid(token("2026-12-01T00:00:00Z"), NOW)).toBeUndefined();
  });

  test.each([
    ["access_token が空", token("2027-01-01T00:00:00Z", "")],
    ["access_token が文字列でない", token("2027-01-01T00:00:00Z", 1)],
    ["expires_at がない", token(undefined)],
    ["expires_at が日時でない", token("soon")],
    ["配列", []],
    ["null", null],
  ])("%s ならトークンがない", (_name, data) => {
    expect(accessTokenIfValid(data, NOW)).toBeUndefined();
  });
});

describe("validAccessToken", () => {
  test("ファイルがない・JSON でないときはトークンがない", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    expect(await validAccessToken(env, NOW)).toBeUndefined();
    await mkdir(join(dir, "banger2movie"));
    await writeFile(tokenPath(env), "{");
    expect(await validAccessToken(env, NOW)).toBeUndefined();
    await writeFile(tokenPath(env), JSON.stringify({ access_token: "t", expires_at: "2027-01-01T00:00:00Z" }));
    expect(await validAccessToken(env, NOW)).toBe("t");
  });
});
