import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import type { Io } from "./io.js";
import { Output } from "./output.js";

function capture() {
  const written = { stdout: "", stderr: "" };
  const io: Io = {
    stdout: (text) => {
      written.stdout += text;
    },
    stderr: (text) => {
      written.stderr += text;
    },
    stdin: new PassThrough(),
    stdinIsTTY: false,
    onStopSignal: () => () => {},
    env: {},
  };
  return { io, written };
}

describe("Output", () => {
  test("--json でないときは結果を標準出力、知らせを標準エラーに出し、JSON は出さない", () => {
    const { io, written } = capture();
    const out = new Output(io, false);
    out.result("alice");
    out.info("書きました");
    out.success({ a: 1 });
    out.failure("x", "y");
    expect(written).toEqual({ stdout: "alice\n", stderr: "書きました\n" });
  });

  test("--json のときは標準出力に JSON だけを出す", () => {
    const { io, written } = capture();
    const out = new Output(io, true);
    out.result("alice");
    out.info("書きました");
    out.success({ key: "username" });
    expect(written).toEqual({ stdout: '{"ok":true,"key":"username"}\n', stderr: "" });
  });

  test("注意は --json でも標準エラーに出し、warnings に加える", () => {
    const { io, written } = capture();
    const out = new Output(io, true);
    out.warn("他人の資料かもしれません");
    out.failure("x", "y");
    expect(written.stderr).toBe("他人の資料かもしれません\n");
    expect(JSON.parse(written.stdout)).toEqual({
      ok: false,
      error: { code: "x", message: "y" },
      warnings: ["他人の資料かもしれません"],
    });
  });

  test("失敗の JSON には error のあとに中身を加えられる", () => {
    const { io, written } = capture();
    const out = new Output(io, true);
    out.failure("invalid-script", "1 件の誤りがあります", { errors: [{ path: "$", message: "m" }], missingNarration: [] });
    expect(written.stdout).toBe(
      `${JSON.stringify({
        ok: false,
        error: { code: "invalid-script", message: "1 件の誤りがあります" },
        errors: [{ path: "$", message: "m" }],
        missingNarration: [],
      })}\n`,
    );
  });
});
