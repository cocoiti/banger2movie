import { describe, expect, test } from "vitest";
import { readDeck } from "./deck-text.js";

function deck(body: string, rootAttrs = "", htmlAttrs = ""): string {
  return `<!doctype html><html ${htmlAttrs}><head><title>t</title><style>.x{}</style></head><body><bang-root ${rootAttrs}>${body}</bang-root></body></html>`;
}

const THREE_STOPS = deck(`
  <bang-frame id="a">
    <h1>見出し   A</h1>
    <p>一行目<br>二行目</p>
    <span>つづき</span> <em>強調</em>
    <bang-frame id="a-child"><p>子のテキスト</p></bang-frame>
    <script>console.log("no")</script>
  </bang-frame>
  <bang-frame id="b"><p>B の本文</p></bang-frame>
  <bang-path>
    <bang-stop frame="a"></bang-stop>
    <bang-stop frame="b" focus="x" steps="2"><bang-notes><p>ノート1</p><p>ノート2</p></bang-notes></bang-stop>
    <bang-stop overview></bang-stop>
  </bang-path>`);

describe("readDeck", () => {
  test("ストップを文書の順に読み、元のテキストとノートを取り出す", () => {
    const parsed = readDeck(THREE_STOPS);
    expect(parsed.hasRoot).toBe(true);
    expect(parsed.languages).toBeUndefined();
    expect(parsed.stops(undefined)).toEqual([
      { text: "見出し A\n一行目\n二行目\nつづき 強調", notes: "", overview: false },
      { text: "B の本文", notes: "ノート1\nノート2", overview: false },
      { text: "", notes: "", overview: true },
    ]);
  });

  test("子の bang-frame とノートは親のテキストに入らない", () => {
    const html = deck(`<bang-frame id="p">親<bang-frame id="c">子</bang-frame></bang-frame>
      <bang-path><bang-stop frame="p"><bang-notes>メモ</bang-notes></bang-stop><bang-stop frame="c"></bang-stop></bang-path>`);
    const [parent, child] = readDeck(html).stops(undefined);
    expect(parent?.text).toBe("親");
    expect(parent?.notes).toBe("メモ");
    expect(child?.text).toBe("子");
  });

  test("bang-frame の中の bang-notes は元のテキストに入らない", () => {
    const html = deck(`<bang-frame id="p"><p>本文</p><bang-notes>隠す</bang-notes></bang-frame>
      <bang-path><bang-stop frame="p"></bang-stop></bang-path>`);
    expect(readDeck(html).stops(undefined)[0]?.text).toBe("本文");
  });

  test("bang-path の外の bang-stop は数えない", () => {
    const html = deck(`<bang-frame id="p">x</bang-frame><bang-stop frame="p"></bang-stop>
      <bang-path><bang-stop frame="p"></bang-stop></bang-path>`);
    expect(readDeck(html).stops(undefined)).toHaveLength(1);
  });

  test("frame の要素がないストップの元のテキストは空", () => {
    const html = deck(`<bang-path><bang-stop frame="nope"></bang-stop></bang-path>`);
    expect(readDeck(html).stops(undefined)).toEqual([{ text: "", notes: "", overview: false }]);
  });

  test("全角の空白は残し、HTML の空白だけをまとめる", () => {
    const html = deck(`<bang-frame id="p"><p>  全角\u3000空白\t  と\n  改行 </p></bang-frame>
      <bang-path><bang-stop frame="p"></bang-stop></bang-path>`);
    expect(readDeck(html).stops(undefined)[0]?.text).toBe("全角\u3000空白 と 改行");
  });

  test("複数の言語を持つ資料は、選んだ言語と lang のない要素だけを使う", () => {
    const html = deck(
      `<bang-frame id="p"><p lang="ja">日本語</p><p lang="en">English</p><p>共通</p></bang-frame>
      <bang-path><bang-stop frame="p"><bang-notes lang="ja">ノート</bang-notes><bang-notes lang="en">Notes</bang-notes><bang-notes>Both</bang-notes></bang-stop></bang-path>`,
      'languages="ja  en"',
      'lang="ja"',
    );
    const parsed = readDeck(html);
    expect(parsed.languages).toEqual(["ja", "en"]);
    expect(parsed.htmlLang).toBe("ja");
    expect(parsed.stops("en")).toEqual([{ text: "English\n共通", notes: "Notes\nBoth", overview: false }]);
    expect(parsed.stops("ja")).toEqual([{ text: "日本語\n共通", notes: "ノート\nBoth", overview: false }]);
  });

  test("languages のない資料では lang で絞らない", () => {
    const html = deck(`<bang-frame id="p"><p lang="ja">日本語</p><p lang="en">English</p></bang-frame>
      <bang-path><bang-stop frame="p"></bang-stop></bang-path>`);
    expect(readDeck(html).stops("en")[0]?.text).toBe("日本語\nEnglish");
  });

  test("bang-root のない HTML", () => {
    const parsed = readDeck("<html><body><p>x</p></body></html>");
    expect(parsed.hasRoot).toBe(false);
    expect(parsed.htmlLang).toBeUndefined();
    expect(parsed.stops(undefined)).toEqual([]);
  });
});
