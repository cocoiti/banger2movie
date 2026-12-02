import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { Deck } from "../fetch/deck-text.js";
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
