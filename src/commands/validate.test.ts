import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Io } from "../io.js";
import { run } from "../main.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-validate-"));
  await mkdir(join(dir, "slides"));
  await writeFile(join(dir, "slides", "001.png"), "png");
  await writeFile(join(dir, "slides", "002.png"), "png");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function exec(...argv: string[]) {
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
    onStopSignal: () => () => {},
    env: { HOME: dir, XDG_CONFIG_HOME: join(dir, "xdg") },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

function script(slides: string): string {
  return `version: 1
source:
  url: https://banger.page/alice/talk/v/2
  user: alice
  slug: talk
  version: 2
  title: 題名
  author: Alice
slides:
${slides}`;
}

const VALID = script(`  - image: slides/001.png
    narration: a
  - image: slides/002.png
    narration: ""
`);

const INVALID = script(`  - image: slides/001.png
    narration: ""
    pause: 11
  - image: ../x.png
    narration: b
`);

describe("validate", () => {
  test("誤りがなければ 0 で、誤りがないことと未記入の番号を標準エラーに出す", async () => {
    await writeFile(join(dir, "script.yaml"), VALID);
    expect(await exec("validate", dir)).toEqual({
      code: 0,
      stdout: "",
      stderr: "誤りはありません\n未記入のスライド: 2\n",
    });
  });

  test("--json で誤りがなければ ok が true で errors と missingNarration を出す", async () => {
    await writeFile(join(dir, "script.yaml"), VALID);
    expect(await exec("validate", dir, "--json")).toEqual({
      code: 0,
      stdout: `${JSON.stringify({ ok: true, errors: [], missingNarration: [2] })}\n`,
      stderr: "",
    });
  });

  test("誤りがあれば 1 で、誤りを1つにつき1行と未記入の行を標準エラーに出す", async () => {
    await writeFile(join(dir, "script.yaml"), INVALID);
    expect(await exec("validate", dir)).toEqual({
      code: 1,
      stdout: "",
      stderr: [
        "slides[0].pause: 0 以上 10 以下の数にしてください（11）",
        "slides[1].image: script.yaml のあるフォルダの中の相対パスにしてください",
        "未記入のスライド: 1",
        "",
      ].join("\n"),
    });
  });

  test("--json で誤りがあれば invalid-script の失敗の形に errors と missingNarration を足す", async () => {
    await writeFile(join(dir, "script.yaml"), INVALID);
    expect(await exec("validate", dir, "--json")).toEqual({
      code: 1,
      stdout: `${JSON.stringify({
        ok: false,
        error: { code: "invalid-script", message: "2 件の誤りがあります" },
        errors: [
          { path: "slides[0].pause", message: "0 以上 10 以下の数にしてください（11）" },
          { path: "slides[1].image", message: "script.yaml のあるフォルダの中の相対パスにしてください" },
        ],
        missingNarration: [1],
      })}\n`,
      stderr: "",
    });
  });

  test("YAML として読めなければ 1 で、missingNarration は空", async () => {
    await writeFile(join(dir, "script.yaml"), "version: 1\nslides: [\n");
    const { code, stdout } = await exec("validate", dir, "--json");
    expect(code).toBe(1);
    const json = JSON.parse(stdout);
    expect(json.errors).toHaveLength(1);
    expect(json.errors[0].path).toBe("$");
    expect(json.errors[0].message).toMatch(/^\d+ 行目: /);
    expect(json.missingNarration).toEqual([]);
  });

  test("作業フォルダと script.yaml のパスで結果が同じ", async () => {
    await writeFile(join(dir, "script.yaml"), INVALID);
    expect(await exec("validate", join(dir, "script.yaml"), "--json")).toEqual(await exec("validate", dir, "--json"));
    expect(await exec("validate", join(dir, "script.yaml"))).toEqual(await exec("validate", dir));
  });

  test("ファイル名は問わず、画像はそのファイルのフォルダから解決する", async () => {
    await writeFile(join(dir, "other.yaml"), VALID);
    expect((await exec("validate", join(dir, "other.yaml"))).code).toBe(0);
  });

  test("-- のあとのパスも対象として扱う", async () => {
    await writeFile(join(dir, "script.yaml"), VALID);
    const { code, stdout } = await exec("validate", "--json", "--", dir);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).missingNarration).toEqual([2]);
  });

  test("-- のあとの --json はパスとして扱う", async () => {
    const { code, stdout, stderr } = await exec("validate", "--", "--json");
    expect(code).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toBe("対象が見つかりません: --json\n");
  });

  test("存在しないパスは 2 で、標準エラーに誤りを1行出す", async () => {
    const missing = join(dir, "nope");
    expect(await exec("validate", missing)).toEqual({ code: 2, stdout: "", stderr: `対象が見つかりません: ${missing}\n` });
  });

  test.each([
    ["存在しないパス", "nope"],
    ["script.yaml のないフォルダ", "slides"],
  ])("--json で %s は target-not-found の JSON だけを出して 2", async (_, name) => {
    const target = join(dir, name);
    const { code, stdout, stderr } = await exec("validate", target, "--json");
    expect(code).toBe(2);
    expect(stderr).toBe("");
    const json = JSON.parse(stdout);
    expect(json).toEqual({ ok: false, error: { code: "target-not-found", message: expect.stringContaining(target) } });
  });
});
