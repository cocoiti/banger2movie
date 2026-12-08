# エージェント用のスキル

## 概要

banger.page の CLI の `banger skill install` と同じく、`banger2movie skill install` は AI エージェント（Claude Code）にスキルを入れ、エージェントから `banger2movie` を使えるようにする。スキルを入れたエージェントは、`fetch` で下書きを作り、自分で台本を書いて `script.yaml` を埋め、`render` で動画を作り、動画のパスを人に示して確かめてもらう。YouTube には人が YouTube Studio で上げる（[video.md](video.md) の「動画を上げる（人の作業）」）。エージェントが台本を書くので、LLM の API のキーは要らない。スキルの中身は CLI のパッケージに含め、CLI の版と合わせる。

## 用語

- **スキルのフォルダ**: 既定は `~/.claude/skills/banger2movie/`。`--project` を付けたときは今のディレクトリの `.claude/skills/banger2movie/`。
- **スキルの中身**: スキルのフォルダに置く `SKILL.md`。先頭の frontmatter に `name: banger2movie`・`description`・`version`（CLI の版）を持つ。元のファイルはパッケージの `skill/SKILL.md` で、`version` の値は `{{version}}` と書いておき、install が `package.json` の `version` に置き換えて書く。

## 振る舞い

### install

- 入れ先は、既定で `$HOME/.claude/skills/banger2movie/SKILL.md`、`--project` を付けたときは今のディレクトリの `.claude/skills/banger2movie/SKILL.md`。`--project` のときは `HOME` の下に何も作らない。
- スキルのフォルダを作り、`SKILL.md` を置く（`status` は `installed`）。書き込みは一時ファイルに書いてから置き換える。
- 版を置き換えたあとの全文が、スキルのフォルダの `SKILL.md` と同じなら、何も変えずに終了コード 0 で終わる（`status` は `unchanged`）。`--json` でないときは標準エラーに `入れ済みです: <SKILL.md のパス>` を出す。
- 違う中身（前の版や、手で直したもの）があれば、上書きしてよいか確認を求める（[cli.md](cli.md) の「確認」。問いは `<SKILL.md のパス> を上書きしてよいですか? [y/N] `）。`--yes` で確認を省いて置き換える（`status` は `updated`）。確認で `y` 以外なら、何も変えずに終了コード 1、`error.code` が `confirmation-declined` で終わる。`--json` で `--yes` がなければ、何も変えずに終了コード 3、`error.code` が `confirmation-required` で終わる。
- `--json` のときは `{"ok": true, "path": "<SKILL.md の絶対パス>", "status": "installed" | "updated" | "unchanged"}` を出す。
- `--json` でないときは、入れたら `入れました: <SKILL.md のパス>`、置き換えたら `置き換えました: <SKILL.md のパス>` を標準エラーに出す。
- `HOME` が空かないときは OS の家のフォルダを使う。パスは絶対パスにする（`--project` の今のディレクトリは実際のパス）。

### uninstall

- 対象のスキルのフォルダは install と同じ（既定は `$HOME` の下、`--project` で今のディレクトリの下）。
- スキルのフォルダの `SKILL.md` の frontmatter の `name` が `banger2movie` のときだけ、スキルのフォルダを丸ごと消す（フォルダにほかのファイルがあっても消す）。`--json` のときは `{"ok": true, "removed": true}` を出す。`--json` でないときは標準エラーに `外しました: <スキルのフォルダのパス>` を出す。
- スキルのフォルダがないときは、何もせず（フォルダも作らず）に終了コード 0 で終わる。`--json` のときは `{"ok": true, "removed": false}` を出し、`--json` でないときは標準エラーに `入っていません` を出す。
- `SKILL.md` がない、`SKILL.md` に frontmatter がないか読めない、または `name` が違うときは、消さずに終了コード 1、`error.code` が `not-our-skill` で終わる（ほかのものを消さないため）。スキルのフォルダの場所にあるのがフォルダでない（ファイルやシンボリックリンク）ときも同じく消さない。

### スキルの中身

`SKILL.md` は日本語で書き、次を書く。

