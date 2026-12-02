import { notImplemented } from "../errors.js";
import type { Command } from "./types.js";

export const fetchCommand: Command = {
  name: "fetch",
  summary: "資料を取得し、画像と script.yaml の下書きを作る",
  usage: ["fetch <URL> [--out <dir>] [--lang <言語>] [--refresh] [--force] [--yes] [--json]"],
  optionHelp: [
    "--out <dir>      作業フォルダ（既定 out/<ユーザー名>-<スラッグ>/）",
    "--lang <言語>    複数の言語を持つ資料で使う言語",
    "--refresh        保存した資料本体と画像を使わずに取り直す",
    "--force          作業フォルダに script.yaml があっても書き直す",
    "--yes            確認を省く",
  ],
  options: {
    out: { type: "string" },
    lang: { type: "string" },
    refresh: { type: "boolean" },
    force: { type: "boolean" },
    yes: { type: "boolean" },
  },
  arity: { min: 1, max: 1 },
  async run() {
    throw notImplemented("fetch");
  },
};
