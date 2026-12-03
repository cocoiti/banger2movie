import { describe, expect, test } from "vitest";
import { makeWav } from "./test-wav.js";
import { pcmToWav, wavDuration } from "./wav.js";

describe("wavDuration", () => {
  test("fmt のバイトレートと data の大きさから長さを求める", () => {
    expect(wavDuration(makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1.5 }))).toBe(1.5);
    expect(wavDuration(makeWav({ sampleRate: 44100, channels: 2, bitsPerSample: 16, seconds: 0.25 }))).toBe(0.25);
  });

  test("小数3桁に丸める", () => {
    // 1 / 3 秒ぶんのサンプル（8000 Hz・8 bit で 2667 バイト）。
    expect(wavDuration(makeWav({ sampleRate: 8000, channels: 1, bitsPerSample: 8, dataBytes: 2667 }))).toBe(0.333);
  });

  test("fmt と data の間のほかのチャンク（奇数の大きさは1バイト詰める）を飛ばす", () => {
    expect(wavDuration(makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1, extraChunk: 3 }))).toBe(1);
  });

  test("data の大きさが実際より大きいときは実際のバイト数で数える", () => {
    const wav = makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1 });
    new DataView(wav.buffer).setUint32(40, 0xffffffff, true);
    expect(wavDuration(wav)).toBe(1);
  });

  test("空の音声は 0 秒", () => {
    expect(wavDuration(makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 0 }))).toBe(0);
  });

  test("WAV でなければ undefined", () => {
    const good = makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1 });
    const noFmt = good.slice();
    noFmt.set(new TextEncoder().encode("junk"), 12);
    const zeroRate = good.slice();
    new DataView(zeroRate.buffer).setUint32(28, 0, true);
    expect(wavDuration(new Uint8Array(0))).toBeUndefined();
    expect(wavDuration(new TextEncoder().encode("<html>not a wav</html>"))).toBeUndefined();
    expect(wavDuration(good.subarray(0, 36))).toBeUndefined();
    expect(wavDuration(noFmt)).toBeUndefined();
    expect(wavDuration(zeroRate)).toBeUndefined();
  });
});

describe("pcmToWav", () => {
  test("16 bit・1チャンネルの PCM に 44 バイトのヘッダーを付け、テスト用の WAV と同じバイト列にする", () => {
    const pcm = new Uint8Array(24000 * 2 * 1.5);
    const wav = pcmToWav(pcm, 24000);
    expect(wav.length).toBe(44 + pcm.length);
    expect(Buffer.from(wav).equals(Buffer.from(makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1.5 })))).toBe(true);
    expect(wavDuration(wav)).toBe(1.5);
  });
});
