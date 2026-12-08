import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CONFIRMATION_REQUIRED_MESSAGE } from "../confirm.js";
import type { Io } from "../io.js";
import { run } from "../main.js";
import { renderSkill } from "../skill.js";
import { packageVersion } from "../version.js";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "banger2movie-skill-cmd-"));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const skillPath = () => join(home, ".claude", "skills", "banger2movie", "SKILL.md");

async function exec(argv: string[], terminal: { input: string } | undefined = undefined) {
  let stdout = "";
  let stderr = "";
  const stdin = new PassThrough();
  stdin.end(terminal?.input ?? "");
  const io: Io = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin,
    stdinIsTTY: terminal !== undefined,
    onStopSignal: () => () => {},
    env: { HOME: home },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr };
}

async function writeOld(): Promise<void> {
  await mkdir(join(home, ".claude", "skills", "banger2movie"), { recursive: true });
  await writeFile(skillPath(), "前の中身\n");
}

describe("skill install", () => {
  test("端末で確認に n と答えたら、終了コード 1・confirmation-declined で SKILL.md を変えない", async () => {
    await writeOld();
    const { code, stdout, stderr } = await exec(["skill", "install"], { input: "n\n" });
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe(`${skillPath()} を上書きしてよいですか? [y/N] 中止しました\n`);
    expect(await readFile(skillPath(), "utf8")).toBe("前の中身\n");
  });

  test("端末で確認に空行で答えたときも confirmation-declined で SKILL.md を変えない", async () => {
    await writeOld();
    const { code } = await exec(["skill", "install"], { input: "\n" });
    expect(code).toBe(1);
    expect(await readFile(skillPath(), "utf8")).toBe("前の中身\n");
  });

  test("端末で確認に y と答えたら置き換える", async () => {
    await writeOld();
    const { code, stderr } = await exec(["skill", "install"], { input: "y\n" });
    expect(code).toBe(0);
    expect(stderr).toContain(`置き換えました: ${skillPath()}`);
    expect(await readFile(skillPath(), "utf8")).toBe(renderSkill(packageVersion()));
  });

  test("端末がなく --json もないときは終了コード 3 で、その旨を標準エラーに出す", async () => {
    await writeOld();
    const { code, stderr } = await exec(["skill", "install"]);
    expect(code).toBe(3);
    expect(stderr).toBe(`${CONFIRMATION_REQUIRED_MESSAGE}\n`);
    expect(await readFile(skillPath(), "utf8")).toBe("前の中身\n");
  });

  test("--json でないときは、入れたパス・入れ済みであることを標準エラーに出す", async () => {
    const first = await exec(["skill", "install"]);
    expect(first).toEqual({ code: 0, stdout: "", stderr: `入れました: ${skillPath()}\n` });
    const second = await exec(["skill", "install"]);
    expect(second).toEqual({ code: 0, stdout: "", stderr: `入れ済みです: ${skillPath()}\n` });
  });
});

describe("skill uninstall", () => {
  test("--json でなく入っていないときは、標準エラーに 入っていません を出して 0", async () => {
    expect(await exec(["skill", "uninstall"])).toEqual({ code: 0, stdout: "", stderr: "入っていません\n" });
  });

  test("--json でなく消したときは、標準エラーに消したフォルダを出す", async () => {
    await exec(["skill", "install"]);
    const { code, stderr } = await exec(["skill", "uninstall"]);
    expect(code).toBe(0);
    expect(stderr).toBe(`外しました: ${join(home, ".claude", "skills", "banger2movie")}\n`);
  });
});
