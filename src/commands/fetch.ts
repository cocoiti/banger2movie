import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CliError } from "../errors.js";
import { findChrome } from "../fetch/chrome.js";
import { writeFileAtomic } from "../files.js";
import { commitSlides, hasAllSlides, readCachedSource } from "../fetch/cache.js";
import { readDeck, type Deck, type DeckStop } from "../fetch/deck-text.js";
import {
  formatDraftScript,
  PAGE_JSON,
  SLIDES_DIR,
  SOURCE_DIR,
  writeSource,
  type PageInfo,
} from "../fetch/draft.js";
import { openDeckPage, resolveLatestVersion } from "../fetch/page.js";
import { checkStopCount, snapshotTimeoutMs } from "../fetch/snapshot.js";
import { canonicalUrl, pageUrl, parseDeckUrl, type DeckRef } from "../fetch/url.js";
import { SCRIPT_FILE } from "../target.js";
import type { Command } from "./types.js";

export const LANG_IGNORED_WARNING = "注意: この資料は複数の言語を持たないため --lang は使いません";

export const fetchCommand: Command = {
  name: "fetch",
  summary: "資料を取得し、画像と script.yaml の下書きを作る",
  usage: ["fetch <URL> [--out <dir>] [--lang <言語>] [--refresh] [--force] [--yes] [--json]"],
  optionHelp: [
    "--out <dir>      作業フォルダ（既定 out/<ユーザー名>-<スラッグ>/）",
    "--lang <言語>    複数の言語を持つ資料で使う言語",
    "--refresh        保存した資料本体と画像を使わずに取り直す",
    "--force          作業フォルダに script.yaml があっても書き直す",
    "--yes            確認を省く",
  ],
  options: {
    out: { type: "string" },
    lang: { type: "string" },
    refresh: { type: "boolean" },
    force: { type: "boolean" },
    yes: { type: "boolean" },
  },
  arity: { min: 1, max: 1 },
  async run({ io, out, values, positionals, json }) {
    const ref = parseDeckUrl(positionals[0] as string);
    const workDir = resolve(typeof values.out === "string" ? values.out : join("out", `${ref.user}-${ref.slug}`));
    const scriptPath = join(workDir, SCRIPT_FILE);
    const requestedLang = typeof values.lang === "string" ? values.lang : undefined;

    // banger.page にアクセスする前に、人やエージェントが書いた台本を消さないことを確かめる。
    if (values.force !== true && (await exists(scriptPath))) {
      throw new CliError("script-exists", `作業フォルダに台本があります: ${scriptPath}（書き直すときは --force を付けてください）`);
    }

    let chromePath: string;
    try {
      chromePath = await findChrome({ env: io.env, platform: process.platform });
    } catch (error) {
      // 入れ方は --json のときも人の目に触れるよう標準エラーに出す。
      if (json && error instanceof CliError) io.stderr(`${error.message}\n`);
      throw error;
    }

    const version = ref.version ?? (await resolveLatestVersion(pageUrl(ref, io.env)));
    const resolved = { ...ref, version };
    const warn = (text: string) => out.warn(text);

    const cached = values.refresh === true ? undefined : await usableCache(workDir, resolved, requestedLang);
    let info: PageInfo;
    let stops: DeckStop[];
    if (cached !== undefined) {
      info = cached.info;
      stops = cached.deck.stops(cached.deck.languages === undefined ? undefined : info.lang);
      chooseLang(cached.deck, requestedLang, warn);
      out.info(`保存した資料本体と画像を使います: ${join(workDir, SOURCE_DIR)}`);
    } else {
      ({ info, stops } = await fetchAndDraw(workDir, resolved, requestedLang, chromePath, io.env, (text) => out.info(text), warn));
      out.info(`資料を保存しました: ${join(workDir, SOURCE_DIR, PAGE_JSON)}`);
      out.info(`スライドの画像を描きました（${stops.length} 枚）: ${join(workDir, SLIDES_DIR)}`);
    }

    await writeFileAtomic(scriptPath, formatDraftScript(info, stops));
    out.info(`script.yaml の下書きを書きました（${stops.length} 枚）: ${scriptPath}`);
    out.info(`各スライドの narration を書いてから、banger2movie render ${workDir} を実行してください`);
    return { dir: workDir, script: scriptPath, slides: stops.length, source: info };
  },
};

