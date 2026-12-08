import { access, chmod, mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { chromePathForTests, deckHtml, MockBanger } from "./helpers/banger.js";
import { parseSingleJson, Sandbox, type CliResult } from "./helpers/cli.js";
import { readPng } from "./helpers/png.js";
import { writeLocalDeck } from "./helpers/local-deck.js";

const BROWSER_TIMEOUT = 60_000;

const RED = [200, 30, 30] as const;
const GREEN = [30, 160, 60] as const;
const BLUE = [30, 60, 210] as const;
const ORANGE = [250, 140, 0] as const;
const HEADER = [255, 0, 255] as const;

function frame(id: string, color: readonly number[], inner = ""): string {
  return `<bang-frame id="${id}" style="background:rgb(${color.join(",")})">${inner}</bang-frame>`;
}

function deckOf(count: number, colors: readonly (readonly number[])[]): string {
  const frames = Array.from({ length: count }, (_, i) => frame(`f${i}`, colors[i % colors.length] as readonly number[])).join("\n");
  const stops = Array.from({ length: count }, (_, i) => `<bang-stop frame="f${i}"></bang-stop>`).join("");
  return deckHtml(`${frames}\n<bang-path>${stops}</bang-path>`);
}

const STEPS = deckHtml(`
${frame("f0", RED, `<div data-step="2" style="position:absolute;left:0;top:0;width:300px;height:300px;background:rgb(${ORANGE.join(",")})"></div>`)}
<bang-path><bang-stop frame="f0" steps="2"></bang-stop></bang-path>`);

let hang: Server;
let hangSockets: Set<Socket>;
let hangOrigin = "";
let banger: MockBanger;
let chromePath: string;
let sandbox: Sandbox;
let work: string;

beforeAll(async () => {
  hangSockets = new Set();
  // 応答しないサーバー（読み込みの終わらない画像）。
  hang = createServer(() => undefined);
  hang.on("connection", (socket) => {
    hangSockets.add(socket);
    socket.on("close", () => hangSockets.delete(socket));
  });
  await new Promise<void>((resolve) => hang.listen(0, "127.0.0.1", resolve));
  hangOrigin = `http://127.0.0.1:${(hang.address() as AddressInfo).port}`;

  banger = new MockBanger()
    .add({ user: "alice", slug: "three", version: 1, title: "三つ", html: deckOf(3, [RED, GREEN, BLUE]) })
    .add({ user: "alice", slug: "steps", version: 1, title: "段階", html: STEPS })
    .add({ user: "alice", slug: "grow", version: 1, title: "五つ", html: deckOf(5, [RED, GREEN, BLUE]) })
    .add({ user: "alice", slug: "grow", version: 2, title: "三つ", html: deckOf(3, [RED, GREEN, BLUE]) })
    .add({
      user: "alice",
      slug: "hang",
      version: 1,
      title: "終わらない",
      html: deckHtml(`
${frame("f0", RED)}
${frame("f1", GREEN, `<img src="${hangOrigin}/never.png" alt="">`)}
<bang-path><bang-stop frame="f0"></bang-stop><bang-stop frame="f1"></bang-stop></bang-path>`),
    });
  await banger.start();
  chromePath = await chromePathForTests();
});

afterAll(async () => {
  await banger.stop();
  for (const socket of hangSockets) socket.destroy();
  await new Promise((resolve) => hang.close(resolve));
});

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  banger.reset();
  // 資料はどれも alice のものなので、他人の資料の注意と確認に止められないよう、使う人を alice にしておく。
  await sandbox.setUsername("alice");
});

afterEach(async () => {
  await sandbox.dispose();
});

