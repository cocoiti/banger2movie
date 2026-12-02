import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** 単体テスト用の模した ffmpeg（sh のスクリプト）。 */

/** 最後の引数（出力のファイル）に `content` を書いて 0 で終わる本体。 */
export function writesLastArg(content = "video"): string {
  return `for a in "$@"; do last="$a"; done\nprintf '%s' '${content}' > "$last"\n`;
}

/** `dir` に実行できる `ffmpeg` を `body` の中身で作り、そのパスを返す。 */
export async function writeFakeFfmpeg(dir: string, body: string, name = "ffmpeg"): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, `#!/bin/sh\n${body}`);
  await chmod(path, 0o755);
  return path;
}
