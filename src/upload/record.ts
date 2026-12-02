import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { writeFileAtomic } from "../files.js";

/**
 * アップロードの記録 `upload.json`（docs/spec/upload.md の「用語」と「記録」）。
 */

export const UPLOAD_RECORD_FILE = "upload.json";

export type Privacy = "private" | "unlisted" | "public";

export interface UploadRecord {
  videoId: string;
  url: string;
  privacy: Privacy;
  uploadedAt: string;
  sha256: string;
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/** ファイルの SHA-256（16進の小文字）。大きな動画でもまるごとは読み込まない。 */
export async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

/**
 * 前に同じ動画を上げた記録があれば、その URL。
 * `upload.json` がない・読めない・`sha256` が違う（または `url` が文字列でない）ときは undefined。
 */
export async function previousUploadUrl(recordPath: string, sha256: string): Promise<string | undefined> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(recordPath, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  if (record.sha256 !== sha256 || typeof record.url !== "string") return undefined;
  return record.url;
}

/** 記録を一時ファイルに書いてから置き換えて書く。 */
export async function writeUploadRecord(recordPath: string, record: UploadRecord): Promise<void> {
  await writeFileAtomic(recordPath, `${JSON.stringify(record, null, 2)}\n`);
}
