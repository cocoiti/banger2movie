import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * 受け入れテストのファイルから、テスト（test・it）の名前を集める。
 * 名前は文字列のリテラルで書く決まりとし、`describe` の名前は集めない。
 * 名前を後から組み立てる `test.each` は、名前を確かめられないので受け入れテストでは使わない。
 */
export function extractTestNames(source: string): string[] {
  if (/(?<![\w.$])(?:test|it)(?:\.\w+)*\.each\b/.test(source)) {
    throw new Error("受け入れテストでは test.each・it.each を使わない（名前を確かめられないため）");
  }
  const pattern = /(?<![\w.$])(?:test|it)(?:\.(?:only|skip|todo|fails|concurrent|sequential))*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  return [...source.matchAll(pattern)].map((match) => unescape(match[2] as string));
}

export async function collectTestNames(dir: string): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".test.ts")) continue;
    const path = join(entry.parentPath, entry.name);
    names.push(...extractTestNames(await readFile(path, "utf8")));
  }
  return names;
}

function unescape(text: string): string {
  return text.replace(/\\(.)/g, "$1");
}
