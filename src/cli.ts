#!/usr/bin/env node
import { processIo } from "./io.js";
import { run } from "./main.js";
import { isStopExitCode } from "./stop.js";

const code = await run(process.argv.slice(2), processIo());
process.exitCode = code;
// シグナルで止められたときは、応答を待たずにやめたエンジンへの要求や再試行の待ちがプロセスを生かし続けないよう、ここで終わる。
// 後始末（一時フォルダ・書きかけのファイル・ffmpeg の子プロセス）は run の中で済んでいる。
if (isStopExitCode(code)) process.exit(code);
