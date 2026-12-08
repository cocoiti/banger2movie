import { mkdir, readFile, realpath, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { parse } from "yaml";
import { parseSingleJson, repoRoot, Sandbox } from "./helpers/cli.js";

let sandbox: Sandbox;

beforeEach(async () => {
  sandbox = await Sandbox.create();
});

afterEach(async () => {
  await sandbox.dispose();
});

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

const homeSkillDir = () => join(sandbox.home, ".claude", "skills", "banger2movie");
/** Sandbox の CLI は sandbox.root を今のディレクトリにして動く。 */
const projectSkillDir = () => join(sandbox.root, ".claude", "skills", "banger2movie");

const DESCRIPTION =
  "banger.page の資料の URL か手元の資料のフォルダから、読み上げ付きの動画を作る。資料から動画を作る依頼で使う。";

function frontmatter(text: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (match === null) throw new Error(`frontmatter がありません: ${text.slice(0, 80)}`);
  return parse(match[1] as string) as Record<string, unknown>;
}

async function packageVersion(): Promise<string> {
  return (JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { version: string }).version;
}

/** 既定の場所に入れて、入れた SKILL.md の中身を返す。 */
async function installedSkill(): Promise<string> {
  const result = await sandbox.run(["skill", "install", "--json"]);
  expect(result.code).toBe(0);
  return readFile(join(homeSkillDir(), "SKILL.md"), "utf8");
}

/** docs/spec/script.md の「項目の決まり」の表の1列目にある項目名。 */
async function scriptFieldNames(): Promise<string[]> {
  const spec = await readFile(join(repoRoot, "docs", "spec", "script.md"), "utf8");
  const section = spec.split("### 項目の決まり")[1]?.split("\n### ")[0] ?? "";
  const rows = section.split("\n").filter((line) => line.startsWith("| `"));
  return rows.flatMap((row) => [...(row.split("|")[1] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1] as string));
}

describe("skill install", () => {
  test("SKILL-001: HOME の下に SKILL.md ができ、name が banger2movie、version が package.json の version になる", async () => {
    const result = await sandbox.run(["skill", "install"]);
    expect(result.code).toBe(0);
    const meta = frontmatter(await readFile(join(homeSkillDir(), "SKILL.md"), "utf8"));
    expect(meta.name).toBe("banger2movie");
    expect(String(meta.version)).toBe(await packageVersion());
  });

  test("SKILL-010: フォルダがない状態で --json なら status が installed、path が SKILL.md の絶対パス、description がスキルの中身の文になる", async () => {
    const result = await sandbox.run(["skill", "install", "--json"]);
    expect(result.code).toBe(0);
    const json = parseSingleJson(result.stdout);
    expect(json).toEqual({ ok: true, path: join(homeSkillDir(), "SKILL.md"), status: "installed" });
    expect(frontmatter(await readFile(join(homeSkillDir(), "SKILL.md"), "utf8")).description).toBe(DESCRIPTION);
  });

  test("SKILL-002: --project なら今のディレクトリの下に SKILL.md ができ、HOME の下には何もできない", async () => {
    const result = await sandbox.run(["skill", "install", "--project", "--json"]);
    expect(result.code).toBe(0);
    // 子プロセスの今のディレクトリは実際のパス（macOS の /var は /private/var）になる。
    expect(parseSingleJson(result.stdout).path).toBe(join(await realpath(sandbox.root), ".claude", "skills", "banger2movie", "SKILL.md"));
    expect(frontmatter(await readFile(join(projectSkillDir(), "SKILL.md"), "utf8")).name).toBe("banger2movie");
    expect(await exists(sandbox.home)).toBe(false);
  });

  test("SKILL-003: 入れ済みでもう一度入れると status が unchanged で、SKILL.md の更新日時が変わらない", async () => {
    await installedSkill();
    const path = join(homeSkillDir(), "SKILL.md");
    // 実時間で待たず、更新日時を過去に固定してから、変わらないことを確かめる。
    const past = new Date("2020-01-01T00:00:00Z");
    await utimes(path, past, past);
    const before = (await stat(path)).mtimeMs;
    const result = await sandbox.run(["skill", "install", "--json"]);
    expect(result.code).toBe(0);
    expect(parseSingleJson(result.stdout)).toEqual({ ok: true, path, status: "unchanged" });
    expect((await stat(path)).mtimeMs).toBe(before);
  });

  test("SKILL-004: 中身の違う SKILL.md があるとき、--yes なしは 3・confirmation-required で変えず、--yes なら置き換えて updated", async () => {
    const path = join(homeSkillDir(), "SKILL.md");
    await mkdir(homeSkillDir(), { recursive: true });
    const old = "---\nname: banger2movie\nversion: 0.0.0\n---\n前の版\n";
    await writeFile(path, old);

    const refused = await sandbox.run(["skill", "install", "--json"]);
    expect(refused.code).toBe(3);
    const refusedJson = parseSingleJson(refused.stdout);
    expect(refusedJson.ok).toBe(false);
    expect((refusedJson.error as { code?: unknown }).code).toBe("confirmation-required");
    expect(await readFile(path, "utf8")).toBe(old);

    const replaced = await sandbox.run(["skill", "install", "--json", "--yes"]);
    expect(replaced.code).toBe(0);
    expect(parseSingleJson(replaced.stdout)).toEqual({ ok: true, path, status: "updated" });
    const meta = frontmatter(await readFile(path, "utf8"));
    expect(String(meta.version)).toBe(await packageVersion());
  });
});

describe("スキルの中身", () => {
  test("SKILL-016: 手順のコマンド・narration・事実を足さない・のだの口調・注意で了承なしに --yes を付けない・動画のパスを示して確かめてもらう・YouTube Studio で人が上げることが書かれ、upload がない", async () => {
    const text = await installedSkill();
    for (const command of ["fetch", "validate", "render"]) {
      expect(text).toContain(`banger2movie ${command} `);
    }
    expect(text).toContain("narration");
    expect(text).toContain("事実を足さない");
    expect(text).toContain("のだ");
    expect(text).toContain("人が進めてよいと言うまで `--yes` を付けない");
    expect(text).toMatch(/動画のパス[^\n]*人に示し、動画を確かめてもらう/);
    expect(text).toMatch(/人が YouTube Studio で[^\n]*上げる/);
    expect(text).not.toContain("upload");
  });

  test("SKILL-008: script.md の項目の決まりの表のすべての項目名が書かれている", async () => {
    const text = await installedSkill();
    const names = await scriptFieldNames();
    expect(names).toContain("slides[].narration");
    for (const name of names) expect(text, name).toContain(`\`${name}\``);
  });

  test("SKILL-017: 終了コード 3・confirmation-required の扱い・fetch に URL を渡すことが書かれ、--privacy・authorization-required・generate がない", async () => {
    const text = await installedSkill();
    expect(text).toContain("終了コード 3");
    expect(text).toMatch(/`confirmation-required` のときは、`warnings` と `error\.message` を人に示し、人が了承してから `--yes` を付けて実行し直す/);
    expect(text).toContain("`banger2movie fetch <banger.page の URL>`");
    for (const absent of ["--privacy", "authorization-required", "generate"]) expect(text, absent).not.toContain(absent);
  });
});

describe("skill install の資料の取り方", () => {
  test("SKILL-018: 手元のフォルダを fetch に渡すこと・MCP の get と include_html・list・--url・--user・username-required・MCP で取れない資料・人が上げる前に source.url を直して render をやり直すことが書かれ、source-local がない", async () => {
    const text = await installedSkill();
    expect(text).toMatch(/banger2movie fetch <[^>]*(フォルダ|パス)[^>]*>/);
    for (const part of ["get", "include_html", "list", "--url", "--user", "username-required"]) expect(text, part).toContain(part);
    expect(text).toMatch(/一度も上げていない[^\n]*(MCP|取れ)/);
    expect(text).toMatch(/人が上げる前[^\n]*source\.url[^\n]*公開後の URL[^\n]*render[^\n]*やり直す/);
    expect(text).not.toContain("source-local");
  });
});

describe("skill install の Gemini の指示の書き方", () => {
  test("SKILL-019: gemini のとき voice.instruction で口調・感情・速さを指定すること・指示は読み上げられないこと・例・年齢と性別と名前を入れないことが書かれ、<指示>: <台本> がない", async () => {
    const text = await installedSkill();
    expect(text).toMatch(/`gemini`[^\n]*口調・感情・速さ[^\n]*`voice\.instruction`[^\n]*指定/);
    expect(text).toMatch(/指示は[^\n]*読み上げられない/);
    expect(text).toContain("落ち着いた、聞き取りやすい声で");
    expect(text).toMatch(/指示に書かないもの[^\n]*年齢・性別・名前/);
    expect(text).not.toContain("<指示>: <台本>");
  });
});

describe("skill install の参照音声の決まり", () => {
  test("SKILL-020: voice.reference・人に確かめずに書かない・許可・他人の声を真似ない・voiceCaption で代える・作業フォルダの中・サーバに登録が書かれ、upload がない", async () => {
    const text = await installedSkill();
    expect(text).toContain("`voice.reference`");
    expect(text).toMatch(/人に確かめ[^\n]*(書かない|書いてはいけ)|(書かない|書いてはいけ)[^\n]*人に確かめ|人に確かめずに[^\n]*書かない/);
    expect(text).toContain("許可");
    expect(text).toContain("他人の声");
    expect(text).toContain("真似");
    expect(text).toMatch(/`voice\.voiceCaption`[^\n]*代え|代え[^\n]*`voice\.voiceCaption`/);
    expect(text).toMatch(/作業フォルダ[^\n]*(中|内)[^\n]*置/);
    expect(text).toContain("サーバに登録");
    expect(text).not.toContain("upload");
  });
});

describe("skill install の Irodori-TTS の選び方と台本の書き方", () => {
  test("SKILL-022: irodori の選び方・選ぶ前に人に伝えること・--engine irodori・tts-unavailable で人にサーバの起動を頼むこと・tts-timeout では起動を頼まず待ちを延ばすか台本を短くするかを人に確かめること・styleCaption と voiceCaption の扱いが書かれ、<指示>: <台本> と upload がない", async () => {
    const text = await installedSkill();
    const parts = ["irodori", "--engine irodori", "voice.styleCaption", "voice.voiceCaption", "5GB", "uv", "tts-unavailable", "tts-timeout", "BANGER2MOVIE_IRODORI_TIMEOUT_MS", "サーバ"];
    for (const part of parts) {
      expect(text, part).toContain(part);
    }
    expect(text).toMatch(/人に伝え[^\n]*了承[^\n]*`irodori`[^\n]*5GB/);
    expect(text).toMatch(/--engine irodori[^\n]*`--speaker` は付けない/);
    expect(text).toMatch(/`tts-unavailable`[^\n]*サーバの起動を頼み[^\n]*サーバを起動しない/);
    expect(text).toMatch(/`tts-timeout`[^\n]*サーバの起動は頼まない[^\n]*`BANGER2MOVIE_IRODORI_TIMEOUT_MS`[^\n]*待ちを延ばすか、台本を短くするかを人に確かめる/);
    expect(text).toMatch(/`irodori`[^\n]*口調[^\n]*`voice\.styleCaption`/);
    expect(text).toMatch(/`voice\.voiceCaption`[^\n]*人に確かめずに変えない/);
    expect(text).not.toContain("<指示>: <台本>");
    expect(text).not.toContain("upload");
  });

  test("SKILL-023: voice.seed・途中で声が変わると言われたら別の整数に変えられること・すべて作り直すので了承を得ること・そろわないときは参照音声を提案することが書かれ、upload がない", async () => {
    const text = await installedSkill();
    expect(text).toContain("`voice.seed`");
    expect(text).toMatch(/途中で声が変わる[^\n]*`voice\.seed`[^\n]*別の整数に変える/);
    expect(text).toMatch(/`voice\.seed` を変えるとすべてのスライドを作り直[^\n]*了承を得てから変える/);
    expect(text).toMatch(/そろわないとき[^\n]*参照音声（`voice\.reference`）を提案/);
    expect(text).not.toContain("upload");
  });
});

describe("skill install の firstSlideAsReference", () => {
  test("SKILL-026: voice.firstSlideAsReference が既定で 1 枚目を参照音声にすること・サーバに残ること・作り直しになること・同じ声にならないことがあること・false を書けることを書き、人が言い出していないのに書かず、true の書き方と upload がない", async () => {
    const text = await installedSkill();
    const lines = text.split("\n");
    expect(text).toContain("voice.firstSlideAsReference");
    expect(lines.some((line) => line.includes("voice.firstSlideAsReference") && /既定で、?\s?1 枚目の音声を参照音声に/.test(line))).toBe(true);
    // irodori を選ぶ前に伝えることの行に、1 枚目の音声がサーバに登録されて残ることがある。
    expect(lines.some((line) => line.includes("選ぶ前に") && line.includes("`irodori`") && /1 枚目の音声が[^\n]*サーバに登録されて、?サーバに残/.test(line))).toBe(true);
    expect(text).toMatch(/1 枚目を直すと、2 枚目以降が全部作り直/);
    expect(text).toMatch(/完全には同じ声にならないことがある/);
    expect(text).toContain("voice.firstSlideAsReference: false");
    expect(text).toMatch(/言い出していないのに[^\n]*`voice\.firstSlideAsReference` を書かない/);
    expect(text).not.toContain("firstSlideAsReference: true");
    expect(text).not.toContain("upload");
  });
});

describe("skill install の gemini の声の揺れ", () => {
  test("SKILL-024: gemini では声が揺れうること・指示を長く書かないこと・声が変わると言われたら voicevox か irodori を提案することが書かれ、<指示>: <台本> と upload がない", async () => {
    const text = await installedSkill();
    expect(text).toMatch(/`gemini`[^\n]*声[^\n]*揺れうる/);
    expect(text).toMatch(/指示は長く書かない/);
    expect(text).toMatch(/途中で声が変わる[^\n]*`voicevox`[^\n]*`irodori`[^\n]*提案/);
    expect(text).not.toContain("<指示>: <台本>");
    expect(text).not.toContain("upload");
  });
});

describe("skill uninstall", () => {
  test("SKILL-005: 入れたあと外すと、スキルのフォルダがなくなる", async () => {
    await installedSkill();
    const result = await sandbox.run(["skill", "uninstall"]);
    expect(result.code).toBe(0);
    expect(await exists(homeSkillDir())).toBe(false);
  });

  test("SKILL-011: name が banger2movie の SKILL.md とほかのファイルがあるフォルダを --json で外すと removed が true でフォルダがなくなる", async () => {
    await mkdir(join(homeSkillDir(), "notes"), { recursive: true });
    await writeFile(join(homeSkillDir(), "SKILL.md"), "---\nname: banger2movie\nversion: 0.0.0\n---\n");
    await writeFile(join(homeSkillDir(), "notes", "memo.txt"), "メモ");
    const result = await sandbox.run(["skill", "uninstall", "--json"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify({ ok: true, removed: true })}\n`);
    expect(await exists(homeSkillDir())).toBe(false);
  });

  test("SKILL-006: name: other の SKILL.md があるとき、終了コード 1・not-our-skill でフォルダは残る", async () => {
    await mkdir(homeSkillDir(), { recursive: true });
    await writeFile(join(homeSkillDir(), "SKILL.md"), "---\nname: other\n---\n");
    const result = await sandbox.run(["skill", "uninstall", "--json"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout).error as { code?: unknown }).code).toBe("not-our-skill");
    expect(await readFile(join(homeSkillDir(), "SKILL.md"), "utf8")).toBe("---\nname: other\n---\n");
  });

  test("SKILL-012: SKILL.md がなくほかのファイルだけがあるとき、終了コード 1・not-our-skill でそのファイルは残る", async () => {
    await mkdir(homeSkillDir(), { recursive: true });
    await writeFile(join(homeSkillDir(), "other.txt"), "ほかのもの");
    const result = await sandbox.run(["skill", "uninstall", "--json"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout).error as { code?: unknown }).code).toBe("not-our-skill");
    expect(await readFile(join(homeSkillDir(), "other.txt"), "utf8")).toBe("ほかのもの");
  });

  test("SKILL-009: スキルのフォルダがないとき、--json で removed が false、終了コード 0 で、フォルダはできない", async () => {
    const result = await sandbox.run(["skill", "uninstall", "--json"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify({ ok: true, removed: false })}\n`);
    expect(await exists(homeSkillDir())).toBe(false);
    expect(await exists(sandbox.home)).toBe(false);
  });

  test("SKILL-013: --project で入れて --project で外すと、今のディレクトリのスキルのフォルダがなくなり、HOME の下のスキルのフォルダは残る", async () => {
    expect((await sandbox.run(["skill", "install"])).code).toBe(0);
    expect((await sandbox.run(["skill", "install", "--project"])).code).toBe(0);
    expect(await exists(join(projectSkillDir(), "SKILL.md"))).toBe(true);
    const result = await sandbox.run(["skill", "uninstall", "--project"]);
    expect(result.code).toBe(0);
    expect(await exists(projectSkillDir())).toBe(false);
    expect(await exists(join(homeSkillDir(), "SKILL.md"))).toBe(true);
  });
});
