import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, realpath, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, Sandbox } from "./helpers/cli.js";
import { SOURCE, writeWork } from "./helpers/work.js";
import { quotaExceeded, serverError, startFakeYoutube, VIDEO_ID, writeMp4, type FakeYoutube } from "./helpers/youtube.js";

vi.setConfig({ testTimeout: 30_000 });

let sandbox: Sandbox;
let work: string;
let youtube: FakeYoutube;
let templateDir: string;
let templateMp4: string;

const ACCESS_TOKEN = "ya29.acceptance-access-token";
const REFRESH_TOKEN = "1//acceptance-refresh-token";
const CLIENT_SECRET = "acceptance-client-secret";
const QUESTION = "手元で動画を確かめましたか? YouTube に上げてよいですか? [y/N] ";

beforeAll(async () => {
  const holder = await Sandbox.create();
  templateDir = holder.root;
  templateMp4 = join(templateDir, "template.mp4");
  await writeMp4(templateMp4, 3);
  sandboxes.push(holder);
});

const sandboxes: Sandbox[] = [];
afterAll(async () => {
  for (const s of sandboxes) await s.dispose();
});

beforeEach(async () => {
  sandbox = await Sandbox.create();
  work = join(sandbox.root, "work");
  await mkdir(work, { recursive: true });
  youtube = await startFakeYoutube();
});

afterEach(async () => {
  await youtube.close();
  await sandbox.dispose();
});

const t0 = Date.now();
const sec = (n: number) => new Date(t0 + n * 1000);

/** script.yaml・スライド・description.txt・video.mp4 を用意する。script.yaml より video.mp4 と description.txt を新しくする。 */
async function prepare(options: { title?: string; url?: string; description?: string } = {}): Promise<void> {
  await writeWork(work, [{ narration: "一枚目" }]);
  const yaml = join(work, "script.yaml");
  let text = await readFile(yaml, "utf8");
  if (options.title !== undefined) text = text.replace(`title: ${SOURCE.title}`, `title: ${JSON.stringify(options.title)}`);
  if (options.url !== undefined) text = text.replace(`url: ${SOURCE.url}`, `url: ${options.url}`);
  await writeFile(yaml, text);
  await writeFile(join(work, "description.txt"), options.description ?? "説明の文章\n");
  await copyFile(templateMp4, join(work, "video.mp4"));
  await utimes(yaml, sec(-100), sec(-100));
  await utimes(join(work, "video.mp4"), sec(-10), sec(-10));
  await utimes(join(work, "description.txt"), sec(-10), sec(-10));
}

async function writeClient(): Promise<void> {
  const dir = join(sandbox.configHome, "banger2movie");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "youtube-client.json"),
    JSON.stringify({ installed: { client_id: "acceptance-client.apps.example", client_secret: CLIENT_SECRET, auth_uri: "http://127.0.0.1:1/auth", token_uri: "http://127.0.0.1:1/token", redirect_uris: ["http://localhost"] } }),
  );
}

async function writeToken(): Promise<void> {
  const dir = join(sandbox.configHome, "banger2movie");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "youtube-token.json"),
    JSON.stringify({
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scope: "https://www.googleapis.com/auth/youtube.upload",
    }),
    { mode: 0o600 },
  );
}

async function ready(options: Parameters<typeof prepare>[0] = {}): Promise<void> {
  await prepare(options);
  await writeClient();
  await writeToken();
}

function env(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    BANGER2MOVIE_YOUTUBE_API_URL: youtube.url,
    // 認可の流れに入っても実際の Google に出ないよう、つながらない先に向ける。
    BANGER2MOVIE_GOOGLE_OAUTH_URL: "http://127.0.0.1:1",
  };
}

