# エージェント用のスキル

## 概要

banger.page の CLI の `banger skill install` と同じく、`banger2movie skill install` は AI エージェント（Claude Code）にスキルを入れ、エージェントから `banger2movie` を使えるようにする。スキルを入れたエージェントは、`fetch` で下書きを作り、自分で台本を書いて `script.yaml` を埋め、`render` で動画を作り、人に確かめてもらってから `upload` する。エージェントが台本を書くので、LLM の API のキーは要らない。スキルの中身は CLI のパッケージに含め、CLI の版と合わせる。

## 用語

- **スキルのフォルダ**: 既定は `~/.claude/skills/banger2movie/`。`--project` を付けたときは今のディレクトリの `.claude/skills/banger2movie/`。
- **スキルの中身**: スキルのフォルダに置く `SKILL.md`。先頭の frontmatter に `name: banger2movie`・`description`・`version`（CLI の版）を持つ。

## 振る舞い

### install

- スキルのフォルダを作り、`SKILL.md` を置く。
- スキルのフォルダに同じ中身の `SKILL.md` がすでにあれば、何も変えずに終了コード 0 で終わり、入れ済みであることを出す。
- 違う中身（前の版や、手で直したもの）があれば、上書きしてよいか確認を求める。`--yes` で確認を省く。確認で `y` 以外なら、何も変えずに終了コード 1 で終わる。
- `--json` のときは `{"ok": true, "path": "<SKILL.md の絶対パス>", "status": "installed" | "updated" | "unchanged"}` を出す。

### uninstall

- スキルのフォルダの `SKILL.md` の frontmatter の `name` が `banger2movie` のときだけ、スキルのフォルダを消す。
- スキルのフォルダがないときは、何もせずに終了コード 0 で終わる。
- `SKILL.md` がない、または `name` が違うときは、消さずに終了コード 1、`error.code` が `not-our-skill` で終わる（ほかのものを消さないため）。

### スキルの中身

`SKILL.md` には次を書く。

- いつ使うか: banger.page の資料の URL から、読み上げ付きの動画を作る・YouTube に上げる依頼のとき。
- 手順: `banger2movie fetch <URL> --json` → `script.yaml` の各スライドの `text`・`notes` とスライドの画像を見て `narration` を書く → `banger2movie validate <dir> --json` で誤りと未記入がないことを確かめる → `banger2movie render <dir> --json` → 動画のパスを人に示し、確かめてもらう → 人が上げてよいと言ったときだけ `banger2movie upload <dir>`。
- 台本の書き方: `source.lang` の言語で書く。資料・ノートに書かれていない事実を足さない。1枚あたり数文にする。話者に合わせた口調にする（ずんだもんなら語尾を「〜のだ」「〜なのだ」にする）。`overview` などの `skip: true` のスライドには書かなくてよい。
- `script.yaml` の項目と決まり（[script.md](script.md) の「項目の決まり」と同じ内容）。
- 他人の資料かもしれないときの注意（[fetch.md](fetch.md)）: 注意が出たら、その文言をそのまま人に示し、人が進めてよいと言うまで `--yes` を付けない。
- 公開範囲: 人の指示がなければ `upload` に `--privacy` を付けない（非公開で上げる）。
- 終了コードと `--json` の形（[cli.md](cli.md)）。終了コード 3 で `confirmation-required` のときは、`warnings` と `error.message` を人に示し、人が了承してから `--yes` を付けて実行し直す。`authorization-required` のときは、人に端末で `banger2movie upload <dir>` を実行して認可してもらう。

## 受け入れ条件

- **SKILL-001**: `HOME` を一時フォルダにして `skill install` したとき、`<HOME>/.claude/skills/banger2movie/SKILL.md` ができ、frontmatter の `name` が `banger2movie`、`version` が `package.json` の `version` になる
- **SKILL-002**: `--project` を付けて `skill install` したとき、今のディレクトリの `.claude/skills/banger2movie/SKILL.md` ができ、`HOME` の下には何もできない
- **SKILL-003**: 入れ済みの状態でもう一度 `skill install --json` したとき、`status` が `unchanged` になり、`SKILL.md` の更新日時が変わらない
- **SKILL-004**: 中身の違う `SKILL.md` があるとき、`skill install --json`（`--yes` なし）は終了コード 3、`error.code` が `confirmation-required` になり、`SKILL.md` は変わらない。`--yes` を付けたときは置き換わり、`status` が `updated` になる
- **SKILL-005**: 入れたあと `skill uninstall` したとき、スキルのフォルダがなくなる
- **SKILL-006**: スキルのフォルダに `name: other` の `SKILL.md` があるとき、`skill uninstall` は終了コード 1、`error.code` が `not-our-skill` になり、フォルダは残る
- **SKILL-007**: 入れた `SKILL.md` に、`fetch`・`validate`・`render`・`upload` のコマンド、`narration`、「事実を足さない」旨、「のだ」の口調、他人の資料の注意で人の了承なしに `--yes` を付けないこと、人が確かめてから `upload` することが書かれている
- **SKILL-008**: 入れた `SKILL.md` に、[script.md](script.md) の「項目の決まり」の表のすべての項目名が書かれている
