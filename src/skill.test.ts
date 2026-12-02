import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "./errors.js";
import { installSkill, readFrontmatter, renderSkill, skillDir, uninstallSkill } from "./skill.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "banger2movie-skill-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function catchCliError(promise: Promise<unknown>): Promise<CliError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CliError) return error;
    throw error;
  }
  throw new Error("CliError が投げられませんでした");
}

const ourSkill = "---\nname: banger2movie\nversion: 0.0.1\n---\n本文\n";
const neverConfirm = {
  confirmOverwrite: () => Promise.reject(new Error("確認を求めてはいけない")),
};

describe("skillDir", () => {
  test("既定は HOME の下", () => {
    expect(skillDir({ env: { HOME: "/home/a" }, cwd: "/work", project: false })).toBe("/home/a/.claude/skills/banger2movie");
  });

  test("HOME が空かなければ OS の家", () => {
    expect(skillDir({ env: { HOME: "" }, cwd: "/work", project: false })).toBe(join(homedir(), ".claude/skills/banger2movie"));
    expect(skillDir({ env: {}, cwd: "/work", project: false })).toBe(join(homedir(), ".claude/skills/banger2movie"));
  });

  test("--project なら今のディレクトリの下で、HOME は使わない", () => {
    expect(skillDir({ env: { HOME: "/home/a" }, cwd: "/work/x/../y", project: true })).toBe("/work/y/.claude/skills/banger2movie");
  });

  test("相対の HOME は絶対パスにする", () => {
    expect(skillDir({ env: { HOME: "rel" }, cwd: "/work", project: false })).toBe(join(process.cwd(), "rel/.claude/skills/banger2movie"));
  });
});

describe("renderSkill", () => {
  test("{{version}} を版に置き換え、frontmatter に name と version を持つ", () => {
    const text = renderSkill("9.8.7");
    expect(text).not.toContain("{{version}}");
    expect(readFrontmatter(text)).toMatchObject({ name: "banger2movie", version: "9.8.7" });
  });
});

describe("readFrontmatter", () => {
  test.each([
    ["frontmatter がない", "# 題\nname: banger2movie\n"],
    ["閉じていない", "---\nname: banger2movie\n"],
    ["YAML として読めない", "---\nname: [\n---\n"],
    ["連想配列でない", "---\n- banger2movie\n---\n"],
    ["空", ""],
  ])("%s なら undefined", (_label, text) => {
    expect(readFrontmatter(text)).toBeUndefined();
  });

  test("本文のない frontmatter も読む", () => {
    expect(readFrontmatter("---\nname: banger2movie\n---")).toEqual({ name: "banger2movie" });
  });

  test("CRLF の改行も読む", () => {
    expect(readFrontmatter("---\r\nname: banger2movie\r\n---\r\n本文")).toEqual({ name: "banger2movie" });
  });
});

describe("installSkill", () => {
  test("ないときは作り、installed", async () => {
    const dir = join(root, "a", "b");
    const result = await installSkill(dir, "中身", neverConfirm);
    expect(result).toEqual({ path: join(dir, "SKILL.md"), status: "installed" });
    expect(await readFile(join(dir, "SKILL.md"), "utf8")).toBe("中身");
  });

  test("同じ中身なら確認も書き込みもせず unchanged", async () => {
    await installSkill(root, "中身", neverConfirm);
    expect((await installSkill(root, "中身", neverConfirm)).status).toBe("unchanged");
  });

  test("違う中身は確認してから置き換え、updated", async () => {
    await writeFile(join(root, "SKILL.md"), "前の中身");
    const asked: string[] = [];
    const result = await installSkill(root, "中身", {
      confirmOverwrite: async (path) => {
        asked.push(path);
      },
    });
    expect(asked).toEqual([join(root, "SKILL.md")]);
    expect(result.status).toBe("updated");
    expect(await readFile(join(root, "SKILL.md"), "utf8")).toBe("中身");
  });

  test("確認で止まれば、SKILL.md を変えず、一時ファイルも残さない", async () => {
    await writeFile(join(root, "SKILL.md"), "前の中身");
    const declined = new CliError("confirmation-declined", "中止しました");
    await expect(installSkill(root, "中身", { confirmOverwrite: () => Promise.reject(declined) })).rejects.toBe(declined);
    expect(await readFile(join(root, "SKILL.md"), "utf8")).toBe("前の中身");
    expect(await readdir(root)).toEqual(["SKILL.md"]);
  });
});

describe("uninstallSkill", () => {
  test("フォルダがなければ false で、何も作らない", async () => {
    const dir = join(root, "skills", "banger2movie");
    expect(await uninstallSkill(dir)).toBe(false);
    expect(await exists(join(root, "skills"))).toBe(false);
  });

  test("name が banger2movie ならほかのファイルごと消す", async () => {
    await mkdir(join(root, "sub"));
    await writeFile(join(root, "SKILL.md"), ourSkill);
    await writeFile(join(root, "sub", "x.txt"), "x");
    expect(await uninstallSkill(root)).toBe(true);
    expect(await exists(root)).toBe(false);
  });

  test.each([
    ["name が違う", "---\nname: other\n---\n"],
    ["frontmatter がない", "name: banger2movie\n"],
    ["name が文字列でない", "---\nname: [banger2movie]\n---\n"],
  ])("%s なら not-our-skill で消さない", async (_label, text) => {
    await writeFile(join(root, "SKILL.md"), text);
    const error = await catchCliError(uninstallSkill(root));
    expect(error.code).toBe("not-our-skill");
    expect(error.exitCode).toBe(1);
    expect(await readFile(join(root, "SKILL.md"), "utf8")).toBe(text);
  });

  test("SKILL.md がフォルダなら not-our-skill で消さない", async () => {
    await mkdir(join(root, "SKILL.md"));
    expect((await catchCliError(uninstallSkill(root))).code).toBe("not-our-skill");
    expect(await exists(join(root, "SKILL.md"))).toBe(true);
  });

  test("スキルのフォルダの場所がファイルなら not-our-skill で消さない", async () => {
    const path = join(root, "banger2movie");
    await writeFile(path, ourSkill);
    expect((await catchCliError(uninstallSkill(path))).code).toBe("not-our-skill");
    expect(await readFile(path, "utf8")).toBe(ourSkill);
  });

  test("スキルのフォルダがシンボリックリンクなら not-our-skill で、リンク先を消さない", async () => {
    const target = join(root, "real");
    await mkdir(target);
    await writeFile(join(target, "SKILL.md"), ourSkill);
    const link = join(root, "banger2movie");
    await symlink(target, link);
    expect((await catchCliError(uninstallSkill(link))).code).toBe("not-our-skill");
    expect(await readFile(join(target, "SKILL.md"), "utf8")).toBe(ourSkill);
  });
});
