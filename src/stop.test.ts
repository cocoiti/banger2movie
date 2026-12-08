import { describe, expect, test } from "vitest";
import { isStopExitCode, StopExitCode, untilStopped } from "./stop.js";

describe("StopExitCode・isStopExitCode", () => {
  test("SIGINT は 130、SIGTERM は 143 で、ほかの終了コードは止められたものとみなさない", () => {
    expect(StopExitCode).toEqual({ SIGINT: 130, SIGTERM: 143 });
    expect([130, 143].map(isStopExitCode)).toEqual([true, true]);
    expect([0, 1, 2, 3, 128, 137].map(isStopExitCode)).toEqual([false, false, false, false, false, false]);
  });
});

describe("untilStopped", () => {
  const reason = new Error("stopped");

  test("signal がなければ promise をそのまま返す", async () => {
    const promise = Promise.resolve(1);
    expect(untilStopped(promise, undefined)).toBe(promise);
  });

  test("中止にならなければ promise の結果（成功・失敗）を返す", async () => {
    const stop = new AbortController();
    expect(await untilStopped(Promise.resolve("done"), stop.signal)).toBe("done");
    await expect(untilStopped(Promise.reject(new Error("failed")), stop.signal)).rejects.toThrow("failed");
  });

  test("終わらない promise を待つ間に中止になったら、中止の理由で失敗する", async () => {
    const stop = new AbortController();
    const waiting = untilStopped(new Promise<never>(() => {}), stop.signal);
    stop.abort(reason);
    await expect(waiting).rejects.toBe(reason);
  });

  test("もう中止になっていたら、promise を待たずに中止の理由で失敗する", async () => {
    const stop = new AbortController();
    stop.abort(reason);
    await expect(untilStopped(new Promise<never>(() => {}), stop.signal)).rejects.toBe(reason);
    await expect(untilStopped(Promise.resolve("done"), stop.signal)).rejects.toBe(reason);
  });

  test("promise が先に終わったら、あとで中止になっても結果は変わらない", async () => {
    const stop = new AbortController();
    const done = untilStopped(Promise.resolve("done"), stop.signal);
    expect(await done).toBe("done");
    stop.abort(reason);
    expect(await done).toBe("done");
  });
});
