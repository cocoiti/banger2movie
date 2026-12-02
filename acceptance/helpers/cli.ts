import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  async dispose(): Promise<void> {
    await rm(this.root, { recursive: true, force: true });
  }
}

/** 標準出力がちょうど1つの JSON（末尾に改行1つ）であることを確かめて読む。 */
export function parseSingleJson(stdout: string): Record<string, unknown> {
  if (!stdout.endsWith("\n") || stdout.slice(0, -1).includes("\n")) {
    throw new Error(`標準出力が JSON 1行ではありません: ${JSON.stringify(stdout)}`);
  }
  return JSON.parse(stdout) as Record<string, unknown>;
}
