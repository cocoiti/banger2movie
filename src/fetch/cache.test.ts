import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { commitSlides, hasAllSlides, parsePageInfo, readCachedLocalSource, readCachedSource } from "./cache.js";
import { formatPageJson, type PageInfo } from "./draft.js";

const INFO: PageInfo = {
  url: "https://banger.page/alice/talk/v/2",
  user: "alice",
  slug: "talk",
  version: 2,
  title: "題名",
  lang: "ja",
  author: "Alice",
  fetchedAt: "2026-12-02T00:00:00.000Z",
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-cache-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function writeSourceFiles(pageJson: string | undefined, deckHtml: string | undefined): Promise<void> {
  await mkdir(join(dir, "source"), { recursive: true });
  if (pageJson !== undefined) await writeFile(join(dir, "source", "page.json"), pageJson);
  if (deckHtml !== undefined) await writeFile(join(dir, "source", "deck.html"), deckHtml);
}

async function writeSlides(names: string[]): Promise<void> {
  await mkdir(join(dir, "slides"), { recursive: true });
  for (const name of names) await writeFile(join(dir, "slides", name), name);
}

describe("parsePageInfo", () => {
  test("fetch が書いた page.json を読む", () => {
    expect(parsePageInfo(formatPageJson(INFO))).toEqual(INFO);
  });

  test.each([
    ["JSON でない", "{"],
    ["配列", "[]"],
    ["null", "null"],
    ["version が文字列", JSON.stringify({ ...INFO, version: "2" })],
    ["version が 0", JSON.stringify({ ...INFO, version: 0 })],
    ["version が小数", JSON.stringify({ ...INFO, version: 1.5 })],
    ["lang がない", JSON.stringify({ ...INFO, lang: undefined })],
  ])("%s なら undefined", (_name, text) => {
    expect(parsePageInfo(text)).toBeUndefined();
  });
});

const LOCAL: PageInfo = {
  ...INFO,
  url: "local:/tmp/decks/talk",
  version: 0,
  local: true,
  contentHash: "a".repeat(64),
};

describe("parsePageInfo（手元の資料）", () => {
  test("local と contentHash を読む", () => {
    expect(parsePageInfo(formatPageJson(LOCAL))).toEqual(LOCAL);
  });

  test.each([
    ["local が true でなければ version 0 は読まない", { ...LOCAL, local: false }],
    ["local が文字列", { ...LOCAL, local: "true" }],
    ["contentHash がない", { ...LOCAL, contentHash: undefined }],
    ["version が 0 でない", { ...LOCAL, version: 1 }],
  ])("%s", (_name, value) => {
    expect(parsePageInfo(JSON.stringify(value))).toBeUndefined();
  });
});

describe("readCachedLocalSource", () => {
  test("手元の資料で contentHash が同じなら、page.json と deck.html を返す", async () => {
    await writeSourceFiles(formatPageJson(LOCAL), "<bang-root></bang-root>");
    expect(await readCachedLocalSource(dir, LOCAL.contentHash as string)).toEqual({ info: LOCAL, deckHtml: "<bang-root></bang-root>" });
  });

  test("contentHash が違う・資料の URL で取った source/ なら undefined", async () => {
    await writeSourceFiles(formatPageJson(LOCAL), "<bang-root></bang-root>");
    expect(await readCachedLocalSource(dir, "b".repeat(64))).toBeUndefined();
    await writeSourceFiles(formatPageJson(INFO), "<bang-root></bang-root>");
    expect(await readCachedLocalSource(dir, LOCAL.contentHash as string)).toBeUndefined();
  });

  test("資料の URL のキャッシュには、手元の資料の source/ を使わない", async () => {
    await writeSourceFiles(formatPageJson(LOCAL), "<bang-root></bang-root>");
    expect(await readCachedSource(dir, { user: "alice", slug: "talk", version: 0 })).toBeUndefined();
  });
});

describe("readCachedSource", () => {
  const ref = { user: "alice", slug: "talk", version: 2 };

  test("ユーザー名・スラッグ・版が同じなら、page.json と deck.html を返す", async () => {
    await writeSourceFiles(formatPageJson(INFO), "<bang-root></bang-root>");
    expect(await readCachedSource(dir, ref)).toEqual({ info: INFO, deckHtml: "<bang-root></bang-root>" });
  });

  test.each([
    ["版が違う", { ...ref, version: 1 }],
    ["スラッグが違う", { ...ref, slug: "other" }],
    ["ユーザー名の大文字と小文字が違う", { ...ref, user: "Alice" }],
  ])("%s なら undefined", async (_name, other) => {
    await writeSourceFiles(formatPageJson(INFO), "<bang-root></bang-root>");
    expect(await readCachedSource(dir, other)).toBeUndefined();
  });

  test("source/ がない・deck.html がない・page.json が壊れているなら undefined", async () => {
    expect(await readCachedSource(dir, ref)).toBeUndefined();
    await writeSourceFiles(formatPageJson(INFO), undefined);
    expect(await readCachedSource(dir, ref)).toBeUndefined();
    await writeSourceFiles("{", "<bang-root></bang-root>");
    expect(await readCachedSource(dir, ref)).toBeUndefined();
  });
});

describe("hasAllSlides", () => {
  test("001.png からストップの数までそろっていれば true", async () => {
    await writeSlides(["001.png", "002.png", "003.png"]);
    expect(await hasAllSlides(dir, 3)).toBe(true);
  });

  test("途中の番号が欠けている・slides/ がない・画像がフォルダなら false", async () => {
    expect(await hasAllSlides(dir, 1)).toBe(false);
    await writeSlides(["001.png", "003.png"]);
    expect(await hasAllSlides(dir, 3)).toBe(false);
    await mkdir(join(dir, "slides", "002.png"));
    expect(await hasAllSlides(dir, 3)).toBe(false);
  });
});

describe("commitSlides", () => {
  test("描いた画像を slides/ に移し、番号がストップの数より大きい前の画像を消し、ほかのファイルは残す", async () => {
    await writeSlides(["001.png", "002.png", "003.png", "004.png", "005.png", "000.png", "notes.txt", "1000.png"]);
    const tmp = await mkdtemp(join(dir, ".slides-"));
    for (const name of ["001.png", "002.png", "003.png"]) await writeFile(join(tmp, name), `new ${name}`);
    await commitSlides(dir, tmp, 3);
    expect((await readdir(join(dir, "slides"))).sort()).toEqual(["000.png", "001.png", "002.png", "003.png", "1000.png", "notes.txt"]);
    expect(await readFile(join(dir, "slides", "002.png"), "utf8")).toBe("new 002.png");
    expect((await readdir(dir)).sort()).toEqual(["slides"]);
  });

  test("slides/ がなければ作る", async () => {
    const tmp = await mkdtemp(join(dir, ".slides-"));
    await writeFile(join(tmp, "001.png"), "png");
    await commitSlides(dir, tmp, 1);
    expect(await readdir(join(dir, "slides"))).toEqual(["001.png"]);
  });
});
