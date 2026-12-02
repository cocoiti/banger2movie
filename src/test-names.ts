import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * 受け入れテストの名前の検査（docs/spec/operations.md の「受け入れ条件と受け入れテストの対応」）。
 */

export interface TestNameError {
  name: string;
  reason: string;
}

export const HEAD_REASON = "先頭が受け入れ条件の ID ではありません";

const ID_PATTERN = /\b[A-Z][A-Z0-9]*-\d{3}\b/g;

/**
 * テストの名前の一覧を確かめ、誤りの一覧を返す。
 * @param names テスト（test・it）の名前
 * @param specIds docs/spec/ にある受け入れ条件の ID
 * @param prefixes docs/spec/README.md の目次の表にある接頭辞
 */
export function checkTestNames(
  names: readonly string[],
  specIds: Iterable<string>,
  prefixes: readonly string[],
): TestNameError[] {
  const ids = new Set(specIds);
  const prefixPattern = prefixes.map(escapeRegExp).join("|");
  const id = `(?:${prefixPattern})-\\d{3}`;
  const head = prefixes.length > 0 ? new RegExp(`^${id}(?: ${id})*:`) : /(?!)/;

  const errors: TestNameError[] = [];
  for (const name of names) {
    if (!head.test(name)) errors.push({ name, reason: HEAD_REASON });
    const seen = new Set<string>();
    for (const match of name.matchAll(ID_PATTERN)) {
      const found = match[0];
      if (ids.has(found) || seen.has(found)) continue;
      seen.add(found);
      errors.push({ name, reason: `SPEC にない ID: ${found}` });
    }
  }
  return errors;
}

/** SPEC の本文から `**{接頭辞}-{3桁の番号}**` の形の ID を集める。 */
export function collectSpecIds(markdown: string): string[] {
  return [...markdown.matchAll(/\*\*([A-Z][A-Z0-9]*-\d{3})\*\*/g)].map((match) => match[1] as string);
}

/** docs/spec/README.md の目次の表から接頭辞を集める（2列目の `` `XXX` ``）。 */
export function collectSpecPrefixes(readme: string): string[] {
  const prefixes: string[] = [];
  for (const line of readme.split("\n")) {
    const match = /^\|[^|]*\|\s*`([A-Z][A-Z0-9]*)`\s*\|/.exec(line);
    if (match !== null) prefixes.push(match[1] as string);
  }
  return prefixes;
}

/** docs/spec/ の ID の一覧と接頭辞を読む。 */
export async function readSpec(specDir: string): Promise<{ ids: string[]; prefixes: string[] }> {
  const files = (await readdir(specDir)).filter((file) => file.endsWith(".md")).sort();
  const ids: string[] = [];
  for (const file of files) {
    ids.push(...collectSpecIds(await readFile(join(specDir, file), "utf8")));
  }
  const prefixes = collectSpecPrefixes(await readFile(join(specDir, "README.md"), "utf8"));
  return { ids, prefixes };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
