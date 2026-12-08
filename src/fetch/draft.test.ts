import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { validateScript } from "../script.js";
import { draftVoice, formatDraftScript, formatPageJson, slideImagePath, writeSource, type DraftVoice, type PageInfo } from "./draft.js";

const INFO: PageInfo = {
  url: "https://banger.page/alice/talk/v/2",
  user: "alice",
  slug: "talk",
  version: 2,
  title: "題名: コロン入り",
  lang: "ja",
  author: "Alice",
  fetchedAt: "2026-12-02T00:00:00.000Z",
};

const STOPS = [
  { text: "一行目\n二行目", notes: "", overview: false },
  { text: "B", notes: "ノート1\nノート2", overview: false },
  { text: "", notes: "", overview: true },
];

describe("formatPageJson", () => {
  test("キーを SPEC の順に、インデント 2、末尾に改行で書く", () => {
    const shuffled = { ...INFO, fetchedAt: INFO.fetchedAt, author: INFO.author, url: INFO.url } as PageInfo;
    const text = formatPageJson(shuffled);
    expect(Object.keys(JSON.parse(text))).toEqual(["url", "user", "slug", "version", "title", "lang", "author", "fetchedAt"]);
    expect(text).toMatch(/^\{\n {2}"url"/);
    expect(text.endsWith("}\n")).toBe(true);
  });
});

const LOCAL: PageInfo = { ...INFO, url: "local:/tmp/decks/talk", version: 0, local: true, contentHash: "a".repeat(64) };

describe("formatPageJson（手元の資料）", () => {
  test("末尾に local・contentHash を足す", () => {
    expect(Object.keys(JSON.parse(formatPageJson(LOCAL)))).toEqual([
      "url", "user", "slug", "version", "title", "lang", "author", "fetchedAt", "local", "contentHash",
    ]);
  });
});

describe("formatDraftScript", () => {
  test("手元の資料では source.version が 0 で、source.lang のあとに local: true を書き、validate を通る", async () => {
    const text = formatDraftScript(LOCAL, STOPS.slice(0, 1));
    expect(Object.keys(parse(text).source)).toEqual(["url", "user", "slug", "version", "title", "author", "lang", "local"]);
    expect(parse(text).source).toMatchObject({ version: 0, local: true });
    const dir = await mkdtemp(join(tmpdir(), "banger2movie-draft-"));
    try {
      await mkdir(join(dir, "slides"));
      await writeFile(join(dir, slideImagePath(0)), "png");
      expect((await validateScript(text, dir)).errors).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("先頭のコメント・既定の値・ストップごとのスライドを書く", () => {
    const text = formatDraftScript(INFO, STOPS);
    expect(text.startsWith("# 各スライドの narration（台本）を書いてから、banger2movie render <このフォルダ> を実行してください。\n")).toBe(true);
    const data = parse(text);
    expect(data.version).toBe(1);
    expect(data.source).toEqual({
      url: INFO.url,
      user: "alice",
      slug: "talk",
      version: 2,
      title: "題名: コロン入り",
      author: "Alice",
      lang: "ja",
    });
    expect(data.video).toEqual({ width: 1920, height: 1080, fps: 30 });
    expect(data.voice).toEqual({ engine: "voicevox", speaker: "ずんだもん", style: "ノーマル", speed: 1 });
    expect(text).toContain("speed: 1.0");
    expect(data.slides).toEqual([
      { image: "slides/001.png", text: "一行目\n二行目", notes: "", narration: "", pause: 0.5, skip: false },
      { image: "slides/002.png", text: "B", notes: "ノート1\nノート2", narration: "", pause: 0.5, skip: false },
      { image: "slides/003.png", text: "", notes: "", narration: "", pause: 0.5, skip: true },
    ]);
  });

  test("voice は --engine・--speaker から決め、gemini では style を書かない", () => {
    const voiceOf = (voice: DraftVoice) => parse(formatDraftScript(INFO, STOPS, voice)).voice;
    expect(voiceOf(draftVoice(undefined, undefined))).toEqual({ engine: "voicevox", speaker: "ずんだもん", style: "ノーマル", speed: 1 });
    expect(voiceOf(draftVoice("gemini", undefined))).toEqual({ engine: "gemini", speaker: "Kore", speed: 1 });
    expect(voiceOf(draftVoice("gemini", "Puck"))).toEqual({ engine: "gemini", speaker: "Puck", speed: 1 });
    expect(voiceOf(draftVoice("voicevox", "四国めたん"))).toEqual({ engine: "voicevox", speaker: "四国めたん", style: "ノーマル", speed: 1 });
    expect(formatDraftScript(INFO, STOPS, draftVoice("gemini", undefined))).toContain("speed: 1.0");
  });

  test("irodori の voice は engine・speed・voiceCaption・styleCaption の順で、speaker・style・seed・firstSlideAsReference を書かない", () => {
    const text = formatDraftScript(INFO, STOPS, draftVoice("irodori", undefined));
    expect(text).toContain(
      "voice:\n  engine: irodori\n  speed: 1.0\n  voiceCaption: 落ち着いた、聞き取りやすい女性の声\n  styleCaption: 穏やかに、はっきりと話す\nslides:",
    );
    expect(parse(text).voice).toEqual({
      engine: "irodori",
      speed: 1,
      voiceCaption: "落ち着いた、聞き取りやすい女性の声",
      styleCaption: "穏やかに、はっきりと話す",
    });
  });

  test("改行を含む文字列はブロックの形（|）で書き、読み直すと同じになる", () => {
    const text = formatDraftScript(INFO, [{ text: "  字下げ\n二行目\n", notes: "a\n\nb", overview: false }]);
    expect(text).toMatch(/text: \|/);
    expect(text).toMatch(/notes: \|/);
    const data = parse(text);
    expect(data.slides[0].text).toBe("  字下げ\n二行目\n");
    expect(data.slides[0].notes).toBe("a\n\nb");
  });

  test("長い1行の文字列を折り返さない", () => {
    const long = "あ".repeat(200);
    const text = formatDraftScript(INFO, [{ text: long, notes: "", overview: false }]);
    expect(text).toContain(`text: ${long}\n`);
  });

  test("画像を置けば validate を通る", async () => {
    const dir = await mkdtemp(join(tmpdir(), "banger2movie-draft-"));
    try {
      await mkdir(join(dir, "slides"));
      for (let i = 0; i < STOPS.length; i++) await writeFile(join(dir, slideImagePath(i)), "png");
      const result = await validateScript(formatDraftScript(INFO, STOPS), dir);
      expect(result.errors).toEqual([]);
      expect(result.missingNarration).toEqual([1, 2]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("writeSource", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "banger2movie-source-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("source/ を作り、前の source/ を置き換え、一時フォルダを残さない", async () => {
    const work = join(dir, "out", "alice-talk");
    await mkdir(join(work, "source"), { recursive: true });
    await writeFile(join(work, "source", "old.txt"), "old");
    await writeSource(work, INFO, "<!doctype html>\n<html></html>");
    expect((await readdir(join(work, "source"))).sort()).toEqual(["deck.html", "page.json"]);
    expect(await readFile(join(work, "source", "deck.html"), "utf8")).toBe("<!doctype html>\n<html></html>");
    expect(await readdir(work)).toEqual(["source"]);
  });
});
