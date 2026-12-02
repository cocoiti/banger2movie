import { CliError, ExitCode } from "../errors.js";
import { loadScript } from "../script.js";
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
    const { errors, missingNarration } = await loadScript(scriptPath);
    const missingLine = missingNarration.length > 0 ? [`未記入のスライド: ${missingNarration.join(", ")}`] : [];
    if (errors.length > 0) {
      for (const line of [...errors.map((error) => `${error.path}: ${error.message}`), ...missingLine]) out.info(line);
      throw new CliError("invalid-script", `${errors.length} 件の誤りがあります`, ExitCode.failure, {
        data: { errors, missingNarration },
        reported: true,
      });
    }
    for (const line of ["誤りはありません", ...missingLine]) out.info(line);
    return { errors: [], missingNarration };
  },
};
