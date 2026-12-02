import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Io } from "../io.js";
import { run } from "../main.js";
import { fileSha256 } from "../upload/record.js";
import { FAKE_VIDEO_ID, makeMp4, quotaExceeded, startedMetadata, startFakeYoutube, type FakeYoutube } from "../upload/test-youtube.js";

const TOKEN = "test-access-token-not-real";
const REFRESH = "test-refresh-token-not-real";
const WATCH_URL = `https://www.youtube.com/watch?v=${FAKE_VIDEO_ID}`;

let home: string;
let dir: string;
let fake: FakeYoutube;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "banger2movie-upload-"));
  dir = join(home, "work");
  await mkdir(dir);
  fake = await startFakeYoutube();
});

afterEach(async () => {
  await fake.close();
  await rm(home, { recursive: true, force: true });
});

const configDir = () => join(home, "xdg", "banger2movie");

async function exec(argv: string[], options: { tty?: boolean; input?: string } = {}) {
  let stdout = "";
  let stderr = "";
  const stdin = new PassThrough();
  if (options.input !== undefined) stdin.end(options.input);
  const io: Io = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    stdin,
    stdinIsTTY: options.tty ?? false,
    env: { HOME: home, XDG_CONFIG_HOME: join(home, "xdg"), BANGER2MOVIE_YOUTUBE_API_URL: fake.url },
  };
  const code = await run(argv, io);
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

interface WorkOptions {
  title?: string;
  url?: string;
  description?: string;
  video?: boolean;
  descriptionFile?: boolean;
}

/** 作業フォルダを用意する。動画と説明欄の文章は script.yaml より新しくする。 */
async function prepareWork(options: WorkOptions = {}): Promise<void> {
  const url = options.url ?? "https://banger.page/alice/talk/v/2";
  await writeFile(
    join(dir, "script.yaml"),
    `version: 1
source:
  url: ${JSON.stringify(url)}
  user: alice
  slug: talk
  version: 2
  title: ${JSON.stringify(options.title ?? "題名")}
  author: Alice
slides:
  - image: slides/001.png
    narration: 一枚目
`,
  );
  await mkdir(join(dir, "slides"), { recursive: true });
  await writeFile(join(dir, "slides", "001.png"), "png");
  const old = new Date(Date.now() - 60_000);
  await utimes(join(dir, "script.yaml"), old, old);
  if (options.video !== false) await writeFile(join(dir, "video.mp4"), makeMp4(3));
  if (options.descriptionFile !== false) await writeFile(join(dir, "description.txt"), options.description ?? "説明\n");
}

async function prepareClient(): Promise<void> {
  await mkdir(configDir(), { recursive: true });
  await writeFile(join(configDir(), "youtube-client.json"), JSON.stringify({ installed: { client_id: "test-client-id-not-real" } }));
}

async function prepareToken(expiresAt = new Date(Date.now() + 3600_000).toISOString()): Promise<void> {
  await mkdir(configDir(), { recursive: true });
  await writeFile(
    join(configDir(), "youtube-token.json"),
    JSON.stringify({ access_token: TOKEN, refresh_token: REFRESH, expires_at: expiresAt, scope: "x" }),
  );
}

async function prepareAll(options: WorkOptions = {}): Promise<void> {
  await prepareWork(options);
  await prepareClient();
  await prepareToken();
}

describe("引数と対象", () => {
  test("--privacy が決まった値でなければ usage-error で 2、要求しない", async () => {
    await prepareAll();
    const result = await exec(["upload", dir, "--privacy", "secret", "--yes", "--json"]);
    expect(result.code).toBe(2);
    expect(result.json().error.code).toBe("usage-error");
    expect(fake.requests).toHaveLength(0);
  });

  test("存在しないパス・script.yaml のないフォルダは target-not-found で 2", async () => {
    for (const target of [join(home, "missing"), home]) {
      const result = await exec(["upload", target, "--json"]);
      expect(result.code).toBe(2);
      expect(result.stdout.trim().split("\n")).toHaveLength(1);
      expect(result.json()).toMatchObject({ ok: false, error: { code: "target-not-found" } });
    }
  });
});

