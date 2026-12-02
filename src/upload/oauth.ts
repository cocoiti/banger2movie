import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { CliError, ExitCode } from "../errors.js";
import type { OauthClient, StoredToken } from "./auth.js";

/**
 * Google の OAuth（docs/spec/upload.md の「認可」）。ループバックの受け口と PKCE の認可の流れ、`code` の交換、トークンの更新。
 * 秘密（トークン・client_secret・code・code_verifier）と OAuth の応答の本文は誤りの文言に入れない。
 */

export const GOOGLE_OAUTH_URL_ENV = "BANGER2MOVIE_GOOGLE_OAUTH_URL";
export const NO_BROWSER_ENV = "BANGER2MOVIE_NO_BROWSER";
export const UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
/** 受け口を立ててから結果を待つ時間。 */
export const AUTHORIZATION_TIMEOUT_MS = 5 * 60_000;
export const OPEN_BROWSER_MESSAGE = "ブラウザで次の URL を開いて認可してください（5 分待ちます）:";
export const STATE_MISMATCH_MESSAGE = "認可の応答の state が一致しません。もう一度 upload を実行してください";
export const AUTHORIZATION_TIMEOUT_MESSAGE = "認可を 5 分待ちましたが届きませんでした。もう一度 upload を実行してください";

export interface OauthEndpoints {
  authUrl: string;
  tokenUrl: string;
}

/** 認可の URL とトークンの URL。環境変数が空でなければその下、なければクライアントの情報の `auth_uri`・`token_uri`。 */
export function resolveOauthEndpoints(env: NodeJS.ProcessEnv, client: OauthClient): OauthEndpoints {
  const base = env[GOOGLE_OAUTH_URL_ENV];
  if (base !== undefined && base !== "") {
    const trimmed = base.replace(/\/+$/, "");
    return { authUrl: `${trimmed}/o/oauth2/v2/auth`, tokenUrl: `${trimmed}/token` };
  }
  return { authUrl: client.authUri, tokenUrl: client.tokenUri };
}

export interface Pkce {
  verifier: string;
  challenge: string;
}

/** PKCE の `code_verifier`（43 文字）と、その SHA-256 の base64url（`=` なし）の `code_challenge`。 */
export function createPkce(): Pkce {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** 推測できない `state`。 */
export function createState(): string {
  return randomBytes(24).toString("base64url");
}

export interface AuthUrlParams {
  authUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

/** 認可の URL。認可の URL が URL として読めなければ `authorization-failed`。 */
export function buildAuthUrl(params: AuthUrlParams): string {
  let url: URL;
  try {
    url = new URL(params.authUrl);
  } catch {
    throw authorizationFailed("認可の URL（クライアントの情報の auth_uri）が URL ではありません");
  }
  const query = url.searchParams;
  query.set("client_id", params.clientId);
  query.set("redirect_uri", params.redirectUri);
  query.set("response_type", "code");
  query.set("scope", UPLOAD_SCOPE);
  query.set("state", params.state);
  query.set("code_challenge", params.codeChallenge);
  query.set("code_challenge_method", "S256");
  query.set("access_type", "offline");
  return url.toString();
}

/** トークンの URL の応答から得たもの。 */
export interface GrantedToken {
  accessToken: string;
  /** `expires_in` から求めた `access_token` の期限（ISO 8601）。 */
  expiresAt: string;
  refreshToken?: string;
  scope?: string;
}

/**
 * リフレッシュトークンで `access_token` を更新する。
 * `invalid_grant` で拒否されたときは `"invalid-grant"`（トークンがないものとして扱う）、そのほかの失敗は `authorization-failed`。
 */
export async function refreshAccessToken(
  tokenUrl: string,
  client: OauthClient,
  refreshToken: string,
  now: () => number = Date.now,
): Promise<GrantedToken | "invalid-grant"> {
  return postToken(
    tokenUrl,
    { grant_type: "refresh_token", refresh_token: refreshToken, client_id: client.clientId, client_secret: client.clientSecret },
    "トークンの更新",
    now,
  );
}

export interface ExchangeParams {
  tokenUrl: string;
  client: OauthClient;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

/** 認可の `code` を交換する。失敗は `invalid_grant` も含めて `authorization-failed`。 */
export async function exchangeCode(params: ExchangeParams, now: () => number = Date.now): Promise<GrantedToken> {
  const result = await postToken(
    params.tokenUrl,
    {
      grant_type: "authorization_code",
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      client_id: params.client.clientId,
      client_secret: params.client.clientSecret,
    },
    "認可の code の交換",
    now,
  );
  if (result === "invalid-grant") throw authorizationFailed("認可の code の交換が拒否されました（invalid_grant）");
  return result;
}

async function postToken(
  tokenUrl: string,
  form: Record<string, string>,
  what: string,
  now: () => number,
): Promise<GrantedToken | "invalid-grant"> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(form).toString(),
    });
    text = await response.text();
  } catch {
    // 通信の誤りの文言には URL や本文が入りうるので出さない。
    throw authorizationFailed(`${what}で Google の OAuth に接続できませんでした`);
  }
  const body = parseJson(text);
  if (!response.ok) {
    const error = isRecord(body) ? body.error : undefined;
    if (error === "invalid_grant") return "invalid-grant";
    throw authorizationFailed(`${what}が失敗しました（HTTP ${response.status}${safeErrorValue(error, ": ")}）`);
  }
  const granted = isRecord(body) ? grantedToken(body, now()) : undefined;
  if (granted === undefined) throw authorizationFailed(`${what}の応答の形が合いません（HTTP ${response.status}）`);
  return granted;
}

