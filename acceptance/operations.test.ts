import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { checkTestNames, readSpec } from "../src/test-names.js";
import { repoRoot } from "./helpers/cli.js";
import { collectTestNames } from "./helpers/test-names.js";

const workflowsDir = join(repoRoot, ".github", "workflows");
const specDir = join(repoRoot, "docs", "spec");

async function workflowFiles(): Promise<string[]> {
  return (await readdir(workflowsDir)).filter((file) => /\.ya?ml$/.test(file)).map((file) => join(workflowsDir, file));
}

interface Workflow {
  on?: { push?: { branches?: string[] } | null; pull_request?: unknown };
  jobs?: Record<
    string,
    {
      "runs-on"?: string;
      strategy?: { matrix?: Record<string, unknown> };
      steps?: { run?: string; with?: { "node-version"?: unknown } }[];
    }
  >;
}

interface PackageJson {
  engines?: { node?: string };
  devDependencies?: Record<string, string>;
}

interface Dependabot {
  updates?: {
    "package-ecosystem"?: string;
    ignore?: { "dependency-name"?: string; "update-types"?: string[] }[];
  }[];
}

async function readPackageJson(): Promise<PackageJson> {
  return JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as PackageJson;
}

/** "22"・"22.x"・22・"^22.20.7"・">=22.12.0" などの先頭のメジャーの数を返す */
function majorOf(version: unknown): number {
  const match = /^\D*(\d+)/.exec(String(version));
  return match ? Number(match[1]) : Number.NaN;
}

describe("CI", () => {
  test("OPS-001: テストのワークフローは pull_request と main への push で ubuntu-latest の上で npm ci と npm test を実行する", async () => {
    const matches: string[] = [];
    for (const file of await workflowFiles()) {
      const workflow = parse(await readFile(file, "utf8")) as Workflow;
      const on = workflow.on ?? {};
      if (!("pull_request" in on)) continue;
      if (!on.push?.branches?.includes("main")) continue;
      for (const job of Object.values(workflow.jobs ?? {})) {
        if (job["runs-on"] !== "ubuntu-latest") continue;
        const runs = (job.steps ?? []).map((step) => step.run?.trim() ?? "");
        const ci = runs.indexOf("npm ci");
        const npmTest = runs.indexOf("npm test");
        if (ci >= 0 && npmTest > ci) matches.push(file);
      }
    }
    expect(matches).not.toEqual([]);
  });

  test("OPS-009: engines.node は >=22.12.0 で、npm test を流す Node.js の版はすべて 22 以上で 22 を含む", async () => {
    expect((await readPackageJson()).engines?.node).toBe(">=22.12.0");
    const versions: unknown[] = [];
    for (const file of await workflowFiles()) {
      const workflow = parse(await readFile(file, "utf8")) as Workflow;
      for (const job of Object.values(workflow.jobs ?? {})) {
        const steps = job.steps ?? [];
        if (!steps.some((step) => step.run?.trim() === "npm test")) continue;
        for (const step of steps) {
          const nodeVersion = step.with?.["node-version"];
          if (nodeVersion === undefined) continue;
          const matrixKey = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(String(nodeVersion))?.[1];
          if (matrixKey === undefined) {
            versions.push(nodeVersion);
          } else {
            const values = job.strategy?.matrix?.[matrixKey];
            versions.push(...(Array.isArray(values) ? values : [values]));
          }
        }
      }
    }
    const majors = versions.map(majorOf);
    expect(majors).toContain(22);
    for (const major of majors) expect(major).toBeGreaterThanOrEqual(22);
  });

  test("OPS-010: @types/node のメジャーは engines.node の最低版のメジャーと同じで、Dependabot は @types/node のメジャーの更新を無視する", async () => {
    const pkg = await readPackageJson();
    expect(majorOf(pkg.engines?.node)).toBe(22);
    expect(majorOf(pkg.devDependencies?.["@types/node"])).toBe(22);

    const dependabot = parse(await readFile(join(repoRoot, ".github", "dependabot.yml"), "utf8")) as Dependabot;
    const npm = (dependabot.updates ?? []).find((update) => update["package-ecosystem"] === "npm");
    const typesNode = (npm?.ignore ?? []).filter((rule) => rule["dependency-name"] === "@types/node");
    expect(typesNode.flatMap((rule) => rule["update-types"] ?? [])).toContain("version-update:semver-major");
  });

  test("OPS-012: operations.md の環境変数の表に BANGER2MOVIE_IRODORI_TIMEOUT_MS の行があり、領域が tts.md", async () => {
    const text = await readFile(join(specDir, "operations.md"), "utf8");
    const row = text.split("\n").find((line) => line.startsWith("|") && line.includes("`BANGER2MOVIE_IRODORI_TIMEOUT_MS`"));
    expect(row).toBeDefined();
    expect(row).toContain("tts.md");
  });

  test("OPS-013: undici が dependencies にあり 7 系で、ロックの engines.node の最低版が 22.12.0 以下、Dependabot が undici のメジャーを無視する", async () => {
    const pkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    const range = pkg.dependencies?.undici;
    expect(range).toBeDefined();
    expect(majorOf(range)).toBe(7);
    const lock = JSON.parse(await readFile(join(repoRoot, "package-lock.json"), "utf8")) as { packages: Record<string, { engines?: { node?: string } }> };
    const min = /(\d+)\.(\d+)\.(\d+)/.exec(lock.packages["node_modules/undici"]?.engines?.node ?? "");
    expect(min).not.toBeNull();
    const [a, b, c] = [Number(min![1]), Number(min![2]), Number(min![3])];
    expect(a * 1e6 + b * 1e3 + c).toBeLessThanOrEqual(22 * 1e6 + 12 * 1e3);
    const dependabot = parse(await readFile(join(repoRoot, ".github", "dependabot.yml"), "utf8")) as Dependabot;
    const npm = (dependabot.updates ?? []).find((update) => update["package-ecosystem"] === "npm");
    const rules = (npm?.ignore ?? []).filter((rule) => rule["dependency-name"] === "undici");
    expect(rules.flatMap((rule) => rule["update-types"] ?? [])).toContain("version-update:semver-major");
  });

  test("OPS-002: ワークフローのどのファイルにも secrets. がない", async () => {
    const files = await workflowFiles();
    expect(files).not.toEqual([]);
    for (const file of files) {
      expect(await readFile(file, "utf8"), file).not.toContain("secrets.");
    }
  });
});

