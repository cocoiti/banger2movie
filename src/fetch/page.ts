import { parse, type DefaultTreeAdapterTypes } from "parse5";
import puppeteer, { type Browser, type Frame, type Page } from "puppeteer-core";
import { CliError, ExitCode } from "../errors.js";
import { browserFailed } from "./chrome.js";
import { drawStops, SLIDE_HEIGHT, SLIDE_WIDTH, type DrawOptions } from "./snapshot.js";

/**
 * 資料のページを読む（docs/spec/fetch.md）。資料本体は、公開ページをヘッドレスブラウザで開き、
 * `iframe#deck` に読み込まれた DOM から読む（docs/adr/2026-12-02-fetch-deck-through-public-page.md）。
 */

/** 資料本体が `bang-root` を持つまで待つ上限。 */
export const DECK_TIMEOUT_MS = 30_000;

/** ページから読んだ資料の情報。 */
export interface PageMeta {
  title: string;
  author: string;
  /** `iframe#deck` の `src` から読んだ版。 */
  version: number;
}

/** ブラウザで開いた資料本体。 */
export interface LoadedDeck {
  /** 資料本体が `bang-root` を持つまで待ち、`<!doctype html>` を先頭に置いた HTML を返す。 */
  readDeckHtml(): Promise<string>;
  /** 読み込んだ資料本体を、ストップごとに PNG に描く（docs/spec/snapshot.md）。`readDeckHtml` のあとに呼ぶ。 */
  drawStops(options: DrawOptions): Promise<void>;
  close(): Promise<void>;
}

/** ブラウザで開いた資料のページ。資料の情報を読む段階と、資料本体を読む段階を分ける。 */
export interface DeckPage extends LoadedDeck {
  meta: PageMeta;
}

/**
 * ページから題名・作者の表示名・資料本体の src を読む式（ブラウザの中で評価する）。
 * 作者の表示名は PRO などのバッジを除いた `.identity-name strong`、なければ `a.author` のテキスト。
 */
const READ_META = `(() => {
  const head = document.querySelector("header.deck-head");
  const author = head ? head.querySelector("a.author") : null;
  const name = author ? author.querySelector(".identity-name strong") || author : null;
  const h1 = head ? head.querySelector("h1") : null;
  const iframe = document.querySelector("iframe#deck");
  return {
    title: h1 ? h1.textContent || "" : "",
    author: name ? name.textContent || "" : "",
    src: iframe ? iframe.getAttribute("src") || "" : "",
  };
})()`;

export interface OpenOptions {
  chromePath: string;
  /** 開く URL（接続先の origin に替えた資料のページか、手元の資料の入口の HTML）。 */
  url: string;
  timeoutMs?: number;
}

/**
 * 資料のページをヘッドレスブラウザで開き、資料の情報を読む。
 * 404 なら `not-found`、`iframe#deck` がなければ `deck-not-found` の誤りを投げる。
 */
export async function openDeckPage(options: OpenOptions): Promise<DeckPage> {
  const timeoutMs = options.timeoutMs ?? DECK_TIMEOUT_MS;
  const browser = await launch(options.chromePath);
  try {
    const page = await browser.newPage();
    // 資料のページを開いてから、資料本体が bang-root を持つまでの上限。
    const deadline = Date.now() + timeoutMs;
    await gotoPage(page, options.url, timeoutMs);
    const iframe = await page.$("iframe#deck");
    if (iframe === null) throw noIframe(options.url);
    const raw = (await page.evaluate(READ_META)) as { title: string; author: string; src: string };
    const meta: PageMeta = {
      title: squash(raw.title),
      author: squash(raw.author),
      version: versionFromDeckSrc(raw.src, options.url),
    };
    const frame = await iframe.contentFrame();
    return {
      meta,
      readDeckHtml: () => readDeckHtml(frame, deadline, timeoutMs),
      drawStops: async (draw) => {
        if (frame === null) throw new CliError("snapshot-failed", "資料本体が読み込まれていません");
        await drawStops(page, frame, draw);
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close().catch(() => undefined);
    throw error;
  }
}

/**
 * 手元の資料の入口の HTML をヘッドレスブラウザで開く（docs/spec/fetch.md の「手元の資料」）。
 * 入口の HTML が資料本体なので、ページそのものから読み、画面そのものを描く。
 */
export async function openLocalDeck(options: OpenOptions): Promise<LoadedDeck> {
  const timeoutMs = options.timeoutMs ?? DECK_TIMEOUT_MS;
  const browser = await launch(options.chromePath);
  try {
    const page = await browser.newPage();
    const deadline = Date.now() + timeoutMs;
    await gotoPage(page, options.url, timeoutMs);
    const frame = page.mainFrame();
    return {
      readDeckHtml: () => readDeckHtml(frame, deadline, timeoutMs),
      drawStops: (draw) => drawStops(page, frame, draw),
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close().catch(() => undefined);
    throw error;
  }
}

/**
 * ブラウザを起動する。サンドボックスは切らない（`--no-sandbox` を付けず、失敗しても付け直して再試行しない。
 * docs/adr/2026-12-08-chrome-sandbox-kept-on.md）。
 */
async function launch(chromePath: string): Promise<Browser> {
  try {
    return await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      defaultViewport: { width: SLIDE_WIDTH, height: SLIDE_HEIGHT, deviceScaleFactor: 1 },
    });
  } catch (error) {
    throw browserFailed(chromePath, reason(error));
  }
}

/** ページを開き、404 なら `not-found`、ほかの 2xx でない応答なら `fetch-failed` の誤りを投げる。 */
async function gotoPage(page: Page, url: string, timeoutMs: number): Promise<void> {
  let status: number | undefined;
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    status = response?.status();
  } catch (error) {
    throw fetchFailed(url, reason(error));
  }
  checkStatus(url, status);
}

