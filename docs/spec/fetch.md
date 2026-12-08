# 資料の取得

## 概要

`banger2movie fetch <URL>` は、banger.page に公開された資料のページをヘッドレスブラウザで開き、資料本体（ページの中の iframe に表示される HTML）とその情報を作業フォルダに保存する。保存した資料本体から、ストップ（カメラが止まる点。動画では1枚のスライドになる）ごとのテキストとスピーカーノートを取り出す。続けてスライドを画像にし（[snapshot.md](snapshot.md)）、`script.yaml` の下書きを書く（[script.md](script.md) の「fetch が作る下書き」）。

banger.page への負荷を抑えるため、取得は1件ずつ行い、取得したものはキャッシュして使い回す。資料は、ふつうの閲覧者がブラウザで見るのと同じ公開ページから読む。

まだ公開していない資料は、手元の資料のフォルダを `banger2movie fetch <パス>` に渡して取得する（「手元の資料」）。このときは banger.page にアクセスしない。CLI は banger.page の認証を持たない。

## 用語

- **資料の URL**: `https://banger.page/<ユーザー名>/<スラッグ>`、または版を指定した `https://banger.page/<ユーザー名>/<スラッグ>/v/<版>`。末尾の `/`、クエリ、`#` 以降は無視する。
- **ユーザー名**: 資料の URL の1つ目の区切り。資料の作者を表す。URL の表記のまま使い、大文字と小文字を変えない。
- **スラッグ**: 資料の URL の2つ目の区切り。URL の表記のまま使う。
- **版**: 資料の版の番号（1以上の整数）。URL で指定がなければ、ページが表示する最新の版。
- **資料本体**: ページの `iframe#deck` の中に読み込まれる HTML（`bang-root` を持つ）。
- **ストップ**: 資料本体の `bang-path` の中の `bang-stop`。文書の順に1から番号を振る。
- **手元の資料**: `fetch` に資料の URL の代わりに渡す、手元の banger の資料（入口の `index.html` と、それが読む画像などのファイルを持つフォルダ）。「手元の資料」の節で扱う。
- **作業フォルダの中身（取得の分）**: `source/page.json`（資料の情報）、`source/deck.html`（資料本体）。資料本体が読み込む画像やフォントなどのファイルは保存しない（画像化は資料のページを開いた同じ回に行う。[snapshot.md](snapshot.md)）。

## 振る舞い

### URL の受け付け

- 資料の URL の形に合わないもの（banger.page 以外のホスト、`http:`、区切りが足りない・多い、`/tags` などのサイトのページ、`/v/` のあとが1以上の整数でないもの（`/v/0`・`/v/abc` など））は、取得を始めずに終了コード 2、`error.code` が `unsupported-url` で終わる。
- URL の形の判定は文字列だけで行う。接続先は、環境変数 `BANGER2MOVIE_BANGER_ORIGIN` があればその origin に置き換える（[operations.md](operations.md)）。
- ページが 404 のときは終了コード 1、`error.code` が `not-found`。ページに `iframe#deck` がないときは終了コード 1、`error.code` が `deck-not-found`。
- 資料のページを開いてから、資料本体が `bang-root` を持つまで最大 30 秒待つ。超えたときは終了コード 1、`error.code` が `deck-not-found`、`error.message` が `資料本体が読み込まれませんでした（30 秒）` で終わる。

### 資料の情報

ページから次を読み、`source/page.json` に保存する。キーはこの順に並べ、インデント 2 の JSON で書き、末尾に改行を置く。

- `url`: 資料の正規の URL `https://banger.page/<ユーザー名>/<スラッグ>/v/<版>`。版を指定しない URL でも、解決した版を含める
- `user`・`slug`・`version`: ユーザー名・スラッグ・版（`version` は整数）
- `title`: 資料の題名（ページの資料の見出し `header.deck-head h1` のテキスト）
- `lang`: 使った言語（`--lang`、省略時は資料の `languages` の最初、`languages` のない資料は資料本体の `<html lang>`、それもなければ `ja`）
- `author`: 作者の表示名（ページの作者の欄 `header.deck-head a.author` の表示名。PRO などのバッジの文字は含めない）
- `fetchedAt`: 取得した日時（ISO 8601、UTC）

版は、ページの `iframe#deck` の `src`（`https://<資料本体の origin>/<スラッグ>/v<版>/`）から知る。

