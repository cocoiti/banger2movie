---
status: accepted
domain: operations
summary: 受け入れテストで標準入力を端末にするには、OS の script コマンドで擬似端末を作り、問いを見てから答えを送る。npm の依存は足さない
related: [docs/spec/operations.md, docs/spec/cli.md, docs/spec/fetch.md, docs/spec/upload.md, acceptance/helpers/cli.ts]
---

# 受け入れテストの端末（TTY）は OS の script コマンドで模す

## 背景

確認（cli.md の「確認」）は標準入力が TTY のときだけ尋ねる。端末から `y`・`n` と答える受け入れ条件（CLI-014・FETCH-013・FETCH-037）は、ビルドした CLI を子プロセスで動かし、その標準入力を本物の擬似端末にしないと確かめられない。CI は ubuntu-latest だけで流すが、開発機は macOS で、同じテストが両方で動く必要がある。upload の認可（#12）も同じ仕組みで端末を模す。

## 決定

- 擬似端末は OS の `script` コマンドで作る（`acceptance/helpers/cli.ts` の `Sandbox.runInTerminal`）。Linux（util-linux）は `script -qec <コマンドの文字列> /dev/null`、macOS（BSD）は `script -q /dev/null /bin/sh -c <コマンドの文字列>` と、引数の形だけを OS で分ける。どちらも子の終了コードを返す。
- macOS の `script` は標準入力がソケット（Node の `spawn` の pipe）だと `tcgetattr` で失敗するので、`/bin/cat` を挟んで本物のパイプにする。`cat` は入力が閉じるまで終わらないため、`script` の終了コードを fd 3 で受け取り、それを合図に入力を閉じる（問いが出ないまま CLI が終わってもテストが止まらない）。
- 答えは、擬似端末の出力に問い（`[y/N] `）が出てから1行送り、入力を閉じる。先に送ると、macOS では入力の終わり（VEOF）が答えより先に届くことがあった。
- CLI の標準出力は擬似端末を通さずファイルに書かせ、擬似端末の出力（CLI の標準エラーと答えのエコー）を `stderr` として返す。
- 2026-12-02 に macOS 26 と Debian bookworm（util-linux 2.38、ubuntu-latest の 2.39 と同じ ul_pty の実装）で、問いへの答えと終了コードの受け渡しを確かめた。どちらでも動くので、Linux だけで流すテストは作らない。

## 却下した案

- **node-pty**: ネイティブのアドオンで、入れるときに node-gyp とビルドの道具が要り、Node の版を上げるたびに壊れやすい。テストのためだけに重い依存を足すことになる。
- **Python の `pty.spawn`**: 両方で動くが、Node のプロジェクトのテストに Python の有無を前提として足すことになる。
- **テスト用の環境変数で `stdinIsTTY` を真にする**: 本物の端末の判定（`process.stdin.isTTY`）を通らず、製品のコードに抜け道を残す。
- **答えを先に送る（ファイルを標準入力にする）**: macOS で答えより先に入力の終わりが届き、確認が「入力の終わり」として中止された。

## 影響

- CLI-014・FETCH-013・FETCH-037、今後の upload の認可（UPLOAD の端末からの認可の条件）の受け入れテストは `Sandbox.runInTerminal` を使う。
- `/bin/sh`・`/bin/cat`・`/usr/bin/script` が要る。Windows では動かない（CI と開発機の対象外）。