/** 応答の JSON が `access_token`（空でない文字列）と `expires_in`（秒の数）を持てば、得たトークン。 */
export function grantedToken(body: Record<string, unknown>, now: number): GrantedToken | undefined {
  const { access_token: accessToken, expires_in: expiresIn, refresh_token: refreshToken, scope } = body;
  if (typeof accessToken !== "string" || accessToken === "") return undefined;
  if (typeof expiresIn !== "number" || !Number.isFinite(expiresIn) || expiresIn < 0) return undefined;
  const expires = new Date(now + expiresIn * 1000);
  if (Number.isNaN(expires.getTime())) return undefined;
  return {
    accessToken,
    expiresAt: expires.toISOString(),
    ...(typeof refreshToken === "string" && refreshToken !== "" ? { refreshToken } : {}),
    ...(typeof scope === "string" && scope !== "" ? { scope } : {}),
  };
}

/** 認可の流れで得たトークンを、保存する形にする（`scope` が応答になければ求めた権限）。 */
export function tokenFromGrant(granted: GrantedToken): StoredToken {
  return {
    access_token: granted.accessToken,
    ...(granted.refreshToken === undefined ? {} : { refresh_token: granted.refreshToken }),
    expires_at: granted.expiresAt,
    scope: granted.scope ?? UPLOAD_SCOPE,
  };
}

/** ブラウザで URL を開く関数。開けなくても誤りにしない。 */
export type BrowserOpener = (url: string) => void;

/** 既定のブラウザを開くコマンド（macOS は `open`、それ以外は `xdg-open`）。 */
export function browserCommand(platform: NodeJS.Platform): string {
  return platform === "darwin" ? "open" : "xdg-open";
}

/**
 * 既定のブラウザで開く関数。`BANGER2MOVIE_NO_BROWSER` が `1` なら何もしない。
 * コマンドは `env` の `PATH` から探し、URL を引数に渡す（シェルを通さない）。終わりを待たず、起動の失敗は無視する。
 */
export function systemBrowserOpener(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): BrowserOpener {
  if (env[NO_BROWSER_ENV] === "1") return () => {};
  return (url) => {
    try {
      const child = spawn(browserCommand(platform), [url], { env, stdio: "ignore", detached: true });
      child.on("error", () => {});
      child.unref();
    } catch {
      // ブラウザを開けないときは URL を出すだけにする。
    }
  };
}