describe("前提の確認", () => {
  test("video.mp4 がなければ video-missing で 1、要求しない", async () => {
    await prepareClient();
    await prepareToken();
    await prepareWork({ video: false });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json().error).toEqual({ code: "video-missing", message: "render を先に実行してください" });
    expect(fake.requests).toHaveLength(0);
  });

  test("description.txt がない・video.mp4 がフォルダのときも video-missing", async () => {
    await prepareAll({ descriptionFile: false });
    expect((await exec(["upload", dir, "--yes", "--json"])).json().error.code).toBe("video-missing");
    await writeFile(join(dir, "description.txt"), "説明");
    await rm(join(dir, "video.mp4"));
    await mkdir(join(dir, "video.mp4"));
    expect((await exec(["upload", dir, "--yes", "--json"])).json().error.code).toBe("video-missing");
    expect(fake.requests).toHaveLength(0);
  });

  test("script.yaml が video.mp4 より新しければ video-outdated で 1、要求しない", async () => {
    await prepareAll();
    const future = new Date(Date.now() + 60_000);
    await utimes(join(dir, "script.yaml"), future, future);
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json().error.code).toBe("video-outdated");
    expect(result.json().error.message).toContain("render");
    expect(fake.requests).toHaveLength(0);
  });

  test("source.url が local: で始まれば source-local で 1、要求せず upload.json を作らない", async () => {
    await prepareAll({ url: "local:/tmp/decks/talk" });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json().error).toEqual({
      code: "source-local",
      message: "資料を banger.page に公開してから、script.yaml の source.url を公開後の URL に直し、render をやり直してください",
    });
    expect(fake.requests).toHaveLength(0);
    expect(await readdir(dir)).not.toContain("upload.json");
  });

  test("script.yaml に誤りがあれば invalid-script で 1、要求しない", async () => {
    await prepareAll();
    await writeFile(join(dir, "script.yaml"), "version: 2\n");
    const old = new Date(Date.now() - 60_000);
    await utimes(join(dir, "script.yaml"), old, old);
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json().error.code).toBe("invalid-script");
    expect(fake.requests).toHaveLength(0);
  });

  test("クライアントの情報がなければ youtube-client-missing で 1、置き場所と README を示す", async () => {
    await prepareWork();
    await prepareToken();
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    const { error } = result.json();
    expect(error.code).toBe("youtube-client-missing");
    expect(error.message).toContain(join(configDir(), "youtube-client.json"));
    expect(error.message).toContain("README");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("確認", () => {
  test("--json で --yes がなければ confirmation-required で 3、要求しない", async () => {
    await prepareAll();
    const result = await exec(["upload", dir, "--json"]);
    expect(result.code).toBe(3);
    expect(result.json().error.code).toBe("confirmation-required");
    expect(fake.requests).toHaveLength(0);
  });

  test("端末で動画・長さ・題名・公開範囲を出して尋ね、n なら 1 で要求しない", async () => {
    await prepareAll();
    const result = await exec(["upload", dir], { tty: true, input: "n\n" });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      [
        `動画: ${join(dir, "video.mp4")}`,
        "長さ: 00:03",
        "題名: 題名",
        "公開範囲: private",
        "手元で動画を確かめましたか? YouTube に上げてよいですか? [y/N] ",
      ].join("\n"),
    );
    expect(fake.requests).toHaveLength(0);
  });

  test("長さが読めない動画は 長さ: 不明 と出して続け、y なら上げる", async () => {
    await prepareAll();
    await writeFile(join(dir, "video.mp4"), "not mp4");
    const result = await exec(["upload", dir], { tty: true, input: "y\n" });
    expect(result.stderr).toContain("長さ: 不明\n");
    expect(result.code).toBe(0);
    expect(startedMetadata(fake)).toHaveLength(1);
  });

  test("同じ動画を上げた記録があれば、前の URL を出し、問いを もう一度上げますか? にする", async () => {
    await prepareAll();
    const sha256 = await fileSha256(join(dir, "video.mp4"));
    await writeFile(join(dir, "upload.json"), JSON.stringify({ videoId: "old", url: "https://www.youtube.com/watch?v=old", sha256 }));
    const result = await exec(["upload", dir], { tty: true, input: "n\n" });
    expect(result.code).toBe(1);
    expect(result.stderr.indexOf("前に上げた動画があります: https://www.youtube.com/watch?v=old\n")).toBe(0);
    expect(result.stderr).toContain("もう一度上げますか? [y/N] ");
    expect(result.stderr).not.toContain("YouTube に上げてよいですか?");
  });

  test("--yes でも前の URL を標準エラーに出して上げる", async () => {
    await prepareAll();
    const sha256 = await fileSha256(join(dir, "video.mp4"));
    await writeFile(join(dir, "upload.json"), JSON.stringify({ url: "https://www.youtube.com/watch?v=old", sha256 }));
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("前に上げた動画があります: https://www.youtube.com/watch?v=old");
    expect(startedMetadata(fake)).toHaveLength(1);
  });

  test("sha256 が違う記録なら前の URL を出さない", async () => {
    await prepareAll();
    await writeFile(join(dir, "upload.json"), JSON.stringify({ url: "https://www.youtube.com/watch?v=old", sha256: "0".repeat(64) }));
    const result = await exec(["upload", dir, "--yes"]);
    expect(result.code).toBe(0);
    expect(result.stderr).not.toContain("前に上げた動画があります");
  });
});

describe("認可", () => {
  test.each([
    ["トークンがない", undefined],
    ["期限が切れている", new Date(Date.now() - 1000).toISOString()],
  ])("%s とき --json --yes なら authorization-required で 3、要求しない", async (_name, expiresAt) => {
    await prepareWork();
    await prepareClient();
    if (expiresAt !== undefined) await prepareToken(expiresAt);
    const result = await exec(["upload", dir, "--json", "--yes"]);
    expect(result.code).toBe(3);
    expect(result.json().error).toEqual({
      code: "authorization-required",
      message: `端末で banger2movie upload ${dir} を --json なしで実行して認可してください`,
    });
    expect(fake.requests).toHaveLength(0);
  });

  test("トークンがなく標準入力が TTY でないときも authorization-required", async () => {
    await prepareWork();
    await prepareClient();
    expect((await exec(["upload", dir, "--yes"])).code).toBe(3);
  });
});

describe("アップロードと記録", () => {
  test("既定は private で、題名・説明を渡し、upload.json を書いて URL を返す", async () => {
    await prepareAll();
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(0);
    expect(result.json()).toEqual({ ok: true, videoId: FAKE_VIDEO_ID, url: WATCH_URL, privacy: "private" });
    expect(startedMetadata(fake)).toEqual([
      { snippet: { title: "題名", description: "説明\n" }, status: { privacyStatus: "private", selfDeclaredMadeForKids: false } },
    ]);
    const record = JSON.parse(await readFile(join(dir, "upload.json"), "utf8"));
    expect(record).toEqual({
      videoId: FAKE_VIDEO_ID,
      url: WATCH_URL,
      privacy: "private",
      uploadedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      sha256: await fileSha256(join(dir, "video.mp4")),
    });
  });

  test("--json なしでは URL を標準エラーに出し、標準出力には何も出さない", async () => {
    await prepareAll();
    const result = await exec(["upload", dir, "--yes"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(WATCH_URL);
  });

  test("--privacy unlisted を渡す", async () => {
    await prepareAll();
    const result = await exec(["upload", dir, "--yes", "--privacy", "unlisted", "--json"]);
    expect(result.json().privacy).toBe("unlisted");
    expect(startedMetadata(fake)[0]?.status.privacyStatus).toBe("unlisted");
  });

  test("< と > を全角にし、description.txt は書き換えない。確認の題名はそのまま", async () => {
    await prepareAll({ title: "<a> と <b>", description: "x<y>z\n" });
    const result = await exec(["upload", dir, "--yes"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("題名: <a> と <b>\n");
    expect(startedMetadata(fake)[0]?.snippet).toEqual({ title: "＜a＞ と ＜b＞", description: "x＜y＞z\n" });
    expect(await readFile(join(dir, "description.txt"), "utf8")).toBe("x<y>z\n");
  });

  test("120 文字の題名は 99 文字と … にし、注意を標準エラーと warnings に出す", async () => {
    const title = "あ".repeat(120);
    await prepareAll({ title });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    const sent = startedMetadata(fake)[0]?.snippet.title ?? "";
    expect(sent).toBe(`${"あ".repeat(99)}…`);
    const warning = `題名が 100 文字を超えるので切り詰めました: ${sent}`;
    expect(result.stderr).toContain(warning);
    expect(result.json().warnings).toEqual([warning]);
  });

  test("6000 バイトの説明は 5000 バイト以下の先頭の部分にし、注意を出す", async () => {
    const description = "あ".repeat(2000);
    await prepareAll({ description });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    const sent = startedMetadata(fake)[0]?.snippet.description ?? "";
    expect(Buffer.byteLength(sent)).toBeLessThanOrEqual(5000);
    expect(description.startsWith(sent)).toBe(true);
    expect(sent.length).toBeGreaterThan(0);
    expect(result.stderr).toContain("説明が 5000 バイトを超えるので切り詰めました");
    expect(result.json().warnings).toEqual(["説明が 5000 バイトを超えるので切り詰めました"]);
  });
});

describe("失敗", () => {
  test("割り当ての超過は youtube-quota-exceeded で 1、どの出力にもトークンがない", async () => {
    await prepareAll();
    fake.start = quotaExceeded;
    for (const argv of [["upload", dir, "--yes", "--json"], ["upload", dir, "--yes"]]) {
      const result = await exec(argv);
      expect(result.code).toBe(1);
      expect(`${result.stdout}${result.stderr}`).not.toContain(TOKEN);
      expect(`${result.stdout}${result.stderr}`).not.toContain(REFRESH);
    }
    expect((await exec(["upload", dir, "--yes", "--json"])).json().error.code).toBe("youtube-quota-exceeded");
  });

  test("HTTP 500 は youtube-failed で 500 を含み、前の upload.json はそのまま", async () => {
    await prepareAll();
    const previous = JSON.stringify({ videoId: "old", url: "https://www.youtube.com/watch?v=old", sha256: "x" });
    await writeFile(join(dir, "upload.json"), previous);
    fake.put = (res) => res.writeHead(500).end();
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json().error.code).toBe("youtube-failed");
    expect(result.json().error.message).toContain("500");
    expect(await readFile(join(dir, "upload.json"), "utf8")).toBe(previous);
  });

  test("失敗したとき upload.json がなければ作らない", async () => {
    await prepareAll();
    fake.start = (res) => res.writeHead(500).end();
    expect((await exec(["upload", dir, "--yes", "--json"])).code).toBe(1);
    expect(await readdir(dir)).not.toContain("upload.json");
  });
});
