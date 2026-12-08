import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { CliError } from "../errors.js";
import { DEFAULTS, type Script, type Slide } from "../script.js";
import { audioKey, buildAudio, slideNumber } from "./audio.js";
import type { TtsEngine } from "./engine.js";
import { makeWav } from "./test-wav.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "banger2movie-audio-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function slide(narration: string, skip = false): Slide {
  return { image: "slides/001.png", imagePath: "", text: "", notes: "", narration, pause: 0.5, skip };
}

function script(slides: Slide[]): Script {
  return {
    version: 1,
    source: { url: "", user: "", slug: "", version: 1, title: "", author: "", lang: "ja", local: false },
    video: { ...DEFAULTS.video },
    voice: { ...DEFAULTS.voice },
    slides,
  };
}

/** 音声のキーの、台本の前までの値（voicevox の既定）。 */
const voiceKey = ["voicevox", "ずんだもん", "ノーマル", 1] as const;

/** 呼ばれた台本を記録するエンジン。`fail` の台本では誤りを投げる。 */
function stubEngine(options: { fail?: string; closable?: boolean; hang?: string; onHang?: () => void } = {}) {
  const texts: string[] = [];
  let opened = 0;
  let closed = 0;
  const engine: TtsEngine = {
    async synthesize(text) {
      texts.push(text);
      if (text === options.fail) throw new CliError("tts-failed", "HTTP 500");
      // 応答を返さないエンジン。
      if (text === options.hang) {
        options.onHang?.();
        return new Promise<never>(() => {});
      }
      return { wav: makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: 1.5 }), duration: 1.5 };
    },
    async speakers() {
      return [];
    },
    ...(options.closable === true
      ? {
          async close() {
            closed += 1;
          },
        }
      : {}),
  };
  return {
    texts,
    opened: () => opened,
    closed: () => closed,
    openEngine: async () => {
      opened += 1;
      return engine;
    },
  };
}

describe("audioKey", () => {
  test("声の設定の値に台本を続けた配列の JSON の SHA-256", () => {
    // sha256('["voicevox","ずんだもん","ノーマル",1,"こんにちは"]')。voicevox のキーは前と同じ値になる。
    expect(audioKey(voiceKey, "こんにちは")).toBe("eaeccec0a7923eb7aebd8f183940311a35165db087f71542aae598df72d4a601");
    expect(audioKey(voiceKey, "こんばんは")).not.toBe(audioKey(voiceKey, "こんにちは"));
  });
});

describe("slideNumber", () => {
  test("3桁にそろえる", () => {
    expect(slideNumber(1)).toBe("001");
    expect(slideNumber(12)).toBe("012");
    expect(slideNumber(1000)).toBe("1000");
  });
});

