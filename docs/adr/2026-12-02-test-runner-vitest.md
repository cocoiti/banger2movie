---
status: superseded
superseded_by: 2026-12-02-node-22-minimum
domain: operations
summary: 単体テストと受け入れテストは Vitest 3 系で書き、受け入れテストの名前はソースの文字列から集めて確かめる
related: [docs/spec/operations.md, package.json, vitest.config.ts, acceptance/helpers/test-names.ts]
---

# テストランナーは Vitest 3 系にする

## 背景

`npm test` は単体テスト（`src/` の隣の `*.test.ts`）と受け入れテスト（`acceptance/`）を流す。コードは TypeScript の ESM で、CI は Node.js 20 で動かす（operations.md の「CI」）。受け入れテストの名前を ID で確かめるため、テストの名前の一覧を取り出せる必要がある（OPS-007）。後続の Issue がこの上にテストを積むので、あとで替えると全テストの書き直しになる。

## 決定

- Vitest を使い、版は Node.js 20 で動く 3 系（`^3.2`）に留める。2026-12 時点の最新の 5 系は Node.js 22.12 以上を求めるため。
- `src/**/*.test.ts` と `acceptance/**/*.test.ts` を同じ設定（`vitest.config.ts`）で拾い、`npm run test:unit` と `npm run test:acceptance` はディレクトリで分けて流す。
- 受け入れテストの名前は、ソースの `test(` / `it(` の第1引数の文字列から集める（`acceptance/helpers/test-names.ts`）。名前を後から組み立てる `test.each` は受け入れテストでは使わず、使えば集める処理が失敗する。

## 却下した案

- **node:test（Node.js 組み込み）**: 依存は増えないが、Node.js 20 は TypeScript を直接読めず、テストもビルドしてから流す手順と出力先の管理が要る。
- **Jest**: ESM と TypeScript の設定（ts-jest や Babel）が増え、ESM の扱いがまだ実験的。
- **Vitest 5 系**: Node.js 20 で動かない。CI の Node.js の版を上げるときに一緒に上げる。
- **Vitest の `list --json` で名前を集める**: `describe` の名前とつないだ名前しか得られず、テストの名前そのものを確かめるという決まりに合わない。

## 影響

- OPS-001・OPS-007、`package.json` の `scripts`、`vitest.config.ts`、`acceptance/helpers/test-names.ts`。
- CI の Node.js を 22 以上に上げるときは、Vitest の版も上げてよい（この ADR を置き換える）。
