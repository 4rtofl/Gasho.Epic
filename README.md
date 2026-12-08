# Gasho.Epic

Gasho のポリレポを submodule として 1 か所にまとめ、複数のリポジトリにまたがる変更を、このリポジトリの Issue で管理します。

## submodule

| パス | リポジトリ | 中身 |
|---|---|---|
| `Gasho.Daemon` | [4rtofl/Gasho.Daemon](https://github.com/4rtofl/Gasho.Daemon) | Rust の gasho-daemon |
| `Gasho.Hub` | [4rtofl/Gasho.Hub](https://github.com/4rtofl/Gasho.Hub) | gasho-hub（Gasho サーバー）と protocol |
| `Gasho.Web` | [4rtofl/Gasho.Web](https://github.com/4rtofl/Gasho.Web) | 画面、プラグインの SDK、E2E |
| `Gasho.Mobile` | [4rtofl/Gasho.Mobile](https://github.com/4rtofl/Gasho.Mobile) | Kotlin Multiplatform の iOS・Android アプリ |
| `Gasho.GPUI` | [4rtofl/Gasho.GPUI](https://github.com/4rtofl/Gasho.GPUI) | GPUI のネイティブアプリ |
| `Gasho.Plugins` | [4rtofl/Gasho.Plugins](https://github.com/4rtofl/Gasho.Plugins) | Gasho のプラグイン |

旧モノレポの [4rtofl/Gasho](https://github.com/4rtofl/Gasho) は、最後にアーカイブするので入れていません。構成の経緯は [#2](https://github.com/4rtofl/Gasho.Epic/issues/2) にあります。

## 取ってくる

```sh
git clone --recurse-submodules https://github.com/4rtofl/Gasho.Epic.git
```

clone 済みなら、`git submodule update --init` で、このリポジトリが指すコミットに合わせます。

## Issue の分け方

- 変更は、どのリポジトリのものでも、1 つのリポジトリの中で閉じるものでも、このリポジトリの Issue から始めます（[#6](https://github.com/4rtofl/Gasho.Epic/issues/6)）。各リポジトリには Issue を立てません
- このリポジトリの Issue が親になり、各リポジトリでの作業を sub-issue としてつなぎます。sub-issue は、トリアージの bot（下の「Issue のトリアージ」）が立てます。順番と、どのリポジトリが先に入るかは、親の Issue に書きます
- 他のリポジトリの Issue は、`4rtofl/Gasho.Hub#1` のように、リポジトリ名をつけて書きます。`#1` だけだと、このリポジトリの Issue を指します

## Issue を担当する

Issue に取りかかるときは、その Issue に自分を Assign し、ステータスを「In progress」にします。誰がどれを進めているかを、Issue の一覧から分かるようにするためです。

- 対象は、作業する sub-issue です（`4rtofl/Gasho.Daemon#87` など）。親の Issue（このリポジトリの Issue）も、最初の sub-issue に取りかかるときに、同じようにします
- ステータスは Issue の「Status」（Backlog・Todo・In progress・In review）で、組織 4rtofl のどのリポジトリでも同じ値を使います

コマンドで行うときは、次のようにします（`<リポジトリ>` と `<番号>` を置き換える）。

```sh
gh issue edit <番号> -R 4rtofl/<リポジトリ> --add-assignee @me
gh api graphql \
  -f query='mutation($issue: ID!) { setIssueStatus(input: {issueId: $issue, statusId: "IS_kgAE"}) { clientMutationId } }' \
  -f issue="$(gh issue view <番号> -R 4rtofl/<リポジトリ> --json id -q .id)"
```

`IS_kgAE` は「In progress」の ID です。ほかの値の ID は、`gh api graphql -f query='{ organization(login: "4rtofl") { planningStatuses(first: 20) { nodes { id name } } } }'` で見られます。

## bot と GitHub App

このリポジトリの bot は、次の GitHub App のトークンで動きます。API の上限（1 時間に 5,000 回）は App のインストールごとに数えるので、呼び出しの多い Epic の bot は App を分けて、ほかの bot を止めないようにしています（#86）。

| bot | ワークフロー | App | secret |
|---|---|---|---|
| トリアージ（triage・sync） | [`triage.yml`](.github/workflows/triage.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| sub PR の自動マージ | [`sub-pr-auto-merge.yml`](.github/workflows/sub-pr-auto-merge.yml)（各リポジトリが呼ぶ） | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| 軽微な修正のレビュー（patch review。各リポジトリが切り替えたら消す） | [`patch-review.yml`](.github/workflows/patch-review.yml)（各リポジトリが呼ぶ） | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| submodule の更新（Epic の bot） | [`epic.yml`](.github/workflows/epic.yml) | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |

## Issue のトリアージ

Issue は、テンプレート（「変更の提案」「不具合」）から立てます。`triage` のラベルが付くと、bot（Gasho Triage。[`.github/workflows/triage.yml`](.github/workflows/triage.yml)）が、Issue と各リポジトリの README などを Claude に読ませて、次をします。

- 変更の大きさを決めて、`bump:major`・`bump:minor`・`bump:patch` のどれかと、Issue type を付ける
- 変更が要るリポジトリごとに sub-issue を立て、この Issue につなぐ。sub-issue にも同じ `bump:*` を付ける。すでに sub-issue があるリポジトリには、立てない
- 決めきれないときは、sub-issue を立てずに、コメントで聞く

やり直すときは、`triage` を外して付け直します。bot が動くのは、このリポジトリで triage 以上の権限がある人が `triage` を付けたときだけです。それ以外の人が立てた Issue は、メンテナーが付け直すのを待ちます。

人が `bump:*` を付けたら、bot はそれを上書きしません。開いている sub-issue のラベルも、それに合わせます。

## 軽微な修正の自動マージ

レビューは、各リポジトリの PR（sub PR）ではなく、このリポジトリの submodule の更新の PR（`epic/<親の番号>`。下の「bot が更新する」）でまとめてします（#175）。sub PR は、必須のチェックが通ると、人が見ずにマージされます（#180）。中身は [`.github/workflows/sub-pr-auto-merge.yml`](.github/workflows/sub-pr-auto-merge.yml) と `scripts/sub-pr/` で、各リポジトリの `.github/workflows/sub-pr-auto-merge.yml` が、自分の PR でこれを呼びます。

- 対象は、同じリポジトリのブランチから既定のブランチ（ルールセットに必須のチェックがあるもの）への、Draft でない PR で、閉じる Issue がすべてそのリポジトリの Issue で、このリポジトリの親につながった sub-issue のものです。`bump:*` は問いません。ほかの PR は、人が見てマージします
- 対象なら、bot（Gasho Triage）が自動マージを有効にします。必須のチェックが通るとマージされ、閉じた sub-issue から、下の submodule の更新に進みます。チェックが落ちればマージされません。チェックがもう通っていれば、すぐにマージします
- 本文の書き換えなどで対象でなくなると、bot は自分が有効にした自動マージを外します。人が有効にした自動マージには触りません
- 既定のブランチのルールセットに必須のチェックが無いと、有効にしたとたんに CI を待たずにマージされるので、対象にしません（#33）
- Claude は呼びません。Approve も必須にしません。ルールセットは 1 つ（PR と必須のチェック）のままで、bot はバイパスしません
- sub PR を止めたいときは、Draft にするか、自動マージを外します（bot は、push や本文の書き換え、Ready for review で動いたときに、また有効にします）
- 手元では `GH_TOKEN=$(gh auth token) node scripts/sub-pr/main.ts plan 4rtofl/<リポジトリ> <PR の番号>` で、対象かどうかと、bot がすることが見られます（何も書き換えません）

入れるリポジトリでは、次を用意します。

1. `.github/workflows/sub-pr-auto-merge.yml`

   ```yaml
   # sub-issue を閉じる PR の自動マージ（4rtofl/Gasho.Epic#180）。中身と対象の決まりは、4rtofl/Gasho.Epic の
   # .github/workflows/sub-pr-auto-merge.yml と scripts/sub-pr/ にある。
   name: Sub PR auto-merge

   on:
     pull_request:
       types: [opened, reopened, synchronize, ready_for_review, edited]
     workflow_dispatch:
       inputs:
         pr:
           description: 見直す PR の番号
           required: true
           type: number

   permissions: {}

   jobs:
     auto-merge:
       uses: 4rtofl/Gasho.Epic/.github/workflows/sub-pr-auto-merge.yml@main
       permissions:
         contents: read
       secrets:
         app-private-key: ${{ secrets.TRIAGE_APP_PRIVATE_KEY }}
   ```

   squash 以外でマージするリポジトリは、`with: { merge-method: merge }` を足します
2. secret の `TRIAGE_APP_PRIVATE_KEY`（Gasho Triage の秘密鍵。入っている）。`PATCH_REVIEW_SIGW_KEY` は要りません
3. リポジトリの設定の「Allow auto-merge」
4. 既定のブランチのルールセット（PR と必須のチェック）

切り替えるときは、`.github/workflows/patch-review.yml` を消して、上のファイルを置きます。すべてのリポジトリが切り替えたら、このリポジトリの [`.github/workflows/patch-review.yml`](.github/workflows/patch-review.yml) と `scripts/review/`（Claude が `bump:patch` の PR をレビューする、前のやり方。#6 の作業 7）を消します。

## 版

どのリポジトリも、版は x.y.z です。x は大型の変更（言語・フレームワークの刷新など）、y は機能の追加、z は軽微な修正で上げます。y が上がれば z を 0 に、x が上がれば y と z を 0 に戻します（#6）。

- アプリ（gasho-daemon・gasho-hub・gasho-web・Mobile・GPUI）は、x.y を揃えます。揃える x.y（系列）は、このリポジトリの [`versions.json`](versions.json) にあります。`series` が系列で、`issue` はその系列にした Issue です
- 各リポジトリの `scripts/release.ts` は、リリースのたびに `https://raw.githubusercontent.com/4rtofl/Gasho.Epic/main/versions.json` を読みます
  - 系列が、最後のリリースの x.y より新しければ、`<系列>.0` を出します。そのリポジトリに変更が無くても出します
  - 同じなら、変更があるときだけ z を上げます。`enhancement` のラベルで y は上げません
  - 古いとき、読めないときは、リリースを止めます
- z は揃えません。各リポジトリが自分の修正ごとに上げます
- Mobile・GPUI は、最初のリリースから系列に合わせます
- 揃えないもの：Gasho.Plugins の各プラグインと plugin-sdk（Gasho.Web の `plugin-sdk-v*`）。それぞれの版で数えます。上げ方の決まりは同じです

### 系列を上げる

系列は手で書き換えません。`bump:minor`・`bump:major` の親の Issue の submodule の更新の PR（上の「bot が更新する」）に、bot が系列を上げる変更を入れます。

- `bump:minor` は y を上げ、`bump:major` は x を上げて y を 0 にします。`bump:patch` では上げません
- 系列が上がるのは、その PR が main に入ったとき、つまり sub-issue の作業がすべて各リポジトリの main に入ったあとです
- 上げるのは、今の系列がもう出たとき（gasho-daemon・gasho-hub・gasho-web のどれかが `<系列>.0` を出したとき）だけです。まだ出ていなければ、その親の作業も今の系列に入るので、`bump:minor` では上げません。`bump:major` は、今の系列が x.0 なら上げず、それ以外なら x を上げます。リリースの前に `bump:minor` の Issue がいくつ入っても、y は 1 つしか上がらず、出ない版はできません
- 最初の系列は 1.3 です（#14）

## submodule の更新

submodule は、追加したときや最後に更新したときのコミットを指したままです。各リポジトリの最新に追いつかせ続けることはしません。このリポジトリの submodule が指すのは、「この組み合わせで揃っている」と確かめたコミットです。

### bot が更新する

このリポジトリの親の Issue は、bot（[`.github/workflows/epic.yml`](.github/workflows/epic.yml)）が、ブランチ `epic/<親の番号>` の PR で submodule を更新します。レビューは、この PR でまとめてします（#175・#180）。

- 親の Issue が立つと（テンプレートで立てて `triage` が付いた、トリアージ前のものも）、bot が `epic/<親の番号>` に空のコミットを置き、Draft の PR を開きます。PR には `Closes #<親の番号>` と、sub-issue ごとのチェックリストが付きます
- PR を開くのは、sub-issue が 1 つでもほかのリポジトリにある親と、トリアージを待つ親です。`[EpicGames]` の親（sub-issue がこのリポジトリの親）には開きません。トリアージで sub-issue がすべてこのリポジトリの中になった親と、not planned で閉じた親の Draft の PR は、bot が閉じます。bot が閉じた PR は、bot は開き直しません（要るなら、人が開き直します）
- sub-issue が立った・閉じた（PR が main に入って閉じたときも）・開き直したときは、そのリポジトリの `epic-notify.yml` が、このリポジトリに知らせます
- bot は、`epic/<親の番号>` に、submodule をその PR のマージのコミットに進めるコミットを置きます。同じリポジトリに sub-issue が 2 つ以上あれば、最後に入ったコミットを指します
- PR のステータス `epic-acceptance` は、数に入る sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。not planned で閉じた sub-issue は数えません。main のルールセットが `epic-acceptance` を求めるので、通るまでマージできません。`epic/` 以外のブランチの PR には、CI が終わったあとに、bot が `epic-acceptance` を success で付けます
- sub-issue は、各リポジトリの PR に `Closes 4rtofl/Gasho.Hub#1` のように書いて閉じます。main に入った PR なしで閉じた sub-issue（手で閉じた・main に直接 push したコミットで閉じた・duplicate で閉じた）があると、`epic-acceptance` は通りません。やめた作業は not planned で閉じます
- sub-issue がすべて main に入ると、bot が Draft を外します。そのあとは、親の `bump:*` で分かれます
  - `bump:patch`：必須のチェック（`scripts` と `epic-acceptance`）が通ると、人が見ずにマージされます
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：bot が [`.github/CODEOWNERS`](.github/CODEOWNERS) の人にレビューを依頼します。`epic-acceptance` は、今のコミットに CODEOWNERS の人の Approve が付くまで通りません。Approve が付くとマージされます。main が進んで bot がコミットを作り直したら、Approve し直します。Changes requested を付けると、その人が Approve し直すまで通りません
- 自動マージは、Draft を外したあと、bot が Gasho Epic の App で有効にします（squash。切れていれば、動くたびに有効にし直します。#81）。チェックがもう通っていれば、すぐにマージします。人が自動マージを有効にしてあれば、そのままにします。人が見ずにマージするのは、bot が作った `epic/` のブランチの PR だけで、ほかの PR は今までどおり人がマージします
- 止めたいときは、PR に `hold` のラベルを付けます。bot は Draft を外さず、自動マージを有効にせず、有効になっていれば外します。外すと、bot が次に動いたときに（すぐに動きます）、Draft を外し、自動マージを有効にし直します。Draft に戻す・自動マージを外すだけでは、次に bot が動くと元に戻ります。やめるときは、PR を閉じます（bot は開き直しません）
- `epic/<親の番号>` のブランチは bot が作り直すので、手で push しません
- bot は、API の上限（1 時間に 5,000 回）に当たらないよう、動いたきっかけに関わる親だけを作り直します（#91）。親の Issue が変わったときはその親（と、それがつながる親）、sub-issue の知らせではその sub-issue の親、`epic/<n>` の PR の CI が終わったとき・レビューが付いたとき・`hold` を付け外ししたときは親 n、main が進んだときは PR が開いている親です。すべての親を作り直すのは、10 分ごとの見直しと、手で動かしたときだけです
- GitHub には、sub-issue を親につないだとき・外したときに動くきっかけがありません。すでにある Issue を手で親につないだとき（トリアージが sub-issue をつないだときも）は、bot が 10 分ごとにすべての親を見直して拾います（Cloudflare の Worker が、10 分ごとに「Epic」を起動します。4rtofl/Gasho の [`infra/release-trigger`](https://github.com/4rtofl/Gasho/tree/main/infra/release-trigger)）。すぐにやり直すなら、Actions の「Epic」を手で動かします（Issue の番号を入れればその親だけ、空ならすべての親）
- bot は、使った API の回数と残りの回数を、実行のログと Summary に出します。API の上限に当たったときは、その時点で作り直しを止め、終えなかった親を出して成功で終えます。残りは、次の 10 分ごとの見直しが作り直します

bot には、次を用意します。

1. GitHub App「Gasho Epic」を作り、組織 4rtofl に入れる
   - Repository permissions：Contents・Pull requests・Issues は Read and write、Metadata は Read-only。Issues の書き込みは、App がマージした PR の `Closes #<親の番号>` で親の Issue を閉じるために要ります（GitHub は、マージした App に Issues の書き込みが無いと閉じません。#102）
   - 入れるリポジトリ：Gasho.Epic と、sub-issue を読む Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Mobile・Gasho.GPUI・Gasho.Plugins
   - Webhook は使わない
2. このリポジトリの secret の `EPIC_APP_PRIVATE_KEY`（Gasho Epic の秘密鍵）。App の Client ID は、`epic.yml` に書きます（秘密ではありません）
3. リポジトリの設定の「Allow auto-merge」
4. ラベルの `hold`（止めるとき PR に付ける）と、[`.github/CODEOWNERS`](.github/CODEOWNERS)（`bump:minor`・`bump:major` の PR のレビュアー）

### 手で更新するとき

- 各リポジトリでリリースしたとき（タグを打ったとき）。リリースしたコミットを指すように更新します
- bot が PR を開かない親の Issue（bot を入れる前の Epic など）の作業が、関わるリポジトリのすべてで main に入ったとき
- 上のどちらでもなくても、調べものなどで新しいコードが要るときは、手元で `git submodule update --remote` してかまいません。ただし、コミットするのは上の 2 つのときだけにします

### 守ること

- 指すのは、各リポジトリの main に入ったコミットだけにします。作業中のブランチのコミットは指しません
- submodule の中のコードは、ここで直してコミットしません。直すときは、そのリポジトリで PR を出します
- submodule を足す・外すときは、このリポジトリに Issue を立てて決めてからにします

### 手で更新するやり方

```sh
git switch -c update-submodules
git submodule update --remote Gasho.Hub Gasho.Web   # 更新するものだけを指定する
git diff --submodule=log                            # 取りこむコミットを確かめる
git commit -am "submodule を更新する: Gasho.Hub・Gasho.Web"
```

コミットの本文と PR には、更新した理由（親の Issue の番号か、リリースの版）を書きます。main には直接 push せず、PR にします。
