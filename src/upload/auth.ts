import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { configDir } from "../config.js";
import { CliError, ExitCode } from "../errors.js";
import { writeFileAtomic } from "../files.js";

/**
 * YouTube のクライアントの情報とトークン（docs/spec/upload.md の「用語」と「トークンの保存」）。
 * 秘密（client_secret・トークン）は誤りの文言に入れない。
 */

export const CLIENT_FILE = "youtube-client.json";
export const TOKEN_FILE = "youtube-token.json";
/** 期限のこの時間前を過ぎたトークンは使わない。 */
export const TOKEN_EXPIRY_MARGIN_MS = 60_000;
/** トークンのファイルの権限（所有者だけが読み書きできる）。 */
export const TOKEN_FILE_MODE = 0o600;
/** クライアントの情報の `installed` に要るキー。 */
export const CLIENT_KEYS = ["client_id", "client_secret", "auth_uri", "token_uri"] as const;

export interface OauthClient {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
}

/** `youtube-token.json` の中身。 */
export interface StoredToken {
  access_token: string;
  refresh_token?: string;
  expires_at: string;
  scope: string;
}

/** 読んだトークンの状態（「用語」の有効なトークン・期限の切れたトークン・トークンがない）。 */
export type TokenState =
  | { kind: "valid"; accessToken: string }
  | { kind: "expired"; refreshToken: string; scope: string | undefined }
  | { kind: "none" };

export function clientPath(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), CLIENT_FILE);
}

export function tokenPath(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), TOKEN_FILE);
}

/**
 * クライアントの情報を読む。ファイルがなければ `youtube-client-missing`、
 * JSON として読めないか `installed` のキーが欠けていれば `youtube-client-invalid`（値は文言に入れない）。
 */
export async function loadClient(env: NodeJS.ProcessEnv): Promise<OauthClient> {
  const path = clientPath(env);
  if (!(await isFile(path))) {
    throw new CliError(
      "youtube-client-missing",
      `YouTube のクライアントの情報がありません。${path} に置いてください（作り方は README の使い方にあります）`,
      ExitCode.failure,
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new CliError("youtube-client-invalid", `YouTube のクライアントの情報 ${path} が JSON として読めません`, ExitCode.failure);
  }
  const installed = isRecord(data) && isRecord(data.installed) ? data.installed : {};
  const missing = CLIENT_KEYS.filter((key) => typeof installed[key] !== "string" || installed[key] === "");
  if (missing.length > 0) {
    throw new CliError(
      "youtube-client-invalid",
      `YouTube のクライアントの情報 ${path} の installed に ${missing.join("・")} がありません（デスクトップのアプリの OAuth クライアントの JSON をそのまま置いてください）`,
      ExitCode.failure,
    );
  }
  return {
    clientId: installed.client_id as string,
    clientSecret: installed.client_secret as string,
    authUri: installed.auth_uri as string,
    tokenUri: installed.token_uri as string,
  };
}

/** `youtube-token.json` を読んで状態を返す。ファイルがない・JSON として読めないときはトークンがない。 */
export async function readToken(env: NodeJS.ProcessEnv, now: number = Date.now()): Promise<TokenState> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(tokenPath(env), "utf8"));
  } catch {
    return { kind: "none" };
  }
  return tokenState(data, now);
}

/** 読んだトークンの状態。 */
export function tokenState(data: unknown, now: number): TokenState {
  if (!isRecord(data)) return { kind: "none" };
  const { access_token: accessToken, expires_at: expiresAt, refresh_token: refreshToken, scope } = data;
  if (typeof accessToken === "string" && accessToken !== "" && typeof expiresAt === "string") {
    const expires = Date.parse(expiresAt);
    if (!Number.isNaN(expires) && now < expires - TOKEN_EXPIRY_MARGIN_MS) return { kind: "valid", accessToken };
  }
  if (typeof refreshToken === "string" && refreshToken !== "") {
    return { kind: "expired", refreshToken, scope: typeof scope === "string" ? scope : undefined };
  }
  return { kind: "none" };
}

/** トークンを一時ファイルに `0600` で書いてから置き換える（前のファイルの権限にかかわらず `0600` になる）。 */
export async function saveToken(env: NodeJS.ProcessEnv, token: StoredToken): Promise<void> {
  const ordered: StoredToken = {
    access_token: token.access_token,
    ...(token.refresh_token === undefined ? {} : { refresh_token: token.refresh_token }),
    expires_at: token.expires_at,
    scope: token.scope,
  };
  await writeFileAtomic(tokenPath(env), `${JSON.stringify(ordered, null, 2)}\n`, { mode: TOKEN_FILE_MODE });
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
