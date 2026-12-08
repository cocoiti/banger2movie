import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { configPath, readConfig, resolveUsername } from "../config.js";
import { confirm } from "../confirm.js";
import { CliError, ExitCode, UsageError } from "../errors.js";
import { BROWSER_FAILED, BROWSER_NOT_FOUND, findChrome } from "../fetch/chrome.js";
import { writeFileAtomic } from "../files.js";
import { commitSlides, hasAllSlides, readCachedLocalSource, readCachedSource, type CachedSource } from "../fetch/cache.js";
import { readDeck, type Deck, type DeckStop } from "../fetch/deck-text.js";
import {
  formatDraftScript,
  formatPageJson,
  PAGE_JSON,
  SLIDES_DIR,
  SOURCE_DIR,
  draftVoice,
  writeSource,
  type DraftVoice,
  type PageInfo,
} from "../fetch/draft.js";
import {
  contentHash,
  isLocalTarget,
  LOCAL_URL_PREFIX,
  localSlug,
  localTitle,
  resolveLocalDeck,
  serveDeckFolder,
} from "../fetch/local.js";
import { openDeckPage, openLocalDeck, resolveLatestVersion, type LoadedDeck } from "../fetch/page.js";
import { checkStopCount, snapshotTimeoutMs } from "../fetch/snapshot.js";
import { canonicalUrl, deckUrl, pageUrl, parseDeckUrl } from "../fetch/url.js";
import type { Io } from "../io.js";
import type { Output } from "../output.js";
import { isTtsEngineName, TTS_ENGINES } from "../script.js";
import { SCRIPT_FILE } from "../target.js";
import type { Command, CommandContext, OptionValues } from "./types.js";

export const LANG_IGNORED_WARNING = "注意: この資料は複数の言語を持たないため --lang は使いません";

/** 他人の資料かもしれないときの確認の問い（`confirm` が末尾に ` [y/N] ` を付ける）。 */
const OTHERS_DECK_QUESTION = "この資料を取得して動画にしてよいですか?";

/** 他人の資料かもしれないときの注意（docs/spec/fetch.md の「他人の資料かもしれないときの注意」）。2行を `\n` でつなぐ。 */
export function othersDeckWarning(url: string, user: string): string {
  return [
    `注意: この資料（${url}）の作者は @${user} です。banger.page の規約では、資料の著作権は作者に残り、`,
    "第三者による再利用は許諾されていません（https://banger.page/terms）。動画にして公開してよいか、作者の許諾を確かめてください。",
  ].join("\n");
}

export const fetchCommand: Command = {
  name: "fetch",
  summary: "資料を取得し、画像と script.yaml の下書きを作る",
  usage: [
    "fetch <URL> [--out <dir>] [--lang <言語>] [--engine voicevox|gemini|irodori] [--speaker <名前>] [--refresh] [--force] [--yes] [--json]",
    "fetch <パス> [--url <URL>] [--user <名前>] [--out <dir>] [--lang <言語>] [--engine voicevox|gemini|irodori] [--speaker <名前>] [--refresh] [--force] [--json]",
  ],
  optionHelp: [
    "<パス>           まだ公開していない手元の資料（index.html のあるフォルダか .html のファイル）",
    "--out <dir>      作業フォルダ（既定 out/<ユーザー名>-<スラッグ>/）",
    "--lang <言語>    複数の言語を持つ資料で使う言語",
    "--url <URL>      手元の資料の公開予定の URL（source.url に書く。動画を YouTube Studio で上げる前に公開後の URL に直す）",
    "--user <名前>    手元の資料の作者のユーザー名（既定は banger2movie config の username）",
    `--engine <名前>  下書きの読み上げのエンジン（${TTS_ENGINES.join("・")}。既定 voicevox）`,
    "--speaker <名前> 下書きの話者（gemini では声の名前。既定 ずんだもん、gemini は Kore）。irodori では指定できない。使えるかは render で確かめる",
    "--refresh        保存した資料本体と画像を使わずに取り直す",
    "--force          作業フォルダに script.yaml があっても書き直す",
    "--yes            確認を省く",
  ],
  options: {
    out: { type: "string" },
    lang: { type: "string" },
    url: { type: "string" },
    user: { type: "string" },
    engine: { type: "string" },
    speaker: { type: "string" },
    refresh: { type: "boolean" },
    force: { type: "boolean" },
    yes: { type: "boolean" },
  },
  arity: { min: 1, max: 1 },
  async run(ctx) {
    const target = ctx.positionals[0] as string;
    // 読み上げの指定の誤りは、取得を始める前に（資料の URL でも手元の資料でも）使い方の誤りにする。
    const voice = voiceOption(ctx.values);
    if (isLocalTarget(target)) return fetchLocal(ctx, target, voice);
    if (ctx.values.url !== undefined || ctx.values.user !== undefined) {
      throw new UsageError("--url・--user は手元の資料（フォルダのパス）を渡したときだけ使えます");
    }
    return fetchPublished(ctx, target, voice);
  },
};

