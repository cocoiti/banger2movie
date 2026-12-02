import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Frame, Page } from "puppeteer-core";
import { CliError } from "../errors.js";
import { slideFileName } from "./draft.js";

/**
 * ストップごとに資料本体を 1920x1080 の PNG に描く（docs/spec/snapshot.md）。
 * 資料のページを開いた同じ回に（手元の資料では入口の HTML を開いた同じ回に）、ページの `iframe#deck` を画面いっぱいに広げ、資料本体の
 * `bang-root` の `goto(<ストップ>, "last")` で各ストップの最後の段階へ動かして、画面を撮る
 * （docs/adr/2026-12-02-snapshot-fill-viewport-and-goto-api.md）。
 */

/** 画像の大きさ（デバイスのピクセル比 1）。 */
export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;

/** 描けるストップの数の上限（画像の名前が3桁のため）。 */
export const MAX_STOPS = 999;

/** アニメーションが落ち着くまで待つ上限。 */
export const SETTLE_TIMEOUT_MS = 2_000;

/** フォントと画像の読み込みを待つ上限の既定。 */
export const SNAPSHOT_TIMEOUT_MS = 10_000;

/** 読み込みを待つ上限を変える環境変数（ミリ秒、1以上の整数）。 */
export const SNAPSHOT_TIMEOUT_ENV = "BANGER2MOVIE_SNAPSHOT_TIMEOUT_MS";

/** setTimeout が扱える最大の待ち（これを超えるとすぐに時間切れになるため、ここで止める）。 */
const MAX_TIMER_MS = 2_147_483_647;

/** 読み込みを待つ上限。環境変数が1以上の整数でなければ既定の 10 秒にする。 */
export function snapshotTimeoutMs(env: NodeJS.ProcessEnv): number {
  const value = env[SNAPSHOT_TIMEOUT_ENV];
  if (value === undefined || !/^[0-9]+$/.test(value) || Number(value) < 1) return SNAPSHOT_TIMEOUT_MS;
  return Math.min(Number(value), MAX_TIMER_MS);
}

/** 描く前に、ストップの数が画像の名前に収まるかを確かめる。 */
export function checkStopCount(count: number): void {
  if (count > MAX_STOPS) throw new CliError("snapshot-failed", `ストップの数は ${count} です。ストップが ${MAX_STOPS} を超えています`);
}

/** ストップを描けなかったときの誤り。`stop` は1からの番号。 */
export function snapshotFailed(stop: number, reason: string): CliError {
  return new CliError("snapshot-failed", `ストップ ${stop} を描けませんでした: ${reason}`);
}

/**
 * 資料のページで、資料本体の `iframe#deck` だけを画面いっぱいに見せる CSS。
 * ヘッダーやプレーヤーの操作ボタンは visibility で隠す（iframe を DOM の中で動かすと資料本体が読み直されるため、動かさない）。
 */
export const FILL_VIEWPORT_CSS = `html, body { visibility: hidden !important; }
iframe#deck {
  visibility: visible !important; position: fixed !important; inset: 0 !important;
  width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important;
  margin: 0 !important; border: 0 !important; transform: none !important; z-index: 2147483647 !important;
}`;

/** 資料本体の中で評価した、1つのストップの用意の結果。 */
type StopResult = { ok: true } | { ok: false; reason: string };

/**
 * 資料本体の中で評価する関数（このパッケージは DOM の型を持たないため、ページの中の式は文字列で書く）。
 * ストップ `index`（0から）の最後の段階へ動かし、アニメーションが落ち着くまで（`goto` の完了と描画の更新2回、
 * 長くても `settleMs`）待ち、フォントと画面に入る画像の読み込みを `loadMs` まで待つ。
 */
