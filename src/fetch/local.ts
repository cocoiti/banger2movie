import { createHash } from "node:crypto";
import { createReadStream, type Stats } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { UsageError } from "../errors.js";
import { readDeckTitles } from "./deck-text.js";

/**
 * 手元の資料（docs/spec/fetch.md の「手元の資料」）。資料のフォルダを 127.0.0.1 で配り、
 * ヘッドレスブラウザで入口の HTML を開く（docs/adr/2026-12-02-upload-local-source-url.md）。
 */

/** 手元の資料の入口の既定の名前。 */
export const LOCAL_ENTRY = "index.html";

/** 手元の資料の `source.url` の接頭辞。 */
export const LOCAL_URL_PREFIX = "local:";

/** 資料のフォルダのスラッグを書くファイル（資料のフォルダからの相対）。 */
export const DECK_JSON = join(".banger", "deck.json");

/** `fetch` の引数が手元の資料のパスか（`http://`・`https://` で始まらない）。 */
export function isLocalTarget(target: string): boolean {
  return !/^https?:\/\//i.test(target);
}

/** 手元の資料の場所。 */
export interface LocalDeck {
  /** 資料のフォルダの絶対パス（渡されたパスから解決したもの。`source.url` に使う）。 */
  dir: string;
  /** 入口の HTML の、資料のフォルダの中の名前。 */
  entry: string;
}

/**
 * 渡されたパスを、資料のフォルダと入口の HTML に解決する。中に `index.html` のあるフォルダか、拡張子が `.html` のファイル。
 * それ以外（空・存在しない・`index.html` のないフォルダ・`.html` でないファイル・ドットで始まる名前のファイル）は
 * 終了コード 2、`target-not-found` の誤りを投げる。
 */
export async function resolveLocalDeck(target: string, cwd: string): Promise<LocalDeck> {
  if (target === "") throw targetNotFound(target, "パスが空です");
  const path = resolve(cwd, target);
  const found = await statOrUndefined(path);
  if (found === undefined) throw targetNotFound(target, "パスがありません");
  if (found.isDirectory()) {
    if ((await statOrUndefined(join(path, LOCAL_ENTRY)))?.isFile() !== true) {
      throw targetNotFound(target, `フォルダに ${LOCAL_ENTRY} がありません`);
    }
    return { dir: path, entry: LOCAL_ENTRY };
  }
  const name = basename(path);
  if (!found.isFile() || extname(name).toLowerCase() !== ".html" || name.startsWith(".")) {
    throw targetNotFound(target, "index.html のあるフォルダか .html のファイルを渡してください");
  }
  return { dir: dirname(path), entry: name };
}

function targetNotFound(target: string, why: string): UsageError {
  return new UsageError(`手元の資料が見つかりません: ${target}（${why}）`, "target-not-found");
}

/**
 * 資料のフォルダのスラッグ。`.banger/deck.json` に空でない文字列の `slug` があればその値、なければフォルダの名前。
 * 作業フォルダの既定の名前に使うため、区切り（`/`・`\`）を含む値や `.` で始まる値は使わずにフォルダの名前にする。
 */
export async function localSlug(dir: string): Promise<string> {
  let slug: unknown;
  try {
    slug = (JSON.parse(await readFile(join(dir, DECK_JSON), "utf8")) as { slug?: unknown } | null)?.slug;
  } catch {
    slug = undefined;
  }
  if (typeof slug === "string" && slug.trim() !== "" && !/[/\\]/.test(slug) && !slug.startsWith(".")) return slug;
  return basename(dir);
}

/** 資料本体の題名の末尾の ` — banger.page`（前後の空白と `—`・`-`・`|` の区切りを含む）。 */
const SITE_SUFFIX = /\s*[—\-|]\s*banger\.page\s*$/i;

/**
 * 手元の資料の題名。`<title>` から末尾の ` — banger.page` を除いたもの。空なら最初の `bang-title`、それもなければ `fallback`。
 */
export function localTitle(deckHtml: string, fallback: string): string {
  const { documentTitle, bangTitle } = readDeckTitles(deckHtml);
  const title = documentTitle?.replace(SITE_SUFFIX, "").trim();
  if (title !== undefined && title !== "") return title;
  if (bangTitle !== undefined && bangTitle !== "") return bangTitle;
  return fallback;
}

