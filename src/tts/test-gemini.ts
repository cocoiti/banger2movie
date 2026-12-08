import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** 単体テスト用の模した Gemini API（Interactions API の形）。受けた要求を記録する。 */

/** テストで使うダミーの API キー（本物の形に見えない値）。 */
export const DUMMY_GEMINI_KEY = "test-dummy-key";

export interface FakeGeminiRequest {
  method: string;
  /** path と query（例 `/v1beta/interactions`）。 */
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export interface FakeGemini {
  url: string;
  requests: FakeGeminiRequest[];
  /**
   * 応答を差し替える。`index` は0から数えた要求の番号。省けば 1.5 秒分の PCM（24000 Hz）を返す。
   */
  respond?: (res: ServerResponse, index: number) => void;
  close(): Promise<void>;
}

/** `seconds` 秒の無音の PCM（16 bit・1チャンネル）。 */
export function silentPcm(seconds: number, sampleRate = 24000): Buffer {
  return Buffer.alloc(Math.round(seconds * sampleRate) * 2);
}

/** Interactions API の path。 */
export const INTERACTIONS_PATH = "/v1beta/interactions";

/** 音声の content（`data` は base64）を順に持つ、Interactions の成功の応答。`mimeType` を省けば `mime_type` を付けない。 */
export function audioResponse(data: string | string[], mimeType?: string): string {
  const content = (Array.isArray(data) ? data : [data]).map((item) => ({
    type: "audio",
    data: item,
    ...(mimeType === undefined ? {} : { mime_type: mimeType }),
  }));
  return JSON.stringify({ id: "interaction-test", status: "completed", steps: [{ type: "model_output", content }] });
}

/** 429 の本文。`google.rpc.QuotaFailure`（`quotaId`・`quotaValue`）と、`retryDelay` があれば `google.rpc.RetryInfo` を `error.details` に持つ。 */
export function quotaBody(quotaId: string, quotaValue?: string | number, retryDelay?: string): unknown {
  return {
    error: {
      code: 429,
      message: "quota",
      status: "RESOURCE_EXHAUSTED",
      details: [
        { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId, ...(quotaValue === undefined ? {} : { quotaValue }) }] },
        ...(retryDelay === undefined ? [] : [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }]),
      ],
    },
  };
}

/** 状態コードと JSON の本文で応える。 */
export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.statusCode = status;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader("content-type", "application/json").end(JSON.stringify(body));
}

export async function startFakeGemini(): Promise<FakeGemini> {
  const fake: FakeGemini = {
    url: "",
    requests: [],
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      const index = fake.requests.length;
      fake.requests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      if (fake.respond !== undefined) fake.respond(res, index);
      else res.setHeader("content-type", "application/json").end(audioResponse(silentPcm(1.5).toString("base64")));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** 要求の本文の、読み上げる文の content（`input[0].content[0]`）。 */
export function sentContent(request: FakeGeminiRequest): { type?: string; text?: string; annotations?: unknown } {
  const body = JSON.parse(request.body) as { input?: { content?: { type?: string; text?: string; annotations?: unknown }[] }[] };
  return body.input?.[0]?.content?.[0] ?? {};
}