describe("buildAudio", () => {
  test("skip でないスライドの .wav と .json を書き、skip のスライドは作らない", async () => {
    const stub = stubEngine();
    const s = script([slide("一枚目"), slide("二枚目", true), slide("三枚目")]);
    const audio = await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stub.openEngine });
    expect(audio.map((a) => [a.slide, a.cached, a.duration])).toEqual([
      [1, false, 1.5],
      [3, false, 1.5],
    ]);
    expect(stub.texts).toEqual(["一枚目", "三枚目"]);
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["001.json", "001.wav", "003.json", "003.wav"]);
    expect(JSON.parse(await readFile(join(dir, "audio", "001.json"), "utf8"))).toEqual({
      key: audioKey(voiceKey, "一枚目"),
      duration: 1.5,
    });
  });

  test("すべてキャッシュにあればエンジンを開かない", async () => {
    const s = script([slide("一枚目"), slide("二枚目")]);
    await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stubEngine().openEngine });
    const again = stubEngine();
    const audio = await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: again.openEngine });
    expect(again.opened()).toBe(0);
    expect(audio.map((a) => a.cached)).toEqual([true, true]);
  });

  test("台本を直したスライドだけ作り直し、エンジンは1回だけ開く", async () => {
    await buildAudio({ workDir: dir, script: script([slide("一枚目"), slide("二枚目"), slide("三枚目")]), voiceKey, openEngine: stubEngine().openEngine });
    const again = stubEngine();
    await buildAudio({
      workDir: dir,
      script: script([slide("一枚目"), slide("直した二枚目"), slide("直した三枚目")]),
      voiceKey,
      openEngine: again.openEngine,
    });
    expect(again.texts).toEqual(["直した二枚目", "直した三枚目"]);
    expect(again.opened()).toBe(1);
  });

  test(".wav がない・.json が読めない・キーが違うときは作り直す", async () => {
    const s = script([slide("一枚目"), slide("二枚目"), slide("三枚目")]);
    await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stubEngine().openEngine });
    await rm(join(dir, "audio", "001.wav"));
    await writeFile(join(dir, "audio", "002.json"), "{broken");
    await writeFile(join(dir, "audio", "003.json"), JSON.stringify({ key: "other", duration: 1 }));
    const again = stubEngine();
    await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: again.openEngine });
    expect(again.texts).toEqual(["一枚目", "二枚目", "三枚目"]);
  });

  test("合成に失敗したら、そのスライドの .json は前のままで、書きかけのファイルを残さない", async () => {
    const before = script([slide("一枚目"), slide("二枚目")]);
    await buildAudio({ workDir: dir, script: before, voiceKey, openEngine: stubEngine().openEngine });
    const oldJson = await readFile(join(dir, "audio", "002.json"), "utf8");
    const after = script([slide("一枚目"), slide("直した二枚目")]);
    const failing = stubEngine({ fail: "直した二枚目" });
    await expect(buildAudio({ workDir: dir, script: after, voiceKey, openEngine: failing.openEngine })).rejects.toThrow("HTTP 500");
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["001.json", "001.wav", "002.json", "002.wav"]);
    expect(await readFile(join(dir, "audio", "002.json"), "utf8")).toBe(oldJson);
    const retry = stubEngine();
    await buildAudio({ workDir: dir, script: after, voiceKey, openEngine: retry.openEngine });
    expect(retry.texts).toEqual(["直した二枚目"]);
  });

  test("開いたエンジンは、すべての音声を作ったあとに1回だけ閉じる", async () => {
    const stub = stubEngine({ closable: true });
    await buildAudio({ workDir: dir, script: script([slide("一枚目"), slide("二枚目")]), voiceKey, openEngine: stub.openEngine });
    expect(stub.texts).toEqual(["一枚目", "二枚目"]);
    expect(stub.closed()).toBe(1);
  });

  test("合成に失敗しても、開いたエンジンを1回だけ閉じ、合成の誤りをそのまま返す", async () => {
    const stub = stubEngine({ closable: true, fail: "二枚目" });
    const s = script([slide("一枚目"), slide("二枚目"), slide("三枚目")]);
    await expect(buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stub.openEngine })).rejects.toThrow("HTTP 500");
    expect(stub.texts).toEqual(["一枚目", "二枚目"]);
    expect(stub.closed()).toBe(1);
  });

  test("すべてキャッシュにあってエンジンを開かなければ、閉じもしない", async () => {
    const s = script([slide("一枚目")]);
    await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stubEngine().openEngine });
    const again = stubEngine({ closable: true });
    await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: again.openEngine });
    expect(again.opened()).toBe(0);
    expect(again.closed()).toBe(0);
  });

  test("audio/ がファイルで書けないときは誤りを返す", async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "audio"), "not a dir");
    await expect(
      buildAudio({ workDir: dir, script: script([slide("一枚目")]), voiceKey, openEngine: stubEngine().openEngine }),
    ).rejects.toThrow();
  });
});

