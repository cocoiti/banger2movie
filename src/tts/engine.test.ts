import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEFAULTS, type GeminiVoice, type IrodoriVoice, type VoicevoxVoice } from "../script.js";
import { engineCredit, formatSpeakers, openEngine, readVoiceReference, restVoiceKeyParts, voiceKeyParts } from "./engine.js";

const voicevox: VoicevoxVoice = { ...DEFAULTS.voice };
const gemini: GeminiVoice = { engine: "gemini", speaker: "Kore", speed: 1, instruction: "", model: "m" };
const irodori: IrodoriVoice = { ...DEFAULTS.irodoriVoice, model: undefined, reference: undefined, firstSlideAsReference: false };

describe("voiceKeyParts", () => {
  test("voicevox はエンジン・話者・スタイル・速さの順（前と同じ並び）", async () => {
    expect(await voiceKeyParts(voicevox, {})).toEqual(["voicevox", "ずんだもん", "ノーマル", 1]);
  });

  test("gemini は API キーがなくても作れる", async () => {
    expect(await voiceKeyParts(gemini, {})).toEqual(["gemini", "m", "Kore", "", 1]);
  });

  test("irodori は接続先の環境変数と設定を読まずに作れ、参照音声の欄は空", async () => {
    expect(await voiceKeyParts(irodori, { IRODORI_URL: "nope", XDG_CONFIG_HOME: "/nonexistent" })).toEqual([
      "irodori",
      "irodori-tts",
      "落ち着いた、聞き取りやすい女性の声",
      "穏やかに、はっきりと話す",
      "",
      1,
      42,
    ]);
  });
});

describe("readVoiceReference", () => {
  test("irodori で参照音声があるときだけ読み、キーの参照音声の欄は中身の SHA-256 になる", async () => {
    const dir = await mkdtemp(join(tmpdir(), "banger2movie-engine-"));
    try {
      await writeFile(join(dir, "me.wav"), "abc");
      const voice: IrodoriVoice = { ...irodori, voiceCaption: "", reference: { path: "me.wav", absolutePath: join(dir, "me.wav") } };
      const reference = await readVoiceReference(voice);
      // "abc" の SHA-256。
      const sha256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
      expect(reference).toMatchObject({ sha256, voiceId: "banger2movie-ba7816bf8f01cfea" });
      expect(await voiceKeyParts(voice, {}, reference)).toEqual(["irodori", "irodori-tts", "", "穏やかに、はっきりと話す", sha256, 1, 42]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("参照音声のない irodori と、ほかのエンジンでは undefined", async () => {
    expect(await readVoiceReference(irodori)).toBeUndefined();
    expect(await readVoiceReference(voicevox)).toBeUndefined();
    expect(await readVoiceReference(gemini)).toBeUndefined();
  });
});

describe("restVoiceKeyParts", () => {
  test("irodori で firstSlideAsReference が true のときだけ、基準の WAV の中身から残りのスライドのキーを決める", () => {
    const rest = restVoiceKeyParts({ ...irodori, firstSlideAsReference: true });
    // "abc" の SHA-256。声の説明は空になる。
    expect(rest?.(new TextEncoder().encode("abc"))).toEqual([
      "irodori",
      "irodori-tts",
      "",
      "穏やかに、はっきりと話す",
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      1,
      42,
    ]);
  });

  test("firstSlideAsReference が false の irodori と、ほかのエンジンでは undefined", () => {
    expect(restVoiceKeyParts(irodori)).toBeUndefined();
    expect(restVoiceKeyParts(voicevox)).toBeUndefined();
    expect(restVoiceKeyParts(gemini)).toBeUndefined();
  });
});

describe("engineCredit", () => {
  test("エンジンごとの文言で、エンジンを開かない", () => {
    expect(engineCredit(voicevox)).toBe("VOICEVOX:ずんだもん");
    expect(engineCredit({ ...voicevox, speaker: "四国めたん" })).toBe("VOICEVOX:四国めたん");
    expect(engineCredit(gemini)).toBe("読み上げ: Google Gemini TTS");
    expect(engineCredit(irodori)).toBe("読み上げ: Irodori-TTS");
  });
});

describe("formatSpeakers", () => {
  test("スタイルがあれば（）に並べ、なければ名前だけ", () => {
    expect(formatSpeakers([{ name: "ずんだもん", styles: ["ノーマル", "あまあま"] }, { name: "Kore", styles: [] }])).toEqual([
      "ずんだもん（ノーマル、あまあま）",
      "Kore",
    ]);
  });
});

describe("openEngine", () => {
  test("gemini は API キーがなければ開かない", async () => {
    await expect(openEngine(gemini, { env: {}, stderr: () => undefined })).rejects.toMatchObject({ code: "gemini-api-key-missing" });
  });

  test("irodori はサーバにつながらなければ開かない", async () => {
    await expect(openEngine(irodori, { env: { IRODORI_URL: "nope" }, stderr: () => undefined })).rejects.toMatchObject({ code: "tts-unavailable" });
  });
});
