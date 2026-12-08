/**
 * 再試行の待ちの「1 秒に当たるミリ秒」（docs/spec/tts.md の「再試行」「誤りと再試行」）。テストで待ちを短くするための口。
 */

export const DEFAULT_MS_PER_SECOND = 1000;

/**
 * 「1 秒に当たるミリ秒」。環境変数 `name` が正の整数ならそれ、なければ（正の整数でない値も）1000。
 * @param name エンジンごとの環境変数の名前（例 `BANGER2MOVIE_GEMINI_RETRY_WAIT_MS`）
 */
export function retryMsPerSecond(env: NodeJS.ProcessEnv, name: string): number {
  const value = env[name];
  if (value === undefined || !/^\d+$/.test(value)) return DEFAULT_MS_PER_SECOND;
  const ms = Number(value);
  return Number.isSafeInteger(ms) && ms > 0 ? ms : DEFAULT_MS_PER_SECOND;
}
