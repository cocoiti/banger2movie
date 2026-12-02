import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Document, isScalar, Scalar, visit } from "yaml";
import { DEFAULTS } from "../script.js";
import type { DeckStop } from "./deck-text.js";

/** 資料の情報（source/page.json。docs/spec/fetch.md の「資料の情報」）。 */
export interface PageInfo {
  url: string;
  user: string;
  slug: string;
  version: number;
  title: string;
  lang: string;
  author: string;
  fetchedAt: string;
}

export const SOURCE_DIR = "source";
export const PAGE_JSON = "page.json";
export const DECK_HTML = "deck.html";
export const SLIDES_DIR = "slides";

export const DRAFT_COMMENT = " 各スライドの narration（台本）を書いてから、banger2movie render <このフォルダ> を実行してください。";

/** page.json の中身。キーは SPEC の順、インデント 2、末尾に改行。 */
export function formatPageJson(info: PageInfo): string {
  const ordered: PageInfo = {
    url: info.url,
    user: info.user,
    slug: info.slug,
    version: info.version,
    title: info.title,
    lang: info.lang,
    author: info.author,
    fetchedAt: info.fetchedAt,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** スライドの画像のファイル名（`<3桁の番号>.png`）。`index` は0から。 */
export function slideFileName(index: number): string {
  return `${String(index + 1).padStart(3, "0")}.png`;
}

/** スライドの画像のパス（`slides/<3桁の番号>.png`。docs/spec/snapshot.md）。 */
export function slideImagePath(index: number): string {
  return `${SLIDES_DIR}/${slideFileName(index)}`;
}

/** fetch が作る script.yaml の下書き（docs/spec/script.md の「fetch が作る下書き」）。 */
export function formatDraftScript(info: PageInfo, stops: readonly DeckStop[]): string {
  const doc = new Document({
    version: 1,
    source: {
      url: info.url,
      user: info.user,
      slug: info.slug,
      version: info.version,
      title: info.title,
      author: info.author,
      lang: info.lang,
    },
    video: { ...DEFAULTS.video },
    voice: { ...DEFAULTS.voice },
    slides: stops.map((stop, index) => ({
      image: slideImagePath(index),
      text: stop.text,
      notes: stop.notes,
      narration: "",
      pause: DEFAULTS.pause,
      skip: stop.overview,
    })),
  });
  doc.commentBefore = DRAFT_COMMENT;
  visit(doc, {
    Scalar(_key, node) {
      if (typeof node.value === "string" && node.value.includes("\n")) node.type = Scalar.BLOCK_LITERAL;
    },
    Pair(_key, pair) {
      // 話す速さは SPEC の例のとおり 1.0 の形で書く。
      if (isScalar(pair.key) && pair.key.value === "speed" && isScalar(pair.value)) pair.value.minFractionDigits = 1;
    },
  });
  return doc.toString({ lineWidth: 0 });
}

/**
 * `source/` を一時フォルダに作ってから置き換える。途中で失敗したら一時フォルダを消す。
 * @param workDir 作業フォルダ（なければ作る）
 */
export async function writeSource(workDir: string, info: PageInfo, deckHtml: string): Promise<void> {
  await mkdir(workDir, { recursive: true });
  const target = join(workDir, SOURCE_DIR);
  const tmp = await mkdtemp(join(workDir, `.${SOURCE_DIR}-`));
  try {
    await writeFile(join(tmp, PAGE_JSON), formatPageJson(info), "utf8");
    await writeFile(join(tmp, DECK_HTML), deckHtml, "utf8");
    await rm(target, { recursive: true, force: true });
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { recursive: true, force: true });
    throw error;
  }
}

/** ファイルを一時ファイルに書いてから置き換える。 */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(tmp, content, "utf8");
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}
