import { readFile, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Alias, type Document } from "yaml";

/**
 * 中間ファイル script.yaml の読み込みと検証（docs/spec/script.md）。
 * validate のほか、render も前提の検証としてこれを使う。
 */

/** 1つの誤り。`path` はルートからの場所（例 `slides[2].pause`、ファイル全体は `$`）。 */
export interface ScriptError {
  path: string;
  message: string;
}

export interface Slide {
  /** 書かれたままのパス（script.yaml からの相対）。 */
  image: string;
  /** `image` を作業フォルダから解決した絶対パス。 */
  imagePath: string;
  text: string;
  notes: string;
  narration: string;
  pause: number;
  skip: boolean;
}

/** 既定値を埋めた台本。 */
export interface Script {
  version: 1;
  source: {
    url: string;
    user: string;
    slug: string;
    version: number;
    title: string;
    author: string;
    lang: string;
    /** 手元の資料なら true（docs/spec/fetch.md の「手元の資料」）。 */
    local: boolean;
  };
  video: { width: number; height: number; fps: number };
  voice: Voice;
  slides: Slide[];
}

/** VOICEVOX の声の設定（既定値を埋めたもの）。 */
export interface VoicevoxVoice {
  engine: "voicevox";
  speaker: string;
  style: string;
  speed: number;
}

/** Gemini の声の設定（既定値を埋めたもの）。 */
export interface GeminiVoice {
  engine: "gemini";
  /** 声の名前。 */
  speaker: string;
  speed: number;
  /** 話し方の指示。空文字なら指示なし（空白だけのものも空文字にそろえる）。 */
  instruction: string;
  /** `voice.model`。省いたときは undefined（設定と既定で埋めるのは docs/spec/tts.md の「モデル」）。 */
  model: string | undefined;
}

/** Irodori-TTS の声の設定（既定値を埋めたもの）。話者の名前はなく、声は説明の文で決める。 */
export interface IrodoriVoice {
  engine: "irodori";
  speed: number;
  /** `voice.model`。省いたときは undefined（既定で埋めるのは docs/spec/tts.md の「Irodori-TTS」の「モデル」）。 */
  model: string | undefined;
  /** 声の説明。書かれたままの文字列（省いたときは既定の文）。参照音声があるときは空文字（声の説明なし）。 */
  voiceCaption: string;
  /** 話し方。書かれたままの文字列（省いたときは既定の文）。空文字なら話し方なし（空白だけのものも空文字にそろえる）。 */
  styleCaption: string;
  /** 参照音声（`voice.reference`）。省いたときは undefined（参照音声を使わない）。 */
  reference: VoiceReference | undefined;
  /** シード（`voice.seed`）。省いたときは既定の `42`。すべてのスライドの合成に同じ値を送る（docs/spec/tts.md の「声のそろい方」）。 */
  seed: number;
  /**
   * 基準のスライド（`skip` でない最初のスライド）の音声を、残りのスライドの声の手本にするか（`voice.firstSlideAsReference`）。
   * 省いたときの値は `defaultFirstSlideAsReference` が決める。`true` のとき `reference` は undefined（docs/spec/tts.md の「1 枚目の音声を参照音声にする」）。
   */
  firstSlideAsReference: boolean;
}

/** 参照音声のファイルの場所（docs/spec/tts.md の「参照音声」）。 */
export interface VoiceReference {
  /** 書かれたままのパス（script.yaml からの相対）。 */
  path: string;
  /** `path` を作業フォルダから解決した絶対パス。 */
  absolutePath: string;
}

/** 声の設定。`engine` で形が決まる。 */
export type Voice = VoicevoxVoice | GeminiVoice | IrodoriVoice;

export interface ScriptValidation {
  /** 誤りの一覧。空なら誤りはない。 */
  errors: ScriptError[];
  /** 未記入のスライドの番号（1から。`skip: true` のものを除く）。 */
  missingNarration: number[];
  /** 既定値を埋めた台本。誤りがあるときは undefined。 */
  script: Script | undefined;
}

