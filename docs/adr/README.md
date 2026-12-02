# ADR（設計判断の記録）

## 目的

[SPEC](../spec/README.md) はプロダクトが今どう振る舞うかを定める。ADR は、なぜそうしたかを残す。

## 読み方

- まず下の「目次」のドメインの一覧だけを読む
- いま触っている SPEC の領域（`docs/spec/<領域>.md`）に当たるドメインと、`cross` の目次（`index/<ドメイン>.md`）だけを開く
- 目次の「関連」（SPEC・パス）がいまの作業に合う行の ADR だけを開く。開いた ADR も、先頭の frontmatter と「決定」の節を先に読む
- `index/inactive.md`（置き換え済み・廃止・取り下げ）は普段は読まない。決定の経緯を追うときだけ開く
- 承認済み（`accepted`）の ADR に反する実装はしない。反する必要があれば、置き換える ADR を書く

## 書く基準

決定が済んでいて、半年後にその決定を変えようとする人が当時の制約と却下した案を知る必要があるものだけを書く。たとえば、ほかの案を比べて却下した決定や、データの形式・外部との境界・依存の追加など後から戻しにくい決定。

次は書かない: 実装の細かいこと、好み、周囲のコードに合わせただけのもの、SPEC にすでに書いた振る舞いの言い換え。

## 書き方

- 1つの決定を1ファイルにし、`docs/adr/<YYYY-MM-DD>-<短い英語の名前>.md` に書く（例 `docs/adr/2026-12-02-snapshot-with-banger-cli.md`）。日付は決めた日。並行する PR でぶつからないよう連番にせず、ドメインごとのフォルダにも分けない
- 先頭に frontmatter を書く
  - `status`: `accepted`（承認）/ `superseded`（置き換え済み）/ `deprecated`（廃止）/ `withdrawn`（取り下げ）
  - `domain`: SPEC の領域のファイル名から `.md` を除いたもの（`cli`・`fetch`・`snapshot`・`script`・`tts`・`video`・`upload`・`skill`・`operations`）。領域をまたぐものは `cross`
  - `summary`: 決定の要点を1文で
  - `related`: 関係する SPEC のファイルとコードのパスの配列（任意）
  - `superseded_by`: 置き換えた ADR のファイル名から `.md` を除いたもの（`status` が `superseded` のとき）
- 本文の節は次のとおりで、全体で40行程度にする

```markdown
---
status: accepted
domain: video
summary: <決定の要点を1文で>
related: [docs/spec/video.md, src/render.ts]
---

# <決定の要点>

## 背景
決める必要が生じた事情と制約

## 決定
何をどうするか

## 却下した案
検討したほかの案と、選ばなかった理由

## 影響
関係する SPEC の ID（例 `VIDEO-001`）・パス（例 `src/render.ts`）と、この決定で生じること
```

- 決定を変えるときは、既存の ADR の本文を書き換えない。新しい ADR を書き、古い ADR の frontmatter の `status` を `superseded` にして `superseded_by` を書く
- 目次（この README の目次と `index/`）は手で書かない。ADR を足したり `status` を変えたりしたら、リポジトリのルートで `python3 ~/dotfiles/scripts/adr-index.py` を実行して作り直し、同じ PR でコミットする。`--check` を付けると、目次が古いときに終了コード 1 になる

## 目次

<!-- adr-index:start -->
| ドメイン | 有効な ADR | 目次 |
|---------|-----------|------|
| cli | 1 | [index/cli.md](index/cli.md) |
| cross | 3 | [index/cross.md](index/cross.md) |
| fetch | 3 | [index/fetch.md](index/fetch.md) |
| operations | 2 | [index/operations.md](index/operations.md) |
| snapshot | 2 | [index/snapshot.md](index/snapshot.md) |
| tts | 1 | [index/tts.md](index/tts.md) |
| upload | 1 | [index/upload.md](index/upload.md) |
| video | 1 | [index/video.md](index/video.md) |
| （置き換え済み・廃止・取り下げ） | 1 | [index/inactive.md](index/inactive.md) |
<!-- adr-index:end -->
