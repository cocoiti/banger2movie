import { assertConfigKey, configPath, readConfig, writeConfigValue } from "../config.js";
import { CliError, ExitCode, UsageError } from "../errors.js";
import type { Command } from "./types.js";

export const configCommand: Command = {
  name: "config",
  summary: "設定を読み書きする",
  usage: ["config get <key> [--json]", "config set <key> <value> [--json]"],
  optionHelp: [
    "使えるキー: username（使う人自身の banger.page のユーザー名）",
    "            voicevoxUrl（VOICEVOX エンジンの URL。環境変数 VOICEVOX_URL が優先）",
    "            geminiModel（Gemini のモデル。script.yaml の voice.model が優先）",
    "            irodoriUrl（Irodori-TTS のサーバの URL。環境変数 IRODORI_URL が優先）",
  ],
  options: {},
  async run({ positionals, io, out }) {
    const [sub, key, value, ...rest] = positionals;
    if (sub === "get") {
      if (key === undefined || value !== undefined) throw new UsageError("使い方: banger2movie config get <key>");
      assertConfigKey(key);
      const config = await readConfig(configPath(io.env));
      const current = config[key];
      if (current === undefined) {
        throw new CliError("config-not-set", `${key} は設定されていません`, ExitCode.failure);
      }
      out.result(current);
      return { key, value: current };
    }
    if (sub === "set") {
      if (key === undefined || value === undefined || rest.length > 0) {
        throw new UsageError("使い方: banger2movie config set <key> <value>");
      }
      assertConfigKey(key);
      if (value === "") throw new UsageError("値が空です");
      const path = configPath(io.env);
      await writeConfigValue(path, key, value);
      out.info(`${key} を ${value} にしました（${path}）`);
      return { key, value };
    }
    throw new UsageError(sub === undefined ? "サブコマンドがありません（get か set）" : `不明なサブコマンド: config ${sub}`);
  },
};