### 資料本体の保存とキャッシュ

- 資料本体の DOM を、読み込みが終わった時点の HTML として `source/deck.html` に保存する。中身は `iframe#deck` の文書の `documentElement` の HTML で、先頭に `<!doctype html>` を置く。
- `source/` は一時フォルダに作ってから置き換える。取得が途中で失敗したときは、途中のファイルも `script.yaml` も残さない。
- **キャッシュが使えるとき**: 作業フォルダの `source/page.json` のユーザー名・スラッグ・版・言語（`lang`）が今回と同じで、`source/deck.html` と全ストップのスライドの画像（[snapshot.md](snapshot.md)）がそろっているとき。このときは資料のページをブラウザで開かず、保存したものを使う。`--refresh` を付けたときは使わない。
- 版を指定しない URL では、最新の版を知るために、資料のページの HTML を HTTP で1回だけ読み、`iframe#deck` の `src` の版を見る（このときはブラウザを開かず、資料本体を読み込まない）。
- キャッシュが使えないときは、資料のページをヘッドレスブラウザで1回だけ開き、その同じ回で資料本体の保存と画像化を行う。
- 同時に複数の資料を取得しない。
- 作業フォルダに `script.yaml` があるときは `--force` が要る（「作業フォルダに台本があるとき」）。そのため、同じ作業フォルダでキャッシュを使うのは `--force` を付けたときになる。

### ストップごとのテキスト

`source/deck.html` から、ストップごとに次を取り出す（ブラウザを使わずに HTML から読む）。

- **元のテキスト**: ストップが見せる `bang-frame`（`frame` 属性の `id` の要素）の中のテキスト。子の `bang-frame` と `bang-notes` の中は含めない。空白は1つにまとめ、ブロック要素（`p`・`div`・`h1`〜`h6`・`li`・`br` など）の区切りは改行1つにし、前後の空白は除く。`overview` のストップでは空にする。
- **ノート**: ストップの中の `bang-notes` のテキスト（空白と改行の扱いは元のテキストと同じ）。なければ空。
- 資料が複数の言語を持つ（`bang-root` に `languages` がある）とき、`--lang <言語>` の言語（省略時は `languages` の最初）の要素と、`lang` のない要素だけを使う。`languages` にない言語を `--lang` に指定したときは、`script.yaml` を書かずに終了コード 1、`error.code` が `lang-not-found` で終わり、`error.message` に資料の言語の一覧を `使える言語: ja, en` の形で書く。
- `languages` のない資料に `--lang` を付けたときは、`--lang` を使わずに続け、標準エラーに `注意: この資料は複数の言語を持たないため --lang は使いません` を出す。`--json` のときはこの文言を `warnings` に入れる。

### 他人の資料かもしれないときの注意

banger.page の規約では、資料の著作権は作った人に残り、第三者への再利用は許諾されていない。そこで、資料のユーザー名が使う人自身のユーザー名（[cli.md](cli.md) の「設定」）と一致しないとき、または使う人のユーザー名が設定されていないときは、次の注意を出す。

```
注意: この資料（<資料の URL>）の作者は @<ユーザー名> です。banger.page の規約では、資料の著作権は作者に残り、
第三者による再利用は許諾されていません（https://banger.page/terms）。動画にして公開してよいか、作者の許諾を確かめてください。
```

