import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { formatDuration, mp4DurationSeconds, mvhdDurationSeconds } from "./mp4.js";
import { box, makeMp4 } from "./test-youtube.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-mp4-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function durationOf(bytes: Buffer): Promise<number | undefined> {
  const path = join(dir, "video.mp4");
  await writeFile(path, bytes);
  return mp4DurationSeconds(path);
}

describe("mp4DurationSeconds", () => {
  test("moov が mdat の前でもあとでも mvhd の長さを秒で返し、秒未満は切り捨てる", async () => {
    expect(await durationOf(makeMp4(3))).toBe(3);
    expect(await durationOf(makeMp4(65.9, { moovLast: true }))).toBe(65);
  });

  test("mvhd の版 1（64 bit の長さ）も読む", async () => {
    expect(await durationOf(makeMp4(125, { version: 1 }))).toBe(125);
  });

  test("ファイルがない・空・moov がない・箱の大きさが壊れているときは undefined", async () => {
    expect(await mp4DurationSeconds(join(dir, "none.mp4"))).toBeUndefined();
    expect(await durationOf(Buffer.alloc(0))).toBeUndefined();
    expect(await durationOf(box("mdat", Buffer.alloc(16)))).toBeUndefined();
    const broken = Buffer.from(makeMp4(3));
    broken.writeUInt32BE(4, 0); // ヘッダーより小さい大きさ
    expect(await durationOf(broken)).toBeUndefined();
    const tooLarge = Buffer.from(makeMp4(3));
    tooLarge.writeUInt32BE(0xffffff, 0); // ファイルからはみ出す大きさ
    expect(await durationOf(tooLarge)).toBeUndefined();
  });
});

describe("mvhdDurationSeconds", () => {
  test("時間の単位が 0、長さが不明（すべて 1）、知らない版のときは undefined", () => {
    const zeroScale = Buffer.alloc(100);
    zeroScale.writeUInt32BE(3000, 16);
    expect(mvhdDurationSeconds(box("mvhd", zeroScale))).toBeUndefined();
    const unknown = Buffer.alloc(100);
    unknown.writeUInt32BE(1000, 12);
    unknown.writeUInt32BE(0xffffffff, 16);
    expect(mvhdDurationSeconds(box("mvhd", unknown))).toBeUndefined();
    const version2 = Buffer.alloc(100);
    version2.writeUInt8(2, 0);
    expect(mvhdDurationSeconds(box("mvhd", version2))).toBeUndefined();
    expect(mvhdDurationSeconds(box("mvhd", Buffer.alloc(10)))).toBeUndefined();
  });

  test("大きさ 0 の箱は親の終わりまでとして読む", () => {
    const body = Buffer.alloc(100);
    body.writeUInt32BE(1000, 12);
    body.writeUInt32BE(7000, 16);
    const mvhd = box("mvhd", body);
    mvhd.writeUInt32BE(0, 0);
    expect(mvhdDurationSeconds(Buffer.concat([box("free", Buffer.alloc(4)), mvhd]))).toBe(7);
  });
});

describe("formatDuration", () => {
  test.each([
    [0, "00:00"],
    [3, "00:03"],
    [65, "01:05"],
    [6000, "100:00"],
  ])("%d 秒は %s", (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});
