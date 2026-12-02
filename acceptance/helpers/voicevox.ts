import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * 模した VOICEVOX エンジン（docs/spec/operations.md の「外のサービスの差し替え」）。受けた要求を記録する。
 */

export interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
}

export interface FakeOptions {
  synthesisStatus?: number;
  synthesisBody?: Buffer;
  wav?: Buffer;
}

export interface FakeEngine {
  url: string;
  requests: Recorded[];
  options: FakeOptions;
  count(path: string): number;
  close(): Promise<void>;
}

const speakers = [
  { name: "四国めたん", styles: [{ name: "ノーマル", id: 2 }] },
  {
    name: "ずんだもん",
    styles: [
      { name: "ノーマル", id: 3 },
      { name: "あまあま", id: 1 },
    ],
  },
];

/** `seconds` 秒の無音の WAV（PCM、モノラル、16 bit）。 */
export function makeWav(seconds: number, sampleRate = 24000): Buffer {
  const dataSize = Math.round(seconds * sampleRate) * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, Buffer.alloc(dataSize)]);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** 模したエンジンを立てる。合成の要求には `options.wav`（省けば1秒の WAV）を返す。 */
export async function startEngine(options: FakeOptions = {}): Promise<FakeEngine> {
  const requests: Recorded[] = [];
  const engine: FakeEngine = {
    url: "",
    requests,
    options,
    count: (path) => requests.filter((r) => r.path === path).length,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const body = await readBody(req);
      requests.push({ method: req.method ?? "", path: url.pathname, query: url.searchParams, body });
      if (url.pathname === "/speakers") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(speakers));
      } else if (url.pathname === "/audio_query") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ speedScale: 1, accent_phrases: [] }));
      } else if (url.pathname === "/synthesis") {
        const status = engine.options.synthesisStatus ?? 200;
        res.statusCode = status;
        res.setHeader("content-type", status === 200 ? "audio/wav" : "text/plain");
        res.end(status === 200 ? (engine.options.synthesisBody ?? engine.options.wav ?? makeWav(1)) : "error");
      } else {
        res.statusCode = 404;
        res.end();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  engine.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return engine;
}

/** つながらない先（いったん開いて閉じたポート）。 */
export async function deadUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}
