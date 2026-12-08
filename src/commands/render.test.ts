import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Io } from "../io.js";
import { run } from "../main.js";
import type { StopSignal } from "../stop.js";
import { audioResponse, DUMMY_GEMINI_KEY, INTERACTIONS_PATH, sendJson, sentContent, silentPcm, startFakeGemini, type FakeGemini } from "../tts/test-gemini.js";
import { irodoriWav, SPEECH_PATH, startFakeIrodori, VOICES_PATH, type FakeIrodori } from "../tts/test-irodori.js";
import { startFakeVoicevox, synthesisCount, type FakeVoicevox } from "../tts/test-voicevox.js";
import { WAIT, isAlive, waitForPid, writeFakeFfmpeg, writesLastArg, writesPidAndWaits } from "../video/test-ffmpeg.js";

let dir: string;
let bin: string;
let ffmpeg: string;
let fake: FakeVoicevox;
/** 実行中の render が受けているシグナルの口（受けていなければ undefined）。呼ぶと、そのシグナルを受けたことになる。 */
let sendSignal: ((signal: StopSignal) => void) | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-render-"));
  bin = await mkdtemp(join(tmpdir(), "banger2movie-render-bin-"));
  await mkdir(join(dir, "slides"));
  await writeFile(join(dir, "slides", "001.png"), "png");
  // 本物の ffmpeg は受け入れテストで使う。ここでは出力のファイルを書くだけの模したものを使う。
  ffmpeg = await writeFakeFfmpeg(bin, writesLastArg());
  fake = await startFakeVoicevox();
});

afterEach(async () => {
  await fake.close();
  await rm(dir, { recursive: true, force: true });
  await rm(bin, { recursive: true, force: true });
});

