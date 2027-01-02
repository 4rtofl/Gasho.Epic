<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# sub PR の自動マージ

レビューは、各リポジトリの PR（sub PR）ではなく、このリポジトリの Epic の PR（`epic/<親の番号>`。[Epic の PR](epic-pr.md)）でまとめてします。sub PR は、必須のチェックが通ると、人が見ずにマージされます。中身は [`sub-pr-auto-merge.yml`](../.github/workflows/sub-pr-auto-merge.yml) と `scripts/sub-pr/` で、各リポジトリの `.github/workflows/sub-pr-auto-merge.yml` が、自分の PR でこれを呼びます。Gasho.Epic では [`sub-pr-auto-merge-epic.yml`](../.github/workflows/sub-pr-auto-merge-epic.yml) が呼びます（bot の `epic/` のブランチの PR は除く）。

- 対象は、同じリポジトリのブランチから既定のブランチ（ルールセットに必須のチェックがあるもの）への Draft でない PR で、閉じる Issue がすべてそのリポジトリの、Gasho.Epic の親につながった sub-issue のものです。`bump:*` は問いません。ただし、[承認の要る Epic の sub PR](#承認の要る-epic-の-sub-prepic-approved) は、その Epic の PR の承認まで待ちます。ほかの PR は、人が見てマージします
- 対象なら、bot（Gasho Triage）が自動マージを有効にします。対象でなくなると、bot が有効にした自動マージだけを外します。人が有効にしたものには触りません（`hold` のときを除く。下）
- 既定のブランチのルールセットに必須のチェックが無いリポジトリは、CI を待たずにマージされるので対象にしません
- Gasho.Epic の PR だけは、変えたファイルも見ます。`CODEOWNERS`（`.github/`・`docs/`・ルート）、`scripts/sub-pr/`・`scripts/lib/`、ルートの `package.json`・`package-lock.json`、`.github/workflows/sub-pr-auto-merge*.yml` のどれかを変える PR と、変えたファイルが 1000 を超える PR は対象にせず、人がマージします。job の summary に「`<ファイル>` を変えるので、人がマージする」と出ます
- 判定は、いつも Gasho.Epic の main の `scripts/` で動きます。PR が判定のコードを書き換えても、その PR の判定には効きません
- Claude は呼ばず、Approve も必須にしません。bot はルールセットをバイパスしません
- 止めたいときは、PR に `hold` のラベルを付けます（[#1449](https://github.com/4rtofl/Gasho.Epic/issues/1449)）。bot は自動マージを有効にせず、必須のチェックがもう通っていてもマージしません。自動マージがもう有効なら、bot が有効にしたものも、人が有効にしたものも外します。`epic-approved` の付け方は変わらず、Epic の PR が承認されると success になりますが、`hold` があるあいだは main に入りません。`hold` を外すと、bot がもう一度見て、対象なら自動マージを有効にします（人が有効にしていたものは、対象でなければ戻りません）。bot が動くのは `hold` の付け外しだけで、ほかのラベルでは動きません
- Draft にしても止まります。自動マージを外すだけでは、push や本文の書き換えで bot が動くと、また有効になります

何も書き換えずに、対象かどうかと bot がすること（`epic-approved` の判定 `gate`・今のステータス・付けるもの `status`・main を取り込むときは、いちばん古いチェックの時刻 `oldChecks` も）を見るには、次を使います。

```sh
GH_TOKEN=$(gh auth token) node scripts/sub-pr/main.ts plan 4rtofl/<リポジトリ> <PR の番号>
```

## 古い CI の結果ではマージしない

必須のチェックが 6 時間以上前のもので、そのあとに main が進んでいる sub PR は、そのままでは main に入れません。bot が最新の main を sub PR のブランチに取り込み、新しい head で必須のチェックが通ってから入れます（[#2239](https://github.com/4rtofl/Gasho.Epic/issues/2239)）。CI からマージまでのあいだに main が大きく進むと、衝突が無くても、合わせると壊れることがあるためです。「衝突していない PR は main と合わせて検証しない」という [#1932](https://github.com/4rtofl/Gasho.Epic/issues/1932) の決まりの、ただ 1 つの例外です。Chusai の役は変わりません。

- 判定するのは、bot が sub PR を main に入れる直前だけです。自動マージを有効にするとき（Draft を外した、`hold` を外した、base が main に付け替わった、など）と、Epic の PR の承認で `epic-approved` を success にするときです。承認を待つあいだと、main が進むたびには、取り込みません
- 古いかは、必須のチェック（`epic-approved` を除く）のうち、いちばん古いもので見ます。同じ名前のチェックが 2 つ以上あるときは、新しいほうを見ます。時刻は、チェックの実行が作られた時刻です。落ちた job だけを流し直しても、試すのは元の main と合わせたものなので、新しくなったとはみません
- 6 時間より新しいとき、そのあとに main が進んでいないとき、ブランチに最新の main がもう入っているときは、取り込まずに今までどおりマージします。6 時間は [`scripts/sub-pr/plan.ts`](../scripts/sub-pr/plan.ts) の `RECHECK_HOURS` です
- 取り込むときは、`epic-approved` の success も自動マージも付けずに、先に取り込みます。古い head がその場でマージされないようにするためです。取り込みの push で CI と bot がもう一度動き、新しい head が通ると、今までどおり main に入ります。承認の要る Epic の sub PR では、前の Approve がそのまま数えられます（[Approve の数え方](epic-pr.md#承認の要る-epic-の-prマージ前の-sub-pr)）
- 取り込んだあとの CI が落ちると、main に入りません。同じ head に取り込み直すこともありません。担当が直して push します
- 取り込めないとき（main と衝突している、App の権限が足りないなど）は、古い結果のままマージせず、待ちます。main と衝突したものは、Chusai が解くと進みます。ほかは、人が main を取り込んで push すると進みます
- 取り込みにだけ、Gasho Triage の App の、Contents と Workflows（どちらも Read and write）の権限の付いたトークンを使います（[#2285](https://github.com/4rtofl/Gasho.Epic/issues/2285)）。main の側で `.github/workflows/` が変わっていると、GitHub が取り込みの push に Workflows の権限を求めるためです。自動マージ・マージ・ステータス・読み取りには、この権限の無いトークンを使います
- App の設定に足した権限は、組織のインストールで許可されるまで効きません。トークンを作れないときは、job に warning（題は「トークン」）を出し、Workflows の権限の無い今までのトークンで取り込みを試します。ほかの動きは変わりません。main の側で `.github/workflows/` が変わっていると断られる見込みで、そのときは上の「取り込めないとき」と同じに待ちます
- 取り込んだこと・取り込めなかったわけは、`auto-merge` の job の Summary に出ます。承認の要る Epic の sub PR では、Epic の PR の本文の「マージ」の節とチェックリスト、`epic-acceptance` の説明に出ます
- `hold` のある sub PR、Draft の sub PR、積んだ sub PR（base が main でないもの）には、取り込みません
- 判定しないもの：必須のチェックが `epic-approved` だけのリポジトリ（Gasho.Installer・Gasho.Android）の sub PR と、人がするマージ。また、自動マージが有効になったあとで GitHub がマージするときは、bot は動きません。承認の要らない sub PR で、落ちた job を 6 時間以上たってから流し直して通したときや、変更依頼が取り下げられたときは、古い結果のまま入ることがあります

## 承認の要る Epic の sub PR（`epic-approved`）

承認の要る Epic の sub PR は、その Epic の PR が承認されるまで、各リポジトリの main に入りません。main に承認済みのものしか無いので、15 分ごとのリリースに承認前の中身が出ません。

- 承認の要る Epic は、親の Issue が `bump:minor`・`bump:major`（`bump:*` が無いものも）のものです（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。判定は [`scripts/lib/epic-approval.ts`](../scripts/lib/epic-approval.ts) の 1 か所にあり、Epic の bot も同じものを使います
- `.ael/` の禁じる依存を緩める sub PR と、緩めるかどうかを bot が判断できない sub PR は、親の `bump:*` によらず、承認の要る Epic の sub PR と同じに待ちます（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)。何が緩める変更かは、[CONTRIBUTING.md の「AEL」](../CONTRIBUTING.md#aelael)）。待つのはその sub PR だけで、同じ親のほかの sub PR は待ちません。ほかの `.ael/` の変更は、親の `bump:*` のとおりに扱います
  - bot は、開いた PR の変えたファイルを読みます（Gasho.Epic の PR では、上のファイルを見るため）。変えたファイルが 1000 を超えて読み切れないときも、緩めるとみます
  - `.ael/` を変える PR では、head のファイルの一覧と `.ael/` の KCL を読み、差分を逆に当てて変更の前の `.ael/` を作り、2 つを比べます。差分の行の形では決めません。同じ `impl.glob(…)` の行でも、`owns` に足すと、長いグロブが勝つ AEL の決まりで、ほかのコンポーネントのファイルの持ち主が変わることがあるからです
  - 判定は [`scripts/lib/ael.ts`](../scripts/lib/ael.ts) に、待つかどうか（`loosensAel`）は `scripts/lib/epic-approval.ts` にあり、Epic の bot も同じものを使います。判定とわけは、job の Summary に出ます。`node scripts/sub-pr/main.ts plan <リポジトリ> <番号>` の `files.ael` でも見られます
- bot は、PR が動くたびに、PR の head にステータス `epic-approved` を付けます
  - 承認の要る Epic の sub PR と、上の `.ael/` を緩めうる sub PR：pending（「Epic の PR #N の承認を待つ」）。自動マージを有効にしません
  - それ以外の PR：すぐ success（「Epic の PR の承認は要らない」）
  - Gasho.Epic の PR には付けません
- success にするのは Epic の bot だけです。Epic の PR が今の中身で承認されると success に、承認が外れると pending に戻します（[承認の要る Epic の PR](epic-pr.md#承認の要る-epic-の-prマージ前の-sub-pr)）
- Epic の PR の承認が今の中身に数えられていないあいだ、Epic の bot が sub PR にラベル `chusai:skip` を付け、Chusai は動きません。承認で `epic-approved` を success にするとき、bot が自分で付けたものを外し、main と衝突している sub PR に Chusai を呼びます。承認のあとに push したのが Chusai と、main を取り込む bot だけなら、新しい head にも success を付けます（[承認の要る Epic の PR](epic-pr.md#承認の要る-epic-の-prマージ前の-sub-pr)）
- 積んだ sub PR（base が前の sub PR のブランチのもの）にも同じステータスを付けますが、base が main になるまでは自動マージを有効にしません
- base が既定のブランチでない PR は、GitHub が本文の `Closes #N` を Issue に結び付けないので、bot は本文の閉じるキーワード（GitHub と同じ語。同じリポジトリの `#N` と `4rtofl/<同じリポジトリ>#N`。コードの中は読まない）も読みます（[`scripts/lib/closing.ts`](../scripts/lib/closing.ts)）
- Gasho Triage の App に Commit statuses（Read and write）の権限が無いあいだは、`epic-approved` を付けず、承認の要る Epic の sub PR は自動マージを有効にしません

ルールセットに足すときや、権限を足したあとで、開いている PR に付け直すには、PR ごとに手で動かします。

```sh
repo=4rtofl/Gasho.Hub   # 付け直すリポジトリ
for n in $(gh pr list -R "$repo" --state open --json number -q '.[].number'); do
  gh workflow run sub-pr-auto-merge.yml -R "$repo" -f pr="$n"
done
```

## 入れ方

入れるリポジトリでは、次を用意します。

1. `.github/workflows/sub-pr-auto-merge.yml`

   ```yaml
   # sub-issue を閉じる PR の自動マージ（4rtofl/Gasho.Epic#180）。中身と対象の決まりは、4rtofl/Gasho.Epic の
   # .github/workflows/sub-pr-auto-merge.yml と scripts/sub-pr/ にある。
   name: Sub PR auto-merge

   on:
     pull_request:
       types: [opened, reopened, synchronize, ready_for_review, edited, labeled, unlabeled]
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

2. secret の `TRIAGE_APP_PRIVATE_KEY`（Gasho Triage の秘密鍵）
3. リポジトリの設定の「Allow auto-merge」
4. 既定のブランチのルールセット（PR と必須のチェック。必須のチェックに `epic-approved` も入れる）