function upload(extra: string[] = [], target: string = work) {
  return sandbox.run(["upload", target, ...extra], { env: env() });
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

interface Err {
  ok: false;
  error: { code: string; message: string };
}

describe("前提", () => {
  test("UPLOAD-001: video.mp4 がない作業フォルダの upload は、要求が届かず 1 で video-missing になる", async () => {
    await ready();
    await rmFile("video.mp4");
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("video-missing");
    expect(youtube.requests).toHaveLength(0);
  });

  test("UPLOAD-002: script.yaml が video.mp4 より新しいと、要求が届かず 1 で video-outdated になる", async () => {
    await ready();
    await utimes(join(work, "script.yaml"), sec(100), sec(100));
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("video-outdated");
    expect(youtube.requests).toHaveLength(0);
  });

  test("UPLOAD-003: クライアントの情報がないと、1 で youtube-client-missing になる", async () => {
    await prepare();
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("youtube-client-missing");
    expect(youtube.requests).toHaveLength(0);
  });

  test("UPLOAD-014: source.url が local: で始まると、要求が届かず 1 で source-local になり、upload.json はできない", async () => {
    await ready({ url: "local:/some/where" });
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("source-local");
    expect(youtube.requests).toHaveLength(0);
    expect(await exists(join(work, "upload.json"))).toBe(false);
  });
});

async function rmFile(name: string): Promise<void> {
  const { rm } = await import("node:fs/promises");
  await rm(join(work, name));
}

describe("アップロード", () => {
  test("UPLOAD-004: --yes で、題名が source.title・説明が description.txt・公開範囲が private の動画が1本上がり、upload.json に ID と URL が書かれる", async () => {
    await ready();
    const result = await upload(["--yes"]);
    expect(result.code, result.stderr).toBe(0);
    const started = youtube.started();
    expect(started).toHaveLength(1);
    expect(started[0]?.snippet.title).toBe(SOURCE.title);
    expect(started[0]?.snippet.description).toBe("説明の文章\n");
    expect(started[0]?.status.privacyStatus).toBe("private");
    expect(youtube.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    const record = JSON.parse(await readFile(join(work, "upload.json"), "utf8")) as Record<string, string>;
    expect(record.videoId).toBe(VIDEO_ID);
    expect(record.url).toBe(`https://www.youtube.com/watch?v=${VIDEO_ID}`);
    expect(result.stderr).toContain(record.url);
  });

  test("UPLOAD-005: --privacy unlisted で、渡る公開範囲が unlisted になる", async () => {
    await ready();
    const result = await upload(["--yes", "--privacy", "unlisted"]);
    expect(result.code, result.stderr).toBe(0);
    expect(youtube.started()[0]?.status.privacyStatus).toBe("unlisted");
  });

  test("UPLOAD-017: 題名と説明の < と > は ＜ と ＞ に置き換わって渡る", async () => {
    await ready({ title: "A<b>C", description: "x<y>z\n" });
    const result = await upload(["--yes"]);
    expect(result.code, result.stderr).toBe(0);
    const snippet = youtube.started()[0]?.snippet;
    expect(snippet?.title).toBe("A＜b＞C");
    expect(snippet?.description).toBe("x＜y＞z\n");
  });

  test("UPLOAD-013: 120 文字の題名は 100 文字で末尾 … に切り詰めて渡り、標準エラーに切り詰めた旨が出る", async () => {
    const title = "あ".repeat(120);
    await ready({ title });
    const result = await upload(["--yes"]);
    expect(result.code, result.stderr).toBe(0);
    const sent = youtube.started()[0]?.snippet.title ?? "";
    expect([...sent]).toHaveLength(100);
    expect(sent.endsWith("…")).toBe(true);
    expect(sent).toBe(`${"あ".repeat(99)}…`);
    expect(result.stderr).toContain("題名が 100 文字を超えるので切り詰めました");
  });

  test("UPLOAD-018: 6000 バイトの description.txt は 5000 バイト以下の先頭の部分で渡り、標準エラーに切り詰めた旨が出る", async () => {
    const description = "あ".repeat(2000);
    expect(Buffer.byteLength(description)).toBe(6000);
    await ready({ description });
    const result = await upload(["--yes"]);
    expect(result.code, result.stderr).toBe(0);
    const sent = youtube.started()[0]?.snippet.description ?? "";
    expect(Buffer.byteLength(sent)).toBeLessThanOrEqual(5000);
    expect(sent.length).toBeGreaterThan(0);
    expect(description.startsWith(sent)).toBe(true);
    expect(result.stderr).toContain("説明が 5000 バイトを超えるので切り詰めました");
  });
});

describe("確認と認可", () => {
  test("UPLOAD-006: --json で --yes がないと、要求が届かず 3 で confirmation-required になる", async () => {
    await ready();
    const result = await upload(["--json"]);
    expect(result.code).toBe(3);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("confirmation-required");
    expect(youtube.requests).toHaveLength(0);
  });

  test("UPLOAD-007: トークンがなく --json --yes だと、3 で authorization-required になる", async () => {
    await prepare();
    await writeClient();
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(3);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("authorization-required");
    expect(youtube.requests).toHaveLength(0);
  });

  test("UPLOAD-016: 端末から --yes なしだと動画・長さ・題名・公開範囲と問いが出て、n で 1 になり、要求が届かない", async () => {
    await ready();
    const result = await sandbox.runInTerminal(["upload", work], { env: env(), answer: "n" });
    expect(result.code, result.stderr).toBe(1);
    const absolute = await realpath(join(work, "video.mp4"));
    expect(result.stderr.includes(`動画: ${absolute}`) || result.stderr.includes(`動画: ${join(work, "video.mp4")}`)).toBe(true);
    expect(result.stderr).toContain("長さ: 00:03");
    expect(result.stderr).toContain(`題名: ${SOURCE.title}`);
    expect(result.stderr).toContain("公開範囲: private");
    expect(result.stderr).toContain(QUESTION);
    expect(youtube.requests).toHaveLength(0);
  });
});

describe("失敗と記録", () => {
  test("UPLOAD-009: 割り当ての超過で 1 の youtube-quota-exceeded になり、出力にトークンが含まれない", async () => {
    await ready();
    youtube.put = quotaExceeded;
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("youtube-quota-exceeded");
    for (const secret of [ACCESS_TOKEN, REFRESH_TOKEN, CLIENT_SECRET]) {
      expect(result.stdout).not.toContain(secret);
      expect(result.stderr).not.toContain(secret);
    }
  });

  test("UPLOAD-015: HTTP 500 で 1 の youtube-failed になり、message に 500 が含まれ、upload.json はできない", async () => {
    await ready();
    youtube.put = serverError;
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    const json = parseSingleJson(result.stdout) as unknown as Err;
    expect(json.error.code).toBe("youtube-failed");
    expect(json.error.message).toContain("500");
    expect(await exists(join(work, "upload.json"))).toBe(false);
  });

  test("UPLOAD-015: 前の upload.json があるときは、HTTP 500 のあとも実行前と同じ", async () => {
    await ready();
    const before = JSON.stringify({ videoId: "old", url: "https://www.youtube.com/watch?v=old", privacy: "private", uploadedAt: new Date(0).toISOString(), sha256: "0".repeat(64) });
    await writeFile(join(work, "upload.json"), before);
    youtube.put = serverError;
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect(await readFile(join(work, "upload.json"), "utf8")).toBe(before);
  });

  test("UPLOAD-010: 同じ video.mp4 を上げた記録があると、標準エラーに前の動画の URL が出る", async () => {
    await ready();
    const sha256 = createHash("sha256").update(await readFile(join(work, "video.mp4"))).digest("hex");
    const url = "https://www.youtube.com/watch?v=previous01";
    await writeFile(join(work, "upload.json"), JSON.stringify({ videoId: "previous01", url, privacy: "private", uploadedAt: new Date(0).toISOString(), sha256 }));
    const result = await upload(["--yes"]);
    expect(result.stderr).toContain(url);
  });
});

describe("引数と対象", () => {
  test("UPLOAD-012: --privacy secret は、要求が届かず 2 で、--json なら usage-error になる", async () => {
    await ready();
    const plain = await upload(["--yes", "--privacy", "secret"]);
    expect(plain.code).toBe(2);
    const json = await upload(["--json", "--yes", "--privacy", "secret"]);
    expect(json.code).toBe(2);
    expect((parseSingleJson(json.stdout) as unknown as Err).error.code).toBe("usage-error");
    expect(youtube.requests).toHaveLength(0);
  });

  test("CLI-020: 存在しないパスと script.yaml のないフォルダは、2 で target-not-found の JSON 1つだけになる", async () => {
    await ready();
    const empty = join(sandbox.root, "empty");
    await mkdir(empty);
    for (const target of [join(sandbox.root, "nope"), empty]) {
      const result = await upload(["--json"], target);
      expect(result.code).toBe(2);
      const json = parseSingleJson(result.stdout) as unknown as Err;
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe("target-not-found");
    }
  });
});
