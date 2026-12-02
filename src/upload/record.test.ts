import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fileSha256, previousUploadUrl, watchUrl, writeUploadRecord } from "./record.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-record-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("fileSha256 は 16 進の小文字", async () => {
  await writeFile(join(dir, "v"), "video");
  expect(await fileSha256(join(dir, "v"))).toBe(createHash("sha256").update("video").digest("hex"));
});

describe("previousUploadUrl", () => {
  const path = () => join(dir, "upload.json");

  test("sha256 が同じなら url を返す", async () => {
    await writeFile(path(), JSON.stringify({ url: "https://www.youtube.com/watch?v=a", sha256: "abc" }));
    expect(await previousUploadUrl(path(), "abc")).toBe("https://www.youtube.com/watch?v=a");
  });

  test.each([
    ["sha256 が違う", JSON.stringify({ url: "u", sha256: "zzz" })],
    ["url が文字列でない", JSON.stringify({ url: 1, sha256: "abc" })],
    ["JSON でない", "{"],
    ["連想配列でない", "[]"],
  ])("%s ときは undefined", async (_name, content) => {
    await writeFile(path(), content);
    expect(await previousUploadUrl(path(), "abc")).toBeUndefined();
  });

  test("ないときは undefined", async () => {
    expect(await previousUploadUrl(path(), "abc")).toBeUndefined();
  });
});

test("writeUploadRecord は JSON を書き、一時ファイルを残さない", async () => {
  const record = { videoId: "v1", url: watchUrl("v1"), privacy: "private" as const, uploadedAt: "2026-12-02T00:00:00.000Z", sha256: "abc" };
  await writeUploadRecord(join(dir, "upload.json"), record);
  expect(JSON.parse(await readFile(join(dir, "upload.json"), "utf8"))).toEqual(record);
  expect(await readdir(dir)).toEqual(["upload.json"]);
  expect(record.url).toBe("https://www.youtube.com/watch?v=v1");
});
