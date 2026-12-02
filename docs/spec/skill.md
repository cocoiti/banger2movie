# エージェント用のスキル

## 概要

banger.page の CLI の `banger skill install` と同じく、`banger2movie skill install` は AI エージェント（Claude Code）にスキルを入れ、エージェントから `banger2movie` を使えるようにする。スキルを入れたエージェントは、`fetch` で下書きを作り、自分で台本を書いて `script.yaml` を埋め、`render` で動画を作り、人に確かめてもらってから `upload` する。エージェントが台本を書くので、LLM の API のキーは要らない。スキルの中身は CLI のパッケージに含め、CLI の版と合わせる。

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

- frontmatter の `description`: `banger.page の資料の URL から、読み上げ付きの動画を作り、YouTube に上げる。資料から動画を作る・動画を YouTube に上げる依頼で使う。`
- いつ使うか: banger.page の資料の URL か、手元の banger の資料のフォルダから、読み上げ付きの動画を作る・YouTube に上げる依頼のとき。
- 資料の取り方: 公開している資料は `banger2movie fetch <banger.page の URL>` で取る。CLI は banger.page の認証を持たない。まだ公開していない資料は、手元の資料のフォルダを `fetch` に渡す（[fetch.md](fetch.md) の「手元の資料」）。
  - banger.page に上げてあるが公開していない自分の資料: エージェントが banger.page の MCP の `get`（`include_html: true`）で入口の HTML とファイルを取り、手元のフォルダに書いて `banger2movie fetch <フォルダ> --url <公開予定の URL>` に渡す。資料の一覧は MCP の `list` で見る（公開していない・公開を止めた資料が一覧に出るかは確かめていない、と書く）。
  - 一度も上げていない資料: `index.html` のあるフォルダをそのまま `fetch` に渡す。MCP では取れない。
  - 使う人のユーザー名が設定されていなければ `--user <名前>` が要る（`username-required`）。
  - 手元の資料から作った動画を YouTube に上げる前に、資料を公開し、`script.yaml` の `source.url` を公開後の URL に直して `render` をやり直す（`upload` は `source-local` で止まる）。
- 手順: `banger2movie fetch <URL> --json` → `script.yaml` の各スライドの `text`・`notes` とスライドの画像を見て `narration` を書く → `banger2movie validate <dir> --json` で誤りと未記入がないことを確かめる → `banger2movie render <dir> --json` → 動画のパスを人に示し、確かめてもらう → 人が上げてよいと言ったときだけ `banger2movie upload <dir>`。
- 台本の書き方: `source.lang` の言語で書く。資料・ノートに書かれていない事実を足さない。1枚あたり数文にする。話者に合わせた口調にする（ずんだもんなら語尾を「〜のだ」「〜なのだ」にする）。`overview` などの `skip: true` のスライドには書かなくてよい。
- `script.yaml` の項目と決まり（[script.md](script.md) の「項目の決まり」と同じ内容）。
- 他人の資料かもしれないときの注意（[fetch.md](fetch.md)）: 注意が出たら、その文言をそのまま人に示し、人が進めてよいと言うまで `--yes` を付けない。
- 公開範囲: 人の指示がなければ `upload` に `--privacy` を付けない（非公開で上げる）。
- 終了コード（0〜3）と `--json` の形（[cli.md](cli.md)）。終了コード 3 で `confirmation-required` のときは、`warnings` と `error.message` を人に示し、人が了承してから `--yes` を付けて実行し直す。`authorization-required` のときは、人に端末で `banger2movie upload <dir>` を実行して認可してもらう。

## 受け入れ条件

- **SKILL-001**: `HOME` を一時フォルダにして `skill install` したとき、`<HOME>/.claude/skills/banger2movie/SKILL.md` ができ、frontmatter の `name` が `banger2movie`、`version` が `package.json` の `version` になる
- **SKILL-002**: `--project` を付けて `skill install` したとき、今のディレクトリの `.claude/skills/banger2movie/SKILL.md` ができ、`HOME` の下には何もできない
- **SKILL-003**: 入れ済みの状態でもう一度 `skill install --json` したとき、`status` が `unchanged` になり、`SKILL.md` の更新日時が変わらない
- **SKILL-004**: 中身の違う `SKILL.md` があるとき、`skill install --json`（`--yes` なし）は終了コード 3、`error.code` が `confirmation-required` になり、`SKILL.md` は変わらない。`--yes` を付けたときは置き換わり、`status` が `updated` になる
- **SKILL-005**: 入れたあと `skill uninstall` したとき、スキルのフォルダがなくなる
- **SKILL-006**: スキルのフォルダに `name: other` の `SKILL.md` があるとき、`skill uninstall` は終了コード 1、`error.code` が `not-our-skill` になり、フォルダは残る
- **SKILL-007**: 入れた `SKILL.md` に、`fetch`・`validate`・`render`・`upload` のコマンド、`narration`、「事実を足さない」旨、「のだ」の口調、他人の資料の注意で人の了承なしに `--yes` を付けないこと、人が確かめてから `upload` することが書かれている
- **SKILL-008**: 入れた `SKILL.md` に、[script.md](script.md) の「項目の決まり」の表のすべての項目名が書かれている
- **SKILL-009**: スキルのフォルダがないとき、`skill uninstall --json` は終了コード 0、標準出力が `{"ok": true, "removed": false}` になり、スキルのフォルダはできない
- **SKILL-010**: `HOME` を一時フォルダにして、スキルのフォルダがない状態で `skill install --json` したとき、終了コード 0、`status` が `installed`、`path` が `<HOME>/.claude/skills/banger2movie/SKILL.md` の絶対パスになり、入れた `SKILL.md` の frontmatter の `description` が「スキルの中身」の文になる
- **SKILL-011**: `name: banger2movie` の `SKILL.md` とほかのファイルがあるスキルのフォルダで `skill uninstall --json` したとき、終了コード 0、標準出力が `{"ok": true, "removed": true}` になり、スキルのフォルダがなくなる
- **SKILL-012**: スキルのフォルダに `SKILL.md` がなくほかのファイルだけがあるとき、`skill uninstall --json` は終了コード 1、`error.code` が `not-our-skill` になり、そのファイルは残る
- **SKILL-013**: `--project` を付けて入れたあと、`--project` を付けて `skill uninstall` したとき、今のディレクトリの `.claude/skills/banger2movie/` がなくなり、`HOME` の下のスキルのフォルダ（あれば）は残る
- **SKILL-014**: 入れた `SKILL.md` に、`--privacy` を人の指示なしに付けないこと、終了コード 3、`confirmation-required`・`authorization-required` の扱い、`fetch` に資料の URL を渡すことが書かれ、`generate` の文字列がない
- **SKILL-015**: 入れた `SKILL.md` の資料の取り方に、手元の資料のフォルダを `fetch` に渡すこと、MCP の `get` と `include_html`、`list`、`--url`、`--user`、`username-required`、一度も上げていない資料は MCP では取れないこと、YouTube に上げる前に `script.yaml` の `source.url` を公開後の URL に直して `render` をやり直すことが書かれている
