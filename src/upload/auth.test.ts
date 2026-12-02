import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { clientPath, loadClient, readToken, saveToken, tokenPath, tokenState } from "./auth.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-auth-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-02T00:00:00Z");
const SECRET = "test-client-secret-not-real";
const INSTALLED = {
  client_id: "test-client-id-not-real",
  client_secret: SECRET,
  auth_uri: "https://accounts.example/o/oauth2/auth",
  token_uri: "https://oauth2.example/token",
};

describe("パス", () => {
  test("クライアントの情報とトークンは設定のフォルダに置く", () => {
    expect(clientPath({ XDG_CONFIG_HOME: "/x", HOME: "/h" })).toBe(join("/x", "banger2movie", "youtube-client.json"));
    expect(tokenPath({ XDG_CONFIG_HOME: "", HOME: "/h" })).toBe(join("/h", ".config", "banger2movie", "youtube-token.json"));
  });
});

describe("loadClient", () => {
  const env = () => ({ XDG_CONFIG_HOME: dir });

  async function writeClient(content: string): Promise<void> {
    await mkdir(join(dir, "banger2movie"), { recursive: true });
    await writeFile(clientPath(env()), content);
  }

  async function failure(): Promise<CliError> {
    const error = await loadClient(env()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    return error as CliError;
  }

  test("ファイルがない・フォルダなら youtube-client-missing で、置き場所と README を示す", async () => {
    expect((await failure()).code).toBe("youtube-client-missing");
    await mkdir(clientPath(env()), { recursive: true });
    const error = await failure();
    expect(error.code).toBe("youtube-client-missing");
    expect(error.message).toContain(clientPath(env()));
    expect(error.message).toContain("README");
  });

  test("installed の 4 つのキーがあれば読み、ほかのキーは見ない", async () => {
    await writeClient(JSON.stringify({ installed: { ...INSTALLED, redirect_uris: ["http://localhost"] }, web: 1 }));
    expect(await loadClient(env())).toEqual({
      clientId: INSTALLED.client_id,
      clientSecret: SECRET,
      authUri: INSTALLED.auth_uri,
      tokenUri: INSTALLED.token_uri,
    });
  });

  test("JSON として読めなければ youtube-client-invalid で、パスを示す", async () => {
    await writeClient("{");
    const error = await failure();
    expect(error.code).toBe("youtube-client-invalid");
    expect(error.message).toContain(clientPath(env()));
  });

  test("client_secret がない・空なら youtube-client-invalid で、欠けたキーの名前だけを示し値は出さない", async () => {
    for (const secret of [undefined, ""]) {
      await writeClient(JSON.stringify({ installed: { ...INSTALLED, client_secret: secret } }));
      const error = await failure();
      expect(error.code).toBe("youtube-client-invalid");
      expect(error.message).toContain("client_secret");
      expect(error.message).not.toContain("client_id");
      expect(error.message).not.toContain(INSTALLED.client_id);
    }
  });

  test.each([
    ["installed がない", { web: INSTALLED }],
    ["installed が配列", { installed: [INSTALLED] }],
    ["最上位が配列", [INSTALLED]],
    ["値が文字列でない", { installed: { client_id: 1, client_secret: 2, auth_uri: 3, token_uri: 4 } }],
  ])("%s なら 4 つのキーがどれも欠けている", async (_name, data) => {
    await writeClient(JSON.stringify(data));
    const error = await failure();
    expect(error.code).toBe("youtube-client-invalid");
    for (const key of ["client_id", "client_secret", "auth_uri", "token_uri"]) expect(error.message).toContain(key);
  });
});

describe("tokenState", () => {
  const token = (expiresAt: unknown, accessToken: unknown = "test-access-token-not-real", refreshToken: unknown = undefined) => ({
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    scope: "https://www.googleapis.com/auth/youtube.upload",
  });

  test("期限の 60 秒前より前なら有効なトークン", () => {
    expect(tokenState(token("2026-12-02T00:01:01Z", "a", "r"), NOW)).toEqual({ kind: "valid", accessToken: "a" });
  });

  test("期限の 60 秒前ちょうど・それ以後・期限切れで refresh_token がなければトークンがない", () => {
    expect(tokenState(token("2026-12-02T00:01:00Z"), NOW)).toEqual({ kind: "none" });
    expect(tokenState(token("2026-12-02T00:00:30Z"), NOW)).toEqual({ kind: "none" });
    expect(tokenState(token("2026-12-01T00:00:00Z"), NOW)).toEqual({ kind: "none" });
  });

  test("有効でなく refresh_token があれば期限の切れたトークンで、scope を引き継ぐ", () => {
    expect(tokenState(token("2026-12-02T00:01:00Z", "a", "r"), NOW)).toEqual({
      kind: "expired",
      refreshToken: "r",
      scope: "https://www.googleapis.com/auth/youtube.upload",
    });
    expect(tokenState({ access_token: "", refresh_token: "r", expires_at: "soon" }, NOW)).toEqual({
      kind: "expired",
      refreshToken: "r",
      scope: undefined,
    });
  });

  test.each([
    ["access_token が空", token("2027-01-01T00:00:00Z", "")],
    ["access_token が文字列でない", token("2027-01-01T00:00:00Z", 1)],
    ["expires_at がない", token(undefined)],
    ["expires_at が日時でない", token("soon")],
    ["refresh_token が空", token("2026-12-01T00:00:00Z", "a", "")],
    ["refresh_token が文字列でない", token("2026-12-01T00:00:00Z", "a", 1)],
    ["配列", []],
    ["null", null],
  ])("%s ならトークンがない", (_name, data) => {
    expect(tokenState(data, NOW)).toEqual({ kind: "none" });
  });
});

describe("readToken", () => {
  test("ファイルがない・JSON でないときはトークンがない", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    expect(await readToken(env, NOW)).toEqual({ kind: "none" });
    await mkdir(join(dir, "banger2movie"));
    await writeFile(tokenPath(env), "{");
    expect(await readToken(env, NOW)).toEqual({ kind: "none" });
    await writeFile(tokenPath(env), JSON.stringify({ access_token: "t", expires_at: "2027-01-01T00:00:00Z" }));
    expect(await readToken(env, NOW)).toEqual({ kind: "valid", accessToken: "t" });
  });
});

describe("saveToken", () => {
  const stored = { access_token: "a", refresh_token: "r", expires_at: "2027-01-01T00:00:00.000Z", scope: "s" };

  test("フォルダがなければ作り、0600 で 4 つのキーを書き、一時ファイルを残さない", async () => {
    const env = { XDG_CONFIG_HOME: join(dir, "new") };
    await saveToken(env, stored);
    expect((await stat(tokenPath(env))).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(tokenPath(env), "utf8"))).toEqual(stored);
    expect(await readdir(join(dir, "new", "banger2movie"))).toEqual(["youtube-token.json"]);
  });

  test("前のファイルが 0644 でも 0600 で置き換える", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    await mkdir(join(dir, "banger2movie"));
    await writeFile(tokenPath(env), "{}");
    await chmod(tokenPath(env), 0o644);
    await saveToken(env, stored);
    expect((await stat(tokenPath(env))).mode & 0o777).toBe(0o600);
  });

  test("refresh_token がなければキーを書かない", async () => {
    const env = { XDG_CONFIG_HOME: dir };
    await saveToken(env, { access_token: "a", expires_at: "2027-01-01T00:00:00.000Z", scope: "s" });
    expect(Object.keys(JSON.parse(await readFile(tokenPath(env), "utf8")))).toEqual(["access_token", "expires_at", "scope"]);
  });
});
