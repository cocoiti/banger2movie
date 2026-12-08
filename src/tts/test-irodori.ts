import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { makeWav } from "./test-wav.js";

/** 単体テスト用の模した Irodori-TTS のサーバ（`/health`・`/v1/audio/voices`・`/v1/audio/speech`）。受けた要求を記録する。 */

export interface FakeIrodoriRequest {
  method: string;
  /** path と query（例 `/v1/audio/speech`）。 */
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
  /** 本文のバイト列（`multipart/form-data` の中のファイルを確かめるため）。 */
  raw: Buffer;
}

export interface FakeIrodori {
  url: string;
  requests: FakeIrodoriRequest[];
  /** `path` への要求。 */
  to(path: string): FakeIrodoriRequest[];
  /**
   * 合成の要求への応答を差し替える。`index` は0から数えた合成の要求の番号。省けば 24000 Hz・モノラル・16 bit で 1.5 秒の WAV を返す。
   */
  respond?: (res: ServerResponse, index: number) => void;
  /** `/health` への応答を差し替える。省けば 200 と `{"status": "ok"}` を返す。 */
  health?: (res: ServerResponse) => void;
  /**
   * 参照音声の登録への応答を差し替える。`index` は0から数えた登録の要求の番号。
   * 省けば本物のサーバと同じ形で返す: 初めての `voice_id` には 201、すでにある `voice_id` には 409。
   */
  voices?: (res: ServerResponse, index: number) => void;
  close(): Promise<void>;
}

export const HEALTH_PATH = "/health";
export const SPEECH_PATH = "/v1/audio/speech";
export const VOICES_PATH = "/v1/audio/voices";

/** 登録の要求の `multipart/form-data` の本文を読む。 */
export function multipartOf(request: FakeIrodoriRequest): Promise<FormData> {
  return new Response(new Uint8Array(request.raw), { headers: { "content-type": request.headers["content-type"] ?? "" } }).formData();
}

/** 24000 Hz・モノラル・16 bit で `seconds` 秒の無音の WAV。 */
export function irodoriWav(seconds: number): Uint8Array {
  return makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds });
}

/** 登録の要求の本文から `voice_id` を取り出す。 */
function voiceIdOf(raw: Buffer): string {
  return /name="voice_id"\r\n\r\n([^\r]*)/.exec(raw.toString("latin1"))?.[1] ?? "";
}

/** 本物のサーバ（Irodori-TTS-Server）と同じ形の登録の応答: 初めての ID は 201、すでにある ID は 409。 */
function registerVoice(res: ServerResponse, id: string, registered: Set<string>): void {
  if (registered.has(id)) {
    const message = `Voice '${id}' already exists. Use PUT to replace it.`;
    res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: { message, type: "invalid_request_error" } }));
    return;
  }
  registered.add(id);
  const body = { id, object: "voice_file", filename: `${id}.wav`, bytes: 0, created_at: 0 };
  res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify(body));
}

export async function startFakeIrodori(): Promise<FakeIrodori> {
  const registered = new Set<string>();
  const fake: FakeIrodori = {
    url: "",
    requests: [],
    to: (path) => fake.requests.filter((request) => request.url === path),
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      const index = fake.to(url).length;
      const raw = Buffer.concat(chunks);
      fake.requests.push({ method: req.method ?? "", url, headers: req.headers, body: raw.toString("utf8"), raw });
      if (url === HEALTH_PATH) {
        if (fake.health !== undefined) fake.health(res);
        else res.setHeader("content-type", "application/json").end(JSON.stringify({ status: "ok" }));
      } else if (url === VOICES_PATH) {
        if (fake.voices !== undefined) fake.voices(res, index);
        else registerVoice(res, voiceIdOf(raw), registered);
      } else if (url === SPEECH_PATH) {
        if (fake.respond !== undefined) fake.respond(res, index);
        else res.setHeader("content-type", "audio/wav").end(irodoriWav(1.5));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