/** 使える読み上げのエンジン（docs/spec/tts.md の「用語」）。 */
export const TTS_ENGINES = ["voicevox", "gemini", "irodori"] as const;
export type TtsEngineName = (typeof TTS_ENGINES)[number];

export function isTtsEngineName(name: string): name is TtsEngineName {
  return (TTS_ENGINES as readonly string[]).includes(name);
}

/** `voice.instruction`・`voice.voiceCaption`・`voice.styleCaption` の長さの上限（コードポイントで数える）。 */
export const VOICE_TEXT_MAX_LENGTH = 500;

/** `voice.reference` に使える拡張子（小文字）。大文字と小文字は区別しない。 */
export const VOICE_REFERENCE_EXTENSIONS = [".wav", ".flac", ".mp3", ".m4a", ".ogg", ".opus", ".aac", ".webm"] as const;
/** `voice.reference` のファイルの大きさの上限（20MB）。 */
export const VOICE_REFERENCE_MAX_BYTES = 20 * 1024 * 1024;
/** `voice.seed` の上限（符号付き 32 bit の整数の最大）。下限は 0。 */
export const VOICE_SEED_MAX = 2_147_483_647;

const OUTSIDE_WORK_DIR = "script.yaml のあるフォルダの中の相対パスにしてください";

export const DEFAULTS = {
  lang: "ja",
  video: { width: 1920, height: 1080, fps: 30 },
  voice: { engine: "voicevox", speaker: "ずんだもん", style: "ノーマル", speed: 1.0 },
  geminiVoice: { engine: "gemini", speaker: "Kore", speed: 1.0 },
  irodoriVoice: { engine: "irodori", speed: 1.0, voiceCaption: "落ち着いた、聞き取りやすい女性の声", styleCaption: "穏やかに、はっきりと話す", seed: 42 },
  pause: 0.5,
  skip: false,
  local: false,
} as const;

const ROOT_KEYS = ["version", "source", "video", "voice", "slides"];
const SOURCE_KEYS = ["url", "user", "slug", "version", "title", "author", "lang", "local"];
const VIDEO_KEYS = ["width", "height", "fps"];
/** 項目ごとの、書けるエンジン（docs/spec/script.md の「項目の決まり」の表）。`engine`・`speed` はどのエンジンでも書ける。 */
const VOICE_KEY_ENGINES = {
  speaker: ["voicevox", "gemini"],
  style: ["voicevox"],
  instruction: ["gemini"],
  model: ["gemini", "irodori"],
  voiceCaption: ["irodori"],
  styleCaption: ["irodori"],
  reference: ["irodori"],
  seed: ["irodori"],
  firstSlideAsReference: ["irodori"],
} as const satisfies Record<string, readonly TtsEngineName[]>;
const VOICE_KEYS = ["engine", "speed", ...Object.keys(VOICE_KEY_ENGINES)];
const SLIDE_KEYS = ["image", "text", "notes", "narration", "pause", "skip"];

const ROOT = "$";

/** script.yaml を読んで検証する。 */
export async function loadScript(scriptPath: string): Promise<ScriptValidation> {
  const text = await readFile(scriptPath, "utf8");
  return validateScript(text, dirname(resolve(scriptPath)));
}

/**
 * script.yaml の中身を検証する。誤りはすべてまとめて返す。
 * @param text script.yaml の中身
 * @param workDir script.yaml のあるフォルダ（`slides[].image`・`voice.reference` の解決に使う）
 */
