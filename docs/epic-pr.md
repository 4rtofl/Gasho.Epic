<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Epic の PR

このリポジトリの submodule が指すのは、「この組み合わせで揃っている」と確かめたコミットです。各リポジトリの最新に追いつかせ続けることはしません。親の Issue ごとに、bot（[`epic.yml`](../.github/workflows/epic.yml)）がブランチ `epic/<親の番号>` の PR（Epic の PR）で submodule を進め、レビューはこの PR でまとめてします。

## bot が更新する

- 親の Issue が立つと、bot が `epic/<親の番号>` に Draft の PR を開きます。本文には `Closes #<親の番号>` と、sub-issue ごとのチェックリストが付きます
- 開くのは、sub-issue が 1 つでもほかのリポジトリにある親と、テンプレートで変更の大きさを申告して sub-issue を待つ親です。`[EpicGames]` の親には開きません。sub-issue がすべてこのリポジトリにある親と、not planned で閉じた親の Draft は、bot が閉じます。人が閉じた bot の PR は、bot は開き直しません
- sub-issue の出来事は各リポジトリの `epic-notify.yml` が知らせます。親につないだことは、10 分ごとの見直し（[`infra/release-trigger`](../infra/release-trigger) の Worker が起動する）で拾います。すぐやり直すなら、Actions の「Epic」を手で動かします（Issue の番号を入れればその親だけ、空ならすべて）。すべての見直しは、7 分半を過ぎると新しい親を始めずに終わります（[#1706](https://github.com/4rtofl/Gasho.Epic/issues/1706)）。始めなかった親は、実行の Summary に出ます。始める親は実行ごとに変わるので、残りは次の見直しで進みます
- bot は 1 つずつ動き、待てる実行は 1 つだけです。待っているあいだに新しい実行が来ると、待っていた実行は取り消されます（Actions の一覧では cancelled）。その親は、次に動いた実行が、自分の親のあとに一緒に作り直すので、やり直す必要はありません（[#1695](https://github.com/4rtofl/Gasho.Epic/issues/1695)）。レビューと `hold` などのラベルで動いた実行の親を先にします。取り消された「すべての親の見直し」は、前の見直しから 30 分たっているときだけ拾います。どの親を拾ったかは、実行の Summary に出ます
- bot は、submodule を sub PR のマージのコミットに進めます。承認の要る Epic では、承認まではマージ前の sub PR の head を指します（下の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」）
- main が進むと、bot はコミットを新しい main の上に作り直します。ただし、Draft の PR は、進めるもの（submodule の from・to と、系列の from・to）が変わらないあいだ、head を残します（[#1566](https://github.com/4rtofl/Gasho.Epic/issues/1566)）。作り直すたびに、中身が同じでも CI が走るためです。残した head の親は、前の main のコミットのことがあります。進めるものが変わったとき、Draft を外すとき（外す前）、人が push したときは、いまの main の上に作り直します。head を残したときも、本文・ステータス・ラベルは更新します
- bot は、sub PR の Assignee を Epic の PR の Assignee に足します（外しはしません）
- ステータス `epic-acceptance` は、数に入る sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。not planned で閉じた sub-issue は数えません。main に入った PR なしで閉じた sub-issue があると通りません。やめた作業は not planned で閉じます。`epic/` 以外のブランチの PR には、CI のあとに bot が success を付けます
- sub-issue がそろうと、bot が Draft を外し、親で分かれます
  - `ui-ux` がある：[UI/UX の変更がある Epic の PR](#uiux-の変更がある-epic-の-pr) の Approve を待つ
  - `bump:patch`：必須のチェック（`scripts` と `epic-acceptance`）が通ると、人が見ずにマージされる。ただし、`.ael/` の下を変える開いた sub PR があるあいだは、下の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」と同じに扱い、振り分け（H14 で `review:human`）、CODEOWNERS の人の Approve を待つ（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)）
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：`review:auto` か `review:human` に振り分ける（[Epic の PR のレビュー](epic-review.md)）。`review:human` は [`.github/CODEOWNERS`](../.github/CODEOWNERS) の人の Approve でマージされる。sub PR が `.ael/` の下を変えると `review:human`（H14）
- どの親でも、[スクリーンショット](#sub-pr-のスクリーンショット)（`ui-ux` の親だけ）と[完了の条件と試験](#sub-pr-の完了の条件と試験)がそろうまで、`epic-acceptance` は通りません
- 中身（sub PR ごとの差分の組）が同じなら、main が進んで bot がコミットを作り直しても、前の Approve を数えます。中身が変わったら Approve し直します。Changes requested を付けた人がいると、その人が Approve し直すまで通りません
- Draft を外したあと、bot が自動マージ（squash）を有効にします。bot が人を通さずにマージするのは、`epic/` のブランチの PR だけです
- CODEOWNERS では、Epic の PR が変えるファイル（gitlink と `versions.json`）に owner を置かず、GitHub の自動のレビューの依頼を止めています。変えるファイルが増えたら、その行も足します
- 止めたいときは、PR に `hold` を付けます。bot は Draft を外さず、自動マージを外します。Draft に戻す・自動マージを外すだけでは、次に bot が動くと元に戻ります。やめるときは PR を閉じます
- `epic/<親の番号>` は bot が作り直すので、手で push しません。Chusai もこのブランチを扱いません（bot がラベル `chusai:skip` を付けます）

何も書き換えずに、指すコミット・そろい方・振り分け・本文を見るには、次を使います。

```sh
GH_TOKEN=$(gh auth token) node scripts/epic/main.ts plan <親の番号>
```

## 承認の要る Epic の PR（マージ前の sub PR）

[承認の要る Epic](sub-pr-auto-merge.md#承認の要る-epic-の-sub-prepic-approved) の sub PR は、承認まで main に入りません。そこで Epic の PR は、マージ前の sub PR を指して検証・レビューし、承認のあとに sub PR を main に入れてからマージします（[`scripts/epic/premerge.ts`](../scripts/epic/premerge.ts)）。

1. **作業中**：submodule はマージ前の sub PR の head を指します。同じリポジトリに sub PR が 2 つ以上あるときは積みます（後の sub PR の base を前の sub PR のブランチにする）。積まずに base が main の sub PR が 2 つ以上あると、本文に「積んでください」と出して待ちます。Draft の sub PR は指しません
2. **そろった**：すべての sub-issue が、main に入ったか、マージ前の sub PR がそろう（Draft でない・積みが正しい・`epic-approved` のほかの必須のチェックが通った・Chusai が人の判断を求めていない）と、bot が Draft を外してレビューに進みます。待っているものは、本文のチェックリストに出ます
3. **承認された**：今の中身に Approve が付くと（`review:auto` の approve も）、bot が sub PR の `epic-approved` を success にし、sub PR は自動マージで積みの下から順に main に入ります。`hold` のラベルがある sub PR は、success になっても、`hold` を外すまで main に入りません（[sub PR の自動マージ](sub-pr-auto-merge.md)）。待っているあいだ、`epic-acceptance` の説明に、`hold` のある sub PR を出します
4. **すべて main に入った**：bot が submodule を main のマージのコミットに進めます。中身が同じなので Approve を数え、マージされます

- 中身のキーは、sub PR ごとの差分の足した行と消した行です（[`scripts/epic/content.ts`](../scripts/epic/content.ts)）。Chusai が衝突せずに main を取り込んだだけなら変わりません
- 承認が外れたとき（中身が変わった、Request changes、`hold`）は、bot が sub PR の `epic-approved` を pending に戻します
- sub PR を main に入れるトークン（`SUB_PR_TOKEN`）が作れない・書き込みが断られたときは、本文の「マージ」の節と `epic-acceptance` に、何を待っているかを出して待ちます
- 承認の要らない Epic（`bump:patch` で `ui-ux` の無いものなど）は、sub PR が main に入ってから進めます。開いた sub PR が `.ael/` の下を変えるときだけは、承認の要る Epic と同じに、マージ前の sub PR を指して CODEOWNERS の人の Approve を待ちます（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)）。bot は、`bump:patch` の親の開いた sub PR の変えたファイルを、動くたびに読みます。承認で `epic-approved` を success にし、承認が外れると pending に戻すのは、`.ael/` を変える sub PR だけです。同じ親のほかの sub PR は、sub PR の bot がすぐ success を付け、チェックが通ると main に入ります。`.ael/` を変える sub PR がすべて main に入ると、親は `bump:patch` の扱いに戻り、マージされます

## UI/UX の変更がある Epic の PR

親の Issue に `ui-ux` がある Epic の PR は、振り分けをせず、`bump:*` によらず、Org の人 1 人の Approve でマージします（[`scripts/epic/pair.ts`](../scripts/epic/pair.ts)）。マージの前に、人が触って確かめるためです。

- sub-issue がそろうと、bot がラベル `review:ui-ux` を付け、本文に節「レビュー（UI/UX の変更）」を出します
- 親の Issue に Assign された人（Assign が無ければ起票者）はレビューから除き、その Approve は数えません。除くと誰も残らないときと、起票者が bot のときは、誰も除きません
- bot は、残りの Org の人からランダムに 1 人を選び、その人にだけレビューを依頼します。選んだ人は本文の隠しコメントに残し、その人が除く人になるか Org の人でなくなるまで選び直しません
- `epic-acceptance` は、除いた人以外の Org の人 1 人の Approve が今の中身に付くと通ります。依頼した人でなくても数えます。待つ人数は `pair.ts` の `NEEDED` です
- Org の人は、Org 4rtofl のメンバーから bot を除いた人です（[App の Members の権限](bots.md#gasho-epic-の-app-を用意する)が要ります）
- 親の `ui-ux` を外すと、`review:ui-ux` も外れ、`bump:*` の流れに戻ります

### UI/UX のレビューから外しているリポジトリ

sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれかにある親は、`ui-ux` があっても `review:ui-ux` の Approve を待たず、`bump:*` で進みます。どれも検証ステージに上がらず、レビューする人が触って確かめられないためです。Gasho.GPUI は一時的な扱い（#677）、Gasho.Installer（#1065）と Gasho.Senju（#1112）はずっとの扱いです。

- 外すのは、sub-issue がすべて（not planned で閉じたものも）一覧のリポジトリにあるときだけです。本文の「マージ」に、Approve を待たない理由が出ます
- 一覧は [`scripts/lib/epic-approval.ts`](../scripts/lib/epic-approval.ts) の `PAIR_EXEMPTIONS` です。Gasho.GPUI を戻すには、その行を消し、この節と、CONTRIBUTING.md の「流れ」の図・「変更の大きさと UI/UX の変更」・「Epic の PR」を直します

## sub PR のスクリーンショット

`ui-ux` の親の Epic の PR は、sub PR の本文のスクリーンショットがそろうまで通しません（[`scripts/epic/shots.ts`](../scripts/epic/shots.ts)）。レビューする人が、どの画面がどう変わったかを PR を開いてすぐ見られるようにするためです。上の Approve から外した親も対象です。

- 画面を変えた sub PR は、本文に画像（`![説明](URL)` か `<img ...>`）を貼ります。変えない sub PR は `画面の変更：なし` の行を書きます。コードブロック・`` ` `` の中・HTML のコメントの中は読みません
- 読むのは、sub-issue を閉じて main に入った sub PR と、マージ前の sub PR です。not planned の sub-issue と、この決まりが入る前に main に入った sub PR は数えません
- bot は、https の画像を本文の節「スクリーンショット」に並べます。画像の中身は見ません。見るのはレビューする人です
- 画像も `画面の変更：なし` も無い sub PR が 1 つでもあると、`epic-acceptance` は failure になり、節にその sub PR と直し方が出ます。本文は、マージのあとでも直せます。直すと、次の作り直しで止めが外れます
- Gasho.Installer と Gasho.Senju の sub PR には求めません（`shots.ts` の `SHOTS_EXEMPT_REPOS`）。Gasho.GPUI は外しません
- 決まりが入る前の Epic の PR を手元で見るときは、`node scripts/epic/main.ts plan <親の番号> --shots-since=<ISO の日時>` を使います

### 画像の置き場（ブランチ `screenshots`）

エージェントのセッションは CLI から GitHub の user-attachments に画像を上げられないので、Gasho.Epic のブランチ `screenshots` に置き、コミットに固定した URL を本文に貼ります（[`scripts/shots/branch.ts`](../scripts/shots/branch.ts)）。人は user-attachments で貼ってもかまいません。

- `screenshots` は、画像だけを置く、main と歴史をつながないブランチです。各リポジトリにはブランチを作りません
- 置き場所は `<リポジトリ>/<PR の番号>/<名前>` です。足すだけで、消す・書き換える・force push はしません。撮り直した画像は別の名前で置きます
- 置くのは `scripts/shots/push.ts` です。Gasho.Epic の作業ツリーは要らず、main の `scripts/` と Node 24 と、Gasho.Epic に push できるトークン（`GH_TOKEN`、無ければ `gh auth token`）があればよいです

```sh
node scripts/shots/push.ts --repo Gasho.Web --pr 271 shots/home.png=ホームの画面 shots/grant-dialog.png=画面を許すダイアログ
```

- 引数は `<ファイル>[=<説明>]` です。説明は alt になります。標準出力に画像ごとに 1 行の Markdown が出るので、そのまま sub PR の本文に貼ります
- PR が無い、画像でない（PNG・JPEG・GIF・WebP だけ）、5 MB を超える、同じ名前がもうある、のどれかなら、何も push せず 1 で終わります

## sub PR の完了の条件と試験

Epic の PR は、sub PR の本文に、完了の条件と試験の対応がそろうまで通しません（[`scripts/epic/tests-map.ts`](../scripts/epic/tests-map.ts)）。レビューする人と自動レビューが、条件ごとに何で確かめたかを 1 か所で見るためです。人が見ずにマージされる `bump:patch` では、ふるまいを守るのは試験だけです。

- 対象は、bot が Epic の PR を開くすべての親です
- sub PR は、本文に `## 完了の条件と試験` の節を書き、閉じる sub-issue の `## 完了の条件` を同じ番号で並べ、それぞれに `試験：` か `試験にしない：` の行を書きます（[PR の本文](../CONTRIBUTING.md#pr-の本文)）
- 節が無い、項目の数が閉じる sub-issue の完了の条件の数と合わない、どちらの行も無い項目がある、のどれかに当たる sub PR が 1 つでもあると、`epic-acceptance` は failure になり、本文の節「完了の条件と試験」に足りないものが出ます。そろうと、同じ節に sub PR ごとの対応が並びます
- この決まりが入る前に開いた sub PR は数えません
- 試験が本当にあるか、条件を確かめているかは、bot は見ません。自動レビューとレビューする人が見ます
- 決まりが入る前の Epic の PR を手元で見るときは、`node scripts/epic/main.ts plan <親の番号> --tests-since=<ISO の日時>` を使います

## 手で更新するとき

手で submodule を進めてコミットするのは、bot が PR を開かない親の Issue の作業が、関わるリポジトリのすべてで main に入ったときだけです。調べもので手元を `git submodule update --remote` するのはかまいません。

- 指すのは、各リポジトリの main に入ったコミットだけです
- submodule の中のコードは、ここで直さず、そのリポジトリで PR を出します
- submodule を足す・外すときは、このリポジトリに Issue を立てて決めてからにします
- リリースは main の gitlink から出るので、手で更新した PR がマージされると、次の 15 分ごとの起動でリリースに出ます

```sh
git switch -c update-submodules
git submodule update --remote Gasho.Hub Gasho.Web   # 更新するものだけを指定する
git diff --submodule=log                            # 取りこむコミットを確かめる
git commit -am "submodule を更新する: Gasho.Hub・Gasho.Web"
```

コミットの本文と PR には、更新した理由（親の Issue の番号）を書きます。main には直接 push せず、PR にします。