const PREPARE_STOP = `async (index, settleMs, loadMs) => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(() => resolve("timeout"), ms));
  const message = (error) => (error instanceof Error ? error.message : String(error));
  const root = document.querySelector("bang-root");
  if (root === null || typeof root.goto !== "function") {
    return { ok: false, reason: "資料本体の bang-root にストップへ動かす goto がありません" };
  }
  const settleUntil = Date.now() + settleMs;
  try {
    await Promise.race([Promise.resolve(root.goto(index, "last")), sleep(settleMs)]);
  } catch (error) {
    return { ok: false, reason: "ストップへ動かせませんでした（" + message(error) + "）" };
  }
  const state = typeof root.getState === "function" ? root.getState() : undefined;
  if (state !== undefined && state !== null && state.stop !== index) {
    return { ok: false, reason: "資料本体がこのストップへ動きませんでした（今のストップ " + String(state.stop) + "）" };
  }
  const frames = new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await Promise.race([frames, sleep(Math.max(settleUntil - Date.now(), 0))]);

  const loadUntil = Date.now() + loadMs;
  // document.fonts.ready は文書の load（画像を含む）が終わるまで決まらないため使わず、読み込み中のフォントを数える。
  const pendingFonts = () => [...document.fonts].filter((font) => font.status === "loading");
  const pendingImages = () =>
    [...document.images].filter((image) => {
      if (image.complete || image.getClientRects().length === 0) return false;
      const rect = image.getBoundingClientRect();
      return rect.right >= 0 && rect.bottom >= 0 && rect.left <= innerWidth && rect.top <= innerHeight;
    });
  for (;;) {
    const fonts = pendingFonts();
    if (fonts.length > 0) {
      if (Date.now() >= loadUntil) {
        return { ok: false, reason: "フォントの読み込みが " + loadMs + " ミリ秒で終わりませんでした（" + fonts[0].family + "）" };
      }
      await sleep(Math.min(50, Math.max(loadUntil - Date.now(), 0)));
      continue;
    }
    const pending = pendingImages();
    if (pending.length === 0) return { ok: true };
    if (Date.now() >= loadUntil) {
      return { ok: false, reason: "画像の読み込みが " + loadMs + " ミリ秒で終わりませんでした（" + (pending[0].currentSrc || pending[0].src) + "）" };
    }
    await sleep(Math.min(50, Math.max(loadUntil - Date.now(), 0)));
  }
}`;

export interface DrawOptions {
  /** 描くストップの数（保存した資料本体から数えたもの）。 */
  count: number;
  /** 画像を書くフォルダ。 */
  dir: string;
  /** フォントと画像の読み込みを待つ上限（ミリ秒）。 */
  loadTimeoutMs: number;
}

/**
 * 資料本体 `frame` を、ストップごとに `dir/<3桁の番号>.png` に描く。
 * `frame` が資料のページの `iframe#deck` なら、`iframe#deck` を画面いっぱいに広げてから描く。
 * 手元の資料（`frame` がページそのもの）なら、1920x1080 の画面そのものを描く
 * （docs/adr/2026-12-02-fetch-local-deck-folder.md）。
 * 描けないストップがあれば `snapshot-failed` の誤りを投げる。
 */
export async function drawStops(page: Page, frame: Frame, options: DrawOptions): Promise<void> {
  if (options.count === 0) return;
  await page.setViewport({ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, deviceScaleFactor: 1 });
  if (frame !== page.mainFrame()) await fillViewportWithDeckFrame(page);
  for (let index = 0; index < options.count; index++) {
    let result: StopResult;
    try {
      result = (await frame.evaluate(`(${PREPARE_STOP})(${index}, ${SETTLE_TIMEOUT_MS}, ${options.loadTimeoutMs})`)) as StopResult;
    } catch (error) {
      throw snapshotFailed(index + 1, error instanceof Error ? error.message : String(error));
    }
    if (!result.ok) throw snapshotFailed(index + 1, result.reason);
    const png = await page.screenshot({
      type: "png",
      clip: { x: 0, y: 0, width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
    });
    await writeFile(join(options.dir, slideFileName(index)), png);
  }
}

/** 資料のページの `iframe#deck` を画面いっぱいに広げる。(0, 0, 1920, 1080) にならなければ `snapshot-failed`。 */
async function fillViewportWithDeckFrame(page: Page): Promise<void> {
  await page.addStyleTag({ content: FILL_VIEWPORT_CSS });
  const rect = (await page.evaluate(`(() => {
    const r = document.querySelector("iframe#deck").getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`)) as { x: number; y: number; width: number; height: number };
  if (rect.x !== 0 || rect.y !== 0 || rect.width !== SLIDE_WIDTH || rect.height !== SLIDE_HEIGHT) {
    throw snapshotFailed(1, `資料本体を ${SLIDE_WIDTH}x${SLIDE_HEIGHT} に広げられませんでした（${rect.width}x${rect.height}）`);
  }
}
