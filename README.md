<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Gasho.Epic

Gasho のポリレポを submodule として 1 か所にまとめ、複数のリポジトリにまたがる変更を、このリポジトリの Issue で管理します。

## submodule

| パス | リポジトリ | 中身 |
|---|---|---|
| `Gasho.Daemon` | [4rtofl/Gasho.Daemon](https://github.com/4rtofl/Gasho.Daemon) | Rust の gasho-daemon |
| `Gasho.Hub` | [4rtofl/Gasho.Hub](https://github.com/4rtofl/Gasho.Hub) | gasho-hub（Gasho サーバー）と protocol |
| `Gasho.Mobile` | [4rtofl/Gasho.Mobile](https://github.com/4rtofl/Gasho.Mobile) | Kotlin Multiplatform の iOS・Android アプリ |
| `Gasho.GPUI` | [4rtofl/Gasho.GPUI](https://github.com/4rtofl/Gasho.GPUI) | GPUI のネイティブアプリ |
| `Gasho.Plugins` | [4rtofl/Gasho.Plugins](https://github.com/4rtofl/Gasho.Plugins) | Gasho のプラグイン |
| `Gasho.Senju` | [4rtofl/Gasho.Senju](https://github.com/4rtofl/Gasho.Senju) | GUI の機械に常駐する gasho-senju（画面を撮り、入力を送る） |
| `Gasho.Installer` | [4rtofl/Gasho.Installer](https://github.com/4rtofl/Gasho.Installer) | GUI のインストーラー |
| `Gasho.iOS` | [4rtofl/Gasho.iOS](https://github.com/4rtofl/Gasho.iOS) | iOS のアプリ（Gasho.GPUI のアプリを wasm32 に組み、WKWebView で表示する） |
| `Gasho.Android` | [4rtofl/Gasho.Android](https://github.com/4rtofl/Gasho.Android) | Android のアプリ（Gasho.GPUI のアプリの画面を、gpui-mobile の上で動かす） |

旧モノレポは [4rtofl/Gasho.Legacy](https://github.com/4rtofl/Gasho.Legacy) に名前を変えました。アーカイブするので入れていません。構成の経緯は [#2](https://github.com/4rtofl/Gasho.Epic/issues/2) にあります。

ブラウザーの画面の [4rtofl/Gasho.Web](https://github.com/4rtofl/Gasho.Web) は撤退し、記録用になったので入れていません（[#1020](https://github.com/4rtofl/Gasho.Epic/issues/1020)・[#1021](https://github.com/4rtofl/Gasho.Epic/issues/1021)）。画面の作業は Gasho.GPUI で行います。公開済みのリリースと `https://gasho.4rtofl.org/web/` の配信は、公開済みの gasho-hub 1.2.0〜1.128.0 が更新のときに読むので、残しています。

## 取ってくる

```sh
git clone --recurse-submodules https://github.com/4rtofl/Gasho.Epic.git
```

clone 済みなら、`git submodule update --init` で、このリポジトリが指すコミットに合わせます。

## 貢献する

Issue の立て方、担当の付け方、ブランチと PR の書き方、レビューとマージの流れ、リリースの出方、各リポジトリの必須のチェックは、[CONTRIBUTING.md](CONTRIBUTING.md) にあります。10 のリポジトリに共通の決まりの元は、そのファイル 1 つです。bot の動きと入れ方は、下の `docs/` にあります。

bot の動きを変えたときは、`docs/` と CONTRIBUTING.md も同じ Epic の中で直します（[この決まりを変えるとき](CONTRIBUTING.md#この決まりを変えるとき)）。

### 承認の要る Epic の sub PR（`epic-approved`）

親の Issue が `bump:minor`・`bump:major` の Epic（承認の要る Epic）の sub PR と、親の `bump:*` によらず `.ael/` の禁じる依存を緩める sub PR（緩めるかどうかを bot が判断できないものも）は、その Epic の PR が承認されるまで、各リポジトリの main に入りません（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)）。bot が sub PR にステータス `epic-approved` を pending で付け、Epic の PR が今の中身で承認されると success にします。決まりの細部は、[sub PR の自動マージ](docs/sub-pr-auto-merge.md#承認の要る-epic-の-sub-prepic-approved)にあります。

### Gasho（Stable）の切り出しと直し

Gasho Canary は Epic の PR のマージで gitlink が進むと出ますが、Gasho（Stable）は人が出します（[#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017)）。

1. 切り出し：公開済みの Canary の版を 1 つ選び、Gasho.GPUI の workflow で、`stable` ブランチをその版に進めて `gpui-stable-v<版>` を出す
2. 版の記録：出たアプリを確かめてから、このリポジトリの `stable.json` の `gpui` に版を書く PR を出し、人がマージする
3. 急ぎの直し：先に main に入れ、そのあと `stable` へ cherry-pick する PR を出して、人がマージする。workflow で Stable を出し直し、2 と同じに版を書く

手順の細部は、[リリース](docs/release.md#gasho-と-gasho-canary)にあります。

## docs

| 文書 | 中身 |
|---|---|
| [bot と GitHub App](docs/bots.md) | bot ごとのワークフロー・App・secret、App の用意 |
| [Issue のラベル](docs/issue-labels.md) | テンプレートの答えから付く `bump:*`・`beta`・`site` と Issue type |
| [Beta 機能の流れ](docs/beta.md) | Feature を Gasho Canary のビルドにだけ入れてから判定するまで |
| [sub PR の自動マージ](docs/sub-pr-auto-merge.md) | sub PR を人が見ずにマージする決まり、`epic-approved`、入れ方 |
| [版](docs/versions.md) | x.y.z と、アプリで揃える系列 |
| [Epic の PR](docs/epic-pr.md) | submodule を進める bot、承認の要る Epic、スクリーンショット、完了の条件と試験、サイト記載内容の変更、手で更新するとき |
| [Epic の PR のレビュー](docs/epic-review.md) | CODEOWNERS の Approve、一緒に出るほかの変更 |
| [リリース](docs/release.md) | gitlink から出るリリース、Gasho と Gasho Canary、Stable の切り出しと急ぎの直し、`stable.json` |
| [Discord への知らせ](docs/discord.md) | レビューの依頼・催促・止まった PR の知らせ、要る secret |
