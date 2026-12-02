import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";

/** render の受け入れテストの作業フォルダ（script.yaml とスライドの画像）を作る。 */

export type Rgb = readonly [number, number, number];

export interface SlideSpec {
  narration: string;
  skip?: boolean;
  /** 画像の色（省けば灰色）。 */
  color?: Rgb;
  /** 画像の大きさ（省けば 320x180）。 */
  size?: readonly [number, number];
}

export const SOURCE = {
  url: "https://banger.page/alice/talk/v/2",
  user: "alice",
  title: "題名",
  author: "Alice",
} as const;

const header = `version: 1
source:
  url: ${SOURCE.url}
  user: ${SOURCE.user}
  slug: talk
  version: 2
  title: ${SOURCE.title}
  author: ${SOURCE.author}
`;

/** 1色で塗った PNG を書く。 */
export async function writeSolidPng(path: string, width: number, height: number, color: Rgb): Promise<void> {
  const png = new PNG({ width, height });
  for (let offset = 0; offset < png.data.length; offset += 4) {
    png.data[offset] = color[0];
    png.data[offset + 1] = color[1];
    png.data[offset + 2] = color[2];
    png.data[offset + 3] = 255;
  }
  await writeFile(path, PNG.sync.write(png));
}

/** `work` に、スライドごとの画像 `slides/<番号>.png` と script.yaml を書く。`extra` は slides の前に入れる YAML。 */
export async function writeWork(work: string, slides: readonly SlideSpec[], extra = ""): Promise<void> {
  await mkdir(join(work, "slides"), { recursive: true });
  const body = slides
    .map((s, i) => {
      const name = `slides/${String(i + 1).padStart(3, "0")}.png`;
      return `  - image: ${name}\n    narration: ${JSON.stringify(s.narration)}\n${s.skip ? "    skip: true\n" : ""}`;
    })
    .join("");
  for (const [i, s] of slides.entries()) {
    const [width, height] = s.size ?? [320, 180];
    await writeSolidPng(join(work, "slides", `${String(i + 1).padStart(3, "0")}.png`), width, height, s.color ?? [128, 128, 128]);
  }
  await writeFile(join(work, "script.yaml"), `${header}${extra}slides:\n${body}`);
}
