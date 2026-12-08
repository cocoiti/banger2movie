import { createServer, type Server } from "node:http";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { Deck } from "../fetch/deck-text.js";
import { formatPageJson, type PageInfo } from "../fetch/draft.js";
import { parse } from "yaml";
import type { Io } from "../io.js";
import { run } from "../main.js";
import { contentHash } from "../fetch/local.js";
import { chooseLang, LANG_IGNORED_WARNING, othersDeckWarning } from "./fetch.js";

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

async function exec(argv: string[], env: Record<string, string> = {}, terminal?: { input: string }) {
  let stdout = "";
  let stderr = "";
  const stdin = new PassThrough();
  if (terminal !== undefined) stdin.end(terminal.input);
  const io: Io = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin,
    stdinIsTTY: terminal !== undefined,
    onStopSignal: () => () => {},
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

  test("-- のあとの --json は手元の資料のパスとして扱い、target-not-found を人に向けて出す", async () => {
    const { code, stdout, stderr } = await exec(["fetch", "--", "--json"]);
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toContain("手元の資料が見つかりません: --json");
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
    const { code, stdout, stderr } = await exec(["fetch", "https://banger.page/alice/talk", "--out", join(dir, "w")], {
      CHROME_PATH: join(dir, "no-chrome"),
    });
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Ubuntu: https://www.google.com/chrome/ から Google Chrome の .deb を落として");
    expect(stderr).not.toContain("sudo apt install chromium-browser");
    expect(stderr.match(/CHROME_PATH で場所を指定できます/g)).toHaveLength(1);
  });
});

