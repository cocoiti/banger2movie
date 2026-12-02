import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import type { OauthClient } from "./auth.js";
import {
  AUTHORIZATION_TIMEOUT_MESSAGE,
  authorizeInteractively,
  browserCommand,
  buildAuthUrl,
  createPkce,
  exchangeCode,
  grantedToken,
  OPEN_BROWSER_MESSAGE,
  pkceChallenge,
  receivedResult,
  refreshAccessToken,
  resolveOauthEndpoints,
  safeErrorValue,
  STATE_MISMATCH_MESSAGE,
  systemBrowserOpener,
  tokenFromGrant,
  UPLOAD_SCOPE,
  type GrantedToken,
} from "./oauth.js";
import { FAKE_ACCESS_TOKEN, FAKE_REFRESH_TOKEN, jsonResponse, startFakeOauth, type FakeOauth } from "./test-oauth.js";

const SECRET = "test-client-secret-not-real";
const CLIENT: OauthClient = {
  clientId: "test-client-id",
  clientSecret: SECRET,
  authUri: "https://accounts.example/o/oauth2/auth",
  tokenUri: "https://oauth2.example/token",
};
const NOW = Date.parse("2026-12-02T00:00:00Z");

let oauth: FakeOauth;

beforeEach(async () => {
  oauth = await startFakeOauth();
});

afterEach(async () => {
  await oauth.close();
});

const tokenUrl = () => `${oauth.url}/token`;

async function failure(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

describe("resolveOauthEndpoints", () => {
  test("環境変数が空でなければ、末尾の / を除いてその下の認可の URL とトークンの URL", () => {
    expect(resolveOauthEndpoints({ BANGER2MOVIE_GOOGLE_OAUTH_URL: "http://127.0.0.1:9//" }, CLIENT)).toEqual({
      authUrl: "http://127.0.0.1:9/o/oauth2/v2/auth",
      tokenUrl: "http://127.0.0.1:9/token",
    });
  });

  test("環境変数がない・空ならクライアントの情報の auth_uri と token_uri", () => {
    const expected = { authUrl: CLIENT.authUri, tokenUrl: CLIENT.tokenUri };
    expect(resolveOauthEndpoints({}, CLIENT)).toEqual(expected);
    expect(resolveOauthEndpoints({ BANGER2MOVIE_GOOGLE_OAUTH_URL: "" }, CLIENT)).toEqual(expected);
  });
});

describe("PKCE と認可の URL", () => {
  test("code_verifier は 43〜128 文字で、code_challenge はその SHA-256 の base64url（= なし）。実行ごとに違う", () => {
    const pkce = createPkce();
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.verifier.length).toBeLessThanOrEqual(128);
    expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(pkce.challenge).toBe(pkceChallenge(pkce.verifier));
    expect(pkce.challenge).not.toContain("=");
    expect(createPkce().verifier).not.toBe(pkce.verifier);
  });

  test("code_challenge は SHA-256 の base64url で = を付けない", () => {
    // SHA-256("abc") = ba7816bf…15ad の base64url
    expect(pkceChallenge("abc")).toBe("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
  });

  test("認可の URL に決まった問い合わせを付け、元の問い合わせは残す", () => {
    const url = new URL(
      buildAuthUrl({ authUrl: "https://a.example/auth?x=1", clientId: "cid", redirectUri: "http://127.0.0.1:5/", state: "st", codeChallenge: "ch" }),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      x: "1",
      client_id: "cid",
      redirect_uri: "http://127.0.0.1:5/",
      response_type: "code",
      scope: UPLOAD_SCOPE,
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
      access_type: "offline",
    });
  });

  test("認可の URL が URL でなければ authorization-failed", () => {
    expect(() => buildAuthUrl({ authUrl: "not a url", clientId: "c", redirectUri: "r", state: "s", codeChallenge: "c" })).toThrow(
      expect.objectContaining({ code: "authorization-failed" }),
    );
  });
});

