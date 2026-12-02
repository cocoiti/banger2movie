import { createInterface } from "node:readline";
import { CliError, ExitCode } from "./errors.js";
import type { Io } from "./io.js";

export interface ConfirmOptions {
  io: Io;
  json: boolean;
  yes: boolean;
}

export const CONFIRMATION_REQUIRED_MESSAGE =
  "確認が要りますが端末がありません。--yes を付けて実行し直してください";
export const CONFIRMATION_DECLINED_MESSAGE = "中止しました";

/**
 * 人に `[y/N]` で確かめる（docs/spec/cli.md の「確認」）。
 * 進んでよければそのまま返り、そうでなければ CliError を投げる。
 */
export async function confirm(question: string, options: ConfirmOptions): Promise<void> {
  const { io, json, yes } = options;
  if (yes) return;
  if (json || !io.stdinIsTTY) {
    throw new CliError("confirmation-required", CONFIRMATION_REQUIRED_MESSAGE, ExitCode.needsHuman);
  }
  io.stderr(`${question} [y/N] `);
  const answer = (await readLine(io.stdin)) ?? "";
  const normalized = answer.trim().toLowerCase();
  if (normalized === "y" || normalized === "yes") return;
  throw new CliError("confirmation-declined", CONFIRMATION_DECLINED_MESSAGE, ExitCode.failure);
}

/** 1行読む。入力が行の前に終われば undefined を返す。 */
function readLine(input: NodeJS.ReadableStream): Promise<string | undefined> {
  return new Promise((resolve) => {
    const rl = createInterface({ input, terminal: false });
    let settled = false;
    rl.once("line", (line) => {
      settled = true;
      rl.close();
      resolve(line);
    });
    rl.once("close", () => {
      if (!settled) resolve(undefined);
    });
  });
}
