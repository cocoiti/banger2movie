import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
export const cliEntry = join(repoRoot, "dist", "cli.js");

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/**
 * 受け入れテストの一時の家。`HOME` と `XDG_CONFIG_HOME` をここに向け、開発者の設定に左右されないようにする。
 */
export class Sandbox {
  private constructor(readonly root: string) {}

  static async create(): Promise<Sandbox> {
    return new Sandbox(await mkdtemp(join(tmpdir(), "banger2movie-acceptance-")));
  }

  get home(): string {
    return join(this.root, "home");
  }

  get configHome(): string {
    return join(this.root, "xdg");
  }

  get configFile(): string {
    return join(this.configHome, "banger2movie", "config.yaml");
  }

  /** 最小の環境変数で、ビルドした CLI を子プロセスで実行する。`BANGER2MOVIE_USERNAME` は渡さない。 */
  run(args: readonly string[], options: { env?: Record<string, string>; input?: string } = {}): Promise<CliResult> {
    const env = { HOME: this.home, XDG_CONFIG_HOME: this.configHome, ...options.env };
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cliEntry, ...args], { cwd: this.root, env });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
      child.stdin.end(options.input ?? "");
    });
  }

  /** 設定ファイルに使う人のユーザー名を書く（docs/spec/cli.md の「設定」）。 */
  async setUsername(name: string): Promise<void> {
    await mkdir(dirname(this.configFile), { recursive: true });
    await writeFile(this.configFile, `username: ${name}\n`);
  }

  /**
   * 標準入力を端末（擬似端末）にしてビルドした CLI を実行し、確認の問い（`[y/N] `）が出たら `answer` を1行で答える（`answer` がなければ答えない）。出力が増えるたびに `onOutput` へそこまでの出力を渡す。
   * 擬似端末は OS の `script` コマンドで作る（docs/adr/2026-12-02-acceptance-tty-with-script-command.md）。
   * CLI の標準エラーは擬似端末を通るので、`stderr` には答えのエコーも入る（改行は `\n` にそろえる）。
   * CLI の標準出力は擬似端末を通さずにファイルへ書かせ、`stdout` に返す。
   */
  async runInTerminal(args: readonly string[], options: { env?: Record<string, string>; answer?: string; onOutput?: (output: string) => void }): Promise<CliResult> {
    const stdoutFile = join(this.root, `.terminal-stdout-${process.hrtime.bigint()}`);
    const command = `exec ${[process.execPath, cliEntry, ...args].map(shellQuote).join(" ")} >${shellQuote(stdoutFile)}`;
    // macOS の script は標準入力がソケット（Node の pipe）だと始まらないので、cat を挟んで本物のパイプにする。
    // Linux（util-linux）の script はコマンドを -c の1つの文字列で受け、-e で子の終了コードを返す。
    // cat は入力が閉じるまで終わらないので、script の終了コードを fd 3 で知らせ、それを受けて入力を閉じる。
    const scriptArgs = process.platform === "darwin" ? ["-q", "/dev/null", "/bin/sh", "-c", command] : ["-qec", command, "/dev/null"];
    const outer = `/bin/cat 3>&- | { /usr/bin/script ${scriptArgs.map(shellQuote).join(" ")} 3>&-; echo "$?" >&3; }`;
    const env = { HOME: this.home, XDG_CONFIG_HOME: this.configHome, ...options.env };
    const { code, output } = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn("/bin/sh", ["-c", outer], { cwd: this.root, env, stdio: ["pipe", "pipe", "pipe", "pipe"] });
      const { stdin, stdout, stderr } = child;
      const status = child.stdio[3] as Readable;
      let output = "";
      let exitStatus = "";
      let answered = false;
      stdout.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        options.onOutput?.(output.replaceAll("\r\n", "\n"));
        // 問いが出る前に答えを送ると読み落とされることがあるので、問いを見てから送る。
        // 送ったあとすぐ入力を閉じると、macOS の script が擬似端末へ ^D（入力の終わり）を書き、CLI が答えより先に EOF を読んで「中止しました」になることがある（#74）。閉じるのは script の終了コードを受けてから。
        if (!answered && options.answer !== undefined && output.includes("[y/N] ")) {
          answered = true;
          stdin.write(`${options.answer}\n`);
        }
      });
      stderr.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        options.onOutput?.(output.replaceAll("\r\n", "\n"));
      });
      status.setEncoding("utf8").on("data", (chunk: string) => {
        exitStatus += chunk;
        stdin.end();
      });
      child.on("error", reject);
      child.on("close", () => resolve({ code: exitStatus.trim() === "" ? null : Number(exitStatus.trim()), output }));
    });
    const stdout = await readFile(stdoutFile, "utf8").catch(() => "");
    return { code, stdout, stderr: output.replaceAll("\r\n", "\n") };
  }

  async dispose(): Promise<void> {
    await rm(this.root, { recursive: true, force: true });
  }
}

/** sh の1つの語になるよう、単一引用符で囲む。 */
function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** 標準出力がちょうど1つの JSON（末尾に改行1つ）であることを確かめて読む。 */
export function parseSingleJson(stdout: string): Record<string, unknown> {
  if (!stdout.endsWith("\n") || stdout.slice(0, -1).includes("\n")) {
    throw new Error(`標準出力が JSON 1行ではありません: ${JSON.stringify(stdout)}`);
  }
  return JSON.parse(stdout) as Record<string, unknown>;
}
