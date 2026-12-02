import { describe, expect, test } from "vitest";
import { descriptionText } from "./description.js";

describe("descriptionText", () => {
  test("題名・元の資料・作者・クレジットを決まった形で並べ、末尾を改行1つで終える", () => {
    const source = { url: "https://banger.page/alice/talk/v/2", user: "alice", slug: "talk", version: 2, title: "題名", author: "Alice", lang: "ja" };
    expect(descriptionText(source, "VOICEVOX:ずんだもん")).toBe(
      "題名\n\n元の資料: https://banger.page/alice/talk/v/2\n作者: Alice（@alice）\n\nVOICEVOX:ずんだもん\n",
    );
  });
});