- `<資料の URL>` は `page.json` の `url` と同じ正規の形（版を含む）、`<ユーザー名>` は資料の URL の表記のまま書く。
- 注意は資料の情報を読んだあと、資料本体の保存より前に標準エラーに出し、確認を求める（[cli.md](cli.md) の「確認」）。確認の問いは `この資料を取得して動画にしてよいですか? [y/N] `（末尾に改行を置かない）。
- 順序は、資料の情報を知る（版を指定した URL では URL から、版を指定しない URL では最新の版を知る HTTP の1回のあと）→ 注意を出す → 確認 → 資料のページをブラウザで開いて資料本体の保存と画像化、とする。確認が済むまで資料のページをブラウザで開かず、資料本体を読み込まない。
- キャッシュを使うとき（「資料本体の保存とキャッシュ」）も、注意と確認を出す。このときの資料の情報は保存した `source/page.json` から読む。
- 確認で `y` 以外のとき、または確認が要るのに尋ねられず終了コード 3（`confirmation-required`）で終わるときは、作業フォルダに何も書かない（`source/`・`slides/`・`script.yaml` を作らず、すでにあるものも変えない）。
- `--yes` を付けたときは確認を省くが、注意の文言は必ず標準エラーに出す。
- `--json` のときは、注意の文言（上の2行を改行 `\n` でつないだ1つの文字列）を必ず `warnings` に入れる。成功したときも、`--yes` がなく終了コード 3（`confirmation-required`）で終わるときも入れる（エージェントがその文言をそのまま人に示すため。[skill.md](skill.md)）。`--json` のときも注意は標準エラーに出す（[cli.md](cli.md) の「出力」）。
- 標準入力が TTY でなく、`--yes` がないときは、確認を尋ねずに終了コード 3、`error.code` が `confirmation-required` で終わる（[cli.md](cli.md) の「確認」）。このときも注意は標準エラーに出す。
- ほかの注意（`--lang` を使わない旨など）があるときは、`warnings` にどちらも入れ、他人の資料の注意を先に置く。
- ユーザー名が一致するときは、注意も確認も出さない。比べるときは大文字と小文字を区別しない。使う人のユーザー名が未設定なら一致しないものとして扱う。

### 作業フォルダに台本があるとき

作業フォルダにすでに `script.yaml` があるときは、banger.page にアクセスする前に（ブラウザを探す・開く前、HTTP で読む前に）、上書きせずに終了コード 1、`error.code` が `script-exists` で終わる（人やエージェントが書いた台本を消さないため）。`--force` を付けたときだけ書き直す。

### 読み上げの指定

`--engine <voicevox|gemini|irodori>` と `--speaker <名前>` で、下書きの `script.yaml` の `voice` を決める（書く値は [script.md](script.md) の「fetch が作る下書き」）。資料の URL と手元の資料のどちらでも同じに働く。

- `--engine` に `voicevox`・`gemini`・`irodori` 以外の値、または `--speaker` に空文字を渡したときは、使い方の誤りとして、取得を始めずに（ブラウザを探す・開く前、HTTP で読む前に）終了コード 2、`error.code` が `usage-error` で終わり、`script.yaml` を作らない。`--engine` の誤りの `error.message` は `使えるエンジン: voicevox, gemini, irodori` を含む。
- `--engine irodori` に `--speaker <名前>` を付けたときも、使い方の誤りとして、取得を始めずに（作業フォルダに `script.yaml` があるかの確認、ブラウザを探す・開くこと、HTTP で読むことより前に）終了コード 2、`error.code` が `usage-error`、`error.message` が `irodori では --speaker を指定できません` で終わり、`script.yaml` を作らない（Irodori-TTS には話者の名前がないため）。
- `fetch` は、`--speaker` の名前が使えるかを確かめない（VOICEVOX にも Gemini にも Irodori-TTS のサーバにもつながず、`GEMINI_API_KEY` も `IRODORI_URL` も読まない）。確かめるのは `render` のとき（[tts.md](tts.md)）。
- 省いたときは `voicevox` の既定の値で書く。

### 手元の資料

まだ banger.page に公開していない資料も、手元の資料のフォルダから取得できる。`banger2movie fetch <パス>` の `<パス>` が `http://`・`https://` で始まらないときは、手元の資料として扱う。資料の URL の振る舞い（ほかの節）は変えない。

