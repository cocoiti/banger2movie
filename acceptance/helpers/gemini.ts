import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * 模した Gemini API（Interactions API の形。docs/spec/operations.md の「外のサービスの差し替え」）。受けた要求を記録し、`reply` が返す応答を返す。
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

/** Interactions API の path。 */
export const INTERACTIONS_PATH = "/v1beta/interactions";

/** `google.rpc.RetryInfo` の `retryDelay`（例 `5s`）を持つ `error.details`。 */
export function retryInfo(retryDelay: string): unknown[] {
  return [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }];
}

/** `google.rpc.QuotaFailure`（`violations[0]` に `quotaId` と、あれば `quotaValue`）を持つ `error.details`。 */
export function quotaFailure(quotaId: string, quotaValue?: string): unknown[] {
  return [
    {
      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
      violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_requests_per_model_per_day", quotaId, ...(quotaValue === undefined ? {} : { quotaValue }) }],
    },
  ];
}

/**
 * 音声の content を `steps[]` の `model_output` に順に持つ成功の応答。文字列はそのまま `data` に入れる（base64 でない値を返すため）。
 * `mimeType` を省けば `mime_type` を付けない。
 */
export function audioReply(data: Buffer | string | readonly (Buffer | string)[], mimeType?: string): GeminiReply {
  const items = typeof data === "string" || Buffer.isBuffer(data) ? [data] : data;
  const content = items.map((item) => ({
    type: "audio",
    data: typeof item === "string" ? item : item.toString("base64"),
    ...(mimeType === undefined ? {} : { mime_type: mimeType }),
  }));
  return { json: { id: "interaction-test", status: "completed", steps: [{ type: "model_output", content }] } };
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

/** 要求の本文（Interactions API の形）。 */
export interface SentBody {
  model?: unknown;
  input?: { type?: unknown; content?: { type?: unknown; text?: unknown; annotations?: { type?: unknown; style?: unknown }[] }[] }[];
  response_format?: { type?: unknown };
  generation_config?: { speech_config?: { voice?: unknown }[] };
  [key: string]: unknown;
}

export function sentBody(request: GeminiRecorded): SentBody {
  return JSON.parse(request.body) as SentBody;
}

/** 要求の本文の、読み上げる文の content（`input[0].content[0]`）。 */
export function sentContent(request: GeminiRecorded): NonNullable<NonNullable<SentBody["input"]>[number]["content"]>[number] {
  return sentBody(request).input?.[0]?.content?.[0] ?? {};
}
