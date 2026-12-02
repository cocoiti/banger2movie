import type { Io } from "./io.js";

/**
 * 出力の決まり（docs/spec/cli.md の「出力」）をまとめる。
 * 人に向けた文章は標準エラーへ、`--json` のときは標準出力に JSON をちょうど1つだけ出す。
 */
export class Output {
  readonly json: boolean;
  private readonly io: Io;
  private readonly warnings: string[] = [];

  constructor(io: Io, json: boolean) {
    this.io = io;
    this.json = json;
  }

  /** 結果の本文を標準出力に出す。`--json` のときは出さない（結果は JSON に入れる）。 */
  result(text: string): void {
    if (!this.json) this.io.stdout(ensureNewline(text));
  }

  /** 進み具合など人に向けた文章を標準エラーに出す。`--json` のときは出さない。 */
  info(text: string): void {
    if (!this.json) this.io.stderr(ensureNewline(text));
  }

  /** 注意を標準エラーに出す。`--json` のときも出し、JSON の `warnings` にも加える。 */
  warn(text: string): void {
    this.warnings.push(text);
    this.io.stderr(ensureNewline(text));
  }

  /** `--json` の成功の JSON を出す。 */
  success(data: Record<string, unknown>): void {
    if (!this.json) return;
    this.writeJson({ ok: true, ...data, ...this.warningsField() });
  }

  /** `--json` の失敗の JSON を出す。`data` は `error` のあとに加える。 */
  failure(code: string, message: string, data: Record<string, unknown> = {}): void {
    if (!this.json) return;
    this.writeJson({ ok: false, error: { code, message }, ...data, ...this.warningsField() });
  }

  private warningsField(): { warnings?: string[] } {
    return this.warnings.length > 0 ? { warnings: [...this.warnings] } : {};
  }

  private writeJson(value: unknown): void {
    this.io.stdout(`${JSON.stringify(value)}\n`);
  }
}

function ensureNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}
