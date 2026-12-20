<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Issue のラベル

Issue は、このリポジトリにだけ、テンプレート（「変更の提案」「不具合」）から立て、「変更の大きさ」と「UI/UX の変更」を選びます（[CONTRIBUTING.md](../CONTRIBUTING.md#issue)）。bot（Gasho Triage。[`triage.yml`](../.github/workflows/triage.yml) の `label`、中身は [`scripts/triage/`](../scripts/triage/)）が答えを読み、決まった対応でラベルと Issue type を付けます。AI は呼びません。

| 変更の大きさ | `bump:*` | Issue type | `beta` |
| --- | --- | --- | --- |
| Feature | `bump:minor` | Feature | 付ける |
| patch | `bump:patch` | Bug（「不具合」）か Task（「変更の提案」） | 付けない |
| nitpick | `bump:patch` | Task | 付けない |

- `beta` は、Gasho Canary のビルドにだけ入れる Feature の印です。Epic の PR のマージで閉じると、bot が判定の Issue を立てます（[Beta 機能の流れ](beta.md)）
- UI/UX の変更が「あり」なら `ui-ux` を付け、「なし」に変わったら外します。`ui-ux` は、Epic の PR の Approve（[UI/UX の変更がある Epic の PR](epic-pr.md#uiux-の変更がある-epic-の-pr)）と[検証ステージ](staging.md)が読みます
- つながった開いている sub-issue にも、同じ `bump:*` を付けます
- 動くのは、Issue が立ったとき、本文が直されたとき（答えの変わった欄だけを見直す）、Beta の判定の Issue で `beta:*` を付け外ししたときです。bot が起こした事象では動きません
- 人が付けた・外した `bump:*`・`beta`・`ui-ux` は上書きしません。人が `bump:*` を付けると（`sync`）、bot はそれを正とし、bot が付けたほかの `bump:*` を外し、開いている sub-issue もそれに合わせます
- 答えは行の頭の語（`Feature`・`patch`・`nitpick`、`あり`・`なし`）で読みます。読めないときは、その欄のラベルを付けず、コメントで知らせます
- ラベルが無ければ、bot が作ります

テンプレートを通らない Issue には、立てる処理がラベルを付けます。

- 自動レビューの追いかけの Issue：`bump:patch`・Task（[自動レビュー](epic-review.md#自動レビュー)）
- Beta の判定の Issue：立てるときは付けません。判定した人が本文の最後の「変更の大きさ」「UI/UX の変更」を書き換えると、上と同じに付きます（[Beta 機能の流れ](beta.md)）

bot は sub-issue を立てません。取りかかる人が立てて、親につなぎます（[sub-issue を立てる](../CONTRIBUTING.md#sub-issue-を立てる)）。

書き込まずに確かめるときは、次を使います（その Issue が今立ったとしたら、何をするか）。

```sh
GH_TOKEN=$(gh auth token) node scripts/triage/main.ts plan <番号>
```