export interface AuthorizeOptions {
  client: OauthClient;
  endpoints: OauthEndpoints;
  /** 認可の URL を人に示す（標準エラーへ）。 */
  notify: (text: string) => void;
  openBrowser: BrowserOpener;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * 認可の流れ（ループバックの受け口とブラウザ、PKCE）で認可を求め、`code` を交換して得たトークンを返す。
 * state が違う・`error` が届いた・時間切れのときは、トークンの URL に要求を送らずに失敗する。
 */
export async function authorizeInteractively(options: AuthorizeOptions): Promise<GrantedToken> {
  const { client, endpoints } = options;
  const state = createState();
  const pkce = createPkce();
  const receiver = await startReceiver(state, options.timeoutMs ?? AUTHORIZATION_TIMEOUT_MS);
  let code: string;
  try {
    const authUrl = buildAuthUrl({
      authUrl: endpoints.authUrl,
      clientId: client.clientId,
      redirectUri: receiver.redirectUri,
      state,
      codeChallenge: pkce.challenge,
    });
    options.notify(`${OPEN_BROWSER_MESSAGE}\n${authUrl}`);
    options.openBrowser(authUrl);
    code = await receiver.code;
  } finally {
    // 結果を受け取ったら（失敗でも）受け口を閉じてから進む。
    await receiver.close();
  }
  return exchangeCode(
    { tokenUrl: endpoints.tokenUrl, client, code, codeVerifier: pkce.verifier, redirectUri: receiver.redirectUri },
    options.now,
  );
}

interface Receiver {
  redirectUri: string;
  /** 認可の結果の `code`。state が違う・`error` がある・時間切れのときは CliError で拒否する。 */
  code: Promise<string>;
  close(): Promise<void>;
}

const RESULT_PAGE_OK = "認可が済みました。このページを閉じて、端末に戻ってください。";
const RESULT_PAGE_FAILED = "認可に失敗しました。このページを閉じて、端末の表示を確かめてください。";

/** `127.0.0.1` の空いているポートで受け口を立て、`code` か `error` を持つ最初の要求を結果として受け取る。 */
async function startReceiver(state: string, timeoutMs: number): Promise<Receiver> {
  let settle: (outcome: { code: string } | { error: CliError }) => void = () => {};
  const outcome = new Promise<{ code: string } | { error: CliError }>((resolve) => {
    settle = resolve;
  });
  let settled = false;
  const finish = (value: { code: string } | { error: CliError }) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    settle(value);
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const query = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
    const code = query.get("code");
    const error = query.get("error");
    if (settled || (code === null && error === null)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end("not found\n");
      return;
    }
    const result = receivedResult(query, state);
    respondPage(res, "code" in result);
    finish(result);
  });
  const timer = setTimeout(() => finish({ error: new CliError("authorization-timeout", AUTHORIZATION_TIMEOUT_MESSAGE, ExitCode.failure) }), timeoutMs);
  timer.unref();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
  } catch {
    clearTimeout(timer);
    throw authorizationFailed("認可の受け口を 127.0.0.1 に立てられませんでした");
  }
  const port = (server.address() as AddressInfo).port;
  const code = outcome.then((value) => {
    if ("error" in value) throw value.error;
    return value.code;
  });
  // 結果を待つ前に閉じたとき（認可の URL を作れなかったなど）に、拒否が拾われないまま残らないようにする。
  code.catch(() => {});
  let closed: Promise<void> | undefined;
  return {
    redirectUri: `http://127.0.0.1:${port}/`,
    code,
    close: () => {
      finish({ error: authorizationFailed("認可を中断しました") });
      closed ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
        // 応答は connection: close で送るので、送り終えた接続は閉じる。待っているだけの接続を閉じ、残りも少し後に閉じる。
        server.closeIdleConnections();
        setTimeout(() => server.closeAllConnections(), 200).unref();
      });
      return closed;
    },
  };
}

/** 受け口に届いた問い合わせの文字列を、認可の結果にする。 */
export function receivedResult(query: URLSearchParams, state: string): { code: string } | { error: CliError } {
  if (query.get("state") !== state) return { error: authorizationFailed(STATE_MISMATCH_MESSAGE) };
  const error = query.get("error");
  if (error !== null) {
    return { error: authorizationFailed(`認可が拒否されました${safeErrorValue(error, ": ")}。もう一度 upload を実行してください`) };
  }
  const code = query.get("code");
  if (code === null || code === "") return { error: authorizationFailed("認可の応答に code がありません。もう一度 upload を実行してください") };
  return { code };
}

function respondPage(res: ServerResponse, ok: boolean): void {
  const message = ok ? RESULT_PAGE_OK : RESULT_PAGE_FAILED;
  res
    .writeHead(200, { "content-type": "text/html; charset=utf-8", connection: "close", "cache-control": "no-store" })
    .end(`<!doctype html>\n<html lang="ja"><meta charset="utf-8"><title>banger2movie</title><p>${message}</p></html>\n`);
}

/** OAuth の `error` の値。決まった形（英数字と `_.-`、64 文字まで）のときだけ `prefix` を付けて返し、そうでなければ空。 */
export function safeErrorValue(value: unknown, prefix: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(value)) return "";
  return `${prefix}${value}`;
}

function authorizationFailed(message: string): CliError {
  return new CliError("authorization-failed", message, ExitCode.failure);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
