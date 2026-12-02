import { UsageError } from "../errors.js";

/** 資料の URL のホスト（docs/spec/fetch.md の「用語」）。 */
export const BANGER_ORIGIN = "https://banger.page";

/** 接続先の banger.page を替える環境変数（docs/spec/operations.md の「外のサービスの差し替え」）。 */
export const BANGER_ORIGIN_ENV = "BANGER2MOVIE_BANGER_ORIGIN";

/** 資料の URL から読んだもの。 */
export interface DeckRef {
  user: string;
  slug: string;
  /** URL で版を指定していなければ undefined。 */
  version: number | undefined;
}

/**
 * 資料の URL を文字列だけで判定する（docs/spec/fetch.md の「URL の受け付け」）。
 * 末尾の `/`、クエリ、`#` 以降は無視する。形に合わなければ終了コード 2、`unsupported-url` の誤りを投げる。
 */
export function parseDeckUrl(input: string): DeckRef {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw unsupported(input);
  }
  if (url.origin !== BANGER_ORIGIN || url.username !== "" || url.password !== "") throw unsupported(input);
  const path = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  const segments = path.split("/").slice(1);
  if (segments.some((segment) => segment === "")) throw unsupported(input);
  const [user, slug, v, version] = segments;
  if (user === undefined || slug === undefined) throw unsupported(input);
  if (segments.length === 2) return { user, slug, version: undefined };
  if (segments.length === 4 && v === "v" && version !== undefined && /^[1-9][0-9]*$/.test(version)) {
    const number = Number(version);
    if (Number.isSafeInteger(number)) return { user, slug, version: number };
  }
  throw unsupported(input);
}

/** 資料の正規の URL `https://banger.page/<ユーザー名>/<スラッグ>/v/<版>`。 */
export function canonicalUrl(ref: DeckRef & { version: number }): string {
  return deckUrl(ref);
}

/** 資料の URL（版の指定がなければ `https://banger.page/<ユーザー名>/<スラッグ>`）。末尾の `/`・クエリ・`#` は付けない。 */
export function deckUrl(ref: DeckRef): string {
  return `${BANGER_ORIGIN}${deckPath(ref)}`;
}

/**
 * 資料のページを開くときの URL。接続先は `BANGER2MOVIE_BANGER_ORIGIN` があればその origin にする。
 * `lang` を渡すと `?lang=<言語>` を付ける（ページが資料本体の iframe に同じ言語を渡す。
 * docs/adr/2026-12-02-snapshot-fill-viewport-and-goto-api.md）。
 */
export function pageUrl(ref: DeckRef, env: NodeJS.ProcessEnv, lang?: string): string {
  const query = lang === undefined ? "" : `?${new URLSearchParams({ lang }).toString()}`;
  return `${connectOrigin(env)}${deckPath(ref)}${query}`;
}

/** 接続先の origin。環境変数が空でなければその origin、なければ `https://banger.page`。 */
export function connectOrigin(env: NodeJS.ProcessEnv): string {
  const value = env[BANGER_ORIGIN_ENV];
  if (value === undefined || value === "") return BANGER_ORIGIN;
  try {
    const origin = new URL(value).origin;
    if (origin !== "null") return origin;
  } catch {
    // 下で誤りにする。
  }
  throw new UsageError(`${BANGER_ORIGIN_ENV} が origin の URL ではありません: ${value}`);
}

function deckPath(ref: DeckRef): string {
  const base = `/${ref.user}/${ref.slug}`;
  return ref.version === undefined ? base : `${base}/v/${ref.version}`;
}

function unsupported(input: string): UsageError {
  return new UsageError(
    `資料の URL ではありません: ${input}（https://banger.page/<ユーザー名>/<スラッグ> か .../v/<版> の形にしてください）`,
    "unsupported-url",
  );
}
