---
status: accepted
domain: cross
summary: YAML の読み書きには npm の yaml パッケージを使い、書き戻すときは Document の API でコメントと並びを残す
related: [docs/spec/cli.md, docs/spec/script.md, docs/spec/generate.md, src/config.ts]
---

# YAML の読み書きには yaml パッケージを使う

## 背景

設定ファイル（`config.yaml`、cli.md の「設定」）と中間ファイル `script.yaml`（script.md）は YAML で、人やエージェントが手で書き、CLI も書き戻す（`config set`、`generate` が台本を埋める）。`fetch` の下書きには先頭にコメントを置く（script.md）。手で書いたコメントや並びを CLI が書き戻すたびに消すと、人の書いた台本のメモが失われる。

## 決定

- YAML の読み書きは `yaml`（eemeli/yaml、2 系）だけを使い、ほかの YAML のライブラリは足さない。
- 書き戻すときは `parseDocument` で読んだ `Document` を書き換えて `toString()` し、コメントとキーの並びを残す。値だけを読むときも `Document` から読み、`doc.errors` があれば読めないものとして扱う。

## 却下した案

- **js-yaml**: 読み書きはできるが、コメントを保てる API がなく、書き戻すとコメントが消える。
- **JSON や TOML にする**: 設定と台本の形は SPEC（cli.md・script.md）で YAML と決まっている。

## 影響

- `src/config.ts`。後続の `script.yaml` の読み書き（SCRIPT・GEN の各条件）も同じライブラリと書き戻し方を使う。