- **受け付けるもの**: 中に `index.html` のあるフォルダ、または拡張子が `.html` のファイル。フォルダを渡したときは、そのフォルダが **資料のフォルダ**、`index.html` が入口になる。ファイルを渡したときは、そのファイルのあるフォルダが資料のフォルダ、そのファイルが入口になる。パスが存在しない、フォルダに `index.html` がない、`.html` でないファイルのときは、取得を始めずに終了コード 2、`error.code` が `target-not-found`、`error.message` に渡されたパスを含めて終わる。
- **banger.page にアクセスしない**: 手元の資料では、banger.page（`BANGER2MOVIE_BANGER_ORIGIN` を含む）に要求を送らない。資料が CDN などから読むランタイム・フォント・画像は、ブラウザがふつうに読む。
- **資料のフォルダを配る**: 資料のフォルダを、`127.0.0.1` の空いているポートで、読み取りだけの HTTP（`GET`・`HEAD`）で配る。配るのはフォルダの中のファイルだけで、フォルダの外を指すパス（`..` やシンボリックリンクでフォルダの外に出るもの）と、区切りのどれかが `.` で始まるパス（`.banger/deck.json` などのドットファイル・ドットフォルダ）には 404 を返す。この HTTP は、取得が成功しても失敗しても、`fetch` が終わる前に必ず閉じる。
- **開き方**: ヘッドレスブラウザで入口の HTML を直接開く（`--lang` を付けたときは `?lang=<言語>` を付けて開く）。資料本体が `bang-root` を持つまで最大 30 秒待ち、超えたときは資料の URL のときと同じく `deck-not-found` で終わる。資料本体の保存（`source/deck.html` は開いた文書の `documentElement` の HTML）、ストップごとのテキスト、画像化（[snapshot.md](snapshot.md)）は資料の URL のときと同じで、ブラウザで開くのは1回だけにする。
- **作業フォルダに台本があるとき**: 資料の URL のときと同じく、ブラウザを探す・開く前に `script-exists` で終わる（「作業フォルダに台本があるとき」）。
- **他人の資料の注意を出さない**: 手元の資料は使う人自身の資料なので、「他人の資料かもしれないときの注意」の注意も確認も出さない（`--user` が使う人のユーザー名と違っても出さない）。

#### 手元の資料の情報

`source/page.json` のキーと並びは「資料の情報」と同じで、末尾に `local`・`contentHash` を足す。値は次のとおり。

- `url`: `--url <公開予定の URL>` があればその URL。`--url` の値は「URL の受け付け」と同じ決まりで判定し、合わなければ取得を始めずに終了コード 2、`error.code` が `unsupported-url` で終わる。書く値は渡した URL から末尾の `/`・クエリ・`#` 以降を除いたもの。`--url` がなければ `local:<資料のフォルダの絶対パス>`。
- `user`: `--user <名前>` があればその名前、なければ使う人のユーザー名（[cli.md](cli.md) の「設定」）。どちらもないときは、取得を始めずに（ブラウザを探す・開く前に）終了コード 2、`error.code` が `username-required` で終わり、`error.message` に `--user <名前>` か `banger2movie config set username <名前>` で指定するよう書く。
- `slug`: 資料のフォルダの `.banger/deck.json` に空でない文字列の `slug` があればその値、なければ資料のフォルダの名前。
- `version`: `0`（手元の資料には版がない）。
- `title`: 資料本体の `<title>` のテキストから、末尾の ` — banger.page`（前後の空白と `—`・`-`・`|` の区切りを含む）を除いたもの。`<title>` がないか空なら、最初の `bang-title` のテキスト。それもなければ資料のフォルダの名前。
- `lang`: 「資料の情報」と同じ。
- `author`: `user` と同じ値。
- `fetchedAt`: 「資料の情報」と同じ。
- `local`: `true`。
- `contentHash`: 資料のフォルダの中のファイル（ドットファイルとドットフォルダの中を除く。配る HTTP が返すものと同じ範囲）の、相対パスと内容から求めた SHA-256（16進の小文字）。1つのファイルの内容が変わる、ファイルが増える・減る・名前が変わると値が変わる。

資料の URL を取得したときの `source/page.json` には `local`・`contentHash` を書かない。`--url`・`--user` は手元の資料のときだけ使えるオプションで、資料の URL と一緒に渡したときは取得を始めずに終了コード 2、`error.code` が `usage-error` で終わる。

#### 手元の資料のキャッシュ

- **キャッシュが使えるとき**: 作業フォルダの `source/page.json` の `local` が `true` で、`contentHash` と `lang` が今回と同じで、`source/deck.html` と全ストップのスライドの画像がそろっているとき（資料の版の代わりに `contentHash` を比べる）。このときはブラウザを開かず、資料のフォルダを配る HTTP も立てず、保存したものを使う。`source/page.json` と `script.yaml` の `source` は今回の `url`・`user`・`slug`・`title`・`author`・`fetchedAt` で書き直す。`--refresh` を付けたときは使わない。
- キャッシュが使えないときは、資料のフォルダを開いて保存と画像化をやり直す（[snapshot.md](snapshot.md) の描き直し）。

#### 手元のパスを外に出さない

`source.url` が `local:` で始まるとき、資料のフォルダのパスは `source/page.json`・`script.yaml` の `source.url` と、`--json` の出力の `source.url` にだけ書く。`render` の `description.txt` には書かない（[video.md](video.md) の「説明欄の文章」）。YouTube に上げる前には、資料を公開してから `script.yaml` の `source.url` を公開後の URL に直し、`render` をやり直す（説明欄の `元の資料:` の行を入れるため）。

