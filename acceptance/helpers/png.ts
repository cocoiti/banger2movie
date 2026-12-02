import { readFile } from "node:fs/promises";
import { PNG } from "pngjs";

/** 受け入れテストでスライドの画像の大きさと色を確かめるための、読み込んだ PNG。 */
export interface PngImage {
  width: number;
  height: number;
  /** (x, y) の色 [R, G, B]。 */
  pixel(x: number, y: number): [number, number, number];
  /** 各成分の差が `tolerance` 以内の色の画素があるか。 */
  hasColor(rgb: readonly [number, number, number], tolerance?: number): boolean;
}

/** PNG のファイルを読む。PNG でなければ誤りを投げる。 */
export async function readPng(path: string): Promise<PngImage> {
  const png = PNG.sync.read(await readFile(path));
  const at = (x: number, y: number): [number, number, number] => {
    const offset = (png.width * y + x) * 4;
    return [png.data[offset] as number, png.data[offset + 1] as number, png.data[offset + 2] as number];
  };
  return {
    width: png.width,
    height: png.height,
    pixel: at,
    hasColor(rgb, tolerance = 8) {
      for (let offset = 0; offset < png.data.length; offset += 4) {
        if (
          Math.abs((png.data[offset] as number) - rgb[0]) <= tolerance &&
          Math.abs((png.data[offset + 1] as number) - rgb[1]) <= tolerance &&
          Math.abs((png.data[offset + 2] as number) - rgb[2]) <= tolerance
        ) {
          return true;
        }
      }
      return false;
    },
  };
}
