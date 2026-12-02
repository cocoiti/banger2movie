/**
 * WAV のヘッダーを読む（docs/spec/tts.md の「音声のキャッシュ」）。
 * 音声の長さは `fmt` のバイトレートと `data` の大きさから求める。
 */

/**
 * WAV の長さ（秒、小数3桁まで）。WAV として読めなければ undefined。
 * `data` の大きさが実際のバイト数より大きい（書きながら送る WAV）ときは、実際のバイト数で数える。
 */
export function wavDuration(bytes: Uint8Array): number | undefined {
  if (bytes.length < 12 || ascii(bytes, 0) !== "RIFF" || ascii(bytes, 8) !== "WAVE") return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let byteRate: number | undefined;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) return undefined;
      byteRate = view.getUint32(body + 8, true);
    } else if (id === "data") {
      if (byteRate === undefined || byteRate === 0) return undefined;
      const dataSize = Math.min(size, bytes.length - body);
      return Math.round((dataSize / byteRate) * 1000) / 1000;
    }
    // チャンクは偶数のバイトにそろえて並ぶ。
    offset = body + size + (size % 2);
  }
  return undefined;
}

function ascii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}
