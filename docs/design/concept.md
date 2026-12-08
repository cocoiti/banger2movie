# banger2movie 企画

[banger.page](https://banger.page/)（AI で作った HTML のプレゼン資料を URL で公開するサービス）の資料から、
読み上げ付きの解説動画を作る CLI。YouTube へは人がブラウザ（YouTube Studio）で上げる。

## 人間の決定（2026-12-02）

- **対象の資料**: 機能としては、自分の資料に限らず、どの公開資料の URL も受け付ける。動画にしてよいかは使う人の判断に任せる。
  ただし、他人の資料かもしれない URL を受けたときは、注意の文言を出す（banger.page の規約では資料の著作権は作った人に残り、
  第三者への再利用の許諾はない。規約: https://banger.page/terms ）。
- **動画の作り方**: スライド ＋ 読み上げ。資料を 1 枚ずつ画像にし、読み上げの音声を付ける。
- **台本はエージェントか人が書く**: 資料の文章は少ないので、資料のテキスト（談話のメモ・文字起こしがあればそれも）をもとに、
  スライドごとの読み上げの台本を書く（当初の「CLI が LLM で作文する」は、下の「台本はエージェントが書く」で置き換えた）。
- **中間ファイル**: 台本は YAML などの中間ファイルに出し、そこから音声と動画を作る。人が YAML を直してから作り直せる。
- **読み上げ（TTS）**: まずはずんだもん（VOICEVOX）。今後ほかの TTS も使えるよう、エンジンを差し替えられる形にする（2026-12-03 に Gemini TTS を、2026-12-08 に Irodori-TTS を選択肢として足した。下の「人間の決定（2026-12-03）」「人間の決定（2026-12-08）」）。
- **形**: CLI。banger.page の CLI の `banger skill install` と同じく、`banger2movie skill install` で AI エージェント（Claude Code など）に
  スキルを入れられるようにし、エージェントから使えるようにする。
- **リポジトリ**: 最初から public（GitHub がホストする runner で CI。秘密は入れない）。
- **台本はエージェントが書く（2026-12-02）**: スキルを入れたエージェント（または人）が `script.yaml` の台本を書く。CLI は台本を書くために LLM の API を呼ばない。

## 人間の決定（2026-12-03）

- **読み上げに Gemini TTS を選べる**: VOICEVOX に加えて（置き換えずに）、Google の Gemini API の音声生成を `voice.engine: gemini` で選べる。
  API キーは環境変数 `GEMINI_API_KEY` だけから読む。「LLM の API を呼ばない・キーは要らない」は台本を書くことについての決まりで、
  読み上げに Gemini を選んだときだけ Gemini の API を呼び、そのキーを読む。`fetch` の `--engine`・`--speaker` で下書きの読み上げを選べる
  （docs/adr/2026-12-08-gemini-speech-metadata-style.md）。
- **YouTube へは人がブラウザ（YouTube Studio）で上げる。CLI とエージェントは上げない**: `banger2movie` は `video.mp4` と
  説明欄の文章 `description.txt` を作るところまでにし、`upload` コマンドと YouTube との連携（YouTube Data API、OAuth、
  クライアントの情報とトークン）を持たない。人が動画を確かめ、YouTube Studio で上げて `description.txt` を説明欄に貼り、
  まず非公開（`Private`）か限定公開（`Unlisted`）で確かめてから公開（`Public`）にする。手順は README に書く
  （当初の「YouTube Data API v3 で上げる」を置き換えた。docs/adr/2026-12-03-no-upload-command.md）。

## 人間の決定（2026-12-08）

- **読み上げに Irodori-TTS を選べる**: VOICEVOX・Gemini TTS に加えて（置き換えずに）、手元で動かす Irodori-TTS のサーバを
  `voice.engine: irodori` で選べる 3 つ目のエンジンにする。既定は VOICEVOX のまま。

## 初めに決めておくこと（ベストプラクティスで決め、人には聞かない）

- 言語と配布: Node.js（TypeScript）の CLI。banger.page の CLI（npm の `@bangerpage/cli`）と同じく npm で配る。
- 流れは段ごとに分け、途中の成果物をフォルダに残す: 取得 → スライドの画像化（ヘッドレスブラウザ）→ 台本（エージェントか人が YAML に書く）→ 読み上げ（TTS）→ 動画の組み立て（ffmpeg）→ 人が確かめる → 人が YouTube Studio で上げる。
  人が上げる前に必ず手元の動画を確かめられるようにする。
- 中間ファイルは 1 つの YAML（例 `script.yaml`）: 元の資料の URL・作者・題名、動画の設定（解像度・話者・速さ）、スライドごとに
  画像のパス・元のテキスト・読み上げの台本・間（秒）。スキーマを決めて検証する。台本はエージェントか人が書き、`render`
  （YAML から音声と動画を作る）は YAML だけを読む。台本を直したスライドだけ音声を作り直す（キャッシュ）。
- エージェントから使う形: `banger2movie skill install` は、スキル（`SKILL.md`。手順と YAML のスキーマ）を Claude Code のスキルの
  フォルダ（既定は `~/.claude/skills/banger2movie/`、`--project` でリポジトリの `.claude/skills/`）に置く。上書きの前に確かめ、
  `skill uninstall` で外せる。スキルを入れたエージェントは、`banger2movie fetch <URL>`（スライドの画像と元のテキストを含む
  YAML の下書き）→ エージェント自身が台本を書いて YAML を埋める → `banger2movie render` → 人が動画を確かめる（YouTube には人が上げる）
  の順に進める。エージェントが台本を書くので、台本のための LLM の API のキーは要らない。CLI だけで使う人は
  台本を自分で書く。コマンドの出力は、エージェントが読みやすいよう `--json` を持つ。
- 台本の書き方: エージェントが書く。台本の長さ・口調（ずんだもんの「〜のだ」口調など話者に合わせる）・言語と、資料に書かれていない
  事実を足さないことは、スキル（`SKILL.md`）の手順でエージェントに伝える。CLI は台本を書くために LLM の API を呼ばず、そのための API のキーも読まない。
- TTS: 既定は VOICEVOX（手元で動く VOICEVOX エンジンの HTTP API）の ずんだもん。Gemini TTS（Gemini API、`GEMINI_API_KEY`）と、手元で動かす Irodori-TTS のサーバも選べる。
  エンジンは差し替えられる形（共通のインターフェース: 台本と話者 → 音声ファイルと長さ）。クレジットはエンジンごとに動画の説明欄へ
  自動で入れる。VOICEVOX はその利用規約と話者の規約に従い「VOICEVOX:ずんだもん」、Gemini は合成した音声であることを示す
  「読み上げ: Google Gemini TTS」、Irodori-TTS も同じく「読み上げ: Irodori-TTS」。
- YouTube への公開: 人が YouTube Studio で上げる（上の「人間の決定（2026-12-03）」）。CLI は YouTube の API を呼ばず、
  認証情報も扱わない。説明欄の文章は `render` が `description.txt` に書く。
- 他人の資料かもしれないときの注意: 資料の作者（URL のユーザー名）と、使う人が設定した自分の banger.page のユーザー名が違えば、
  注意の文言を出し、確認してから進める（`--yes` で省略できるが、文言は必ず出す）。動画の説明欄に元の資料の URL と作者を入れる。
- banger.page への負荷: 取得は 1 件ずつ、キャッシュする。

## 範囲外（今は作らない）

- Web の画面、サーバー
- banger.page 以外の資料
- BGM・字幕の焼き込み（字幕のファイルを出すのは候補）
