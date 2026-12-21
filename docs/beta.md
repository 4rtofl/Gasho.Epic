<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Beta 機能の流れ

機能の追加（Feature）は、Beta 機能として Gasho Canary のビルドにだけ入れ、コントリビューターが自分の Gasho Canary で使ってから、正規版・プラグイン・改善・廃止を決めます（[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。Gasho（Stable）には入れません。利用者の使い方は集めず、使ったコントリビューターの相談で決めます。期間と期日は置きません。

Gasho と Gasho Canary は、Gasho.GPUI の同じコミットから組む 2 つのアプリです。Gasho Canary は cargo の feature `canary` で組み、Beta 機能は、Stable の画面の上に分岐を足さずに、画面やモジュールの単位で `#[cfg(feature = "canary")]` の別のファイルに書いた、書き換えたものとして入ります。のちの Gasho.iOS・Gasho.Android も、同じ feature で分けます。gasho-hub と gasho-daemon の版は 1 本（いつも最新）で、2 つのアプリが同じ gasho-hub につなぎます。

1. 起票：「変更の提案」のテンプレートで立てる。Feature なら「仮説」（何がよくなるはずか）と「確かめ方」（Gasho Canary で、どんな場面で使ってみるか）を書く
2. Canary に入れる：bot が `beta` を付ける。sub-issue を立てる人が、各 sub-issue に「## Beta 機能」の節を入れる（[sub-issue を立てる](../CONTRIBUTING.md#sub-issue-を立てる)）
   - アプリ（Gasho.GPUI）：Gasho Canary のビルドにだけ入れる。Gasho のビルドには入れない
   - gasho-hub・gasho-daemon：口を足す形で入れる。アプリは、gasho-hub と gasho-daemon が対応しているかを見て使う。gasho-daemon が自分から動きを変える機能（worktree の削除を裏で進めるなど）は、アプリが頼んだときだけ動く。頼まないアプリ（Gasho）では、今までの動きのまま。決まりは 4rtofl/Gasho.Hub の [`docs/compatibility.md`](https://github.com/4rtofl/Gasho.Hub/blob/main/docs/compatibility.md) にある
   - Gasho.Web には入れない。Gasho.Web は撤退（[#1020](https://github.com/4rtofl/Gasho.Epic/issues/1020)）まで新しい機能を足さず、前からある Beta 機能を出したままにしている
3. 判定の Issue：`beta` の Issue が Epic の PR のマージで閉じる（main に入り、Gasho Canary に出る）と、bot（[`beta.yml`](../.github/workflows/beta.yml)）が「Beta の判定：<元の題>」の Issue を立てる。本文は、元の Issue へのリンク、仮説、確かめ方、判定の問いのチェックリスト
4. 判定：Gasho Canary で使って気づいたことをコメントし、相談して、`beta:ga`（正規版）・`beta:plugin`（プラグイン）・`beta:iterate`（改善）・`beta:drop`（廃止）のどれか 1 つを付ける
5. 判定のあとの作業：判定の Issue に作業を書き足し、本文の最後の「変更の大きさ」「UI/UX の変更」を書き換える。bot がラベルを付ける（[Issue のラベル](issue-labels.md)）。作業の sub-issue は、取りかかる人が立てて判定の Issue につなぐ
   - 正規版：Canary の実装を Stable の側に移し、古いほうを消す PR にする。Gasho（Stable）の利用者には、その版から Stable のアプリを出したときに届く（Stable のアプリの出し方は [#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017) で決める）
   - プラグイン：4rtofl/Gasho.Plugins に移し、Canary から外す
   - 改善：Canary の実装のまま直す
   - 廃止：Canary の実装を消す
6. 改善（`beta:iterate`）なら、bot が判定の Issue に `beta` を付ける。それが Epic の PR のマージで閉じると、bot が「Beta の判定：<元の題>（2 周め）」を立てる

#1016 より前に立てた判定の Issue（2026-12-20 に開いていた 39 件）も、Gasho Canary での判定として続けます。本文に、Gasho.Hub の Beta 機能の一覧を変える作業が書いてあっても、一覧は #1016 で無くなったので、その作業は要りません。

bot がするのは、判定の Issue を立てることだけです。判定・期限・知らせはしません。

- 立てないとき：`beta` の無い Issue、not planned で閉じた Issue、Epic の PR でないもので閉じた Issue
- 同じ Issue に 2 つ立てません（判定の Issue の本文の印 `<!-- gasho-beta-judged: <番号> -->` で見ます）
- 人が付けた・外した `beta` は上書きしません。本文の変更の大きさが Feature でなくなったときは、bot が付けた `beta` だけを外します

取りこぼしたとき（実行が落ちた・止まった）は、閉じた Issue の番号で手で動かします。条件の確かめと、2 つ立てない防ぎは同じに通ります。書き込まずに確かめるときは `plan` を使います。

```sh
gh workflow run beta.yml -R 4rtofl/Gasho.Epic -f issue=<番号>
GH_TOKEN=$(gh auth token) node scripts/beta/main.ts plan <番号>
```

判定とは別に、Gasho（Stable）のアプリを出す手順は、[#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017) で決めます（[リリース](release.md#gasho-と-gasho-canary)）。
