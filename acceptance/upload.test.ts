import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, realpath, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { parseSingleJson, repoRoot, Sandbox } from "./helpers/cli.js";
import { invalidGrant, ISSUED_ACCESS, ISSUED_REFRESH, startFakeOAuth, type FakeOAuth } from "./helpers/oauth.js";
import { SOURCE, writeWork } from "./helpers/work.js";
import { quotaExceeded, serverError, startFakeYoutube, VIDEO_ID, writeMp4, type FakeYoutube } from "./helpers/youtube.js";

vi.setConfig({ testTimeout: 30_000 });

let sandbox: Sandbox;
let work: string;
let youtube: FakeYoutube;
let oauth: FakeOAuth;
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
  oauth = await startFakeOAuth();
});

afterEach(async () => {
  await youtube.close();
  await oauth.close();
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

async function writeClient(omit?: string): Promise<void> {
  const dir = join(sandbox.configHome, "banger2movie");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "youtube-client.json"),
    JSON.stringify({
      installed: omitKey({ client_id: "acceptance-client.apps.example", client_secret: CLIENT_SECRET, auth_uri: "http://127.0.0.1:1/auth", token_uri: "http://127.0.0.1:1/token", redirect_uris: ["http://localhost"] }, omit),
    }),
  );
}

function omitKey(object: Record<string, unknown>, key?: string): Record<string, unknown> {
  const copy = { ...object };
  if (key !== undefined) delete copy[key];
  return copy;
}

const tokenPath = () => join(sandbox.configHome, "banger2movie", "youtube-token.json");

/** 期限が過去で refresh_token を持つトークンを書く。 */
async function writeExpiredToken(mode = 0o600): Promise<void> {
  await writeToken({ access_token: "ya29.expired-access-token", expires_at: new Date(Date.now() - 3600_000).toISOString() });
  await chmod(tokenPath(), mode);
}

async function writeToken(override: Record<string, unknown> = {}): Promise<void> {
  const dir = join(sandbox.configHome, "banger2movie");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "youtube-token.json"),
    JSON.stringify({
      access_token: ACCESS_TOKEN,
      refresh_token: REFRESH_TOKEN,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scope: "https://www.googleapis.com/auth/youtube.upload",
      ...override,
    }),
    { mode: 0o600 },
  );
}

async function ready(options: Parameters<typeof prepare>[0] = {}): Promise<void> {
  await prepare(options);
  await writeClient();
  await writeToken();
}

