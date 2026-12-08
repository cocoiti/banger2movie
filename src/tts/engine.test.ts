import { describe, expect, test } from "vitest";
import { DEFAULTS, type GeminiVoice, type IrodoriVoice, type VoicevoxVoice } from "../script.js";
import { engineCredit, formatSpeakers, openEngine, voiceKeyParts } from "./engine.js";

const voicevox: VoicevoxVoice = { ...DEFAULTS.voice };
const gemini: GeminiVoice = { engine: "gemini", speaker: "Kore", speed: 1, instruction: "", model: "m" };
const irodori: IrodoriVoice = { ...DEFAULTS.irodoriVoice, model: undefined };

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
    ]);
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