describe("buildAudio（中止）", () => {
  const reason = new Error("stopped");

  test("合成の途中で中止になったら、応答を待たずに中止の理由で失敗し、そのスライドの .json は前のままで、書きかけを残さず、エンジンを閉じる", async () => {
    const before = script([slide("一枚目"), slide("二枚目"), slide("三枚目")]);
    await buildAudio({ workDir: dir, script: before, voiceKey, openEngine: stubEngine().openEngine });
    const oldJson = await readFile(join(dir, "audio", "002.json"), "utf8");
    const stop = new AbortController();
    const hanging = stubEngine({ closable: true, hang: "直した二枚目", onHang: () => stop.abort(reason) });
    const after = script([slide("直した一枚目"), slide("直した二枚目"), slide("直した三枚目")]);
    await expect(buildAudio({ workDir: dir, script: after, voiceKey, openEngine: hanging.openEngine, signal: stop.signal })).rejects.toBe(reason);
    expect(hanging.texts).toEqual(["直した一枚目", "直した二枚目"]);
    expect(hanging.closed()).toBe(1);
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["001.json", "001.wav", "002.json", "002.wav", "003.json", "003.wav"]);
    expect(await readFile(join(dir, "audio", "002.json"), "utf8")).toBe(oldJson);
    // 中止の前に書き終えた1枚目は残り、次はそれを使う。
    const retry = stubEngine();
    await buildAudio({ workDir: dir, script: after, voiceKey, openEngine: retry.openEngine });
    expect(retry.texts).toEqual(["直した二枚目", "直した三枚目"]);
  });

  test("前の音声がないスライドの合成の途中で中止になったら、そのスライドの .json も .wav も作らない", async () => {
    const stop = new AbortController();
    const hanging = stubEngine({ hang: "一枚目", onHang: () => stop.abort(reason) });
    await expect(
      buildAudio({ workDir: dir, script: script([slide("一枚目")]), voiceKey, openEngine: hanging.openEngine, signal: stop.signal }),
    ).rejects.toBe(reason);
    expect(await readdir(join(dir, "audio")).catch(() => [])).toEqual([]);
  });

  test("エンジンを開くのを待つ間に中止になったら、待たずに中止の理由で失敗する", async () => {
    const stop = new AbortController();
    const openEngine = (): Promise<TtsEngine> => {
      stop.abort(reason);
      return new Promise<never>(() => {});
    };
    await expect(buildAudio({ workDir: dir, script: script([slide("一枚目")]), voiceKey, openEngine, signal: stop.signal })).rejects.toBe(reason);
    expect(await readdir(join(dir, "audio")).catch(() => [])).toEqual([]);
  });

  test("もう中止になっていたら、エンジンを開かない（作ってある音声だけのときも中止の理由で失敗する）", async () => {
    const stop = new AbortController();
    stop.abort(reason);
    const stub = stubEngine();
    const s = script([slide("一枚目")]);
    await expect(buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stub.openEngine, signal: stop.signal })).rejects.toBe(reason);
    expect(stub.opened()).toBe(0);
    await buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stub.openEngine });
    await expect(buildAudio({ workDir: dir, script: s, voiceKey, openEngine: stub.openEngine, signal: stop.signal })).rejects.toBe(reason);
    expect(stub.opened()).toBe(1);
  });
});

