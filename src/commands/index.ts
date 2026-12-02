import { configCommand } from "./config.js";
import { fetchCommand } from "./fetch.js";
import { generateCommand } from "./generate.js";
import { renderCommand } from "./render.js";
import { skillCommand } from "./skill.js";
import type { Command } from "./types.js";
import { uploadCommand } from "./upload.js";
import { validateCommand } from "./validate.js";

/** コマンドの一覧（docs/spec/cli.md の「コマンドの一覧」の順）。 */
export const commands: readonly Command[] = [
  fetchCommand,
  validateCommand,
  generateCommand,
  renderCommand,
  uploadCommand,
  skillCommand,
  configCommand,
];

export function findCommand(name: string): Command | undefined {
  return commands.find((command) => command.name === name);
}
