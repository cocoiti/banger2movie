import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { findChrome } from "../../src/fetch/chrome.js";

/**
 * 模した banger.page（docs/spec/operations.md の「外のサービスの差し替え」）。
 * 資料のページの origin と資料本体の origin の2つの HTTP サーバーを立てる。
 * 資料本体は資料のページの `iframe#deck` から読み込まれ、直接開くと資料のページへ転送する。
 * ページの作りは実際の banger.page（2026-12-02 確認）をまねる。
 */

export interface RecordedRequest {
  server: "page" | "deck";
  method: string;
  path: string;
}

interface MockDeck {
  user: string;
  slug: string;
  version: number;
  title: string;
  /** 資料本体の HTML。undefined なら iframe#deck のないページにする。 */
  html: string | undefined;
}

export class MockBanger {
  readonly requests: RecordedRequest[] = [];
  private readonly decks: MockDeck[] = [];
  private pageServer: Server | undefined;
  private deckServer: Server | undefined;
  pageOrigin = "";
  deckOrigin = "";

  /** 資料を加える。同じユーザー名とスラッグのうち、版の大きいものが最新になる。 */
  add(deck: MockDeck): this {
    this.decks.push(deck);
    return this;
  }

  async start(): Promise<void> {
    this.pageServer = createServer((req, res) => this.handlePage(req, res));
    this.deckServer = createServer((req, res) => this.handleDeck(req, res));
    this.pageOrigin = await listen(this.pageServer);
    this.deckOrigin = await listen(this.deckServer);
  }

  async stop(): Promise<void> {
    for (const server of [this.pageServer, this.deckServer]) {
      if (server === undefined) continue;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  /** 記録した要求の数。 */
  count(server?: "page" | "deck"): number {
    return this.requests.filter((request) => server === undefined || request.server === server).length;
  }

  reset(): void {
    this.requests.length = 0;
  }

  private handlePage(req: IncomingMessage, res: ServerResponse): void {
    const path = new URL(req.url ?? "/", this.pageOrigin).pathname;
    this.requests.push({ server: "page", method: req.method ?? "GET", path });
    const match = /^\/([^/]+)\/([^/]+)(?:\/v\/([0-9]+))?\/?$/.exec(path);
    const deck = match === null ? undefined : this.find(match[1] as string, match[2] as string, match[3]);
    if (deck === undefined) {
      send(res, 404, "<!doctype html><title>404</title><h1>ページが見つかりません</h1>");
      return;
    }
    send(res, 200, this.renderPage(deck));
  }

  private handleDeck(req: IncomingMessage, res: ServerResponse): void {
    const path = new URL(req.url ?? "/", this.deckOrigin).pathname;
    this.requests.push({ server: "deck", method: req.method ?? "GET", path });
    const match = /^\/([^/]+)\/v([0-9]+)\/$/.exec(path);
    const deck = match === null ? undefined : this.decks.find((d) => d.slug === match[1] && String(d.version) === match[2]);
    if (deck === undefined || deck.html === undefined) {
      send(res, 404, "not found");
      return;
    }
    // iframe からでなく直接開いたときは、実際の banger.page と同じく資料のページへ転送する。
    if (req.headers["sec-fetch-dest"] !== "iframe") {
      res.writeHead(302, { location: `${this.pageOrigin}/${deck.user}/${deck.slug}/v/${deck.version}` });
      res.end();
      return;
    }
    send(res, 200, deck.html);
  }

  private find(user: string, slug: string, version: string | undefined): MockDeck | undefined {
    const candidates = this.decks.filter((deck) => deck.user === user && deck.slug === slug);
    if (version !== undefined) return candidates.find((deck) => String(deck.version) === version);
    return candidates.sort((a, b) => b.version - a.version)[0];
  }

  private renderPage(deck: MockDeck): string {
    const canonical = `https://banger.page/${deck.user}/${deck.slug}/v/${deck.version}`;
    const iframe =
      deck.html === undefined
        ? ""
        : `<iframe id="deck" src="${this.deckOrigin}/${deck.slug}/v${deck.version}/" sandbox="allow-scripts allow-same-origin" style="width:100%;height:100%;border:0"></iframe>`;
    return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>${deck.title} - banger</title></head>
<body style="margin:0">
<nav class="site-nav" style="background:#ff00ff">banger</nav>
<main>
  <section class="deck">
    <header class="deck-head">
      <h1 class="heading-1">${deck.title}</h1>
      <a class="author" href="/${deck.user}">
        <span class="identity-name"><strong>Alice Example</strong><span class="badge">PRO</span></span>
        <span class="identity-handle">@${deck.user}</span>
      </a>
    </header>
    <div class="player" id="player" data-wrapper-url="${canonical}" style="width:1920px;height:1080px">${iframe}</div>
  </section>
</main>
</body></html>`;
  }
}

/**
 * 模した資料の実行部分。実際の banger.page の資料本体と同じく、`bang-root` に `goto(<ストップ>, <段階 | "last">)` と
 * `getState()` を持たせる（docs/adr/2026-12-02-snapshot-fill-viewport-and-goto-api.md）。
 * ストップのフレームだけを画面いっぱいに見せ、`data-step` の要素はその段階になるまで隠す。
 */
const MOCK_RUNTIME = `<style>
html, body { margin: 0; height: 100%; }
bang-root { display: block; position: relative; width: 100%; height: 100%; overflow: hidden; }
bang-frame { display: none; position: absolute; inset: 0; }
bang-frame[data-active] { display: block; }
bang-frame bang-frame, bang-path, bang-notes { display: none; }
[data-step][data-hidden] { visibility: hidden; }
</style>
<script>
customElements.define("bang-root", class extends HTMLElement {
  connectedCallback() {
    this.state = { stop: 0, step: 0 };
    this.stops = [...this.querySelectorAll("bang-path bang-stop")];
    this.show();
  }
  async goto(stop, step) {
    const target = this.stops[stop];
    const steps = Number(target?.getAttribute("steps") ?? 0);
    this.state = { stop, step: step === "last" ? steps : step };
    this.show();
  }
  getState() {
    return { ...this.state };
  }
  show() {
    const target = this.stops[this.state.stop];
    const id = target?.getAttribute("frame");
    for (const frame of this.querySelectorAll("bang-frame")) frame.toggleAttribute("data-active", frame.id === id);
    for (const el of this.querySelectorAll("[data-step]")) el.toggleAttribute("data-hidden", Number(el.dataset.step) > this.state.step);
  }
});
</script>`;

/** 資料本体の HTML。 */
export function deckHtml(body: string, options: { languages?: string; lang?: string } = {}): string {
  const languages = options.languages === undefined ? "" : ` languages="${options.languages}"`;
  return `<!doctype html>
<html lang="${options.lang ?? "ja"}"><head><meta charset="utf-8"><title>deck</title></head>
<body><bang-root${languages}>
${body}
</bang-root>${MOCK_RUNTIME}</body></html>`;
}

/** 受け入れテストの子プロセスに渡す CHROME_PATH（テストを動かす環境の Chrome）。 */
export async function chromePathForTests(): Promise<string> {
  return findChrome({ env: process.env, platform: process.platform });
}

function send(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  res.end(body);
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
}
