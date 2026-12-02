import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** 単体テスト用の模した YouTube Data API。再開可能なアップロードを受け、要求を記録する。 */

export interface FakeYoutubeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface FakeYoutube {
  url: string;
  requests: FakeYoutubeRequest[];
  /** アップロードの開始（POST）の応答を差し替える。省けば `Location` を返す。 */
  start?: (res: ServerResponse) => void;
  /** 本体（PUT）の応答を差し替える。省けば `{"id": "fakeVideo01"}` を返す。 */
  put?: (res: ServerResponse) => void;
  close(): Promise<void>;
}

export const FAKE_VIDEO_ID = "fakeVideo01";
export const SESSION_PATH = "/upload/session/1";

export async function startFakeYoutube(): Promise<FakeYoutube> {
  const fake: FakeYoutube = {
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
      fake.requests.push({
        method: req.method ?? "",
        path: url.pathname,
        query: url.searchParams,
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      if (req.method === "POST" && url.pathname === "/upload/youtube/v3/videos") {
        if (fake.start !== undefined) fake.start(res);
        else res.writeHead(200, { location: `${fake.url}${SESSION_PATH}` }).end();
      } else if (req.method === "PUT" && url.pathname === SESSION_PATH) {
        if (fake.put !== undefined) fake.put(res);
        else res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: FAKE_VIDEO_ID }));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** アップロードの開始の要求の本文（動画の情報）。 */
export function startedMetadata(fake: FakeYoutube): { snippet: { title: string; description: string }; status: Record<string, unknown> }[] {
  return fake.requests.filter((request) => request.method === "POST").map((request) => JSON.parse(request.body.toString("utf8")));
}

/** 割り当ての超過の応答（YouTube Data API の誤りの形）。 */
export function quotaExceeded(res: ServerResponse): void {
  res.writeHead(403, { "content-type": "application/json" }).end(
    JSON.stringify({ error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded", domain: "youtube.quota" }] } }),
  );
}

/**
 * `seconds` 秒の MP4 の模したもの（`ftyp`・`moov/mvhd`・`mdat` だけ）。`mvhd` は版 0、時間の単位 1000。
 * `moovLast` なら `moov` を `mdat` のあとに置く（ffmpeg の既定の並び）。
 */
export function makeMp4(seconds: number, options: { moovLast?: boolean; version?: 0 | 1 } = {}): Buffer {
  const ftyp = box("ftyp", Buffer.from("isom\0\0\x02\0isomiso2mp41", "latin1"));
  const mdat = box("mdat", Buffer.alloc(32, 1));
  let mvhdBody: Buffer;
  if (options.version === 1) {
    mvhdBody = Buffer.alloc(32 + 80);
    mvhdBody.writeUInt8(1, 0);
    mvhdBody.writeUInt32BE(1000, 20);
    mvhdBody.writeBigUInt64BE(BigInt(Math.round(seconds * 1000)), 24);
  } else {
    mvhdBody = Buffer.alloc(20 + 80);
    mvhdBody.writeUInt32BE(1000, 12);
    mvhdBody.writeUInt32BE(Math.round(seconds * 1000), 16);
  }
  const moov = box("moov", Buffer.concat([box("mvhd", mvhdBody), box("trak", Buffer.alloc(8))]));
  return Buffer.concat(options.moovLast === true ? [ftyp, mdat, moov] : [ftyp, moov, mdat]);
}

export function box(type: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, body]);
}
