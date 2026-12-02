import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export interface WriteFileAtomicOptions {
  /** 置き換えたあとのファイルの権限（例 `0o600`）。umask にかかわらずこの権限にする。省けば既定のまま。 */
  mode?: number;
}

/**
 * ファイルを同じフォルダの一時ファイルに書いてから置き換える。
 * 失敗したときは一時ファイルを消し、前のファイルは変えない。
 */
export async function writeFileAtomic(path: string, content: string | Uint8Array, options: WriteFileAtomicOptions = {}): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Date.now()}.tmp`);
  try {
    if (options.mode === undefined) {
      await writeFile(tmp, content);
    } else {
      // 中身を書く前から権限を絞り（新しく作る。前からあるファイルやリンクには書かない）、umask で変わる分は chmod でそろえる。
      await writeFile(tmp, "", { mode: options.mode, flag: "wx" });
      await chmod(tmp, options.mode);
      await writeFile(tmp, content);
    }
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}