describe("grantedToken", () => {
  test("access_token と expires_in から期限を求め、refresh_token・scope は空でなければ持つ", () => {
    expect(grantedToken({ access_token: "a", expires_in: 60, refresh_token: "r", scope: "s" }, NOW)).toEqual({
      accessToken: "a",
      expiresAt: "2026-12-02T00:01:00.000Z",
      refreshToken: "r",
      scope: "s",
    });
    expect(grantedToken({ access_token: "a", expires_in: 0, refresh_token: "", scope: "" }, NOW)).toEqual({
      accessToken: "a",
      expiresAt: "2026-12-02T00:00:00.000Z",
    });
  });

  test.each([
    ["access_token がない", { expires_in: 60 }],
    ["access_token が空", { access_token: "", expires_in: 60 }],
    ["expires_in が文字列", { access_token: "a", expires_in: "60" }],
    ["expires_in が負", { access_token: "a", expires_in: -1 }],
    ["expires_in が日時にできないほど大きい", { access_token: "a", expires_in: 1e300 }],
    ["expires_in が無限", { access_token: "a", expires_in: Infinity }],
  ])("%s なら形が合わない", (_name, body) => {
    expect(grantedToken(body, NOW)).toBeUndefined();
  });

  test("保存する形では、scope が応答になければ求めた権限にする", () => {
    const granted: GrantedToken = { accessToken: "a", expiresAt: "2027-01-01T00:00:00.000Z" };
    expect(tokenFromGrant(granted)).toEqual({ access_token: "a", expires_at: "2027-01-01T00:00:00.000Z", scope: UPLOAD_SCOPE });
    expect(tokenFromGrant({ ...granted, refreshToken: "r", scope: "s" })).toEqual({
      access_token: "a",
      refresh_token: "r",
      expires_at: "2027-01-01T00:00:00.000Z",
      scope: "s",
    });
  });
});

