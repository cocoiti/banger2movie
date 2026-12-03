import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * 模した Gemini API（docs/spec/operations.md の「外のサービスの差し替え」）。受けた要求を記録し、`reply` が返す応答を返す。
 */

export interface GeminiRecorded {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface GeminiReply {
  status?: number;
  headers?: Record<string, string>;
  /** JSON の本文。 */
  json?: unknown;
  /** JSON でない本文。 */
  raw?: string;
}

export interface FakeGemini {
  url: string;
  requests: GeminiRecorded[];
  /** n 回目（0 から）の要求への応答を決める。 */
  reply: (request: GeminiRecorded, index: number) => GeminiReply;
  close(): Promise<void>;
}

/** `seconds` 秒の無音の PCM（16 bit・リトルエンディアン・モノラル）。 */
export function silentPcm(seconds: number, rate = 24000): Buffer {
  return Buffer.alloc(Math.round(seconds * rate) * 2);
}

/** 音声を `inlineData` に持つ成功の応答。 */
export function audioReply(data: Buffer | string, mimeType = "audio/L16;codec=pcm;rate=24000"): GeminiReply {
  const encoded = typeof data === "string" ? data : data.toString("base64");
  return { json: { candidates: [{ content: { parts: [{ inlineData: { mimeType, data: encoded } }] }, finishReason: "STOP" }] } };
}

/** Gemini の誤りの応答。 */
export function errorReply(status: number, message = "error", extra: { details?: unknown[]; headers?: Record<string, string> } = {}): GeminiReply {
  return {
    status,
    headers: extra.headers,
    json: { error: { code: status, message, status: "ERROR", ...(extra.details ? { details: extra.details } : {}) } },
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** 模した Gemini を立てる。応答を省けば、1秒の PCM（24000 Hz）を返す。 */
export async function startGemini(reply?: FakeGemini["reply"]): Promise<FakeGemini> {
  const requests: GeminiRecorded[] = [];
  const fake: FakeGemini = {
    url: "",
    requests,
    reply: reply ?? (() => audioReply(silentPcm(1))),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const record: GeminiRecorded = { method: req.method ?? "", path: url.pathname, query: url.searchParams, headers: req.headers, body: await readBody(req) };
      const index = requests.length;
      requests.push(record);
      const answer = fake.reply(record, index);
      res.statusCode = answer.status ?? 200;
      res.setHeader("content-type", answer.raw === undefined ? "application/json" : "text/plain");
      for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
      res.end(answer.raw ?? JSON.stringify(answer.json ?? {}));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** 要求の本文から、送る文（`contents` の中の文字列をつないだもの）を取り出す。 */
export function sentText(request: GeminiRecorded): string {
  const body = JSON.parse(request.body) as { contents?: unknown };
  const texts: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") texts.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(body.contents);
  return texts.join("\n");
}

/** 要求の本文の `voiceName`。 */
export function sentVoiceName(request: GeminiRecorded): unknown {
  const body = JSON.parse(request.body) as { generationConfig?: { speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: unknown } } } } };
  return body.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName;
}
