import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import { confirm, CONFIRMATION_DECLINED_MESSAGE, CONFIRMATION_REQUIRED_MESSAGE } from "./confirm.js";
import { CliError } from "./errors.js";
import type { Io } from "./io.js";

function fakeIo(input: string | undefined, stdinIsTTY: boolean) {
  const stdin = new PassThrough();
  if (input !== undefined) stdin.end(input);
  let stderr = "";
  const io: Io = {
    stdout: () => {
      throw new Error("確認は標準出力に書かない");
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin,
    stdinIsTTY,
    onStopSignal: () => () => {},
    env: {},
  };
  return { io, stderr: () => stderr };
}

async function catchCliError(promise: Promise<unknown>): Promise<CliError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("CliError が投げられませんでした");
}

describe("confirm", () => {
  test("--yes があれば尋ねずに進む", async () => {
    const { io, stderr } = fakeIo(undefined, false);
    await expect(confirm("進めますか?", { io, json: true, yes: true })).resolves.toBeUndefined();
    expect(stderr()).toBe("");
  });

  test("--json で --yes がなければ尋ねずに終了コード 3、confirmation-required", async () => {
    const { io, stderr } = fakeIo("y\n", true);
    const error = await catchCliError(confirm("進めますか?", { io, json: true, yes: false }));
    expect(error.exitCode).toBe(3);
    expect(error.code).toBe("confirmation-required");
    expect(error.message).toBe(CONFIRMATION_REQUIRED_MESSAGE);
    expect(stderr()).toBe("");
  });

  test("標準入力が TTY でなければ尋ねずに終了コード 3", async () => {
    const { io, stderr } = fakeIo("y\n", false);
    const error = await catchCliError(confirm("進めますか?", { io, json: false, yes: false }));
    expect(error.exitCode).toBe(3);
    expect(error.code).toBe("confirmation-required");
    expect(stderr()).toBe("");
  });

  test.each(["y\n", "yes\n", "  YES  \n", "Y"])("%j と答えたら進む", async (answer) => {
    const { io, stderr } = fakeIo(answer, true);
    await expect(confirm("進めますか?", { io, json: false, yes: false })).resolves.toBeUndefined();
    expect(stderr()).toBe("進めますか? [y/N] ");
  });

  test.each(["n\n", "\n", "no\n", "yess\n", ""])("%j と答えたら終了コード 1、中止しました", async (answer) => {
    const { io } = fakeIo(answer, true);
    const error = await catchCliError(confirm("進めますか?", { io, json: false, yes: false }));
    expect(error.exitCode).toBe(1);
    expect(error.code).toBe("confirmation-declined");
    expect(error.message).toBe(CONFIRMATION_DECLINED_MESSAGE);
  });
});