### `--json` の出力

成功したとき、`{"ok": true, "dir": "<作業フォルダの絶対パス>", "script": "<script.yaml の絶対パス>", "slides": <ストップの数>, "source": {<page.json の中身>}}` を出す。注意があるときは `warnings` を加える（[cli.md](cli.md)）。手元の資料のときも同じ形で、`source` に `local`・`contentHash` が入る。

### 実際のページで確かめていない前提

ページの読み方は、実際の banger.page（2026-12-02、`https://banger.page/banger/intro` をブラウザで開いて確認）の DOM に合わせている（題名 `header.deck-head h1`、作者の表示名 `header.deck-head a.author .identity-name strong`、`iframe#deck` の `src` の `/<スラッグ>/v<版>/`、`bang-root[languages]`、`bang-stop` の中の `bang-notes`）。次は確かめておらず、違っていれば取得の失敗（`deck-not-found` など）か、テキストの取り出し漏れとして表に出る。

- 版を指定しない URL の資料のページを HTTP で読んだ HTML（JavaScript を動かす前）に `iframe#deck` があること。
- 複数の言語を持つ資料が、言語ごとの要素を `lang` 属性で表すこと。
- `overview` が値のない属性であること（属性があれば `overview` のストップとみなす）。
- 作者の欄に `.identity-name strong` がないときは、`a.author` のテキスト全体を表示名とする。

## 受け入れ条件

