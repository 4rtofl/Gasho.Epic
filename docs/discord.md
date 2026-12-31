<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Discord への知らせ

承認を待つ Epic の PR を、Discord のチャンネルに Webhook で知らせます。動かすのは Epic の bot の [`epic.yml`](../.github/workflows/epic.yml)（job `epic` の終わり）、中身は [`scripts/notify/`](../scripts/notify/) です。

## 知らせるもの

対象は、`review:human` の付いた、Draft でない Epic の PR です。今の中身に Approve が付いた PR には、はじめの 3 つを送りません。1 つの PR の 1 回に当たったものは、1 通にまとめます。どれにも PR の URL が付きます。

- **レビューを頼んだとき**：「レビューをお願いします」と、今レビューを頼まれている人のうち、まだ知らせていない人をメンションします。1 人に 1 回です。Approve のあとに中身が変わり、bot が頼み直したときは、もう一度送ります
- **Request changes のあとに直しが入ったとき**：Request changes が残っている人に「もう一度レビューをお願いします」と、変わった sub PR を送ります。中身が変わり、sub PR の必須のチェックがそろったときだけで、1 つの Request changes に 1 回です
- **24 時間レビューが無いとき**：今もレビューを頼まれていて、最後の知らせのあとにレビューを出していない人に、24 時間ごとに送ります
- **Approve のあと止まったとき**：今の中身の Approve から 1 時間たってもマージされない PR を、@4rna-y にだけ、止まっている訳（`epic-acceptance` の説明）と知らせ、24 時間ごとに知らせ直します。承認の時刻は、Epic の bot が本文に書く隠し行 `gasho-epic-approved`（[`scripts/epic/approved.ts`](../scripts/epic/approved.ts)）で見ます

main の macOS の確かめが落ちたときの知らせ（[`macos-main.yml`](../.github/workflows/macos-main.yml)・[`scripts/macos/`](../scripts/macos/)）と、Gasho.iOS のリリース（TestFlight に上げる `release.yml`）が落ちたときの知らせ（同じ workflow の step・[`scripts/ios-release/`](../scripts/ios-release/)。[#1954](https://github.com/4rtofl/Gasho.Epic/issues/1954)）も、同じチャンネルに送ります。

## 動き

- Epic の bot が、10 分ごとにすべての親を見直すたびに、その実行の終わりで 1 回動きます。そのため、レビューを頼んでから届くまで 10 分ほどかかります
- GitHub Actions が混むと、見直しの実行は、次の実行に押し出されて取り消されます。そのときは、押し出された見直しを引き取った実行の終わりで動きます（[#1788](https://github.com/4rtofl/Gasho.Epic/issues/1788)）。引き取るのは前の見直しから 30 分たってからなので、混んでいるあいだは、届くまで 30 分から 1 時間あまりかかります。ほかの Epic の実行では動きません。待っている PR のコメントとレビューを読む API の回数を増やさないためです
- Epic の bot の実行は 1 つずつ動くので、知らせが 2 つ同時に動くことはありません
- 送ったことは、PR の bot のコメントの隠し行（`gasho-epic-notify`、止まった PR は `gasho-epic-stalled`）に残します。送れなかったときは元に戻し、次の回に送り直します
- 失敗しても warning を出すだけで、Epic の bot の実行の結果と、Epic の PR の判定（`epic-acceptance`）は変わりません
- Webhook の URL と Discord のユーザー ID は、Actions のログに出しません

## 用意するもの

リポジトリの secret です。名前は、[#1742](https://github.com/4rtofl/Gasho.Epic/issues/1742) より前から変えていません。

- `STAGING_DISCORD_WEBHOOK_URL`：知らせるチャンネルの Webhook の URL（「チャンネルの編集」→「連携サービス」→「ウェブフック」）。無いあいだは知らせません
- `STAGING_DISCORD_MENTIONS`：GitHub のユーザー名と Discord のユーザー ID の対応（`4rna-y=123…,totosuki=456…`。区切りはカンマ・空白・改行）。載っていない人は、メンションせず名前で書きます。Approve のあと止まった PR の知らせは `4rna-y` の組で送ります