function env(extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    BANGER2MOVIE_YOUTUBE_API_URL: youtube.url,
    // 実際の Google に出ないよう、模した OAuth に向ける。ブラウザも開かない。
    BANGER2MOVIE_GOOGLE_OAUTH_URL: oauth.url,
    BANGER2MOVIE_NO_BROWSER: "1",
    ...extra,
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
    expect(oauth.requests).toHaveLength(0);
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

interface Authorized {
  result: Awaited<ReturnType<Sandbox["runInTerminal"]>>;
  authUrl: URL | undefined;
  /** 受け口に送った要求の応答の状態コード。 */
  callbackStatus: number | undefined;
}

const AUTH_CODE = "acceptance-auth-code-4/0AbCd";

/** 端末から --yes で upload し、標準エラーに出た認可の URL の redirect_uri に結果を送る。 */
async function authorizeInTerminal(options: { state?: (state: string) => string; extraEnv?: Record<string, string> } = {}): Promise<Authorized> {
  let authUrl: URL | undefined;
  let callback: Promise<number | undefined> = Promise.resolve(undefined);
  const result = await sandbox.runInTerminal(["upload", work, "--yes"], {
    env: env(options.extraEnv),
    onOutput: (output) => {
      if (authUrl !== undefined) return;
      const found = /認可してください[^\n]*\n(https?:\/\/\S+)\n/.exec(output);
      if (found?.[1] === undefined) return;
      const url = new URL(found[1]);
      authUrl = url;
      const target = new URL(url.searchParams.get("redirect_uri") ?? "");
      const state = url.searchParams.get("state") ?? "";
      target.searchParams.set("state", options.state?.(state) ?? state);
      target.searchParams.set("code", AUTH_CODE);
      callback = fetch(target).then(
        async (res) => {
          await res.text();
          return res.status;
        },
        () => undefined,
      );
    },
  });
  return { result, authUrl, callbackStatus: await callback };
}

describe("認可の流れ", () => {
  async function prepared(): Promise<void> {
    await prepare();
    await writeClient();
  }

  test("UPLOAD-019: トークンがなく端末から --yes で、認可の URL に state と code を送ると、交換の要求が1回届き、動画が1本上がり、0 で、トークンが4つのキーを持つ", async () => {
    await prepared();
    const { result, authUrl } = await authorizeInTerminal();
    expect(authUrl, result.stderr).toBeDefined();
    expect(result.code, result.stderr).toBe(0);
    const exchanges = oauth.grants("authorization_code");
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0]?.params.get("code")).toBe(AUTH_CODE);
    expect(youtube.started()).toHaveLength(1);
    expect(youtube.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    const token = JSON.parse(await readFile(tokenPath(), "utf8")) as Record<string, unknown>;
    for (const key of ["access_token", "refresh_token", "expires_at", "scope"]) expect(token, key).toHaveProperty(key);
    expect(token.access_token).toBe(ISSUED_ACCESS);
    expect(token.refresh_token).toBe(ISSUED_REFRESH);
  });

  test("UPLOAD-008: 認可で得たトークンが youtube-token.json に 0600 の権限で保存される", async () => {
    await prepared();
    const { result } = await authorizeInTerminal();
    expect(result.code, result.stderr).toBe(0);
    expect((await stat(tokenPath())).mode & 0o777).toBe(0o600);
  });

  test("UPLOAD-026: 認可の URL の scope・code_challenge_method・redirect_uri・state・code_challenge と、交換の code_verifier の S256 が一致する", async () => {
    await prepared();
    const { result, authUrl } = await authorizeInTerminal();
    expect(result.code, result.stderr).toBe(0);
    const query = authUrl?.searchParams;
    expect(query?.get("scope")).toBe("https://www.googleapis.com/auth/youtube.upload");
    expect(query?.get("code_challenge_method")).toBe("S256");
    expect(query?.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(query?.get("state") ?? "").not.toBe("");
    const challenge = query?.get("code_challenge") ?? "";
    expect(challenge).not.toBe("");
    const verifier = oauth.grants("authorization_code")[0]?.params.get("code_verifier") ?? "";
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(challenge);
  });

  test("UPLOAD-022: 違う state を送ると、要求が届かず 1 で、state が一致しない旨が出て、youtube-token.json ができない", async () => {
    await prepared();
    const { result, authUrl } = await authorizeInTerminal({ state: (state) => `${state}-different` });
    expect(authUrl, result.stderr).toBeDefined();
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("認可の応答の state が一致しません");
    expect(oauth.requests).toHaveLength(0);
    expect(youtube.requests).toHaveLength(0);
    expect(await exists(tokenPath())).toBe(false);
  });

  test("OPS-008: BANGER2MOVIE_NO_BROWSER=1 でトークンがなく端末から upload --yes のとき、open・xdg-open が呼ばれず、標準エラーに認可の URL が出る", async () => {
    await prepared();
    const bin = join(sandbox.root, "fake-bin");
    const log = join(sandbox.root, "browser-calls.log");
    await mkdir(bin, { recursive: true });
    for (const name of ["open", "xdg-open"]) {
      await writeFile(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\n`, { mode: 0o755 });
    }
    const { result, authUrl } = await authorizeInTerminal({ extraEnv: { PATH: `${bin}:${process.env.PATH ?? ""}`, BANGER2MOVIE_NO_BROWSER: "1" } });
    expect(result.code, result.stderr).toBe(0);
    expect(authUrl?.href.startsWith(`${oauth.url}/o/oauth2/v2/auth?`)).toBe(true);
    expect(result.stderr).toContain(authUrl?.href ?? "<none>");
    expect(await exists(log)).toBe(false);
  });
});

describe("トークンの更新", () => {
  test("UPLOAD-020: 期限切れで refresh_token を持つトークンは、更新の要求が1回届き、access_token と expires_at が新しくなり、refresh_token は前のまま、新しい access_token で上がり、0 になる", async () => {
    await ready();
    await writeExpiredToken();
    const before = Date.now();
    const result = await upload(["--json", "--yes"]);
    expect(result.code, result.stderr).toBe(0);
    const refreshes = oauth.grants("refresh_token");
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]?.params.get("refresh_token")).toBe(REFRESH_TOKEN);
    expect(oauth.requests).toHaveLength(1);
    const token = JSON.parse(await readFile(tokenPath(), "utf8")) as Record<string, string>;
    expect(token.access_token).toBe(ISSUED_ACCESS);
    expect(Date.parse(token.expires_at ?? "")).toBeGreaterThan(before);
    expect(token.refresh_token).toBe(REFRESH_TOKEN);
    expect(youtube.started()).toHaveLength(1);
    expect(youtube.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    for (const r of youtube.requests) expect(r.headers.authorization ?? "", r.method).toBe(`Bearer ${ISSUED_ACCESS}`);
  });

  test("UPLOAD-021: 更新が invalid_grant で拒否されると、--json --yes で要求が届かず、3 で authorization-required になる", async () => {
    await ready();
    await writeExpiredToken();
    oauth.respond = invalidGrant;
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(3);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("authorization-required");
    expect(youtube.requests).toHaveLength(0);
  });

  test("UPLOAD-024: 権限 0644 の期限切れトークンを更新すると、youtube-token.json の権限が 0600 になる", async () => {
    await ready();
    await writeExpiredToken(0o644);
    expect((await stat(tokenPath())).mode & 0o777).toBe(0o644);
    const result = await upload(["--json", "--yes"]);
    expect(result.code, result.stderr).toBe(0);
    expect((await stat(tokenPath())).mode & 0o777).toBe(0o600);
  });

  test("UPLOAD-025: installed に client_secret がないと、有効なトークンがあっても要求が届かず、1 で youtube-client-invalid になる", async () => {
    await prepare();
    await writeClient("client_secret");
    await writeToken();
    const result = await upload(["--json", "--yes"]);
    expect(result.code).toBe(1);
    expect((parseSingleJson(result.stdout) as unknown as Err).error.code).toBe("youtube-client-invalid");
    expect(youtube.requests).toHaveLength(0);
    expect(oauth.requests).toHaveLength(0);
  });
});

describe("秘密を出さない", () => {
  test("UPLOAD-023: 認可と更新の実行の標準出力・標準エラーに、トークン・client_secret・code がない", async () => {
    await prepare();
    await writeClient();
    const authorized = await authorizeInTerminal();
    expect(authorized.result.code, authorized.result.stderr).toBe(0);
    const refreshed = await (async () => {
      await writeExpiredToken();
      return upload(["--json", "--yes"]);
    })();
    expect(refreshed.code, refreshed.stderr).toBe(0);
    for (const output of [authorized.result.stdout, authorized.result.stderr, refreshed.stdout, refreshed.stderr]) {
      for (const secret of [ISSUED_ACCESS, ISSUED_REFRESH, REFRESH_TOKEN, CLIENT_SECRET, AUTH_CODE]) expect(output).not.toContain(secret);
    }
  });
});

describe("README", () => {
  async function readme(): Promise<string> {
    return readFile(join(repoRoot, "README.md"), "utf8");
  }

  test("UPLOAD-011: クライアントの情報の作り方・API の割り当て・審査前のプロジェクトの動画が非公開に固定されることが書かれている", async () => {
    const text = await readme();
    expect(text).toContain("youtube-client.json");
    expect(text).toMatch(/OAuth client/i);
    expect(text).toMatch(/quota/i);
    expect(text).toContain("youtube-quota-exceeded");
    expect(text).toMatch(/audit[^\n]*locked to private|locked to private[^\n]*audit/i);
  });

  test("UPLOAD-027: Google Cloud のプロジェクト・YouTube Data API v3・デスクトップのアプリのクライアントの JSON・手元の資料は source.url を直して render をやり直すことが書かれている", async () => {
    const text = await readme();
    expect(text).toMatch(/Create a project in the \[Google Cloud/);
    expect(text).toMatch(/enable the \*\*YouTube Data API v3\*\*/);
    expect(text).toMatch(/Desktop app/);
    expect(text).toMatch(/save it[^\n]*youtube-client\.json/);
    expect(text).toMatch(/local:[^\n]*source\.url[^\n]*render/);
  });
});
