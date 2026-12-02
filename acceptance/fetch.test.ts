import { access, mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { readPng } from "./helpers/png.js";
import { LOCAL_COLORS, writeLocalDeck } from "./helpers/local-deck.js";
import { chromePathForTests, deckHtml, MockBanger } from "./helpers/banger.js";
import { parseSingleJson, Sandbox, type CliResult } from "./helpers/cli.js";

const BROWSER_TIMEOUT = 60_000;

const TALK_V1 = deckHtml(`
<bang-frame id="one"><h1>版1の本文</h1></bang-frame>
<bang-path><bang-stop frame="one"></bang-stop></bang-path>`);

const TALK_V2 = deckHtml(`
<bang-frame id="one">
  <h1>版2の本文</h1>
  <p>一行目のテキスト</p>
  <p>二行目のテキスト</p>
  <bang-frame id="child"><p>子のフレームのテキスト</p></bang-frame>
</bang-frame>
<bang-frame id="two"><p>二つ目のフレーム</p></bang-frame>
<bang-path>
  <bang-stop frame="one"></bang-stop>
  <bang-stop frame="two" steps="2"><bang-notes><p>二つ目のノート</p></bang-notes></bang-stop>
  <bang-stop overview></bang-stop>
</bang-path>`);

const MULTI = deckHtml(
  `
<bang-frame id="one">
  <p lang="ja">日本語の本文</p>
  <p lang="en">English body</p>
  <p>共通の本文</p>
</bang-frame>
<bang-path>
  <bang-stop frame="one"><bang-notes lang="ja">日本語のノート</bang-notes><bang-notes lang="en">English notes</bang-notes></bang-stop>
</bang-path>`,
  { languages: "ja en" },
);

const EMPTY = `<!doctype html><html lang="ja"><body><p>bang-root がない</p></body></html>`;

const banger = new MockBanger()
  .add({ user: "alice", slug: "talk", version: 1, title: "話の題名", html: TALK_V1 })
  .add({ user: "alice", slug: "talk", version: 2, title: "話の題名", html: TALK_V2 })
  .add({ user: "alice", slug: "multi", version: 1, title: "多言語", html: MULTI })
  .add({ user: "alice", slug: "nodeck", version: 1, title: "本体なし", html: undefined })
  .add({ user: "alice", slug: "empty", version: 1, title: "読み込まれない", html: EMPTY });

let chromePath: string;
let sandbox: Sandbox;
let work: string;

beforeAll(async () => {
  await banger.start();
  chromePath = await chromePathForTests();
});

afterAll(async () => {
  await banger.stop();
});

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  banger.reset();
});

afterEach(async () => {
  await sandbox.dispose();
});

function fetchDeck(url: string, extra: string[] = [], env: Record<string, string> = {}): Promise<CliResult> {
  return sandbox.run(["fetch", url, "--out", work, ...extra], {
    env: { BANGER2MOVIE_BANGER_ORIGIN: banger.pageOrigin, CHROME_PATH: chromePath, ...env },
  });
}

async function fetchJson(url: string, extra: string[] = [], env: Record<string, string> = {}) {
  const result = await fetchDeck(url, [...extra, "--json"], env);
  return { ...result, json: parseSingleJson(result.stdout) as unknown as FetchJson };
}

interface FetchJson {
  ok: boolean;
  error: { code: string; message: string };
  warnings?: string[];
  dir?: string;
  script?: string;
  slides?: number;
  source?: Record<string, unknown>;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function readPageJson(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(work, "source", "page.json"), "utf8")) as Record<string, unknown>;
}

interface DraftSlide {
  image: string;
  text: string;
  notes: string;
  narration: string;
  pause: number;
  skip: boolean;
}

async function readDraft(): Promise<{ text: string; slides: DraftSlide[] }> {
  const text = await readFile(join(work, "script.yaml"), "utf8");
  return { text, slides: (parse(text) as { slides: DraftSlide[] }).slides };
}

