import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { CliError, ExitCode } from "../errors.js";

/** ブラウザの場所を指定する環境変数（docs/spec/snapshot.md）。 */
export const CHROME_PATH_ENV = "CHROME_PATH";

/** `PATH` から探す名前（この順）。 */
export const CHROME_COMMANDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"] as const;

export const MACOS_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** 見つからないときに標準エラーに出す入れ方。 */
export const CHROME_INSTALL_HINTS = [
  "macOS: Google Chrome を入れてください",
  "Ubuntu: https://www.google.com/chrome/ から Google Chrome の .deb を落として、sudo apt install ./<落とした .deb> で入れてください",
  "CHROME_PATH で場所を指定できます",
] as const;

/** 見つかったブラウザを起動できないときに標準エラーに出す案内。 */
export const CHROME_LAUNCH_HINTS = [
  "CHROME_PATH で別の Chrome を指定できます",
  "root やコンテナなど、サンドボックスが使えない環境では起動できないことがあります",
  "Ubuntu: snap 版の Chromium は起動できないことがあります。https://www.google.com/chrome/ から Google Chrome の .deb を入れてください",
] as const;

/** ブラウザの案内を添える誤りの `error.code`。案内は `--json` のときも標準エラーに出す（src/commands/fetch.ts）。 */
export const BROWSER_NOT_FOUND = "browser-not-found";
export const BROWSER_FAILED = "browser-failed";

export interface ChromeSearch {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  /** 実行できるファイルか。テストで差し替える。 */
  isExecutable?: (path: string) => Promise<boolean>;
}

/**
 * システムの Chrome か Chromium を探す（docs/spec/snapshot.md の「振る舞い」）。
 * 見つからなければ終了コード 1、`browser-not-found` の誤りを投げる。
 */
export async function findChrome(search: ChromeSearch): Promise<string> {
  const { env, platform } = search;
  const isExecutable = search.isExecutable ?? isExecutableFile;
  const explicit = env[CHROME_PATH_ENV];
  if (explicit !== undefined && explicit !== "") {
    if (await isExecutable(explicit)) return explicit;
    throw browserNotFound(`${CHROME_PATH_ENV} のパスは実行できるファイルではありません: ${explicit}`);
  }
  const dirs = (env.PATH ?? "").split(delimiter).filter((dir) => dir !== "");
  for (const command of CHROME_COMMANDS) {
    for (const dir of dirs) {
      const candidate = join(dir, command);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  if (platform === "darwin" && (await isExecutable(MACOS_CHROME))) return MACOS_CHROME;
  throw browserNotFound("Chrome か Chromium が見つかりません");
}

function browserNotFound(reason: string): CliError {
  return new CliError(BROWSER_NOT_FOUND, [reason, ...CHROME_INSTALL_HINTS].join("\n"), ExitCode.failure);
}

/** 見つかったブラウザを起動できなかったときの誤り。終了コード 1、`browser-failed`。案内を添える。 */
export function browserFailed(chromePath: string, reason: string): CliError {
  const head = `ブラウザを起動できませんでした（${chromePath}）: ${reason}`;
  return new CliError(BROWSER_FAILED, [head, ...CHROME_LAUNCH_HINTS].join("\n"), ExitCode.failure);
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