/**
 * 資料のフォルダの中身の SHA-256（16進の小文字）。配る HTTP が返すものと同じ範囲（ドットで始まる名前と、
 * シンボリックリンクでフォルダの外に出るものを除く）のファイルの、相対パスと内容から求める。
 */
export async function contentHash(dir: string): Promise<string> {
  const root = await realpath(dir);
  const files: { path: string; digest: string }[] = [];
  const visited = new Set<string>();
  const walk = async (real: string, rel: string[]): Promise<void> => {
    // シンボリックリンクで同じフォルダを2回たどらない（輪になっているとき止まるため）。
    if (visited.has(real)) return;
    visited.add(real);
    for (const name of (await readdir(real)).sort()) {
      if (name.startsWith(".")) continue;
      const target = await realpathInside(root, join(real, name));
      if (target === undefined) continue;
      const info = await statOrUndefined(target);
      if (info?.isDirectory() === true) await walk(target, [...rel, name]);
      else if (info?.isFile() === true) {
        files.push({ path: [...rel, name].join("/"), digest: createHash("sha256").update(await readFile(target)).digest("hex") });
      }
    }
  };
  await walk(root, []);
  const hash = createHash("sha256");
  for (const file of files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(`${file.path}\0${file.digest}\n`);
  }
  return hash.digest("hex");
}

/** 配る HTTP。`origin` は `http://127.0.0.1:<ポート>`。 */
export interface DeckServer {
  origin: string;
  /** 待ち受けをやめ、つながっている接続も閉じる。2回呼んでもよい。 */
  close(): Promise<void>;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

/**
 * 資料のフォルダを 127.0.0.1 の空いているポートで、読み取りだけの HTTP（GET・HEAD）で配る。
 * フォルダの外を指すパスと、区切りのどれかが `.` で始まるパスには 404 を返す。
 */
export async function serveDeckFolder(dir: string): Promise<DeckServer> {
  const root = await realpath(dir);
  const server = createServer((req, res) => {
    handle(root, req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });
  const { port } = server.address() as AddressInfo;
  let closing: Promise<void> | undefined;
  return {
    origin: `http://127.0.0.1:${port}`,
    close() {
      closing ??= new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}

async function handle(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  const file = await resolveServedFile(root, req.url ?? "");
  if (file === undefined) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  res.writeHead(200, {
    "Content-Type": CONTENT_TYPES[extname(file.path).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": file.size,
    "Cache-Control": "no-store",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  await pipeline(createReadStream(file.path), res);
}

/**
 * 要求のパス（クエリと `#` 以降を除く）を資料のフォルダの中のファイルに解決する。配らないものは undefined。
 * `..` などの正規化は行わず、区切りごとに復号してから、空（`//`）・`.` で始まる・区切り（`/`・`\`）を含むものを断る。
 * 末尾が `/` なら、そのフォルダの `index.html` を返す。`root` は実際のパス（realpath）で渡す。
 */
export async function resolveServedFile(root: string, requestUrl: string): Promise<{ path: string; size: number } | undefined> {
  const rawPath = requestUrl.split(/[?#]/, 1)[0] as string;
  if (!rawPath.startsWith("/")) return undefined;
  const segments = rawPath.slice(1).split("/");
  if (segments[segments.length - 1] === "") segments[segments.length - 1] = LOCAL_ENTRY;
  const names: string[] = [];
  for (const segment of segments) {
    let name: string;
    try {
      name = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    if (name === "" || name.startsWith(".") || /[/\\\0]/.test(name)) return undefined;
    names.push(name);
  }
  const target = await realpathInside(root, join(root, ...names));
  if (target === undefined) return undefined;
  const info = await statOrUndefined(target);
  if (info?.isFile() !== true) return undefined;
  return { path: target, size: info.size };
}

/**
 * `path` の実際のパスが `root`（実際のパス）の中にあればそれを返す。なければ、外に出るなら、
 * シンボリックリンクの先がドットで始まる名前の中なら undefined。
 */
async function realpathInside(root: string, path: string): Promise<string | undefined> {
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    return undefined;
  }
  const rel = relative(root, real);
  if (rel === "" || resolve(root, rel) !== real) return undefined;
  if (rel.split(sep).some((name) => name.startsWith("."))) return undefined;
  return real;
}

async function statOrUndefined(path: string): Promise<Stats | undefined> {
  try {
    return await stat(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}
