import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { FAKE_VIDEO_ID, quotaExceeded, SESSION_PATH, startedMetadata, startFakeYoutube, type FakeYoutube } from "./test-youtube.js";
import { apiError, resolveYoutubeApiUrl, uploadVideo, type UploadVideoOptions } from "./youtube.js";

const TOKEN = "test-access-token-not-real";
let dir: string;
let fake: FakeYoutube;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-youtube-"));
  await writeFile(join(dir, "video.mp4"), "video-bytes");
  fake = await startFakeYoutube();
});

afterEach(async () => {
  await fake.close();
  await rm(dir, { recursive: true, force: true });
});

function options(overrides: Partial<UploadVideoOptions> = {}): UploadVideoOptions {
  return {
    apiUrl: fake.url,
    accessToken: TOKEN,
    videoPath: join(dir, "video.mp4"),
    metadata: { title: "題名", description: "説明", privacy: "private" },
    ...overrides,
  };
}

async function failure(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

describe("resolveYoutubeApiUrl", () => {
  test("環境変数が空かなければ既定、末尾の / は除く", () => {
    expect(resolveYoutubeApiUrl({})).toBe("https://www.googleapis.com");
    expect(resolveYoutubeApiUrl({ BANGER2MOVIE_YOUTUBE_API_URL: "" })).toBe("https://www.googleapis.com");
    expect(resolveYoutubeApiUrl({ BANGER2MOVIE_YOUTUBE_API_URL: "http://h:1//" })).toBe("http://h:1");
  });
});

describe("uploadVideo", () => {
  test("再開可能なアップロードを始め、Location に動画の本体を PUT して ID を返す", async () => {
    expect(await uploadVideo(options())).toBe(FAKE_VIDEO_ID);
    const [start, put] = fake.requests;
    expect(start?.method).toBe("POST");
    expect(start?.query.get("uploadType")).toBe("resumable");
    expect(start?.query.get("part")).toBe("snippet,status");
    expect(start?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(startedMetadata(fake)).toEqual([
      { snippet: { title: "題名", description: "説明" }, status: { privacyStatus: "private", selfDeclaredMadeForKids: false } },
    ]);
    expect(put?.method).toBe("PUT");
    expect(put?.path).toBe(SESSION_PATH);
    expect(put?.headers["content-type"]).toBe("video/mp4");
    expect(put?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(put?.body.toString()).toBe("video-bytes");
  });

  test("相対の Location は開始の URL から解決する", async () => {
    fake.start = (res) => res.writeHead(200, { location: SESSION_PATH }).end();
    expect(await uploadVideo(options())).toBe(FAKE_VIDEO_ID);
  });

  test("割り当ての超過は youtube-quota-exceeded", async () => {
    fake.start = quotaExceeded;
    const error = await failure(uploadVideo(options()));
    expect(error.code).toBe("youtube-quota-exceeded");
    expect(error.exitCode).toBe(1);
  });

  test("Location のない開始の応答は youtube-failed で状態コードを含み、PUT しない", async () => {
    fake.start = (res) => res.writeHead(201).end();
    const error = await failure(uploadVideo(options()));
    expect(error.code).toBe("youtube-failed");
    expect(error.message).toContain("201");
    expect(fake.requests).toHaveLength(1);
  });

  test("id のない PUT の応答・JSON でない応答は youtube-failed", async () => {
    fake.put = (res) => res.writeHead(200, { "content-type": "application/json" }).end("{}");
    expect((await failure(uploadVideo(options()))).code).toBe("youtube-failed");
    fake.put = (res) => res.writeHead(200).end("not json");
    expect((await failure(uploadVideo(options()))).code).toBe("youtube-failed");
  });

  test("PUT が 2xx でなければ youtube-failed で状態コードを含む", async () => {
    fake.put = (res) => res.writeHead(503).end();
    const error = await failure(uploadVideo(options()));
    expect(error.code).toBe("youtube-failed");
    expect(error.message).toContain("503");
  });

  test("つながらないときは youtube-failed", async () => {
    const url = fake.url;
    await fake.close();
    const error = await failure(uploadVideo(options({ apiUrl: url })));
    expect(error.code).toBe("youtube-failed");
    fake = await startFakeYoutube();
  });

  test("誤りの文言にトークンが紛れても伏せる", async () => {
    fake.start = (res) =>
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: `bad ${TOKEN}` } }));
    const error = await failure(uploadVideo(options()));
    expect(error.code).toBe("youtube-failed");
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).toContain("400");
  });
});

describe("apiError", () => {
  test("403 でも reason が quotaExceeded でなければ youtube-failed", () => {
    const body = JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } });
    expect(apiError(403, body).code).toBe("youtube-failed");
  });

  test("quotaExceeded でも 403 でなければ youtube-failed", () => {
    const body = JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } });
    expect(apiError(400, body).code).toBe("youtube-failed");
  });

  test("本文が JSON でなくても状態コードを含む youtube-failed", () => {
    const error = apiError(500, "<html>");
    expect(error.code).toBe("youtube-failed");
    expect(error.message).toContain("500");
  });
});
