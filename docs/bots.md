<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# bot と GitHub App

このリポジトリの bot は、次の GitHub App のトークンで動きます。API の上限（1 時間に 5,000 回）は App のインストールごとに数えるので、呼び出しの多い Epic の bot は App を分けています。

| bot | ワークフロー | App | secret |
|---|---|---|---|
| Issue のラベル（label・sync） | [`triage.yml`](../.github/workflows/triage.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| sub PR の自動マージとステータス `epic-approved` | [`sub-pr-auto-merge.yml`](../.github/workflows/sub-pr-auto-merge.yml)（各リポジトリが呼ぶ。このリポジトリでは [`sub-pr-auto-merge-epic.yml`](../.github/workflows/sub-pr-auto-merge-epic.yml) が呼ぶ） | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| submodule の更新（Epic の bot） | [`epic.yml`](../.github/workflows/epic.yml) | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| sub-issue の出来事の知らせ（Epic の bot を `repository_dispatch` で動かす） | なし。Cloudflare の Worker（[`infra/github-events`](../infra/github-events)）が、App の webhook で受ける | Gasho Triage | Worker の secret の `GITHUB_APP_PRIVATE_KEY`・`GITHUB_WEBHOOK_SECRET` |
| Beta の判定の Issue | [`beta.yml`](../.github/workflows/beta.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| Epic の PR のレビューの知らせ（Discord と、送ったことを残すコメント） | [`epic.yml`](../.github/workflows/epic.yml) の `epic` の終わり | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` と「[Discord への知らせ](discord.md#用意するもの)」の secret |
| main の macOS の確かめの見張り（落ちたら Discord に知らせる） | [`macos-main.yml`](../.github/workflows/macos-main.yml) | なし（`GITHUB_TOKEN`） | `STAGING_DISCORD_WEBHOOK_URL` |
| ステータス `epic-acceptance` | [`epic.yml`](../.github/workflows/epic.yml) の `epic` と `other-pull-request` | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| `stable.json` の確かめ（必須のチェック `scripts` の中。読むだけ。重い手順を省く PR では動かない） | [`ci.yml`](../.github/workflows/ci.yml) の `scripts` | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| Draft でなく、main と衝突した PR に main を取り込み、衝突を解く（Chusai。毎朝 1 回（4:07 JST ごろ）と、PR にラベル `chusai:run` を付けたときに動く。ラベルを付けたときは Draft でも解く。`epic/` のブランチの PR と承認を待つ sub PR など、ラベル `chusai:skip` のある PR は扱わない） | [`chusai.yml`](../.github/workflows/chusai.yml)（[4rtofl/Chusai](https://github.com/4rtofl/Chusai) を呼ぶ。検証のコマンドは [`.github/chusai.json`](../.github/chusai.json)） | chusai-bot | `CHUSAI_APP_ID`・`CHUSAI_APP_PRIVATE_KEY`・`CHUSAI_ANTHROPIC_API_KEY`（Org のもの） |
| 承認のあと、main と衝突している sub PR に Chusai を呼ぶ（ほかのリポジトリの PR を指す） | [`chusai-approved.yml`](../.github/workflows/chusai-approved.yml)（Epic の bot が起動する。手でも起動できる） | chusai-bot（sub PR のリポジトリのトークン） | 上と同じ（`CHUSAI_APP_ID`・`CHUSAI_APP_PRIVATE_KEY`・`CHUSAI_ANTHROPIC_API_KEY`） |

- GitHub の API は、なるべく App のトークンで呼びます。`GITHUB_TOKEN` の上限は、このリポジトリのすべてのワークフローで分け合うためです
- ステータスを書く所は Commit statuses の権限がある Gasho Triage に、読むだけの所は Gasho Epic にします。トークンは、要る権限とリポジトリだけに絞ります
- App のトークンを作れないとき（権限が足りない、secret が無い、fork からの PR）は、落ちずに warning（題は「トークン」）を出し、`GITHUB_TOKEN` で続けます
- Gasho Triage の App には、Workflows（Read and write）の権限も要ります。CI が古い sub PR に main を取り込むときだけ使います。無いときは、その取り込みだけを、この権限の無い App のトークンで試します（[古い CI の結果ではマージしない](sub-pr-auto-merge.md#古い-ci-の結果ではマージしない)）
- `GITHUB_TOKEN` のままなのは、Epic の bot が押し出された実行の一覧を読む所（1 回の実行でふだん 2 回、多くて 7 回。[#1695](https://github.com/4rtofl/Gasho.Epic/issues/1695)）、`chusai-approved.yml` を起動する所（[#1938](https://github.com/4rtofl/Gasho.Epic/issues/1938)）、main の macOS の確かめの見張りだけです。どちらの App にも Actions の権限が無いためです。起動のために、`epic.yml` の job `epic` に `actions: write` を付けています。見張りは、ほかのリポジトリの公開の run を読みます。呼ぶのは 1 時間に 25 回ほどです

## Gasho Epic の App を用意する

1. GitHub App「Gasho Epic」を作り、組織 4rtofl に入れる
   - Repository permissions：Contents・Pull requests・Issues は Read and write、Metadata は Read-only。Issues の書き込みが無いと、App がマージした PR の `Closes #<親の番号>` で親の Issue が閉じません
   - 入れるリポジトリ：Gasho.Epic と、9 つの submodule のリポジトリ
   - Webhook は使わない
2. secret の `EPIC_APP_PRIVATE_KEY`（秘密鍵）。Client ID は `epic.yml` に書きます
3. リポジトリの設定の「Allow auto-merge」
4. ラベルの `hold` と、[`.github/CODEOWNERS`](../.github/CODEOWNERS)（`*` の行にレビュアー、その後ろに、Epic の PR が変えるファイルに owner を置かない行）。ラベル `review:human` は bot が作ります
