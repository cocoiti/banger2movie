import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, Sandbox } from "./helpers/cli.js";
import { startIrodori, type FakeIrodori } from "./helpers/irodori.js";

vi.setConfig({ testTimeout: 30_000 });

let sandbox: Sandbox;
let work: string;

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  await mkdir(join(work, "slides"), { recursive: true });
});

afterEach(async () => {
  await sandbox.dispose();
});

interface Slide {
  image?: string;
  narration?: string;
  extra?: string;
}

const header = `version: 1
source:
  url: https://banger.page/alice/talk/v/2
  user: alice
  slug: talk
  version: 2
  title: 題名
  author: Alice
`;

function slideYaml(slide: Slide): string {
  let text = `  - image: ${slide.image ?? "slides/001.png"}\n    narration: ${JSON.stringify(slide.narration ?? "")}\n`;
  if (slide.extra) text += slide.extra;
  return text;
}

async function writeImages(...names: string[]): Promise<void> {
  for (const name of names) await writeFile(join(work, "slides", name), "png");
}

async function writeScript(body: string): Promise<void> {
  await writeFile(join(work, "script.yaml"), body);
}

async function writeSlides(slides: Slide[], prefix = header): Promise<void> {
  await writeScript(`${prefix}slides:\n${slides.map(slideYaml).join("")}`);
}

interface ValidateJson {
  ok: boolean;
  errors: { path: string; message: string }[];
  missingNarration: number[];
}

async function validateJson(target = work): Promise<{ code: number | null; json: ValidateJson }> {
  const result = await sandbox.run(["validate", target, "--json"]);
  return { code: result.code, json: parseSingleJson(result.stdout) as unknown as ValidateJson };
}

describe("誤りの報告", () => {
  test("SCRIPT-005: 複数の誤りを場所付きで一度に報告して 1", async () => {
    await writeImages("001.png", "002.png");
    await writeScript(`version: 2
source:
  url: https://banger.page/alice/talk/v/2
  user: alice
  slug: talk
  version: 2
  title: 題名
  author: Alice
voice:
  speed: 3
slides:
  - image: slides/001.png
    narraton: x
    narration: a
  - image: slides/002.png
    narration: b
    pause: 11
  - image: slides/003.png
    narration: c
`);
    const { code, json } = await validateJson();
    expect(code).toBe(1);
    expect(json.ok).toBe(false);
    const paths = json.errors.map((e) => e.path);
    expect(json.errors.length).toBeGreaterThanOrEqual(4);
    for (const path of ["version", "slides[0].narraton", "slides[1].pause", "voice.speed", "slides[2].image"]) {
      expect(paths).toContain(path);
    }
    for (const error of json.errors) expect(error.message.length).toBeGreaterThan(0);

    const text = await sandbox.run(["validate", work]);
    expect(text.code).toBe(1);
    for (const path of ["version", "slides[0].narraton", "slides[1].pause", "voice.speed", "slides[2].image"]) {
      expect(text.stderr).toContain(`${path}: `);
    }
  });

  test("SCRIPT-006: YAML として読めないときは 1 で行番号を報告する", async () => {
    await writeScript("version: 1\nsource: [unclosed\nslides:\n  - a: b: c\n");
    const { code, json } = await validateJson();
    expect(code).toBe(1);
    expect(json.ok).toBe(false);
    expect(json.errors).toHaveLength(1);
    expect(json.errors[0]?.path).toBe("$");
    expect(json.errors[0]?.message).toMatch(/^\d+ 行目: /);
    expect(json.missingNarration).toEqual([]);
    const text = await sandbox.run(["validate", work]);
    expect(text.code).toBe(1);
    expect(text.stderr).toMatch(/\$: \d+ 行目: /);
  });

  test("SCRIPT-009: すべてのスライドが skip: true なら 1", async () => {
    await writeImages("001.png", "002.png");
    await writeSlides([
      { image: "slides/001.png", extra: "    skip: true\n" },
      { image: "slides/002.png", extra: "    skip: true\n" },
    ]);
    const { code, json } = await validateJson();
    expect(code).toBe(1);
    expect(json.ok).toBe(false);
    expect(json.errors.map((e) => e.path)).toContain("slides");
  });

  test("SCRIPT-011: image が ../x.png なら 1 で slides[0].image の誤りが入る", async () => {
    await writeFile(join(sandbox.root, "x.png"), "png");
    await writeSlides([{ image: "../x.png", narration: "a" }]);
    const { code, json } = await validateJson();
    expect(code).toBe(1);
    expect(json.errors.map((e) => e.path)).toContain("slides[0].image");
  });

  test("SCRIPT-012: pause が文字列なら 1 で slides[0].pause の誤りが入る", async () => {
    await writeImages("001.png");
    await writeSlides([{ narration: "a", extra: '    pause: "a"\n' }]);
    const { code, json } = await validateJson();
    expect(code).toBe(1);
    expect(json.errors.map((e) => e.path)).toContain("slides[0].pause");
  });
});

