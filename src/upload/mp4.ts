import { open, type FileHandle } from "node:fs/promises";

/**
 * MP4 の長さを `moov` の中の `mvhd` から読む（docs/spec/upload.md の「確認」）。
 * ffprobe などの外のツールを使わない。
 */

/** `moov` をまるごと読むときの上限。これより大きい `moov` は読まない（長さは不明とする）。 */
const MAX_MOOV_BYTES = 64 * 1024 * 1024;

interface Box {
  /** 中身（ヘッダーのあと）の始まりの位置。 */
  start: number;
  /** 中身の終わりの位置（含まない）。 */
  end: number;
}

/**
 * MP4 の長さ（秒。秒未満は切り捨て）。読めないとき（`moov`・`mvhd` がない、壊れている、時間の単位が 0 など）は undefined。
 */
export async function mp4DurationSeconds(path: string): Promise<number | undefined> {
  let handle: FileHandle;
  try {
    handle = await open(path, "r");
  } catch {
    return undefined;
  }
  try {
    const size = (await handle.stat()).size;
    const moov = await findTopLevelBox(handle, size, "moov");
    if (moov === undefined || moov.end - moov.start > MAX_MOOV_BYTES) return undefined;
    const bytes = Buffer.alloc(moov.end - moov.start);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, moov.start);
    if (bytesRead !== bytes.length) return undefined;
    return mvhdDurationSeconds(bytes);
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

/** `moov` の中身から `mvhd` を探し、長さ（秒。切り捨て）を返す。 */
export function mvhdDurationSeconds(moov: Buffer): number | undefined {
  let offset = 0;
  while (offset + 8 <= moov.length) {
    const box = boxAt(moov.readUInt32BE(offset), () => moov.readBigUInt64BE(offset + 8), offset, moov.length, moov.length - offset >= 16);
    if (box === undefined) return undefined;
    const type = moov.toString("latin1", offset + 4, offset + 8);
    if (type === "mvhd") return parseMvhd(moov.subarray(box.headerEnd, box.end));
    offset = box.end;
  }
  return undefined;
}

function parseMvhd(body: Buffer): number | undefined {
  if (body.length < 4) return undefined;
  const version = body.readUInt8(0);
  let timescale: number;
  let duration: bigint;
  if (version === 1) {
    if (body.length < 32) return undefined;
    timescale = body.readUInt32BE(20);
    duration = body.readBigUInt64BE(24);
    if (duration === 0xffffffffffffffffn) return undefined;
  } else if (version === 0) {
    if (body.length < 20) return undefined;
    timescale = body.readUInt32BE(12);
    duration = BigInt(body.readUInt32BE(16));
    if (duration === 0xffffffffn) return undefined;
  } else {
    return undefined;
  }
  if (timescale === 0) return undefined;
  return Number(duration / BigInt(timescale));
}

/** ファイルの最上位の箱を順にたどり、`type` の箱を探す。 */
async function findTopLevelBox(handle: FileHandle, size: number, type: string): Promise<Box | undefined> {
  const header = Buffer.alloc(16);
  let offset = 0;
  while (offset + 8 <= size) {
    const { bytesRead } = await handle.read(header, 0, 16, offset);
    if (bytesRead < 8) return undefined;
    const box = boxAt(header.readUInt32BE(0), () => header.readBigUInt64BE(8), offset, size, bytesRead >= 16);
    if (box === undefined) return undefined;
    if (header.toString("latin1", 4, 8) === type) return { start: box.headerEnd, end: box.end };
    offset = box.end;
  }
  return undefined;
}

/**
 * 箱の大きさを解釈する。大きさ 1 は 64 bit の大きさが続き、0 は親（ファイル）の終わりまで。
 * 大きさがヘッダーより小さい・親からはみ出すときは undefined（壊れている）。
 */
function boxAt(
  size32: number,
  readLargeSize: () => bigint,
  offset: number,
  limit: number,
  hasLargeSize: boolean,
): { headerEnd: number; end: number } | undefined {
  let headerSize = 8;
  let size: number;
  if (size32 === 1) {
    if (!hasLargeSize) return undefined;
    const large = readLargeSize();
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
    size = Number(large);
    headerSize = 16;
  } else if (size32 === 0) {
    size = limit - offset;
  } else {
    size = size32;
  }
  if (size < headerSize || offset + size > limit) return undefined;
  return { headerEnd: offset + headerSize, end: offset + size };
}

/** 長さの表示（`<分>:<秒>`。どちらも2桁。例 `01:05`）。 */
export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
