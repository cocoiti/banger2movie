import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { CliError, ExitCode } from "./errors.js";

/** `script.yaml` のファイル名（作業フォルダを渡したときに使う）。 */
export const SCRIPT_FILE = "script.yaml";

export interface ResolvedTarget {
  /** 使う `script.yaml` の絶対パス。 */
  scriptPath: string;
  /** 作業フォルダ（`script.yaml` のあるフォルダ）の絶対パス。 */
  workDir: string;
}

/**
 * 対象の指定 `<target>`（docs/spec/cli.md の「用語」）を解決する。
 * validate・generate・render・upload が同じ決まりで使う。
 * ディレクトリならその中の `script.yaml`、ファイルならそのファイルを使う。
 * 見つからなければ終了コード 2、`target-not-found` の誤りを投げる。
 * @param target 渡されたパス（相対なら `cwd` から）
 */
export async function resolveTarget(target: string, cwd: string = process.cwd()): Promise<ResolvedTarget> {
  const absolute = resolve(cwd, target);
  const kind = await pathKind(absolute);
  if (kind === "file") return { scriptPath: absolute, workDir: dirname(absolute) };
  if (kind === "directory") {
    const scriptPath = join(absolute, SCRIPT_FILE);
    if ((await pathKind(scriptPath)) === "file") return { scriptPath, workDir: absolute };
    throw targetNotFound(`${SCRIPT_FILE} がありません: ${target}`);
  }
  throw targetNotFound(`対象が見つかりません: ${target}`);
}

function targetNotFound(message: string): CliError {
  return new CliError("target-not-found", message, ExitCode.usage);
}

async function pathKind(path: string): Promise<"file" | "directory" | "other" | undefined> {
  try {
    const stats = await stat(path);
    if (stats.isFile()) return "file";
    if (stats.isDirectory()) return "directory";
    return "other";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}
