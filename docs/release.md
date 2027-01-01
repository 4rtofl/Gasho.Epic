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

gasho-hub・gasho-daemon の版は 1 本で、上の流れで出た最新の版が、すべての利用者に届きます。pre-release は届きません。Stable と Canary の違いは、アプリだけに置きます（[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。

- Gasho（Stable）と Gasho Canary は、Gasho.GPUI の同じコミットから組む 2 つのアプリです。Gasho Canary は cargo の feature `canary` で組み、Beta 機能（[Beta 機能の流れ](beta.md)）はこちらにだけ入ります
- 2 つのアプリは、名前・アプリの ID・設定の置き場が違い、同じ機械に並べて入れて、同じ gasho-hub につなげます。gasho-hub は、古いアプリとの互換を保ちます
- Gasho Canary は、上の流れで、タグ `gpui-v<版>` で出ます。Gasho（Stable）は、人が次の手順で動かしたときだけ、`gpui-stable-v<版>` で出ます（[#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017)）
- Stable のリリースには、GitHub の latest の印を付けません。アプリ・Gasho.Installer・install Worker が、latest を Canary の最新として読むためです

### Stable を切り出す

切り出す間隔は人が決めます。知らせる bot はありません。

1. 公開済みの Canary の版を 1 つ選びます。選べるのは、main の gitlink の履歴にあり、今の Stable を切り出した版より新しい版です。z が 100 以上の版と、この仕組みが入る前の版は選べません
2. Gasho.GPUI の手で動かす workflow `stable.yml` に、`cut` とその版を渡します。workflow が、選んだ版のタグのコミットに `stable` ブランチを進め、Gasho（Stable）を 3 つの OS で組んで `gpui-stable-v<版>` で出します。動かし方は、Gasho.GPUI の README の「[Gasho（Stable）を出す](https://github.com/4rtofl/Gasho.GPUI#gashostableを出す)」にあります
3. 出たアプリを入れて確かめます
4. `stable.json` の `gpui` にその版を書く PR を Gasho.Epic に出し、人がマージします。これで `https://gasho.4rtofl.org/gpui/stable/latest.json` が、その版を返します

`stable` ブランチは 1 本だけです。切り出すたびに新しい版へ進め、古い Stable は直しません。前の Stable に cherry-pick した直しがあって早送りできないときも、選んだ版のコミットに付け替えます。前の Stable のコミットは、`gpui-stable-v<版>` のタグに残ります。

### Stable に急ぎの直しを入れる

次の切り出しを待てない直しだけを、`stable` に入れます。

1. 直しを、先に main に入れます。ふつうの sub PR と同じ流れです。`stable` にだけ入れると、次の切り出しで消えるためです
2. main に入ったコミットを `stable` へ cherry-pick する PR を、Gasho.GPUI に出します（`git cherry-pick -x <コミット>`、`gh pr create --base stable`）。sub-issue は main の PR で閉じるので、本文には `Closes` でなく、main に入った PR の番号を書きます
3. 必須のチェックが通ったら、人がマージします。`stable` への PR は、sub PR の自動マージの対象になりません（対象は既定のブランチへの PR だけです）
4. 同じ `stable.yml` を `fix` で動かし、Stable を出し直します。z が 1 つ上がります
5. 切り出しの 3 と 4 と同じに、確かめてから、`stable.json` の `gpui` を新しい版にします

`stable` のルールセットは、PR と、main と同じ必須のチェック（`epic-approved` のほか）を求めます。`stable` を付け替えるのは、切り出しの workflow だけです。ルールセットと、workflow が `stable` を付け替えるための鍵は、人が設定します（Gasho.GPUI の README の「[人が設定するもの](https://github.com/4rtofl/Gasho.GPUI#人が設定するもの)」）。

### Stable の版

Stable の z は、選んだ Canary の z に 1 を足して 100 倍した番号です。直しを出すたびに 1 つ上げます。Canary と同じ番号にはなりません。

| 出すもの | 版 | タグ |
|---|---|---|
| Canary の 1.122.0 を切り出す | 1.122.100 | `gpui-stable-v1.122.100` |
| Canary の 1.122.3 を切り出す | 1.122.400 | `gpui-stable-v1.122.400` |
| 1.122.400 に急ぎの直しを入れる | 1.122.401 | `gpui-stable-v1.122.401` |

### `stable.json`

`gpui` は、今の Gasho（Stable）の版です。Gasho.GPUI の install Worker の `/gpui/stable/latest.json` が、この版の `manifest.json` を返します。最初の切り出しまでは、キーを書きません（そのあいだ、Worker は 404 を返します）。

`stable.json` の `daemon`・`hub`・`web` は、install Worker のためだけに残しています。Gasho.Hub と Gasho.Daemon の `/<アプリ>/stable/` は、この版を読まずに最新の版を返す形に直しましたが（#1017）、直した Worker を Cloudflare に入れるまでは古い Worker がこの版を読み、キーが無いと 502 を返すためです。新しく版を上げる PR は出しません。

`web` は、撤退した gasho-web の配信の Worker の `/web/stable/latest.json` が今も読み、無いと 502 を返すので、値を変えずに残します。この Worker と 4rtofl/Gasho.Web の公開済みのリリースは、公開済みの gasho-hub 1.2.0〜1.128.0 が更新のときに `/web/` を読むので、消しません（[#1021](https://github.com/4rtofl/Gasho.Epic/issues/1021)）。

`epic` は Gasho.Epic の main のコミット（40 桁）で、`daemon`・`hub` はそのコミットの時点で出ていた版です。`gpui` は `epic` と関わりません。

```json
{
  "epic": "942901198a0aaa6b202ee6242f51c981ec62558c",
  "daemon": "1.42.0",
  "hub": "1.42.0",
  "web": "1.42.0"
}
```

取り先が無いリリースを指さないよう、CI（必須のチェック `scripts`）の `node scripts/stable/main.ts` が、PR（submodule の更新と `versions.json` だけを変えるもののほか。[#1694](https://github.com/4rtofl/Gasho.Epic/issues/1694)）と main への push で、次を確かめます。違えば落ち、正しいコミットとその版を示します。

- `epic` が Gasho.Epic の main の祖先であること
- `daemon-v<版>`・`hub-v<版>` のリリースがあり、下書きでも pre-release でもないこと
- `daemon`・`hub` のタグのコミットが、`epic` のコミットの gitlink の履歴にある一番新しいリリースのコミットと同じであること。比べるのは版の番号でなくタグのコミットなので、同じコミットに出た版ならどれを書いても通ります
- `web` があり、x.y.z の形であること。submodule が無く、新しいリリースも出ないので、リリースとは照らし合わせません
- `gpui` があれば、x.y.z の形で z が 100 以上であり、Gasho.GPUI に `gpui-stable-v<版>` のリリースがあって、下書きでも pre-release でもないこと。キーが無ければ、何も確かめずに通ります

手元では `GH_TOKEN=$(gh auth token) node scripts/stable/main.ts` で確かめられます。
