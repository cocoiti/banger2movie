import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** 単体テスト用の模した Gemini API。受けた要求を記録する。 */

/** テストで使うダミーの API キー（本物の形に見えない値）。 */
export const DUMMY_GEMINI_KEY = "test-dummy-key";

export interface FakeGeminiRequest {
  method: string;
  /** path と query（例 `/v1beta/models/m:generateContent`）。 */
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

/** 音声を1つ持つ generateContent の応答。 */
export function audioResponse(data: string, mimeType = "audio/L16;codec=pcm;rate=24000"): string {
  return JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType, data } }] }, finishReason: "STOP" }] });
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

/** 要求の本文の送る文（`contents[0].parts[0].text`）。 */
export function sentText(request: FakeGeminiRequest): string {
  const body = JSON.parse(request.body) as { contents: { parts: { text: string }[] }[] };
  return body.contents[0]?.parts[0]?.text ?? "";
}
