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
  jobs?: Record<string, { "runs-on"?: string; steps?: { run?: string }[] }>;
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
