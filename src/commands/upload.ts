import { notImplemented } from "../errors.js";
import type { Command } from "./types.js";

export const uploadCommand: Command = {
  name: "upload",
  summary: "YouTube に上げる",
  usage: ["upload <target> [--privacy private|unlisted|public] [--yes] [--json]"],
  optionHelp: ["--privacy private|unlisted|public   公開範囲", "--yes                               確認を省く"],
  options: {
    privacy: { type: "string" },
    yes: { type: "boolean" },
  },
  choices: {
    privacy: ["private", "unlisted", "public"],
  },
  arity: { min: 1, max: 1 },
  async run() {
    throw notImplemented("upload");
  },
};
