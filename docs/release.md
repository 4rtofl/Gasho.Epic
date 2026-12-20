<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# リリースとチャネル

リリースは、このリポジトリの main の submodule が指すコミット（gitlink）からだけ出ます。sub PR が各リポジトリの main に入っても、gitlink を進める Epic の PR がマージされるまでは出ません。レビューを待たずに公開されないようにするためです。

1. sub PR が各リポジトリの main に入る（リリースには出ない）
2. bot が、Epic の PR で submodule を sub PR のマージのコミットに進める
3. Epic の PR がマージされ、main の gitlink が進む
4. Cloudflare の Worker（[`infra/release-trigger`](../infra/release-trigger)）が、15 分ごとに各リポジトリの `release.yml` を起動する。Gasho.Senju と Gasho.Installer は 5 分ずらした別の Cron で起動する（[`infra/release-trigger` の README](../infra/release-trigger/README.md#gashosenju-と-gashoinstaller-の-release)）。Gasho.Mobile は、まだリリースを出していない
5. 各リポジトリの `scripts/release.ts` が gitlink を読み、前のタグから gitlink までに、[版](versions.md)の決まりで次の版があれば、gitlink のコミットにタグを打ってリリースを出す。各リポジトリの main にはコミットを push しない

- gitlink が読めなければ、何も出さずに止まります。前のタグが gitlink の祖先でないときは、何も出さずに成功で終わります
- リリースの説明には、gitlink を進めた Epic の PR と、それが閉じる Issue が書かれます
- 細かい動きは、各リポジトリの README の「リリース」の節にあります

## チャネル（Beta と Stable）

利用者に届く版は、Beta と Stable の 2 つのチャネルに分けます。既定は Beta です。

- Beta：上の流れで出た版を、そのまま届けます。版に `-beta` は付けません。pre-release は届きません
- Stable：ルートの [`stable.json`](../stable.json) に書いた版の組を届けます。Beta で配った組を人が選んで格上げします。ビルドし直しはしません

`stable.json` の `epic` は Gasho.Epic の main のコミット（40 桁）で、各版はそのコミットの時点で出ていた版です。

```json
{
  "epic": "942901198a0aaa6b202ee6242f51c981ec62558c",
  "daemon": "1.42.0",
  "hub": "1.42.0",
  "web": "1.42.0"
}
```

CI（必須のチェック `scripts`）の `node scripts/stable/main.ts` が、すべての PR と main への push で、次を確かめます。違えば落ち、正しいコミットとその版を示します。

- `epic` が Gasho.Epic の main の祖先であること
- `daemon-v<版>`・`hub-v<版>`・`web-v<版>` のリリースがあり、下書きでも pre-release でもないこと
- 各版のタグのコミットが、`epic` のコミットの gitlink の履歴にある一番新しいリリースのコミットと同じであること。比べるのは版の番号でなくタグのコミットなので、同じコミットに出た版ならどれを書いても通ります

手元では `GH_TOKEN=$(gh auth token) node scripts/stable/main.ts` で確かめられます。

### Stable を Publish する

Publish は人が手で行います。いつ、どの組を出すかの基準や、Publish する bot は作りません。

1. 格上げする Gasho.Epic の main のコミットを選ぶ。Beta で、その組を使って確かめたものにする
2. そのコミットの時点で出ていた版を `stable.json` に書く。違えば `node scripts/stable/main.ts` が正しい版を教える
3. `stable.json` を書き換える PR を出す。本文には、前の Stable から入る Epic の PR を書く（`git log --oneline <前の epic>..<新しい epic>`）
4. CI が通ったら、人がマージする（sub-issue を閉じない PR なので、自動ではマージされない）

前の組に戻す PR も出せます。すでに入っている版を下げないことは、更新する側（Gasho サーバー・gasho-daemon・gasho-web）が守ります。
