import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Document, isMap, parseDocument } from "yaml";
import { CliError, ExitCode, UsageError } from "./errors.js";

/**
 * 設定のキー（docs/spec/cli.md の「設定」）。API のキーは置かない（Gemini の API キーは環境変数だけから読み、Irodori-TTS は API キーを扱わない）。
 * Irodori-TTS のモデルのためのキーもない。
 */
export const CONFIG_KEYS = ["username", "voicevoxUrl", "geminiModel", "irodoriUrl"] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];
export type Config = Partial<Record<ConfigKey, string>>;

export const USERNAME_ENV = "BANGER2MOVIE_USERNAME";

export function isConfigKey(key: string): key is ConfigKey {
  return (CONFIG_KEYS as readonly string[]).includes(key);
}

export function assertConfigKey(key: string): asserts key is ConfigKey {
  if (!isConfigKey(key)) {
    throw new UsageError(`知らない設定のキー: ${key}（使えるキー: ${CONFIG_KEYS.join(", ")}）`, "unknown-config-key");
  }
}

/**
 * 設定のフォルダ。`$XDG_CONFIG_HOME/banger2movie`（`XDG_CONFIG_HOME` が空かなければ `$HOME/.config/banger2movie`）。
 * 設定ファイル `config.yaml` を置く。
 */
export function configDir(env: NodeJS.ProcessEnv): string {
  const xdg = env.XDG_CONFIG_HOME;
  const base = xdg !== undefined && xdg !== "" ? xdg : join(env.HOME || homedir(), ".config");
  return join(base, "banger2movie");
}

/** 設定ファイルのパス（設定のフォルダの `config.yaml`）。 */
export function configPath(env: NodeJS.ProcessEnv): string {
  return join(configDir(env), "config.yaml");
}

/** 設定ファイルを読む。なければ空の設定を返す。 */
export async function readConfig(path: string): Promise<Config> {
  const doc = await readConfigDocument(path);
  if (doc === undefined) return {};
  const config: Config = {};
  for (const key of CONFIG_KEYS) {
    const value: unknown = doc.get(key);
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") {
      throw configInvalid(path, `${key} が文字列ではありません`);
    }
    config[key] = value;
  }
  return config;
}

/** 設定ファイルの1つのキーを書き換える。一時ファイルに書いてから置き換える。 */
export async function writeConfigValue(path: string, key: ConfigKey, value: string): Promise<void> {
  const doc = (await readConfigDocument(path)) ?? new Document({});
  doc.set(key, value);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, doc.toString(), { encoding: "utf8", mode: 0o600 });
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/** 使う人のユーザー名。環境変数が空でなければそれ、なければ設定ファイルの値。 */
export function resolveUsername(env: NodeJS.ProcessEnv, config: Config): string | undefined {
  const fromEnv = env[USERNAME_ENV];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  return config.username;
}

async function readConfigDocument(path: string): Promise<Document | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw configInvalid(path, "YAML として読めません");
  }
  if (doc.contents === null) return new Document({});
  if (!isMap(doc.contents)) {
    throw configInvalid(path, "最上位が連想配列ではありません");
  }
  return doc;
}

function configInvalid(path: string, reason: string): CliError {
  return new CliError("config-invalid", `設定ファイルが正しくありません（${path}）: ${reason}`, ExitCode.failure);
}
