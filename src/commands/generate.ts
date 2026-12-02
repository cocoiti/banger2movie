import { notImplemented } from "../errors.js";
import type { Command } from "./types.js";

export const generateCommand: Command = {
  name: "generate",
  summary: "LLM で台本を埋める",
  usage: [
    "generate <target> [--notes <file>] [--overwrite] [--length short|normal|long] [--tone <口調>] [--provider anthropic] [--model <id>] [--json]",
  ],
  optionHelp: [
    "--notes <file>                 台本づくりに使うメモ（談話のメモ・文字起こし）",
    "--overwrite                    書いてある台本も書き直す（skip のスライドを除く）",
    "--length short|normal|long     台本の長さ",
    "--tone <口調>                  台本の口調",
    "--provider anthropic           LLM のプロバイダー",
    "--model <id>                   モデルの ID",
  ],
  options: {
    notes: { type: "string" },
    overwrite: { type: "boolean" },
    length: { type: "string" },
    tone: { type: "string" },
    provider: { type: "string" },
    model: { type: "string" },
  },
  choices: {
    length: ["short", "normal", "long"],
    provider: ["anthropic"],
  },
  arity: { min: 1, max: 1 },
  async run() {
    throw notImplemented("generate");
  },
};