- frontmatter の `description`: `banger.page の資料の URL か手元の資料のフォルダから、読み上げ付きの動画を作る。資料から動画を作る依頼で使う。`
- いつ使うか: banger.page の資料の URL か、手元の banger の資料のフォルダから、読み上げ付きの動画を作る依頼のとき。
- 資料の取り方: 公開している資料は `banger2movie fetch <banger.page の URL>` で取る。CLI は banger.page の認証を持たない。まだ公開していない資料は、手元の資料のフォルダを `fetch` に渡す（[fetch.md](fetch.md) の「手元の資料」）。
  - banger.page に上げてあるが公開していない自分の資料: エージェントが banger.page の MCP の `get`（`include_html: true`）で入口の HTML とファイルを取り、手元のフォルダに書いて `banger2movie fetch <フォルダ> --url <公開予定の URL>` に渡す。資料の一覧は MCP の `list` で見る（公開していない・公開を止めた資料が一覧に出るかは確かめていない、と書く）。
  - 一度も上げていない資料: `index.html` のあるフォルダをそのまま `fetch` に渡す。MCP では取れない。
  - 使う人のユーザー名が設定されていなければ `--user <名前>` が要る（`username-required`）。
  - 手元の資料から作った動画を人が上げる前に、資料を公開してもらい、`script.yaml` の `source.url` を公開後の URL に直して `render` をやり直す（説明欄に元の資料の行を入れるため）。
- 手順: `banger2movie fetch <URL> --json` → `script.yaml` の各スライドの `text`・`notes` とスライドの画像を見て `narration` を書く → `banger2movie validate <dir> --json` で誤りと未記入がないことを確かめる → `banger2movie render <dir> --json` → 動画のパスと `description.txt` のパスを人に示し、確かめてもらう。YouTube には人が YouTube Studio で上げる（エージェントは上げない）。
- 台本の書き方: `source.lang` の言語で書く。資料・ノートに書かれていない事実を足さない。1枚あたり数文にする。話者に合わせた口調にする（ずんだもんなら語尾を「〜のだ」「〜なのだ」にする）。`overview` などの `skip: true` のスライドには書かなくてよい。
  - `voice.engine` が `gemini` のとき: 口調・感情・速さは、台本の語尾でなく `voice.instruction` に短い句で書く（例 `落ち着いた、聞き取りやすい声で`）。指示は台本に混ざらず、読み上げられない。多くの場合は指示なしで足りる。指示に年齢・性別・名前・恒久の訛りと、「声を変えない」のような話し方でない指示は書かない（[tts.md](tts.md) の「話し方（style）」）。`<指示>: <台本>` の形で指示が台本の前に付く、という説明は書かない。
  - `voice.engine` が `gemini` のとき、声がスライドごとに揺れうること（Gemini は声をそろえる手がない）を人に伝え、指示を長く書かない（短い 1 句か空にする）。人が「途中で声が変わる」「スライドごとに声が違う」と言ったら、`voicevox` か `irodori` を提案する（`irodori` は下の「選ぶ前に人に伝え、了承を得る」の決まりに従う）。人が言い出していないのにエンジンを変えない。
  - `voice.engine` が `irodori` のとき: 口調・感情・速さは、台本の語尾でなく `voice.styleCaption` に短い句で書く（例 `穏やかに、はっきりと話す`）。`voice.voiceCaption`（人が決めた声）は、人に確かめずに変えない。ずんだもんの語尾にしない。固有名詞・英語・数字・記号の読みはモデルしだいなので、最初の数枚を `render` して、人に読みを確かめてもらう。指示を台本に混ぜない。
- 読み上げのエンジンの選び方: 人が声やエンジンを指定したらそれに従い、指定がなければ VOICEVOX にする。`gemini` を選ぶ前には、料金がかかりうること・台本が Google に送られること・無料枠での扱いを人に伝えて了承を得る。
  - `irodori` を勧めるとき: 外に送りたくない・料金を避けたいときで、VOICEVOX より自然な声がほしいとき、または声を説明で決めたいとき。
  - `irodori` を選ぶ前に人に伝え、了承を得ること: Python・uv・約 5GB のモデル・GPU か Apple Silicon が要る、サーバは人が立てる、初回は遅い。既定で、1 枚目の音声が Irodori-TTS のサーバに登録されて、サーバに残る（消すのは人がサーバで行う。`voice.firstSlideAsReference: false` を書けば登録しない）。
  - 下書きの段階なら `fetch --engine irodori`。`--speaker` は付けない。
  - `irodori` で `render` が `tts-unavailable` で止まったら、人にサーバの起動を頼み、起動してもらってから実行し直す。エージェントはサーバを起動しない（重いモデルを人の許可なく読み込まないため）。
  - `irodori` で `render` が `tts-timeout` で止まったら、サーバは動いているので、起動は頼まない。人に、サーバの負荷で合成が待ちの時間に終わらなかったこと（CPU で動かすと遅い）を伝え、環境変数 `BANGER2MOVIE_IRODORI_TIMEOUT_MS`（ミリ秒）で待ちを延ばすか、台本を短くするかを人に確かめる。確かめずに、同じ `render` を繰り返さない。
  - `irodori` で、人が「途中で声が変わる」「スライドごとに声が違う」と言ったら: 既定で 1 枚目の音声を参照音声にして 2 枚目以降を合成している（`voice.firstSlideAsReference`。[tts.md](tts.md) の「1 枚目の音声を参照音声にする」）。まず `voice.seed`（seed (random seed)。`voice.speed`（速さ）とは別の項目）を別の整数に変えると声が変わることを伝える。変えるとすべてのスライドを作り直す（時間がかかる）ので、人の了承を得てから変える。`voice.seed` を変えてもそろわないときは、参照音声（`voice.reference`）を提案する。ただし参照音声は、下の「参照音声の決まり」のとおり、人が許可のある声を指定したときだけ使う（`voice.reference` を書くと、1 枚目の音声は参照音声にしない）。既定の注意として、次の2点を人に伝える。(1) 1 枚目を直すと、2 枚目以降が全部作り直しになる（時間がかかる）。(2) 1 枚目は声の説明で作り、2 枚目以降はその音声をまねて作るので、完全には同じ声にならないことがある。人が「1 枚目を参照音声にしたくない」「サーバに残したくない」と言ったら、`voice.firstSlideAsReference: false` を書く。書くと 2 枚目以降を作り直す（時間がかかる）ことを伝え、了承を得てから書く。人が言い出していないのに `voice.seed` を変えず、`voice.firstSlideAsReference` を書かない（`false` にも `true` にもしない）。`firstSlideAsReference: true` の文字列は書かない（`true` にすることを提案しない）。この項にも `upload` の文字列は書かず、「サーバに登録する」と書く。