describe("refreshAccessToken", () => {
  test("grant_type=refresh_token の form を送り、得たトークンを返す", async () => {
    const granted = await refreshAccessToken(tokenUrl(), CLIENT, "old-refresh", () => NOW);
    expect(granted).toEqual({ accessToken: FAKE_ACCESS_TOKEN, expiresAt: new Date(NOW + 3599_000).toISOString() });
    expect(oauth.requests.map((form) => Object.fromEntries(form))).toEqual([
      { grant_type: "refresh_token", refresh_token: "old-refresh", client_id: CLIENT.clientId, client_secret: SECRET },
    ]);
  });

  test("invalid_grant で拒否されたら invalid-grant を返す", async () => {
    oauth.token = (res) => jsonResponse(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    expect(await refreshAccessToken(tokenUrl(), CLIENT, "old-refresh")).toBe("invalid-grant");
  });

  test("そのほかの 2xx でない応答は authorization-failed で状態コードと error の値を含め、本文や秘密は出さない", async () => {
    oauth.token = (res) => jsonResponse(res, 401, { error: "invalid_client", error_description: `bad ${SECRET}` });
    const error = await failure(refreshAccessToken(tokenUrl(), CLIENT, "old-refresh"));
    expect(error.code).toBe("authorization-failed");
    expect(error.message).toContain("401");
    expect(error.message).toContain("invalid_client");
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain("old-refresh");
    expect(error.message).not.toContain("bad");
  });

  test("error の値が決まった形でなければ出さない", async () => {
    oauth.token = (res) => jsonResponse(res, 500, { error: "<script>x</script>" });
    const error = await failure(refreshAccessToken(tokenUrl(), CLIENT, "r"));
    expect(error.message).toContain("500");
    expect(error.message).not.toContain("script");
  });

  test("2xx でも形の合わない応答は authorization-failed", async () => {
    oauth.token = (res) => res.writeHead(200, { "content-type": "text/plain" }).end(`not json ${SECRET}`);
    const error = await failure(refreshAccessToken(tokenUrl(), CLIENT, "r"));
    expect(error.code).toBe("authorization-failed");
    expect(error.message).toContain("200");
    expect(error.message).not.toContain(SECRET);
  });

  test("通信の失敗は authorization-failed", async () => {
    const url = tokenUrl();
    await oauth.close();
    const error = await failure(refreshAccessToken(url, CLIENT, "r"));
    expect(error.code).toBe("authorization-failed");
    oauth = await startFakeOauth();
  });
});

describe("exchangeCode", () => {
  test("invalid_grant も authorization-failed", async () => {
    oauth.token = (res) => jsonResponse(res, 400, { error: "invalid_grant" });
    const error = await failure(
      exchangeCode({ tokenUrl: tokenUrl(), client: CLIENT, code: "c", codeVerifier: "v", redirectUri: "http://127.0.0.1:1/" }),
    );
    expect(error.code).toBe("authorization-failed");
  });
});

describe("receivedResult", () => {
  const query = (params: Record<string, string>) => new URLSearchParams(params);

  test("state が一致し code があれば code", () => {
    expect(receivedResult(query({ state: "s", code: "c" }), "s")).toEqual({ code: "c" });
  });

  test.each([
    ["state が違う", { state: "x", code: "c" }, STATE_MISMATCH_MESSAGE],
    ["state がない", { code: "c" }, STATE_MISMATCH_MESSAGE],
    ["error がある", { state: "s", error: "access_denied" }, "access_denied"],
    ["code が空", { state: "s", code: "" }, "code がありません"],
  ])("%s なら authorization-failed", (_name, params, message) => {
    const result = receivedResult(query(params), "s");
    expect("error" in result && result.error.code).toBe("authorization-failed");
    expect("error" in result && result.error.message).toContain(message);
  });

  test("state が違えば error があっても state の不一致にする", () => {
    const result = receivedResult(query({ state: "x", error: "access_denied" }), "s");
    expect("error" in result && result.error.message).toBe(STATE_MISMATCH_MESSAGE);
  });
});

describe("safeErrorValue", () => {
  test("英数字と _.- の 64 文字までだけを返す", () => {
    expect(safeErrorValue("access_denied", ": ")).toBe(": access_denied");
    expect(safeErrorValue("a b", ": ")).toBe("");
    expect(safeErrorValue("", ": ")).toBe("");
    expect(safeErrorValue("x".repeat(65), ": ")).toBe("");
    expect(safeErrorValue(1, ": ")).toBe("");
  });
});

describe("authorizeInteractively", () => {
  const endpoints = () => ({ authUrl: `${oauth.url}/o/oauth2/v2/auth`, tokenUrl: tokenUrl() });

  /** ブラウザの代わりに、認可の URL を受け取って受け口に要求を送る。 */
  function run(respond: (authUrl: URL) => Promise<void>, timeoutMs?: number) {
    const notified: string[] = [];
    let opened: string | undefined;
    const result = authorizeInteractively({
      client: CLIENT,
      endpoints: endpoints(),
      notify: (text) => notified.push(text),
      openBrowser: (url) => {
        opened = url;
        void respond(new URL(url));
      },
      timeoutMs,
      now: () => NOW,
    });
    return { result, notified, opened: () => opened };
  }

  const redirect = (authUrl: URL, params: Record<string, string>) => {
    const target = new URL(authUrl.searchParams.get("redirect_uri") ?? "");
    for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
    return fetch(target);
  };

  test("URL を示してブラウザで開き、state と code が届いたら code_verifier を付けて交換する", async () => {
    let page = "";
    let favicon = 0;
    const flow = run(async (authUrl) => {
      favicon = (await fetch(new URL("/favicon.ico", authUrl.searchParams.get("redirect_uri") ?? ""))).status;
      const response = await redirect(authUrl, { state: authUrl.searchParams.get("state") ?? "", code: "the-code" });
      page = await response.text();
    });
    const granted = await flow.result;
    expect(granted).toEqual({
      accessToken: FAKE_ACCESS_TOKEN,
      refreshToken: FAKE_REFRESH_TOKEN,
      expiresAt: new Date(NOW + 3599_000).toISOString(),
    });
    const authUrl = new URL(flow.opened() ?? "");
    expect(flow.notified).toEqual([`${OPEN_BROWSER_MESSAGE}\n${authUrl.toString()}`]);
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${oauth.url}/o/oauth2/v2/auth`);
    expect(authUrl.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(favicon).toBe(404);
    expect(page).toContain("閉じて");
    expect(oauth.requests).toHaveLength(1);
    const form = Object.fromEntries(oauth.requests[0] ?? []);
    expect(form).toMatchObject({
      grant_type: "authorization_code",
      code: "the-code",
      redirect_uri: authUrl.searchParams.get("redirect_uri"),
      client_id: CLIENT.clientId,
      client_secret: SECRET,
    });
    expect(pkceChallenge(form.code_verifier ?? "")).toBe(authUrl.searchParams.get("code_challenge"));
  });

  test("違う state が届いたら、トークンの URL に要求せず authorization-failed", async () => {
    const flow = run(async (authUrl) => {
      await redirect(authUrl, { state: "other", code: "the-code" });
    });
    const error = await failure(flow.result);
    expect(error.code).toBe("authorization-failed");
    expect(error.message).toBe(STATE_MISMATCH_MESSAGE);
    expect(oauth.requests).toHaveLength(0);
  });

  test("error=access_denied が届いたら、トークンの URL に要求せず値を含めて authorization-failed", async () => {
    const flow = run(async (authUrl) => {
      await redirect(authUrl, { state: authUrl.searchParams.get("state") ?? "", error: "access_denied" });
    });
    const error = await failure(flow.result);
    expect(error.code).toBe("authorization-failed");
    expect(error.message).toContain("access_denied");
    expect(oauth.requests).toHaveLength(0);
  });

  test("時間までに届かなければ authorization-timeout で、受け口を閉じる", async () => {
    let redirectUri = "";
    const flow = run(async (authUrl) => {
      redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
    }, 50);
    const error = await failure(flow.result);
    expect(error.code).toBe("authorization-timeout");
    expect(error.message).toBe(AUTHORIZATION_TIMEOUT_MESSAGE);
    expect(oauth.requests).toHaveLength(0);
    await expect(fetch(redirectUri)).rejects.toThrow();
  });

  test("交換が失敗したら authorization-failed", async () => {
    oauth.token = (res) => jsonResponse(res, 500, {});
    const flow = run(async (authUrl) => {
      await redirect(authUrl, { state: authUrl.searchParams.get("state") ?? "", code: "c" });
    });
    expect((await failure(flow.result)).code).toBe("authorization-failed");
    expect(oauth.requests).toHaveLength(1);
  });

  test("認可の URL が URL でなければ、受け口を閉じて authorization-failed", async () => {
    const error = await failure(
      authorizeInteractively({
        client: CLIENT,
        endpoints: { authUrl: "::", tokenUrl: tokenUrl() },
        notify: () => {},
        openBrowser: () => {},
      }),
    );
    expect(error.code).toBe("authorization-failed");
  });
});

describe("ブラウザを開く", () => {
  test("macOS は open、それ以外は xdg-open", () => {
    expect(browserCommand("darwin")).toBe("open");
    expect(browserCommand("linux")).toBe("xdg-open");
  });

  describe("PATH のコマンド", () => {
    let bin: string;
    let log: string;

    beforeEach(async () => {
      bin = await mkdtemp(join(tmpdir(), "banger2movie-browser-"));
      log = join(bin, "called.log");
      for (const name of ["open", "xdg-open"]) {
        await writeFile(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> ${JSON.stringify(log)}\n`);
        await chmod(join(bin, name), 0o755);
      }
    });

    afterEach(async () => {
      await rm(bin, { recursive: true, force: true });
    });

    async function calledWithin(ms: number): Promise<string | undefined> {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const text = await readFile(log, "utf8").catch(() => undefined);
        if (text !== undefined) return text;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return undefined;
    }

    test("URL を引数に渡して開く", async () => {
      const url = "http://127.0.0.1:1/auth?state=a&x=$(touch%20y)";
      systemBrowserOpener({ PATH: `${bin}:/usr/bin:/bin` })(url);
      expect(await calledWithin(2000)).toBe(`${url}\n`);
    });

    test("BANGER2MOVIE_NO_BROWSER=1 なら呼ばない", async () => {
      systemBrowserOpener({ PATH: `${bin}:/usr/bin:/bin`, BANGER2MOVIE_NO_BROWSER: "1" })("http://127.0.0.1:1/");
      expect(await calledWithin(300)).toBeUndefined();
    });

    test("コマンドがなくても誤りにしない", async () => {
      expect(() => systemBrowserOpener({ PATH: join(bin, "none") })("http://127.0.0.1:1/")).not.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  });
});