async function exec(argv: string[], vars: Record<string, string> = { VOICEVOX_URL: fake.url }) {
  const env = { FFMPEG_PATH: ffmpeg, ...vars };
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
    onStopSignal: (listener) => {
      sendSignal = listener;
      return () => {
        sendSignal = undefined;
      };
    },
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
  test("音声と動画と説明欄の文章を作り、--json に動画・説明欄の文章のパスと長さとスライドの数を返す", async () => {
    await writeScript(TWO_SLIDES);
    const { code, stdout } = await exec(["render", dir, "--json"]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      ok: true,
      video: join(dir, "video.mp4"),
      description: join(dir, "description.txt"),
      duration: 2,
      slides: 2,
    });
    expect(synthesisCount(fake)).toBe(2);
    expect(await readFile(join(dir, "video.mp4"), "utf8")).toBe("video");
  });

  test("--json なしで成功したら、動画のパスと長さと確かめる案内を標準エラーに出す", async () => {
    await writeScript(TWO_SLIDES);
    const { code, stdout, stderr } = await exec(["render", dir]);
    expect(code).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toContain(`動画を作りました: ${join(dir, "video.mp4")}（2.0 秒）`);
    expect(stderr).toContain(`説明欄の文章: ${join(dir, "description.txt")}`);
    expect(stderr.endsWith("動画を確かめてから YouTube Studio で上げてください\n")).toBe(true);
  });

  test("ffmpeg が見つからないときは音声を作らずに ffmpeg-not-found で終える", async () => {
    await writeScript(TWO_SLIDES);
    const { code, stdout } = await exec(["render", dir, "--json"], { VOICEVOX_URL: fake.url, FFMPEG_PATH: "", PATH: "" });
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("ffmpeg-not-found");
    expect(fake.requests).toHaveLength(0);
  });

  test("動画の組み立てに失敗したら ffmpeg-failed で、説明欄の文章を書かない", async () => {
    await writeScript(TWO_SLIDES);
    ffmpeg = await writeFakeFfmpeg(bin, "echo 'Invalid data found' >&2\nexit 1\n");
    const { code, stdout } = await exec(["render", dir, "--json"]);
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error).toEqual({ code: "ffmpeg-failed", message: "ffmpeg が失敗しました（終了コード 1）:\nInvalid data found" });
    expect((await readdir(dir)).sort()).toEqual(["audio", "script.yaml", "slides"]);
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

describe("render（シグナルで止められたとき）", () => {
  test("動画の組み立ての途中で SIGINT を受けたら、ffmpeg を止めて 130 で終わり、--json でも標準出力は空で、前の video.mp4 と description.txt を変えない", async () => {
    await writeScript(TWO_SLIDES);
    await writeFile(join(dir, "video.mp4"), "前の動画");
    await writeFile(join(dir, "description.txt"), "前の説明\n");
    const pidFile = join(bin, "pid");
    const waiting = await writeFakeFfmpeg(bin, writesPidAndWaits(pidFile), "waiting-ffmpeg");
    const running = exec(["render", dir, "--json"], { VOICEVOX_URL: fake.url, FFMPEG_PATH: waiting });
    const pid = await waitForPid(pidFile);
    sendSignal?.("SIGINT");
    const { code, stdout } = await running;
    expect(code).toBe(130);
    expect(stdout).toBe("");
    expect(isAlive(pid)).toBe(false);
    expect(await readFile(join(dir, "video.mp4"), "utf8")).toBe("前の動画");
    expect(await readFile(join(dir, "description.txt"), "utf8")).toBe("前の説明\n");
    expect((await readdir(dir)).sort()).toEqual(["audio", "description.txt", "script.yaml", "slides", "video.mp4"]);
  });

  test("合成の応答を待つ間に SIGTERM を受けたら、応答を待たずに 143 で終わり、標準出力は空で、audio/ に何も残さない", async () => {
    await writeScript(TWO_SLIDES);
    // 合成の要求に応答を返さない。
    fake.synthesis = () => {};
    const running = exec(["render", dir, "--json"]);
    await vi.waitFor(() => expect(synthesisCount(fake)).toBe(1), WAIT);
    sendSignal?.("SIGTERM");
    const { code, stdout } = await running;
    expect(code).toBe(143);
    expect(stdout).toBe("");
    expect(await readdir(join(dir, "audio")).catch(() => [])).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual(["script.yaml", "slides"]);
  });

  test("後始末の間に重ねてシグナルを受けても、最初のシグナルの終了コードで終わる", async () => {
    await writeScript(TWO_SLIDES);
    fake.synthesis = () => {};
    const running = exec(["render", dir]);
    await vi.waitFor(() => expect(synthesisCount(fake)).toBe(1), WAIT);
    sendSignal?.("SIGTERM");
    sendSignal?.("SIGINT");
    expect((await running).code).toBe(143);
  });

  test("render が終わったら、シグナルを受けるのをやめる", async () => {
    await writeScript(TWO_SLIDES);
    const running = exec(["render", dir]);
    await vi.waitFor(() => expect(sendSignal).toBeDefined(), WAIT);
    expect((await running).code).toBe(0);
    expect(sendSignal).toBeUndefined();
  });
});

describe("render（gemini）", () => {
  let gemini: FakeGemini;
  const GEMINI_VOICE = "voice:\n  engine: gemini\n  speaker: Puck\n";

  beforeEach(async () => {
    gemini = await startFakeGemini();
  });

  afterEach(async () => {
    await gemini.close();
  });

  function geminiEnv(extra: Record<string, string> = {}): Record<string, string> {
    return {
      VOICEVOX_URL: fake.url,
      BANGER2MOVIE_GEMINI_API_URL: gemini.url,
      BANGER2MOVIE_GEMINI_RETRY_WAIT_MS: "1",
      GEMINI_API_KEY: DUMMY_GEMINI_KEY,
      ...extra,
    };
  }

  test("模した Gemini で音声を作り、説明欄に Gemini のクレジットを書き、VOICEVOX には要求しない", async () => {
    await writeScript(TWO_SLIDES, GEMINI_VOICE);
    const { code, stdout } = await exec(["render", dir, "--json"], geminiEnv());
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, duration: 4, slides: 2 });
    expect(gemini.requests.map(sentContent)).toEqual([
      { type: "text", text: "一枚目" },
      { type: "text", text: "二枚目" },
    ]);
    expect(fake.requests).toHaveLength(0);
    expect(await readFile(join(dir, "description.txt"), "utf8")).toBe(
      "題名\n\n元の資料: https://banger.page/alice/talk/v/2\n作者: Alice（@alice）\n\n読み上げ: Google Gemini TTS\n",
    );
  });

  test("すべて作ってあれば、API キーがなく Gemini につながらなくても作れる", async () => {
    await writeScript(TWO_SLIDES, GEMINI_VOICE);
    expect((await exec(["render", dir], geminiEnv())).code).toBe(0);
    const url = gemini.url;
    await gemini.close();
    const { code } = await exec(["render", dir], { BANGER2MOVIE_GEMINI_API_URL: url });
    expect(code).toBe(0);
    gemini = await startFakeGemini();
  });

  test("設定の geminiModel を変えると作り直し、モデルを path でなく本文の model に入れる", async () => {
    await writeScript(TWO_SLIDES, GEMINI_VOICE);
    await exec(["render", dir], geminiEnv());
    expect((await exec(["config", "set", "geminiModel", "m-config"])).code).toBe(0);
    gemini.requests.length = 0;
    expect((await exec(["render", dir], geminiEnv())).code).toBe(0);
    expect(gemini.requests.map((r) => r.url)).toEqual([INTERACTIONS_PATH, INTERACTIONS_PATH]);
    expect(gemini.requests.map((r) => (JSON.parse(r.body) as { model: unknown }).model)).toEqual(["m-config", "m-config"]);
  });

  test("API キーがないときは、声の名前より先に gemini-api-key-missing で、要求せず音声を作らない", async () => {
    await writeScript(TWO_SLIDES, "voice:\n  engine: gemini\n  speaker: ずんだもん\n");
    for (const key of [{}, { GEMINI_API_KEY: "  " }] as Record<string, string>[]) {
      const { code, stdout } = await exec(["render", dir, "--json"], { BANGER2MOVIE_GEMINI_API_URL: gemini.url, ...key });
      expect(code).toBe(1);
      expect(JSON.parse(stdout).error).toEqual({
        code: "gemini-api-key-missing",
        message: "Gemini の API キーがありません。環境変数 GEMINI_API_KEY に設定してから、もう一度実行してください",
      });
    }
    const plain = await exec(["render", dir], { BANGER2MOVIE_GEMINI_API_URL: gemini.url });
    expect(plain.stderr).toContain("Gemini の API キーがありません。");
    expect(gemini.requests).toHaveLength(0);
    expect(await readdir(join(dir, "audio")).catch(() => [])).toEqual([]);
  });

  test("ffmpeg がないときは API キーより先に ffmpeg-not-found", async () => {
    await writeScript(TWO_SLIDES, GEMINI_VOICE);
    const { stdout } = await exec(["render", dir, "--json"], { BANGER2MOVIE_GEMINI_API_URL: gemini.url, FFMPEG_PATH: "", PATH: "" });
    expect(JSON.parse(stdout).error.code).toBe("ffmpeg-not-found");
    expect(gemini.requests).toHaveLength(0);
  });

  test("使えない声の名前は speaker-not-found で、--json でも声の名前を1行に1つ標準エラーに出す", async () => {
    await writeScript(TWO_SLIDES, "voice:\n  engine: gemini\n  speaker: ずんだもん\n");
    const { code, stdout, stderr } = await exec(["render", dir, "--json"], geminiEnv());
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error.code).toBe("speaker-not-found");
    const lines = stderr.split("\n");
    expect(lines.slice(0, 2)).toEqual(["声の名前が見つかりません: ずんだもん", "使える声の名前:"]);
    expect(lines).toContain("Kore");
    expect(lines).toContain("Puck");
    expect(gemini.requests).toHaveLength(0);
  });

  test("混み合っているときは --json でも再試行の知らせを標準エラーに出し、標準出力は JSON 1つだけ", async () => {
    await writeScript(TWO_SLIDES, GEMINI_VOICE);
    gemini.respond = (res, index) => {
      if (index === 0) sendJson(res, 503, {});
      else res.end(audioResponse(silentPcm(0.1).toString("base64")));
    };
    const { code, stdout, stderr } = await exec(["render", dir, "--json"], geminiEnv());
    expect(code).toBe(0);
    expect(stderr).toBe("Gemini が混み合っています。2秒待って再試行します（1/3）\n");
    expect(stdout.trim().split("\n")).toHaveLength(1);
    expect(gemini.requests).toHaveLength(3);
  });

  test("キーの値を出力にも作業フォルダにも書かない（応答の誤りにキーがあっても）", async () => {
    await writeScript(TWO_SLIDES, GEMINI_VOICE);
    gemini.respond = (res) => sendJson(res, 400, { error: { message: `invalid ${DUMMY_GEMINI_KEY}` } });
    const failed = await exec(["render", dir, "--json"], geminiEnv());
    expect(JSON.parse(failed.stdout).error.code).toBe("tts-failed");
    gemini.respond = undefined;
    const ok = await exec(["render", dir], geminiEnv());
    expect(ok.code).toBe(0);
    for (const output of [failed.stdout, failed.stderr, ok.stdout, ok.stderr]) expect(output).not.toContain(DUMMY_GEMINI_KEY);
    for (const name of await readdir(join(dir, "audio"))) {
      expect(await readFile(join(dir, "audio", name), "latin1")).not.toContain(DUMMY_GEMINI_KEY);
    }
  });
});

