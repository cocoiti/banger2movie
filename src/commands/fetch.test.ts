import { createServer, type Server } from "node:http";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { Deck } from "../fetch/deck-text.js";
import { formatPageJson, type PageInfo } from "../fetch/draft.js";
import type { Io } from "../io.js";
import { run } from "../main.js";
import { chooseLang, LANG_IGNORED_WARNING } from "./fetch.js";

let dir: string;
let server: Server;
let origin: string;
let requests = 0;

beforeAll(async () => {
  server = createServer((_req, res) => {
    requests++;
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-fetch-"));
  requests = 0;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function exec(argv: string[], env: Record<string, string> = {}) {
  let stdout = "";
  let stderr = "";
  const io: Io = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin: new PassThrough(),
    stdinIsTTY: false,
    env: { HOME: dir, XDG_CONFIG_HOME: join(dir, "xdg"), BANGER2MOVIE_BANGER_ORIGIN: origin, ...env },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

describe("URL の受け付け", () => {
  test.each([
    ["https://example.com/a/b"],
    ["http://banger.page/a/b"],
    ["https://banger.page/a"],
    ["https://banger.page/tags"],
    ["https://banger.page/alice/talk/v/0"],
    ["https://banger.page/alice/talk/v/abc"],
  ])("%s はアクセスせずに unsupported-url で 2", async (url) => {
    const { code, stdout } = await exec(["fetch", url, "--out", join(dir, "w"), "--json"]);
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("unsupported-url");
    expect(requests).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  test("引数の区切りの -- のあとの URL も同じく判定する", async () => {
    const { code, stdout } = await exec(["fetch", "--json", "--out", join(dir, "w"), "--", "https://banger.page/tags"]);
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("unsupported-url");
  });

  test("-- のあとの --json は URL として扱い、unsupported-url を人に向けて出す", async () => {
    const { code, stdout, stderr } = await exec(["fetch", "--", "--json"]);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("資料の URL ではありません: --json");
  });
});

describe("作業フォルダに台本があるとき", () => {
  test("--force なしなら要求 0 回で script-exists、中身は変わらない", async () => {
    const work = join(dir, "w");
    await mkdir(work);
    await writeFile(join(work, "script.yaml"), "keep\n");
    const { code, stdout } = await exec(
      ["fetch", "https://banger.page/alice/talk", "--out", work, "--json"],
      { CHROME_PATH: join(dir, "no-chrome") },
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("script-exists");
    expect(requests).toBe(0);
    expect(await readFile(join(work, "script.yaml"), "utf8")).toBe("keep\n");
  });
});

describe("ブラウザの探索", () => {
  test("CHROME_PATH が存在しなければ browser-not-found で 1、--json でも入れ方を標準エラーに出す", async () => {
    const { code, stdout, stderr } = await exec(
      ["fetch", "https://banger.page/alice/talk/v/1", "--out", join(dir, "w"), "--json"],
      { CHROME_PATH: join(dir, "no-chrome") },
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("browser-not-found");
    expect(stderr).toContain("CHROME_PATH で場所を指定できます");
    expect(requests).toBe(0);
  });

  test("--json なしでも入れ方を標準エラーに出す", async () => {
    const { code, stderr } = await exec(["fetch", "https://banger.page/alice/talk", "--out", join(dir, "w")], {
      CHROME_PATH: join(dir, "no-chrome"),
    });
    expect(code).toBe(1);
    expect(stderr).toContain("Ubuntu: sudo apt install chromium-browser");
    expect(stderr.match(/CHROME_PATH で場所を指定できます/g)).toHaveLength(1);
  });
});

describe("保存した資料本体と画像のキャッシュ", () => {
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
  const TWO_STOPS = `<!doctype html><html lang="ja"><body><bang-root>
<bang-frame id="a"><p>一つ目</p></bang-frame><bang-frame id="b"><p>二つ目</p></bang-frame>
<bang-path><bang-stop frame="a"></bang-stop><bang-stop frame="b"></bang-stop></bang-path></bang-root></body></html>`;
  const MULTI = `<!doctype html><html lang="ja"><body><bang-root languages="ja en">
<bang-frame id="a"><p lang="ja">日本語</p><p lang="en">English</p></bang-frame>
<bang-path><bang-stop frame="a"></bang-stop></bang-path></bang-root></body></html>`;

  let work: string;
  /** 起動するとすぐに失敗するブラウザ。開こうとしたら browser-failed で終わる。 */
  let fakeChrome: string;

  beforeEach(async () => {
    work = join(dir, "w");
    fakeChrome = join(dir, "fake-chrome");
    await writeFile(fakeChrome, "#!/bin/sh\nexit 1\n");
    await chmod(fakeChrome, 0o755);
  });

  async function prepare(deckHtml: string, slides: string[], info: PageInfo = INFO): Promise<void> {
    await mkdir(join(work, "source"), { recursive: true });
    await mkdir(join(work, "slides"), { recursive: true });
    await writeFile(join(work, "source", "page.json"), formatPageJson(info));
    await writeFile(join(work, "source", "deck.html"), deckHtml);
    for (const name of slides) await writeFile(join(work, "slides", name), `old ${name}`);
    await writeFile(join(work, "script.yaml"), "keep\n");
  }

  async function fetchJson(url: string, extra: string[] = []) {
    const result = await exec(["fetch", url, "--out", work, "--force", "--json", ...extra], { CHROME_PATH: fakeChrome });
    return { ...result, json: JSON.parse(result.stdout) };
  }

  async function snapshotOfWork(): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    for (const sub of ["source", "slides"]) {
      for (const name of await readdir(join(work, sub))) {
        const path = join(work, sub, name);
        files[`${sub}/${name}`] = `${(await stat(path)).mtimeMs} ${await readFile(path, "utf8")}`;
      }
    }
    files["script.yaml"] = await readFile(join(work, "script.yaml"), "utf8");
    return files;
  }

  test("版・言語が同じで画像がそろっていれば、ブラウザを開かず要求 0 回で、source/ と slides/ を変えずに script.yaml を書く", async () => {
    await prepare(TWO_STOPS, ["001.png", "002.png"]);
    const before = await snapshotOfWork();
    const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2");
    expect(code).toBe(0);
    expect(requests).toBe(0);
    expect(json.slides).toBe(2);
    expect(json.source).toEqual(INFO);
    const after = await snapshotOfWork();
    expect({ ...after, "script.yaml": "" }).toEqual({ ...before, "script.yaml": "" });
    expect(after["script.yaml"]).toContain("image: slides/002.png");
  });

  test("複数の言語を持たない資料に --lang を付けても同じ言語とみなしてキャッシュを使い、注意を warnings に入れる", async () => {
    await prepare(TWO_STOPS, ["001.png", "002.png"]);
    const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2", ["--lang", "en"]);
    expect(code).toBe(0);
    expect(json.warnings).toEqual([LANG_IGNORED_WARNING]);
  });

  test("--lang で保存したときと同じ言語を選べば、キャッシュを使う", async () => {
    await prepare(MULTI, ["001.png"], { ...INFO, lang: "en" });
    const { code } = await fetchJson("https://banger.page/alice/talk/v/2", ["--lang", "EN"]);
    expect(code).toBe(0);
    expect(requests).toBe(0);
  });

  test.each([
    ["--refresh を付けた", TWO_STOPS, ["001.png", "002.png"], "https://banger.page/alice/talk/v/2", ["--refresh"]],
    ["画像が欠けている", TWO_STOPS, ["001.png"], "https://banger.page/alice/talk/v/2", []],
    ["版が違う", TWO_STOPS, ["001.png", "002.png"], "https://banger.page/alice/talk/v/3", []],
    ["言語が違う", MULTI, ["001.png"], "https://banger.page/alice/talk/v/2", ["--lang", "en"]],
    ["資料にない言語を選んだ", MULTI, ["001.png"], "https://banger.page/alice/talk/v/2", ["--lang", "fr"]],
  ])("%s ときは資料のページを開こうとし、失敗したら作業フォルダの前からの中身を変えない", async (_name, deck, slides, url, extra) => {
    await prepare(deck, slides);
    const before = await snapshotOfWork();
    const { code, json } = await fetchJson(url, extra);
    expect(code).toBe(1);
    expect(json.error.code).toBe("browser-failed");
    expect(await snapshotOfWork()).toEqual(before);
    expect((await readdir(work)).sort()).toEqual(["script.yaml", "slides", "source"]);
  });

  test("空の作業フォルダで資料のページを開けなければ、作業フォルダを作らない", async () => {
    const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2");
    expect(code).toBe(1);
    expect(json.error.code).toBe("browser-failed");
    expect(await readdir(dir)).toEqual(["fake-chrome"]);
  });
});

describe("chooseLang", () => {
  function deck(languages: string[] | undefined, htmlLang?: string): Deck {
    return { languages, htmlLang, hasRoot: true, stops: () => [] };
  }

  test("languages があれば --lang、なければその最初", () => {
    const warn = () => {
      throw new Error("注意は出さない");
    };
    expect(chooseLang(deck(["ja", "en"]), "en", warn)).toBe("en");
    expect(chooseLang(deck(["ja", "en"]), undefined, warn)).toBe("ja");
  });

  test("languages にない言語は lang-not-found で、使える言語を示す", () => {
    expect(() => chooseLang(deck(["ja", "en"]), "fr", () => undefined)).toThrow(
      expect.objectContaining({ code: "lang-not-found", message: expect.stringContaining("使える言語: ja, en") }),
    );
  });

  test("languages のない資料は <html lang>、なければ ja。--lang は注意を出して使わない", () => {
    const warnings: string[] = [];
    expect(chooseLang(deck(undefined, "en"), "fr", (text) => warnings.push(text))).toBe("en");
    expect(chooseLang(deck(undefined), undefined, (text) => warnings.push(text))).toBe("ja");
    expect(warnings).toEqual([LANG_IGNORED_WARNING]);
  });
});
