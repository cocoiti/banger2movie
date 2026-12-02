import { readFileSync } from "node:fs";
import { lstat, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { CliError, ExitCode } from "./errors.js";
import { writeFileAtomic } from "./files.js";

/** スキルの名前（frontmatter の `name` とフォルダの名前）。docs/spec/skill.md */
export const SKILL_NAME = "banger2movie";
export const SKILL_FILE = "SKILL.md";
const VERSION_PLACEHOLDER = "{{version}}";

export interface SkillLocation {
  /** 環境変数（`HOME` を使う）。 */
  env: NodeJS.ProcessEnv;
  /** 今のディレクトリ（`--project` のときに使う）。 */
  cwd: string;
  project: boolean;
}

/** スキルのフォルダの絶対パス。既定は `$HOME/.claude/skills/banger2movie`、`--project` なら今のディレクトリの下。 */
export function skillDir({ env, cwd, project }: SkillLocation): string {
  const base = project ? resolve(cwd) : resolve(env.HOME || homedir());
  return join(base, ".claude", "skills", SKILL_NAME);
}

/** パッケージの `skill/SKILL.md` を読み、`{{version}}` を CLI の版に置き換えた全文を返す。 */
export function renderSkill(version: string): string {
  // src/ からも dist/ からも1つ上にパッケージの skill/ がある。
  const template = readFileSync(new URL(`../skill/${SKILL_FILE}`, import.meta.url), "utf8");
  return template.replaceAll(VERSION_PLACEHOLDER, version);
}

/** SKILL.md の先頭の frontmatter を読む。なければ、または読めなければ undefined。 */
export function readFrontmatter(text: string): Record<string, unknown> | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (match === null) return undefined;
  try {
    const value: unknown = parse(match[1] as string);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export type InstallStatus = "installed" | "updated" | "unchanged";

export interface InstallOptions {
  /** 違う中身の SKILL.md を置き換えてよいか確かめる。進めないなら CliError を投げる。 */
  confirmOverwrite(path: string): Promise<void>;
}

/** スキルを入れる。同じ中身なら何も変えず、違う中身なら確かめてから置き換える。 */
export async function installSkill(dir: string, content: string, options: InstallOptions): Promise<{ path: string; status: InstallStatus }> {
  const path = join(dir, SKILL_FILE);
  const current = await readIfExists(path);
  if (current === content) return { path, status: "unchanged" };
  if (current !== undefined) await options.confirmOverwrite(path);
  await writeFileAtomic(path, content);
  return { path, status: current === undefined ? "installed" : "updated" };
}

/**
 * スキルを外す。フォルダがなければ何もせず false を返す。
 * フォルダの SKILL.md の `name` が banger2movie のときだけフォルダを丸ごと消す。そうでなければ消さずに `not-our-skill` で終える。
 */
export async function uninstallSkill(dir: string): Promise<boolean> {
  const stats = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (stats === undefined) return false;
  const path = join(dir, SKILL_FILE);
  const text = stats.isDirectory() ? await readIfExists(path).catch(() => undefined) : undefined;
  const name = text === undefined ? undefined : readFrontmatter(text)?.name;
  if (name !== SKILL_NAME) {
    throw new CliError(
      "not-our-skill",
      `${dir} は banger2movie のスキルではないため、消しません（${path} の name が ${SKILL_NAME} ではありません）`,
      ExitCode.failure,
    );
  }
  await rm(dir, { recursive: true, force: true });
  return true;
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
