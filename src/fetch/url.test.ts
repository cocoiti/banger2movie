import { describe, expect, test } from "vitest";
import { UsageError } from "../errors.js";
import { canonicalUrl, connectOrigin, deckUrl, pageUrl, parseDeckUrl } from "./url.js";

describe("parseDeckUrl", () => {
  test.each([
    ["https://banger.page/alice/talk", { user: "alice", slug: "talk", version: undefined }],
    ["https://banger.page/alice/talk/", { user: "alice", slug: "talk", version: undefined }],
    ["https://banger.page/alice/talk?x=1#stop=3", { user: "alice", slug: "talk", version: undefined }],
    ["https://banger.page/alice/talk/v/2", { user: "alice", slug: "talk", version: 2 }],
    ["https://banger.page/alice/talk/v/12/", { user: "alice", slug: "talk", version: 12 }],
    ["https://banger.page/Alice/My-Talk", { user: "Alice", slug: "My-Talk", version: undefined }],
    ["https://banger.page:443/alice/talk", { user: "alice", slug: "talk", version: undefined }],
  ])("%s を受け付ける", (input, expected) => {
    expect(parseDeckUrl(input)).toEqual(expected);
  });

  test.each([
    "https://example.com/a/b",
    "http://banger.page/a/b",
    "https://banger.page/a",
    "https://banger.page/tags",
    "https://banger.page/",
    "https://banger.page/a/b/c",
    "https://banger.page/a/b/v",
    "https://banger.page/a/b/v/0",
    "https://banger.page/a/b/v/abc",
    "https://banger.page/a/b/v/01",
    "https://banger.page/a/b/v/-1",
    "https://banger.page/a/b/x/2",
    "https://banger.page/a//b",
    "https://banger.page:8443/a/b",
    "https://u:p@banger.page/a/b",
    "https://www.banger.page/a/b",
    "banger.page/a/b",
    "",
  ])("%s は unsupported-url（終了コード 2）", (input) => {
    let error: unknown;
    try {
      parseDeckUrl(input);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(UsageError);
    expect((error as UsageError).code).toBe("unsupported-url");
    expect((error as UsageError).exitCode).toBe(2);
  });
});

describe("URL を組み立てる", () => {
  test("正規の URL は https://banger.page の版付きの形", () => {
    expect(canonicalUrl({ user: "alice", slug: "talk", version: 2 })).toBe("https://banger.page/alice/talk/v/2");
  });

  test.each([
    ["https://banger.page/alice/talk/?x=1#stop=3", "https://banger.page/alice/talk"],
    ["https://banger.page/Alice/talk/v/2/", "https://banger.page/Alice/talk/v/2"],
  ])("%s を読み直した資料の URL は、末尾の /・クエリ・# を除いた %s", (input, expected) => {
    expect(deckUrl(parseDeckUrl(input))).toBe(expected);
  });

  test("開く先は BANGER2MOVIE_BANGER_ORIGIN の origin に替わる", () => {
    const env = { BANGER2MOVIE_BANGER_ORIGIN: "http://127.0.0.1:3100/ignored" };
    expect(pageUrl({ user: "alice", slug: "talk", version: 1 }, env)).toBe("http://127.0.0.1:3100/alice/talk/v/1");
    expect(pageUrl({ user: "alice", slug: "talk", version: undefined }, {})).toBe("https://banger.page/alice/talk");
  });

  test("言語を渡すと ?lang= を付け、値はクエリの形に符号化する", () => {
    expect(pageUrl({ user: "alice", slug: "talk", version: 2 }, {}, "en")).toBe("https://banger.page/alice/talk/v/2?lang=en");
    expect(pageUrl({ user: "alice", slug: "talk", version: 2 }, {}, "a&b=#")).toBe("https://banger.page/alice/talk/v/2?lang=a%26b%3D%23");
  });

  test("BANGER2MOVIE_BANGER_ORIGIN が空なら banger.page、URL でなければ使い方の誤り", () => {
    expect(connectOrigin({ BANGER2MOVIE_BANGER_ORIGIN: "" })).toBe("https://banger.page");
    expect(() => connectOrigin({ BANGER2MOVIE_BANGER_ORIGIN: "nope" })).toThrow(UsageError);
  });
});
