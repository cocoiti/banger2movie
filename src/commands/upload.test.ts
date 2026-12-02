import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Io } from "../io.js";
import { run } from "../main.js";
import { pkceChallenge } from "../upload/oauth.js";
import { fileSha256 } from "../upload/record.js";
import { authUrlFrom, FAKE_ACCESS_TOKEN, FAKE_REFRESH_TOKEN, jsonResponse, startFakeOauth, type FakeOauth } from "../upload/test-oauth.js";
import { FAKE_VIDEO_ID, makeMp4, quotaExceeded, startedMetadata, startFakeYoutube, type FakeYoutube } from "../upload/test-youtube.js";

const TOKEN = "test-access-token-not-real";
const REFRESH = "test-refresh-token-not-real";
const SECRET = "test-client-secret-not-real";
const WATCH_URL = `https://www.youtube.com/watch?v=${FAKE_VIDEO_ID}`;

let home: string;
let dir: string;
let fake: FakeYoutube;
let oauth: FakeOauth;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "banger2movie-upload-"));
  dir = join(home, "work");
  await mkdir(dir);
  fake = await startFakeYoutube();
  oauth = await startFakeOauth();
});

afterEach(async () => {
  await fake.close();
  await oauth.close();
  await rm(home, { recursive: true, force: true });
});

const configDir = () => join(home, "xdg", "banger2movie");

async function exec(argv: string[], options: { tty?: boolean; input?: string; onStderr?: (stderr: string) => void } = {}) {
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
      options.onStderr?.(stderr);
    },
    stdin,
    stdinIsTTY: options.tty ?? false,
    env: {
      HOME: home,
      XDG_CONFIG_HOME: join(home, "xdg"),
      PATH: "/nonexistent",
      BANGER2MOVIE_YOUTUBE_API_URL: fake.url,
      BANGER2MOVIE_GOOGLE_OAUTH_URL: oauth.url,
      BANGER2MOVIE_NO_BROWSER: "1",
    },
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

const INSTALLED = {
  client_id: "test-client-id-not-real",
  client_secret: SECRET,
  auth_uri: "http://127.0.0.1:1/auth",
  token_uri: "http://127.0.0.1:1/token",
};

async function prepareClient(installed: Record<string, unknown> = INSTALLED): Promise<void> {
  await mkdir(configDir(), { recursive: true });
  await writeFile(join(configDir(), "youtube-client.json"), JSON.stringify({ installed }));
}

const tokenFile = () => join(configDir(), "youtube-token.json");

async function prepareToken(expiresAt = new Date(Date.now() + 3600_000).toISOString(), refreshToken: string | null = REFRESH): Promise<void> {
  await mkdir(configDir(), { recursive: true });
  const refresh = refreshToken === null ? {} : { refresh_token: refreshToken };
  await writeFile(tokenFile(), JSON.stringify({ access_token: TOKEN, ...refresh, expires_at: expiresAt, scope: "x" }));
}