describe("render（irodori の参照音声）", () => {
  let irodori: FakeIrodori;
  const REFERENCE_VOICE = "voice:\n  engine: irodori\n  reference: ref/me.wav\n  styleCaption: 明るく\n";
  const NOTICE = "参照音声を使います: ref/me.wav。本人の許可がある声だけを使ってください";

  beforeEach(async () => {
    irodori = await startFakeIrodori();
    await mkdir(join(dir, "ref"));
    // テストが作る無音の WAV（実在の人の声は使わない）。
    await writeFile(join(dir, "ref", "me.wav"), irodoriWav(0.5));
    await writeScript(TWO_SLIDES, REFERENCE_VOICE);
  });

  afterEach(async () => {
    await irodori.close();
  });

  const noticeLines = (stderr: string): number => stderr.split("\n").filter((line) => line === NOTICE).length;

  test("合成の前に参照音声を1回だけ登録して知らせる行を1行出し、もう一度 render すると要求も知らせる行もない", async () => {
    const first = await exec(["render", dir, "--json"], { IRODORI_URL: irodori.url });
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ ok: true, slides: 2 });
    expect(irodori.requests.map((request) => request.url)).toEqual(["/health", VOICES_PATH, SPEECH_PATH, SPEECH_PATH]);
    expect(noticeLines(first.stderr)).toBe(1);

    irodori.requests.length = 0;
    const second = await exec(["render", dir], { IRODORI_URL: irodori.url });
    expect(second.code).toBe(0);
    expect(irodori.requests).toHaveLength(0);
    expect(second.stderr).not.toContain("参照音声を使います");
  });

  test("参照音声の中身を変えると登録し直して作り直し、名前だけを変えても作り直さない", async () => {
    expect((await exec(["render", dir], { IRODORI_URL: irodori.url })).code).toBe(0);
    irodori.requests.length = 0;

    await writeFile(join(dir, "ref", "me2.wav"), irodoriWav(0.5));
    await rm(join(dir, "ref", "me.wav"));
    await writeScript(TWO_SLIDES, REFERENCE_VOICE.replace("me.wav", "me2.wav"));
    expect((await exec(["render", dir], { IRODORI_URL: irodori.url })).code).toBe(0);
    expect(irodori.requests).toHaveLength(0);

    await writeFile(join(dir, "ref", "me2.wav"), irodoriWav(0.75));
    expect((await exec(["render", dir], { IRODORI_URL: irodori.url })).code).toBe(0);
    expect(irodori.to(VOICES_PATH)).toHaveLength(1);
    expect(irodori.to(SPEECH_PATH)).toHaveLength(2);
  });

  test("登録に失敗したら tts-failed で、合成を頼まず、音声を作らない", async () => {
    irodori.voices = (res) => res.writeHead(500).end();
    const { code, stdout, stderr } = await exec(["render", dir, "--json"], { IRODORI_URL: irodori.url });
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error).toEqual({ code: "tts-failed", message: "参照音声をサーバに登録できませんでした（HTTP 500）" });
    expect(irodori.to(SPEECH_PATH)).toHaveLength(0);
    expect(noticeLines(stderr)).toBe(1);
    expect((await readdir(dir)).sort()).toEqual(["ref", "script.yaml", "slides"]);
  });

  test("作ったあとで参照音声のファイルが消えていれば、サーバに要求せず invalid-script", async () => {
    expect((await exec(["render", dir], { IRODORI_URL: irodori.url })).code).toBe(0);
    irodori.requests.length = 0;
    await rm(join(dir, "ref", "me.wav"));
    const { code, stdout } = await exec(["render", dir, "--json"], { IRODORI_URL: irodori.url });
    expect(code).toBe(1);
    const json = JSON.parse(stdout);
    expect(json.error.code).toBe("invalid-script");
    expect(json.errors).toEqual([{ path: "voice.reference", message: "ファイルがありません: ref/me.wav" }]);
    expect(irodori.requests).toHaveLength(0);
  });
});

