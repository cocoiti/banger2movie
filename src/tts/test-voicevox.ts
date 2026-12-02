import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { makeWav } from "./test-wav.js";

/** 単体テスト用の模した VOICEVOX エンジン。受けた要求を記録する。 */

export interface FakeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
}

export interface FakeVoicevox {
  url: string;
  requests: FakeRequest[];
  /** `GET /speakers` の中身を差し替える（省けば FAKE_SPEAKERS）。 */
  speakersBody?: string;
  /** `POST /synthesis` の応答を差し替える（省けば 0.5 秒の WAV）。 */
  synthesis?: (res: ServerResponse) => void;
  /** 応答を返さない（タイムアウトを確かめる）。 */
  hang: boolean;
  close(): Promise<void>;
}

export const FAKE_SPEAKERS = [
  { name: "四国めたん", styles: [{ name: "ノーマル", id: 2 }] },
  {
    name: "ずんだもん",
    styles: [
      { name: "あまあま", id: 1 },
      { name: "ノーマル", id: 3 },
    ],
  },
];

export async function startFakeVoicevox(): Promise<FakeVoicevox> {
  const fake: FakeVoicevox = {
    url: "",
    requests: [],
    hang: false,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      fake.requests.push({ method: req.method ?? "", path: url.pathname, query: url.searchParams, body });
      if (fake.hang) return;
      if (req.method === "GET" && url.pathname === "/speakers") {
        res.setHeader("content-type", "application/json").end(fake.speakersBody ?? JSON.stringify(FAKE_SPEAKERS));
      } else if (req.method === "POST" && url.pathname === "/audio_query") {
        res.setHeader("content-type", "application/json").end(JSON.stringify({ speedScale: 1, kana: url.searchParams.get("text") }));
      } else if (req.method === "POST" && url.pathname === "/synthesis") {
        if (fake.synthesis !== undefined) fake.synthesis(res);
        else res.setHeader("content-type", "audio/wav").end(makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 0.5 }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** 合成の要求（`POST /synthesis`）の数。 */
export function synthesisCount(fake: FakeVoicevox): number {
  return fake.requests.filter((request) => request.path === "/synthesis").length;
}
