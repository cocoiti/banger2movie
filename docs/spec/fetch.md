# 資料の取得

## 概要

`banger2movie fetch <URL>` は、banger.page に公開された資料のページをヘッドレスブラウザで開き、資料本体（ページの中の iframe に表示される HTML）とその情報を作業フォルダに保存する。保存した資料本体から、ストップ（カメラが止まる点。動画では1枚のスライドになる）ごとのテキストとスピーカーノートを取り出す。続けてスライドを画像にし（[snapshot.md](snapshot.md)）、`script.yaml` の下書きを書く（[script.md](script.md) の「fetch が作る下書き」）。

banger.page への負荷を抑えるため、取得は1件ずつ行い、取得したものはキャッシュして使い回す。資料は、ふつうの閲覧者がブラウザで見るのと同じ公開ページから読む。

## 用語

- **資料の URL**: `https://banger.page/<ユーザー名>/<スラッグ>`、または版を指定した `https://banger.page/<ユーザー名>/<スラッグ>/v/<版>`。末尾の `/`、クエリ、`#` 以降は無視する。
- **ユーザー名**: 資料の URL の1つ目の区切り。資料の作者を表す。
- **スラッグ**: 資料の URL の2つ目の区切り。
- **版**: 資料の版の番号（1以上の整数）。URL で指定がなければ、ページが表示する最新の版。
- **資料本体**: ページの `iframe#deck` の中に読み込まれる HTML（`bang-root` を持つ）。
- **ストップ**: 資料本体の `bang-path` の中の `bang-stop`。文書の順に1から番号を振る。
- **作業フォルダの中身（取得の分）**: `source/page.json`（資料の情報）、`source/deck.html`（資料本体）。

## 振る舞い

### URL の受け付け

- 資料の URL の形に合わないもの（banger.page 以外のホスト、`http:`、区切りが足りない・多い、`/tags` などのサイトのページ）は、取得を始めずに終了コード 2、`error.code` が `unsupported-url` で終わる。
- ページが 404 のときは終了コード 1、`error.code` が `not-found`。ページに `iframe#deck` がないときは終了コード 1、`error.code` が `deck-not-found`。

### 資料の情報

ページから次を読み、`source/page.json` に保存する。

- `url`: 資料の URL（版の指定があればそれを含めた正規の形）
- `user`・`slug`・`version`: ユーザー名・スラッグ・版
- `title`: 資料の題名（ページの `h1` のテキスト）
- `author`: 作者の表示名（ページの作者の欄の名前）
- `fetchedAt`: 取得した日時（ISO 8601）

### 資料本体の保存とキャッシュ

- 資料本体の DOM を、読み込みが終わった時点の HTML として `source/deck.html` に保存する。
- 作業フォルダに同じユーザー名・スラッグ・版の `source/page.json` と `source/deck.html` がすでにあれば、banger.page にアクセスせずにそれを使う。`--refresh` を付けたときは取り直す。版を指定しない URL では、最新の版を知るためにページを1回だけ読む。
- 1回の `fetch` が banger.page のページを開くのは1回だけで、同時に複数の資料を取得しない。

### ストップごとのテキスト

`source/deck.html` から、ストップごとに次を取り出す（ブラウザを使わずに HTML から読む）。

- **元のテキスト**: ストップが見せる `bang-frame`（`frame` 属性の `id` の要素）の中のテキスト。子の `bang-frame` と `bang-notes` の中は含めない。空白は1つにまとめ、ブロックの区切りは改行にする。`overview` のストップでは空にする。
- **ノート**: ストップの中の `bang-notes` のテキスト。なければ空。
- 資料が複数の言語を持つ（`bang-root` に `languages` がある）とき、`--lang <言語>` の言語（省略時は `languages` の最初）の要素と、`lang` のない要素だけを使う。`languages` にない言語を `--lang` に指定したときは終了コード 2。

### 他人の資料かもしれないときの注意

banger.page の規約では、資料の著作権は作った人に残り、第三者への再利用は許諾されていない。そこで、資料のユーザー名が使う人自身のユーザー名（[cli.md](cli.md) の「設定」）と一致しないとき、または使う人のユーザー名が設定されていないときは、次の注意を出す。

