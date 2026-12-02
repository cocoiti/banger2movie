import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * 模した Google の OAuth（docs/spec/operations.md の「外のサービスの差し替え」）。
 * トークンの URL（`/token`）への要求を記録し、`grant_type` に応じた応答を返す。
 */

export interface FakeOAuthRequest {
  method: string;
  path: string;
  params: URLSearchParams;
}

export interface FakeOAuth {
  url: string;
  requests: FakeOAuthRequest[];
  /** 応答を差し替える。省けば既定の成功の応答。 */
  respond?: (params: URLSearchParams, res: import("node:http").ServerResponse) => void;
  /** `grant_type` が一致した要求。 */
  grants(type: string): FakeOAuthRequest[];
  close(): Promise<void>;
}

export const ISSUED_ACCESS = "ya29.oauth-issued-access-token";
export const ISSUED_REFRESH = "1//oauth-issued-refresh-token";

export async function startFakeOAuth(): Promise<FakeOAuth> {
  const fake: FakeOAuth = {
    url: "",
    requests: [],
    grants: (type) => fake.requests.filter((r) => r.params.get("grant_type") === type),
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      fake.requests.push({ method: req.method ?? "", path: url.pathname, params });
      if (req.method === "POST" && url.pathname === "/token") {
        if (fake.respond !== undefined) return fake.respond(params, res);
        const body: Record<string, unknown> = { access_token: ISSUED_ACCESS, expires_in: 3600, token_type: "Bearer", scope: "https://www.googleapis.com/auth/youtube.upload" };
        if (params.get("grant_type") === "authorization_code") body.refresh_token = ISSUED_REFRESH;
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** `invalid_grant` の応答。 */
export function invalidGrant(_params: URLSearchParams, res: import("node:http").ServerResponse): void {
  res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }));
}