type ResolvedRef = DeckRef & { version: number };

/**
 * キャッシュが使えるとき（ユーザー名・スラッグ・版・言語が同じで、`source/deck.html` と全ストップの画像がそろっている）、
 * 保存した資料の情報と資料本体を返す。言語は保存した資料本体から今回の `--lang` で選び直して比べる。
 */
async function usableCache(
  workDir: string,
  ref: ResolvedRef,
  requestedLang: string | undefined,
): Promise<{ info: PageInfo; deck: Deck } | undefined> {
  const source = await readCachedSource(workDir, ref);
  if (source === undefined) return undefined;
  const deck = readDeck(source.deckHtml);
  let lang: string;
  try {
    lang = chooseLang(deck, requestedLang, () => undefined);
  } catch {
    return undefined;
  }
  if (lang !== source.info.lang) return undefined;
  if (!(await hasAllSlides(workDir, deck.stops(undefined).length))) return undefined;
  return { info: source.info, deck };
}

/**
 * 資料のページをヘッドレスブラウザで1回だけ開き、同じ回で資料本体を読んでストップごとの画像を描く。
 * すべて描けてから `source/`・`slides/` を置き換える。途中で失敗したら作業フォルダの前からの中身を変えない。
 */
async function fetchAndDraw(
  workDir: string,
  ref: ResolvedRef,
  requestedLang: string | undefined,
  chromePath: string,
  env: NodeJS.ProcessEnv,
  info: (text: string) => void,
  warn: (text: string) => void,
): Promise<{ info: PageInfo; stops: DeckStop[] }> {
  info(`資料のページを開いています: ${canonicalUrl(ref)}`);
  const page = await openDeckPage({ chromePath, url: pageUrl(ref, env, requestedLang) });
  let created: string | undefined;
  let tmpSlides: string | undefined;
  try {
    // 資料の情報を読んだあと、資料本体を読む前に、他人の資料の注意と確認を差し込む（#7）。
    const deckHtml = await page.readDeckHtml();
    const deck = readDeck(deckHtml);
    const lang = chooseLang(deck, requestedLang, warn);
    const stops = deck.stops(deck.languages === undefined ? undefined : lang);
    checkStopCount(stops.length);
    const pageInfo: PageInfo = {
      url: canonicalUrl({ ...ref, version: page.meta.version }),
      user: ref.user,
      slug: ref.slug,
      version: page.meta.version,
      title: page.meta.title,
      lang,
      author: page.meta.author,
      fetchedAt: new Date().toISOString(),
    };
    created = await mkdir(workDir, { recursive: true });
    tmpSlides = await mkdtemp(join(workDir, `.${SLIDES_DIR}-`));
    info(`スライドを画像にしています（${stops.length} 枚）`);
    await page.drawStops({ count: stops.length, dir: tmpSlides, loadTimeoutMs: snapshotTimeoutMs(env) });
    await page.close();
    await writeSource(workDir, pageInfo, deckHtml);
    await commitSlides(workDir, tmpSlides, stops.length);
    return { info: pageInfo, stops };
  } catch (error) {
    await page.close().catch(() => undefined);
    if (tmpSlides !== undefined) await rm(tmpSlides, { recursive: true, force: true });
    // このコマンドが作った作業フォルダは、中身ができる前に失敗したら消す。
    if (created !== undefined) await rm(created, { recursive: true, force: true });
    throw error;
  }
}

/** 使う言語（docs/spec/fetch.md の「資料の情報」の `lang` と「ストップごとのテキスト」）。 */
export function chooseLang(deck: Deck, requested: string | undefined, warn: (text: string) => void): string {
  if (deck.languages !== undefined) {
    if (requested === undefined) return deck.languages[0] as string;
    const found = deck.languages.find((lang) => lang.toLowerCase() === requested.toLowerCase());
    if (found === undefined) {
      throw new CliError("lang-not-found", `資料にない言語です: ${requested}（使える言語: ${deck.languages.join(", ")}）`);
    }
    return found;
  }
  if (requested !== undefined) warn(LANG_IGNORED_WARNING);
  return deck.htmlLang ?? "ja";
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