```
注意: この資料（<資料の URL>）の作者は @<ユーザー名> です。banger.page の規約では、資料の著作権は作者に残り、
第三者による再利用は許諾されていません（https://banger.page/terms）。動画にして公開してよいか、作者の許諾を確かめてください。
```

- 注意は資料の情報を読んだあと、資料本体の保存より前に出し、確認を求める。確認で `y` 以外なら、作業フォルダに何も書かずに終了コード 1 で終わる。
- `--yes` を付けたときは確認を省くが、注意の文言は必ず出す（`--json` のときは `warnings` にも入れる）。
- ユーザー名が一致するときは、注意も確認も出さない。比べるときは大文字と小文字を区別しない。

### 作業フォルダに台本があるとき

作業フォルダにすでに `script.yaml` があるときは、上書きせずに終了コード 1、`error.code` が `script-exists` で終わる（人やエージェントが書いた台本を消さないため）。`--force` を付けたときだけ書き直す。

### `--json` の出力

成功したとき、`{"ok": true, "dir": "<作業フォルダの絶対パス>", "script": "<script.yaml の絶対パス>", "slides": <ストップの数>, "source": {<page.json の中身>}}` を出す。

## 受け入れ条件

- **FETCH-001**: `https://example.com/a/b`・`http://banger.page/a/b`・`https://banger.page/a`・`https://banger.page/tags` を渡したとき、どれもページにアクセスせずに終了コード 2、`error.code` が `unsupported-url` になる
- **FETCH-002**: `https://banger.page/alice/talk/`・`https://banger.page/alice/talk?x=1#stop=3` を渡したとき、`page.json` の `user` が `alice`、`slug` が `talk` になる
- **FETCH-003**: `https://banger.page/alice/talk/v/2` を渡したとき、`page.json` の `version` が `2` になり、版 2 の資料本体が保存される
- **FETCH-004**: 存在しない資料の URL を渡したとき、終了コード 1、`error.code` が `not-found` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-005**: 取得に成功したとき、`source/page.json` に `url`・`user`・`slug`・`version`・`title`・`author`・`fetchedAt` があり、`source/deck.html` に `bang-root` がある
- **FETCH-006**: 同じ版を2回 `fetch` したとき（2回目は `--force` 付き）、2回目は資料本体を取り直さない。`--refresh` を付けたときは取り直す
- **FETCH-007**: 3つのストップ（2つ目は `bang-notes` 付き、3つ目は `overview`）を持つ資料を取得したとき、1つ目の元のテキストはそのフレームのテキスト、2つ目のノートは `bang-notes` のテキスト、3つ目の元のテキストは空になる
- **FETCH-008**: フレームに子の `bang-frame` があるとき、親のストップの元のテキストに子のテキストが含まれない
- **FETCH-009**: `languages="ja en"` の資料を `--lang en` で取得したとき、元のテキストとノートに `lang="ja"` の要素のテキストが含まれず、`lang="en"` と `lang` のない要素のテキストが含まれる
- **FETCH-010**: 使う人のユーザー名が `alice` で `https://banger.page/bob/talk` を `--yes` 付きで取得したとき、標準エラーに `@bob` と `https://banger.page/terms` を含む注意が出る。`--json` も付けたときは `warnings` にも同じ文言が入る
- **FETCH-011**: 使う人のユーザー名が設定されていないとき、どの資料でも FETCH-010 の注意が出る
- **FETCH-012**: 使う人のユーザー名が `Alice` で `https://banger.page/alice/talk` を取得したとき、注意も確認も出ない
- **FETCH-013**: FETCH-010 の場面で、端末から確認に `n` と答えたとき、終了コード 1 になり、作業フォルダに `source/deck.html` と `script.yaml` を作らない
- **FETCH-014**: 作業フォルダに `script.yaml` があるとき、`--force` なしで `fetch` すると終了コード 1、`error.code` が `script-exists` になり、`script.yaml` の中身は変わらない
- **FETCH-015**: `--json` 付きで成功したとき、出力に `dir`・`script`・`slides`（ストップの数）・`source` がある
- **FETCH-016**: ページはあるが `iframe#deck` がないとき、終了コード 1、`error.code` が `deck-not-found` になり、作業フォルダに `script.yaml` を作らない
