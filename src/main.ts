import { parseArgs } from "node:util";
import { commands, findCommand } from "./commands/index.js";
import type { Command, OptionValues } from "./commands/types.js";
import { CliError, ExitCode, UsageError } from "./errors.js";
import type { Io } from "./io.js";
import { Output } from "./output.js";
import { StopExitCode, type StopSignal } from "./stop.js";
import { packageVersion } from "./version.js";

const PROGRAM = "banger2movie";

/** CLI を実行し、終了コードを返す。 */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  const out = new Output(io, wantsJson(argv));
  let command: Command | undefined;
  const stop = new AbortController();
  // 最初に受けたシグナル。後始末の間に重ねて受けたシグナルは数えない。
  const stopped: { signal?: StopSignal } = {};
  let unlisten: (() => void) | undefined;
  try {
    const split = splitCommand(argv);
    if (split.name === undefined) {
      if (split.version) {
        io.stdout(`${packageVersion()}\n`);
        return ExitCode.ok;
      }
      if (split.help) {
        io.stdout(rootUsage());
        return ExitCode.ok;
      }
      throw new UsageError("コマンドがありません");
    }
    command = findCommand(split.name);
    if (command === undefined) throw new UsageError(`不明なコマンド: ${split.name}`);
    const parsed = parseCommandArgs(command, split.rest);
    if (parsed.help) {
      io.stdout(commandUsage(command));
      return ExitCode.ok;
    }
    if (command.stopsOnSignal === true) {
      unlisten = io.onStopSignal((signal) => {
        if (stopped.signal !== undefined) return;
        stopped.signal = signal;
        stop.abort(new CliError("stopped", `${signal} で止められました`, ExitCode.failure));
      });
    }
    const data = await command.run({
      io,
      out,
      values: parsed.values,
      positionals: parsed.positionals,
      json: out.json,
      yes: parsed.values.yes === true,
      signal: stop.signal,
    });
    // シグナルで止められたときは、成功も失敗も出さない（--json のときも標準出力は空）。
    if (stopped.signal !== undefined) return StopExitCode[stopped.signal];
    out.success(data ?? {});
    return ExitCode.ok;
  } catch (error) {
    if (stopped.signal !== undefined) return StopExitCode[stopped.signal];
    return reportError(error, io, out, command);
  } finally {
    unlisten?.();
  }
}

function reportError(error: unknown, io: Io, out: Output, command: Command | undefined): number {
  const cliError =
    error instanceof CliError
      ? error
      : new CliError("internal-error", error instanceof Error ? error.message : String(error), ExitCode.failure);
  if (out.json) {
    out.failure(cliError.code, cliError.message, cliError.data);
  } else if (!cliError.reported) {
    io.stderr(`${cliError.message}\n`);
    if (cliError instanceof UsageError) {
      io.stderr(`\n${command === undefined ? rootUsage() : commandUsage(command)}`);
    }
  }
  return cliError.exitCode;
}

/** `--` より前に `--json` があるか。使い方の誤りも JSON で返せるよう、解釈の前に見る。 */
function wantsJson(argv: readonly string[]): boolean {
  for (const arg of argv) {
    if (arg === "--") return false;
    if (arg === "--json") return true;
  }
  return false;
}

interface SplitArgs {
  name: string | undefined;
  rest: string[];
  help: boolean;
  version: boolean;
}

/** コマンド名の前に置けるのは `--help`・`--version`・`--json` だけ。 */
function splitCommand(argv: readonly string[]): SplitArgs {
  const result: SplitArgs = { name: undefined, rest: [], help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--help" || arg === "-h") result.help = true;
    else if (arg === "--version") result.version = true;
    else if (arg === "--json") continue;
    else if (arg.startsWith("-")) throw new UsageError(`不明なオプション: ${arg}`);
    else {
      result.name = arg;
      // コマンドの前の --help・--json は、そのコマンドのオプションとして扱う。
      // rest に `--` があっても位置引数にならないよう、先頭に置く。
      const carried: string[] = [];
      if (result.help) carried.push("--help");
      if (argv.slice(0, i).includes("--json")) carried.push("--json");
      result.rest = [...carried, ...argv.slice(i + 1)];
      break;
    }
  }
  return result;
}

interface ParsedCommandArgs {
  values: OptionValues;
  positionals: string[];
  help: boolean;
}

function parseCommandArgs(command: Command, args: string[]): ParsedCommandArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        ...command.options,
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError(parseErrorMessage(error));
  }
  const values: OptionValues = { ...(parsed.values as OptionValues) };
  const help = values.help;
  delete values.help;
  delete values.json;
  if (help === true) return { values, positionals: parsed.positionals, help: true };

  if (command.arity !== undefined) {
    const count = parsed.positionals.length;
    if (count < command.arity.min) throw new UsageError("引数が足りません");
    if (count > command.arity.max) throw new UsageError(`余分な引数: ${parsed.positionals.slice(command.arity.max).join(" ")}`);
  }
  return { values, positionals: parsed.positionals, help: false };
}

function parseErrorMessage(error: unknown): string {
  const code = (error as { code?: string }).code;
  const message = error instanceof Error ? error.message : String(error);
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    const option = /'([^']+)'/.exec(message)?.[1];
    return option !== undefined ? `不明なオプション: ${option}` : `不明なオプション（${message}）`;
  }
  if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") return `オプションの値が正しくありません（${message}）`;
  return message;
}

function rootUsage(): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  const lines = [
    `使い方: ${PROGRAM} <コマンド> [オプション]`,
    "",
    "コマンド:",
    ...commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    "",
    "共通のオプション:",
    "  --json      結果を JSON で標準出力に出す",
    "  --help      使い方を出す",
    "  --version   版を出す",
    "",
    `各コマンドの使い方: ${PROGRAM} <コマンド> --help`,
  ];
  return `${lines.join("\n")}\n`;
}

function commandUsage(command: Command): string {
  const lines = [
    "使い方:",
    ...command.usage.map((usage) => `  ${PROGRAM} ${usage}`),
    "",
    command.summary,
  ];
  if (command.optionHelp !== undefined && command.optionHelp.length > 0) {
    lines.push("", ...command.optionHelp.map((line) => `  ${line}`));
  }
  lines.push("", "  --json   結果を JSON で標準出力に出す", "  --help   使い方を出す");
  return `${lines.join("\n")}\n`;
}