- `script.yaml` の項目と決まり（[script.md](script.md) の「項目の決まり」と同じ内容）。
- 参照音声（`voice.reference`。[tts.md](tts.md) の「参照音声」）の決まり:
  - エージェントは `voice.reference` を、人に確かめずに書かない。書いてよいのは、人が「このファイルの声を使う」と指定し、その声の本人の許可がある、と人が答えたときだけ（2つともそろうこと）。
  - 他人の声（有名人・知人・資料の作者など）を、許可なく真似る目的では使わない。許可を確かめられないときは `voice.reference` を書かず、`voice.voiceCaption`（声の説明）で代えるよう人に勧める。
  - 参照音声のファイルは作業フォルダの中に置くことと、`render` でそのファイルを Irodori-TTS のサーバに登録し、声がサーバに残ることを人に伝える。
  - `voice.reference` と `voice.voiceCaption` は併せて書けない。
  - `upload` の文字列は書かず、「サーバに登録する」と書く。
- 他人の資料かもしれないときの注意（[fetch.md](fetch.md)）: 注意が出たら、その文言をそのまま人に示し、人が進めてよいと言うまで `--yes` を付けない。
- 終了コード（0〜3）と `--json` の形（[cli.md](cli.md)）。終了コード 3 で `confirmation-required` のときは、`warnings` と `error.message` を人に示し、人が了承してから `--yes` を付けて実行し直す。

## 受け入れ条件

