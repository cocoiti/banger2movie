---
status: accepted
domain: operations
summary: CI で使う GitHub Actions は、コミットの SHA に固定して版のタグをコメントに残し、Dependabot の github-actions で週 1 に上げる
related: [docs/spec/operations.md, .github/workflows/test.yml, .github/dependabot.yml]
---

# GitHub Actions を SHA に固定する

## 背景

リポジトリは public で、CI は `actions/checkout` と `actions/setup-node` を使う。タグ（`@v4`）は付け替えられるため、上流のタグが書き換えられると、次の CI で意図しないコードが動く。ワークフローの権限は `contents: read` だけだが、供給元の改ざんの影響は小さくしたい。

## 決定

- `uses:` はコミットの SHA で指定し、行末のコメントに版のタグを書く（例 `actions/checkout@<sha> # v4`）。
- `.github/dependabot.yml` に `github-actions` を入れ、週 1 で SHA とコメントを上げる。minor と patch は 1 つの PR にまとめる。
- 新しい action を足すときも SHA で固定する。

## 却下した案

- **メジャーのタグのまま（`@v4`）**: 手間はないが、タグの付け替えを防げない。
- **フルの版（`@v4.4.0`）**: 読みやすいが、これもタグなので付け替えは防げない。

## 影響

- OPS-001・OPS-002、`.github/workflows/test.yml`、`.github/dependabot.yml`。
- 上流の更新は Dependabot の PR で届く。人が差分（SHA の指す版）を見てマージする。
