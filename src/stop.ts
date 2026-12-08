/**
 * シグナルで止められたときの中止（docs/spec/cli.md の「シグナルで止められたとき」）。
 */

/** コマンドを止めるシグナルと、そのときの終了コード（128 ＋ シグナルの番号）。 */
export const StopExitCode = {
  SIGINT: 130,
  SIGTERM: 143,
} as const;

export type StopSignal = keyof typeof StopExitCode;

/** 終了コードが、シグナルで止められたときのものか。 */
export function isStopExitCode(code: number): boolean {
  return Object.values<number>(StopExitCode).includes(code);
}

/**
 * `promise` の結果を待つ。先に `signal` が中止になったら、`promise` を待つのをやめて中止の理由で失敗する
 * （`promise` の処理そのものは止めない。あとで失敗しても、捕まえられない拒否にはならない）。
 */
export function untilStopped<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
