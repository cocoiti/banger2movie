/**
 * YouTube に渡す動画の情報（docs/spec/upload.md の「アップロード」）。
 * 題名・説明の上限と使えない文字は YouTube Data API v3 の videos リソースの資料による。
 */

/** 題名の上限（Unicode のコードポイントの数）。 */
export const TITLE_MAX_CHARS = 100;
/** 説明の上限（UTF-8 のバイト数）。 */
export const DESCRIPTION_MAX_BYTES = 5000;
export const TITLE_TRUNCATED_PREFIX = "題名が 100 文字を超えるので切り詰めました: ";
export const DESCRIPTION_TRUNCATED_MESSAGE = "説明が 5000 バイトを超えるので切り詰めました";

/** YouTube の題名・説明に使えない `<`・`>` を全角の `＜`・`＞` に置き換える。 */
export function replaceAngleBrackets(text: string): string {
  return text.replace(/</g, "＜").replace(/>/g, "＞");
}

/** 題名。置き換えたあとに 100 文字を超えるときは、先頭の 99 文字に `…` を付ける。 */
export function youtubeTitle(title: string): { title: string; truncated: boolean } {
  const chars = [...replaceAngleBrackets(title)];
  if (chars.length <= TITLE_MAX_CHARS) return { title: chars.join(""), truncated: false };
  return { title: `${chars.slice(0, TITLE_MAX_CHARS - 1).join("")}…`, truncated: true };
}

/** 説明。置き換えたあとに UTF-8 で 5000 バイトを超えるときは、文字の途中で切らずに収まるところまで残す。 */
export function youtubeDescription(description: string): { description: string; truncated: boolean } {
  const replaced = replaceAngleBrackets(description);
  if (Buffer.byteLength(replaced, "utf8") <= DESCRIPTION_MAX_BYTES) return { description: replaced, truncated: false };
  let bytes = 0;
  let kept = "";
  for (const char of replaced) {
    const size = Buffer.byteLength(char, "utf8");
    if (bytes + size > DESCRIPTION_MAX_BYTES) break;
    bytes += size;
    kept += char;
  }
  return { description: kept, truncated: true };
}
