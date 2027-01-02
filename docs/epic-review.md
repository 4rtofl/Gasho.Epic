<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Epic の PR のレビュー

Epic の PR が人のレビューを待つかは、親の Issue の `bump:*` だけで決まります（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。判定は [`scripts/lib/epic-approval.ts`](../scripts/lib/epic-approval.ts) の 1 か所にあり、sub PR の `epic-approved` も同じものを使います。

## CODEOWNERS の Approve

| 親の Issue | Epic の PR |
|---|---|
| `bump:minor`・`bump:major`・`bump:*` の無いもの | CODEOWNERS の `*` の行の人（4rna-y）の Approve を待つ |
| `bump:patch` | 必須のチェックだけで通る。ただし、`.ael/` の禁じる依存を緩めるか、緩めるかどうかを bot が判断できない開いた sub PR があるあいだは、上と同じに Approve を待つ（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)、[CONTRIBUTING.md の「AEL」](../CONTRIBUTING.md#aelael)） |

- sub-issue がそろい、sub PR に変更依頼が残っていなければ、bot がラベル `review:human` を付け、[`.github/CODEOWNERS`](../.github/CODEOWNERS) の `*` の行の人にレビューを依頼します。Approve を待たなくなると、`review:human` を外します。`review:human` は印なので、手で付け外ししても、待つかどうかは変わりません。変えるときは、親の `bump:*` を付け替えます
- `epic-acceptance` は、その人の Approve が今の中身に付くと通ります。その人が親の Issue を立てていても、親の Issue に Assign されていても数えます。ほかの人の Approve では通りません
- 中身が変わると、bot がもう一度レビューを依頼します。中身が同じなら、main が進んで bot がコミットを作り直しても、前の Approve を数えます。承認のあとに sub PR に push したのが Chusai と、main を取り込む bot だけのときは、差分が変わっても数えます（[承認の要る Epic の PR](epic-pr.md#承認の要る-epic-の-prマージ前の-sub-pr)）
- Changes requested を付けると、その人が Approve し直すまで通りません
- レビューする人は、本文の「スクリーンショット」（[並べ方](epic-pr.md#sub-pr-のスクリーンショット)）と「完了の条件と試験」（[決まり](epic-pr.md#sub-pr-の完了の条件と試験)）で、画面の変化と、条件ごとに何で確かめたかを見られます
- #1741 より前の決まりで付いたラベル（`review:ui-ux`・`review:auto`）と、bot がほかの人に出したレビューの依頼は、bot が次に見たときに外します（[`scripts/epic/former.ts`](../scripts/epic/former.ts)）

## 一緒に出るほかの変更

各リポジトリの main は一本の履歴なので、Epic の PR が submodule を進めると、それより前に main に入ったほかの PR も一緒に gitlink に入り、次のリリースで出ます。bot は、本文の「### 一緒に出るほかの変更」に、**ほかの Epic の sub PR**（親ごと）と **Epic につながらない PR**（人が直接マージしたもの、PR を通らないコミット）を並べます。

- main にあるものは承認済みか承認の要らないものなので、運ぶもので待ちません。中身のキーは自分の sub PR だけで決めます
- 例外として、承認前のまま main に入って revert した sub PR を、その revert なしで運ぶ Epic の PR は、承認があっても `bump:patch` でも `epic-acceptance` を pending にします（`scripts/epic/revert.ts`）。本文の「revert を待つもの」と「マージ」に出ます。読み取りに失敗したときは、止める側に倒します