describe("buildAudio（基準のスライドの音声を声の手本にする）", () => {
  const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
  /** 残りのスライドのキーの、台本の前までの値（基準のスライドの WAV の中身で決まる）。 */
  const restVoiceKey = (baseWav: Uint8Array): unknown[] => ["rest", sha256(baseWav)];
  /** 台本ごとに違うバイト列の WAV（台本の文字数 × 0.1 秒）。 */
  const wavOf = (text: string): Uint8Array => makeWav({ sampleRate: 24000, channels: 1, bitsPerSample: 16, seconds: text.length / 10 });

  /** 合成と登録を、呼ばれた順に記録するエンジン。`register` は登録の応答を差し替える。 */
  function baseEngine(options: { register?: () => Promise<void> } = {}) {
    const calls: string[] = [];
    const registered: Uint8Array[] = [];
    let opened = 0;
    let closed = 0;
    const engine: TtsEngine = {
      async synthesize(text) {
        calls.push(text);
        return { wav: wavOf(text), duration: text.length / 10 };
      },
      async speakers() {
        return [];
      },
      async useBaseAudio(wav) {
        calls.push("登録");
        registered.push(wav);
        await options.register?.();
      },
      async close() {
        closed += 1;
      },
    };
    return {
      calls,
      registered,
      opened: () => opened,
      closed: () => closed,
      openEngine: async () => {
        opened += 1;
        return engine;
      },
    };
  }

  const THREE = ["一枚目", "二枚目です", "三枚目でした"] as const;
  const three = (texts: readonly string[] = THREE) => script(texts.map((text) => slide(text)));
  const keyOf = async (number: string): Promise<unknown> =>
    (JSON.parse(await readFile(join(dir, "audio", `${number}.json`), "utf8")) as { key: unknown }).key;
  const wavAt = (number: string): Promise<Buffer> => readFile(join(dir, "audio", `${number}.wav`));

  test("基準のスライドを作ってから1回だけ登録し、残りのスライドのキーを基準の WAV の中身で決める", async () => {
    const stub = baseEngine();
    const audio = await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: stub.openEngine });
    expect(stub.calls).toEqual(["一枚目", "登録", "二枚目です", "三枚目でした"]);
    expect(audio.map((a) => [a.slide, a.cached])).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
    const base = await wavAt("001");
    expect(stub.registered.map((wav) => Buffer.from(wav).equals(base))).toEqual([true]);
    expect(await keyOf("001")).toBe(audioKey(voiceKey, "一枚目"));
    expect(await keyOf("002")).toBe(audioKey(restVoiceKey(base), "二枚目です"));
    expect(await keyOf("003")).toBe(audioKey(restVoiceKey(base), "三枚目でした"));
    expect(stub.opened()).toBe(1);
    expect(stub.closed()).toBe(1);
  });

  test("何も変えなければエンジンを開かず、登録もしない", async () => {
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: baseEngine().openEngine });
    const again = baseEngine();
    const audio = await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: again.openEngine });
    expect(again.opened()).toBe(0);
    expect(again.calls).toEqual([]);
    expect(audio.map((a) => a.cached)).toEqual([true, true, true]);
  });

  test("残りのスライドを1枚だけ直すと、作ってある基準の WAV を登録してからその1枚だけを作り直す", async () => {
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: baseEngine().openEngine });
    const base = await wavAt("001");
    const again = baseEngine();
    await buildAudio({ workDir: dir, script: three(["一枚目", "直した二枚目", "三枚目でした"]), voiceKey, restVoiceKey, openEngine: again.openEngine });
    expect(again.calls).toEqual(["登録", "直した二枚目"]);
    expect(again.registered.map((wav) => Buffer.from(wav).equals(base))).toEqual([true]);
  });

  test("基準のスライドを直して WAV の中身が変わると、新しい WAV を登録して残りのスライドをすべて作り直す", async () => {
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: baseEngine().openEngine });
    const again = baseEngine();
    await buildAudio({ workDir: dir, script: three(["直した一枚目", "二枚目です", "三枚目でした"]), voiceKey, restVoiceKey, openEngine: again.openEngine });
    expect(again.calls).toEqual(["直した一枚目", "登録", "二枚目です", "三枚目でした"]);
    expect(again.registered.map((wav) => Buffer.from(wav).equals(Buffer.from(wavOf("直した一枚目"))))).toEqual([true]);
  });

  test("基準のスライドだけを作り直して WAV が前と同じバイト列なら、登録せず、残りのスライドも作り直さない", async () => {
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: baseEngine().openEngine });
    await rm(join(dir, "audio", "001.wav"));
    const again = baseEngine();
    const audio = await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: again.openEngine });
    expect(again.calls).toEqual(["一枚目"]);
    expect(audio.map((a) => a.cached)).toEqual([false, true, true]);
  });

  test("restVoiceKey を外す・足すと、残りのスライドだけを作り直し、基準のスライドは作り直さない", async () => {
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: baseEngine().openEngine });
    const off = baseEngine();
    await buildAudio({ workDir: dir, script: three(), voiceKey, openEngine: off.openEngine });
    expect(off.calls).toEqual(["二枚目です", "三枚目でした"]);
    expect(await keyOf("002")).toBe(audioKey(voiceKey, "二枚目です"));
    const on = baseEngine();
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: on.openEngine });
    expect(on.calls).toEqual(["登録", "二枚目です", "三枚目でした"]);
  });

  test("skip でないスライドが1つだけなら、登録せず、キーは restVoiceKey がないときと同じ", async () => {
    const stub = baseEngine();
    const only = script([slide("一枚目", true), slide("二枚目です"), slide("三枚目でした", true)]);
    await buildAudio({ workDir: dir, script: only, voiceKey, restVoiceKey, openEngine: stub.openEngine });
    expect(stub.calls).toEqual(["二枚目です"]);
    expect(await keyOf("002")).toBe(audioKey(voiceKey, "二枚目です"));
  });

  test("先頭のスライドが skip なら、skip でない最初のスライドが基準になる", async () => {
    const stub = baseEngine();
    const skipped = script([slide("一枚目", true), slide("二枚目です"), slide("三枚目でした")]);
    await buildAudio({ workDir: dir, script: skipped, voiceKey, restVoiceKey, openEngine: stub.openEngine });
    expect(stub.calls).toEqual(["二枚目です", "登録", "三枚目でした"]);
    const base = await wavAt("002");
    expect(stub.registered.map((wav) => Buffer.from(wav).equals(base))).toEqual([true]);
    expect(await keyOf("002")).toBe(audioKey(voiceKey, "二枚目です"));
    expect(await keyOf("003")).toBe(audioKey(restVoiceKey(base), "三枚目でした"));
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["002.json", "002.wav", "003.json", "003.wav"]);
  });

  test("登録に失敗したら、残りのスライドを作らずに登録の誤りを返し、基準のスライドは残して次は登録からやり直す", async () => {
    const failing = baseEngine({
      register: async () => {
        throw new CliError("tts-failed", "HTTP 500");
      },
    });
    await expect(buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: failing.openEngine })).rejects.toMatchObject({
      code: "tts-failed",
    });
    expect(failing.calls).toEqual(["一枚目", "登録"]);
    expect(failing.closed()).toBe(1);
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["001.json", "001.wav"]);
    const retry = baseEngine();
    await buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: retry.openEngine });
    expect(retry.calls).toEqual(["登録", "二枚目です", "三枚目でした"]);
  });

  test("登録の途中で中止になったら、応答を待たずに中止の理由で失敗し、基準のスライドは残り、残りのスライドを作らず、エンジンを閉じる", async () => {
    const reason = new Error("stopped");
    const stop = new AbortController();
    const hanging = baseEngine({
      register: () => {
        stop.abort(reason);
        return new Promise<never>(() => {});
      },
    });
    await expect(
      buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: hanging.openEngine, signal: stop.signal }),
    ).rejects.toBe(reason);
    expect(hanging.calls).toEqual(["一枚目", "登録"]);
    expect(hanging.closed()).toBe(1);
    expect((await readdir(join(dir, "audio"))).sort()).toEqual(["001.json", "001.wav"]);
  });

  test("登録の口のないエンジンでは internal-error で、残りのスライドを合成しない", async () => {
    const stub = stubEngine();
    await expect(buildAudio({ workDir: dir, script: three(), voiceKey, restVoiceKey, openEngine: stub.openEngine })).rejects.toMatchObject({
      code: "internal-error",
    });
    expect(stub.texts).toEqual(["一枚目"]);
  });
});
