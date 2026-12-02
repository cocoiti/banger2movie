import { describe, expect, test } from "vitest";
import { descriptionText } from "./description.js";

const SOURCE = {
  url: "https://banger.page/alice/talk/v/2",
  user: "alice",
  slug: "talk",
  version: 2,
  title: "題名",
  author: "Alice",
  lang: "ja",
  local: false,
};

describe("descriptionText", () => {
  test("題名・元の資料・作者・クレジットを決まった形で並べ、末尾を改行1つで終える", () => {
    expect(descriptionText(SOURCE, "VOICEVOX:ずんだもん")).toBe(
      "題名\n\n元の資料: https://banger.page/alice/talk/v/2\n作者: Alice（@alice）\n\nVOICEVOX:ずんだもん\n",
    );
  });

  test("source.url が local: で始まるときは、元の資料の行を書かずに手元のパスを出さない", () => {
    const source = { ...SOURCE, url: "local:/tmp/decks/talk", version: 0, local: true };
    expect(descriptionText(source, "VOICEVOX:ずんだもん")).toBe("題名\n\n作者: Alice（@alice）\n\nVOICEVOX:ずんだもん\n");
  });

  test("手元の資料でも --url で公開後の URL を入れ直したあとは、元の資料の行を書く", () => {
    const source = { ...SOURCE, url: "https://banger.page/alice/talk", version: 0, local: true };
    expect(descriptionText(source, "VOICEVOX:ずんだもん")).toContain("元の資料: https://banger.page/alice/talk\n");
  });
});
