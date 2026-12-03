import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import type { VoicevoxVoice } from "../script.js";
import { SpeakerNotFoundError, formatSpeakers } from "./engine.js";
import { startFakeVoicevox, synthesisCount, type FakeVoicevox } from "./test-voicevox.js";
import {
  createVoicevoxEngine,
  resolveVoicevoxUrl,
  VOICEVOX_DEFAULT_URL,
  VOICEVOX_DOCKER_EXAMPLE,
  VOICEVOX_TIMEOUT_MS,
  voicevoxCredit,
} from "./voicevox.js";

const voice: VoicevoxVoice = { engine: "voicevox", speaker: "ずんだもん", style: "ノーマル", speed: 1.2 };

let fake: FakeVoicevox;

beforeEach(async () => {
  fake = await startFakeVoicevox();
});

afterEach(async () => {
  await fake.close();
});

async function errorOf(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

/** つながらない URL（使ってすぐ閉じたポート）。 */
async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

describe("createVoicevoxEngine", () => {
  test("話者の一覧の ID と速さで audio_query・synthesis を呼び、WAV と長さを返す", async () => {
    const engine = createVoicevoxEngine({ url: fake.url });
    const speech = await engine.synthesize("こんにちは", voice, 1);
    expect(speech.duration).toBe(0.5);
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /speakers",
      "POST /audio_query",
      "POST /synthesis",
    ]);
    const [, query, synthesis] = fake.requests;
    expect(query?.query.get("text")).toBe("こんにちは");
    expect(query?.query.get("speaker")).toBe("3");
    expect(synthesis?.query.get("speaker")).toBe("3");
    expect(JSON.parse(synthesis?.body ?? "")).toEqual({ speedScale: 1.2, kana: "こんにちは" });
  });

  test("話者の一覧は1回だけ取る", async () => {
    const engine = createVoicevoxEngine({ url: fake.url });
    await engine.synthesize("a", voice, 1);
    await engine.synthesize("b", voice, 1);
    expect(await engine.speakers()).toEqual([
      { name: "四国めたん", styles: ["ノーマル"] },
      { name: "ずんだもん", styles: ["あまあま", "ノーマル"] },
    ]);
    expect(fake.requests.filter((r) => r.path === "/speakers")).toHaveLength(1);
  });

  test("話者かスタイルが一覧にないときは合成を頼まずに speaker-not-found", async () => {
    for (const wrong of [{ ...voice, speaker: "いない" }, { ...voice, style: "ないスタイル" }]) {
      const error = await errorOf(createVoicevoxEngine({ url: fake.url }).synthesize("a", wrong, 1));
      expect(error).toBeInstanceOf(SpeakerNotFoundError);
      expect(error.code).toBe("speaker-not-found");
      expect(formatSpeakers((error as SpeakerNotFoundError).speakers)).toEqual([
        "四国めたん（ノーマル）",
        "ずんだもん（あまあま、ノーマル）",
      ]);
    }
    expect(synthesisCount(fake)).toBe(0);
  });

  test("つながらないときは tts-unavailable で、起動の例と接続先を入れる", async () => {
    const url = await closedUrl();
    const error = await errorOf(createVoicevoxEngine({ url }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-unavailable");
    expect(error.exitCode).toBe(1);
    expect(error.message).toContain(`接続先: ${url}`);
    expect(error.message).toContain(VOICEVOX_DOCKER_EXAMPLE);
  });

  test("URL として読めないときも tts-unavailable", async () => {
    const error = await errorOf(createVoicevoxEngine({ url: "not a url" }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-unavailable");
  });

  test("要求がタイムアウトしたら tts-unavailable", async () => {
    fake.hang = true;
    const error = await errorOf(createVoicevoxEngine({ url: fake.url, timeoutMs: 50 }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-unavailable");
  });

  test("タイムアウトの既定は 120 秒", () => {
    expect(VOICEVOX_TIMEOUT_MS).toBe(120_000);
  });

  test("4xx・5xx は状態コードを入れた tts-failed", async () => {
    for (const status of [400, 500]) {
      fake.synthesis = (res) => {
        res.statusCode = status;
        res.end("error");
      };
      const error = await errorOf(createVoicevoxEngine({ url: fake.url }).synthesize("a", voice, 1));
      expect(error.code).toBe("tts-failed");
      expect(error.message).toContain(String(status));
    }
  });

  test("WAV として読めない音声は tts-failed", async () => {
    fake.synthesis = (res) => res.end("<html>not a wav</html>");
    const error = await errorOf(createVoicevoxEngine({ url: fake.url }).synthesize("a", voice, 1));
    expect(error.code).toBe("tts-failed");
  });

  test("話者の一覧の形が違うときは tts-failed", async () => {
    for (const body of ["not json", JSON.stringify({}), JSON.stringify([{ name: "x", styles: [{ name: "y" }] }])]) {
      fake.speakersBody = body;
      const error = await errorOf(createVoicevoxEngine({ url: fake.url }).synthesize("a", voice, 1));
      expect(error.code, body).toBe("tts-failed");
    }
  });

  test("クレジットは VOICEVOX:<話者の名前>", () => {
    expect(voicevoxCredit(voice)).toBe("VOICEVOX:ずんだもん");
  });
});

describe("resolveVoicevoxUrl", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "banger2movie-voicevox-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeConfig(text: string): Promise<void> {
    await mkdir(join(dir, "banger2movie"), { recursive: true });
    await writeFile(join(dir, "banger2movie", "config.yaml"), text);
  }

  test("環境変数・設定・既定の順に選び、末尾の / を除く", async () => {
    expect(await resolveVoicevoxUrl({ XDG_CONFIG_HOME: dir })).toBe(VOICEVOX_DEFAULT_URL);
    await writeConfig("voicevoxUrl: http://127.0.0.1:50999/\n");
    expect(await resolveVoicevoxUrl({ XDG_CONFIG_HOME: dir })).toBe("http://127.0.0.1:50999");
    expect(await resolveVoicevoxUrl({ XDG_CONFIG_HOME: dir, VOICEVOX_URL: "" })).toBe("http://127.0.0.1:50999");
    expect(await resolveVoicevoxUrl({ XDG_CONFIG_HOME: dir, VOICEVOX_URL: "http://h:1//" })).toBe("http://h:1");
  });

  test("環境変数があれば設定ファイルを読まない（読めない設定でも失敗しない）", async () => {
    await writeConfig("voicevoxUrl: [\n");
    expect(await resolveVoicevoxUrl({ XDG_CONFIG_HOME: dir, VOICEVOX_URL: "http://h:1" })).toBe("http://h:1");
    const error = await errorOf(resolveVoicevoxUrl({ XDG_CONFIG_HOME: dir }));
    expect(error.code).toBe("config-invalid");
  });
});
