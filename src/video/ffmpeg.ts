import { spawn } from "node:child_process";
import { access, constants, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { CliError, ExitCode } from "../errors.js";

/**
 * ffmpeg を探して実行する（docs/spec/video.md の「ffmpeg」）。
 */

export const FFMPEG_PATH_ENV = "FFMPEG_PATH";
/** ffmpeg の入れ方（見つからないときに出す）。 */
export const FFMPEG_INSTALL_HINT = "macOS: brew install ffmpeg、Ubuntu: sudo apt install ffmpeg";
/** `ffmpeg-failed` の `error.message` に入れる、ffmpeg の標準エラーの末尾の行の数。 */
export const FFMPEG_ERROR_LINES = 10;
/** 標準エラーを覚えておく大きさの上限（末尾だけを残す）。 */
const STDERR_LIMIT = 64 * 1024;

/**
 * 使う ffmpeg のパス。`FFMPEG_PATH` が空でなければそのパス、なければ `PATH` の `ffmpeg`。
 * 確かめるのはファイルの有無と実行の権限だけで、ffmpeg は実行しない。
 * 見つからなければ `ffmpeg-not-found` を投げる。
 */
export async function resolveFfmpeg(env: NodeJS.ProcessEnv): Promise<string> {
  const fromEnv = env[FFMPEG_PATH_ENV];
  if (fromEnv !== undefined && fromEnv !== "") {
    if (await isExecutableFile(fromEnv)) return fromEnv;
    throw ffmpegNotFound(`${FFMPEG_PATH_ENV} の ffmpeg がないか、実行できません（${fromEnv}）`);
  }
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    // 空の項目（カレントディレクトリの意味になる）は見ない。
    if (dir === "") continue;
    const candidate = join(dir, "ffmpeg");
    if (await isExecutableFile(candidate)) return candidate;
  }
  throw ffmpegNotFound("PATH に ffmpeg が見つかりません");
}

async function isExecutableFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function ffmpegNotFound(reason: string): CliError {
  return new CliError(
    "ffmpeg-not-found",
    `${reason}。ffmpeg を入れてから、もう一度実行してください（${FFMPEG_INSTALL_HINT}）`,
    ExitCode.failure,
  );
}

/**
 * ffmpeg を実行する。0 以外の終了コードで終わったら、標準エラーの末尾の行を入れた `ffmpeg-failed` を投げる。
 * `signal` が中止になったら、ffmpeg を止め（もう中止なら起動しない）、プロセスが終わってから中止の理由で失敗する。
 */
export function runFfmpeg(ffmpeg: string, args: readonly string[], options: { cwd?: string; signal?: AbortSignal } = {}): Promise<void> {
  const { signal } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason);
      return;
    }
    const child = spawn(ffmpeg, args, { cwd: options.cwd, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_LIMIT);
    });
    // 書きかけは呼び出し側が消すので、ffmpeg に片付けさせず SIGKILL で止める（SIGTERM を捕まえる ffmpeg を待ち続けない）。
    const onAbort = (): void => void child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (error) => {
      signal?.removeEventListener("abort", onAbort);
      reject(new CliError("ffmpeg-failed", `ffmpeg を実行できませんでした（${ffmpeg}）: ${error.message}`, ExitCode.failure));
    });
    // 止めたときは exit で終える。close は、ffmpeg の子孫が標準エラーを持ったままだと来ない。
    child.on("exit", () => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted === true) reject(signal.reason);
    });
    child.on("close", (code, killedBy) => {
      if (code === 0) {
        resolve();
        return;
      }
      const status = code === null ? `シグナル ${killedBy ?? "不明"}` : `終了コード ${code}`;
      const tail = lastLines(stderr, FFMPEG_ERROR_LINES);
      const message = `ffmpeg が失敗しました（${status}）`;
      reject(new CliError("ffmpeg-failed", tail.length > 0 ? `${message}:\n${tail.join("\n")}` : message, ExitCode.failure));
    });
  });
}

/** 空でない末尾の `count` 行（ffmpeg の進み具合の `\r` も行の区切りとみなす）。 */
export function lastLines(text: string, count: number): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim() !== "")
    .slice(-count);
}
