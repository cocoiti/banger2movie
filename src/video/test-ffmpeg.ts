import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { vi } from "vitest";

/** 単体テスト用の模した ffmpeg（sh のスクリプト）。 */

/** `vi.waitFor` の待ち。既定の 1 秒だと、手元の負荷でシェルの起動が間に合わず落ちる。`testTimeout`（vitest.config.ts）より短くする。 */
export const WAIT = { timeout: 10_000, interval: 20 };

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

/** 自分の pid を `pidFile` に書いてから、止められるまで待ち続ける本体。 */
export function writesPidAndWaits(pidFile: string): string {
  return `echo $$ > '${pidFile}'\nexec sleep 60\n`;
}

/** `pidFile` に pid が書かれるまで待って、その pid を返す。 */
export function waitForPid(pidFile: string): Promise<number> {
  return vi.waitFor(() => readPid(pidFile), WAIT);
}

/** `pidFile` に書かれた pid。まだ書かれていなければ誤りを投げる（`waitForPid` が待つ）。 */
export async function readPid(pidFile: string): Promise<number> {
  const pid = Number((await readFile(pidFile, "utf8")).trim());
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(`pid がまだ書かれていません: ${pidFile}`);
  return pid;
}

/** `pid` のプロセスが生きているか。 */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