async function readDeckHtml(frame: Frame | null, deadline: number, timeoutMs: number): Promise<string> {
  const timeout = new CliError("deck-not-found", `資料本体が読み込まれませんでした（${Math.round(timeoutMs / 1000)} 秒）`);
  if (frame === null) throw timeout;
  try {
    await frame.waitForSelector("bang-root", { timeout: Math.max(deadline - Date.now(), 1) });
    // 文書の解析が終わる（DOMContentLoaded）まで待つ。画像などの読み込み（load）は待たない。
    // 遅い画像は画像化の各ストップで待ち、上限を超えれば snapshot-failed にする（docs/spec/snapshot.md）。
    await frame.waitForFunction('document.readyState !== "loading"', {
      timeout: Math.max(deadline - Date.now(), 1),
    });
  } catch {
    throw timeout;
  }
  const html = (await frame.evaluate("document.documentElement.outerHTML")) as string;
  return `<!doctype html>\n${html}`;
}

/**
 * 版の指定のない資料の URL の最新の版を、資料のページの HTML を HTTP で1回読んで知る（ブラウザは開かない）。
 */
export async function resolveLatestVersion(url: string, timeoutMs = DECK_TIMEOUT_MS): Promise<number> {
  let response: Response;
  let html: string;
  try {
    response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    html = await response.text();
  } catch (error) {
    throw fetchFailed(url, reason(error));
  }
  checkStatus(url, response.status);
  const src = deckSrcFromHtml(html);
  if (src === undefined) throw noIframe(url);
  return versionFromDeckSrc(src, response.url || url);
}

/** HTML の `iframe#deck` の `src`。 */
export function deckSrcFromHtml(html: string): string | undefined {
  const stack: DefaultTreeAdapterTypes.Node[] = [parse(html)];
  while (stack.length > 0) {
    const node = stack.shift() as DefaultTreeAdapterTypes.Node;
    if ("tagName" in node && node.tagName === "iframe") {
      const attrs = new Map(node.attrs.map((attr) => [attr.name, attr.value]));
      if (attrs.get("id") === "deck") return attrs.get("src");
    }
    if ("childNodes" in node) stack.push(...node.childNodes);
  }
  return undefined;
}

/** `iframe#deck` の `src`（`https://<資料本体の origin>/<スラッグ>/v<版>/`）から版を読む。 */
export function versionFromDeckSrc(src: string, base: string): number {
  let pathname: string;
  try {
    pathname = new URL(src, base).pathname;
  } catch {
    pathname = "";
  }
  const match = /\/v([1-9][0-9]*)\/?$/.exec(pathname);
  const version = match === null ? NaN : Number(match[1]);
  if (!Number.isSafeInteger(version)) {
    throw new CliError("deck-not-found", `資料本体の版が読めません（iframe#deck の src: ${src}）`);
  }
  return version;
}

function checkStatus(url: string, status: number | undefined): void {
  if (status === 404) throw new CliError("not-found", `資料が見つかりません: ${url}`);
  if (status !== undefined && (status < 200 || status >= 300)) {
    throw fetchFailed(url, `HTTP ${status}`);
  }
}

function noIframe(url: string): CliError {
  return new CliError("deck-not-found", `資料のページに資料本体（iframe#deck）がありません: ${url}`, ExitCode.failure);
}

function fetchFailed(url: string, why: string): CliError {
  return new CliError("fetch-failed", `資料のページを読めませんでした（${url}）: ${why}`);
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