export async function validateScript(text: string, workDir: string): Promise<ScriptValidation> {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { uniqueKeys: false, lineCounter });
  const syntax = syntaxError(doc, lineCounter);
  if (syntax !== undefined) return { errors: [syntax], missingNarration: [], script: undefined };

  let data: unknown;
  try {
    data = doc.toJS();
  } catch (error) {
    // 解決できない別名など、構文の検査では見つからなかった読めなさ。
    const reason = error instanceof Error ? error.message : String(error);
    return { errors: [{ path: ROOT, message: `1 行目: ${reason}` }], missingNarration: [], script: undefined };
  }
  if (!isPlainObject(data)) {
    return {
      errors: [{ path: ROOT, message: "script.yaml の最上位は連想配列にしてください" }],
      missingNarration: [],
      script: undefined,
    };
  }

  const checker = new Checker();
  collectDuplicateKeys(doc.contents, "", checker);
  const script = await checkRoot(data, workDir, checker);
  return {
    errors: checker.errors,
    missingNarration: missingNarration(data),
    script: checker.errors.length === 0 ? script : undefined,
  };
}

/** YAML として読めないときの誤り（最初の1件）。 */
function syntaxError(doc: Document, lineCounter: LineCounter): ScriptError | undefined {
  const first = doc.errors[0];
  if (first !== undefined) {
    const line = first.linePos?.[0].line ?? lineCounter.linePos(first.pos[0]).line;
    const reason = (first.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:?$/, "");
    return { path: ROOT, message: `${line} 行目: ${reason}` };
  }
  const alias = findUnresolvedAlias(doc, doc.contents);
  if (alias !== undefined) {
    const line = alias.range !== undefined && alias.range !== null ? lineCounter.linePos(alias.range[0]).line : 1;
    return { path: ROOT, message: `${line} 行目: 別名 *${alias.source} の錨（&${alias.source}）がありません` };
  }
  return undefined;
}

