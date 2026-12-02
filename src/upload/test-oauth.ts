import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** 単体テスト用の模した Google の OAuth のトークンの URL（`/token`）。受けた要求の本文を記録する。 */

export interface FakeOauth {
  /** `BANGER2MOVIE_GOOGLE_OAUTH_URL` に渡す値。 */
  url: string;
  /** `/token` に届いた要求の本文（form）。 */
  requests: URLSearchParams[];
  /** `/token` の応答を差し替える。省けば `FAKE_GRANT` を返す。 */
  token?: (res: ServerResponse, form: URLSearchParams) => void;
  close(): Promise<void>;
}

export const FAKE_ACCESS_TOKEN = "fake-new-access-token-not-real";
export const FAKE_REFRESH_TOKEN = "fake-new-refresh-token-not-real";

export async function startFakeOauth(): Promise<FakeOauth> {
  const fake: FakeOauth = {
    url: "",
    requests: [],
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method !== "POST" || url.pathname !== "/token") {
        res.writeHead(404).end();
        return;
      }
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      fake.requests.push(form);
      if (fake.token !== undefined) fake.token(res, form);
      else jsonResponse(res, 200, grantFor(form));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** 交換には refresh_token を付け、更新には付けない（Google と同じ）。 */
function grantFor(form: URLSearchParams): Record<string, unknown> {
  const base = { access_token: FAKE_ACCESS_TOKEN, expires_in: 3599, token_type: "Bearer" };
  return form.get("grant_type") === "authorization_code" ? { ...base, refresh_token: FAKE_REFRESH_TOKEN } : base;
}

export function jsonResponse(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

/** 認可の URL の問い合わせの文字列を、標準エラーの文章から取り出す。 */
export function authUrlFrom(stderr: string): URL | undefined {
  const line = stderr.split("\n").find((text) => /^https?:\/\/\S+[?&]state=/.test(text));
  return line === undefined ? undefined : new URL(line.trim());
}
