---
status: accepted
domain: operations
summary: 動かす Node.js の最低版を 22.12 にして CI を 22 と 24 の行列で流し、@types/node は最低版のメジャーに合わせ、Vitest 5 系・puppeteer-core 25 系に上げる。TypeScript 7 は typescript-eslint が対応するまで上げない。2026-12-02-test-runner-vitest と 2026-12-02-headless-browser-puppeteer-core を置き換える
related: [docs/spec/operations.md, package.json, .github/workflows/test.yml, .github/dependabot.yml, vitest.config.ts, src/fetch/page.ts, src/fetch/chrome.ts]
---

# 動かす Node.js の最低版を 22.12 にする

## 背景

Node.js 20 は 2026-04 にサポートが終わった。Dependabot が出した puppeteer-core 25（`engines.node >=22.12.0`）と Vitest 5（`^22.12.0 || ^24 || >=26`）は Node.js 20 で動かず、前の 2 つの ADR はこれを理由に 24 系・3 系に留めていた。両者の古い版が引く basic-ftp・zod・tinypool・@vitest/mocker にはセキュリティの指摘（#39〜#42）もある。`@types/node` は 26 系への更新が来ており、型だけ新しくすると最低版にない API を書けてしまう。

## 決定

- `package.json` の `engines.node` を `>=22.12.0` にする。CI は Node.js 22 と 24 の行列で同じ手順を流す（最低版と、その次の LTS）。
- `@types/node` は最低版のメジャー（22 系）に合わせる。`.github/dependabot.yml` で `@types/node` のメジャーの更新を無視し、最低版を上げるときに `engines` と一緒に人が上げる。
- テストランナーは Vitest 5 系（`^5.1`）にする。テストの置き場所、`vitest.config.ts`、受け入れテストの名前をソースの文字列から集める決まりは前の ADR のまま引き継ぐ。
- ヘッドレスブラウザの操作は puppeteer-core 25 系（`^25.19`）にする。システムの Chrome を `executablePath` で使い、同梱しない決まりと、iframe を `contentFrame()` で読む作りは前の ADR のまま引き継ぐ。
- TypeScript は 5.9 系に留め、Dependabot で `typescript` のメジャーの更新を無視する。typescript-eslint（8 系）の peer が `typescript <6.1.0` で、TypeScript 7 では lint が動かないため。対応が出たら別の Issue で上げる。

## 却下した案

- **Node.js 20 を残し、依存を古い版に留める**: サポートの切れた版のために、セキュリティの指摘がある依存を残すことになる。
- **CI を Node.js 22 だけにする**: 最低版は確かめられるが、利用者が多い 24 での失敗に気づけない。
- **`@types/node` を最新（26 系）にする**: 22 にない API を型の上で使えてしまい、最低版で実行時に落ちる。
- **TypeScript 7 も取り込む**: typescript-eslint が対応しておらず、lint を外すか peer を無理に通すことになる。

## 影響

- OPS-001・OPS-009・OPS-010、`package.json`、`.github/workflows/test.yml`（行列にしたのでチェックの名前は `test (22)`・`test (24)` になる）、`.github/dependabot.yml`。
- Vitest: `vitest.config.ts`・`acceptance/helpers/test-names.ts`（OPS-007）。puppeteer-core: `src/fetch/page.ts`・`src/fetch/chrome.ts`（`FETCH-003`・`FETCH-005`・`FETCH-016`・`FETCH-023`・`SNAP-006`・`SNAP-009`）。