function findUnresolvedAlias(doc: Document, node: unknown): Alias | undefined {
  if (isAlias(node)) return node.resolve(doc) === undefined ? node : undefined;
  if (isMap(node)) {
    for (const pair of node.items) {
      const found = findUnresolvedAlias(doc, pair.key) ?? findUnresolvedAlias(doc, pair.value);
      if (found !== undefined) return found;
    }
  } else if (isSeq(node)) {
    for (const item of node.items) {
      const found = findUnresolvedAlias(doc, item);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/** 同じ連想配列の中で重なるキーを、2つ目以降の場所で誤りにする。 */
function collectDuplicateKeys(node: unknown, path: string, checker: Checker): void {
  if (isMap(node)) {
    const seen = new Set<string>();
    for (const pair of node.items) {
      const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
      const childPath = joinKey(path, key);
      if (seen.has(key)) checker.add(childPath, "項目が重なっています");
      seen.add(key);
      collectDuplicateKeys(pair.value, childPath, checker);
    }
  } else if (isSeq(node)) {
    node.items.forEach((item, index) => collectDuplicateKeys(item, `${path}[${index}]`, checker));
  }
}

class Checker {
  readonly errors: ScriptError[] = [];

  add(path: string, message: string): void {
    this.errors.push({ path, message });
  }

  /** 表にない項目を誤りにする。 */
  unknownKeys(value: Record<string, unknown>, path: string, allowed: readonly string[]): void {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.add(joinKey(path, key), "知らない項目です");
    }
  }

  /** 連想配列の項目を読む。必須でなければ省いたとき undefined。型が違えば誤りにして undefined。 */
  map(parent: Record<string, unknown>, key: string, path: string, required: boolean): Record<string, unknown> | undefined {
    const at = joinKey(path, key);
    if (!Object.hasOwn(parent, key)) {
      if (required) this.add(at, "必須の項目です");
      return undefined;
    }
    const value = parent[key];
    if (isPlainObject(value)) return value;
    this.add(at, `連想配列にしてください（${show(value)}）`);
    return undefined;
  }

  string(
    parent: Record<string, unknown>,
    key: string,
    path: string,
    options: { required?: boolean; nonEmpty?: boolean } = {},
  ): string | undefined {
    const at = joinKey(path, key);
    if (!Object.hasOwn(parent, key)) {
      if (options.required === true) this.add(at, "必須の項目です");
      return undefined;
    }
    const value = parent[key];
    if (typeof value !== "string") {
      this.add(at, `${options.nonEmpty === true ? "空でない" : ""}文字列にしてください（${show(value)}）`);
      return undefined;
    }
    if (options.nonEmpty === true && value.trim() === "") {
      this.add(at, `空でない文字列にしてください（${show(value)}）`);
      return undefined;
    }
    return value;
  }

  /**
   * 数の項目を読む。`range` は範囲の文言（例 `0 以上 10 以下の数`）と判定。
   */
  number(
    parent: Record<string, unknown>,
    key: string,
    path: string,
    range: { label: string; integer?: boolean; test: (value: number) => boolean },
    required = false,
  ): number | undefined {
    const at = joinKey(path, key);
    if (!Object.hasOwn(parent, key)) {
      if (required) this.add(at, "必須の項目です");
      return undefined;
    }
    const value = parent[key];
    if (typeof value !== "number") {
      this.add(at, `${range.integer === true ? "整数" : "数"}にしてください（${show(value)}）`);
      return undefined;
    }
    if (!Number.isFinite(value) || (range.integer === true && !Number.isInteger(value)) || !range.test(value)) {
      this.add(at, `${range.label}にしてください（${show(value)}）`);
      return undefined;
    }
    return value;
  }

  boolean(parent: Record<string, unknown>, key: string, path: string): boolean | undefined {
    if (!Object.hasOwn(parent, key)) return undefined;
    const value = parent[key];
    if (typeof value === "boolean") return value;
    this.add(joinKey(path, key), `true か false にしてください（${show(value)}）`);
    return undefined;
  }
}

async function checkRoot(data: Record<string, unknown>, workDir: string, c: Checker): Promise<Script> {
  c.unknownKeys(data, "", ROOT_KEYS);

  if (!Object.hasOwn(data, "version")) c.add("version", "必須の項目です");
  else if (data.version !== 1) c.add("version", `1 にしてください（${show(data.version)}）`);

  const source = checkSource(c.map(data, "source", "", true), c);
  const video = checkVideo(c.map(data, "video", "", false), c);
  const voice = await checkVoice(c.map(data, "voice", "", false), workDir, c);
  const slides = await checkSlides(data, workDir, c);
  return { version: 1, source, video, voice, slides };
}

function checkSource(source: Record<string, unknown> | undefined, c: Checker): Script["source"] {
  const s = source ?? {};
  const path = "source";
  if (source !== undefined) c.unknownKeys(source, path, SOURCE_KEYS);
  const required = { required: source !== undefined };
  const local = c.boolean(s, "local", path) ?? DEFAULTS.local;
  // 版は 1 以上。手元の資料（source.local が true）だけは版がないので 0 も認める。
  const versionRange = local
    ? { label: "0 以上の整数", integer: true, test: (v: number) => v >= 0 }
    : { label: "1 以上の整数（0 は source.local が true のときだけ）", integer: true, test: (v: number) => v >= 1 };
  return {
    url: c.string(s, "url", path, required) ?? "",
    user: c.string(s, "user", path, required) ?? "",
    slug: c.string(s, "slug", path, required) ?? "",
    version: c.number(s, "version", path, versionRange, source !== undefined) ?? 0,
    title: c.string(s, "title", path, required) ?? "",
    author: c.string(s, "author", path, required) ?? "",
    lang: c.string(s, "lang", path) ?? DEFAULTS.lang,
    local,
  };
}

function checkVideo(video: Record<string, unknown> | undefined, c: Checker): Script["video"] {
  const v = video ?? {};
  const path = "video";
  if (video !== undefined) c.unknownKeys(video, path, VIDEO_KEYS);
  const even = { label: "2 以上の偶数の整数", integer: true, test: (n: number) => n >= 2 && n % 2 === 0 };
  return {
    width: c.number(v, "width", path, even) ?? DEFAULTS.video.width,
    height: c.number(v, "height", path, even) ?? DEFAULTS.video.height,
    fps:
      c.number(v, "fps", path, { label: "1 以上 60 以下の整数", integer: true, test: (n) => n >= 1 && n <= 60 }) ??
      DEFAULTS.video.fps,
  };
}

async function checkVoice(voice: Record<string, unknown> | undefined, workDir: string, c: Checker): Promise<Script["voice"]> {
  const v = voice ?? {};
  const path = "voice";
  if (voice !== undefined) c.unknownKeys(voice, path, VOICE_KEYS);
  const written = c.string(v, "engine", path);
  let engine: TtsEngineName = DEFAULTS.voice.engine;
  let engineKnown = true;
  if (written !== undefined) {
    if (isTtsEngineName(written)) engine = written;
    else {
      c.add("voice.engine", `使えるエンジン: ${TTS_ENGINES.join(", ")}`);
      engineKnown = false;
    }
  } else if (Object.hasOwn(v, "engine")) {
    engineKnown = false;
  }
  // エンジンに合わない項目は誤りにして、中身は確かめない。エンジンが分からないときは、どの項目が合わないかも分からないので中身だけ確かめる。
  const allowed = (key: keyof typeof VOICE_KEY_ENGINES): boolean => {
    if (!engineKnown || (VOICE_KEY_ENGINES[key] as readonly TtsEngineName[]).includes(engine)) return true;
    if (Object.hasOwn(v, key)) c.add(`voice.${key}`, `${engine} では指定できません`);
    return false;
  };
  const speed =
    c.number(v, "speed", path, { label: "0.5 以上 2.0 以下の数", test: (n) => n >= 0.5 && n <= 2 }) ?? DEFAULTS.voice.speed;
  const speaker = allowed("speaker") ? c.string(v, "speaker", path, { nonEmpty: true }) : undefined;
  const style = allowed("style") ? c.string(v, "style", path, { nonEmpty: true }) : undefined;
  const instruction = allowed("instruction") ? (checkVoiceText(v, "instruction", c) ?? "") : "";
  const model = allowed("model") ? c.string(v, "model", path, { nonEmpty: true }) : undefined;
  const voiceCaption = allowed("voiceCaption") ? checkVoiceText(v, "voiceCaption", c) : undefined;
  const styleCaption = allowed("styleCaption") ? checkVoiceText(v, "styleCaption", c) : undefined;
  let reference: VoiceReference | undefined;
  const referenceWritten = Object.hasOwn(v, "reference");
  if (allowed("reference")) {
    reference = await checkReference(v, workDir, c);
    // 参照音声が声を決めるので、声の説明とは併せて書けない。参照音声そのものの誤りとは別に報告する。
    if (referenceWritten && Object.hasOwn(v, "voiceCaption")) c.add("voice.reference", "voice.voiceCaption と併せては指定できません");
  }
  // エンジンに合わないシードは、その誤りだけを報告し、型と範囲は確かめない。
  const seed = allowed("seed")
    ? c.number(v, "seed", path, { label: `0 以上 ${VOICE_SEED_MAX} 以下の整数`, integer: true, test: (n) => n >= 0 && n <= VOICE_SEED_MAX })
    : undefined;
  // エンジンに合わないときは、その誤りだけを報告し、型は確かめない。型の誤りのときは、参照音声と併せた誤りは報告しない。
  const firstSlideAsReference = allowed("firstSlideAsReference") ? c.boolean(v, "firstSlideAsReference", path) : undefined;
  // 声の手本が2つになるので、true を書いたときは参照音声と併せて書けない（false は使わないのと同じ、省いたときは参照音声を使うので、誤りにしない）。
  if (firstSlideAsReference === true && referenceWritten) c.add("voice.firstSlideAsReference", "voice.reference と併せては指定できません");
  switch (engine) {
    case "gemini":
      return { engine, speaker: speaker ?? DEFAULTS.geminiVoice.speaker, speed, instruction, model };
    case "irodori":
      return {
        engine,
        speed,
        model,
        // 参照音声を書いたときは、声の説明の既定を埋めない（声の説明なし）。
        voiceCaption: referenceWritten ? "" : (voiceCaption ?? DEFAULTS.irodoriVoice.voiceCaption),
        styleCaption: styleCaption ?? DEFAULTS.irodoriVoice.styleCaption,
        reference,
        seed: seed ?? DEFAULTS.irodoriVoice.seed,
        firstSlideAsReference: firstSlideAsReference ?? defaultFirstSlideAsReference(v),
      };
    case "voicevox":
      return { engine, speaker: speaker ?? DEFAULTS.voice.speaker, style: style ?? DEFAULTS.voice.style, speed };
  }
}

/**
 * `voice.firstSlideAsReference` を省いたときの値（docs/spec/script.md の「項目の決まり」）。
 * `voice` に `reference` のキーがなければ `true`、あれば `false`。キーがあるかで決め、`voice.reference` の値が誤りでも同じ。
 * `validate` と `render` はどちらも `validateScript` を通るので、既定はここだけで決まる。
 */
function defaultFirstSlideAsReference(voice: Record<string, unknown>): boolean {
  return !Object.hasOwn(voice, "reference");
}

/**
 * 長さに上限のある文の項目（`voice.instruction`・`voice.voiceCaption`・`voice.styleCaption`）を読む。書かれたままの文字列を返す。
 * 省いたときと誤りのときは undefined。空文字・空白だけは、声の説明では誤り（声が定まらない）、ほかは空文字にそろえる（指示なし・話し方なし）。
 */
function checkVoiceText(voice: Record<string, unknown>, key: "instruction" | "voiceCaption" | "styleCaption", c: Checker): string | undefined {
  const text = c.string(voice, key, "voice");
  if (text === undefined) return undefined;
  if (text.trim() === "") {
    if (key !== "voiceCaption") return "";
    c.add(`voice.${key}`, "声の説明は空にできません（省くと既定の声の説明を使います。参照音声を使うときは voiceCaption を書かないでください）");
    return undefined;
  }
  const length = [...text].length;
  if (length > VOICE_TEXT_MAX_LENGTH) {
    c.add(`voice.${key}`, `${VOICE_TEXT_MAX_LENGTH} 文字以下にしてください（${length}）`);
    return undefined;
  }
  return text;
}

/**
 * `voice.reference` を読む。パス（絶対パス・フォルダの外）→ 拡張子 → ファイルがあるか → 大きさの順に確かめ、最初に当たった1件だけを誤りにする。
 * 手元のファイルを見るだけで、中身は読まない。省いたときと誤りのときは undefined。
 */
async function checkReference(voice: Record<string, unknown>, workDir: string, c: Checker): Promise<VoiceReference | undefined> {
  const path = c.string(voice, "reference", "voice", { nonEmpty: true });
  if (path === undefined) return undefined;
  const at = "voice.reference";
  const absolutePath = resolveInside(workDir, path);
  if (absolutePath === undefined) {
    c.add(at, OUTSIDE_WORK_DIR);
    return undefined;
  }
  if (!(VOICE_REFERENCE_EXTENSIONS as readonly string[]).includes(extname(absolutePath).toLowerCase())) {
    c.add(at, `対応する拡張子は ${VOICE_REFERENCE_EXTENSIONS.join(", ")} です`);
    return undefined;
  }
  const size = await fileSize(absolutePath);
  if (size === undefined) {
    c.add(at, `ファイルがありません: ${path}`);
    return undefined;
  }
  if (size < 1 || size > VOICE_REFERENCE_MAX_BYTES) {
    c.add(at, `1 バイト以上 20MB 以下のファイルにしてください（${size} バイト）`);
    return undefined;
  }
  return { path, absolutePath };
}

async function checkSlides(data: Record<string, unknown>, workDir: string, c: Checker): Promise<Slide[]> {
  if (!Object.hasOwn(data, "slides")) {
    c.add("slides", "必須の項目です");
    return [];
  }
  const items = data.slides;
  if (!Array.isArray(items)) {
    c.add("slides", `配列にしてください（${show(items)}）`);
    return [];
  }
  if (items.length === 0) {
    c.add("slides", "1 つ以上のスライドが要ります");
    return [];
  }
  const slides: Slide[] = [];
  for (const [index, item] of items.entries()) {
    const path = `slides[${index}]`;
    if (!isPlainObject(item)) {
      c.add(path, `連想配列にしてください（${show(item)}）`);
      continue;
    }
    c.unknownKeys(item, path, SLIDE_KEYS);
    const image = await checkImage(item, path, workDir, c);
    slides.push({
      image: image?.image ?? "",
      imagePath: image?.imagePath ?? "",
      text: c.string(item, "text", path) ?? "",
      notes: c.string(item, "notes", path) ?? "",
      narration: c.string(item, "narration", path, { required: true }) ?? "",
      pause:
        c.number(item, "pause", path, { label: "0 以上 10 以下の数", test: (n) => n >= 0 && n <= 10 }) ?? DEFAULTS.pause,
      skip: c.boolean(item, "skip", path) ?? DEFAULTS.skip,
    });
  }
  if (items.every((item) => isPlainObject(item) && item.skip === true)) {
    c.add("slides", "動画に入れるスライドがありません（すべて skip: true です）");
  }
  return slides;
}

async function checkImage(
  slide: Record<string, unknown>,
  path: string,
  workDir: string,
  c: Checker,
): Promise<{ image: string; imagePath: string } | undefined> {
  const image = c.string(slide, "image", path, { required: true });
  if (image === undefined) return undefined;
  const at = `${path}.image`;
  const imagePath = resolveInside(workDir, image);
  if (imagePath === undefined) {
    c.add(at, OUTSIDE_WORK_DIR);
    return undefined;
  }
  if ((await fileSize(imagePath)) === undefined) {
    c.add(at, `ファイルがありません: ${image}`);
    return undefined;
  }
  return { image, imagePath };
}

/** 未記入（台本が空文字か空白だけ）で、`skip: true` でないスライドの番号（1から）。 */
function missingNarration(data: Record<string, unknown>): number[] {
  if (!Array.isArray(data.slides)) return [];
  const numbers: number[] = [];
  data.slides.forEach((slide: unknown, index) => {
    if (!isPlainObject(slide) || slide.skip === true) return;
    if (typeof slide.narration === "string" && slide.narration.trim() === "") numbers.push(index + 1);
  });
  return numbers;
}

/**
 * `script.yaml` に書かれた相対パスを、作業フォルダから解決した絶対パス。
 * 絶対パスと、`..` で作業フォルダの外に出るパスは undefined。
 */
function resolveInside(workDir: string, written: string): string | undefined {
  const path = resolve(workDir, written);
  const fromWorkDir = relative(workDir, path);
  const outside = isAbsolute(written) || fromWorkDir === ".." || fromWorkDir.startsWith(`..${sep}`) || isAbsolute(fromWorkDir);
  return outside ? undefined : path;
}

/** ファイルの大きさ（バイト）。ない・ファイルでない（フォルダなど）ときは undefined。 */
async function fileSize(path: string): Promise<number | undefined> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : undefined;
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function joinKey(path: string, key: string): string {
  return path === "" ? key : `${path}.${key}`;
}

/** 誤りの文言に入れる、書かれた値の見せ方。 */
function show(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "配列";
  if (isPlainObject(value)) return "連想配列";
  return String(value);
}