describe("ブラウザを起動できないとき", () => {
  const HINTS = [
    "CHROME_PATH で別の Chrome を指定できます",
    "root やコンテナなど、サンドボックスが使えない環境では起動できないことがあります",
    "Ubuntu: snap 版の Chromium は起動できないことがあります。https://www.google.com/chrome/ から Google Chrome の .deb を入れてください",
  ];
  const URL_V2 = "https://banger.page/alice/talk/v/2";
  /** 起動するとすぐ 0 以外で終わるブラウザ。 */
  let fakeChrome: string;
  let env: Record<string, string>;

  beforeEach(async () => {
    fakeChrome = join(dir, "fake-chrome");
    await writeFile(fakeChrome, "#!/bin/sh\nexit 1\n");
    await chmod(fakeChrome, 0o755);
    env = { CHROME_PATH: fakeChrome, BANGER2MOVIE_USERNAME: "alice" };
  });

  test("--json では、標準出力は browser-failed の JSON 1つで、案内の3行を標準エラーに1回ずつ出す", async () => {
    const { code, stdout, stderr } = await exec(["fetch", URL_V2, "--out", join(dir, "w"), "--json"], env);
    expect(code).toBe(1);
    const json = JSON.parse(stdout);
    expect(json.error.code).toBe("browser-failed");
    expect(json.error.message.startsWith(`ブラウザを起動できませんでした（${fakeChrome}）: `)).toBe(true);
    for (const hint of HINTS) expect(stderr.split("\n").filter((line) => line === hint)).toHaveLength(1);
  });

  test("--json なしでは、標準出力に何も出さず、誤りと案内の3行を標準エラーに1回ずつ出す", async () => {
    const { code, stdout, stderr } = await exec(["fetch", URL_V2, "--out", join(dir, "w")], env);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain(`ブラウザを起動できませんでした（${fakeChrome}）: `);
    for (const hint of HINTS) expect(stderr.split("\n").filter((line) => line === hint)).toHaveLength(1);
  });

  test("手元の資料でも、--json で案内を標準エラーに出す", async () => {
    const deck = join(dir, "deck");
    await mkdir(deck);
    await writeFile(join(deck, "index.html"), "<!doctype html><html><body><bang-root></bang-root></body></html>");
    const { code, stdout, stderr } = await exec(["fetch", deck, "--out", join(dir, "w"), "--user", "alice", "--json"], env);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("browser-failed");
    for (const hint of HINTS) expect(stderr).toContain(hint);
  });

  test("ブラウザの誤りでない失敗（--json）は、標準エラーに案内を出さない", async () => {
    // 版の指定のない URL は、模したサーバーが 404 を返すので not-found で終わる。
    const { code, stdout, stderr } = await exec(["fetch", "https://banger.page/alice/talk", "--out", join(dir, "w"), "--json"], env);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("not-found");
    expect(stderr).toBe("");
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

  async function fetchJson(url: string, extra: string[] = [], username = "alice") {
    const result = await exec(["fetch", url, "--out", work, "--force", "--json", ...extra], {
      CHROME_PATH: fakeChrome,
      BANGER2MOVIE_USERNAME: username,
    });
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

  test("--engine・--speaker で下書きの voice を書く（話者の名前は確かめない）", async () => {
    await prepare(TWO_STOPS, ["001.png", "002.png"]);
    const { code } = await fetchJson("https://banger.page/alice/talk/v/2", ["--engine", "gemini", "--speaker", "ずんだもん"]);
    expect(code).toBe(0);
    expect(parse(await readFile(join(work, "script.yaml"), "utf8")).voice).toEqual({ engine: "gemini", speaker: "ずんだもん", speed: 1 });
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

  describe("他人の資料かもしれないとき", () => {
    const URL_V2 = "https://banger.page/alice/talk/v/2";
    const WARNING = othersDeckWarning(URL_V2, "alice");

    test("注意は SPEC の2行を改行でつないだ文言で、資料の URL とユーザー名を表記のまま入れる", () => {
      expect(othersDeckWarning("https://banger.page/Bob/talk/v/1", "Bob")).toBe(
        "注意: この資料（https://banger.page/Bob/talk/v/1）の作者は @Bob です。banger.page の規約では、資料の著作権は作者に残り、\n" +
          "第三者による再利用は許諾されていません（https://banger.page/terms）。動画にして公開してよいか、作者の許諾を確かめてください。",
      );
    });

    test("使う人のユーザー名と大文字と小文字だけが違うときは、注意も確認も出さない", async () => {
      await prepare(TWO_STOPS, ["001.png", "002.png"]);
      const { code, json, stderr } = await fetchJson(URL_V2, [], "ALICE");
      expect(code).toBe(0);
      expect(json.warnings).toBeUndefined();
      expect(stderr).toBe("");
    });

    test.each([
      ["ユーザー名が違う", "bob"],
      ["ユーザー名が未設定", ""],
    ])("%s とき、キャッシュがあっても --json で --yes がなければ 3 で、注意を warnings と標準エラーに出し、作業フォルダを変えない", async (_name, username) => {
      await prepare(TWO_STOPS, ["001.png", "002.png"]);
      const before = await snapshotOfWork();
      const { code, json, stderr } = await fetchJson(URL_V2, [], username);
      expect(code).toBe(3);
      expect(json.error.code).toBe("confirmation-required");
      expect(json.warnings).toEqual([WARNING]);
      expect(stderr).toBe(`${WARNING}\n`);
      expect(requests).toBe(0);
      expect(await snapshotOfWork()).toEqual(before);
    });

    test("--yes なら注意を出してキャッシュを使い、--lang の注意はそのあとに置く", async () => {
      await prepare(TWO_STOPS, ["001.png", "002.png"]);
      const { code, json } = await fetchJson(URL_V2, ["--yes", "--lang", "en"], "bob");
      expect(code).toBe(0);
      expect(json.warnings).toEqual([WARNING, LANG_IGNORED_WARNING]);
    });

    test("端末から n と答えたら 1 で、作業フォルダを変えない", async () => {
      await prepare(TWO_STOPS, ["001.png", "002.png"]);
      const before = await snapshotOfWork();
      const { code, stderr } = await exec(
        ["fetch", URL_V2, "--out", work, "--force"],
        { CHROME_PATH: fakeChrome, BANGER2MOVIE_USERNAME: "bob" },
        { input: "n\n" },
      );
      expect(code).toBe(1);
      expect(stderr).toBe(`${WARNING}\nこの資料を取得して動画にしてよいですか? [y/N] 中止しました\n`);
      expect(await snapshotOfWork()).toEqual(before);
    });

    test("端末から y と答えたらキャッシュを使って 0", async () => {
      await prepare(TWO_STOPS, ["001.png", "002.png"]);
      const { code, stderr } = await exec(
        ["fetch", URL_V2, "--out", work, "--force"],
        { CHROME_PATH: fakeChrome, BANGER2MOVIE_USERNAME: "bob" },
        { input: "y\n" },
      );
      expect(code, stderr).toBe(0);
      expect(stderr).toContain("保存した資料本体と画像を使います");
      expect(requests).toBe(0);
    });

    test("版の指定のない URL で最新の版を知る要求が失敗したら、注意を出さずにその誤りで終わる", async () => {
      const { code, json } = await fetchJson("https://banger.page/alice/talk", [], "bob");
      expect(code).toBe(1);
      expect(json.error.code).toBe("not-found");
      expect(json.warnings).toBeUndefined();
    });
  });

  test("空の作業フォルダで資料のページを開けなければ、作業フォルダを作らない", async () => {
    const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2");
    expect(code).toBe(1);
    expect(json.error.code).toBe("browser-failed");
    expect(await readdir(dir)).toEqual(["fake-chrome"]);
  });
});

describe("読み上げの指定の誤り", () => {
  test.each([
    ["資料の URL", "https://banger.page/alice/talk/v/2"],
    ["手元の資料", "decks/none"],
  ])("%s に使えない --engine を付けると、取得を始めずに usage-error で 2、使えるエンジンを示す", async (_name, target) => {
    const { code, stdout } = await exec(["fetch", target, "--out", join(dir, "w"), "--user", "alice", "--engine", "nope", "--json"]);
    expect(code).toBe(2);
    const json = JSON.parse(stdout);
    expect(json.error.code).toBe("usage-error");
    expect(json.error.message).toContain("使えるエンジン: voicevox, gemini, irodori");
    expect(requests).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  test.each([
    ["資料の URL", "https://banger.page/alice/talk/v/2", "X"],
    ["手元の資料", "decks/none", "X"],
    ["空の --speaker", "https://banger.page/alice/talk/v/2", ""],
  ])("%s に --engine irodori と --speaker を付けると、取得を始めずに usage-error で 2", async (_name, target, speaker) => {
    const { code, stdout } = await exec(["fetch", target, "--out", join(dir, "w"), "--user", "alice", "--engine", "irodori", "--speaker", speaker, "--json"]);
    expect(code).toBe(2);
    const json = JSON.parse(stdout);
    expect(json.error.code).toBe("usage-error");
    expect(json.error.message).toBe("irodori では --speaker を指定できません");
    expect(requests).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });

  test("--engine irodori と --speaker は、作業フォルダに script.yaml があっても usage-error で、script.yaml を変えない", async () => {
    await mkdir(join(dir, "w"));
    await writeFile(join(dir, "w", "script.yaml"), "前の台本\n");
    const { code, stdout } = await exec(["fetch", "https://banger.page/alice/talk/v/2", "--out", join(dir, "w"), "--engine", "irodori", "--speaker", "X", "--json"]);
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("usage-error");
    expect(await readFile(join(dir, "w", "script.yaml"), "utf8")).toBe("前の台本\n");
    expect(requests).toBe(0);
  });

  test.each([[""], ["  "]])("--speaker が空（%j）なら usage-error で 2", async (speaker) => {
    const { code, stdout } = await exec(["fetch", "https://banger.page/alice/talk/v/2", "--out", join(dir, "w"), "--speaker", speaker, "--json"]);
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("usage-error");
    expect(requests).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("資料の URL に手元の資料のオプションを付けたとき", () => {
  test.each([
    [["--user", "alice"]],
    [["--url", "https://banger.page/alice/talk"]],
  ])("%j はアクセスせずに usage-error で 2", async (extra) => {
    const { code, stdout } = await exec(["fetch", "https://banger.page/alice/talk", "--out", join(dir, "w"), "--json", ...extra]);
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("usage-error");
    expect(requests).toBe(0);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("手元の資料", () => {
  const TWO_STOPS = `<!doctype html><html lang="ja"><head><title>My Talk — banger.page</title></head><body><bang-root>
<bang-frame id="a"><p>一つ目</p></bang-frame><bang-frame id="b"><p>二つ目</p></bang-frame>
<bang-path><bang-stop frame="a"></bang-stop><bang-stop frame="b"></bang-stop></bang-path></bang-root></body></html>`;

  let deck: string;
  let work: string;
  let fakeChrome: string;

  beforeEach(async () => {
    deck = join(dir, "decks", "my-deck");
    work = join(dir, "w");
    fakeChrome = join(dir, "fake-chrome");
    await mkdir(deck, { recursive: true });
    await writeFile(join(deck, "index.html"), TWO_STOPS);
    await writeFile(fakeChrome, "#!/bin/sh\nexit 1\n");
    await chmod(fakeChrome, 0o755);
  });

  async function fetchLocal(extra: string[], env: Record<string, string> = {}) {
    const result = await exec(["fetch", deck, "--out", work, "--json", ...extra], { CHROME_PATH: fakeChrome, ...env });
    return { ...result, json: JSON.parse(result.stdout) };
  }

  test.each([
    ["存在しないパス", "nothing"],
    ["index.html のないフォルダ", "decks"],
  ])("%s は target-not-found で 2、作業フォルダを作らない", async (_name, target) => {
    const { code, stdout } = await exec(["fetch", join(dir, target), "--out", work, "--user", "alice", "--json"]);
    expect(code).toBe(2);
    expect(JSON.parse(stdout).error.code).toBe("target-not-found");
    expect(requests).toBe(0);
    expect((await readdir(dir)).sort()).toEqual(["decks", "fake-chrome"]);
  });

  test("ユーザー名が設定されておらず --user もなければ username-required で 2、指定のしかたを示す", async () => {
    const { code, json } = await fetchLocal([]);
    expect(code).toBe(2);
    expect(json.error.code).toBe("username-required");
    expect(json.error.message).toContain("--user <名前>");
    expect(json.error.message).toContain("banger2movie config set username <名前>");
    expect(await readdir(dir)).not.toContain("w");
  });

  test.each([[""], [" "], ["a/b"], ["a\\b"]])("--user %j は usage-error で 2", async (user) => {
    const { code, json } = await fetchLocal(["--user", user]);
    expect(code).toBe(2);
    expect(json.error.code).toBe("usage-error");
  });

  test("--url が資料の URL の形でなければ unsupported-url で 2", async () => {
    const { code, json } = await fetchLocal(["--user", "alice", "--url", "https://example.com/x"]);
    expect(code).toBe(2);
    expect(json.error.code).toBe("unsupported-url");
    expect(await readdir(dir)).not.toContain("w");
  });

  test("作業フォルダに script.yaml があり --force がなければ、ブラウザを探す前に script-exists", async () => {
    await mkdir(work);
    await writeFile(join(work, "script.yaml"), "keep\n");
    const { code, json } = await fetchLocal(["--user", "alice"], { CHROME_PATH: join(dir, "no-chrome") });
    expect(code).toBe(1);
    expect(json.error.code).toBe("script-exists");
  });

  describe("キャッシュ", () => {
    async function prepare(info: PageInfo, slides: string[]): Promise<void> {
      await mkdir(join(work, "source"), { recursive: true });
      await mkdir(join(work, "slides"), { recursive: true });
      await writeFile(join(work, "source", "page.json"), formatPageJson(info));
      await writeFile(join(work, "source", "deck.html"), TWO_STOPS);
      for (const name of slides) await writeFile(join(work, "slides", name), `old ${name}`);
      await writeFile(join(work, "script.yaml"), "keep\n");
    }

    async function cachedInfo(): Promise<PageInfo> {
      return {
        url: `local:${deck}`,
        user: "old",
        slug: "old",
        version: 0,
        title: "古い題名",
        lang: "ja",
        author: "old",
        fetchedAt: "2026-12-01T00:00:00.000Z",
        local: true,
        contentHash: await contentHash(deck),
      };
    }

    test("中身と言語が同じなら、ブラウザを開かず画像を変えずに、page.json と script.yaml の source を今回の値で書き直す", async () => {
      await prepare(await cachedInfo(), ["001.png", "002.png"]);
      const before = (await stat(join(work, "slides", "001.png"))).mtimeMs;
      const { code, json } = await fetchLocal(["--force", "--user", "alice", "--url", "https://banger.page/alice/talk/?x=1"]);
      expect(code).toBe(0);
      expect(requests).toBe(0);
      expect(json.slides).toBe(2);
      expect(json.warnings).toBeUndefined();
      expect(json.source).toMatchObject({
        url: "https://banger.page/alice/talk",
        user: "alice",
        slug: "my-deck",
        version: 0,
        title: "My Talk",
        author: "alice",
        local: true,
      });
      expect(json.source.fetchedAt).not.toBe("2026-12-01T00:00:00.000Z");
      expect(JSON.parse(await readFile(join(work, "source", "page.json"), "utf8"))).toEqual(json.source);
      const script = await readFile(join(work, "script.yaml"), "utf8");
      expect(script).toContain("url: https://banger.page/alice/talk\n");
      expect(script).toContain("local: true\n");
      expect((await stat(join(work, "slides", "001.png"))).mtimeMs).toBe(before);
    });

    test("--engine・--speaker で下書きの voice を書く", async () => {
      await prepare(await cachedInfo(), ["001.png", "002.png"]);
      const { code } = await fetchLocal(["--force", "--user", "alice", "--speaker", "四国めたん"]);
      expect(code).toBe(0);
      expect(parse(await readFile(join(work, "script.yaml"), "utf8")).voice).toEqual({
        engine: "voicevox",
        speaker: "四国めたん",
        style: "ノーマル",
        speed: 1,
      });
    });

    test("--url がなければ source.url は local:<資料のフォルダの絶対パス>", async () => {
      await prepare(await cachedInfo(), ["001.png", "002.png"]);
      const { code, json } = await fetchLocal(["--force", "--user", "alice"]);
      expect(code).toBe(0);
      expect(json.source.url).toBe(`local:${deck}`);
    });

    test.each([
      ["中身が変わった", (info: PageInfo) => ({ ...info, contentHash: "0".repeat(64) }), ["001.png", "002.png"], []],
      ["画像が欠けている", (info: PageInfo) => info, ["001.png"], []],
      ["--refresh を付けた", (info: PageInfo) => info, ["001.png", "002.png"], ["--refresh"]],
      ["資料の URL で取った source/", (info: PageInfo) => ({ ...info, local: undefined, contentHash: undefined, version: 1 }), ["001.png", "002.png"], []],
    ])("%s ときは入口の HTML を開こうとし、失敗したら作業フォルダの前からの中身を変えない", async (_name, change, slides, extra) => {
      await prepare(change(await cachedInfo()), slides);
      const pageJson = await readFile(join(work, "source", "page.json"), "utf8");
      const { code, json } = await fetchLocal(["--force", "--user", "alice", ...extra]);
      expect(code).toBe(1);
      expect(json.error.code).toBe("browser-failed");
      expect(requests).toBe(0);
      expect(await readFile(join(work, "source", "page.json"), "utf8")).toBe(pageJson);
      expect(await readFile(join(work, "script.yaml"), "utf8")).toBe("keep\n");
      expect((await readdir(work)).sort()).toEqual(["script.yaml", "slides", "source"]);
    });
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
