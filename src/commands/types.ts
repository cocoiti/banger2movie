import type { ParseArgsConfig } from "node:util";
import type { Io } from "../io.js";
import type { Output } from "../output.js";

export type OptionValues = Record<string, string | boolean | (string | boolean)[] | undefined>;

export interface CommandContext {
  io: Io;
  out: Output;
  /** オプションの値（`--json`・`--help` を除く）。 */
  values: OptionValues;
  positionals: string[];
  json: boolean;
  /** `--yes` が付いているか（`--yes` を持たないコマンドでは常に false）。 */
  yes: boolean;
  /** `stopsOnSignal` のコマンドが SIGINT・SIGTERM を受けたら中止になる。ほかのコマンドでは中止にならない。 */
  signal: AbortSignal;
}

/**
 * 1つのコマンドの定義。新しいコマンドは src/commands/ に1ファイルで置き、index.ts の一覧に加える。
 * `--json` と `--help` はすべてのコマンドに共通で付くので、`options` には書かない。
 */
export interface Command {
  name: string;
  /** `--help` の一覧に出す1行の説明。 */
  summary: string;
  /** 使い方の行（`banger2movie ` に続く部分）。 */
  usage: readonly string[];
  /** オプションの説明（`--help` に出す）。 */
  optionHelp?: readonly string[];
  options: NonNullable<ParseArgsConfig["options"]>;
  /** 位置引数の数。省けば数を確かめない（コマンドの中で確かめる）。 */
  arity?: { min: number; max: number };
  /**
   * SIGINT・SIGTERM を受けたら `signal` を中止にし、`run` が後始末をして終わるのを待ってから、シグナルの終了コードで終わる（docs/spec/cli.md の「シグナルで止められたとき」）。
   * 省けば、シグナルを受けたときは Node.js の既定のまま終わる。
   */
  stopsOnSignal?: boolean;
  /** 成功したら `--json` の成功の JSON に加える中身を返す。 */
  run(ctx: CommandContext): Promise<Record<string, unknown> | void>;
}
