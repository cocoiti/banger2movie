import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { deckSrcFromHtml, resolveLatestVersion, versionFromDeckSrc } from "./page.js";

describe("versionFromDeckSrc", () => {
  test.each([
    ["https://banger.bangerusercontent.com/talk/v2/", 2],
    ["https://banger.bangerusercontent.com/talk/v12", 12],
    ["/talk/v3/", 3],
  ])("%s の版は %d", (src, version) => {
    expect(versionFromDeckSrc(src, "https://banger.page/alice/talk")).toBe(version);
  });

  test.each(["https://x.example/talk/", "https://x.example/talk/v0/", "", "https://x.example/talk/vx/"])(
    "%s は deck-not-found",
    (src) => {
      expect(() => versionFromDeckSrc(src, "https://banger.page/alice/talk")).toThrow(
        expect.objectContaining({ code: "deck-not-found" }),
      );
    },
  );
});

describe("deckSrcFromHtml", () => {
  test("iframe#deck の src を読み、ほかの iframe は見ない", () => {
    const html = `<main><iframe id="ad" src="/ad"></iframe><div id="player"><iframe id="deck" src="https://d.example/talk/v2/"></iframe></div></main>`;
    expect(deckSrcFromHtml(html)).toBe("https://d.example/talk/v2/");
    expect(deckSrcFromHtml("<main><iframe src='/x'></iframe></main>")).toBeUndefined();
  });
});

describe("resolveLatestVersion", () => {
  let server: Server;
  let origin: string;
  const requests: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      requests.push(req.url ?? "");
      if (req.url === "/alice/talk") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(`<iframe id="deck" src="http://127.0.0.1:1/talk/v2/"></iframe>`);
      } else if (req.url === "/alice/nodeck") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<p>no deck</p>");
      } else if (req.url === "/alice/broken") {
        res.writeHead(500);
        res.end();
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
    const error = await promise.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CliError);
    return (error as CliError).code;
  }

  test("ページの HTML を1回読んで iframe#deck の版を返す", async () => {
    requests.length = 0;
    expect(await resolveLatestVersion(`${origin}/alice/talk`)).toBe(2);
    expect(requests).toEqual(["/alice/talk"]);
  });

  test("404 は not-found、iframe#deck がなければ deck-not-found、ほかの失敗は fetch-failed", async () => {
    expect(await codeOf(resolveLatestVersion(`${origin}/alice/none`))).toBe("not-found");
    expect(await codeOf(resolveLatestVersion(`${origin}/alice/nodeck`))).toBe("deck-not-found");
    expect(await codeOf(resolveLatestVersion(`${origin}/alice/broken`))).toBe("fetch-failed");
    expect(await codeOf(resolveLatestVersion("http://127.0.0.1:1/alice/talk"))).toBe("fetch-failed");
  });
});
