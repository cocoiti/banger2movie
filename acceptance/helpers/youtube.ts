import { execFile } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";

/**
 * 模した YouTube Data API（docs/spec/operations.md の「外のサービスの差し替え」）。
 * 再開可能なアップロードを受け、受けた要求を記録する。
 */

const run = promisify(execFile);

export interface FakeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface Snippet {
  title: string;
  description: string;
}

export interface FakeYoutube {
  url: string;
  requests: FakeRequest[];
  /** 本体（PUT）の応答を差し替える。省けば `{"id": VIDEO_ID}` を返す。 */
  put?: (res: ServerResponse) => void;
  /** アップロードの開始（POST）の要求の本文（動画の情報）。 */
  started(): { snippet: Snippet; status: { privacyStatus: string } }[];
  close(): Promise<void>;
}

export const VIDEO_ID = "acceptVid01";

export async function startFakeYoutube(): Promise<FakeYoutube> {
  const fake: FakeYoutube = {
    url: "",
    requests: [],
    started: () => fake.requests.filter((r) => r.method === "POST").map((r) => JSON.parse(r.body.toString("utf8"))),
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
      fake.requests.push({ method: req.method ?? "", path: url.pathname, query: url.searchParams, headers: req.headers, body: Buffer.concat(chunks) });
      if (req.method === "POST" && url.pathname === "/upload/youtube/v3/videos") {
        res.writeHead(200, { location: `${fake.url}/upload/session/1` }).end();
      } else if (req.method === "PUT" && url.pathname === "/upload/session/1") {
        if (fake.put !== undefined) fake.put(res);
        else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: VIDEO_ID }));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** 割り当ての超過の応答（YouTube Data API の誤りの形）。 */
export function quotaExceeded(res: ServerResponse): void {
  res.writeHead(403, { "content-type": "application/json" }).end(
    JSON.stringify({ error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded", domain: "youtube.quota" }] } }),
  );
}

/** HTTP 500 の応答。 */
export function serverError(res: ServerResponse): void {
  res.writeHead(500, { "content-type": "text/plain" }).end("boom");
}

/** ffmpeg で `seconds` 秒の小さな MP4 を書く。 */
export async function writeMp4(path: string, seconds: number): Promise<void> {
  await run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=red:s=64x64:d=${seconds}:r=10`, "-pix_fmt", "yuv420p", path]);
}
