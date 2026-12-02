import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deckHtml } from "./banger.js";

/** 手元の資料のフォルダ（index.html を持ち、ランタイムを外から読まない）を作る。 */

export type Rgb = readonly [number, number, number];

export const LOCAL_COLORS: readonly Rgb[] = [
  [200, 30, 30],
  [30, 160, 60],
  [30, 60, 210],
];

/** ストップごとに背景色の違う資料本体の HTML。`title` を渡すと `<title>` を差し替える。 */
export function localDeckHtml(colors: readonly Rgb[] = LOCAL_COLORS, title?: string): string {
  const frames = colors
    .map((c, i) => `<bang-frame id="f${i}" style="background:rgb(${c.join(",")})"><p>本文${i + 1}</p></bang-frame>`)
    .join("\n");
  const stops = colors.map((_, i) => `<bang-stop frame="f${i}"></bang-stop>`).join("");
  const html = deckHtml(`${frames}\n<bang-path>${stops}</bang-path>`);
  return title === undefined ? html : html.replace("<title>deck</title>", `<title>${title}</title>`);
}

/** `dir` に資料のフォルダを作って、そのパスを返す。 */
export async function writeLocalDeck(dir: string, options: { colors?: readonly Rgb[]; title?: string; slug?: string } = {}): Promise<string> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "index.html"), localDeckHtml(options.colors, options.title));
  if (options.slug !== undefined) {
    await mkdir(join(dir, ".banger"), { recursive: true });
    await writeFile(join(dir, ".banger", "deck.json"), JSON.stringify({ slug: options.slug }));
  }
  return dir;
}
