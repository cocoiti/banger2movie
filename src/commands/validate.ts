import { notImplemented } from "../errors.js";
import type { Command } from "./types.js";

export const validateCommand: Command = {
  name: "validate",
  summary: "script.yaml を検証する",
  usage: ["validate <target> [--json]"],
  options: {},
  arity: { min: 1, max: 1 },
  async run() {
    throw notImplemented("validate");
  },
};
