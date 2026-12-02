import { notImplemented, UsageError } from "../errors.js";
import type { Command } from "./types.js";

const SUBCOMMANDS = ["install", "uninstall"] as const;

export const skillCommand: Command = {
  name: "skill",
  summary: "エージェントにスキルを入れる・外す",
  usage: ["skill install [--project] [--yes] [--json]", "skill uninstall [--project] [--json]"],
  optionHelp: ["--project   今のプロジェクトに入れる・から外す", "--yes       確認を省く（install のみ）"],
  options: {
    project: { type: "boolean" },
    yes: { type: "boolean" },
  },
  arity: { min: 1, max: 1 },
  async run({ positionals, values }) {
    const sub = positionals[0] ?? "";
    if (!(SUBCOMMANDS as readonly string[]).includes(sub)) {
      throw new UsageError(`不明なサブコマンド: skill ${sub}`);
    }
    if (sub === "uninstall" && values.yes !== undefined) {
      throw new UsageError("不明なオプション: --yes（skill uninstall には付きません）");
    }
    throw notImplemented("skill");
  },
};