describe("URL の受け付け", () => {
  test("FETCH-001: banger.page の資料の形でない URL は、アクセスせずに unsupported-url で 2", async () => {
    for (const url of ["https://example.com/a/b", "http://banger.page/a/b", "https://banger.page/a", "https://banger.page/tags"]) {
      const { code, json } = await fetchJson(url);
      expect(code, url).toBe(2);
      expect(json.error.code, url).toBe("unsupported-url");
    }
    expect(banger.count()).toBe(0);
  });

  test("FETCH-021: /v/ のあとが1以上の整数でない URL は、アクセスせずに unsupported-url で 2", async () => {
    for (const url of ["https://banger.page/alice/talk/v/0", "https://banger.page/alice/talk/v/abc"]) {
      const { code, json } = await fetchJson(url);
      expect(code, url).toBe(2);
      expect(json.error.code, url).toBe("unsupported-url");
    }
    expect(banger.count()).toBe(0);
  });

  test(
    "FETCH-002: 末尾の /・クエリ・# を無視して user と slug を読む",
    async () => {
      for (const url of ["https://banger.page/alice/talk/", "https://banger.page/alice/talk?x=1#stop=3"]) {
        const { code } = await fetchJson(url, ["--force"]);
        expect(code, url).toBe(0);
        const page = await readPageJson();
        expect(page.user, url).toBe("alice");
        expect(page.slug, url).toBe("talk");
      }
    },
    BROWSER_TIMEOUT * 2,
  );

  test(
    "FETCH-004: 存在しない資料は not-found で 1、script.yaml を作らない",
    async () => {
      for (const url of ["https://banger.page/alice/none/v/1", "https://banger.page/alice/none"]) {
        const { code, json } = await fetchJson(url);
        expect(code, url).toBe(1);
        expect(json.error.code, url).toBe("not-found");
        expect(await exists(join(work, "script.yaml")), url).toBe(false);
        expect(await exists(join(work, "source")), url).toBe(false);
      }
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-016: iframe#deck のないページは deck-not-found で 1、script.yaml を作らない",
    async () => {
      for (const url of ["https://banger.page/alice/nodeck/v/1", "https://banger.page/alice/nodeck"]) {
        const { code, json } = await fetchJson(url);
        expect(code, url).toBe(1);
        expect(json.error.code, url).toBe("deck-not-found");
        expect(await exists(join(work, "script.yaml")), url).toBe(false);
      }
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-023: 資料本体が bang-root を持たないまま 30 秒たつと deck-not-found で 1、何も残さない",
    async () => {
      const { code, json } = await fetchJson("https://banger.page/alice/empty/v/1");
      expect(code).toBe(1);
      expect(json.error.code).toBe("deck-not-found");
      expect(json.error.message).toBe("資料本体が読み込まれませんでした（30 秒）");
      expect(await exists(join(work, "source", "deck.html"))).toBe(false);
      expect(await exists(join(work, "script.yaml"))).toBe(false);
    },
    BROWSER_TIMEOUT * 2,
  );
});

describe("資料の情報と資料本体", () => {
  test(
    "FETCH-003: 版を指定した URL では、その版の資料本体を保存する",
    async () => {
      const { code } = await fetchJson("https://banger.page/alice/talk/v/2");
      expect(code).toBe(0);
      expect((await readPageJson()).version).toBe(2);
      const deck = await readFile(join(work, "source", "deck.html"), "utf8");
      expect(deck).toContain("版2の本文");
      expect(deck).not.toContain("版1の本文");
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-022: 版の指定のない URL では最新の版を使い、url に版を含める",
    async () => {
      const { code } = await fetchJson("https://banger.page/alice/talk");
      expect(code).toBe(0);
      const page = await readPageJson();
      expect(page.version).toBe(2);
      expect(page.url).toBe("https://banger.page/alice/talk/v/2");
      expect(await readFile(join(work, "source", "deck.html"), "utf8")).toContain("版2の本文");
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-005 FETCH-015: page.json に資料の情報があり、deck.html に bang-root があり、--json に dir・script・slides・source がある",
    async () => {
      const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2");
      expect(code).toBe(0);
      const page = await readPageJson();
      expect(Object.keys(page)).toEqual(["url", "user", "slug", "version", "title", "lang", "author", "fetchedAt"]);
      expect(page).toMatchObject({
        url: "https://banger.page/alice/talk/v/2",
        user: "alice",
        slug: "talk",
        version: 2,
        title: "話の題名",
        author: "Alice Example",
        lang: "ja",
      });
      expect(new Date(page.fetchedAt as string).toISOString()).toBe(page.fetchedAt);
      const deck = await readFile(join(work, "source", "deck.html"), "utf8");
      expect(deck.startsWith("<!doctype html>")).toBe(true);
      expect(deck).toContain("<bang-root");
      expect(json.ok).toBe(true);
      expect(json.dir).toBe(work);
      expect(json.script).toBe(join(work, "script.yaml"));
      expect(json.slides).toBe(3);
      expect(json.source).toEqual(page);
    },
    BROWSER_TIMEOUT,
  );
});

describe("ストップごとのテキストと下書き", () => {
  test(
    "FETCH-007 FETCH-008 SCRIPT-002 SCRIPT-003 SCRIPT-004: ストップごとのテキスト・ノート・画像のパス・skip を下書きに書く",
    async () => {
      const { code } = await fetchJson("https://banger.page/alice/talk/v/2");
      expect(code).toBe(0);
      const { text, slides } = await readDraft();
      expect(slides).toHaveLength(3);
      expect(slides.map((slide) => slide.image)).toEqual(["slides/001.png", "slides/002.png", "slides/003.png"]);
      expect(slides[0]?.text).toBe("版2の本文\n一行目のテキスト\n二行目のテキスト");
      expect(slides[0]?.text).not.toContain("子のフレームのテキスト");
      expect(slides[1]?.text).toBe("二つ目のフレーム");
      expect(slides[1]?.notes).toBe("二つ目のノート");
      expect(slides[2]?.text).toBe("");
      expect(slides.map((slide) => slide.skip)).toEqual([false, false, true]);
      expect(slides.map((slide) => slide.narration)).toEqual(["", "", ""]);
      expect(text).toMatch(/^ {4}text: \|/m);
      expect(text.startsWith("# 各スライドの narration（台本）を書いてから、banger2movie render <このフォルダ> を実行してください。")).toBe(true);
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-009: --lang en では lang=\"ja\" の要素を使わず、lang=\"en\" と lang のない要素を使う",
    async () => {
      const { code } = await fetchJson("https://banger.page/alice/multi/v/1", ["--lang", "en"]);
      expect(code).toBe(0);
      const [slide] = (await readDraft()).slides;
      expect(slide?.text).toContain("English body");
      expect(slide?.text).toContain("共通の本文");
      expect(slide?.text).not.toContain("日本語の本文");
      expect(slide?.notes).toContain("English notes");
      expect(slide?.notes).not.toContain("日本語のノート");
      expect((await readPageJson()).lang).toBe("en");
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-019 FETCH-024: 資料にない言語は lang-not-found で 1、使える言語を示し、script.yaml を作らない",
    async () => {
      const { code, json } = await fetchJson("https://banger.page/alice/multi/v/1", ["--lang", "fr"]);
      expect(code).toBe(1);
      expect(json.error.code).toBe("lang-not-found");
      expect(json.error.message).toContain("使える言語: ja, en");
      expect(await exists(join(work, "script.yaml"))).toBe(false);
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-020: languages のない資料に --lang を付けると、注意を warnings に入れて 0",
    async () => {
      const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2", ["--lang", "en"]);
      expect(code).toBe(0);
      expect(json.warnings).toContain("注意: この資料は複数の言語を持たないため --lang は使いません");
    },
    BROWSER_TIMEOUT,
  );
});

describe("作業フォルダに台本があるとき", () => {
  test("FETCH-014: --force なしなら要求 0 回で script-exists、script.yaml は変わらない", async () => {
    await mkdir(work, { recursive: true });
    await writeFile(join(work, "script.yaml"), "# 人が書いた台本\n");
    const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2");
    expect(code).toBe(1);
    expect(json.error.code).toBe("script-exists");
    expect(banger.count()).toBe(0);
    expect(await readFile(join(work, "script.yaml"), "utf8")).toBe("# 人が書いた台本\n");
  });
});

describe("ブラウザの探索", () => {
  test("SNAP-006 SNAP-009: CHROME_PATH が存在しないパスなら、ほかに Chrome があっても browser-not-found で 1", async () => {
    const env = { CHROME_PATH: join(sandbox.root, "no-such-chrome"), PATH: process.env.PATH ?? "" };
    const { code, json, stderr } = await fetchJson("https://banger.page/alice/talk/v/2", [], env);
    expect(code).toBe(1);
    expect(json.error.code).toBe("browser-not-found");
    expect(stderr).toContain("CHROME_PATH で場所を指定できます");
    expect(banger.count()).toBe(0);
  });
});

describe("キャッシュと版", () => {
  test(
    "FETCH-006: 版を指定した URL の2回目は要求 0 回で deck.html が変わらず、--refresh では開き直して書き直す",
    async () => {
      const url = "https://banger.page/alice/talk/v/2";
      expect((await fetchJson(url)).code).toBe(0);
      const deckPath = join(work, "source", "deck.html");
      const old = new Date(Date.now() - 3_600_000);
      await utimes(deckPath, old, old);
      const before = (await stat(deckPath)).mtimeMs;
      banger.reset();
      expect((await fetchJson(url, ["--force"])).code).toBe(0);
      expect(banger.count()).toBe(0);
      expect((await stat(deckPath)).mtimeMs).toBe(before);
      expect((await fetchJson(url, ["--force", "--refresh"])).code).toBe(0);
      expect(banger.count("page")).toBeGreaterThan(0);
      expect((await stat(deckPath)).mtimeMs).not.toBe(before);
    },
    BROWSER_TIMEOUT * 3,
  );

  test(
    "FETCH-018: 版や言語が変わると資料のページを開いて画像を描き直す",
    async () => {
      expect((await fetchJson("https://banger.page/alice/talk/v/1")).code).toBe(0);
      const first = join(work, "slides", "001.png");
      const old = new Date(Date.now() - 3_600_000);
      await utimes(first, old, old);
      const before = (await stat(first)).mtimeMs;
      banger.reset();
      expect((await fetchJson("https://banger.page/alice/talk/v/2", ["--force"])).code).toBe(0);
      expect(banger.count("page")).toBeGreaterThan(0);
      expect((await readPageJson()).version).toBe(2);
      expect((await stat(first)).mtimeMs).not.toBe(before);
      expect(await exists(join(work, "slides", "003.png"))).toBe(true);
      expect((await readPng(first)).width).toBe(1920);

      expect((await fetchJson("https://banger.page/alice/multi/v/1", ["--force", "--lang", "ja"])).code).toBe(0);
      await utimes(first, old, old);
      banger.reset();
      expect((await fetchJson("https://banger.page/alice/multi/v/1", ["--force", "--lang", "en"])).code).toBe(0);
      expect(banger.count("page")).toBeGreaterThan(0);
      expect((await readPageJson()).lang).toBe("en");
      expect((await stat(first)).mtimeMs).toBeGreaterThan(old.getTime() + 1000);
    },
    BROWSER_TIMEOUT * 3,
  );

  test(
    "SCRIPT-001: fetch が書いた script.yaml を validate すると誤りなく 0 で、skip でないスライドが未記入になる",
    async () => {
      expect((await fetchJson("https://banger.page/alice/talk/v/2")).code).toBe(0);
      const result = await sandbox.run(["validate", work, "--json"]);
      expect(result.code, result.stderr).toBe(0);
      const json = parseSingleJson(result.stdout) as { ok: boolean; errors: unknown[]; missingNarration: number[] };
      expect(json.ok).toBe(true);
      expect(json.errors).toEqual([]);
      expect(json.missingNarration).toEqual([1, 2]);
    },
    BROWSER_TIMEOUT,
  );
});

describe("手元の資料", () => {
  let deck: string;

  beforeEach(async () => {
    deck = await writeLocalDeck(join(sandbox.root, "decks", "my-deck"));
  });

  function fetchLocal(extra: string[] = [], env: Record<string, string> = {}, target = deck): Promise<CliResult> {
    return fetchDeck(target, extra, env);
  }

  async function fetchLocalJson(extra: string[] = [], target = deck) {
    const result = await fetchLocal([...extra, "--json"], {}, target);
    return { ...result, json: parseSingleJson(result.stdout) as unknown as FetchJson };
  }

  test(
    "FETCH-025: --user 付きで取得すると、要求 0 回で画像・deck.html・script.yaml ができ、source が手元の資料の値になる",
    async () => {
      const result = await fetchLocal(["--user", "alice"]);
      expect(result.code, result.stderr).toBe(0);
      expect(banger.count()).toBe(0);
      for (const n of ["001", "002", "003"]) {
        const image = await readPng(join(work, "slides", `${n}.png`));
        expect([image.width, image.height]).toEqual([1920, 1080]);
      }
      expect(await readFile(join(work, "source", "deck.html"), "utf8")).toContain("<bang-root");
      const draft = parse(await readFile(join(work, "script.yaml"), "utf8")) as { source: Record<string, unknown>; slides: unknown[] };
      expect(draft.slides).toHaveLength(3);
      expect(draft.source.user).toBe("alice");
      expect(String(draft.source.url).startsWith("local:")).toBe(true);
      expect(draft.source.version).toBe(0);
      expect(draft.source.local).toBe(true);
      const validated = await sandbox.run(["validate", work, "--json"]);
      expect(validated.code, validated.stdout).toBe(0);
    },
    BROWSER_TIMEOUT,
  );

  test("FETCH-026: ユーザー名がなく --user もないと username-required で 2、script.yaml を作らない", async () => {
    const { code, json } = await fetchLocalJson();
    expect(code).toBe(2);
    expect(json.error.code).toBe("username-required");
    expect(await exists(join(work, "script.yaml"))).toBe(false);
  });

  test(
    "FETCH-027: --url を渡すと page.json と script.yaml の source.url がその URL になる",
    async () => {
      const { code } = await fetchLocalJson(["--user", "alice", "--url", "https://banger.page/alice/talk"]);
      expect(code).toBe(0);
      expect((await readPageJson()).url).toBe("https://banger.page/alice/talk");
      const draft = parse(await readFile(join(work, "script.yaml"), "utf8")) as { source: { url: string } };
      expect(draft.source.url).toBe("https://banger.page/alice/talk");
    },
    BROWSER_TIMEOUT,
  );

  test("FETCH-028: --url が資料の URL の形でなければ unsupported-url で 2、script.yaml を作らない", async () => {
    const { code, json } = await fetchLocalJson(["--user", "alice", "--url", "https://example.com/x"]);
    expect(code).toBe(2);
    expect(json.error.code).toBe("unsupported-url");
    expect(await exists(join(work, "script.yaml"))).toBe(false);
  });

  test(
    "FETCH-029: ユーザー名が bob でも --user alice --json なら、確認なしで 0 になり他人の資料の注意が出ない",
    async () => {
      expect((await sandbox.run(["config", "set", "username", "bob"])).code).toBe(0);
      const { code, stderr, json } = await fetchLocalJson(["--user", "alice"]);
      expect(code, stderr).toBe(0);
      expect(stderr).not.toContain("https://banger.page/terms");
      expect(JSON.stringify(json.warnings ?? [])).not.toContain("https://banger.page/terms");
    },
    BROWSER_TIMEOUT,
  );

  test(
    "FETCH-030: --force で取り直すと、同じ中身なら画像が変わらず、index.html を変えると描き直して contentHash が変わる",
    async () => {
      expect((await fetchLocal(["--user", "alice"])).code).toBe(0);
      const first = join(work, "slides", "001.png");
      const old = new Date(Date.now() - 3_600_000);
      await utimes(first, old, old);
      const before = (await stat(first)).mtimeMs;
      const hash = (await readPageJson()).contentHash;
      expect(typeof hash).toBe("string");
      expect((await fetchLocal(["--user", "alice", "--force"])).code).toBe(0);
      expect((await stat(first)).mtimeMs).toBe(before);
      expect((await readPageJson()).contentHash).toBe(hash);

      const changed: readonly (readonly [number, number, number])[] = [[250, 140, 0], LOCAL_COLORS[1]!, LOCAL_COLORS[2]!];
      await writeLocalDeck(deck, { colors: changed });
      const result = await fetchLocal(["--user", "alice", "--force"]);
      expect(result.code, result.stderr).toBe(0);
      expect((await stat(first)).mtimeMs).not.toBe(before);
      const center = (await readPng(first)).pixel(960, 540);
      expect(Math.abs(center[0] - 250)).toBeLessThanOrEqual(8);
      expect(Math.abs(center[2] - 0)).toBeLessThanOrEqual(8);
      expect((await readPageJson()).contentHash).not.toBe(hash);
    },
    BROWSER_TIMEOUT * 3,
  );

  test(
    "FETCH-032: deck.json の slug と <title> の接尾辞を除いた題名を使い、deck.json がなければフォルダ名が slug",
    async () => {
      const withJson = await writeLocalDeck(join(sandbox.root, "decks", "other"), { slug: "talk", title: "My Talk — banger.page" });
      expect((await fetchLocal(["--user", "alice"], {}, withJson)).code).toBe(0);
      const page = await readPageJson();
      expect(page.slug).toBe("talk");
      expect(page.title).toBe("My Talk");

      expect((await fetchLocal(["--user", "alice", "--force"])).code).toBe(0);
      expect((await readPageJson()).slug).toBe("my-deck");
    },
    BROWSER_TIMEOUT * 2,
  );

  test("FETCH-033: 存在しないパスと index.html のないフォルダは target-not-found で 2、script.yaml を作らない", async () => {
    const empty = join(sandbox.root, "decks", "empty");
    await mkdir(empty, { recursive: true });
    for (const target of [join(sandbox.root, "decks", "nothing"), empty]) {
      const { code, json } = await fetchLocalJson(["--user", "alice"], target);
      expect(code, target).toBe(2);
      expect(json.error.code, target).toBe("target-not-found");
      expect(await exists(join(work, "script.yaml")), target).toBe(false);
    }
  });

  test("FETCH-034: 資料の URL に --user・--url を付けると usage-error で 2、ページにアクセスしない", async () => {
    for (const extra of [["--user", "alice"], ["--url", "https://banger.page/alice/talk"]]) {
      const { code, json } = await fetchJson("https://banger.page/alice/talk/v/2", extra);
      expect(code, extra.join(" ")).toBe(2);
      expect(json.error.code, extra.join(" ")).toBe("usage-error");
    }
    expect(banger.count()).toBe(0);
  });
});