const PAST = () => new Date(Date.now() - 1000).toISOString();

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

  test("クライアントの情報に client_secret がなければ、有効なトークンがあっても youtube-client-invalid で 1、要求しない", async () => {
    await prepareWork();
    await prepareToken();
    await prepareClient({ ...INSTALLED, client_secret: undefined });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    const { error } = result.json();
    expect(error.code).toBe("youtube-client-invalid");
    expect(error.message).toContain("client_secret");
    expect(fake.requests).toHaveLength(0);
    expect(oauth.requests).toHaveLength(0);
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
    ["期限が切れて refresh_token がない", new Date(Date.now() - 1000).toISOString()],
  ])("%s とき --json --yes なら authorization-required で 3、要求しない", async (_name, expiresAt) => {
    await prepareWork();
    await prepareClient();
    if (expiresAt !== undefined) await prepareToken(expiresAt, null);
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
    expect(oauth.requests).toHaveLength(0);
  });

  test("期限が切れて refresh_token があれば更新して保存し直し、新しい access_token で上げる（refresh_token は前のまま、0600 になる）", async () => {
    await prepareWork();
    await prepareClient();
    await prepareToken(PAST());
    await chmod(tokenFile(), 0o644);
    const before = Date.now();
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code, result.stdout).toBe(0);
    expect(oauth.requests.map((form) => Object.fromEntries(form))).toEqual([
      { grant_type: "refresh_token", refresh_token: REFRESH, client_id: INSTALLED.client_id, client_secret: SECRET },
    ]);
    const saved = JSON.parse(await readFile(tokenFile(), "utf8"));
    expect(saved).toEqual({ access_token: FAKE_ACCESS_TOKEN, refresh_token: REFRESH, expires_at: expect.any(String), scope: "x" });
    expect(Date.parse(saved.expires_at)).toBeGreaterThan(before);
    expect((await stat(tokenFile())).mode & 0o777).toBe(0o600);
    expect(fake.requests.map((request) => request.headers.authorization)).toEqual([
      `Bearer ${FAKE_ACCESS_TOKEN}`,
      `Bearer ${FAKE_ACCESS_TOKEN}`,
    ]);
    for (const secret of [FAKE_ACCESS_TOKEN, REFRESH, SECRET]) expect(`${result.stdout}${result.stderr}`).not.toContain(secret);
  });

  test("更新の応答に refresh_token と scope があれば替える", async () => {
    await prepareWork();
    await prepareClient();
    await prepareToken(PAST());
    oauth.token = (res) => jsonResponse(res, 200, { access_token: "n", expires_in: 60, refresh_token: "r2", scope: "s2" });
    expect((await exec(["upload", dir, "--yes", "--json"])).code).toBe(0);
    expect(JSON.parse(await readFile(tokenFile(), "utf8"))).toMatchObject({ access_token: "n", refresh_token: "r2", scope: "s2" });
  });

  test("更新が invalid_grant なら、--json では authorization-required で 3、YouTube に要求せずトークンのファイルはそのまま", async () => {
    await prepareWork();
    await prepareClient();
    await prepareToken(PAST());
    const before = await readFile(tokenFile(), "utf8");
    oauth.token = (res) => jsonResponse(res, 400, { error: "invalid_grant" });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(3);
    expect(result.json().error.code).toBe("authorization-required");
    expect(oauth.requests).toHaveLength(1);
    expect(fake.requests).toHaveLength(0);
    expect(await readFile(tokenFile(), "utf8")).toBe(before);
  });

  test("更新がそのほかの理由で失敗したら authorization-failed で 1、状態コードを含め、トークンのファイルは変えない", async () => {
    await prepareWork();
    await prepareClient();
    await prepareToken(PAST());
    const before = await readFile(tokenFile(), "utf8");
    oauth.token = (res) => jsonResponse(res, 503, { error: "temporarily_unavailable" });
    const result = await exec(["upload", dir, "--yes", "--json"]);
    expect(result.code).toBe(1);
    expect(result.json().error.code).toBe("authorization-failed");
    expect(result.json().error.message).toContain("503");
    expect(fake.requests).toHaveLength(0);
    expect(await readFile(tokenFile(), "utf8")).toBe(before);
  });

  /** 端末から認可の流れに入り、標準エラーに出た認可の URL の redirect_uri に `params(state)` を送る。 */
  function authorizeInTerminal(params: (state: string) => Record<string, string>) {
    let sent = false;
    let authUrl: URL | undefined;
    const run = exec(["upload", dir, "--yes"], {
      tty: true,
      onStderr: (stderr) => {
        const url = authUrlFrom(stderr);
        if (sent || url === undefined) return;
        sent = true;
        authUrl = url;
        const target = new URL(url.searchParams.get("redirect_uri") ?? "");
        for (const [key, value] of Object.entries(params(url.searchParams.get("state") ?? ""))) target.searchParams.set(key, value);
        void fetch(target);
      },
    });
    return run.then((result) => ({ ...result, authUrl }));
  }

  test("トークンがなく端末なら、認可の URL を出し、届いた code を交換して保存し、同じ実行で上げる", async () => {
    await prepareWork();
    await prepareClient();
    const result = await authorizeInTerminal((state) => ({ state, code: "test-code-not-real" }));
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain("ブラウザで次の URL を開いて認可してください（5 分待ちます）:\n");
    const authUrl = result.authUrl as URL;
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${oauth.url}/o/oauth2/v2/auth`);
    expect(authUrl.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/youtube.upload");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("client_id")).toBe(INSTALLED.client_id);
    expect(oauth.requests).toHaveLength(1);
    const form = oauth.requests[0] as URLSearchParams;
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("test-code-not-real");
    expect(pkceChallenge(form.get("code_verifier") ?? "")).toBe(authUrl.searchParams.get("code_challenge"));
    expect(JSON.parse(await readFile(tokenFile(), "utf8"))).toEqual({
      access_token: FAKE_ACCESS_TOKEN,
      refresh_token: FAKE_REFRESH_TOKEN,
      expires_at: expect.any(String),
      scope: "https://www.googleapis.com/auth/youtube.upload",
    });
    expect((await stat(tokenFile())).mode & 0o777).toBe(0o600);
    expect(startedMetadata(fake)).toHaveLength(1);
    expect(fake.requests[0]?.headers.authorization).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`);
    for (const secret of [FAKE_ACCESS_TOKEN, FAKE_REFRESH_TOKEN, SECRET, "test-code-not-real", form.get("code_verifier") ?? ""]) {
      expect(`${result.stdout}${result.stderr}`).not.toContain(secret);
    }
  });

  test("更新が invalid_grant でも端末なら認可の流れに入る", async () => {
    await prepareWork();
    await prepareClient();
    await prepareToken(PAST());
    oauth.token = (res, form) =>
      form.get("grant_type") === "refresh_token"
        ? jsonResponse(res, 400, { error: "invalid_grant" })
        : jsonResponse(res, 200, { access_token: FAKE_ACCESS_TOKEN, expires_in: 60 });
    const result = await authorizeInTerminal((state) => ({ state, code: "c" }));
    expect(result.code, result.stderr).toBe(0);
    expect(oauth.requests.map((form) => form.get("grant_type"))).toEqual(["refresh_token", "authorization_code"]);
    expect(startedMetadata(fake)).toHaveLength(1);
  });

  test("違う state が届いたら、交換も YouTube への要求もせず 1 で、トークンを作らない", async () => {
    await prepareWork();
    await prepareClient();
    const result = await authorizeInTerminal(() => ({ state: "other-state", code: "c" }));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("認可の応答の state が一致しません");
    expect(oauth.requests).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
    expect(await readdir(configDir())).not.toContain("youtube-token.json");
  });

  test("交換が失敗したら authorization-failed で 1、トークンを作らない", async () => {
    await prepareWork();
    await prepareClient();
    oauth.token = (res) => jsonResponse(res, 400, { error: "invalid_request" });
    const result = await authorizeInTerminal((state) => ({ state, code: "c" }));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("400");
    expect(fake.requests).toHaveLength(0);
    expect(await readdir(configDir())).not.toContain("youtube-token.json");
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
