import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { configDir } from "../config.js";

/**
 * YouTube のクライアントの情報とトークン（docs/spec/upload.md の「用語」）。
 */

export const CLIENT_FILE = "youtube-client.json";
export const TOKEN_FILE = "youtube-token.json";
/** 期限のこの時間前を過ぎたトークンは使わない。 */
export const TOKEN_EXPIRY_MARGIN_MS = 60_000;

export function clientPath(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), CLIENT_FILE);
}

export function tokenPath(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), TOKEN_FILE);
}

/** クライアントの情報のファイルがあるか。 */
export async function hasClient(env: NodeJS.ProcessEnv): Promise<boolean> {
  try {
    return (await stat(clientPath(env))).isFile();
  } catch {
    return false;
  }
}

/**
 * 有効なトークンの `access_token`。ファイルがない・読めない・`access_token` が空・
 * `expires_at` が読めないか期限の 60 秒前を過ぎているときは undefined（トークンがない）。
 */
export async function validAccessToken(env: NodeJS.ProcessEnv, now: number = Date.now()): Promise<string | undefined> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(tokenPath(env), "utf8"));
  } catch {
    return undefined;
  }
  return accessTokenIfValid(data, now);
}

/** 読んだトークンが有効ならその `access_token`、そうでなければ undefined。 */
export function accessTokenIfValid(data: unknown, now: number): string | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const { access_token: accessToken, expires_at: expiresAt } = data as Record<string, unknown>;
  if (typeof accessToken !== "string" || accessToken === "") return undefined;
  if (typeof expiresAt !== "string") return undefined;
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires) || now >= expires - TOKEN_EXPIRY_MARGIN_MS) return undefined;
  return accessToken;
}
