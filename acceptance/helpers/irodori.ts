import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { makeWav } from "./voicevox.js";

/**
 * 模した Irodori-TTS のサーバ（OpenAI 互換の `/health` と `/v1/audio/speech`。docs/spec/operations.md の「外のサービスの差し替え」）。
 * 受けた要求を記録し、`reply`・`health` が返す応答を返す。本物のサーバにはつながず、モデルも落とさない。
 */

export interface IrodoriRecorded {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  /** 本文のバイト列そのまま（multipart のファイルの中身を比べる用）。 */
  raw: Buffer;
}

export interface IrodoriReply {
  status?: number;
  headers?: Record<string, string>;
  /** JSON の本文（誤りの応答など）。 */
  json?: unknown;
  /** そのまま返す本文（WAV のバイト列など）。 */
  body?: Buffer | string;
  /** 応答を返す前に待つミリ秒（遅い合成・登録・/health を模す）。接続が先に閉じたら待ちをやめる。 */
  delayMs?: number;
  /** 接続を壊す: `partial` はヘッダーと本文の一部を返してから、`empty` は何も返さずに。 */
  break?: "partial" | "empty";
}

export interface FakeIrodori {
  url: string;
  requests: IrodoriRecorded[];
  /** n 回目（0 から数えた合成の要求の番号）の `POST /v1/audio/speech` への応答を決める。 */
  reply: (request: IrodoriRecorded, index: number) => IrodoriReply;
  /**
   * `POST /v1/audio/voices`（参照音声の登録）への応答を決める。
   * 既定は本物のサーバと同じ形: 初めての `voice_id` には 201、すでにある `voice_id` には 409。
   */
  voices: (request: IrodoriRecorded, index: number) => IrodoriReply;
  /** `GET /health` への応答を決める。 */
  health: (request: IrodoriRecorded) => IrodoriReply;
  /** `path` への要求の数。 */
  count(path: string): number;
  /** 参照音声の登録の要求（`POST /v1/audio/voices`）。 */
  registrations(): IrodoriRecorded[];
  /** 合成の要求（`POST /v1/audio/speech`）。 */
  speech(): IrodoriRecorded[];
  close(): Promise<void>;
}

export const HEALTH_PATH = "/health";
export const SPEECH_PATH = "/v1/audio/speech";
export const VOICES_PATH = "/v1/audio/voices";

/** `seconds` 秒の無音の WAV（24000 Hz・モノラル・16 bit）を返す成功の応答。 */
export function wavReply(seconds = 1): IrodoriReply {
  return { headers: { "content-type": "audio/wav" }, body: makeWav(seconds) };
}

/** 状態コードを順に返す応答。`statuses` を使い切ったあとは成功（1秒の WAV）を返す。 */
export function statusesThenWav(statuses: readonly number[]): FakeIrodori["reply"] {
  return (_request, index) => {
    const status = statuses[index];
    return status === undefined ? wavReply() : { status, json: { detail: `status ${status}` } };
  };
}

/** 本物のサーバ（Irodori-TTS-Server）と同じ形の登録の応答: 初めての ID は 201、すでにある ID は 409。 */
function registerVoice(request: IrodoriRecorded, registered: Set<string>): IrodoriReply {
  const id = /name="voice_id"\r\n\r\n([^\r]*)/.exec(request.raw.toString("latin1"))?.[1] ?? "";
  if (registered.has(id)) {
    return { status: 409, json: { error: { message: `Voice '${id}' already exists. Use PUT to replace it.`, type: "invalid_request_error" } } };
  }
  registered.add(id);
  return { status: 201, json: { id, object: "voice_file", filename: `${id}.wav`, bytes: request.raw.length, created_at: 0 } };
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** 模した Irodori を立てる。応答を省けば、合成には1秒の WAV を、`/health` には 200 を返す。 */
export async function startIrodori(reply?: FakeIrodori["reply"]): Promise<FakeIrodori> {
  const requests: IrodoriRecorded[] = [];
  const registered = new Set<string>();
  const fake: FakeIrodori = {
    url: "",
    requests,
    reply: reply ?? (() => wavReply()),
    voices: (request) => registerVoice(request, registered),
    health: () => ({ json: { status: "ok" } }),
    count: (path) => requests.filter((request) => request.path === path).length,
    registrations: () => requests.filter((request) => request.method === "POST" && request.path === VOICES_PATH),
    speech: () => requests.filter((request) => request.method === "POST" && request.path === SPEECH_PATH),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const record: IrodoriRecorded = { method: req.method ?? "", path: url.pathname, query: url.searchParams, headers: req.headers, body: "", raw: Buffer.alloc(0) };
      record.raw = await readBody(req);
      record.body = record.raw.toString("utf8");
      const index = fake.speech().length;
      requests.push(record);
      let answer: IrodoriReply;
      if (record.method === "GET" && record.path === HEALTH_PATH) answer = fake.health(record);
      else if (record.method === "POST" && record.path === SPEECH_PATH) answer = fake.reply(record, index);
      else if (record.method === "POST" && record.path === VOICES_PATH) answer = fake.voices(record, fake.registrations().length - 1);
      else answer = { status: 404, json: { detail: "Not Found" } };
      if (answer.delayMs !== undefined) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, answer.delayMs);
          res.on("close", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        if (res.destroyed) return;
      }
      if (answer.break === "empty") {
        req.socket.destroy();
        return;
      }
      if (answer.break === "partial") {
        res.writeHead(200, { "content-type": "audio/wav", "content-length": "100000" });
        res.write(Buffer.from("RIFF"), () => req.socket.destroy());
        return;
      }
      res.statusCode = answer.status ?? 200;
      res.setHeader("content-type", answer.body === undefined ? "application/json" : "application/octet-stream");
      for (const [name, value] of Object.entries(answer.headers ?? {})) res.setHeader(name, value);
      res.end(answer.body ?? JSON.stringify(answer.json ?? {}));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

/** 合成の要求の本文（OpenAI 互換の形に `irodori` を足したもの）。 */
export interface SentSpeech {
  model?: unknown;
  input?: unknown;
  voice?: unknown;
  response_format?: unknown;
  speed?: unknown;
  irodori?: { voice_caption?: unknown; style_caption?: unknown; [key: string]: unknown };
  [key: string]: unknown;
}

export function sentSpeech(request: IrodoriRecorded): SentSpeech {
  return JSON.parse(request.body) as SentSpeech;
}
