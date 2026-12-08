import { StopExitCode, type StopSignal } from "./stop.js";

/** CLI が外とやり取りする口。テストで差し替えられるよう、process を直接使わずにここを通す。 */
export interface Io {
  stdout(text: string): void;
  stderr(text: string): void;
  stdin: NodeJS.ReadableStream;
  stdinIsTTY: boolean;
  env: NodeJS.ProcessEnv;
  /**
   * プロセスが止めるシグナル（SIGINT・SIGTERM）を受けるたびに `listener` を呼ぶ。受けている間は、シグナルでプロセスが終わらない。
   * @returns 受けるのをやめる関数
   */
  onStopSignal(listener: (signal: StopSignal) => void): () => void;
}

export function processIo(): Io {
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    stdin: process.stdin,
    stdinIsTTY: process.stdin.isTTY === true,
    env: process.env,
    onStopSignal: (listener) => {
      const handlers = (Object.keys(StopExitCode) as StopSignal[]).map((signal) => {
        const handler = (): void => listener(signal);
        process.on(signal, handler);
        return { signal, handler };
      });
      return () => {
        for (const { signal, handler } of handlers) process.off(signal, handler);
      };
    },
  };
}
