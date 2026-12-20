<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# リリース

リリースは、このリポジトリの main の submodule が指すコミット（gitlink）からだけ出ます。sub PR が各リポジトリの main に入っても、gitlink を進める Epic の PR がマージされるまでは出ません。レビューを待たずに公開されないようにするためです。

1. sub PR が各リポジトリの main に入る（リリースには出ない）
2. bot が、Epic の PR で submodule を sub PR のマージのコミットに進める
3. Epic の PR がマージされ、main の gitlink が進む
4. Cloudflare の Worker（[`infra/release-trigger`](../infra/release-trigger)）が、15 分ごとに各リポジトリの `release.yml` を起動する。Gasho.Senju と Gasho.Installer は 5 分ずらした別の Cron で起動する（[`infra/release-trigger` の README](../infra/release-trigger/README.md#gashosenju-と-gashoinstaller-の-release)）。Gasho.Mobile は、まだリリースを出していない
5. 各リポジトリの `scripts/release.ts` が gitlink を読み、前のタグから gitlink までに、[版](versions.md)の決まりで次の版があれば、gitlink のコミットにタグを打ってリリースを出す。各リポジトリの main にはコミットを push しない

- gitlink が読めなければ、何も出さずに止まります。前のタグが gitlink の祖先でないときは、何も出さずに成功で終わります
- リリースの説明には、gitlink を進めた Epic の PR と、それが閉じる Issue が書かれます
- 細かい動きは、各リポジトリの README の「リリース」の節にあります

## Gasho と Gasho Canary

gasho-hub・gasho-daemon（と、撤退までの gasho-web）の版は 1 本で、上の流れで出た最新の版が、すべての利用者に届きます。pre-release は届きません。Stable と Canary の違いは、アプリだけに置きます（[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。

- Gasho（Stable）と Gasho Canary は、Gasho.GPUI の同じコミットから組む 2 つのアプリです。Gasho Canary は cargo の feature `canary` で組み、Beta 機能（[Beta 機能の流れ](beta.md)）はこちらにだけ入ります
- 2 つのアプリは、名前・アプリの ID・設定の置き場が違い、同じ機械に並べて入れて、同じ gasho-hub につなげます。gasho-hub は、古いアプリとの互換を保ちます
- Gasho.GPUI のリリースと、Stable のアプリを Canary から切り出して出す手順は、[#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017) で決めます

### `stable.json`

`stable.json` の `daemon`・`hub`・`web` は、install Worker のためだけに残しています。Gasho.Hub・Gasho.Daemon・Gasho.Web の `infra/install` の `/<アプリ>/stable/` の取り先がこの版を読み、キーが無いと 502 を返すためです。新しく版を上げる PR は出しません。キーを消すのは、アプリの Stable の版の記し方を決める [#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017) です（Gasho.Web の `/web/stable/` は、Gasho.Web の撤退 [#1020](https://github.com/4rtofl/Gasho.Epic/issues/1020) で扱います）。

`epic` は Gasho.Epic の main のコミット（40 桁）で、各版はそのコミットの時点で出ていた版です。

```json
{
  "epic": "942901198a0aaa6b202ee6242f51c981ec62558c",
  "daemon": "1.42.0",
  "hub": "1.42.0",
  "web": "1.42.0"
}
```

残しているあいだも、取り先が無いリリースを指さないよう、CI（必須のチェック `scripts`）の `node scripts/stable/main.ts` が、すべての PR と main への push で、次を確かめます。違えば落ち、正しいコミットとその版を示します。

- `epic` が Gasho.Epic の main の祖先であること
- `daemon-v<版>`・`hub-v<版>`・`web-v<版>` のリリースがあり、下書きでも pre-release でもないこと
- 各版のタグのコミットが、`epic` のコミットの gitlink の履歴にある一番新しいリリースのコミットと同じであること。比べるのは版の番号でなくタグのコミットなので、同じコミットに出た版ならどれを書いても通ります

手元では `GH_TOKEN=$(gh auth token) node scripts/stable/main.ts` で確かめられます。
