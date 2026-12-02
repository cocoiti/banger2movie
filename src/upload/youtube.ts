import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { CliError, ExitCode } from "../errors.js";
import type { Privacy } from "./record.js";

/**
 * YouTube Data API v3 の再開可能なアップロード（docs/spec/upload.md の「アップロード」と「失敗」）。
 * 誤りの文言にトークンを入れない。
 */

export const YOUTUBE_API_URL_ENV = "BANGER2MOVIE_YOUTUBE_API_URL";
export const YOUTUBE_DEFAULT_API_URL = "https://www.googleapis.com";
export const UPLOAD_PATH = "/upload/youtube/v3/videos";

export interface VideoMetadata {
  title: string;
  description: string;
  privacy: Privacy;
}

export interface UploadVideoOptions {
  /** API の呼び出し先（末尾の `/` を除いたもの）。 */
  apiUrl: string;
  accessToken: string;
  videoPath: string;
  metadata: VideoMetadata;
}

/** API の呼び出し先。環境変数が空でなければそれ、なければ既定。末尾の `/` は除く。 */
export function resolveYoutubeApiUrl(env: NodeJS.ProcessEnv): string {
  const fromEnv = env[YOUTUBE_API_URL_ENV];
  const url = fromEnv !== undefined && fromEnv !== "" ? fromEnv : YOUTUBE_DEFAULT_API_URL;
  return url.replace(/\/+$/, "");
}

/** 動画を上げ、YouTube の動画の ID を返す。誤りの文言にトークンが紛れても伏せる。 */
export async function uploadVideo(options: UploadVideoOptions): Promise<string> {
  try {
    return await upload(options);
  } catch (error) {
    if (error instanceof CliError && options.accessToken !== "" && error.message.includes(options.accessToken)) {
      throw new CliError(error.code, error.message.split(options.accessToken).join("***"), error.exitCode);
    }
    throw error;
  }
}

async function upload(options: UploadVideoOptions): Promise<string> {
  const { apiUrl, accessToken, videoPath, metadata } = options;
  const size = (await stat(videoPath)).size;
  const startUrl = `${apiUrl}${UPLOAD_PATH}?uploadType=resumable&part=snippet,status`;
  const start = await send(startUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": "video/mp4",
      "x-upload-content-length": String(size),
    },
    body: JSON.stringify({
      snippet: { title: metadata.title, description: metadata.description },
      status: { privacyStatus: metadata.privacy, selfDeclaredMadeForKids: false },
    }),
  });
  const location = start.response.headers.get("location");
  if (location === null || location === "") {
    throw youtubeFailed(`アップロードの開始の応答に Location がありません（HTTP ${start.response.status}）`);
  }
  let sessionUrl: string;
  try {
    sessionUrl = new URL(location, startUrl).toString();
  } catch {
    throw youtubeFailed(`アップロードの開始の応答の Location が URL ではありません（HTTP ${start.response.status}）`);
  }

  const put = await send(sessionUrl, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "video/mp4",
      "content-length": String(size),
    },
    body: Readable.toWeb(createReadStream(videoPath)) as ReadableStream<Uint8Array>,
    duplex: "half",
  } as RequestInit);
  const id = (parseJson(put.text) as { id?: unknown } | undefined)?.id;
  if (typeof id !== "string" || id === "") {
    throw youtubeFailed(`アップロードの応答に動画の ID がありません（HTTP ${put.response.status}）`);
  }
  return id;
}

/** 要求を送り、2xx でなければ誤りにする。 */
async function send(url: string, init: RequestInit): Promise<{ response: Response; text: string }> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, init);
    text = await response.text();
  } catch (error) {
    throw youtubeFailed(`YouTube に接続できませんでした: ${networkReason(error)}`);
  }
  if (!response.ok) throw apiError(response.status, text);
  return { response, text };
}

/** 2xx でない応答の誤り。403 で `error.errors[].reason` に `quotaExceeded` があれば割り当ての超過。 */
export function apiError(status: number, body: string): CliError {
  const error = (parseJson(body) as { error?: { message?: unknown; errors?: unknown } } | undefined)?.error;
  const reasons = Array.isArray(error?.errors)
    ? error.errors.map((item) => (item as { reason?: unknown } | null)?.reason)
    : [];
  if (status === 403 && reasons.includes("quotaExceeded")) {
    return new CliError(
      "youtube-quota-exceeded",
      "YouTube Data API の割り当て（quota）を超えました。時間をおいてから実行し直してください（HTTP 403）",
      ExitCode.failure,
    );
  }
  const detail = typeof error?.message === "string" && error.message !== "" ? `: ${error.message}` : "";
  return youtubeFailed(`YouTube の API が失敗しました（HTTP ${status}）${detail}`);
}

function youtubeFailed(message: string): CliError {
  return new CliError("youtube-failed", message, ExitCode.failure);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function networkReason(error: unknown): string {
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message !== "") return cause.message;
  return error instanceof Error ? error.message : String(error);
}
