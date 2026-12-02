import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  contentHash,
  isLocalTarget,
  localSlug,
  localTitle,
  resolveLocalDeck,
  resolveServedFile,
  serveDeckFolder,
  type DeckServer,
} from "./local.js";

let dir: string;
let deck: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-local-"));
  deck = join(dir, "my-deck");
  await mkdir(deck);
  await writeFile(join(deck, "index.html"), "<!doctype html><title>t</title>");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("isLocalTarget", () => {
  test.each([
    ["./deck", true],
    ["/tmp/deck", true],
    ["deck/index.html", true],
    ["https://banger.page/alice/talk", false],
    ["http://banger.page/alice/talk", false],
    ["HTTPS://banger.page/alice/talk", false],
  ])("%s → %s", (target, expected) => {
    expect(isLocalTarget(target)).toBe(expected);
  });
});

describe("resolveLocalDeck", () => {
  test("index.html のあるフォルダは、そのフォルダと index.html", async () => {
    expect(await resolveLocalDeck("my-deck", dir)).toEqual({ dir: deck, entry: "index.html" });
    expect(await resolveLocalDeck(`${deck}/`, "/")).toEqual({ dir: deck, entry: "index.html" });
  });

  test(".html のファイルは、そのファイルのあるフォルダと、そのファイル", async () => {
    await writeFile(join(deck, "Talk.HTML"), "");
    expect(await resolveLocalDeck(join(deck, "Talk.HTML"), dir)).toEqual({ dir: deck, entry: "Talk.HTML" });
  });

  test.each([
    ["空", ""],
    ["存在しないパス", "nothing"],
    ["index.html のないフォルダ", "empty"],
    ["index.html がフォルダ", "dir-index"],
    [".html でないファイル", "my-deck/notes.txt"],
    ["ドットで始まる .html", "my-deck/.hidden.html"],
  ])("%s は target-not-found で終了コード 2、渡したパスを含める", async (_name, target) => {
    await mkdir(join(dir, "empty"));
    await mkdir(join(dir, "dir-index", "index.html"), { recursive: true });
    await writeFile(join(deck, "notes.txt"), "");
    await writeFile(join(deck, ".hidden.html"), "");
    await expect(resolveLocalDeck(target, dir)).rejects.toMatchObject({
      code: "target-not-found",
      exitCode: 2,
      message: expect.stringContaining(`手元の資料が見つかりません: ${target}`),
    });
  });
});

describe("localSlug", () => {
  test(".banger/deck.json の slug を使う", async () => {
    await mkdir(join(deck, ".banger"));
    await writeFile(join(deck, ".banger", "deck.json"), JSON.stringify({ slug: "talk" }));
    expect(await localSlug(deck)).toBe("talk");
  });

  test.each([
    ["deck.json がない", undefined],
    ["JSON でない", "{"],
    ["null", "null"],
    ["slug がない", "{}"],
    ["slug が空", JSON.stringify({ slug: " " })],
    ["slug が文字列でない", JSON.stringify({ slug: 1 })],
    ["slug が区切りを含む", JSON.stringify({ slug: "../x" })],
    ["slug が . で始まる", JSON.stringify({ slug: ".." })],
  ])("%s ならフォルダの名前", async (_name, text) => {
    if (text !== undefined) {
      await mkdir(join(deck, ".banger"));
      await writeFile(join(deck, ".banger", "deck.json"), text);
    }
    expect(await localSlug(deck)).toBe("my-deck");
  });
});

describe("localTitle", () => {
  test.each([
    ["My Talk — banger.page", "My Talk"],
    ["My Talk - banger.page", "My Talk"],
    ["My Talk | banger.page ", "My Talk"],
    ["  My   Talk  ", "My Talk"],
    ["banger.page の使い方", "banger.page の使い方"],
  ])("<title>%s</title> → %s", (title, expected) => {
    expect(localTitle(`<!doctype html><html><head><title>${title}</title></head><body></body></html>`, "fallback")).toBe(expected);
  });

  test("<title> がないか空なら最初の bang-title、それもなければ渡した名前", () => {
    const body = "<body><bang-title><h1>最初</h1><p>副題</p></bang-title><bang-title>次</bang-title></body>";
    expect(localTitle(`<html><head></head>${body}</html>`, "fallback")).toBe("最初 副題");
    expect(localTitle(`<html><head><title> — banger.page</title></head>${body}</html>`, "fallback")).toBe("最初 副題");
    expect(localTitle("<html><head><title></title></head><body></body></html>", "fallback")).toBe("fallback");
  });
});