- **FETCH-001**: `https://example.com/a/b`・`http://banger.page/a/b`・`https://banger.page/a`・`https://banger.page/tags` を渡したとき、どれもページにアクセスせずに終了コード 2、`error.code` が `unsupported-url` になる
- **FETCH-002**: `https://banger.page/alice/talk/`・`https://banger.page/alice/talk?x=1#stop=3` を渡したとき、`page.json` の `user` が `alice`、`slug` が `talk` になる
- **FETCH-003**: `https://banger.page/alice/talk/v/2` を渡したとき、`page.json` の `version` が `2` になり、版 2 の資料本体が保存される
- **FETCH-004**: 存在しない資料の URL を渡したとき、終了コード 1、`error.code` が `not-found` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-005**: 取得に成功したとき、`source/page.json` に `url`・`user`・`slug`・`version`・`title`・`author`・`lang`・`fetchedAt` があり、`source/deck.html` に `bang-root` がある
- **FETCH-006**: 版を指定した URL で2回 `fetch` したとき（2回目は `--force` 付き）、2回目は模したサーバーへの要求が0回で、`source/deck.html` の更新日時が変わらない。`--refresh` も付けたときは資料のページが開かれ、`source/deck.html` が書き直される
- **FETCH-007**: 3つのストップ（2つ目は `bang-notes` 付き、3つ目は `overview`）を持つ資料を取得したとき、1つ目の元のテキストはそのフレームのテキスト、2つ目のノートは `bang-notes` のテキスト、3つ目の元のテキストは空になる
- **FETCH-008**: フレームに子の `bang-frame` があるとき、親のストップの元のテキストに子のテキストが含まれない
- **FETCH-009**: `languages="ja en"` の資料を `--lang en` で取得したとき、元のテキストとノートに `lang="ja"` の要素のテキストが含まれず、`lang="en"` と `lang` のない要素のテキストが含まれる
- **FETCH-010**: 使う人のユーザー名が `alice` で `https://banger.page/bob/talk` を `--yes` 付きで取得したとき、標準エラーに `@bob` と `https://banger.page/terms` を含む注意が出る。`--json` も付けたときは `warnings` にも同じ文言が入る
- **FETCH-011**: 使う人のユーザー名が設定されていないとき、どの資料でも FETCH-010 の注意が出る
- **FETCH-012**: 使う人のユーザー名が `Alice` で `https://banger.page/alice/talk` を取得したとき、注意も確認も出ない
- **FETCH-013**: FETCH-010 の場面で、端末から確認に `n` と答えたとき、終了コード 1 になり、作業フォルダに `source/deck.html` と `script.yaml` を作らない
- **FETCH-014**: 作業フォルダに `script.yaml` があるとき、`--force` なしで `fetch` すると、模したサーバーへの要求が0回で、終了コード 1、`error.code` が `script-exists` になり、`script.yaml` の中身は変わらない
- **FETCH-015**: `--json` 付きで成功したとき、出力に `dir`・`script`・`slides`（ストップの数）・`source` がある
- **FETCH-016**: ページはあるが `iframe#deck` がないとき、終了コード 1、`error.code` が `deck-not-found` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-017**: FETCH-010 の場面で `--json` を付けて `--yes` がないとき、終了コード 3、`error.code` が `confirmation-required` になり、`warnings` に `@bob` と `https://banger.page/terms` を含む注意の文言が入る
- **FETCH-018**: 版 1 で取得した作業フォルダで、版 2 の URL を `--force` 付きで取得したとき、資料のページが開かれ、`page.json` の `version` が `2` になり、スライドの画像が版 2 のものに描き直される。`--lang` を変えたときも同じく描き直される
- **FETCH-019**: `languages="ja en"` の資料を `--lang fr` で取得したとき、終了コード 1、`error.code` が `lang-not-found` になり、`script.yaml` を作らない
- **FETCH-020**: `languages` のない資料を `--lang en --json` で取得したとき、終了コード 0 になり、`warnings` に `注意: この資料は複数の言語を持たないため --lang は使いません` が入る
- **FETCH-021**: `https://banger.page/alice/talk/v/0`・`https://banger.page/alice/talk/v/abc` を渡したとき、どれもページにアクセスせずに終了コード 2、`error.code` が `unsupported-url` になる
- **FETCH-022**: 最新の版が 2 の資料を版の指定のない `https://banger.page/alice/talk` で取得したとき、`page.json` の `version` が `2`、`url` が `https://banger.page/alice/talk/v/2` になり、版 2 の資料本体が保存される
- **FETCH-023**: 資料本体が `bang-root` を持たないまま 30 秒たったとき、終了コード 1、`error.code` が `deck-not-found`、`error.message` が `資料本体が読み込まれませんでした（30 秒）` になり、作業フォルダに `source/deck.html` と `script.yaml` を作らない
- **FETCH-024**: `languages="ja en"` の資料を `--lang fr --json` で取得したとき、`error.message` に `使える言語: ja, en` が含まれる
- **FETCH-025**: 3つのストップを持つ手元の資料のフォルダ（`index.html` を持ち、ランタイムを外から読まない）を `--user alice` 付きで取得したとき、模した banger.page のサーバーへの要求が0回で、終了コード 0 になり、`slides/001.png`〜`slides/003.png`（どれも 1920x1080 の PNG）と、`bang-root` を持つ `source/deck.html` と `script.yaml` ができ、`script.yaml` の `source.user` が `alice`、`source.url` が `local:` で始まり、`source.version` が `0`、`source.local` が `true` になる
- **FETCH-026**: 使う人のユーザー名が設定されていない状態で、手元の資料のフォルダを `--user` なしで取得したとき、終了コード 2、`error.code` が `username-required` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-027**: 手元の資料のフォルダを `--url https://banger.page/alice/talk` 付きで取得したとき、`page.json` と `script.yaml` の `source.url` が `https://banger.page/alice/talk` になる
- **FETCH-028**: 手元の資料のフォルダを `--url https://example.com/x` 付きで取得したとき、終了コード 2、`error.code` が `unsupported-url` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-029**: 使う人のユーザー名が `bob` の状態で、手元の資料のフォルダを `--user alice --json` 付き（`--yes` なし）で取得したとき、終了コード 0 になり、標準エラーと `warnings` に `https://banger.page/terms` を含む注意が出ない
- **FETCH-030**: 手元の資料のフォルダを取得した作業フォルダで、同じフォルダを `--force` 付きでもう一度取得したとき、中身が変わっていなければスライドの画像の更新日時が変わらない。`index.html` を変えて（ストップの背景色を変えるなど）`--force` 付きで取得したときは、画像が描き直されて新しい見た目になり、`page.json` の `contentHash` が変わる
- **FETCH-031**: 手元の資料のフォルダを配る HTTP に、フォルダの外を指すパス（`/../x`）とドットファイル（`/.banger/deck.json`）を求めたとき、どちらも 404 が返り、`/index.html` には 200 で中身が返る
- **FETCH-032**: `.banger/deck.json` に `{"slug": "talk"}` を持ち、`<title>` が `My Talk — banger.page` の手元の資料のフォルダを取得したとき、`page.json` の `slug` が `talk`、`title` が `My Talk` になる。`.banger/deck.json` のないフォルダ `my-deck` を取得したとき、`slug` が `my-deck` になる
- **FETCH-033**: 存在しないパス、または `index.html` のないフォルダを `fetch` に渡したとき、終了コード 2、`error.code` が `target-not-found` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-034**: 資料の URL に `--user alice` または `--url https://banger.page/alice/talk` を付けて取得したとき、ページにアクセスせずに終了コード 2、`error.code` が `usage-error` になる
- **FETCH-035**: FETCH-010 の場面で版を指定した URL を取得した作業フォルダで、同じ URL を `--force --yes` 付きでもう一度取得したとき（キャッシュを使うとき）、模したサーバーへの要求が0回で、標準エラーに `@bob` と `https://banger.page/terms` を含む注意が出る。`--yes` の代わりに `--json` を付けたときは、終了コード 3、`error.code` が `confirmation-required` になり、`warnings` に同じ注意の文言が入り、`source/`・`slides/`・`script.yaml` の中身が変わらない
- **FETCH-036**: FETCH-010 の場面で、`--yes` も `--json` もなく標準入力が TTY でないとき、終了コード 3 になり、標準エラーに `@bob` と `https://banger.page/terms` を含む注意と `確認が要りますが端末がありません。--yes を付けて実行し直してください` が出る。版を指定した URL では模したサーバーへの要求が0回で、作業フォルダに `source/`・`slides/`・`script.yaml` を作らない
- **FETCH-037**: FETCH-010 の場面で、`--yes` を付けずに端末から確認に `y` と答えたとき、標準エラーに注意と `この資料を取得して動画にしてよいですか? [y/N] ` が出て、終了コード 0 になり、`source/deck.html` と `script.yaml` ができる
- **FETCH-038**: 使う人のユーザー名が `alice` で、最新の版が 2 の資料を版の指定のない `https://banger.page/bob/talk` で `--yes --json` 付きで取得したとき、`warnings` の注意の文言に `https://banger.page/bob/talk/v/2` と `@bob` が含まれる
- **FETCH-039**: 使う人のユーザー名が `alice` で、`languages` のない `https://banger.page/bob/talk/v/1` を `--lang en --yes --json` 付きで取得したとき、`warnings` が2つになり、1つ目が `@bob` を含む他人の資料の注意、2つ目が `注意: この資料は複数の言語を持たないため --lang は使いません` になる
- **FETCH-040**: FETCH-010 の場面で `--json` を付けて `--yes` がないとき、模したサーバーに資料本体の要求がなく、作業フォルダに `source/`・`slides/`・`script.yaml` を作らない
- **FETCH-041**: 資料の URL と手元の資料のフォルダのそれぞれに `--engine nope` を付けて `fetch` したとき、模した banger.page のサーバーへの要求が0回で、終了コード 2、`error.code`（`--json` 付き）が `usage-error` になり、作業フォルダに `script.yaml` を作らない
- **FETCH-042**: 資料の URL と手元の資料のフォルダのそれぞれを `--engine gemini --speaker ずんだもん` 付きで、`GEMINI_API_KEY` なしで `fetch` したとき、終了コード 0 で `script.yaml` ができ、`voice.engine` が `gemini`、`voice.speaker` が `ずんだもん` になる
- **FETCH-043**: 資料の URL と手元の資料のフォルダのそれぞれを、`IRODORI_URL` をつながらない先にして `fetch --engine irodori` で取得したとき、終了コード 0 で、`script.yaml` の `voice` が `engine: irodori`・`speed: 1.0`・`voiceCaption: 落ち着いた、聞き取りやすい女性の声`・`styleCaption: 穏やかに、はっきりと話す` を持ち、`speaker`・`style`・`instruction`・`model` を持たず、その `script.yaml` を `validate` すると誤りがない。それぞれに `--engine irodori --speaker X` を付けたときは、模した banger.page のサーバーへの要求が0回で、終了コード 2、`error.code`（`--json` 付き）が `usage-error`、`error.message` が `irodori では --speaker を指定できません` になり、作業フォルダに `script.yaml` を作らない。すでに `script.yaml` がある作業フォルダでも、`error.code` は `usage-error` になり、その `script.yaml` は変わらない。`--engine nope` を付けたときは、`error.message` が `使えるエンジン: voicevox, gemini, irodori` を含む
