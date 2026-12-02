import { describe, expect, test } from "vitest";
import { replaceAngleBrackets, youtubeDescription, youtubeTitle } from "./metadata.js";

describe("replaceAngleBrackets", () => {
  test("< と > を全角に置き換え、ほかは変えない", () => {
    expect(replaceAngleBrackets("a<b>c<<")).toBe("a＜b＞c＜＜");
  });
});

describe("youtubeTitle", () => {
  test("100 文字までは切り詰めない", () => {
    const title = "あ".repeat(100);
    expect(youtubeTitle(title)).toEqual({ title, truncated: false });
    expect(youtubeTitle("")).toEqual({ title: "", truncated: false });
  });

  test("101 文字以上は先頭の 99 文字に … を付ける", () => {
    const { title, truncated } = youtubeTitle("い".repeat(101));
    expect(truncated).toBe(true);
    expect(title).toBe(`${"い".repeat(99)}…`);
  });

  test("文字数はコードポイントで数え、サロゲートペアを途中で切らない", () => {
    const { title, truncated } = youtubeTitle("😀".repeat(120));
    expect(truncated).toBe(true);
    expect([...title]).toHaveLength(100);
    expect(title).toBe(`${"😀".repeat(99)}…`);
  });

  test("置き換えたあとで数える", () => {
    expect(youtubeTitle(`<${"a".repeat(99)}`)).toEqual({ title: `＜${"a".repeat(99)}`, truncated: false });
  });
});

describe("youtubeDescription", () => {
  test("5000 バイトちょうどは切り詰めない", () => {
    const description = "a".repeat(5000);
    expect(youtubeDescription(description)).toEqual({ description, truncated: false });
  });

  test("5000 バイトを超えると、文字の途中で切らずに 5000 バイト以下の先頭の部分を残す", () => {
    const text = "あ".repeat(2000); // 6000 バイト
    const { description, truncated } = youtubeDescription(text);
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(description)).toBe(4998);
    expect(text.startsWith(description)).toBe(true);
  });

  test("置き換えで 1 バイトの < が 3 バイトの ＜ になり、上限を超えれば切り詰める", () => {
    const { description, truncated } = youtubeDescription(`${"a".repeat(4998)}<`);
    expect(truncated).toBe(true);
    expect(description).toBe("a".repeat(4998));
  });
});