describe("contentHash", () => {
  test("16進の小文字の SHA-256 で、中身が同じなら同じ値", async () => {
    const first = await contentHash(deck);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await contentHash(deck)).toBe(first);
  });

  test("ファイルの中身・増減・名前が変わると値が変わる", async () => {
    const values = new Set([await contentHash(deck)]);
    await writeFile(join(deck, "index.html"), "<!doctype html><title>u</title>");
    values.add(await contentHash(deck));
    await mkdir(join(deck, "img"));
    await writeFile(join(deck, "img", "a.png"), "a");
    values.add(await contentHash(deck));
    await rm(join(deck, "img", "a.png"));
    await writeFile(join(deck, "img", "b.png"), "a");
    values.add(await contentHash(deck));
    expect(values.size).toBe(4);
  });

  test("ドットファイル・ドットフォルダ・フォルダの外を指すリンクは含めず、輪になったリンクでも止まる", async () => {
    const before = await contentHash(deck);
    await mkdir(join(deck, ".banger"));
    await writeFile(join(deck, ".banger", "deck.json"), "{}");
    await writeFile(join(deck, ".DS_Store"), "x");
    await writeFile(join(dir, "outside.txt"), "secret");
    await symlink(join(dir, "outside.txt"), join(deck, "outside.txt"));
    await symlink(deck, join(deck, "loop"));
    expect(await contentHash(deck)).toBe(before);
  });
});

describe("resolveServedFile", () => {
  test.each([
    ["/", "index.html"],
    ["/index.html?lang=en#x", "index.html"],
    ["/img/a%20b.png", join("img", "a b.png")],
  ])("%s はフォルダの中の %s", async (url, rel) => {
    await mkdir(join(deck, "img"));
    await writeFile(join(deck, "img", "a b.png"), "png");
    const found = await resolveServedFile(await realpath(deck), url);
    expect(found?.path.endsWith(join("my-deck", rel))).toBe(true);
  });

  test.each([
    "/../x",
    "/img/../../x",
    "/%2e%2e/x",
    "/img%2F..%2F..%2Fx",
    "/img/%2E%2E%2Fx",
    "//index.html",
    "/.banger/deck.json",
    "/img/.secret",
    "/%E0%A4%A",
    "/nothing.html",
    "/img",
    "/link-out",
    "/link-dot",
    "index.html",
    "",
  ])("%j は配らない", async (url) => {
    await mkdir(join(deck, "img"));
    await mkdir(join(deck, ".banger"));
    await writeFile(join(deck, ".banger", "deck.json"), "{}");
    await writeFile(join(deck, "img", ".secret"), "x");
    await writeFile(join(dir, "x"), "outside");
    await symlink(join(dir, "x"), join(deck, "link-out"));
    await symlink(join(deck, ".banger", "deck.json"), join(deck, "link-dot"));
    expect(await resolveServedFile(await realpath(deck), url)).toBeUndefined();
  });
});

describe("serveDeckFolder", () => {
  let server: DeckServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  /** 正規化せずにそのままのパスで要求する（fetch や URL はパスの `..` を先に消すため）。 */
  function get(path: string, method = "GET"): Promise<{ status: number; body: string; type: string | undefined }> {
    const { port } = new URL((server as DeckServer).origin);
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: Number(port), path, method }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, type: res.headers["content-type"] }));
      });
      req.on("error", reject);
      req.end();
    });
  }

  test("FETCH-031: フォルダの外を指すパスとドットファイルは 404、/index.html は 200 で中身を返す", async () => {
    await mkdir(join(deck, ".banger"));
    await writeFile(join(deck, ".banger", "deck.json"), JSON.stringify({ slug: "talk" }));
    await writeFile(join(dir, "x"), "outside");
    server = await serveDeckFolder(deck);
    expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect((await get("/../x")).status).toBe(404);
    expect((await get("/.banger/deck.json")).status).toBe(404);
    const index = await get("/index.html");
    expect(index).toEqual({ status: 200, body: "<!doctype html><title>t</title>", type: "text/html; charset=utf-8" });
  });

  test("HEAD は中身なしで 200、GET・HEAD 以外は 405", async () => {
    server = await serveDeckFolder(deck);
    expect(await get("/index.html", "HEAD")).toMatchObject({ status: 200, body: "" });
    expect((await get("/index.html", "POST")).status).toBe(405);
    expect((await get("/index.html", "PUT")).status).toBe(405);
  });

  test("閉じたあとはつながらず、2回閉じてもよい", async () => {
    server = await serveDeckFolder(deck);
    const opened = server;
    await opened.close();
    await opened.close();
    await expect(get("/index.html")).rejects.toThrow();
  });
});
