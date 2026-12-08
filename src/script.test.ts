import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { loadScript, validateScript } from "./script.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-script-"));
  await mkdir(join(dir, "slides"));
  for (const name of ["001.png", "002.png", "003.png"]) await writeFile(join(dir, "slides", name), "png");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const SOURCE = `source:
  url: https://banger.page/alice/talk/v/2
  user: alice
  slug: talk
  version: 2
  title: 題名
  author: Alice
`;

/** 省ける項目をすべて省いた台本。`slides` の部分だけを差し替える。 */
function script(slides: string, head = "version: 1\n" + SOURCE): string {
  return `${head}slides:\n${slides}`;
}

const ONE_SLIDE = `  - image: slides/001.png
    narration: こんにちは
`;

describe("validateScript", () => {
  test("省ける項目を省いても誤りにならず、既定値を埋める", async () => {
    const result = await validateScript(script(ONE_SLIDE), dir);
    expect(result.errors).toEqual([]);
    expect(result.missingNarration).toEqual([]);
    expect(result.script).toEqual({
      version: 1,
      source: {
        url: "https://banger.page/alice/talk/v/2",
        user: "alice",
        slug: "talk",
        version: 2,
        title: "題名",
        author: "Alice",
        lang: "ja",
        local: false,
      },
      video: { width: 1920, height: 1080, fps: 30 },
      voice: { engine: "voicevox", speaker: "ずんだもん", style: "ノーマル", speed: 1 },
      slides: [
        {
          image: "slides/001.png",
          imagePath: join(dir, "slides", "001.png"),
          text: "",
          notes: "",
          narration: "こんにちは",
          pause: 0.5,
          skip: false,
        },
      ],
    });
  });

  test("すべての項目を書いた台本は書いた値を使う", async () => {
    const text = `version: 1
${SOURCE}  lang: en
video:
  width: 1280
  height: 720
  fps: 60
voice:
  engine: voicevox
  speaker: 四国めたん
  style: あまあま
  speed: 1.5
slides:
  - image: slides/001.png
    text: |
      元のテキスト
    notes: メモ
    narration: 読む
    pause: 0
    skip: true
  - image: ./slides/002.png
    narration: 読む
    pause: 10
`;
    const result = await validateScript(text, dir);
    expect(result.errors).toEqual([]);
    expect(result.script?.source.lang).toBe("en");
    expect(result.script?.video).toEqual({ width: 1280, height: 720, fps: 60 });
    expect(result.script?.voice).toEqual({ engine: "voicevox", speaker: "四国めたん", style: "あまあま", speed: 1.5 });
    expect(result.script?.slides[0]).toMatchObject({ text: "元のテキスト\n", notes: "メモ", pause: 0, skip: true });
    expect(result.script?.slides[1]).toMatchObject({ pause: 10, skip: false });
  });

  test("gemini では style を持たず、指示・モデル・声の名前を読み、声の名前の既定は Kore", async () => {
    const minimal = await validateScript(script(ONE_SLIDE, `version: 1\n${SOURCE}voice:\n  engine: gemini\n`), dir);
    expect(minimal.errors).toEqual([]);
    expect(minimal.script?.voice).toEqual({ engine: "gemini", speaker: "Kore", speed: 1, instruction: "", model: undefined });
    const full = `voice:\n  engine: gemini\n  speaker: Puck\n  speed: 1.2\n  instruction: 明るく\n  model: m-script\n`;
    const result = await validateScript(script(ONE_SLIDE, `version: 1\n${SOURCE}${full}`), dir);
    expect(result.script?.voice).toEqual({ engine: "gemini", speaker: "Puck", speed: 1.2, instruction: "明るく", model: "m-script" });
  });

  test("gemini の指示は空文字・空白だけなら指示なしにそろえ、500 文字（コードポイント）までは認める", async () => {
    for (const [instruction, expected] of [
      ['""', ""],
      ['"  "', ""],
      ["𩸽".repeat(500), "𩸽".repeat(500)],
    ] as const) {
      const text = script(ONE_SLIDE, `version: 1\n${SOURCE}voice:\n  engine: gemini\n  instruction: ${instruction}\n`);
      const result = await validateScript(text, dir);
      expect(result.errors).toEqual([]);
      expect(result.script?.voice).toMatchObject({ instruction: expected });
    }
  });

  test("irodori では話者とスタイルを持たず、声の説明・話し方・モデルを読み、既定の文を埋める", async () => {
    const minimal = await validateScript(script(ONE_SLIDE, `version: 1\n${SOURCE}voice:\n  engine: irodori\n`), dir);
    expect(minimal.errors).toEqual([]);
    expect(minimal.script?.voice).toEqual({
      engine: "irodori",
      speed: 1,
      model: undefined,
      voiceCaption: "落ち着いた、聞き取りやすい女性の声",
      styleCaption: "穏やかに、はっきりと話す",
    });
    const full = `voice:\n  engine: irodori\n  speed: 1.2\n  model: m-script\n  voiceCaption: " 低めの男性の声 "\n  styleCaption: 明るく\n`;
    const result = await validateScript(script(ONE_SLIDE, `version: 1\n${SOURCE}${full}`), dir);
    expect(result.errors).toEqual([]);
    expect(result.script?.voice).toEqual({ engine: "irodori", speed: 1.2, model: "m-script", voiceCaption: " 低めの男性の声 ", styleCaption: "明るく" });
  });

  test("irodori の話し方は空文字・空白だけなら話し方なしにそろえ、500 文字（コードポイント）までは認める", async () => {
    for (const [caption, expected] of [
      ['""', ""],
      ['"  "', ""],
      ["𩸽".repeat(500), "𩸽".repeat(500)],
    ] as const) {
      const text = script(ONE_SLIDE, `version: 1\n${SOURCE}voice:\n  engine: irodori\n  styleCaption: ${caption}\n  voiceCaption: ${"𩸽".repeat(500)}\n`);
      const result = await validateScript(text, dir);
      expect(result.errors).toEqual([]);
      expect(result.script?.voice).toMatchObject({ styleCaption: expected, voiceCaption: "𩸽".repeat(500) });
    }
  });

  test("エンジンに合わない項目は、中身が正しくなくても「指定できません」だけを返す", async () => {
    const text = script(ONE_SLIDE, `version: 1\n${SOURCE}voice:\n  engine: irodori\n  speaker: ""\n  style: 1\n  instruction: ${"あ".repeat(501)}\n`);
    expect((await validateScript(text, dir)).errors).toEqual([
      { path: "voice.speaker", message: "irodori では指定できません" },
      { path: "voice.style", message: "irodori では指定できません" },
      { path: "voice.instruction", message: "irodori では指定できません" },
    ]);
  });

  test("エンジンの名前が使えないときは、エンジンに合わない項目の誤りを重ねない", async () => {
    const text = script(ONE_SLIDE, `version: 1\n${SOURCE}voice:\n  engine: nope\n  style: ノーマル\n  model: m\n`);
    expect((await validateScript(text, dir)).errors).toEqual([{ path: "voice.engine", message: "使えるエンジン: voicevox, gemini, irodori" }]);
  });

  test("複数の誤りをそれぞれの場所で一度に返す", async () => {
    const text = `version: 2
${SOURCE}voice:
  speed: 3
slides:
  - image: slides/001.png
    narraton: x
    narration: a
  - image: slides/002.png
    narration: b
    pause: 11
  - image: slides/nope.png
    narration: c
`;
    const result = await validateScript(text, dir);
    expect(result.script).toBeUndefined();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        { path: "version", message: "1 にしてください（2）" },
        { path: "voice.speed", message: "0.5 以上 2.0 以下の数にしてください（3）" },
        { path: "slides[0].narraton", message: "知らない項目です" },
        { path: "slides[1].pause", message: "0 以上 10 以下の数にしてください（11）" },
        { path: "slides[2].image", message: "ファイルがありません: slides/nope.png" },
      ]),
    );
    expect(result.errors).toHaveLength(5);
  });

  test.each([
    ["1 行目", "version: 1\nslides: [a, b\n", 3],
    ["引用符", 'version: 1\ntitle: "abc\n', 3],
  ])("YAML として読めないときは行番号付きの1件だけ（%s）", async (_, text, line) => {
    const result = await validateScript(text, dir);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.path).toBe("$");
    expect(result.errors[0]?.message).toMatch(new RegExp(`^${line} 行目: \\S`));
    expect(result.missingNarration).toEqual([]);
  });

  test("解決できない別名は YAML として読めない誤り", async () => {
    const result = await validateScript("version: 1\nslides: *nope\n", dir);
    expect(result.errors).toEqual([{ path: "$", message: "2 行目: 別名 *nope の錨（&nope）がありません" }]);
  });

  test.each([["空のファイル", ""], ["配列", "- a\n"], ["文字列", "abc\n"]])(
    "最上位が連想配列でないときはその1件だけ（%s）",
    async (_, text) => {
      expect(await validateScript(text, dir)).toEqual({
        errors: [{ path: "$", message: "script.yaml の最上位は連想配列にしてください" }],
        missingNarration: [],
        script: undefined,
      });
    },
  );

  test("必須の項目がない", async () => {
    const result = await validateScript("source:\n  user: alice\nslides:\n  - text: x\n", dir);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        { path: "version", message: "必須の項目です" },
        { path: "source.url", message: "必須の項目です" },
        { path: "source.version", message: "必須の項目です" },
        { path: "slides[0].image", message: "必須の項目です" },
        { path: "slides[0].narration", message: "必須の項目です" },
      ]),
    );
    const missingRoot = await validateScript("version: 1\n", dir);
    expect(missingRoot.errors).toEqual([
      { path: "source", message: "必須の項目です" },
      { path: "slides", message: "必須の項目です" },
    ]);
  });

  test("型が違うときは暗黙に変換せず誤りにする", async () => {
    const text = script(`  - image: slides/001.png
    narration: 123
    pause: "a"
    skip: "yes"
    text: true
`);
    const result = await validateScript(text, dir);
    expect(result.errors).toEqual([
      { path: "slides[0].text", message: "文字列にしてください（true）" },
      { path: "slides[0].narration", message: "文字列にしてください（123）" },
      { path: "slides[0].pause", message: '数にしてください（"a"）' },
      { path: "slides[0].skip", message: 'true か false にしてください（"yes"）' },
    ]);
  });

  test("連想配列・配列の型が違う", async () => {
    const result = await validateScript(`version: 1\nsource: x\nvideo: [1]\nslides:\n  - a\n`, dir);
    expect(result.errors).toEqual([
      { path: "source", message: '連想配列にしてください（"x"）' },
      { path: "video", message: "連想配列にしてください（配列）" },
      { path: "slides[0]", message: '連想配列にしてください（"a"）' },
    ]);
    const notArray = await validateScript(`version: 1\n${SOURCE}slides: {}\n`, dir);
    expect(notArray.errors).toEqual([{ path: "slides", message: "配列にしてください（連想配列）" }]);
  });

  test.each([
    ["video:\n  width: 1921\n", "video.width", "2 以上の偶数の整数にしてください（1921）"],
    ["video:\n  height: 0\n", "video.height", "2 以上の偶数の整数にしてください（0）"],
    ["video:\n  fps: 61\n", "video.fps", "1 以上 60 以下の整数にしてください（61）"],
    ["video:\n  fps: 29.97\n", "video.fps", "1 以上 60 以下の整数にしてください（29.97）"],
    ["video:\n  fps: \"30\"\n", "video.fps", '整数にしてください（"30"）'],
    ["voice:\n  speed: 0.4\n", "voice.speed", "0.5 以上 2.0 以下の数にしてください（0.4）"],
    ["voice:\n  speed: .nan\n", "voice.speed", "0.5 以上 2.0 以下の数にしてください（NaN）"],
    ["voice:\n  engine: say\n", "voice.engine", "使えるエンジン: voicevox, gemini, irodori"],
    ["voice:\n  engine: gemini\n  style: ノーマル\n", "voice.style", "gemini では指定できません"],
    ["voice:\n  instruction: 明るく\n", "voice.instruction", "voicevox では指定できません"],
    ["voice:\n  engine: voicevox\n  model: m\n", "voice.model", "voicevox では指定できません"],
    ["voice:\n  engine: gemini\n  model: \"\"\n", "voice.model", '空でない文字列にしてください（""）'],
    ["voice:\n  engine: gemini\n  instruction: 1\n", "voice.instruction", "文字列にしてください（1）"],
    [`voice:\n  engine: gemini\n  instruction: ${"あ".repeat(501)}\n`, "voice.instruction", "500 文字以下にしてください（501）"],
    ["voice:\n  engine: irodori\n  speaker: ずんだもん\n", "voice.speaker", "irodori では指定できません"],
    ["voice:\n  engine: irodori\n  style: ノーマル\n", "voice.style", "irodori では指定できません"],
    ["voice:\n  engine: irodori\n  instruction: 明るく\n", "voice.instruction", "irodori では指定できません"],
    ["voice:\n  engine: irodori\n  model: \"\"\n", "voice.model", '空でない文字列にしてください（""）'],
    ["voice:\n  voiceCaption: 低め\n", "voice.voiceCaption", "voicevox では指定できません"],
    ["voice:\n  engine: voicevox\n  styleCaption: 明るく\n", "voice.styleCaption", "voicevox では指定できません"],
    ["voice:\n  engine: gemini\n  voiceCaption: 低め\n", "voice.voiceCaption", "gemini では指定できません"],
    ["voice:\n  engine: gemini\n  styleCaption: 明るく\n", "voice.styleCaption", "gemini では指定できません"],
    [`voice:\n  engine: irodori\n  voiceCaption: ${"あ".repeat(501)}\n`, "voice.voiceCaption", "500 文字以下にしてください（501）"],
    [`voice:\n  engine: irodori\n  styleCaption: ${"あ".repeat(501)}\n`, "voice.styleCaption", "500 文字以下にしてください（501）"],
    ["voice:\n  engine: irodori\n  voiceCaption: \"\"\n", "voice.voiceCaption", "声の説明は空にできません（省くと既定の声の説明を使います）"],
    ["voice:\n  engine: irodori\n  voiceCaption: \"  \"\n", "voice.voiceCaption", "声の説明は空にできません（省くと既定の声の説明を使います）"],
    ["voice:\n  engine: irodori\n  voiceCaption: 1\n", "voice.voiceCaption", "文字列にしてください（1）"],
    ["voice:\n  engine: irodori\n  styleCaption: [a]\n", "voice.styleCaption", "文字列にしてください（配列）"],
    ["voice:\n  speaker: \" \"\n", "voice.speaker", '空でない文字列にしてください（" "）'],
    ["voice:\n  style: 1\n", "voice.style", "空でない文字列にしてください（1）"],
    ["voice:\n  pitch: 1\n", "voice.pitch", "知らない項目です"],
    ["extra: 1\n", "extra", "知らない項目です"],
  ])("範囲・型・名前の誤り %j", async (part, path, message) => {
    const result = await validateScript(script(ONE_SLIDE, `version: 1\n${SOURCE}${part}`), dir);
    expect(result.errors).toEqual([{ path, message }]);
  });

  test.each([
    ["source.local がない", ""],
    ["source.local が false", "  local: false\n"],
  ])("%s なら source.version は1以上の整数", async (_name, local) => {
    const text = script(ONE_SLIDE, `version: 1\n${SOURCE.replace("version: 2", "version: 0")}${local}`);
    expect((await validateScript(text, dir)).errors).toEqual([
      { path: "source.version", message: "1 以上の整数（0 は source.local が true のときだけ）にしてください（0）" },
    ]);
  });

  test("source.local が true なら source.version の 0 を認め、負の数は誤りにする", async () => {
    const ok = await validateScript(script(ONE_SLIDE, `version: 1\n${SOURCE.replace("version: 2", "version: 0")}  local: true\n`), dir);
    expect(ok.errors).toEqual([]);
    expect(ok.script?.source).toMatchObject({ version: 0, local: true });
    const negative = script(ONE_SLIDE, `version: 1\n${SOURCE.replace("version: 2", "version: -1")}  local: true\n`);
    expect((await validateScript(negative, dir)).errors).toEqual([{ path: "source.version", message: "0 以上の整数にしてください（-1）" }]);
  });

  test("source.local が真偽値でなければ誤りにし、source.version の 0 も認めない", async () => {
    const text = script(ONE_SLIDE, `version: 1\n${SOURCE.replace("version: 2", "version: 0")}  local: "yes"\n`);
    expect((await validateScript(text, dir)).errors).toEqual([
      { path: "source.local", message: 'true か false にしてください（"yes"）' },
      { path: "source.version", message: "1 以上の整数（0 は source.local が true のときだけ）にしてください（0）" },
    ]);
  });

  test("version が文字列の 1 なら誤り", async () => {
    const text = script(ONE_SLIDE, `version: "1"\n${SOURCE}`);
    expect((await validateScript(text, dir)).errors).toEqual([{ path: "version", message: '1 にしてください（"1"）' }]);
  });

  test("キーが重なるときはその場所で誤りにする", async () => {
    const text = script(`  - image: slides/001.png
    narration: a
    narration: b
`, `version: 1\nversion: 1\n${SOURCE}`);
    expect((await validateScript(text, dir)).errors).toEqual([
      { path: "version", message: "項目が重なっています" },
      { path: "slides[0].narration", message: "項目が重なっています" },
    ]);
  });

  test.each(["../x.png", "/etc/hosts", "slides/../../x.png"])("フォルダの外を指す画像 %s は誤り", async (image) => {
    const result = await validateScript(script(`  - image: ${image}\n    narration: a\n`), dir);
    expect(result.errors).toEqual([
      { path: "slides[0].image", message: "script.yaml のあるフォルダの中の相対パスにしてください" },
    ]);
  });

  test("画像のパスがフォルダならファイルがない誤り", async () => {
    const result = await validateScript(script("  - image: slides\n    narration: a\n"), dir);
    expect(result.errors).toEqual([{ path: "slides[0].image", message: "ファイルがありません: slides" }]);
  });

  test("slides が空なら誤り", async () => {
    const result = await validateScript(`version: 1\n${SOURCE}slides: []\n`, dir);
    expect(result.errors).toEqual([{ path: "slides", message: "1 つ以上のスライドが要ります" }]);
  });

  test("すべてのスライドが skip: true なら誤り", async () => {
    const slides = `  - image: slides/001.png
    narration: a
    skip: true
  - image: slides/002.png
    narration: ""
    skip: true
`;
    const result = await validateScript(script(slides), dir);
    expect(result.errors).toEqual([
      { path: "slides", message: "動画に入れるスライドがありません（すべて skip: true です）" },
    ]);
    expect(result.missingNarration).toEqual([]);
  });

  test("未記入のスライドの番号を返し、skip: true のものは除く", async () => {
    const slides = `  - image: slides/001.png
    narration: a
  - image: slides/002.png
    narration: "  \\n"
  - image: slides/003.png
    narration: ""
    skip: true
`;
    const result = await validateScript(script(slides), dir);
    expect(result.errors).toEqual([]);
    expect(result.missingNarration).toEqual([2]);
    expect(result.script?.slides).toHaveLength(3);
  });

  test("誤りがあっても未記入の番号を返す", async () => {
    const result = await validateScript(script('  - image: slides/nope.png\n    narration: ""\n'), dir);
    expect(result.errors).toHaveLength(1);
    expect(result.missingNarration).toEqual([1]);
  });
});

describe("loadScript", () => {
  test("ファイルを読み、そのフォルダから画像を解決する", async () => {
    await writeFile(join(dir, "script.yaml"), script(ONE_SLIDE));
    const result = await loadScript(join(dir, "script.yaml"));
    expect(result.errors).toEqual([]);
    expect(result.script?.slides[0]?.imagePath).toBe(join(dir, "slides", "001.png"));
  });
});