function fetchDeck(url: string, extra: string[] = [], env: Record<string, string> = {}): Promise<CliResult> {
  return sandbox.run(["fetch", url, "--out", work, ...extra], {
    env: { BANGER2MOVIE_BANGER_ORIGIN: banger.pageOrigin, CHROME_PATH: chromePath, ...env },
  });
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

const slide = (n: number): string => join(work, "slides", `${String(n).padStart(3, "0")}.png`);

describe("スライドの画像", () => {
  test(
    "SNAP-001 SNAP-002 SNAP-004: 3つのストップが 1920x1080 の PNG になり、中心はストップの背景色で、ヘッダーの色が写らない",
    async () => {
      const result = await fetchDeck("https://banger.page/alice/three/v/1");
      expect(result.code, result.stderr).toBe(0);
      const colors = [RED, GREEN, BLUE];
      for (const [i, color] of colors.entries()) {
        const image = await readPng(slide(i + 1));
        expect([image.width, image.height]).toEqual([1920, 1080]);
        const center = image.pixel(960, 540);
        for (const c of [0, 1, 2]) expect(Math.abs((center[c] as number) - color[c]!), `slide ${i + 1}`).toBeLessThanOrEqual(8);
        expect(image.hasColor(HEADER), `slide ${i + 1} にヘッダーの色`).toBe(false);
      }
    },
    BROWSER_TIMEOUT,
  );

  test(
    "SNAP-003: steps=\"2\" のストップは最後の段階でしか見えない要素が写る",
    async () => {
      const result = await fetchDeck("https://banger.page/alice/steps/v/1");
      expect(result.code, result.stderr).toBe(0);
      expect((await readPng(slide(1))).hasColor(ORANGE)).toBe(true);
    },
    BROWSER_TIMEOUT,
  );
});

describe("キャッシュと描き直し", () => {
  test(
    "SNAP-005: 同じ URL を --force で取得し直しても画像の更新日時が変わらない",
    async () => {
      const url = "https://banger.page/alice/three/v/1";
      expect((await fetchDeck(url)).code).toBe(0);
      const old = new Date(Date.now() - 3_600_000);
      for (const n of [1, 2, 3]) await utimes(slide(n), old, old);
      const before = await Promise.all([1, 2, 3].map(async (n) => (await stat(slide(n))).mtimeMs));
      const second = await fetchDeck(url, ["--force"]);
      expect(second.code, second.stderr).toBe(0);
      const after = await Promise.all([1, 2, 3].map(async (n) => (await stat(slide(n))).mtimeMs));
      expect(after).toEqual(before);
    },
    BROWSER_TIMEOUT * 2,
  );

  test(
    "SNAP-007: 画像が欠けていれば、資料のページを開いて全ストップの画像をそろえる",
    async () => {
      const url = "https://banger.page/alice/three/v/1";
      expect((await fetchDeck(url)).code).toBe(0);
      await rm(slide(2));
      banger.reset();
      const second = await fetchDeck(url, ["--force"]);
      expect(second.code, second.stderr).toBe(0);
      expect(banger.count("page")).toBeGreaterThan(0);
      for (const n of [1, 2, 3]) expect(await exists(slide(n)), `slide ${n}`).toBe(true);
    },
    BROWSER_TIMEOUT * 2,
  );

  test(
    "SNAP-008: 5つから3つのストップの版にすると、slides/ に 001〜003 だけが残る",
    async () => {
      expect((await fetchDeck("https://banger.page/alice/grow/v/1")).code).toBe(0);
      expect(await readdir(join(work, "slides"))).toHaveLength(5);
      const second = await fetchDeck("https://banger.page/alice/grow/v/2", ["--force"]);
      expect(second.code, second.stderr).toBe(0);
      expect((await readdir(join(work, "slides"))).sort()).toEqual(["001.png", "002.png", "003.png"]);
    },
    BROWSER_TIMEOUT * 2,
  );
});

describe("描けなかったとき", () => {
  test(
    "SNAP-010: 読み込みの終わらない画像があると snapshot-failed で 1、script.yaml と slides/ を作らない",
    async () => {
      await mkdir(work, { recursive: true });
      const result = await fetchDeck("https://banger.page/alice/hang/v/1", ["--json"], { BANGER2MOVIE_SNAPSHOT_TIMEOUT_MS: "1500" });
      expect(result.code, result.stderr).toBe(1);
      const json = parseSingleJson(result.stdout) as { error: { code: string; message: string } };
      expect(json.error.code).toBe("snapshot-failed");
      expect(json.error.message.startsWith("ストップ 2 を描けませんでした: ")).toBe(true);
      expect(await exists(join(work, "script.yaml"))).toBe(false);
      expect(await exists(join(work, "slides"))).toBe(false);
    },
    BROWSER_TIMEOUT,
  );

  test(
    "SNAP-010: 前回の作業フォルダがあるとき、描けなくてもその中身は変わらない",
    async () => {
      expect((await fetchDeck("https://banger.page/alice/three/v/1")).code).toBe(0);
      const snapshot = async (): Promise<string[]> => {
        const names = [...(await readdir(work, { recursive: true }))].sort();
        return Promise.all(names.map(async (name) => `${name}:${(await stat(join(work, name))).mtimeMs}`));
      };
      const before = await snapshot();
      const result = await fetchDeck("https://banger.page/alice/hang/v/1", ["--force", "--json"], { BANGER2MOVIE_SNAPSHOT_TIMEOUT_MS: "1500" });
      expect(result.code, result.stderr).toBe(1);
      expect(await snapshot()).toEqual(before);
    },
    BROWSER_TIMEOUT * 2,
  );
});

describe("ブラウザを起動できないとき・見つからないとき", () => {
  async function failingChrome(): Promise<string> {
    const path = join(sandbox.root, "failing-chrome.sh");
    await writeFile(path, "#!/bin/sh\nexit 1\n");
    await chmod(path, 0o755);
    return path;
  }
  const treeOf = async (): Promise<string[]> => {
    const names = [...(await readdir(work, { recursive: true }))].sort();
    return Promise.all(names.map(async (name) => `${name}:${(await stat(join(work, name))).mtimeMs}`));
  };

  test(
    "SNAP-012: すぐ終わるブラウザは browser-failed で 1、script.yaml と slides/ を作らない",
    async () => {
      await mkdir(work, { recursive: true });
      const result = await fetchDeck("https://banger.page/alice/three/v/1", ["--json"], { CHROME_PATH: await failingChrome() });
      expect(result.code, result.stderr).toBe(1);
      const json = parseSingleJson(result.stdout) as { error: { code: string; message: string } };
      expect(json.error.code).toBe("browser-failed");
      expect(json.error.message.startsWith("ブラウザを起動できませんでした（")).toBe(true);
      expect(await exists(join(work, "script.yaml"))).toBe(false);
      expect(await exists(join(work, "slides"))).toBe(false);
    },
    BROWSER_TIMEOUT,
  );

  test(
    "SNAP-012: 前回の作業フォルダがあるとき、--force で起動できなくてもその中身は変わらない",
    async () => {
      expect((await fetchDeck("https://banger.page/alice/three/v/1")).code).toBe(0);
      const before = await treeOf();
      const result = await fetchDeck("https://banger.page/alice/three/v/2", ["--force", "--json"], { CHROME_PATH: await failingChrome() });
      expect(result.code, result.stderr).toBe(1);
      const json = parseSingleJson(result.stdout) as { error: { code: string; message: string } };
      expect(json.error.code).toBe("browser-failed");
      expect(json.error.message.startsWith("ブラウザを起動できませんでした（")).toBe(true);
      expect(await treeOf()).toEqual(before);
    },
    BROWSER_TIMEOUT * 2,
  );

  test(
    "SNAP-013: 起動できないとき --json あり・なしで標準エラーに案内が出て、--json の標準出力は JSON 1つ",
    async () => {
      const env = { CHROME_PATH: await failingChrome() };
      for (const extra of [["--json"], []]) {
        const result = await fetchDeck("https://banger.page/alice/three/v/1", extra, env);
        expect(result.code, result.stderr).toBe(1);
        expect(result.stderr).toContain("CHROME_PATH で別の Chrome を指定できます");
        expect(result.stderr).toContain("root やコンテナなど、サンドボックスが使えない環境では起動できないことがあります");
        if (extra.length > 0) parseSingleJson(result.stdout);
      }
    },
    BROWSER_TIMEOUT * 2,
  );

  test(
    "SNAP-006 SNAP-014: ブラウザが見つからないとき browser-not-found で 1、Google Chrome の .deb の入れ方が出て chromium-browser の apt は出ない",
    async () => {
      const env = { CHROME_PATH: join(sandbox.root, "no-such-chrome") };
      for (const extra of [["--json"], []]) {
        const result = await fetchDeck("https://banger.page/alice/three/v/1", extra, env);
        expect(result.code, result.stderr).toBe(1);
        if (extra.length > 0) {
          expect((parseSingleJson(result.stdout) as { error: { code: string } }).error.code).toBe("browser-not-found");
        }
        expect(result.stderr).toContain("Ubuntu: https://www.google.com/chrome/ から Google Chrome の .deb を落として");
        expect(result.stderr).toContain("CHROME_PATH で場所を指定できます");
        expect(result.stderr).not.toContain("sudo apt install chromium-browser");
      }
    },
    BROWSER_TIMEOUT,
  );
});

describe("手元の資料の画像", () => {
  test(
    "SNAP-011: 背景色の違う3ストップの手元の資料は、1920x1080 で中心がストップの背景色になる",
    async () => {
      const colors = [RED, GREEN, BLUE];
      const deck = await writeLocalDeck(join(sandbox.root, "decks", "colors"), { colors });
      const result = await sandbox.run(["fetch", deck, "--out", work, "--user", "alice"], {
        env: { BANGER2MOVIE_BANGER_ORIGIN: banger.pageOrigin, CHROME_PATH: chromePath },
      });
      expect(result.code, result.stderr).toBe(0);
      for (const [i, color] of colors.entries()) {
        const image = await readPng(slide(i + 1));
        expect([image.width, image.height]).toEqual([1920, 1080]);
        const center = image.pixel(960, 540);
        for (const c of [0, 1, 2]) expect(Math.abs((center[c] as number) - color[c]!), `slide ${i + 1}`).toBeLessThanOrEqual(8);
      }
    },
    BROWSER_TIMEOUT,
  );
});
