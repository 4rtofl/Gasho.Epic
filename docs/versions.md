<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# 版

どのリポジトリも、版は x.y.z です。x は大型の変更（言語・フレームワークの刷新など）、y は機能の追加、z は軽微な修正で上げます。y が上がれば z を 0 に、x が上がれば y と z を 0 に戻します。

- アプリ（gasho-daemon・gasho-hub・gasho-web・Mobile・GPUI・gasho-senju・gasho-installer）は、x.y（系列）を揃えます。系列は [`versions.json`](../versions.json) の `series` で、`issue` はその系列にした Issue です。最初のリリースは `<系列>.0` です
- 各リポジトリの `scripts/release.ts` は、リリースのたびに main の `versions.json` を読みます
  - 系列が最後のリリースの x.y より新しければ、変更が無くても `<系列>.0` を出します
  - 同じなら、変更があるときだけ z を上げます
  - 古いとき、読めないときは、リリースを止めます
- z は揃えません。各リポジトリが自分の修正ごとに上げます
- Gasho（Stable）の版は、切り出した Canary の x.y のまま、z に 1 を足して 100 倍した番号です。Canary の 1.122.0 からは 1.122.100、1.122.3 からは 1.122.400 で、急ぎの直しを出すと 1.122.401 になります（[リリース](release.md#stable-の版)）
- Gasho.Plugins の各プラグインと plugin-sdk（Gasho.Web の `plugin-sdk-v*`）は系列に揃えず、それぞれの版で数えます

## 系列を上げる

系列は手で書き換えません。`bump:minor`・`bump:major` の親の Epic の PR に、bot が系列を上げる変更を入れ、その PR が main に入ったときに上がります。

- `bump:minor` は y を上げ、`bump:major` は x を上げて y を 0 にします。`bump:patch` では上げません
- 上げるのは、今の系列がもう出たとき（gasho-daemon・gasho-hub・gasho-web のどれかが `<系列>.0` を出したとき）だけです。まだなら、その親の作業も今の系列に入ります。`bump:major` は、今の系列が x.0 なら上げません。そのため、リリースの前に `bump:minor` がいくつ入っても y は 1 つしか上がらず、出ない版はできません
