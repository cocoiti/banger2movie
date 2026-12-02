import type { Script } from "../script.js";

/**
 * YouTube の説明欄に使う文章（docs/spec/video.md の「説明欄の文章」）。
 */

export const DESCRIPTION_FILE = "description.txt";

/** 説明欄の文章。末尾は改行1つ。`credit` はエンジンのクレジットの文言（例 `VOICEVOX:ずんだもん`）。 */
export function descriptionText(source: Script["source"], credit: string): string {
  return [source.title, "", `元の資料: ${source.url}`, `作者: ${source.author}（@${source.user}）`, "", credit, ""].join("\n");
}
