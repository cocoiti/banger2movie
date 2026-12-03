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

/**
 * 16 bit・リトルエンディアン・1チャンネルの PCM に 44 バイトの RIFF/WAV のヘッダーを付ける。
 * @param pcm ヘッダーのない PCM のバイト列
 * @param sampleRate サンプリング周波数（Hz）
 */
export function pcmToWav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const channels = 1;
  const bitsPerSample = 16;
  const blockAlign = (channels * bitsPerSample) / 8;
  const bytes = new Uint8Array(44 + pcm.length);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) bytes[offset + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  text(36, "data");
  view.setUint32(40, pcm.length, true);
  bytes.set(pcm, 44);
  return bytes;
}
