---
status: accepted
domain: tts
summary: Gemini の声の揺れは CLI で抑えず、SPEC・README・SKILL で限界と使い方を案内する。seed・temperature・previous_interaction_id・声を作る API は使わない
related: [docs/spec/tts.md, docs/spec/skill.md, skill/SKILL.md, README.md]
---

# Gemini の声の揺れは CLI で抑えず、限界と使い方を案内する

## 背景

1 本の動画の中で、スライドが変わると Gemini の声が揺れる（Issue #68）。PMO の実測（2026-12-08。Kore・`voice.instruction` あり・7 スライド）で、スライドごとの音声の基本周波数の中央値は 177・203・167・187・209・142・183 Hz（最大と最小の差 67 Hz）で、人が聞いても途中で声が変わる。CLI はスライドごとに別の要求で合成するため、要求ごとに声の出方が揺れる。

公式の文書で確かめたこと（2026-12-08）:

- 出典 1: https://aistudio.google.com/docs/speech-generation（https://ai.google.dev/gemini-api/docs/speech-generation は 301 でここに移る）。`seed` と `temperature` は TTS の文書にない。前の音声を文脈として渡す方法も書かれていない。「Consistency across generations and what to avoid」の節は、長い「Audio Profile」の段落や箇条の多い指示が声のぶれ（voice drift）のいちばんの原因とし、`style` を空か短く保つこと、「声を変えないように」という指示を書かないことを勧める。続けて使う人物の声は、声の ID を作って TTS の呼び出しに持ち回すよう勧める。
- 声を作る手（同じ出典）: `POST /v1beta/voices` で声の設計（`type="prompted"`）か声の複製（`type="replicated"`。参照音声と同意が要る）をし、返る `voice_...` の ID を声として使う。対応は `gemini-3.8-flash-tts`（今の既定のモデル）と `gemini-3.8-flash-lite-tts` だけ。保存する声（`store=True`）は 1 プロジェクト 200 まで・最後に使ってから 1 年で消える。保存しない鍵（`voicekey_...`）は 7 日で切れる。無料枠で使えるかは文書にない。
- 出典 2: https://aistudio.google.com/docs/interactions-overview。`previous_interaction_id` は前の回の入力と出力（会話の履歴）を引き継ぐが、`generation_config`（`speech_config` を含む）は引き継がれず毎回書く。TTS で音声の出力が声の文脈として効くとは書かれていない。

確かめられなかったこと: 定義済みの声（Kore など）の TTS に `seed`・`temperature` を送れるか、送ったら効くか（文書にないので送らない）。

## 決定

- Gemini の声の揺れは CLI で抑えない。SPEC（tts.md の「声のそろい方」）・README・SKILL で、揺れうること、使い方（`voice.instruction` を空か短い 1 句にして全スライドで同じにする）、揺れが気になるときの選び方（`voicevox`、seed を固定して送る `irodori`）、1 枚だけ直すとその 1 枚の調子が変わりうること（全部を同じ回で作り直すなら `audio/` を消す）を案内する。
- 要求の本文に `seed`・`temperature` を足さない。`previous_interaction_id` で前のスライドの回を引き継がない。キー・要求の本文・再試行・音声のキーは変えない。コード・設定・`script.yaml` の項目は足さない。
- 人間の決定（2026-12-08、Issue #68。portfolio-manager 経由）: Gemini の声を作る機能（`POST /v1beta/voices` の声の設計・声の複製）は banger2movie に入れない。声をそろえたい人には `voicevox` か、seed を固定して送る `irodori` を勧める。

## 却下した案

- (a) 全スライドを 1 要求で作って分ける: 文書に長さの上限がなく、分ける位置を知る手がなく（文書の助言は逆に短く分ける）、1 枚直すと全部作り直しになる。
- (b) `previous_interaction_id` で前のスライドの回を引き継ぐ: 引き継ぐのは会話の履歴だけで、音声が声の文脈として効くと文書にない。`speech_config` は引き継がれず、1 枚だけの作り直しが前の回に依存する。
- (c) 要求に `seed`・`temperature` を足す: TTS の文書になく、効くかも分からない。本物で確かめるまで送らない。
- (d) 声を作る API（`POST /v1beta/voices`）で声の ID を作り、全スライドで使う: 人間の決定で入れない。理由は、作った声が Google 側に残ること、保存に期限があること（保存する声は最後に使ってから 1 年、保存しない鍵は 7 日）、費用（無料枠で使えるかが文書にない）、声の複製は本人の同意が要ること。

## 影響

- 足す受け入れ条件: TTS-085（README）、TTS-086（本文に `seed`・`temperature`・`previous_interaction_id` がない）、SKILL-024（SKILL.md）。`src/` は変えない。
- 人が揺れを確かめる手順（受け入れ条件にしない。PMO がマージ後に行う）: 10 枚ほどの台本を本物の Gemini で `render` し、各 `audio/<番号>.wav` の有声音の基本周波数（F0）の中央値をスライドごとに求め（例 Praat、Python の `librosa.pyin`）、最大と最小の差と標準偏差を記録する。`voice.instruction` なし・短い 1 句・長い指示の 3 通りで比べる（無料枠は 1 日 10 回なので、日を分ける）。比べる元は上の差 67 Hz。指示なし・短い 1 句で差が小さくならないときは、README の「指示を短く」の案内を直す Issue を作る。
