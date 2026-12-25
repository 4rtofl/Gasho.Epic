<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Issue のラベル

Issue は、このリポジトリにだけ、テンプレート（「変更の提案」「不具合」）から立て、「変更の大きさ」と「サイト記載内容の変更」を選びます（[CONTRIBUTING.md](../CONTRIBUTING.md#issue)）。bot（Gasho Triage。[`triage.yml`](../.github/workflows/triage.yml) の `label`、中身は [`scripts/triage/`](../scripts/triage/)）が答えを読み、決まった対応でラベルと Issue type を付けます。AI は呼びません。

| 変更の大きさ | `bump:*` | Issue type | `beta` |
| --- | --- | --- | --- |
| Feature | `bump:minor` | Feature | 付ける |
| patch | `bump:patch` | Bug（「不具合」）か Task（「変更の提案」） | 付けない |
| nitpick | `bump:patch` | Task | 付けない |

- `beta` は、Gasho Canary のビルドにだけ入れる Feature の印です。Epic の PR のマージで閉じると、bot が判定の Issue を立てます（[Beta 機能の流れ](beta.md)）
- 前のテンプレートの「UI/UX の変更」の答えは読まず、`ui-ux` は付けません（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。前に付いた `ui-ux` は、そのまま残ります
- サイト記載内容の変更が「あり」なら `site` を付け、「なし」に変わったら外します（[#1761](https://github.com/4rtofl/Gasho.Epic/issues/1761)）。`site` は、Epic の bot が読みます（[サイト記載内容の変更がある Epic の PR](epic-pr.md#サイト記載内容の変更がある-epic-の-pr)）。選び方の目安は [CONTRIBUTING.md](../CONTRIBUTING.md#サイト記載内容の変更) にあります。この質問の無い前からの Issue には付けず、コメントもしません
- つながった開いている sub-issue にも、同じ `bump:*` を付けます。4rtofl/Gasho（公式サイト）の sub-issue には付けません。サイトには版が無いためです
- 動くのは、Issue が立ったとき、本文が直されたとき（答えが変わったときだけ見直す）、Beta の判定の Issue で `beta:*` を付け外ししたときです。bot が起こした事象では動きません
- 人が付けた・外した `bump:*`・`beta`・`site` は上書きしません。人が `bump:*` を付けると（`sync`）、bot はそれを正とし、bot が付けたほかの `bump:*` を外し、開いている sub-issue もそれに合わせます
- 答えは行の頭の語（`Feature`・`patch`・`nitpick` と、`あり`・`なし`）で読みます。読めないときは、ラベルを付けず、コメントで知らせます
- ラベルが無ければ、bot が作ります

テンプレートを通らない Beta の判定の Issue には、立てるときはラベルを付けません。判定した人が本文の最後の「変更の大きさ」と「サイト記載内容の変更」を書き換えると、上と同じに付きます（[Beta 機能の流れ](beta.md)）

bot は sub-issue を立てません。取りかかる人が立てて、親につなぎます（[sub-issue を立てる](../CONTRIBUTING.md#sub-issue-を立てる)）。

書き込まずに確かめるときは、次を使います（その Issue が今立ったとしたら、何をするか）。

```sh
GH_TOKEN=$(gh auth token) node scripts/triage/main.ts plan <番号>
```