- **SKILL-001**: `HOME` を一時フォルダにして `skill install` したとき、`<HOME>/.claude/skills/banger2movie/SKILL.md` ができ、frontmatter の `name` が `banger2movie`、`version` が `package.json` の `version` になる
- **SKILL-002**: `--project` を付けて `skill install` したとき、今のディレクトリの `.claude/skills/banger2movie/SKILL.md` ができ、`HOME` の下には何もできない
- **SKILL-003**: 入れ済みの状態でもう一度 `skill install --json` したとき、`status` が `unchanged` になり、`SKILL.md` の更新日時が変わらない
- **SKILL-004**: 中身の違う `SKILL.md` があるとき、`skill install --json`（`--yes` なし）は終了コード 3、`error.code` が `confirmation-required` になり、`SKILL.md` は変わらない。`--yes` を付けたときは置き換わり、`status` が `updated` になる
- **SKILL-005**: 入れたあと `skill uninstall` したとき、スキルのフォルダがなくなる
- **SKILL-006**: スキルのフォルダに `name: other` の `SKILL.md` があるとき、`skill uninstall` は終了コード 1、`error.code` が `not-our-skill` になり、フォルダは残る
- **SKILL-008**: 入れた `SKILL.md` に、[script.md](script.md) の「項目の決まり」の表のすべての項目名が書かれている
- **SKILL-009**: スキルのフォルダがないとき、`skill uninstall --json` は終了コード 0、標準出力が `{"ok": true, "removed": false}` になり、スキルのフォルダはできない
- **SKILL-010**: `HOME` を一時フォルダにして、スキルのフォルダがない状態で `skill install --json` したとき、終了コード 0、`status` が `installed`、`path` が `<HOME>/.claude/skills/banger2movie/SKILL.md` の絶対パスになり、入れた `SKILL.md` の frontmatter の `description` が「スキルの中身」の文になる
- **SKILL-011**: `name: banger2movie` の `SKILL.md` とほかのファイルがあるスキルのフォルダで `skill uninstall --json` したとき、終了コード 0、標準出力が `{"ok": true, "removed": true}` になり、スキルのフォルダがなくなる
- **SKILL-012**: スキルのフォルダに `SKILL.md` がなくほかのファイルだけがあるとき、`skill uninstall --json` は終了コード 1、`error.code` が `not-our-skill` になり、そのファイルは残る
- **SKILL-013**: `--project` を付けて入れたあと、`--project` を付けて `skill uninstall` したとき、今のディレクトリの `.claude/skills/banger2movie/` がなくなり、`HOME` の下のスキルのフォルダ（あれば）は残る
- **SKILL-016**: 入れた `SKILL.md` に、`fetch`・`validate`・`render` のコマンド、`narration`、「事実を足さない」旨、「のだ」の口調、他人の資料の注意で人の了承なしに `--yes` を付けないこと、動画のパスを人に示して確かめてもらうこと、`YouTube Studio` で人が上げることが書かれ、`upload` の文字列がない
- **SKILL-017**: 入れた `SKILL.md` に、終了コード 3 と `confirmation-required` の扱い、`fetch` に資料の URL を渡すことが書かれ、`--privacy`・`authorization-required`・`generate` の文字列がない
- **SKILL-018**: 入れた `SKILL.md` の資料の取り方に、手元の資料のフォルダを `fetch` に渡すこと、MCP の `get` と `include_html`、`list`、`--url`、`--user`、`username-required`、一度も上げていない資料は MCP では取れないこと、人が上げる前に `script.yaml` の `source.url` を公開後の URL に直して `render` をやり直すことが書かれ、`source-local` の文字列がない
- **SKILL-019**: 入れた `SKILL.md` に、`gemini` のとき `voice.instruction` で口調・感情・速さを指定すること、指示は読み上げられないこと、例 `落ち着いた、聞き取りやすい声で`、年齢・性別・名前を指示に入れないことが書かれ、`<指示>: <台本>` の文字列がない
- **SKILL-020**: 入れた `SKILL.md` に、`voice.reference`、人に確かめずに書かないこと、本人の許可がある声だけを使うこと（`許可` の文字列）、他人の声を真似ないこと（`他人の声` と `真似` の文字列）、許可を確かめられないときは `voice.voiceCaption` で代えること、参照音声のファイルを作業フォルダの中に置くこと、声がサーバに残ること（`サーバに登録` の文字列）が書かれ、`upload` の文字列がない
- **SKILL-022**: 入れた `SKILL.md` に、`irodori`、`--engine irodori`、`voice.styleCaption`、`voice.voiceCaption`、`5GB`、`uv`、`tts-unavailable`、`tts-timeout`、`BANGER2MOVIE_IRODORI_TIMEOUT_MS`、`サーバ` の文字列があり、`irodori` を選ぶ前に人に伝えて了承を得ること、`--speaker` を付けないこと、`tts-unavailable` のとき人にサーバの起動を頼みエージェントは起動しないこと、`tts-timeout` のときはサーバの起動を頼まず、待ちを延ばすか台本を短くするかを人に確かめること、口調を `voice.styleCaption` に書くこと、`voice.voiceCaption` を人に確かめずに変えないことが書かれ、`<指示>: <台本>` と `upload` の文字列がない
- **SKILL-023**: 入れた `SKILL.md` に、`voice.seed` の文字列があり、人が途中で声が変わると言ったときは `voice.seed` を別の整数に変えられること、変えるとすべてのスライドを作り直すので人の了承を得てから変えること（`了承` と `作り直` の文字列）、それでもそろわないときは参照音声（`voice.reference`）を提案することが書かれ、`upload` の文字列がない
- **SKILL-024**: 入れた `SKILL.md` に、`gemini` では声がスライドごとに揺れうること（`揺れ` の文字列）、指示を長く書かないこと（`長く` の文字列）、人が声が変わると言ったときに `voicevox` か `irodori` を提案することが書かれ、`<指示>: <台本>` と `upload` の文字列がない
- **SKILL-026**: 入れた `SKILL.md` に、`voice.firstSlideAsReference` の文字列があり、既定で 1 枚目の音声を参照音声にすること（`既定` の文字列）、`irodori` を選ぶ前に 1 枚目の音声がサーバに登録されて残ることを人に伝えること（`サーバに残` の文字列）、1 枚目を直すと 2 枚目以降が全部作り直しになること（`作り直` の文字列）、完全には同じ声にならないことがあること、人が望めば `voice.firstSlideAsReference: false` を書けること（`voice.firstSlideAsReference: false` の文字列）、人が言い出していないのに `voice.firstSlideAsReference` を書かないことが書かれ、`firstSlideAsReference: true` と `upload` の文字列がない
