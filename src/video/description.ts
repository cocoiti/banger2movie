import { LOCAL_URL_PREFIX } from "../fetch/local.js";
import type { Script } from "../script.js";

/**
 * YouTube の説明欄に使う文章（docs/spec/video.md の「説明欄の文章」）。
 */

export const DESCRIPTION_FILE = "description.txt";

/**
 * 説明欄の文章。末尾は改行1つ。`credit` はエンジンのクレジットの文言（例 `VOICEVOX:ずんだもん`）。
 * `source.url` が `local:` で始まる（手元の資料）ときは、手元のパスを外に出さないよう `元の資料:` の行を書かない。
 */
export function descriptionText(source: Script["source"], credit: string): string {
  const sourceLine = source.url.startsWith(LOCAL_URL_PREFIX) ? [] : [`元の資料: ${source.url}`];
  return [source.title, "", ...sourceLine, `作者: ${source.author}（@${source.user}）`, "", credit, ""].join("\n");
}
