import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { DECK_HTML, PAGE_JSON, SLIDES_DIR, SOURCE_DIR, slideFileName, type PageInfo } from "./draft.js";

/**
 * 作業フォルダに保存した資料本体と画像のキャッシュ（docs/spec/fetch.md の「資料本体の保存とキャッシュ」と
 * docs/spec/snapshot.md）。
 */

/** 作業フォルダに保存した資料の情報と資料本体。 */
export interface CachedSource {
  info: PageInfo;
  deckHtml: string;
}

/** スライドの画像の名前（`<3桁の番号>.png`）。 */
const SLIDE_FILE = /^([0-9]{3})\.png$/;

/**
 * 作業フォルダの `source/` が、ユーザー名・スラッグ・版の同じ資料のものなら、その中身を返す。
 * `page.json` か `deck.html` がない・読めない・形が違うときと、資料が違うときは undefined。
 */
export async function readCachedSource(
  workDir: string,
  ref: { user: string; slug: string; version: number },
): Promise<CachedSource | undefined> {
  return readSourceIf(
    workDir,
    (info) => info.local !== true && info.user === ref.user && info.slug === ref.slug && info.version === ref.version,
  );
}

/**
 * 作業フォルダの `source/` が、中身（`contentHash`）の同じ手元の資料のものなら、その中身を返す
 * （docs/spec/fetch.md の「手元の資料のキャッシュ」）。そうでなければ undefined。
 */
export async function readCachedLocalSource(workDir: string, contentHash: string): Promise<CachedSource | undefined> {
  return readSourceIf(workDir, (info) => info.local === true && info.contentHash === contentHash);
}

async function readSourceIf(workDir: string, accept: (info: PageInfo) => boolean): Promise<CachedSource | undefined> {
  const dir = join(workDir, SOURCE_DIR);
  const json = await readIfExists(join(dir, PAGE_JSON));
  if (json === undefined) return undefined;
  const info = parsePageInfo(json);
  if (info === undefined || !accept(info)) return undefined;
  const deckHtml = await readIfExists(join(dir, DECK_HTML));
  if (deckHtml === undefined) return undefined;
  return { info, deckHtml };
}

/** `page.json` の中身を読む。キーと型が資料の情報の形でなければ undefined。 */
export function parsePageInfo(text: string): PageInfo | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const value = data as Record<string, unknown>;
  const strings = ["url", "user", "slug", "title", "lang", "author", "fetchedAt"] as const;
  if (strings.some((key) => typeof value[key] !== "string")) return undefined;
  if (typeof value.version !== "number" || !Number.isSafeInteger(value.version)) return undefined;
  const local = value.local === true;
  if (local) {
    if (value.version !== 0 || typeof value.contentHash !== "string") return undefined;
  } else if (value.version < 1) {
    return undefined;
  }
  const info: PageInfo = {
    url: value.url as string,
    user: value.user as string,
    slug: value.slug as string,
    version: value.version,
    title: value.title as string,
    lang: value.lang as string,
    author: value.author as string,
    fetchedAt: value.fetchedAt as string,
  };
  if (local) {
    info.local = true;
    info.contentHash = value.contentHash as string;
  }
  return info;
}

/** `slides/001.png` からストップの数までの画像がそろっているか。 */
export async function hasAllSlides(workDir: string, count: number): Promise<boolean> {
  for (let index = 0; index < count; index++) {
    if (!(await isFile(join(workDir, SLIDES_DIR, slideFileName(index))))) return false;
  }
  return true;
}

/**
 * 一時フォルダ `tmpDir` に描いた `count` 枚の画像を作業フォルダの `slides/` に移し、
 * 前の画像で番号が `count` より大きいものを消す。画像でないファイルと番号の範囲の外の名前は残す。最後に一時フォルダを消す。
 */
export async function commitSlides(workDir: string, tmpDir: string, count: number): Promise<void> {
  const slides = join(workDir, SLIDES_DIR);
  await mkdir(slides, { recursive: true });
  for (let index = 0; index < count; index++) {
    const name = slideFileName(index);
    await rename(join(tmpDir, name), join(slides, name));
  }
  for (const name of await readdir(slides)) {
    const match = SLIDE_FILE.exec(name);
    if (match !== null && Number(match[1]) > count) await rm(join(slides, name), { force: true });
  }
  await rm(tmpDir, { recursive: true, force: true });
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return undefined;
    throw error;
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}
