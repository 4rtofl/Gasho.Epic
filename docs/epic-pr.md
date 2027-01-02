<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Epic の PR

このリポジトリの submodule が指すのは、「この組み合わせで揃っている」と確かめたコミットです。各リポジトリの最新に追いつかせ続けることはしません。親の Issue ごとに、bot（[`epic.yml`](../.github/workflows/epic.yml)）がブランチ `epic/<親の番号>` の PR（Epic の PR）で submodule を進め、レビューはこの PR でまとめてします。

## bot が更新する

- 親の Issue が立つと、bot が `epic/<親の番号>` に Draft の PR を開きます。本文には `Closes #<親の番号>` と、sub-issue ごとのチェックリストが付きます
- 開くのは、sub-issue が 1 つでもほかのリポジトリにある親と、テンプレートで変更の大きさを申告して sub-issue を待つ親です。`[EpicGames]` の親には開きません。sub-issue がすべてこのリポジトリにある親（`site` のある親を除く）と、not planned で閉じた親の Draft は、bot が閉じます。人が閉じた bot の PR は、bot は開き直しません
- sub-issue の出来事（立った・閉じた・開き直した）は、Cloudflare の Worker（[`infra/github-events`](../infra/github-events)）が、GitHub App の webhook で受けて知らせます（[#1800](https://github.com/4rtofl/Gasho.Epic/issues/1800)）。親につないだことは、10 分ごとの見直し（[`infra/release-trigger`](../infra/release-trigger) の Worker が起動する）で拾います。すぐやり直すなら、Actions の「Epic」を手で動かします（Issue の番号を入れればその親だけ、空ならすべて）。すべての見直しは、7 分半を過ぎると新しい親を始めずに終わります（[#1706](https://github.com/4rtofl/Gasho.Epic/issues/1706)）。始めなかった親は、実行の Summary に出ます。始める親は実行ごとに変わるので、残りは次の見直しで進みます
- bot は 1 つずつ動き、待てる実行は 1 つだけです。待っているあいだに新しい実行が来ると、待っていた実行は取り消されます（Actions の一覧では cancelled）。その親は、次に動いた実行が、自分の親のあとに一緒に作り直すので、やり直す必要はありません（[#1695](https://github.com/4rtofl/Gasho.Epic/issues/1695)）。レビューと `hold` などのラベルで動いた実行の親を先にします。取り消された「すべての親の見直し」は、前の見直しから 30 分たっているときだけ拾います。どの親を拾ったかは、実行の Summary に出ます
- bot は、submodule を sub PR のマージのコミットに進めます。承認の要る Epic では、承認まではマージ前の sub PR の head を指します（下の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」）
- main が進んでも、進めるもの（submodule の from・to と、系列の from・to）が変わらないあいだは、Draft でもそうでなくても、bot は head を残します（[#1566](https://github.com/4rtofl/Gasho.Epic/issues/1566)・[#1806](https://github.com/4rtofl/Gasho.Epic/issues/1806)）。作り直すたびに、中身が同じでも CI が走るためです。残した head の親は、前の main のコミットのことがありますが、main のルールセットは追いついていることを求めないので、そのままマージできます。進めるものが変わったとき、系列を進める PR で main の `versions.json` が変わったとき、Draft を外すとき（外す前）、人が push したとき、積んだ sub PR の下のものだけが変わったとき（[#1780](https://github.com/4rtofl/Gasho.Epic/issues/1780)）は、いまの main の上に作り直します。head を残したときも、本文・ステータス・ラベルは更新します
- bot は、sub PR の Assignee を Epic の PR の Assignee に足します（外しはしません）
- ステータス `epic-acceptance` は、数に入る sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。not planned で閉じた sub-issue は数えません。main に入った PR なしで閉じた sub-issue があると通りません。やめた作業は not planned で閉じます。`epic/` 以外のブランチの PR には、CI のあとに bot が success を付けます
- sub-issue がそろうと、bot が Draft を外し、親で分かれます
  - `bump:patch`：必須のチェック（`scripts` と `epic-acceptance`）が通ると、人が見ずにマージされる。ただし、`.ael/` の禁じる依存を緩めるか、緩めるかどうかを bot が判断できない開いた sub PR があるあいだは、下の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」と同じに扱い、CODEOWNERS の人の Approve を待つ（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)）
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：bot がラベル `review:human` を付け、[`.github/CODEOWNERS`](../.github/CODEOWNERS) の `*` の行の人にレビューを依頼し、その人の Approve でマージされる（[Epic の PR のレビュー](epic-review.md)）
- どの親でも、[完了の条件と試験](#sub-pr-の完了の条件と試験)がそろうまで、`epic-acceptance` は通りません。`site` のある親では、[サイトの PR](#サイト記載内容の変更がある-epic-の-pr) がそろうまでも通りません。[スクリーンショット](#sub-pr-のスクリーンショット)は並べるだけで、止めません
- bot（Gasho Epic の App）が読めない sub-issue があると、本文のチェックリストに件数が出て、`epic-acceptance` は通りません（ほかの sub-issue がそろったあとは failure になります）。App を入れていないリポジトリの sub-issue で起きます（[App を入れるリポジトリ](bots.md#gasho-epic-の-app-を用意する)）
- 中身（sub PR ごとの差分の組）が同じなら、main が進んで bot がコミットを作り直しても、前の Approve を数えます。中身が変わったら Approve し直します。ただし、承認のあとに Chusai だけが push したなら、差分が変わっても数えます（下の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」）。Changes requested を付けた人がいると、その人が Approve し直すまで通りません
- Draft を外したあと、bot が自動マージ（squash）を有効にします。bot が人を通さずにマージするのは、`epic/` のブランチの PR だけです
- CODEOWNERS では、Epic の PR が変えるファイル（gitlink と `versions.json`）に owner を置かず、GitHub の自動のレビューの依頼を止めています。変えるファイルが増えたら、その行も足します
- 止めたいときは、PR に `hold` を付けます。bot は Draft を外さず、自動マージを外します。Draft に戻す・自動マージを外すだけでは、次に bot が動くと元に戻ります。やめるときは PR を閉じます
- `epic/<親の番号>` は bot が作り直すので、手で push しません。Chusai もこのブランチを扱いません（bot がラベル `chusai:skip` を付けます）

何も書き換えずに、指すコミット・そろい方・本文を見るには、次を使います。

```sh
GH_TOKEN=$(gh auth token) node scripts/epic/main.ts plan <親の番号>
```

## 承認の要る Epic の PR（マージ前の sub PR）

[承認の要る Epic](sub-pr-auto-merge.md#承認の要る-epic-の-sub-prepic-approved) の sub PR は、承認まで main に入りません。そこで Epic の PR は、マージ前の sub PR を指して検証・レビューし、承認のあとに sub PR を main に入れてからマージします（[`scripts/epic/premerge.ts`](../scripts/epic/premerge.ts)）。

1. **作業中**：submodule はマージ前の sub PR の head を指します。同じリポジトリに sub PR が 2 つ以上あるときは積みます（後の sub PR の base を前の sub PR のブランチにする）。積まずに base が main の sub PR が 2 つ以上あると、本文に「積んでください」と出して待ちます。Draft の sub PR は指しません
2. **そろった**：すべての sub-issue が、main に入ったか、マージ前の sub PR がそろう（Draft でない・積みが正しい・`epic-approved` のほかの必須のチェックが通った・Chusai が人の判断を求めていない・変更依頼が残っていない）と、bot が Draft を外してレビューに進みます。main との衝突は、承認のあとに Chusai が解くので、条件にしません。Chusai の側の失敗（Claude の呼び出しが落ちたなど）の Request changes だけが残る sub PR は、変更依頼が残っていると数えません（[#1962](https://github.com/4rtofl/Gasho.Epic/issues/1962)）。衝突が残っているだけで、承認のあとにまた Chusai を呼ぶためです。頼む前も、頼んだあとも同じです。人の変更依頼と、Chusai が人の判断を求めた Request changes は、数えます。待っているものは、本文のチェックリストと `epic-acceptance` に出ます。頼んだあとも見続け、Approve の前に sub PR が Draft に戻るか変更依頼が付くと、Epic の PR を Draft に戻し、`review:human` と CODEOWNERS への依頼も外します。直ると、付け直してまた頼みます。必須のチェックが流れ直しただけでは、行き来が続かないように、Draft に戻しません。sub PR の変更依頼と Draft は bot にすぐには届かないので、反映は 10 分ごとの見直しを待つことがあります
3. **承認された**：今の中身に Approve が付くと、bot が sub PR の `epic-approved` を success にし、sub PR は自動マージで積みの下から順に main に入ります。main と衝突した sub PR は、Chusai が解いてから入ります（下の「承認のあとの衝突」）。`hold` のラベルがある sub PR は、success になっても、`hold` を外すまで main に入りません（[sub PR の自動マージ](sub-pr-auto-merge.md)）。待っているあいだ、本文と `epic-acceptance` の説明に、sub PR ごとの理由（Draft・`hold`・main か下の sub PR との衝突・変更依頼・Chusai の側の失敗・Chusai が人の判断を求めている・必須のチェック）を出します。承認のあとに付いた変更依頼が止めるのは、その sub PR だけで、Epic の PR は Draft に戻らず、ほかの sub PR は main に入ります
4. **すべて main に入った**：bot が submodule を main のマージのコミットに進めます。中身が同じなので Approve を数え、マージされます

- 中身のキーは、sub PR ごとの差分の足した行と消した行です（[`scripts/epic/content.ts`](../scripts/epic/content.ts)）。衝突せずに main を取り込んだだけなら変わりません
- 承認のあとに push したのが Chusai だけなら、差分が変わっても、前の Approve を数えます（[#1932](https://github.com/4rtofl/Gasho.Epic/issues/1932)）。bot は、承認が数えられた時点の sub PR ごとの先頭を本文の隠しコメントに残し、差分のキーが変わった sub PR だけ、ブランチの push の一覧（GitHub の activity）を、今の先頭から承認のときの先頭までたどります（[`scripts/epic/solved.ts`](../scripts/epic/solved.ts)）。コミットの作り手の名前は偽れるので、push した主で見分けます。ほかの主の push が 1 つでもあれば、Approve し直しです。force push・ブランチへの PR のマージがあるとき、一覧を読めないとき、承認のときの先頭までたどれないとき（読むのは新しい順に 100 件まで）、sub PR が増えたか減ったときも、数えません。人が main を取り込んだだけの push も、そのあとに Chusai が解いて差分が変わると、Approve し直しになります。承認より前の push で変わったときは、push した主が誰でも、今の中身への Approve を待ちます
- 承認のあとの衝突：承認が今の中身に数えられていないあいだ（`hold` や変更依頼が Epic の PR にあるあいだも）、bot は sub PR にラベル `chusai:skip` を付けて Chusai を止めます。承認が数えられると、自分が付けたラベルを外し、main と衝突している、base が main の sub PR に、1 回の承認につき 1 回ずつ、[`chusai-approved.yml`](../.github/workflows/chusai-approved.yml) で Chusai を呼びます（[`scripts/epic/chusai.ts`](../scripts/epic/chusai.ts)）。呼べなかったときは、次に動いたときにまた呼びます。ラベルを最後に付けたのが bot でなければ、人が付けたものとみて外しません。積んだ上の sub PR と、承認のあとに main が進んで生まれた衝突は、各リポジトリの `chusai.yml` が、毎朝 1 回（4:07 JST ごろ）動くので、次の朝の実行で解きます。待たずに解くには、sub PR にラベル `chusai:run` を付けます（`chusai:skip` のある sub PR では、付けても解きません）。main への push や、sub PR への push では動きません（[#2084](https://github.com/4rtofl/Gasho.Epic/issues/2084)）。承認のあと、ほかの sub PR の CI を待つだけで `epic-approved` が pending に戻っても、ラベルは付け直しません。順番待ちの Chusai が、ラベルを見て飛ばさないようにするためです
- bot は、Epic の PR のコメントに、Chusai が衝突を解いて差分が変わった sub PR と、解いたコミットを並べます。コメントは 1 つで、増えたら書き直します。解いても足した行と消した行が Approve したものと同じ sub PR は、並べません。Approve した差分と main に入る差分の違いを、あとから読めるようにするためです
- Chusai が直せないときは、sub PR に Request changes が付きます。人の判断が要るとき（コメントの印は `chusai state=needs-human`）は、ブランチが変わるまで Claude を呼び直しません。Claude の呼び出しそのものが落ちたとき（上限・API のエラー・push の拒否など。印は `chusai state=failed`）は、次の回で呼び直します。同じ先頭・同じ種類の Request changes は 1 回だけで、人が取り下げても出し直しません。担当が直して push すると、Approve し直しになります。衝突が無くなると、Chusai が次に動いたときに、自分の Request changes だけを取り下げます（`chusai:skip` の付いた PR と Draft の PR でも）
- 承認が外れたとき（中身が変わった、Request changes、`hold`）は、bot が sub PR の `epic-approved` を pending に戻します
- sub PR を main に入れるトークン（`SUB_PR_TOKEN`）が作れない・書き込みが断られたときは、本文の「マージ」の節と `epic-acceptance` に、何を待っているかを出して待ちます
- 承認の要らない Epic（`bump:patch`）は、sub PR が main に入ってから進めます。開いた sub PR が `.ael/` の禁じる依存を緩めるか、緩めるかどうかを bot が判断できないときだけは、承認の要る Epic と同じに、マージ前の sub PR を指して CODEOWNERS の人の Approve を待ちます（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)。何が緩める変更かは、[CONTRIBUTING.md の「AEL」](../CONTRIBUTING.md#aelael)）。bot は、`bump:patch` の親の開いた sub PR の変えたファイルを、動くたびに読み、`.ael/` を変えるものは、変更の前と後の `.ael/` を比べます。待つ sub PR とわけは、Epic の PR の本文の最初の段落に出ます。承認で `epic-approved` を success にし、承認が外れると pending に戻すのは、その待つ sub PR だけです。同じ親のほかの sub PR は、sub PR の bot がすぐ success を付け、チェックが通ると main に入ります。待つ sub PR がすべて main に入ると、親は `bump:patch` の扱いに戻り、マージされます

## sub PR のスクリーンショット

Epic の PR には、sub PR の本文のスクリーンショットを並べます（[`scripts/epic/shots.ts`](../scripts/epic/shots.ts)）。レビューする人が、どの画面がどう変わったかを PR を開いてすぐ見られるようにするためです。対象は、bot が Epic の PR を開くすべての親です。見せるだけで、`epic-acceptance` は止めません（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。

- 画面を変えた sub PR は、本文に画像（`![説明](URL)` か `<img ...>`）を貼ります。変えない sub PR は `画面の変更：なし` の行を書きます。コードブロック・`` ` `` の中・HTML のコメントの中は読みません
- 読むのは、sub-issue を閉じて main に入った sub PR と、マージ前の sub PR です。not planned の sub-issue と、この決まりが入る前に main に入った sub PR は数えません
- bot は、https の画像を本文の節「スクリーンショット」に並べます。画像の中身は見ません。見るのはレビューする人です
- 画像も `画面の変更：なし` も無い sub PR は、節のはじめに名前が、その sub PR の所に直し方が出ます。本文は、マージのあとでも直せます。直すと、次の作り直しで節に出ます
- Gasho.Installer と Gasho.Senju の sub PR には求めません（`shots.ts` の `SHOTS_EXEMPT_REPOS`）
- 決まりが入る前の Epic の PR を手元で見るときは、`node scripts/epic/main.ts plan <親の番号> --shots-since=<ISO の日時>` を使います

### 画像の置き場（ブランチ `screenshots`）

エージェントのセッションは CLI から GitHub の user-attachments に画像を上げられないので、Gasho.Epic のブランチ `screenshots` に置き、コミットに固定した URL を本文に貼ります（[`scripts/shots/branch.ts`](../scripts/shots/branch.ts)）。人は user-attachments で貼ってもかまいません。

- `screenshots` は、画像だけを置く、main と歴史をつながないブランチです。各リポジトリにはブランチを作りません
- 置き場所は `<リポジトリ>/<PR の番号>/<名前>` です。足すだけで、消す・書き換える・force push はしません。撮り直した画像は別の名前で置きます
- 置くのは `scripts/shots/push.ts` です。Gasho.Epic の作業ツリーは要らず、main の `scripts/` と Node 24 と、Gasho.Epic に push できるトークン（`GH_TOKEN`、無ければ `gh auth token`）があればよいです

```sh
node scripts/shots/push.ts --repo Gasho.GPUI --pr 271 shots/home.png=ホームの画面 shots/grant-dialog.png=画面を許すダイアログ
```

- 引数は `<ファイル>[=<説明>]` です。説明は alt になります。標準出力に画像ごとに 1 行の Markdown が出るので、そのまま sub PR の本文に貼ります
- PR が無い、画像でない（PNG・JPEG・GIF・WebP だけ）、5 MB を超える、同じ名前がもうある、のどれかなら、何も push せず 1 で終わります

## sub PR の完了の条件と試験

Epic の PR は、sub PR の本文に、完了の条件と試験の対応がそろうまで通しません（[`scripts/epic/tests-map.ts`](../scripts/epic/tests-map.ts)）。レビューする人が、条件ごとに何で確かめたかを 1 か所で見るためです。人が見ずにマージされる `bump:patch` では、ふるまいを守るのは試験だけです。

- 対象は、bot が Epic の PR を開くすべての親です
- sub PR は、本文に `## 完了の条件と試験` の節を書き、閉じる sub-issue の `## 完了の条件` を同じ番号で並べ、それぞれに `試験：` か `試験にしない：` の行を書きます（[PR の本文](../CONTRIBUTING.md#pr-の本文)）
- 節が無い、項目の数が閉じる sub-issue の完了の条件の数と合わない、どちらの行も無い項目がある、のどれかに当たる sub PR が 1 つでもあると、`epic-acceptance` は failure になり、本文の節「完了の条件と試験」に足りないものが出ます。そろうと、同じ節に sub PR ごとの対応が並びます
- この決まりが入る前に開いた sub PR は数えません
- 試験が本当にあるか、条件を確かめているかは、bot は見ません。レビューする人が見ます
- 決まりが入る前の Epic の PR を手元で見るときは、`node scripts/epic/main.ts plan <親の番号> --tests-since=<ISO の日時>` を使います

## サイト記載内容の変更がある Epic の PR

親の Issue に `site` があると、Epic の PR は、公式サイト（4rtofl/Gasho）を直す PR がそろうまで通しません（[`scripts/epic/site.ts`](../scripts/epic/site.ts)。[#1761](https://github.com/4rtofl/Gasho.Epic/issues/1761)）。変更が出たのに、サイトの説明が古いまま残るのを防ぐためです。

- 4rtofl/Gasho の sub-issue のそれぞれに、閉じる PR（開いていて Draft でないか、マージ済み）があると、そろったとします。sub-issue が開いたままでもかまいません。not planned で閉じた sub-issue は数えず、数える sub-issue が 1 つも無いと、そろったとしません
- 足りないあいだ、本文の節「サイト記載内容の変更」に、足りないものが出ます。ほかの sub-issue がそろったあとは、`epic-acceptance` も failure になり、説明に理由が出ます。承認の要る Epic では、承認されても sub PR を main に入れません
- サイトの PR のマージは待ちません。4rtofl/Gasho は main に入るとすぐに公開されるので、この変更を含むリリースが出たあとに、人がマージします
- 4rtofl/Gasho の sub-issue は、ほかの sub-issue とは別に数えます。チェックリスト・Draft を外すとき・スクリーンショット・完了の条件と試験には入れません。ほかの sub-issue が 1 つも無い親は、つながるまで待ちます
- サイトの sub-issue と PR の変化は、知らせを待たずに、10 分ごとの見直しで拾います
- `site` の無い親に 4rtofl/Gasho の sub-issue をつなぐと、ほかの sub-issue と同じに数えます（PR のマージで閉じるまで待ちます）

## 手で更新するとき

手で submodule を進めてコミットするのは、bot が PR を開かない親の Issue の作業が、関わるリポジトリのすべてで main に入ったときだけです。調べもので手元を `git submodule update --remote` するのはかまいません。

- 指すのは、各リポジトリの main に入ったコミットだけです
- submodule の中のコードは、ここで直さず、そのリポジトリで PR を出します
- submodule を足す・外すときは、このリポジトリに Issue を立てて決めてからにします
- リリースは main の gitlink から出るので、手で更新した PR がマージされると、次の 15 分ごとの起動でリリースに出ます

```sh
git switch -c update-submodules
git submodule update --remote Gasho.Hub Gasho.GPUI  # 更新するものだけを指定する
git diff --submodule=log                            # 取りこむコミットを確かめる
git commit -am "submodule を更新する: Gasho.Hub・Gasho.GPUI"
```

コミットの本文と PR には、更新した理由（親の Issue の番号）を書きます。main には直接 push せず、PR にします。
