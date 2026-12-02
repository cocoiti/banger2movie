import { readFileSync } from "node:fs";

/** package.json の version。src/ からも dist/ からも1つ上に package.json がある。 */
export function packageVersion(): string {
  const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  const pkg = JSON.parse(raw) as { version?: unknown };
  if (typeof pkg.version !== "string") throw new Error("package.json に version がありません");
  return pkg.version;
}