describe("render（irodori の 1 枚目の音声を参照音声にする）", () => {
  let irodori: FakeIrodori;
  const THREE_SLIDES = `${TWO_SLIDES}  - image: slides/001.png\n    narration: 三枚目\n`;
  const BASED_VOICE = "voice:\n  engine: irodori\n  firstSlideAsReference: true\n";
  const NOTICE = /^1 枚目の音声を参照音声として登録します（ID: banger2movie-[0-9a-f]{16}）。登録した声はサーバに残ります$/;

  beforeEach(async () => {
    irodori = await startFakeIrodori();
    await writeScript(THREE_SLIDES, BASED_VOICE);
  });

  afterEach(async () => {
    await irodori.close();
  });

  const noticeLines = (stderr: string): number => stderr.split("\n").filter((line) => NOTICE.test(line)).length;
  const sentVoices = (): unknown[] => irodori.to(SPEECH_PATH).map((request) => (JSON.parse(request.body) as { voice: unknown }).voice);

  test("1 枚目を合成してから1回だけ登録して知らせる行を1行出し、残りを登録した声で合成する。もう一度 render すると要求も知らせる行もない", async () => {
    const first = await exec(["render", dir, "--json"], { IRODORI_URL: irodori.url });
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ ok: true, slides: 3 });
    expect(irodori.requests.map((request) => request.url)).toEqual(["/health", SPEECH_PATH, VOICES_PATH, SPEECH_PATH, SPEECH_PATH]);
    const [base, ...rest] = sentVoices();
    expect(base).toBe("none");
    expect(rest).toEqual([expect.stringMatching(/^banger2movie-[0-9a-f]{16}$/), rest[0]]);
    expect(first.stderr).toContain(`（ID: ${String(rest[0])}）`);
    expect(noticeLines(first.stderr)).toBe(1);

    irodori.requests.length = 0;
    const second = await exec(["render", dir], { IRODORI_URL: irodori.url });
    expect(second.code).toBe(0);
    expect(irodori.requests).toHaveLength(0);
    expect(second.stderr).not.toContain("参照音声として登録します");
  });

  test("firstSlideAsReference を省いても、true を書いたときと同じ順で登録して残りを登録した声で合成する", async () => {
    await writeScript(THREE_SLIDES, "voice:\n  engine: irodori\n");
    const { code, stderr } = await exec(["render", dir], { IRODORI_URL: irodori.url });
    expect(code).toBe(0);
    expect(irodori.requests.map((request) => request.url)).toEqual(["/health", SPEECH_PATH, VOICES_PATH, SPEECH_PATH, SPEECH_PATH]);
    const [base, ...rest] = sentVoices();
    expect(base).toBe("none");
    expect(rest).toEqual([expect.stringMatching(/^banger2movie-[0-9a-f]{16}$/), rest[0]]);
    expect(noticeLines(stderr)).toBe(1);
  });

  test("firstSlideAsReference を false にすると、登録せずに残りのスライドだけを作り直す", async () => {
    expect((await exec(["render", dir], { IRODORI_URL: irodori.url })).code).toBe(0);
    irodori.requests.length = 0;
    await writeScript(THREE_SLIDES, BASED_VOICE.replace("true", "false"));
    const { code, stderr } = await exec(["render", dir], { IRODORI_URL: irodori.url });
    expect(code).toBe(0);
    expect(irodori.requests.map((request) => request.url)).toEqual(["/health", SPEECH_PATH, SPEECH_PATH]);
    expect(sentVoices()).toEqual(["none", "none"]);
    expect(stderr).not.toContain("参照音声として登録します");
  });

  test("登録に失敗したら tts-failed で、1 枚目の音声だけを残し、残りを合成しない", async () => {
    irodori.voices = (res) => res.writeHead(500).end();
    const { code, stdout, stderr } = await exec(["render", dir, "--json"], { IRODORI_URL: irodori.url });
    expect(code).toBe(1);
    expect(JSON.parse(stdout).error).toEqual({ code: "tts-failed", message: "参照音声をサーバに登録できませんでした（HTTP 500）" });
    expect(irodori.to(SPEECH_PATH)).toHaveLength(1);
    expect(noticeLines(stderr)).toBe(1);
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["001.json", "001.wav"]);
  });
});