/**
 * `--engine`・`--speaker` から下書きの `voice` を決める（docs/spec/fetch.md の「読み上げの指定」）。
 * 話者の名前が使えるかは確かめない（エンジンにつながず、API キーも接続先の環境変数も読まない）。
 */
function voiceOption(values: OptionValues): DraftVoice {
  const engine = stringOption(values.engine);
  if (engine !== undefined && !isTtsEngineName(engine)) {
    throw new UsageError(`--engine の値が正しくありません: ${JSON.stringify(engine)}（使えるエンジン: ${TTS_ENGINES.join(", ")}）`);
  }
  const speaker = stringOption(values.speaker);
  // Irodori-TTS には話者の名前がない。
  if (engine === "irodori" && speaker !== undefined) throw new UsageError("irodori では --speaker を指定できません");
  if (speaker !== undefined && speaker.trim() === "") {
    throw new UsageError(`--speaker の値が空です（話者の名前を渡してください）`);
  }
  return draftVoice(engine, speaker);
}

type FetchResult = { dir: string; script: string; slides: number; source: PageInfo };

/** 資料の情報を作るときに渡す、読んだ資料本体と使う言語。取り違えないよう名前で渡す。 */
type InfoInput = { deckHtml: string; lang: string };

/** 資料の URL を取得する（docs/spec/fetch.md）。 */
async function fetchPublished({ io, out, values, json, yes }: CommandContext, target: string, voice: DraftVoice): Promise<FetchResult> {
  const ref = parseDeckUrl(target);
  const workDir = resolveWorkDir(values, ref.user, ref.slug);
  const requestedLang = stringOption(values.lang);
  await checkNoScript(workDir, values);
  const chromePath = await locateChrome(io, json);

  const version = ref.version ?? (await resolveLatestVersion(pageUrl(ref, io.env)));
  const resolved = { ...ref, version };
  // 資料の情報（作者と版）を知ったあと、資料のページを開く前に（キャッシュを使うときも）、他人の資料の注意と確認を出す。
  await confirmOthersDeck({ io, out, json, yes }, ref.user, canonicalUrl(resolved));
  const warn = (text: string) => out.warn(text);

  const cached = values.refresh === true ? undefined : await usableCache(workDir, await readCachedSource(workDir, resolved), requestedLang);
  let info: PageInfo;
  let stops: DeckStop[];
  if (cached !== undefined) {
    info = cached.info;
    stops = cachedStops(cached, requestedLang, warn);
    out.info(`保存した資料本体と画像を使います: ${join(workDir, SOURCE_DIR)}`);
  } else {
    out.info(`資料のページを開いています: ${canonicalUrl(resolved)}`);
    const page = await withBrowserHints(io, json, () => openDeckPage({ chromePath, url: pageUrl(resolved, io.env, requestedLang) }));
    ({ info, stops } = await drawAndSave(workDir, page, requestedLang, io.env, (text) => out.info(text), warn, ({ lang }) => ({
      url: canonicalUrl({ ...resolved, version: page.meta.version }),
      user: ref.user,
      slug: ref.slug,
      version: page.meta.version,
      title: page.meta.title,
      lang,
      author: page.meta.author,
      fetchedAt: new Date().toISOString(),
    })));
  }
  return writeDraft(out, workDir, info, stops, cached !== undefined, voice);
}

/**
 * 手元の資料のフォルダを取得する（docs/spec/fetch.md の「手元の資料」）。banger.page には要求を送らない。
 * 手元の資料は使う人自身の資料なので、他人の資料の注意も確認も出さない。
 */
