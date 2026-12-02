/** テスト用の WAV を作る（PCM、無音）。`seconds` か `dataBytes` で長さを決める。 */
export function makeWav(options: {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  seconds?: number;
  dataBytes?: number;
  /** fmt と data の間に入れるほかのチャンクの大きさ。 */
  extraChunk?: number;
}): Uint8Array {
  const blockAlign = (options.channels * options.bitsPerSample) / 8;
  const byteRate = options.sampleRate * blockAlign;
  const dataBytes = options.dataBytes ?? Math.round((options.seconds ?? 0) * byteRate);
  const extra = options.extraChunk === undefined ? 0 : 8 + options.extraChunk + (options.extraChunk % 2);
  const bytes = new Uint8Array(44 + extra + dataBytes);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset);
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, options.channels, true);
  view.setUint32(24, options.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, options.bitsPerSample, true);
  let offset = 36;
  if (options.extraChunk !== undefined) {
    text(offset, "LIST");
    view.setUint32(offset + 4, options.extraChunk, true);
    offset += extra;
  }
  text(offset, "data");
  view.setUint32(offset + 4, dataBytes, true);
  return bytes;
}
