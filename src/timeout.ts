/**
 * 環境変数で変えられる待ち（ミリ秒）の読み方。
 * docs/spec/snapshot.md の `BANGER2MOVIE_SNAPSHOT_TIMEOUT_MS` と docs/spec/tts.md の `BANGER2MOVIE_IRODORI_TIMEOUT_MS` が同じ読み方をする。
 */

/** setTimeout が扱える最大の待ち（これを超えるとすぐに時間切れになるため、ここで止める）。 */
export const MAX_TIMER_MS = 2_147_483_647;

/**
 * 待ちのミリ秒。`value` が数字だけ（`0`〜`9`）で 1 以上ならその値（先頭の `0` は許し、`MAX_TIMER_MS` を超える値は `MAX_TIMER_MS` にする）。
 * それ以外（未設定・空・`0`・負の数・小数・数字以外）は `fallback`。
 */
export function timeoutMsFrom(value: string | undefined, fallback: number): number {
  if (value === undefined || !/^[0-9]+$/.test(value) || Number(value) < 1) return fallback;
  return Math.min(Number(value), MAX_TIMER_MS);
}