async function fetchLocal({ io, out, values, json }: CommandContext, target: string, voice: DraftVoice): Promise<FetchResult> {
  const deck = await resolveLocalDeck(target, process.cwd());
  const url = typeof values.url === "string" ? deckUrl(parseDeckUrl(values.url)) : `${LOCAL_URL_PREFIX}${deck.dir}`;
  const user = await localUser(io.env, values.user);
  const slug = await localSlug(deck.dir);
  const workDir = resolveWorkDir(values, user, slug);
  const requestedLang = stringOption(values.lang);
  await checkNoScript(workDir, values);
  const chromePath = await locateChrome(io, json);
  const warn = (text: string) => out.warn(text);

  const hash = await contentHash(deck.dir);
  const makeInfo = ({ deckHtml, lang }: InfoInput): PageInfo => ({
    url,
    user,
    slug,
    version: 0,
    title: localTitle(deckHtml, basename(deck.dir)),
    lang,
    author: user,
    fetchedAt: new Date().toISOString(),
    local: true,
    contentHash: hash,
  });

  const cached = values.refresh === true ? undefined : await usableCache(workDir, await readCachedLocalSource(workDir, hash), requestedLang);
  let info: PageInfo;
  let stops: DeckStop[];
  if (cached !== undefined) {
    // 中身が同じなら描き直さず、source の url・user・slug・title・author・fetchedAt を今回のもので書き直す。
    info = makeInfo({ deckHtml: cached.deckHtml, lang: cached.info.lang });
    stops = cachedStops(cached, requestedLang, warn);
    await writeFileAtomic(join(workDir, SOURCE_DIR, PAGE_JSON), formatPageJson(info));
    out.info(`保存した資料本体と画像を使います: ${join(workDir, SOURCE_DIR)}`);
  } else {
    // 資料のフォルダを配る HTTP は、取得が成功しても失敗しても、ここを出る前に閉じる。
    const server = await serveDeckFolder(deck.dir);
    try {
      const entryUrl = new URL(`/${encodeURIComponent(deck.entry)}`, server.origin);
      if (requestedLang !== undefined) entryUrl.searchParams.set("lang", requestedLang);
      out.info(`手元の資料を開いています: ${join(deck.dir, deck.entry)}`);
      const page = await withBrowserHints(io, json, () => openLocalDeck({ chromePath, url: entryUrl.toString() }));
      ({ info, stops } = await drawAndSave(workDir, page, requestedLang, io.env, (text) => out.info(text), warn, makeInfo));
    } finally {
      await server.close();
    }
  }
  return writeDraft(out, workDir, info, stops, cached !== undefined, voice);
}

/**
 * 資料のユーザー名が使う人のユーザー名と（大文字と小文字を区別せずに）一致しなければ、注意を出して確認する。
 * 使う人のユーザー名が未設定なら一致しないものとして扱う。確認で進まないときは CliError を投げる。
 */
async function confirmOthersDeck(
  { io, out, json, yes }: Pick<CommandContext, "io" | "out" | "json" | "yes">,
  user: string,
  url: string,
): Promise<void> {
  const me = resolveUsername(io.env, await readConfig(configPath(io.env)));
  if (me !== undefined && me.toLowerCase() === user.toLowerCase()) return;
  out.warn(othersDeckWarning(url, user));
  await confirm(OTHERS_DECK_QUESTION, { io, json, yes });
}

/** 手元の資料の作者のユーザー名。`--user` か使う人のユーザー名。どちらもなければ `username-required`。 */
async function localUser(env: NodeJS.ProcessEnv, option: OptionValues[string]): Promise<string> {
  if (typeof option === "string") {
    if (option.trim() === "" || /[/\\]/.test(option)) {
      throw new UsageError(`--user の値が正しくありません: ${JSON.stringify(option)}（banger.page のユーザー名を渡してください）`);
    }
    return option;
  }
  const username = resolveUsername(env, await readConfig(configPath(env)));
  if (username !== undefined && username !== "") return username;
  throw new CliError(
    "username-required",
    "手元の資料の作者のユーザー名がありません。--user <名前> か banger2movie config set username <名前> で指定してください",
    ExitCode.usage,
  );
}

