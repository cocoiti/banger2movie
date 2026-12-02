import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Io } from "../io.js";
import { run } from "../main.js";
import { startFakeVoicevox, synthesisCount, type FakeVoicevox } from "../tts/test-voicevox.js";

let dir: string;
let fake: FakeVoicevox;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-render-"));
  await mkdir(join(dir, "slides"));
  await writeFile(join(dir, "slides", "001.png"), "png");
  fake = await startFakeVoicevox();
});

afterEach(async () => {
  await fake.close();
  await rm(dir, { recursive: true, force: true });
});

async function exec(argv: string[], env: Record<string, string> = { VOICEVOX_URL: fake.url }) {
  let stdout = "";
  let stderr = "";
  const io: Io = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin: new PassThrough(),
    stdinIsTTY: false,
    env: { HOME: dir, XDG_CONFIG_HOME: join(dir, "xdg"), ...env },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

async function writeScript(slides: string, voice = ""): Promise<void> {
  await writeFile(
    join(dir, "script.yaml"),
    `version: 1
source:
  url: https://banger.page/alice/talk/v/2
  user: alice
  slug: talk
  version: 2
  title: 題名
  author: Alice
${voice}slides:
${slides}`,
  );
}

const TWO_SLIDES = `  - image: slides/001.png
    narration: 一枚目
  - image: slides/001.png
    narration: 二枚目
`;

describe("render", () => {
  test("音声を作り、--json に各スライドの音声を返す", async () => {
    await writeScript(TWO_SLIDES);
    const { code, stdout } = await exec(["render", dir, "--json"]);
    expect(code).toBe(0);
    const json = JSON.parse(stdout);
    expect(json.ok).toBe(true);
    expect(json.audio).toEqual([
      { slide: 1, path: join(dir, "audio", "001.wav"), duration: 0.5, cached: false },
      { slide: 2, path: join(dir, "audio", "002.wav"), duration: 0.5, cached: false },
    ]);
    expect(synthesisCount(fake)).toBe(2);
  });

  test("--json なしでは進み具合を標準エラーに出す", async () => {
    await writeScript(TWO_SLIDES);
    await exec(["render", dir]);
    const { code, stderr } = await exec(["render", dir]);
    expect(code).toBe(0);
    expect(stderr).toContain(`作ってある音声を使います: ${join("audio", "001.wav")}`);
  });

  test("検証の誤りは invalid-script で、errors と missingNarration を足し、エンジンに要求しない", async () => {
    await writeScript(TWO_SLIDES, "voice:\n  speed: 3\n");
    const { code, stdout } = await exec(["render", dir, "--json"]);
    expect(code).toBe(1);
    const json = JSON.parse(stdout);
    expect(json.error.code).toBe("invalid-script");
    expect(json.errors.map((e: { path: string }) => e.path)).toEqual(["voice.speed"]);
    expect(json.missingNarration).toEqual([]);
    expect(fake.requests).toHaveLength(0);
  });

  test("--json なしの検証の誤りは validate と同じ形で標準エラーに出す", async () => {
    await writeScript(TWO_SLIDES, "voice:\n  speed: 3\n");
    const { code, stderr } = await exec(["render", dir]);
    expect(code).toBe(1);
    expect(stderr).toBe("voice.speed: 0.5 以上 2.0 以下の数にしてください（3）\n");
  });

  test("未記入のスライドは narration-missing で、番号を入れ、エンジンに要求しない", async () => {
    await writeScript(`  - image: slides/001.png
    narration: 一枚目
  - image: slides/001.png
    narration: ""
  - image: slides/001.png
    narration: " "
`);
    const { code, stdout } = await exec(["render", dir, "--json"]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error).toEqual({ code: "narration-missing", message: "未記入のスライド: 2, 3" });
    expect(fake.requests).toHaveLength(0);
  });

  test("話者が見つからないときは、--json でも使える話者を標準エラーに1話者1行で出す", async () => {
    await writeScript(TWO_SLIDES, "voice:\n  speaker: いない\n");
    const lines = [
      "話者が見つかりません: いない（ノーマル）",
      "使える話者:",
      "四国めたん（ノーマル）",
      "ずんだもん（あまあま、ノーマル）",
      "",
    ];
    const withJson = await exec(["render", dir, "--json"]);
    expect(withJson.code).toBe(1);
    expect(JSON.parse(withJson.stdout).error.code).toBe("speaker-not-found");
    expect(withJson.stderr.split("\n")).toEqual(lines);
    const plain = await exec(["render", dir]);
    expect(plain.code).toBe(1);
    expect(plain.stderr.split("\n")).toEqual(lines);
    expect(synthesisCount(fake)).toBe(0);
  });

  test("VOICEVOX_URL が空なら設定の voicevoxUrl を使う", async () => {
    await writeScript(TWO_SLIDES);
    expect((await exec(["config", "set", "voicevoxUrl", `${fake.url}/`])).code).toBe(0);
    const { code } = await exec(["render", dir], { VOICEVOX_URL: "" });
    expect(code).toBe(0);
    expect(synthesisCount(fake)).toBe(2);
  });

  test("つながらないときは tts-unavailable で、--json なしでは案内を標準エラーに出す", async () => {
    await writeScript(TWO_SLIDES);
    const url = fake.url;
    await fake.close();
    const { code, stderr } = await exec(["render", dir], { VOICEVOX_URL: url });
    expect(code).toBe(1);
    expect(stderr).toContain(`接続先: ${url}`);
    expect(stderr).toContain("docker run --rm -p 127.0.0.1:50021:50021 voicevox/voicevox_engine:cpu-latest");
    fake = await startFakeVoicevox();
  });

  test("対象が見つからないときは target-not-found で 2", async () => {
    for (const target of [join(dir, "none"), join(dir, "slides")]) {
      const { code, stdout } = await exec(["render", target, "--json"]);
      expect(code).toBe(2);
      expect(JSON.parse(stdout).error.code).toBe("target-not-found");
    }
  });

  test("合成に失敗したら audio/ に書きかけのファイルを残さない", async () => {
    await writeScript(TWO_SLIDES);
    fake.synthesis = (res) => {
      res.statusCode = 500;
      res.end();
    };
    const { code, stdout } = await exec(["render", dir, "--json"]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("tts-failed");
    expect(await readdir(join(dir, "audio")).catch(() => [])).toEqual([]);
  });
});
