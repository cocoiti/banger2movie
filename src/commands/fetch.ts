import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CliError } from "../errors.js";
import { findChrome } from "../fetch/chrome.js";
import { readDeck, type Deck } from "../fetch/deck-text.js";
import { formatDraftScript, SOURCE_DIR, PAGE_JSON, writeFileAtomic, writeSource, type PageInfo } from "../fetch/draft.js";
import { openDeckPage, resolveLatestVersion } from "../fetch/page.js";
import { canonicalUrl, pageUrl, parseDeckUrl } from "../fetch/url.js";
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
    out.info(`資料のページを開いています: ${canonicalUrl(resolved)}`);
    const page = await openDeckPage({ chromePath, url: pageUrl(resolved, io.env) });
    let deckHtml: string;
    try {
      // 資料の情報を読んだあと、資料本体を読む前に、他人の資料の注意と確認を差し込む（#7）。
      deckHtml = await page.readDeckHtml();
    } finally {
      await page.close();
    }

    const deck = readDeck(deckHtml);
    const lang = chooseLang(deck, requestedLang, (text) => out.warn(text));
    const info: PageInfo = {
      url: canonicalUrl({ ...ref, version: page.meta.version }),
      user: ref.user,
      slug: ref.slug,
      version: page.meta.version,
      title: page.meta.title,
      lang,
      author: page.meta.author,
      fetchedAt: new Date().toISOString(),
    };
    const stops = deck.stops(deck.languages === undefined ? undefined : lang);

    await writeSource(workDir, info, deckHtml);
    await writeFileAtomic(scriptPath, formatDraftScript(info, stops));
    out.info(`資料を保存しました: ${join(workDir, SOURCE_DIR, PAGE_JSON)}`);
    out.info(`script.yaml の下書きを書きました（${stops.length} 枚）: ${scriptPath}`);
    out.info(`各スライドの narration を書いてから、banger2movie render ${workDir} を実行してください`);
    return { dir: workDir, script: scriptPath, slides: stops.length, source: info };
  },
};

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
