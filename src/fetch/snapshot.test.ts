import { describe, expect, test } from "vitest";
import { checkStopCount, MAX_STOPS, snapshotFailed, snapshotTimeoutMs, SNAPSHOT_TIMEOUT_ENV, SNAPSHOT_TIMEOUT_MS } from "./snapshot.js";

describe("snapshotTimeoutMs", () => {
  test("環境変数がなければ 10 秒", () => {
    expect(snapshotTimeoutMs({})).toBe(SNAPSHOT_TIMEOUT_MS);
    expect(SNAPSHOT_TIMEOUT_MS).toBe(10_000);
  });

  test("1以上の整数ならその値を使う", () => {
    expect(snapshotTimeoutMs({ [SNAPSHOT_TIMEOUT_ENV]: "1" })).toBe(1);
    expect(snapshotTimeoutMs({ [SNAPSHOT_TIMEOUT_ENV]: "250" })).toBe(250);
    expect(snapshotTimeoutMs({ [SNAPSHOT_TIMEOUT_ENV]: "0250" })).toBe(250);
  });

  test.each(["", "0", "-1", "1.5", "abc", " 250", "1e3", "Infinity"])("%j は無視して 10 秒", (value) => {
    expect(snapshotTimeoutMs({ [SNAPSHOT_TIMEOUT_ENV]: value })).toBe(SNAPSHOT_TIMEOUT_MS);
  });

  test("タイマーが扱えない大きな値は、扱える最大の待ちにする", () => {
    expect(snapshotTimeoutMs({ [SNAPSHOT_TIMEOUT_ENV]: "99999999999999999999" })).toBe(2_147_483_647);
  });
});

describe("checkStopCount", () => {
  test("999 までは描ける", () => {
    expect(() => checkStopCount(0)).not.toThrow();
    expect(() => checkStopCount(MAX_STOPS)).not.toThrow();
  });

  test("999 を超えると snapshot-failed で、メッセージは「ストップが 999 を超えています」で終わる", () => {
    expect(() => checkStopCount(1000)).toThrow(
      expect.objectContaining({ code: "snapshot-failed", message: expect.stringMatching(/ストップが 999 を超えています$/) }),
    );
  });
});

describe("snapshotFailed", () => {
  test("ストップの番号と理由を書いた snapshot-failed の誤り（終了コード 1）", () => {
    const error = snapshotFailed(2, "画像の読み込みが 10000 ミリ秒で終わりませんでした");
    expect(error.code).toBe("snapshot-failed");
    expect(error.exitCode).toBe(1);
    expect(error.message).toBe("ストップ 2 を描けませんでした: 画像の読み込みが 10000 ミリ秒で終わりませんでした");
  });
});
