<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Beta 機能の流れ

機能の追加（Feature）は、Beta 機能として Beta チャネルに出し、コントリビューターが自分の Gasho で使ってから、正規版・プラグイン・改善・廃止を決めます。利用者の使い方は集めず、使ったコントリビューターの相談で決めます。期間と期日は置きません。

1. 起票：「変更の提案」のテンプレートで立てる。Feature なら「仮説」（何がよくなるはずか）と「確かめ方」（どんな場面で使ってみるか）を書く
2. Beta：bot が `beta` を付ける。sub-issue を立てる人が、各 sub-issue に「Beta 機能のフラグで包む（#262）」の節を入れる。機能は Gasho.Hub の Beta 機能の一覧（`go/internal/beta/features.json`。形は 4rtofl/Gasho.Hub の `docs/beta-features.md`）に載り、Beta チャネルで On のときだけ動く。Stable では常に Off
3. 判定の Issue：`beta` の Issue が Epic の PR のマージで閉じると、bot（[`beta.yml`](../.github/workflows/beta.yml)）が「Beta の判定：<元の題>」の Issue を立てる。本文は、元の Issue へのリンク、仮説、確かめ方、判定の問いのチェックリスト
4. 判定：使って気づいたことをコメントし、相談して、`beta:ga`（正規版）・`beta:plugin`（プラグイン）・`beta:iterate`（改善）・`beta:drop`（廃止）のどれか 1 つを付ける
5. 判定のあとの作業：判定の Issue に作業（フラグの分岐を消す、Gasho.Plugins に移す、コードを消す、直す）を書き足し、本文の最後の「変更の大きさ」「UI/UX の変更」を書き換える。bot がラベルを付ける（[Issue のラベル](issue-labels.md)）。作業の sub-issue は、取りかかる人が立てて判定の Issue につなぐ。Beta 機能の一覧の状態と結果も、その作業で変える
6. 改善（`beta:iterate`）なら、bot が判定の Issue に `beta` を付ける。それが Epic の PR のマージで閉じると、bot が「Beta の判定：<元の題>（2 周め）」を立てる

bot がするのは、判定の Issue を立てることだけです。判定・期限・知らせはしません。

- 立てないとき：`beta` の無い Issue、not planned で閉じた Issue、Epic の PR でないもので閉じた Issue
- 同じ Issue に 2 つ立てません（判定の Issue の本文の印 `<!-- gasho-beta-judged: <番号> -->` で見ます）
- 人が付けた・外した `beta` は上書きしません。本文の変更の大きさが Feature でなくなったときは、bot が付けた `beta` だけを外します

取りこぼしたとき（実行が落ちた・止まった）は、閉じた Issue の番号で手で動かします。条件の確かめと、2 つ立てない防ぎは同じに通ります。書き込まずに確かめるときは `plan` を使います。

```sh
gh workflow run beta.yml -R 4rtofl/Gasho.Epic -f issue=<番号>
GH_TOKEN=$(gh auth token) node scripts/beta/main.ts plan <番号>
```

判定とは別に、Beta で配った版の組を Stable に格上げするのは「[Stable を Publish する](release.md#stable-を-publish-する)」の手順です。正規版にした機能は、フラグの分岐を消した版が Stable に格上げされたときに Stable の利用者に届きます。
