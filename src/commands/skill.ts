import { confirm } from "../confirm.js";
import { UsageError } from "../errors.js";
import { installSkill, renderSkill, skillDir, uninstallSkill } from "../skill.js";
import { packageVersion } from "../version.js";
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
  async run({ positionals, values, io, out, json, yes }) {
    const sub = positionals[0] ?? "";
    if (!(SUBCOMMANDS as readonly string[]).includes(sub)) {
      throw new UsageError(`不明なサブコマンド: skill ${sub}`);
    }
    if (sub === "uninstall" && values.yes !== undefined) {
      throw new UsageError("不明なオプション: --yes（skill uninstall には付きません）");
    }
    const dir = skillDir({ env: io.env, cwd: process.cwd(), project: values.project === true });

    if (sub === "install") {
      const { path, status } = await installSkill(dir, renderSkill(packageVersion()), {
        confirmOverwrite: (target) => confirm(`${target} を上書きしてよいですか?`, { io, json, yes }),
      });
      if (status === "unchanged") out.info(`入れ済みです: ${path}`);
      else if (status === "updated") out.info(`置き換えました: ${path}`);
      else out.info(`入れました: ${path}`);
      return { path, status };
    }

    const removed = await uninstallSkill(dir);
    out.info(removed ? `外しました: ${dir}` : "入っていません");
    return { removed };
  },
};
