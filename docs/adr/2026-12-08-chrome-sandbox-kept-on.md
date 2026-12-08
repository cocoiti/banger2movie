---
status: accepted
domain: snapshot
summary: ブラウザはサンドボックスを切らずに起動し（--no-sandbox を既定にせず、失敗しても付け直さず、切るための設定や環境変数も持たない）、起動できないときは browser-failed の案内で別の Chrome や環境へ導く。Ubuntu の入れ方の案内は Google Chrome の .deb にする
related: [docs/spec/snapshot.md, src/fetch/page.ts, src/fetch/chrome.ts, src/commands/fetch.ts]
---

# ブラウザはサンドボックスを切らずに起動し、起動できないときは案内で導く

## 背景

`fetch` はシステムの Chrome か Chromium を puppeteer-core で起動し、banger.page の資料（他人が書いた HTML と JavaScript を含む）を開く。root やコンテナなどサンドボックスが使えない環境では、Chrome は起動で落ちる。これまでは `browser-failed` の理由の 1 行だけが出て、次に何をすればよいか分からなかった。入れ方の案内は `Ubuntu: sudo apt install chromium-browser` だった（Issue #62）。

公式の資料で確かめたこと（2026-12-08）:

- https://pptr.dev/troubleshooting : サンドボックスが使えないと `No usable sandbox!` で落ちる。`--no-sandbox` は開く中身を完全に信頼できるときだけで、サンドボックスなしで動かすことは強く非推奨。Ubuntu 23.10 以降の AppArmor の決まりは安定版の Chrome にだけ当たり、ほかのバイナリのユーザー名前空間を止める。
- https://support.google.com/chrome/answer/95346 : Linux は .deb（x86-64・arm64）を落として入れる。64-bit の Ubuntu 18.04 以降が対象。入れるとパッケージ管理に足されて更新される。
- https://packages.ubuntu.com/noble/chromium-browser : Ubuntu の `chromium-browser` は「Transitional package - chromium-browser -> chromium snap」（snap への転送）。
- **未確認**: snap 版の Chromium が puppeteer から起動できないこと（https://snapcraft.io/chromium にも pptr.dev にも記述がない。実機でも確かめていない）。Google Chrome の .deb を Ubuntu の実機に入れて `fetch` が通ることも、この PR では確かめていない（CI の ubuntu-latest には Google Chrome が入っていて、そこで受け入れテストが通る）。

## 決定

- `puppeteer.launch` に `--no-sandbox` を付けない。起動に失敗しても付け直して再試行しない。
- サンドボックスを切るための設定・環境変数・オプションを作らない。作るなら、人の決定と、これを置き換える ADR が要る。
- 起動できないときは `browser-failed` で終わり、標準エラーに 3 行の案内（`CHROME_PATH` で別の Chrome、root・コンテナでは起動できないことがある、Ubuntu は Google Chrome の .deb）を出す。snap 版については未確認なので「起動できないことがあります」と書く。
- 見つからないときの Ubuntu の入れ方の案内は、Google の公式の手順の `https://www.google.com/chrome/` の .deb にする。探す順（`PATH` の `chromium`・`chromium-browser` を含む）は変えない。

## 却下した案

1. `--no-sandbox` を既定にする: 開くのは他人が書いた資料で、信頼できる中身ではない。Puppeteer も強く非推奨としている。
2. 失敗したら `--no-sandbox` を付けて再試行する: 使う人が知らないうちにサンドボックスなしで他人の資料を開くことになる。
3. 環境変数（例 `BANGER2MOVIE_NO_SANDBOX`）で切れるようにする: コンテナでは便利だが、案内に書けば安易に使われる。危険を使う人に負わせる判断なので、人の決定なしには足さない。
4. Ubuntu の案内を `sudo snap install chromium` にする: puppeteer から起動できるか未確認。AppArmor がユーザー名前空間を許すのは安定版の Chrome。
5. ブラウザを同梱する（puppeteer・Chrome for Testing）: 同梱しない決まり（snapshot.md）に反し、Ubuntu 23.10 以降では AppArmor でサンドボックスが使えない。

## 影響

- SNAP-012・SNAP-013・SNAP-014（SNAP-006・SNAP-009 は変えない）。`src/fetch/page.ts`（`launch`）、`src/fetch/chrome.ts`（案内の文言と `browserFailed`）、`src/commands/fetch.ts`（`--json` でも案内を標準エラーに出す）。
- root やコンテナで使う人は、root でない利用者で動かすなど、サンドボックスが使える環境を自分で用意する。
- 未確認の 2 点（snap 版の起動、.deb を入れた Ubuntu の実機）を確かめたら、案内の文言を見直す。
