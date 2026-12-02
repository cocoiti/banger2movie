import { notImplemented } from "../errors.js";
import type { Command } from "./types.js";

export const renderCommand: Command = {
  name: "render",
  summary: "音声と動画を作る",
  usage: ["render <target> [--json]"],
  options: {},
  arity: { min: 1, max: 1 },
  async run() {
    throw notImplemented("render");
  },
};
