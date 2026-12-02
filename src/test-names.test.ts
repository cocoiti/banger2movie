import { describe, expect, test } from "vitest";
import { checkTestNames, collectSpecIds, collectSpecPrefixes, HEAD_REASON } from "./test-names.js";

const prefixes = ["CLI", "FETCH", "OPS"];
const ids = ["CLI-001", "FETCH-001", "FETCH-002", "OPS-007"];

describe("checkTestNames", () => {
  test("先頭が ID と : の名前は誤りにしない", () => {
    expect(checkTestNames(["CLI-001: 版を出す", "FETCH-001 FETCH-002: x"], ids, prefixes)).toEqual([]);
  });

  test("SPEC にない ID を持つ名前は誤り", () => {
    expect(checkTestNames(["FETCH-999: x"], ids, prefixes)).toEqual([
      { name: "FETCH-999: x", reason: "SPEC にない ID: FETCH-999" },
    ]);
  });

  test("名前の途中にある SPEC にない ID も誤り", () => {
    expect(checkTestNames(["CLI-001: CLI-999 と同じ"], ids, prefixes)).toEqual([
      { name: "CLI-001: CLI-999 と同じ", reason: "SPEC にない ID: CLI-999" },
    ]);
  });

  test.each([
    "取得のテスト",
    "AC-001: x",
    "CLI-001 x",
    "CLI-001  FETCH-001: x",
    "CLI-001,FETCH-001: x",
    " CLI-001: x",
    "CLI-1: x",
    "cli-001: x",
  ])("先頭の形が違う %j は誤り", (name) => {
    expect(checkTestNames([name], ids, prefixes)).toContainEqual({ name, reason: HEAD_REASON });
  });
});

describe("collectSpecIds", () => {
  test("太字の ID だけを集める", () => {
    const markdown = "- **CLI-001**: a\n- **OPS-002**: b\nCLI-003 は太字でない\n";
    expect(collectSpecIds(markdown)).toEqual(["CLI-001", "OPS-002"]);
  });
});

describe("collectSpecPrefixes", () => {
  test("目次の表の2列目の接頭辞を集める", () => {
    const readme = "| 領域 | 接頭辞 | 扱う内容 |\n|---|---|---|\n| [cli.md](cli.md) | `CLI` | x |\n| [fetch.md](fetch.md) | `FETCH` | y |\n";
    expect(collectSpecPrefixes(readme)).toEqual(["CLI", "FETCH"]);
  });
});