function resolveWorkDir(values: OptionValues, user: string, slug: string): string {
  return resolve(typeof values.out === "string" ? values.out : join("out", `${user}-${slug}`));
}

function stringOption(value: OptionValues[string]): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** banger.page にアクセスする前に（ブラウザを探す前に）、人やエージェントが書いた台本を消さないことを確かめる。 */
async function checkNoScript(workDir: string, values: OptionValues): Promise<void> {
  const scriptPath = join(workDir, SCRIPT_FILE);
  if (values.force !== true && (await exists(scriptPath))) {
    throw new CliError("script-exists", `作業フォルダに台本があります: ${scriptPath}（書き直すときは --force を付けてください）`);
  }
}

function locateChrome(io: Io, json: boolean): Promise<string> {
  return withBrowserHints(io, json, () => findChrome({ env: io.env, platform: process.platform }));
}

/**
 * ブラウザの誤り（見つからない・起動できない）の案内は、`--json` のときも人の目に触れるよう標準エラーに出す
 * （`--json` でなければ、誤りの文言として標準エラーに出る）。ほかの誤りはそのまま投げる。
 */
async function withBrowserHints<T>(io: Io, json: boolean, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (json && error instanceof CliError && (error.code === BROWSER_NOT_FOUND || error.code === BROWSER_FAILED)) {
      io.stderr(`${error.message}\n`);
    }
    throw error;
  }
}

async function writeDraft(
  out: Output,
  workDir: string,
  info: PageInfo,
  stops: DeckStop[],
  cached: boolean,
  voice: DraftVoice,
): Promise<FetchResult> {
  if (!cached) {
    out.info(`資料を保存しました: ${join(workDir, SOURCE_DIR, PAGE_JSON)}`);
    out.info(`スライドの画像を描きました（${stops.length} 枚）: ${join(workDir, SLIDES_DIR)}`);
  }
  const scriptPath = join(workDir, SCRIPT_FILE);
  await writeFileAtomic(scriptPath, formatDraftScript(info, stops, voice));
  out.info(`script.yaml の下書きを書きました（${stops.length} 枚）: ${scriptPath}`);
  out.info(`各スライドの narration を書いてから、banger2movie render ${workDir} を実行してください`);
  return { dir: workDir, script: scriptPath, slides: stops.length, source: info };
}

/** キャッシュの資料本体から、保存したときの言語でストップを読む。`--lang` の注意もここで出す。 */
function cachedStops(cached: { info: PageInfo; deck: Deck }, requestedLang: string | undefined, warn: (text: string) => void): DeckStop[] {
  chooseLang(cached.deck, requestedLang, warn);
  return cached.deck.stops(cached.deck.languages === undefined ? undefined : cached.info.lang);
}

/**
 * 保存した `source/`（資料が今回と同じもの）が使えるとき（言語が同じで、全ストップの画像がそろっている）、
 * 保存した資料の情報と資料本体を返す。言語は保存した資料本体から今回の `--lang` で選び直して比べる。
 */
async function usableCache(
  workDir: string,
  source: CachedSource | undefined,
  requestedLang: string | undefined,
): Promise<{ info: PageInfo; deck: Deck; deckHtml: string } | undefined> {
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
  return { info: source.info, deck, deckHtml: source.deckHtml };
}

/**
 * ブラウザで開いた資料本体を読み、同じ回でストップごとの画像を描く。
 * すべて描けてから `source/`・`slides/` を置き換える。途中で失敗したら作業フォルダの前からの中身を変えない。
 * 成功しても失敗しても、ブラウザを閉じる。
 */
async function drawAndSave(
  workDir: string,
  page: LoadedDeck,
  requestedLang: string | undefined,
  env: NodeJS.ProcessEnv,
  info: (text: string) => void,
  warn: (text: string) => void,
  makeInfo: (input: InfoInput) => PageInfo,
): Promise<{ info: PageInfo; stops: DeckStop[] }> {
  let created: string | undefined;
  let tmpSlides: string | undefined;
  try {
    const deckHtml = await page.readDeckHtml();
    const deck = readDeck(deckHtml);
    const lang = chooseLang(deck, requestedLang, warn);
    const stops = deck.stops(deck.languages === undefined ? undefined : lang);
    checkStopCount(stops.length);
    const pageInfo = makeInfo({ deckHtml, lang });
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
