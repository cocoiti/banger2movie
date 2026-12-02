/** 終了コード（docs/spec/cli.md の「終了コード」）。 */
export const ExitCode = {
  ok: 0,
  failure: 1,
  usage: 2,
  needsHuman: 3,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/**
 * コマンドを失敗で終えるための誤り。`code` は `--json` の `error.code` になる。
 */
export class CliError extends Error {
  readonly code: string;
  readonly exitCode: ExitCodeValue;

  constructor(code: string, message: string, exitCode: ExitCodeValue = ExitCode.failure) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

/** 使い方の誤り（終了コード 2）。標準エラーには使い方も出す。 */
export class UsageError extends CliError {
  constructor(message: string, code = "usage-error") {
    super(code, message, ExitCode.usage);
    this.name = "UsageError";
  }
}

export function notImplemented(commandName: string): CliError {
  return new CliError("not-implemented", `${commandName} はまだ実装されていません`, ExitCode.failure);
}
