import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { confirm } from "../confirm.js";
import { CliError, ExitCode } from "../errors.js";
import { LOCAL_URL_PREFIX } from "../fetch/local.js";
import { loadScript } from "../script.js";
import { resolveTarget } from "../target.js";
import { clientPath, hasClient, validAccessToken } from "../upload/auth.js";
import { DESCRIPTION_TRUNCATED_MESSAGE, TITLE_TRUNCATED_PREFIX, youtubeDescription, youtubeTitle } from "../upload/metadata.js";
import { formatDuration, mp4DurationSeconds } from "../upload/mp4.js";
import {
  fileSha256,
  previousUploadUrl,
  UPLOAD_RECORD_FILE,
  watchUrl,
  writeUploadRecord,
  type Privacy,
} from "../upload/record.js";
import { resolveYoutubeApiUrl, uploadVideo, YOUTUBE_API_URL_ENV } from "../upload/youtube.js";
import { DESCRIPTION_FILE } from "../video/description.js";
import { VIDEO_FILE } from "../video/assemble.js";
import type { Command } from "./types.js";
import { assertNoScriptErrors } from "./validate.js";

export const VIDEO_MISSING_MESSAGE = "render を先に実行してください";
export const VIDEO_OUTDATED_MESSAGE = "script.yaml が video.mp4 より新しいので、render をやり直してください";
export const SOURCE_LOCAL_MESSAGE =
  "資料を banger.page に公開してから、script.yaml の source.url を公開後の URL に直し、render をやり直してください";
export const UPLOAD_QUESTION = "手元で動画を確かめましたか? YouTube に上げてよいですか?";
export const REUPLOAD_QUESTION = "もう一度上げますか?";

export const uploadCommand: Command = {
  name: "upload",
  summary: "YouTube に上げる",
  usage: ["upload <target> [--privacy private|unlisted|public] [--yes] [--json]"],
  optionHelp: [
    "<target>                            作業フォルダか script.yaml のパス",
    "--privacy private|unlisted|public   公開範囲（既定 private）",
    "--yes                               確認を省く",
    `YouTube Data API の呼び出し先は環境変数 ${YOUTUBE_API_URL_ENV}（既定 https://www.googleapis.com）`,
  ],
  options: {
    privacy: { type: "string" },
    yes: { type: "boolean" },
  },
  choices: {
    privacy: ["private", "unlisted", "public"],
  },
  arity: { min: 1, max: 1 },
  async run({ positionals, values, out, io, json, yes }) {
    const privacy = (values.privacy as Privacy | undefined) ?? "private";
    const { scriptPath, workDir } = await resolveTarget(positionals[0] as string);
    const videoPath = join(workDir, VIDEO_FILE);
    const descriptionPath = join(workDir, DESCRIPTION_FILE);

    // 前提の確認（YouTube にアクセスしない）
    const video = await fileStat(videoPath);
    if (video === undefined || (await fileStat(descriptionPath)) === undefined) {
      throw new CliError("video-missing", VIDEO_MISSING_MESSAGE, ExitCode.failure);
    }
    const scriptStat = await stat(scriptPath);
    if (video.mtimeMs < scriptStat.mtimeMs) {
      throw new CliError("video-outdated", VIDEO_OUTDATED_MESSAGE, ExitCode.failure);
    }
    const { script } = assertNoScriptErrors(await loadScript(scriptPath), out);
    if (script.source.url.startsWith(LOCAL_URL_PREFIX)) {
      throw new CliError("source-local", SOURCE_LOCAL_MESSAGE, ExitCode.failure);
    }
    if (!(await hasClient(io.env))) {
      throw new CliError(
        "youtube-client-missing",
        `YouTube のクライアントの情報がありません。${clientPath(io.env)} に置いてください（作り方は README の使い方にあります）`,
        ExitCode.failure,
      );
    }

    // 確認
    const sha256 = await fileSha256(videoPath);
    const recordPath = join(workDir, UPLOAD_RECORD_FILE);
    const previousUrl = await previousUploadUrl(recordPath, sha256);
    if (previousUrl !== undefined) out.warn(`前に上げた動画があります: ${previousUrl}`);
    const duration = await mp4DurationSeconds(videoPath);
    out.info(
      [
        `動画: ${videoPath}`,
        `長さ: ${duration === undefined ? "不明" : formatDuration(duration)}`,
        `題名: ${script.source.title}`,
        `公開範囲: ${privacy}`,
      ].join("\n"),
    );
    await confirm(previousUrl === undefined ? UPLOAD_QUESTION : REUPLOAD_QUESTION, { io, json, yes });

    // 認可
    const accessToken = await validAccessToken(io.env);
    if (accessToken === undefined) {
      if (json || !io.stdinIsTTY) {
        throw new CliError(
          "authorization-required",
          `端末で banger2movie upload ${workDir} を --json なしで実行して認可してください`,
          ExitCode.needsHuman,
        );
      }
      throw new CliError("not-implemented", "YouTube の認可はまだ実装されていません", ExitCode.failure);
    }

    // アップロード
    const title = youtubeTitle(script.source.title);
    if (title.truncated) out.warn(`${TITLE_TRUNCATED_PREFIX}${title.title}`);
    const description = youtubeDescription(await readFile(descriptionPath, "utf8"));
    if (description.truncated) out.warn(DESCRIPTION_TRUNCATED_MESSAGE);
    out.info("YouTube に上げています");
    const videoId = await uploadVideo({
      apiUrl: resolveYoutubeApiUrl(io.env),
      accessToken,
      videoPath,
      metadata: { title: title.title, description: description.description, privacy },
    });

    // 記録
    const url = watchUrl(videoId);
    await writeUploadRecord(recordPath, { videoId, url, privacy, uploadedAt: new Date().toISOString(), sha256 });
    out.info(`上げました: ${url}`);
    return { videoId, url, privacy };
  },
};

/** ファイルなら stat を返す。ない・ファイルでないときは undefined。 */
async function fileStat(path: string) {
  try {
    const stats = await stat(path);
    return stats.isFile() ? stats : undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}