describe("配布", () => {
  test("OPS-005: npm pack --dry-run の中身にコマンドの入り口 dist/cli.js とスキルの元 skill/SKILL.md が入る", () => {
    const result = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: repoRoot, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const [pack] = JSON.parse(result.stdout) as { files: { path: string }[] }[];
    const paths = (pack?.files ?? []).map((file) => file.path);
    expect(paths).toContain("dist/cli.js");
    expect(paths).toContain("skill/SKILL.md");
  });
});

describe("秘密を置かない", () => {
  function checkIgnore(path: string): number | null {
    return spawnSync("git", ["check-ignore", "-q", "--no-index", path], { cwd: repoRoot }).status;
  }

  test("OPS-006: .gitignore は .env を外し、.env.example を外さない", () => {
    expect(checkIgnore(".env")).toBe(0);
    expect(checkIgnore(".env.example")).toBe(1);
  });
});

describe("キーの形の文字列を置かない", () => {
  test("OPS-011: 追跡しているファイルに Google の API キーの形の文字列がない", () => {
    const files = spawnSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" }).stdout.split("\0").filter(Boolean);
    const pattern = new RegExp(`${"AIza"}[0-9A-Za-z_-]{35}`);
    const hits = spawnSync("git", ["grep", "-l", "-I", "-E", pattern.source, "--", ...files], { cwd: repoRoot, encoding: "utf8" });
    expect(hits.stdout.trim()).toBe("");
  });
});

describe("受け入れ条件と受け入れテストの対応", () => {
  test("OPS-003: docs/spec/ にない ID を持つ名前を誤りとして返す", async () => {
    const { ids, prefixes } = await readSpec(specDir);
    expect(checkTestNames(["FETCH-999: x"], ids, prefixes).map((error) => error.name)).toEqual(["FETCH-999: x"]);
  });

  test("OPS-004: 先頭が受け入れ条件の ID でない名前を誤りとして返し、ID を並べた名前は誤りにしない", async () => {
    const { ids, prefixes } = await readSpec(specDir);
    const names = ["取得のテスト", "AC-001: x", "FETCH-001 FETCH-002: x"];
    const errorNames = new Set(checkTestNames(names, ids, prefixes).map((error) => error.name));
    expect(errorNames.has("取得のテスト")).toBe(true);
    expect(errorNames.has("AC-001: x")).toBe(true);
    expect(errorNames.has("FETCH-001 FETCH-002: x")).toBe(false);
  });

  test("OPS-007: 今の acceptance/ の受け入れテストの名前に誤りがない", async () => {
    const { ids, prefixes } = await readSpec(specDir);
    const names = await collectTestNames(join(repoRoot, "acceptance"));
    expect(names).toContain("OPS-007: 今の acceptance/ の受け入れテストの名前に誤りがない");
    expect(checkTestNames(names, ids, prefixes)).toEqual([]);
  });
});
