import { CliError, ExitCode } from "../errors.js";
import type { Output } from "../output.js";
import { loadScript, type Script, type ScriptValidation } from "../script.js";
import { resolveTarget } from "../target.js";
import type { Command } from "./types.js";

export const validateCommand: Command = {
  name: "validate",
  summary: "script.yaml を検証する",
  usage: ["validate <target> [--json]"],
  optionHelp: ["<target>  作業フォルダか script.yaml のパス"],
  options: {},
  arity: { min: 1, max: 1 },
  async run({ positionals, out }) {
    const { scriptPath } = await resolveTarget(positionals[0] as string);
    const { missingNarration } = assertNoScriptErrors(await loadScript(scriptPath), out);
    for (const line of ["誤りはありません", ...missingNarrationLines(missingNarration)]) out.info(line);
    return { errors: [], missingNarration };
  },
};

/**
 * 検証の誤りがあれば、誤りを標準エラーに出して `invalid-script` で終える（`--json` なら `errors` と `missingNarration` を出力に足す）。
 * validate のほか、generate・render の前提の確認でも使う。
 * @returns 誤りがないときの台本と未記入のスライド
 */
export function assertNoScriptErrors(
  validation: ScriptValidation,
  out: Output,
): { script: Script; missingNarration: number[] } {
  const { errors, missingNarration, script } = validation;
  if (errors.length > 0 || script === undefined) {
    const lines = [...errors.map((error) => `${error.path}: ${error.message}`), ...missingNarrationLines(missingNarration)];
    for (const line of lines) out.info(line);
    throw new CliError("invalid-script", `${errors.length} 件の誤りがあります`, ExitCode.failure, {
      data: { errors, missingNarration },
      reported: true,
    });
  }
  return { script, missingNarration };
}

/** 未記入のスライドの文言（例 `未記入のスライド: 2, 5`）。 */
export function missingNarrationMessage(missingNarration: readonly number[]): string {
  return `未記入のスライド: ${missingNarration.join(", ")}`;
}

function missingNarrationLines(missingNarration: readonly number[]): string[] {
  return missingNarration.length > 0 ? [missingNarrationMessage(missingNarration)] : [];
}