describe("誤りでないもの", () => {
  test("SCRIPT-007: 2枚目だけ未記入なら ok が true で missingNarration が [2]", async () => {
    await writeImages("001.png", "002.png", "003.png");
    await writeSlides([
      { image: "slides/001.png", narration: "a" },
      { image: "slides/002.png", narration: "  " },
      { image: "slides/003.png", narration: "c" },
    ]);
    const { code, json } = await validateJson();
    expect(code).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.errors).toEqual([]);
    expect(json.missingNarration).toEqual([2]);
  });

  test("SCRIPT-008: 未記入のスライドが skip: true なら missingNarration に入らない", async () => {
    await writeImages("001.png", "002.png", "003.png");
    await writeSlides([
      { image: "slides/001.png", narration: "a" },
      { image: "slides/002.png", narration: "", extra: "    skip: true\n" },
      { image: "slides/003.png", narration: "c" },
    ]);
    const { code, json } = await validateJson();
    expect(code).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.missingNarration).toEqual([]);
  });

  test("SCRIPT-010: 省略できる項目を省いても誤りにならない", async () => {
    await writeImages("001.png");
    await writeSlides([{ narration: "a" }]);
    const { code, json } = await validateJson();
    expect(code).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.errors).toEqual([]);
    const text = await sandbox.run(["validate", work]);
    expect(text.code).toBe(0);
    expect(text.stderr).toContain("誤りはありません");
  });
});

describe("対象の指定", () => {
  test("CLI-004: 存在しないパスは 2", async () => {
    const result = await sandbox.run(["validate", join(sandbox.root, "nothing")]);
    expect(result.code).toBe(2);
  });

  test("CLI-005: 作業フォルダと script.yaml のパスで結果が同じになる", async () => {
    await writeImages("001.png", "002.png");
    await writeSlides([
      { image: "slides/001.png", narration: "a" },
      { image: "slides/002.png", narration: "" },
    ]);
    const byDir = await sandbox.run(["validate", work, "--json"]);
    const byFile = await sandbox.run(["validate", join(work, "script.yaml"), "--json"]);
    expect(byDir.code).toBe(0);
    expect(byFile.code).toBe(byDir.code);
    expect(byFile.stdout).toBe(byDir.stdout);

    await writeSlides([{ image: "slides/missing.png", narration: "a" }]);
    const badDir = await sandbox.run(["validate", work, "--json"]);
    const badFile = await sandbox.run(["validate", join(work, "script.yaml"), "--json"]);
    expect(badDir.code).toBe(1);
    expect(badFile.code).toBe(1);
    expect(badFile.stdout).toBe(badDir.stdout);
  });

  test("CLI-005: -- のあとに置いたパスも同じに解決される", async () => {
    await writeImages("001.png");
    await writeSlides([{ narration: "a" }]);
    const plain = await sandbox.run(["validate", work, "--json"]);
    const dashed = await sandbox.run(["validate", "--json", "--", work]);
    expect(dashed.code).toBe(plain.code);
    expect(dashed.stdout).toBe(plain.stdout);
  });

  test("CLI-015: 存在しないパスは --json で target-not-found の JSON 1つだけを出して 2", async () => {
    const result = await sandbox.run(["validate", join(sandbox.root, "nothing"), "--json"]);
    expect(result.code).toBe(2);
    const json = parseSingleJson(result.stdout);
    expect(json.ok).toBe(false);
    expect((json.error as { code?: unknown }).code).toBe("target-not-found");
  });

  test("CLI-015: script.yaml のないフォルダは --json で target-not-found の JSON 1つだけを出して 2", async () => {
    const result = await sandbox.run(["validate", work, "--json"]);
    expect(result.code).toBe(2);
    const json = parseSingleJson(result.stdout);
    expect(json.ok).toBe(false);
    expect((json.error as { code?: unknown }).code).toBe("target-not-found");
  });
});

