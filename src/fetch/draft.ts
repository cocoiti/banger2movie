import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Document, isScalar, Scalar, visit } from "yaml";
import { DEFAULTS, type TtsEngineName } from "../script.js";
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
  /** 手元の資料なら true（docs/spec/fetch.md の「手元の資料の情報」）。資料の URL では書かない。 */
  local?: true;
  /** 手元の資料の中身から求めた SHA-256（16進の小文字）。手元の資料のときだけ。 */
  contentHash?: string;
}

export const SOURCE_DIR = "source";
export const PAGE_JSON = "page.json";
export const DECK_HTML = "deck.html";
export const SLIDES_DIR = "slides";

export const DRAFT_COMMENT = " 各スライドの narration（台本）を書いてから、banger2movie render <このフォルダ> を実行してください。";

/** page.json の中身。キーは SPEC の順、インデント 2、末尾に改行。手元の資料では末尾に `local`・`contentHash` を足す。 */
export function formatPageJson(info: PageInfo): string {
  const ordered: Record<string, unknown> = {
    url: info.url,
    user: info.user,
    slug: info.slug,
    version: info.version,
    title: info.title,
    lang: info.lang,
    author: info.author,
    fetchedAt: info.fetchedAt,
  };
  if (info.local === true) {
    ordered.local = true;
    ordered.contentHash = info.contentHash;
  }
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

/** 下書きの `voice`（書く項目と順）。 */
export type DraftVoice = Readonly<Record<string, string | number>>;

/**
 * fetch の `--engine`・`--speaker` から下書きの `voice` を決める（docs/spec/script.md の「fetch が作る下書き」）。
 * `gemini` では `style` を書かず、`voicevox` では `--speaker` だけを差し替える。
 * `irodori` には話者の名前がないので、`speaker` は書かない（`--speaker` との組み合わせは fetch が使い方の誤りにする）。
 * `irodori` の `seed`・`firstSlideAsReference` も書かない（省けば既定の値になる）。
 */
export function draftVoice(engine: TtsEngineName | undefined, speaker: string | undefined): DraftVoice {
  if (engine === "irodori") {
    const { engine: name, speed, voiceCaption, styleCaption } = DEFAULTS.irodoriVoice;
    return { engine: name, speed, voiceCaption, styleCaption };
  }
  if (engine === "gemini") return { ...DEFAULTS.geminiVoice, ...(speaker === undefined ? {} : { speaker }) };
  return { ...DEFAULTS.voice, ...(speaker === undefined ? {} : { speaker }) };
}

/** fetch が作る script.yaml の下書き（docs/spec/script.md の「fetch が作る下書き」）。 */
export function formatDraftScript(info: PageInfo, stops: readonly DeckStop[], voice: DraftVoice = draftVoice(undefined, undefined)): string {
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
      ...(info.local === true ? { local: true } : {}),
    },
    video: { ...DEFAULTS.video },
    voice: { ...voice },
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

