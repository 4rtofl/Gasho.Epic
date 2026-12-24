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
| Beta の判定の Issue | [`beta.yml`](../.github/workflows/beta.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| 検証ステージ（ラベルとステータス `staging`・URL のコメント・Discord への知らせ） | [`staging.yml`](../.github/workflows/staging.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` と「[検証ステージ](staging.md#利用者が用意するもの)」の鍵 |
| 検証ステージに上げるかの判定（読むだけ） | [`staging-build.yml`](../.github/workflows/staging-build.yml) の `plan` | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| main の macOS の確かめの見張り（落ちたら Discord に知らせる） | [`macos-main.yml`](../.github/workflows/macos-main.yml) | なし（`GITHUB_TOKEN`） | `STAGING_DISCORD_WEBHOOK_URL` |
| ステータス `epic-acceptance` | [`epic.yml`](../.github/workflows/epic.yml) の `epic` と `other-pull-request` | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| `stable.json` の確かめ（必須のチェック `scripts` の中。読むだけ。重い手順を省く PR では動かない） | [`ci.yml`](../.github/workflows/ci.yml) の `scripts` | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| PR に main を取り込み、衝突を直す（Chusai。`epic/` のブランチの PR は扱わない） | [`chusai.yml`](../.github/workflows/chusai.yml)（[4rtofl/Chusai](https://github.com/4rtofl/Chusai) を呼ぶ。検証のコマンドは [`.github/chusai.json`](../.github/chusai.json)） | chusai-bot | `CHUSAI_APP_ID`・`CHUSAI_APP_PRIVATE_KEY`・`CHUSAI_ANTHROPIC_API_KEY`（Org のもの） |

- GitHub の API は、なるべく App のトークンで呼びます。`GITHUB_TOKEN` の上限は、このリポジトリのすべてのワークフローで分け合うためです
- ステータスを書く所は Commit statuses の権限がある Gasho Triage に、読むだけの所は Gasho Epic にします。トークンは、要る権限とリポジトリだけに絞ります
- App のトークンを作れないとき（権限が足りない、secret が無い、fork からの PR）は、落ちずに warning（題は「トークン」）を出し、`GITHUB_TOKEN` で続けます
- `GITHUB_TOKEN` のままなのは、Staging build の artifact を取る所と、GitHub Packages からプラグインの SDK を入れる所と、Epic の bot が押し出された実行の一覧を読む所（1 回の実行でふだん 2 回、多くて 7 回。[#1695](https://github.com/4rtofl/Gasho.Epic/issues/1695)）と、main の macOS の確かめの見張りだけです。見張りは、ほかのリポジトリの公開の run を読みますが、どちらの App にも Actions の権限が無いためです。呼ぶのは 1 時間に 30 回ほどです

## Gasho Epic の App を用意する

1. GitHub App「Gasho Epic」を作り、組織 4rtofl に入れる
   - Repository permissions：Contents・Pull requests・Issues は Read and write、Metadata は Read-only。Issues の書き込みが無いと、App がマージした PR の `Closes #<親の番号>` で親の Issue が閉じません
   - Organization permissions：Members は Read-only。`ui-ux` の Epic の PR で、公開していないメンバーも「Org の人」に数えるためです。足したあとは、Org の設定の GitHub Apps でインストールの権限の更新を承認します
   - 入れるリポジトリ：Gasho.Epic と、9 つの submodule のリポジトリ
   - Webhook は使わない
2. secret の `EPIC_APP_PRIVATE_KEY`（秘密鍵）。Client ID は `epic.yml` に書きます
3. リポジトリの設定の「Allow auto-merge」
4. ラベルの `hold` と、[`.github/CODEOWNERS`](../.github/CODEOWNERS)（`*` の行にレビュアー、その後ろに、Epic の PR が変えるファイルに owner を置かない行）。`review:*` のラベルは bot が作ります
5. 自動レビューを動かすなら、「[自動レビューを有効にする](epic-review.md#自動レビューを有効にする)」の鍵と変数