describe("手元の資料の版", () => {
  const localHeader = (extra: string) => `version: 1
source:
  url: local:/tmp/decks/talk
  user: alice
  slug: talk
  version: 0
  title: 題名
  author: alice
${extra}`;

  test("SCRIPT-013: source.version 0 は source.local が true のときだけ誤りにならない", async () => {
    await writeImages("001.png");
    await writeSlides([{ narration: "a" }], localHeader("  local: true\n"));
    const ok = await validateJson();
    expect(ok.code).toBe(0);
    expect(ok.json.errors).toEqual([]);

    for (const extra of ["", "  local: false\n"]) {
      await writeSlides([{ narration: "a" }], localHeader(extra));
      const { code, json } = await validateJson();
      expect(code, extra).toBe(1);
      expect(json.errors.map((e) => e.path), extra).toContain("source.version");
    }
  });
});

describe("読み上げのエンジン", () => {
  async function validateVoice(voice: string): Promise<ValidateJson & { code: number | null }> {
    await writeImages("001.png");
    await writeSlides([{ narration: "a" }], `${header}voice:\n${voice}`);
    const { code, json } = await validateJson();
    return { ...json, code };
  }

  test("SCRIPT-014: voice.engine の値と、エンジンに合わない項目・長さの誤りを場所付きで報告する", async () => {
    expect((await validateVoice("  engine: gemini\n")).errors).toEqual([]);

    const nope = await validateVoice("  engine: nope\n");
    expect(nope.errors).toContainEqual({ path: "voice.engine", message: "使えるエンジン: voicevox, gemini, irodori" });

    const style = await validateVoice("  engine: gemini\n  style: ノーマル\n");
    expect(style.errors).toContainEqual({ path: "voice.style", message: "gemini では指定できません" });

    for (const engine of ["", "  engine: voicevox\n"]) {
      for (const key of ["instruction", "model"]) {
        const { errors } = await validateVoice(`${engine}  ${key}: x\n`);
        expect(errors, `${engine}${key}`).toContainEqual({ path: `voice.${key}`, message: "voicevox では指定できません" });
      }
    }

    expect((await validateVoice('  engine: gemini\n  instruction: ""\n')).errors).toEqual([]);
    const long = await validateVoice(`  engine: gemini\n  instruction: ${"あ".repeat(501)}\n`);
    expect(long.errors.map((e) => e.path)).toContain("voice.instruction");
    const model = await validateVoice('  engine: gemini\n  model: ""\n');
    expect(model.errors.map((e) => e.path)).toContain("voice.model");
  });
});

describe("irodori の読み上げの指定", () => {
  let fake: FakeIrodori;

  beforeEach(async () => {
    fake = await startIrodori();
  });

  afterEach(async () => {
    await fake.close();
  });

  async function validateVoice(voice: string): Promise<ValidateJson & { code: number | null }> {
    await writeImages("001.png");
    await writeSlides([{ narration: "a" }], `${header}voice:\n${voice}`);
    const result = await sandbox.run(["validate", work, "--json"], { env: { IRODORI_URL: fake.url } });
    return { ...(parseSingleJson(result.stdout) as unknown as ValidateJson), code: result.code };
  }

  test("SCRIPT-016: irodori の項目とエンジンの組み合わせ・500 文字・voiceCaption の空を場所付きで報告し、サーバにはつながない", async () => {
    expect((await validateVoice("  engine: irodori\n")).errors).toEqual([]);
    expect((await validateVoice("  engine: irodori\n  model: m\n")).errors).toEqual([]);
    expect((await validateVoice('  engine: irodori\n  styleCaption: ""\n')).errors).toEqual([]);

    for (const key of ["speaker", "style", "instruction"]) {
      const { errors } = await validateVoice(`  engine: irodori\n  ${key}: x\n`);
      expect(errors, key).toContainEqual({ path: `voice.${key}`, message: "irodori では指定できません" });
    }
    for (const [engine, name] of [["", "voicevox"], ["  engine: voicevox\n", "voicevox"], ["  engine: gemini\n", "gemini"]] as const) {
      for (const key of ["voiceCaption", "styleCaption"]) {
        const { errors } = await validateVoice(`${engine}  ${key}: x\n`);
        expect(errors, `${engine}${key}`).toContainEqual({ path: `voice.${key}`, message: `${name} では指定できません` });
      }
    }
    for (const key of ["voiceCaption", "styleCaption"]) {
      const { errors } = await validateVoice(`  engine: irodori\n  ${key}: ${"あ".repeat(501)}\n`);
      expect(errors, key).toContainEqual({ path: `voice.${key}`, message: "500 文字以下にしてください（501）" });
    }
    for (const empty of ['""', '"   "']) {
      const { errors } = await validateVoice(`  engine: irodori\n  voiceCaption: ${empty}\n`);
      expect(errors.map((e) => e.path), empty).toContain("voice.voiceCaption");
    }
    expect(fake.requests).toHaveLength(0);
  });
});
