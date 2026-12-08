import { describe, expect, test } from "vitest";
import { retryMsPerSecond } from "./retry.js";

describe("retryMsPerSecond", () => {
  test("再試行の 1 秒に当たるミリ秒は正の整数のときだけ使い、ほかは 1000", () => {
    expect(retryMsPerSecond({}, "WAIT_MS")).toBe(1000);
    expect(retryMsPerSecond({ WAIT_MS: "1" }, "WAIT_MS")).toBe(1);
    for (const value of ["", "0", "-1", "1.5", "abc", "99999999999999999999"]) {
      expect(retryMsPerSecond({ WAIT_MS: value }, "WAIT_MS"), value).toBe(1000);
    }
  });

  test("名前の違う環境変数は読まない", () => {
    expect(retryMsPerSecond({ OTHER_MS: "1" }, "WAIT_MS")).toBe(1000);
  });
});
