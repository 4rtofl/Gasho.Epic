<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Gasho に貢献する

Gasho の 10 のリポジトリ（Gasho.Epic・Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Mobile・Gasho.GPUI・Gasho.Plugins・Gasho.Senju・Gasho.Installer・Gasho.iOS）に変更を入れるときの決まりです。決まりの元はこのファイル 1 つで、各リポジトリの CONTRIBUTING.md と AGENTS.md は、ここを指します（[#257](https://github.com/4rtofl/Gasho.Epic/issues/257)）。

bot の仕組みと入れ方、細かい規則は [docs/](docs/) にあります（目次は [README](README.md#docs)）。ここには、貢献する人が守ることと、Issue を立ててから変更がリリースに出るまでの流れを書きます。

## 流れ

1. Gasho.Epic に、テンプレートから Issue を立てる（親の Issue）
2. 立てる人がテンプレートで選んだ「変更の大きさ」と「UI/UX の変更」から、bot が `bump:*`・Issue type・`beta`・`ui-ux` を付ける（AI は呼ばない）
3. 取りかかる人が、変更が要るリポジトリに sub-issue を立てて親の Issue につなぎ、取りかかる。sub-issue に自分を Assign し、Status を「In progress」にする。親の Issue と、それを束ねる `[EpicGames]` の Issue にも、自分を Assign する
4. そのリポジトリにブランチを作り、完了の条件ごとの試験を実装より先のコミットに書いてから実装し、自分を Assign した PR（sub PR）を出す。本文の「完了の条件と試験」に、条件と試験の対応を書く。承認の要らない Epic（`bump:patch` で `ui-ux` の無いもの）の sub PR は、必須のチェックが通ると、自動でマージされる。承認の要る Epic（`bump:minor`・`bump:major`、`ui-ux`）の sub PR と、親の `bump:*` によらず `.ael/` の下を変える sub PR は、必須のチェックが通っても main に入らず、Epic の PR の承認を待つ（下の「[AEL](#aelael)」）
5. bot が、Gasho.Epic に submodule を進める PR（Epic の PR）を開いている。bot は、sub PR の Assignee を Epic の PR に足し、sub PR の本文の条件と試験の対応を確かめて並べる。承認の要らない Epic では、sub-issue がすべて閉じると、必須のチェックが通ってマージされる。承認の要る Epic と、`.ael/` の下を変える開いた sub PR がある Epic では、Epic の PR はマージ前の sub PR を指し、sub PR がそろうとレビューに進む。承認されると、bot が sub PR を main に入れてから、Epic の PR をマージする。ほかの Epic の sub PR を一緒に運んでも待たない。ただし、新しい形の前に承認前のまま main に入り、そのあと revert した sub PR を、その revert なしで運ぶあいだは待つ
6. Epic の PR がマージされると、次の 15 分ごとの起動で、各リポジトリのリリースが出る
7. Feature（`beta` の付いた Issue）は Gasho Canary のビルドにだけ入る。Epic の PR のマージで Gasho Canary に出たら、bot が「Beta の判定：<元の題>」の Issue を立てる。Gasho Canary で使ったコントリビューターが、正規版・プラグイン・改善・廃止を決め、判定のあとの作業を書いて、本文の「変更の大きさ」と「UI/UX の変更」を書き換える。作業の sub-issue は、ほかの Issue と同じに、取りかかる人が立てる。流れは 「[Beta 機能の流れ](docs/beta.md)」にあります

図にすると、次のようになります。橙は人（エージェントも含む）がすること、青は bot がすることです。Gasho.Epic 自身の PR（`epic/` のブランチ以外）や `hold`、待つあいだの衝突を直す Chusai などの例外は、図には入れず、下の各節に書いています。図の「承認の要る Epic」は、Epic の PR が承認を求める親（`bump:minor`・`bump:major`・`bump:*` の無いもの、`ui-ux` のもの。外したリポジトリだけの親は `bump:*` で決める）のことです（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)。下の「[sub PR](#sub-pr)」）。図の「`.ael/` を変える」は、sub PR が `.ael/` の下のファイルを変えることです。その sub PR は、親の `bump:*` によらず承認の要る Epic と同じに待ち、その親の Epic の PR は人のレビュー（`review:human`）に回ります（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)。下の「[AEL](#aelael)」）。図の「外したリポジトリだけ」は、sub-issue がすべて、`review:ui-ux` の Approve から外したリポジトリ（一時的に外している Gasho.GPUI。[#677](https://github.com/4rtofl/Gasho.Epic/issues/677)。ずっと外す Gasho.Installer（[#1065](https://github.com/4rtofl/Gasho.Epic/issues/1065)）と Gasho.Senju（[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)））にある親のことです（下の「[Epic の PR](#epic-の-pr)」）。

```mermaid
flowchart TD
  parentIssue["Gasho.Epic に親の Issue を立てる<br>テンプレートで「変更の大きさ」と「UI/UX の変更」を選ぶ"]:::person
  addLabels["選んだ答えからラベルを付ける<br>Feature は bump:minor と beta、patch・nitpick は bump:patch<br>UI/UX の変更が「あり」なら ui-ux も付ける"]:::bot
  subIssue["変更が要るリポジトリに sub-issue を立てる<br>親の Issue につなぎ、Status を In progress にする<br>sub-issue・親の Issue・[EpicGames] の Issue に自分を Assign する"]:::person
  subPr["ブランチを作り、完了の条件ごとの試験を実装より先のコミットに書き、<br>自分を Assign した sub PR を出す<br>本文の「完了の条件と試験」に、条件と試験の対応を書く<br>ui-ux の親なら、本文にスクリーンショットか「画面の変更：なし」を書く（Gasho.Installer・Gasho.Senju は求めない）"]:::person
  autoMerge["必須のチェックが通ると、sub PR を自動でマージする<br>Epic の PR の submodule も進め、sub PR の Assignee を Epic の PR に足す"]:::bot
  holdSub["sub PR を main に入れず、epic-approved を pending にして待つ<br>Epic の PR の submodule を、マージ前の sub PR の head に向け、<br>sub PR の Assignee を Epic の PR に足す"]:::bot
  testsMap["sub PR の本文の完了の条件と試験の対応を Epic の PR に並べる<br>節が無い・項目の数が合わない・試験の行が無い項目がある sub PR があると、<br>Epic の PR を通さない（この決まりより前に開いた sub PR は数えない）"]:::bot
  shots["sub PR の本文のスクリーンショットを Epic の PR に並べる<br>画像も「画面の変更：なし」も無い sub PR があると、Epic の PR を通さない"]:::bot
  undraft["Epic の PR の Draft を外す<br>sub-issue がすべて main に入ったとき<br>（承認の要る Epic では、sub PR がそろったとき）"]:::bot
  askReview["Assign の人（無ければ起票者）以外の Org の人から<br>1 人を選んでレビューを依頼する<br>Web・Hub・Daemon・Plugins の sub-issue があれば、検証ステージにも上げる"]:::bot
  approveTwo["触って確かめ、Assign の人（無ければ起票者）以外の 1 人が Approve する"]:::person
  checkOnly["必須のチェックだけを見る"]:::bot
  routeReview["決まった規則で振り分ける<br>.ael/ を変える sub PR があれば review:human"]:::bot
  autoReview["Claude の自動レビューが approve する"]:::bot
  humanReview["CODEOWNERS の人が Approve する"]:::person
  subToMain["sub PR の epic-approved を success にし、<br>sub PR を積みの下から main に入れる<br>Epic の PR の submodule を main のマージのコミットに進める"]:::bot
  carryWait["revert した sub PR を、その revert なしで運ぶときは、<br>submodule の範囲に revert が入るまで待つ"]:::bot
  epicMerge["Epic の PR をマージする"]:::bot
  releaseBeta["リリースを出す<br>15 分ごとの起動で、各リポジトリから出る<br>Feature は Gasho Canary のビルドにだけ入る"]:::bot
  judgeIssue["「Beta の判定」の Issue を立てる"]:::bot
  decideBeta["Gasho Canary で使ってから、正規版・プラグイン・改善・廃止を決める<br>正規版なら、Canary の実装を Stable の側に移す"]:::person
  promoteStable["公開済みの Canary の版を 1 つ選び、Gasho.GPUI の workflow で Gasho（Stable）を切り出して出す"]:::person
  recordStable["出たアプリを確かめ、stable.json の gpui に版を書く PR を出してマージする"]:::person
  fixStable["先に main に入れた直しを stable へ cherry-pick する PR を出し、人がマージする<br>workflow で、z を 1 つ上げた Stable を出し直す"]:::person

  parentIssue --> addLabels
  addLabels --> subIssue
  subIssue --> subPr
  subPr -->|"承認の要らない Epic（bump:patch で ui-ux なし、外したリポジトリだけの bump:patch）で、.ael/ を変えない"| autoMerge
  subPr -->|"承認の要る Epic（bump:minor・bump:major、ui-ux）か、.ael/ を変える"| holdSub
  autoMerge --> testsMap
  holdSub --> testsMap
  testsMap -->|"ui-ux あり"| shots
  testsMap -->|"ui-ux なし"| undraft
  shots --> undraft
  undraft -->|"ui-ux あり（外したリポジトリだけの親を除く）"| askReview
  undraft -->|"ui-ux なしか外したリポジトリだけ、bump:patch で、.ael/ を変える開いた sub PR が無い"| checkOnly
  undraft -->|"ui-ux なしか外したリポジトリだけ、bump:minor・bump:major か、.ael/ を変える開いた sub PR がある"| routeReview
  askReview --> approveTwo
  routeReview -->|"review:auto"| autoReview
  routeReview -->|"review:human"| humanReview
  approveTwo --> subToMain
  autoReview --> subToMain
  humanReview --> subToMain
  subToMain --> carryWait
  checkOnly --> carryWait
  carryWait -->|"revert なしで運ぶものが無い"| epicMerge
  epicMerge --> releaseBeta
  releaseBeta -->|"Feature のとき"| judgeIssue
  judgeIssue --> decideBeta
  releaseBeta -->|"Stable のアプリを出すとき"| promoteStable
  promoteStable --> recordStable
  recordStable -->|"Stable に急ぎの直しが要るとき"| fixStable
  fixStable --> recordStable

  classDef person fill:#FDF3E7,stroke:#C9762B,color:#1B232E
  classDef bot fill:#EBF2FA,stroke:#4A7FB8,color:#1B232E
```

## Issue

### 立てる

- Issue は、Gasho.Epic に立てます。どのリポジトリの変更でも、1 つのリポジトリの中で閉じる変更でも同じです（[#6](https://github.com/4rtofl/Gasho.Epic/issues/6)）。各リポジトリには、Gasho.Epic の Issue につながない Issue を立てません。各リポジトリに立てるのは、親の Issue につなぐ sub-issue だけです（「[sub-issue を立てる](#sub-issue-を立てる)」）
- テンプレート（「変更の提案」「不具合」）から立てます。空の Issue は立てられません。bot が、テンプレートの「変更の大きさ」と「UI/UX の変更」を読んでラベルを付けるためです
- ほかのリポジトリの Issue は、`4rtofl/Gasho.Hub#1` のように、リポジトリ名を付けて書きます。`#1` だけだと、そのリポジトリの Issue を指します

### Gasho.Web には機能を足さない

Gasho.Web は撤退します（[#1020](https://github.com/4rtofl/Gasho.Epic/issues/1020)）。撤退の案内を出す版（[4rtofl/Gasho.Web#450](https://github.com/4rtofl/Gasho.Web/issues/450)）が最後の版で、新しい機能を足しません。画面の作業は Gasho.GPUI で行います。

- テンプレートの「関わりそうなリポジトリ」と「起きた所」に、Gasho.Web・gasho-web はありません
- Gasho.Web に、機能を足す sub-issue を立てません
- リポジトリと submodule、検証ステージは、[#1021](https://github.com/4rtofl/Gasho.Epic/issues/1021) まで残ります。それまでは、下の必須のチェックとリリースの決まりも、Gasho.Web に当たります

### 変更の大きさと UI/UX の変更

テンプレートでは、次の 2 つを必ず選びます（[#610](https://github.com/4rtofl/Gasho.Epic/issues/610)）。

- 変更の大きさ：Feature（機能を足す・変える）・patch（直す・整える）・nitpick（文言・試験・文書など、ふるまいの変わらない小さな直し）。迷ったら大きいほうを選びます
- UI/UX の変更：あり（画面の見た目や操作が変わる）・なし

Issue が立つと、bot（AI は呼ばない）が、答えから次のラベルと Issue type を付けます。

| 変更の大きさ | `bump:*` | Issue type | `beta` |
| --- | --- | --- | --- |
| Feature | `bump:minor` | Feature | 付ける |
| patch | `bump:patch` | Bug（「不具合」）か Task（「変更の提案」） | 付けない |
| nitpick | `bump:patch` | Task | 付けない |

- UI/UX の変更が「あり」なら `ui-ux` を付けます。`ui-ux` の付いた Issue の Epic の PR は、検証ステージで触って確かめ（[#616](https://github.com/4rtofl/Gasho.Epic/issues/616)）、親の Issue に Assign された人（Assign が無ければ起票者）以外の Org の人 1 人の Approve でマージします（[#711](https://github.com/4rtofl/Gasho.Epic/issues/711)・[#887](https://github.com/4rtofl/Gasho.Epic/issues/887)。下の「[Epic の PR](#epic-の-pr)」）。sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれか（またはそのいくつか）にある親は、`ui-ux` があってもその Approve を待ちません。Gasho.GPUI は一時的な扱い（[#677](https://github.com/4rtofl/Gasho.Epic/issues/677)）、Gasho.Installer（[#1065](https://github.com/4rtofl/Gasho.Epic/issues/1065)）と Gasho.Senju（[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）はずっとの扱いです
- `bump:major` は選択肢に置きません。要るときは、人がラベルを付け替えます
- Feature は Beta 機能として Gasho Canary のビルドにだけ入れ、使ってから正規版・プラグイン・改善・廃止を決めます（#263・[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。`beta` は、その印です。流れは 「[Beta 機能の流れ](docs/beta.md)」にあります。Feature を立てるときは、テンプレートの「仮説」と「確かめ方」を書きます

見立てが変わったら、本文の答えを書き換えます。bot が、答えの変わった欄のラベルを付け直します。人が付けた・外した `bump:*`・`beta`・`ui-ux` は、bot が上書きしません。人が `bump:*` を付けると、bot は、開いている sub-issue のラベルもそれに合わせます。詳しくは 「[Issue のラベル](docs/issue-labels.md)」にあります。

bot は sub-issue を立てません（[#461](https://github.com/4rtofl/Gasho.Epic/issues/461)）。sub-issue の分け方は、取りかかる人が作業の中で決めます。

### sub-issue を立てる

sub-issue は、取りかかる人（エージェントも含む）が立てます。

- 変更が要るリポジトリに、1 つのリポジトリに 1 つを目安に立てます。調べるだけ・確かめるだけのリポジトリには立てません
- 立てたら、Gasho.Epic の親の Issue の sub-issue につなぎます（親の Issue の「Create sub-issue」か「Add existing issue」、または `gh api` で `POST /repos/4rtofl/Gasho.Epic/issues/<親の番号>/sub_issues`）
- 親と同じ `bump:*` を付けます。そのリポジトリにラベルが無ければ、Gasho.Epic と同じ名前で作ります
- 貢献の流れを変える親なら、Gasho.Epic にも、このファイルを直す sub-issue を立てます（「[この決まりを変えるとき](#この決まりを変えるとき)」）
- `ui-ux` の変更が、検証ステージのモックのシナリオで見えないとき（モックが、その画面の状態を作れないとき）は、同じ親の Issue で、Gasho.Daemon にシナリオを足す sub-issue も立てます（[#717](https://github.com/4rtofl/Gasho.Epic/issues/717)）。シナリオの書き方は、4rtofl/Gasho.Daemon の `docs/mock-agents.md` にあります

```sh
# 例：Gasho.Hub に sub-issue を立てて、Gasho.Epic#123 につなぐ
url=$(gh issue create -R 4rtofl/Gasho.Hub --title "<題>" --body-file body.md --label bump:minor)
gh api -X POST repos/4rtofl/Gasho.Epic/issues/123/sub_issues -F sub_issue_id="$(gh api "repos/4rtofl/Gasho.Hub/issues/${url##*/}" -q .id)"
```

題は、そのリポジトリでやることを、日本語で短く書きます。「[Hub]」のような接頭辞は付けません。本文は、次の形にします。

1. 親への参照と、この作業が親の中で何のためにあるか。1 行めは `4rtofl/Gasho.Epic#<親の番号> の <n> つめの作業です。`（Gasho.Epic の中なら `#<親の番号>`）
2. `## やること`：箇条書き
3. `## 完了の条件`：番号を付けた箇条書き（`1.`・`2.`）。親の「終わりの条件」を、リポジトリごとに分けたもの。1 つの条件を 1 つの試験で確かめられる形（「〜のとき、〜すると、〜になる」）で書きます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。番号は、sub PR の本文の「完了の条件と試験」で、条件と試験を対応させるのに使います（下の「[PR の本文](#pr-の本文)」）
   - 不具合を直す sub-issue では、1 つめの完了の条件を「再現の手順をなぞる試験が、直す前に落ち、直したあとに通る」にします
   - 試験にしにくい条件（見た目、実機でしか見えない動きなど）は、そうと分かるように書き、確かめ方（スクリーンショット・検証ステージ・実機）を添えます
4. `## 対象外`：この sub-issue ではやらないこと
5. Feature（親に `beta` が付いている）なら、`## Beta 機能` の節を足します。`#1016` は、Gasho.Epic の中なら `#1016`、ほかのリポジトリなら `4rtofl/Gasho.Epic#1016` と書きます。そのリポジトリに当たらない行は消します。判定の Issue の作業では足しません。正規版なら、Canary の実装を Stable の側に移し、古いほうを消すことを「やること」に書きます

```markdown
## Beta 機能

- Gasho Canary のビルドにだけ入れる（4rtofl/Gasho.Epic#1016）。Gasho（Stable）のビルドには入れない
- アプリ（Gasho.GPUI）では、Stable の画面の上に分岐を足さず、画面やモジュールの単位で `#[cfg(feature = "canary")]` の別のファイルに書く
- gasho-hub・gasho-daemon では、口を足す形で入れる。アプリは、対応しているかを見て使う。gasho-daemon が自分から動きを変える機能は、アプリが頼んだときだけ動かす（決まりは 4rtofl/Gasho.Hub の `docs/compatibility.md`）
```

作業に順番があるとき（protocol を変えてから、それを使う側を変えるなど）は、どれが先に main に入る必要があるかを、親の Issue か sub-issue に書きます。

承認の要る Epic（`bump:minor`・`bump:major`・`bump:*` の無いもの、`ui-ux` のもの）で、同じリポジトリに sub-issue が 2 つ以上あるときは、その sub PR を積みます（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。承認の要る Epic の sub PR は、承認まで main に入らない（下の「[sub PR](#sub-pr)」）ので、後の sub PR は、前の sub PR の上に作ります。

- 後の sub PR のブランチは、前の sub PR のブランチから作り、PR の base を前の sub PR のブランチにします（`gh pr create --base feat/<前の番号>-<名前>`）。いちばん下の sub PR だけ、base を main にします
- Epic の PR の submodule は、いちばん上の sub PR の head を指します。積まずに base が main の sub PR が同じ Epic の同じリポジトリに 2 つ以上あると、Epic の PR の本文に「積んでください」と出て、そろったと数えません
- 承認のあと、bot は下から順に main に入れます。マージした sub PR のブランチは消えるので、GitHub が上の sub PR の base を main に付け替え、bot がそれを見て自動マージを有効にします
- 前の sub PR を直したら、上の sub PR のブランチにも取り込みます（`git merge`）。Epic の PR と検証ステージは、いちばん上の sub PR の head だけを見るためです
- 承認の要らない Epic（`bump:patch` で `ui-ux` の無いもの）では、sub PR はチェックが通るとすぐ main に入るので、積まずに、どれも base を main にします

親につないだ sub-issue は、10 分ごとの見直しで、Epic の bot に拾われます。bot の実行が混んでいると、見直しが取り消され、30 分より長くかかることがあります。Epic の PR のチェックリストと `epic-acceptance` に、その sub-issue が入ります。すぐに反映するなら、Actions の「Epic」を、親の番号を入れて手で動かします。

### いくつかの Issue を束ねる

いくつかの親の Issue を束ねる親は、題の先頭に `[EpicGames]` を付け、ラベル `EpicGames` を付けます。束ねる親の sub-issue は、Gasho.Epic の親の Issue です。順番と、どのリポジトリが先に入るかは、親の Issue に書きます。

### 担当する

Issue に取りかかるときは、作業を始める前に、作業する sub-issue に自分を Assign し、Status を「In progress」にします。親の Issue（Gasho.Epic の Issue）と、それを束ねる `[EpicGames]` の Issue（上の「[いくつかの Issue を束ねる](#いくつかの-issue-を束ねる)」）にも、まだ入っていなければ自分を Assign します。2 人目以降が、同じ親の別の sub-issue に取りかかるときも同じです（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)）。親の Issue の Status は、最初の sub-issue に取りかかる人が「In progress」にします。誰がどれを進めているかを、Issue と PR の一覧から分かるようにするためです。

誰を Assign するかは、次のとおりです。

- sub-issue：取りかかった人
- 親の Issue：その親の sub-issue に取りかかった人の全員
- `[EpicGames]` の Issue：束ねる親の sub-issue に取りかかった人の全員
- sub PR：作った人（下の「[Assign](#assign)」）
- Epic の PR：bot が、sub PR の Assignee を足す（下の「[Epic の PR](#epic-の-pr)」）

親の Issue に Assign された人の Approve は、`ui-ux` の Epic の PR では数えません（[#887](https://github.com/4rtofl/Gasho.Epic/issues/887)。下の「[Epic の PR](#epic-の-pr)」）。取りかかる人が増えるほど、Approve できる人は減ります。Org の人が全員 Assign されると、誰も除かず、誰の Approve も数えます。

Status は Issue の「Status」で、組織 4rtofl のどのリポジトリでも同じ 7 つの値（Backlog・Todo・In progress・In review・Done・Not planned・Duplicate）を使います。コマンドで行うときは、次のようにします（`<リポジトリ>` と `<番号>`・`<親の番号>` を置き換える）。

```sh
gh issue edit <番号> -R 4rtofl/<リポジトリ> --add-assignee @me
gh api graphql \
  -f query='mutation($issue: ID!) { setIssueStatus(input: {issueId: $issue, statusId: "IS_kgAE"}) { clientMutationId } }' \
  -f issue="$(gh issue view <番号> -R 4rtofl/<リポジトリ> --json id -q .id)"
# 親の Issue と、それを束ねる [EpicGames] の Issue（無ければ何もしない）にも Assign する
gh issue edit <親の番号> -R 4rtofl/Gasho.Epic --add-assignee @me
games=$(gh api repos/4rtofl/Gasho.Epic/issues/<親の番号>/parent -q .number 2>/dev/null) && gh issue edit "$games" -R 4rtofl/Gasho.Epic --add-assignee @me
```

`IS_kgAE` は「In progress」の ID です。ほかの値の ID は、`gh api graphql -f query='{ organization(login: "4rtofl") { planningStatuses(first: 20) { nodes { id name } } } }'` で見られます。

PR がマージされて sub-issue が閉じると、bot が sub-issue の Status を「Done」にします（[#236](https://github.com/4rtofl/Gasho.Epic/issues/236)）。手で直す必要はありません。

## ブランチと PR

### ブランチ

- sub-issue のリポジトリに、`feat/<sub-issue の番号>-<短い名前>` で作ります。不具合を直すときは `fix/<sub-issue の番号>-<短い名前>` にします（例：`feat/258-contributing`）
- fork からの PR は受け付けません。レビューもマージもしません。変更は、4rtofl のメンバーが、同じリポジトリのブランチから出します。sub PR の自動マージも、同じリポジトリのブランチの PR だけが対象です

### PR の題

やることを日本語の「〜する」で書き、末尾に `（4rtofl/Gasho.Epic#<親の番号>）` を付けます。番号は、sub-issue ではなく、Gasho.Epic の親の Issue の番号です。

```text
CONTRIBUTING.md を作り、README・AGENTS.md・自動レビューの追いかけの Issue を今の運用に揃える（4rtofl/Gasho.Epic#257）
```

### PR の本文

作業した sub-issue を、`Closes 4rtofl/Gasho.<リポジトリ>#<番号>` の形で書きます。同じリポジトリの Issue でも、`Closes #<番号>` ではなく、この形にします。PR がマージされると sub-issue が閉じ、bot が Epic の PR を進めます。

```text
Closes 4rtofl/Gasho.Hub#115
```

- 閉じる Issue が、すべてそのリポジトリの sub-issue のときだけ、自動マージの対象になります
- sub-issue は、main に入った PR で閉じます。手で閉じた sub-issue があると、Epic の PR は通りません。やめた作業は、not planned で閉じます
- 親の Issue に `ui-ux` があるときは、画面を変えた sub PR の本文にスクリーンショット（`![説明](URL)` か `<img ...>`）を貼ります。画面を変えない sub PR（Daemon・Hub の下回りなど）は、本文に `画面の変更：なし` の行を書きます。どちらも無い sub PR があると、Epic の PR は通りません（[#809](https://github.com/4rtofl/Gasho.Epic/issues/809)。下の「[Epic の PR](#epic-の-pr)」）。Gasho.Installer と Gasho.Senju の sub PR には求めません。どちらも無くても Epic の PR を止めず、画像があれば同じに並べます（[#1084](https://github.com/4rtofl/Gasho.Epic/issues/1084)・[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）。sub PR の必須のチェックには入らず、止まるのは Epic の PR だけです。マージの前でもあとでも本文を直せます。コードの中（`` ` `` や ```` ``` ````）と HTML のコメントの中に書いたものは数えません
- 閉じる sub-issue の「完了の条件」と試験の対応を、`## 完了の条件と試験` の節に書きます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。完了の条件を同じ番号で、番号を付けた箇条書きで並べ、それぞれの下に `試験：`（確かめる試験のファイルと名前）か `試験にしない：`（わけと確かめ方）の行を書きます。sub-issue を 2 つ以上閉じる sub PR は、全部の条件を続けて並べます。節が無い・項目の数が閉じる sub-issue の完了の条件の数と合わない・どちらの行も無い項目がある sub PR があると、Epic の PR は通りません（下の「[Epic の PR](#epic-の-pr)」）。スクリーンショットと同じに、sub PR の必須のチェックには入らず、マージの前でもあとでも本文を直せ、コードの中と HTML のコメントの中に書いたものは数えません。この決まりが main に入る前に開いた sub PR には求めません。試験の名前が本当にあるか、その試験が条件を確かめているかは、bot は見ず、自動レビューとレビューする人が見ます
- 画像は、人は今までどおり、PR の本文の編集で落として user-attachments の URL を貼ってもかまいません。エージェントのセッションは user-attachments に上げられないので、Gasho.Epic のブランチ `screenshots` に `scripts/shots/push.ts` で置き、出た Markdown を本文に貼ります（[#839](https://github.com/4rtofl/Gasho.Epic/issues/839)。人も使えます）。置き場所は `<リポジトリ>/<PR の番号>/<名前>` で、URL は push したコミットに固定されます。`screenshots` は足すだけで、消す・書き換える・force push はしません。詳しくは 「[sub PR のスクリーンショット](docs/epic-pr.md#sub-pr-のスクリーンショット)」にあります

```markdown
## 完了の条件と試験

1. 〜すると、〜になる
   試験：`<ファイル>` の `<試験の名前>`
2. 〜すると、〜が見える
   試験にしない：見た目の変化のため。確かめ方：スクリーンショット
```

```text
画面の変更：なし
```

```sh
# Gasho.Epic の作業ツリーは要らない（Node 24 と、Gasho.Epic に push できる GH_TOKEN か gh のログイン）
node scripts/shots/push.ts --repo Gasho.Web --pr 271 home.png=ホームの画面 grant-dialog.png=画面を許すダイアログ
```

### Assign

- sub PR は、作った人が自分を Assign します（`gh pr create --assignee @me`。作ったあとなら `gh pr edit <番号> -R 4rtofl/<リポジトリ> --add-assignee @me`）
- Epic の PR は、bot が Assign します。bot は、sub PR の Assignee を Epic の PR に足します（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)。下の「[Epic の PR](#epic-の-pr)」）

### コミット

- エージェントが書いたコミットには、そのエージェントの trailer を付けます。Claude Code なら `Co-Authored-By:` と `Claude-Session:` です
- 取りかかる人（エージェントも含む）は、完了の条件ごとの試験を、実装より先のコミットに書きます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。作ったものに合わせた試験にならず、条件の読み違いを試験で見つけられるようにするためです。手元で試験を流すリポジトリ（Gasho.Hub・Gasho.Web・Gasho.Plugins・Gasho.Epic など）では、実装の前に流して、落ちることを確かめます。手元でビルドしないリポジトリ（下の「[ビルドと試験](#ビルドと試験)」の Gasho.Daemon・Gasho.GPUI・Gasho.Senju・Gasho.Installer・Gasho.Mobile。[#860](https://github.com/4rtofl/Gasho.Epic/issues/860)）では、落ちることの確かめは求めません。先に落ちたことは、bot は確かめません
- マージは squash だけです。PR のコミットは、1 つにまとめて main に入ります

## ビルドと試験

Gasho.Daemon・Gasho.GPUI・Gasho.Senju・Gasho.Installer（Rust）、Gasho.Mobile（Gradle・Xcode）、Gasho.iOS（Rust・Xcode）のビルドと試験は、手元で流さず、GitHub Actions に任せます（[#860](https://github.com/4rtofl/Gasho.Epic/issues/860)。Gasho.Senju は [#822](https://github.com/4rtofl/Gasho.Epic/issues/822)、Gasho.Installer は [#1116](https://github.com/4rtofl/Gasho.Epic/issues/1116)、Gasho.iOS は [#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169) で足した）。いくつものセッションが同じ機械で同時にビルドすると、CPU とメモリとディスクを使い切り、ほかのセッションまで遅くなるからです。PR の CI（`ci.yml`）は、手元で流すのと同じ試験とビルドを回します。Gasho.Daemon・Gasho.GPUI・Gasho.Senju・Gasho.Installer では `clippy (linux-x64)`・`test (linux-x64)` など、Gasho.Mobile では `デスクトップのテスト`・`Android のテストとビルド`・`iOS のテストとビルド` です。Gasho.iOS では、`reuse lint`・`cargo fmt --all --check`・`ci/test_check_events.py` を流す `fmt`、アプリに入れるページ（GPUI の画面の wasm とプラグインの component）を Linux で組み、指の動きを流して画面のスクロールを確かめる試験（Linux の `cargo test`）も流す `web`、アプリを組んでシミュレーターで起動する `ios` です。main への push と手で流したとき（`workflow_dispatch`）は、TestFlight に上げる `testflight` の job も流れます（下の「[Gasho.iOS で人が行うこと](#gashoios-で人が行うこと)」）。GitHub の macOS のランナーでは、シミュレーターが WebGL で描けないので、描けるかは実機（TestFlight）で確かめます。

- 手元で流すのは、そのリポジトリの CONTRIBUTING.md の「手元で確かめる」にある軽い確かめだけです。Gasho.Daemon と Gasho.GPUI では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint`、Gasho.Senju と Gasho.Installer ではそれに加えて、リリースのスクリプトを変えたときの `node --test scripts/*.test.ts`、Gasho.Mobile では `pipx run reuse==6.3.0 lint` と、機能の画面が色を直に作っていないかの `grep`、Gasho.iOS では `pipx run reuse==6.3.0 lint`・`cargo fmt --all --check`・`python3 -B -I ci/test_check_events.py` です（下の「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」の表にもあります）
- `cargo build`・`cargo clippy`・`cargo test`、`./gradlew` のテストとビルド、`xcodebuild` は流しません。PR の CI に任せ、落ちたら `gh run view <run> --log-failed` で読んで直します。Gasho.Epic の submodule の中で触るときも同じです
- Gasho.GPUI・Gasho.Hub・Gasho.Web の macOS の確かめは、PR の CI では流れません。main への push で流れ、PR のブランチでは手で流します（下の「[main で流す macOS の確かめ](#main-で流す-macos-の確かめ)」）
- Gasho.Daemon で `protocol/schema/` を変えたときの `protocol/generate.sh` は、手元で流します。作り直したファイルを commit するためで、動かすのは小さな `protogen` だけです
- 試す前にマージされたくないときは、Draft の PR で CI を回します。sub PR の自動マージは Draft を対象にしません。CI の `pull_request` は Draft でも走ります
- できたバイナリが要るとき（画面を撮る、動きを確かめる）は、手元でビルドせず、ビルドの workflow を流して、Artifact を `gh run download` で受け取ります。Gasho.Mobile の Android のデバッグ用の APK も同じです。手順は、下の表と、各リポジトリの CONTRIBUTING.md にあります
- Gasho.Mobile の画面のテストの正しい画像も、手元では描かず、CI（`ci.yml`）を `record-screenshots` を付けて流し、Artifact `screenshots` を受け取ります（Gasho.Mobile の CONTRIBUTING.md の「[画面のテストの正しい画像を受け取る](https://github.com/4rtofl/Gasho.Mobile/blob/main/CONTRIBUTING.md#画面のテストの正しい画像を受け取る)」）
- 利用者が手元でのビルドを頼んだときと、GitHub Actions が使えないときだけ、手元でビルドします

| リポジトリ | ビルドの workflow | Artifact | 中身 | 手順 |
|---|---|---|---|---|
| Gasho.Daemon | `build.yml`（`Build`） | `build-linux-x64` | `gasho-daemon`・`gasho-terminal-host`（linux-x64 の release ビルド。musl で静的にリンクする） | [バイナリを受け取る](https://github.com/4rtofl/Gasho.Daemon/blob/main/CONTRIBUTING.md#バイナリを受け取る) |
| Gasho.GPUI | `build.yml`（`Build`） | `build-linux-x64` | `gasho-gpui`（linux-x64 の release ビルド） | [バイナリを受け取る](https://github.com/4rtofl/Gasho.GPUI/blob/main/CONTRIBUTING.md#バイナリを受け取る) |
| Gasho.Senju | `build.yml`（`Build`） | `build-linux-x64` | `gasho-senju`（linux-x64 の release ビルド。`ubuntu:22.04` のコンテナーで組み、glibc 2.35 以降と `libpipewire-0.3.so.0` 0.3.48 以降で動く） | [バイナリを受け取る](https://github.com/4rtofl/Gasho.Senju/blob/main/CONTRIBUTING.md#バイナリを受け取る) |
| Gasho.Installer | `release.yml`（`Release`。PR の試し） | `release` | `gasho-installer-darwin-arm64.zip`・`gasho-installer-linux-x64.tar.gz`・`gasho-installer-windows-x64.zip`・`manifest.json`（リリースと同じ形。macOS のものは使い捨ての証明書で署名し、公証しない） | [手元で確かめる](https://github.com/4rtofl/Gasho.Installer/blob/main/CONTRIBUTING.md#手元で確かめる) |
| Gasho.Mobile | `build.yml`（`Build`） | `build-android` | `android-debug.apk`（Android のデバッグ用の APK。`:app:android:assembleDebug`）。iOS のシミュレーター用のアプリは置かない | [APK を受け取る](https://github.com/4rtofl/Gasho.Mobile/blob/main/CONTRIBUTING.md#apk-を受け取る) |

Gasho.Installer のほかは、`workflow_dispatch` で、`--ref` に渡したブランチをビルドします。Gasho.Installer の `release.yml` は、プログラムかリリースのスクリプトを変えた PR で、試しとして流れます。ブランチは先に push します。Gasho.Daemon・Gasho.GPUI・Gasho.Senju は linux-x64 だけで、ほかの OS は選べません。Gasho.Senju の `build.yml` は、Gasho.Senju の積み（[4rtofl/Gasho.Senju#12](https://github.com/4rtofl/Gasho.Senju/pull/12)）が main に入るまで、main にありません。それまでは PR のブランチの CI の Artifact を受け取ります（`build.yml` はすべての PR で流れます）。Artifact は 7 日で消えます。受け取り方は、`-n` に渡す Artifact の名前のほかは、どのリポジトリでも同じです。

```sh
# 例：Gasho.GPUI のブランチ feat/123-example をビルドして受け取る
branch=feat/123-example
gh workflow run build.yml -R 4rtofl/Gasho.GPUI --ref "$branch"
# run が一覧に出るまで数秒かかる。空なら、おいてから流し直す
run=$(gh run list -R 4rtofl/Gasho.GPUI --workflow build.yml --branch "$branch" --event workflow_dispatch --limit 1 --json databaseId -q '.[0].databaseId')
gh run watch "$run" -R 4rtofl/Gasho.GPUI --exit-status
gh run download "$run" -R 4rtofl/Gasho.GPUI -n build-linux-x64 -D build-linux-x64
chmod +x build-linux-x64/gasho-gpui   # Artifact では実行の権限が落ちる
```

## AEL（`.ael/`）

次の 6 つのリポジトリは、設計を [AEL](https://ael.sh/docs/)（Agentic Engineering Language。[0xff-ai/ael](https://github.com/0xff-ai/ael)、Apache-2.0）で `.ael/` に書いています（[#1200](https://github.com/4rtofl/Gasho.Epic/issues/1200)）：Gasho.Daemon・Gasho.GPUI・Gasho.Plugins・Gasho.Hub・Gasho.Senju・Gasho.Installer。Gasho.Web（撤退中）・Gasho.Mobile（Kotlin は構文木の検査が無い）・Gasho.iOS・Gasho.Epic には入れません。書き方と受け持ちは、各リポジトリの CONTRIBUTING.md の「AEL」の節にあります。

- `.ael/` には、リポジトリの主なコンポーネントと受け持つファイル（`impl.Bind`）、禁じる依存（`forbids`）とその理由（`Decision`）、守っている不変条件と、それを確かめる試験（`verified_by`）を KCL で書きます。CI の `ael` の job の `ael check` が、LLM を呼ばずに、構文木でコードと突き合わせます。禁じた依存を破ると、理由の Decision を添えて落ちます。リポジトリをまたぐ境界（Daemon と Hub の間の protocol など）は、AEL に仕組みが無いので確かめません
- エージェントは、コードに触る前に、スキル ael-understand（各リポジトリの `.claude/skills/`・`.agents/skills/`）で `.ael/` を読みます
- `ael` の版（今は v0.3.0）は、各リポジトリの CI の `ael` の job に固定し、リリースの `SHA256SUMS` で確かめて使います。上げるときは、Gasho.Epic に Issue を立て、6 つのリポジトリをまとめて上げます。1 つのリポジトリだけで上げません
- `.ael/` の変更を受け入れるかは、Epic の PR の人のレビューで決めます。CI の `ael check --allow-spec-edit` は、PR の中で設計とコードを一緒に確かめるためのもので、受け入れたことにはなりません。`.ael/` の下を変える sub PR は、親の `bump:*` によらず、人のレビューに回ります（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)）。`bump:minor`・`bump:major` の親では、振り分けの必須の条件（H14。[`scripts/epic/rules.ts`](scripts/epic/rules.ts)）に当たって `review:human` になります。`bump:patch` の親でも、その sub PR は CODEOWNERS の `*` の行の人の Approve まで main に入りません（下の「[sub PR](#sub-pr)」「[Epic の PR](#epic-の-pr)」）。`.ael/` に合わせるためだけにコードを曲げたり、落ちたのを黙らせるために `.ael/` を直したりしません
- 手元の機械では `ael` を動かしません（`ael hook install` も入れません。入れるかは利用者が決めます）。確かめは CI の `ael` の job に任せ、落ちたら `gh run view <run> --log-failed` で読んで直します。試す前にマージされたくないときは、Draft の PR で CI を回します
- `.ael/ael.pins`（結んだ試験などのハッシュ）は、手元で作りません。各リポジトリの `ael` の job が、最後に（`if: always()` で、前の手順が落ちても）`ael pin` を流し、作り直した `.ael/ael.pins` を Artifact `ael-pins` に上げます。一時のフォルダーに受け取ってから写します（`d=$(mktemp -d) && gh run download <run> -R 4rtofl/<リポジトリ> -n ael-pins -D "$d" && cp "$d/ael.pins" .ael/ael.pins`。`-D .ael` に直に落とすと、`.ael/ael.pins` がすでにあるときに file exists で落ちます）。そのあと、手元との差分（`git diff -- .ael/ael.pins`）を読んで、結び先（試験の名前とファイル）が意図どおりかを確かめてからコミットします。pins の変更も `.ael/` の変更なので、人のレビューに回ります
- `ael` の job は、まだ main のルールセットの必須のチェックではありません（下の「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」）。2 週は必須にせずに流し、落ちた件数と誤検知を数えてから、必須にするかを別の Issue で決めます

## レビューとマージ

レビューは、各リポジトリの PR（sub PR）ではなく、Gasho.Epic の Epic の PR でまとめてします（[#175](https://github.com/4rtofl/Gasho.Epic/issues/175)）。

### sub PR

- 必須のチェックが通ると、人が見ずに自動でマージされます（[#180](https://github.com/4rtofl/Gasho.Epic/issues/180)）。sub PR に Approve は要りません。ただし、承認の要る Epic の sub PR は、Epic の PR が承認されるまでマージされません（下）
- 対象は、同じリポジトリのブランチから既定のブランチへの、Draft でない PR で、閉じる Issue がすべてそのリポジトリの sub-issue のものです。ほかの PR は、人が見てマージします
- 止めたいときは、PR に `hold` のラベルを付けます。自動マージがもう有効でも、bot が外します（人が有効にしたものも）。`hold` があるあいだは、必須のチェックが通っても、Epic の PR が承認されても、bot はマージしません。`hold` を外すと、条件がそろっていれば、bot がまた自動マージを有効にします（[#1186](https://github.com/4rtofl/Gasho.Epic/issues/1186)）。Draft にしても止まります
- 仕組みと入れ方は、「[sub PR の自動マージ](docs/sub-pr-auto-merge.md)」にあります

承認の要る Epic の sub PR は、その Epic の PR が承認されるまで、各リポジトリの main に入りません（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。main には承認済みのものしか無くなるので、15 分ごとのリリースに承認前の中身が出ず、承認前の Epic が、それに依らない後続の Epic の PR を止めません。

- 承認の要る Epic は、Epic の PR が承認を求める親です。親の Issue が `bump:minor`・`bump:major`（`bump:*` の無いものも）か、`ui-ux` のものです。`ui-ux` でも、sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれかにある親は、`bump:*` で決めます（[#677](https://github.com/4rtofl/Gasho.Epic/issues/677)・[#1065](https://github.com/4rtofl/Gasho.Epic/issues/1065)・[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）。`bump:patch` で `ui-ux` の無い Epic の sub PR は、今までどおり、チェックが通るとすぐ main に入ります。ただし、`.ael/` の下のファイルを変える sub PR は、親の `bump:*` によらず、承認の要る Epic の sub PR と同じに、Epic の PR の承認まで main に入りません（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)。下の「[AEL](#aelael)」）。待つのは `.ael/` を変える sub PR だけで、同じ親のほかの sub PR は、チェックが通るとすぐ main に入ります。bot は、開いた sub PR の変えたファイルを読んで決めます。読み切れないほど多いとき（1,000 を超えるとき）も、`.ael/` を変えるとみて待ちます
- bot は、sub PR の head にコミットのステータス `epic-approved` を付けます。承認の要る Epic の sub PR と `.ael/` を変える sub PR には pending（「Epic の PR #N の承認を待つ」）を、ほかの PR にはすぐ success（「Epic の PR の承認は要らない」）を付けます。Gasho.Epic の PR には付けません。`epic-approved` は、Gasho.Epic のほかの 9 つのリポジトリで、main の必須のチェックです（下の「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」）。そのため、人のマージも承認まで止まります
- pending のあいだ、bot は自動マージを有効にしません。Epic の PR が今の中身で承認されると、Epic の bot が `epic-approved` を success（「Epic の PR #N が承認された」）にし、自動マージで main に入れます。承認が外れたとき（中身が変わった、Request changes、`hold` を付けた）は、pending に戻します
- `epic-approved` は bot だけが付けます。手で付けたり、success にしたりしません
- 積んだ sub PR（上の「[sub-issue を立てる](#sub-issue-を立てる)」）は、base が main でないあいだは、承認のあとでも自動マージを有効にしません。下の sub PR が main に入り、GitHub が base を main に付け替えると、bot が有効にします
- 待つあいだに main が進んで衝突したとき、また main と合わせると検証が落ちるときは、Chusai（[4rtofl/Chusai](https://github.com/4rtofl/Chusai)。PR のブランチに main を取り込み、衝突と食い違いを Claude Code で直して push する、4rtofl の GitHub App）が直します。入っているのは Gasho.Senju と Gasho.Installer のほかの 8 つのリポジトリです（`chusai.yml`。Gasho.Mobile・Gasho.Epic は [#904](https://github.com/4rtofl/Gasho.Epic/issues/904)、Gasho.iOS は [#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169) で入れた）。Gasho.Senju の `chusai.yml` は、[#782](https://github.com/4rtofl/Gasho.Epic/issues/782) の積みの [4rtofl/Gasho.Senju#6](https://github.com/4rtofl/Gasho.Senju/pull/6) にあり、main に入ってから動きます。それまでは、衝突したら人が直します。push の前に流す検証のコマンドは、各リポジトリの `.github/chusai.json` にあります
  - Chusai が扱うのは、base が main の PR だけです。積んだ sub PR の上のものは、base が main に付け替わってから扱われます
  - Chusai が衝突せずに main を取り込んだだけなら、Epic の PR の中身（下の「Approve の数え方」）は変わらず、Approve はそのまま数えます。Chusai が衝突を解いて sub PR の差分が変わると、中身が変わり、Approve し直しになります
  - Chusai が直せず、人の判断を求めたとき（sub PR にコメントが付きます）は、Epic の PR の本文に、どの sub PR を待っているかが出ます。その sub PR を人が直して push します

### Epic の PR

親の Issue が立つと、bot が Gasho.Epic にブランチ `epic/<親の番号>` の PR（Epic の PR）を開きます。sub PR がマージされるたびに、bot が submodule をそのマージのコミットに進めます。承認の要る Epic では、承認までは、マージ前の sub PR の head（積んだものは、いちばん上の head）を指します（下の段落）。`epic/<親の番号>` は bot が作り直すので、手で push しません。

main が進むと、bot は Epic の PR のコミットを新しい main の上に作り直します。ただし、Draft の PR は、進めるもの（submodule の from・to と、系列の from・to）が変わらないあいだ、head を残します（[#1566](https://github.com/4rtofl/Gasho.Epic/issues/1566)）。中身が同じ作り直しで CI を走らせないためです。進めるものが変わったとき、Draft を外すとき（外す前）、人が push したときは、いまの main の上に作り直します。本文（sub-issue のチェックリストなど）とステータスは、head を残したときも更新します。

- sub-issue がすべて Gasho.Epic の中にある親、`[EpicGames]` の親、not planned で閉じた親の Draft は、bot が閉じます（[#180](https://github.com/4rtofl/Gasho.Epic/issues/180)）。bot が自分で閉じた Draft は、ほかのリポジトリの sub-issue をつなぐと、次に bot が動いたときに開き直され、今までどおり submodule が進みます。開き直せないとき（ブランチ `epic/<親の番号>` が消えたときなど）は、新しい PR が開きます（[#816](https://github.com/4rtofl/Gasho.Epic/issues/816)）。人が閉じた Epic の PR は、bot は開き直さず、新しい PR も開きません（[#68](https://github.com/4rtofl/Gasho.Epic/issues/68)）
- bot は、sub PR の Assignee を Epic の PR の Assignee に足します（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)）。足すのは、main に入った sub PR と、承認の要る Epic では、Epic の PR が指すマージ前の sub PR（Draft を除く）の Assignee です。すでに入っている人は重ねて足しません。bot は Assignee を外さないので、人が付けた Assignee は残ります。Epic の PR の Assignee は、`ui-ux` の Approve から除く人（親の Issue の Assignee）には入りません
- ステータス `epic-acceptance` は、sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。承認の要る Epic では、承認のあとも、sub PR が main に入るまでは「承認済み。sub PR を main に入れるのを待つ」で pending のままです
- sub-issue がすべて main に入ると（承認の要る Epic では、sub-issue のすべてに、そろった sub PR があると）、bot が Draft を外します。親の Issue に `ui-ux`（UI/UX の変更がある）があれば、`bump:*` によらず、振り分けをせず、ラベル `review:ui-ux` を付けます（#711 までの名前は `review:two-approvals` で、bot が名前を変えます）。`epic-acceptance` は、親の Issue に Assign された人（Assign が無ければ起票者）以外の Org の人のうち 1 人の Approve が、今の中身に付くと通ります（中身は下の「Approve の数え方」）。bot は、その中からランダムに 1 人を選び、その人にだけレビューを依頼します（[#887](https://github.com/4rtofl/Gasho.Epic/issues/887)）。選んだ人は PR の本文に残し、その人が Assign されるか Org の人でなくなるまで選び直しません。依頼した人でなくても、除いた人以外の Approve なら数えます。Assign の人（無ければ起票者）の Approve は数えません。起票者が bot で Assign が無いときと、Org の人が全員 Assign されているときは、誰も除かず、誰の Approve も数えます。Org の人は、Org のメンバーから bot を除いた人です（Gasho Epic の App に Members の読み取りがあれば、公開していない人も入ります）。Changes requested を付けた人がいると、その人が Approve し直すまで通りません。詳しくは 「[UI/UX の変更がある Epic の PR](docs/epic-pr.md#uiux-の変更がある-epic-の-pr)」にあります
- どの親でも（`ui-ux` の有無によらず）、bot が、スクリーンショットと同じ sub PR（sub-issue を閉じて main に入った sub PR と、承認の要る Epic では、マージ前の sub PR）と、それが閉じる sub-issue の本文を読みます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。`## 完了の条件と試験` の節が無い、項目の数が閉じる sub-issue の `## 完了の条件` の項目の数（`-` の箇条書きでも番号付きでも数えます）と合わない、`試験：` も `試験にしない：` も無い項目がある、のどれかに当たる sub PR が 1 つでもあれば、Approve などほかの条件がそろっても `epic-acceptance` は通らず、Epic の PR の本文の「完了の条件と試験」の節に、その sub PR と足りないもの（節が無いこと、両方の数、項目の番号）が出ます。そろったら、同じ節に、sub PR ごとの条件と試験の対応が並び、レビューする人が 1 か所で見られます（長いときは、sub PR の本文で見るように出します）。この決まりが main に入る前に開いた sub PR は数えません。読み直しはスクリーンショットと同じです（足りない sub PR があるあいだは作り直すたびに、そろったら head が変わったときだけ）。sub-issue がすべて Gasho.Epic にある親は、bot が Epic の PR を閉じるので対象外です。試験が本当にあるか、条件を確かめているかは、bot では見ません。詳しくは 「[sub PR の完了の条件と試験](docs/epic-pr.md#sub-pr-の完了の条件と試験)」にあります
- 親の Issue に `ui-ux` があれば（下の外したリポジトリだけの親も）、bot が、sub-issue を閉じて main に入った sub PR（承認の要る Epic では、マージ前の sub PR も）の本文を読み、Epic の PR の本文の「スクリーンショット」の節に、sub PR ごとの画像を並べます（[#809](https://github.com/4rtofl/Gasho.Epic/issues/809)）。画像も `画面の変更：なし` の行も無い sub PR が 1 つでもあれば、Approve などほかの条件がそろっても `epic-acceptance` は通らず、その sub PR の名前と直し方が節に出ます。Gasho.Installer と Gasho.Senju の sub PR は、どちらも無くても止めず、節に「求めない」と出します（画像があれば並べます。[#1084](https://github.com/4rtofl/Gasho.Epic/issues/1084)・[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）。not planned で閉じた sub-issue と、この決まりが main に入る前に main に入った sub PR は数えません。bot は、読んだ中身を本文（隠しコメント）に残し、足りない sub PR があるあいだは、作り直すたびに（10 分ごとの見直しでも）その本文を読み直します。そろったら、head が変わったときだけ読み直します。画像の中身（本当にその画面か）は bot は見ず、レビューする人が見ます。詳しくは 「[sub PR のスクリーンショット](docs/epic-pr.md#sub-pr-のスクリーンショット)」にあります
- sub-issue がすべて、`review:ui-ux` の Approve から外したリポジトリにある親は、`ui-ux` があってもその Approve を待たず、下の `ui-ux` の無い PR と同じに進みます。`bump:patch` なら、人が見ずにマージされます。外したのは、検証ステージで変更を触れない次のリポジトリです。どれか 1 つだけの親も、いくつかにまたがる親も外します。ほかのリポジトリにも sub-issue がある親（not planned で閉じたものも数えます）と、sub-issue がまだ無い親は、`review:ui-ux` の Approve を待ちます。Epic の PR の本文の「マージ」に、外したリポジトリごとに、一時的な扱いかずっとの扱いかを出します
  - Gasho.GPUI：一時的な扱いです（[#677](https://github.com/4rtofl/Gasho.Epic/issues/677)）。元に戻すには、`scripts/lib/epic-approval.ts` の `PAIR_EXEMPTIONS` から Gasho.GPUI の行を消し、この扱いを書いた文と図を直します
  - Gasho.Installer：ずっとの扱いです（[#1065](https://github.com/4rtofl/Gasho.Epic/issues/1065)）。インストーラーの画面は、インストールする機械の上で動き、検証ステージで触れないためです
  - Gasho.Senju：ずっとの扱いです（[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）。Senju の画面（Windows の通知領域・macOS のメニューバー・Linux の印など）は、Senju を入れた機械の上で動き、検証ステージで触れないためです
- `ui-ux` が無ければ、親の `bump:*` で分かれます
  - `bump:patch`：必須のチェックが通ると、人が見ずにマージされます。ただし、`.ael/` の下を変える開いた sub PR があるあいだは、承認の要る Epic と同じに扱います（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)）。Epic の PR はマージ前の sub PR を指し、規則で振り分け（`.ael/` は必須の条件 H14 なので `review:human`）、CODEOWNERS の `*` の行の人の、今の中身への Approve を待ちます。Approve されると、bot が `.ael/` を変える sub PR の `epic-approved` を success にして main に入れ、すべて main に入ると Epic の PR がマージされます。本文の最初の段落に、どの sub PR が `.ael/` を変えたかが出ます
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：bot が、決まった規則で、自動レビュー（`review:auto`）か人のレビュー（`review:human`）に振り分けます。sub PR が `.ael/` の下を変えると、必須の条件（H14）に当たり、`review:human` になります。`review:human` では、[`.github/CODEOWNERS`](.github/CODEOWNERS) の人の、今の中身への Approve が要ります。`review:auto` では、Claude の自動レビューが approve すると通ります（自動の側を有効にするまでは、`review:human` と同じく Approve を待ちます）
- どの場合も、新しい形の前に承認前のまま main に入り、そのあと revert した sub PR を、その revert なしで一緒に運ぶあいだは、承認があっても、`bump:patch` でも、`epic-acceptance` は通りません（下の段落）
- Approve の数え方（`review:ui-ux`・`review:human`。[#745](https://github.com/4rtofl/Gasho.Epic/issues/745)）：承認の要る Epic の PR の中身は、sub PR ごとの差分の組です（[#897](https://github.com/4rtofl/Gasho.Epic/issues/897)）。差分は、ファイルごとの名前と状態、足した行と消した行で、文脈の行と行番号は入れません。マージ前は sub PR の差分から、マージ後は squash のマージのコミットの差分から作るので、Chusai が衝突せずに main を取り込んでも、sub PR が main に入っても、中身は変わりません。承認の要らない Epic では、main に入った sub PR と、それぞれのマージのコミットの組です。bot は、置いた head ごとに中身のキーを PR の本文（隠しコメント）に残します。main が進んで bot が PR を作り直し、head が変わっても、Approve したコミットのキーが今のキーと同じなら、その Approve を数えます。新しい sub PR が加わる、Chusai が衝突を解いて差分が変わる、などしてキーが変わると、数えず、Approve し直しを求めます。#897 より前の Epic の PR の Approve（main に入った sub PR とマージのコミットのキー）は、開いている sub PR が無いあいだは、今までどおり数えます。本文にキーが無いコミット（#745 より前のものや、手で push したもの）への Approve は、今の head のときだけ数えます。Changes requested は、今までどおり、その人が Approve し直すまで残ります。Gasho.Epic の main のルールセットは push で Approve を外さない（[#743](https://github.com/4rtofl/Gasho.Epic/issues/743)）ので、作り直しても Approve は残り、キーで数えられます
- `ui-ux` の無い PR のレビューの依頼は、人のレビューが要るときだけ、bot が CODEOWNERS の `*` の行の人に出します。`review:human` のとき、自動レビューが人に回したとき、自動の側を有効にするまでの `review:auto` のときです。自動の側が有効な `review:auto` と、`bump:patch`（`.ael/` を変える開いた sub PR の無いもの）では、依頼は届きません
- GitHub は、Draft が外れた PR で、変わったファイルの CODEOWNERS の owner に、自動でレビューを依頼します。Epic の PR は bot が出すので、そのままでは `review:auto` でも `*` の行の人に依頼が届きます。そこで CODEOWNERS では、Epic の PR が変えるファイル（9 つの submodule の gitlink と `versions.json`）に owner を置かない行を、`*` の行より後ろに置いています（[#301](https://github.com/4rtofl/Gasho.Epic/issues/301)）。GitHub は最後に当てはまった行を使い、owner の無いファイルには依頼を出しません。bot が依頼先と承認する人を読むのは `*` の行だけなので、この行を足しても変わりません
- 振り分けを変えるときは、ラベル `review:auto`・`review:human` を付け替えます
- 止めたいときは、PR に `hold` のラベルを付けます。bot は Draft を外さず、自動マージを有効にしません。やめるときは、PR を閉じます
- エージェントが取りかかった親で `review:ui-ux` が付いたときは、エージェントが、Approve が付いて Epic の PR がマージされるまで見張り、止まったら利用者に知らせます（[#748](https://github.com/4rtofl/Gasho.Epic/issues/748)。決まりは各リポジトリの `AGENTS.md` の「UI/UX の Epic の PR を見張る」）

承認の要る Epic の PR は、マージ前の sub PR を指して検証・レビューし、承認のあとに sub PR を main に入れてからマージします（[#897](https://github.com/4rtofl/Gasho.Epic/issues/897)）。

1. 作業中：submodule は、各リポジトリのマージ前の sub PR の head（積んだものは、いちばん上の head）を指します。Draft の sub PR は指しません
2. そろった：数に入る sub-issue のすべてが、main に入ったか、マージ前の sub PR がそろうと（Draft でない、積み方が正しい、そのリポジトリの必須のチェックが `epic-approved` のほかすべて通った、Chusai が人の判断を求めていない）、bot が Draft を外し、レビューに進みます（`review:ui-ux`・振り分け・`review:auto`）。振り分けと自動レビューは、マージ前の sub PR の差分を読み、検証ステージは、マージ前の sub PR の head から作られます。待っている sub-issue には、本文のチェックリストに、何を待っているか（sub PR が無い、Draft、チェック待ち、積んでいない、Chusai が人の判断を求めている）が出ます
3. 承認された：今の中身に Approve が付き（`review:auto` の自動レビューの approve も）、スクリーンショットと、完了の条件と試験の関門も通り、`hold` が無ければ、bot が sub PR の `epic-approved` を success にし、sub PR が自動マージで main に入ります（積んだものは下から順に）
4. すべて main に入った：bot が submodule を main のマージのコミットに進めます。中身が同じなので Approve を数え、`epic-acceptance` が通ってマージされます。submodule がマージ前の sub PR の head を指すあいだは、ほかの条件がそろっても `epic-acceptance` は通りません

承認のあとに sub PR を main に入れるのも bot なので、人の手は要りません。入れられないとき（bot の権限が足りないなど）は、Epic の PR の本文の「マージ」の節と `epic-acceptance` に、どの sub PR の何を待っているかが出ます。詳しくは 「[承認の要る Epic の PR](docs/epic-pr.md#承認の要る-epic-の-prマージ前の-sub-pr)」にあります。

承認前の Epic の sub PR は、リリースに出しません（[#771](https://github.com/4rtofl/Gasho.Epic/issues/771)）。新しい形（#894）では、承認の要る Epic の sub PR は承認まで main に入らないので、main にあるものは承認済みか、承認の要らないものです。各リポジトリの main は一本の履歴なので、Epic の PR が submodule を自分の sub PR まで進めると、それより前に main に入ったほかの Epic の sub PR も一緒に入りますが、それで待つことはありません。Draft の Epic の sub PR を運ぶときも待ちません。運ぶものは、Epic の PR の本文の「一緒に出るほかの変更」に並びます。中身のキー（上の「Approve の数え方」）は自分の sub PR だけで決め、運ぶ PR は入れません。運ばれる側の Epic の承認を待つ形（[#863](https://github.com/4rtofl/Gasho.Epic/issues/863)）と、code owner のラベルで先に出す形は、[#899](https://github.com/4rtofl/Gasho.Epic/issues/899) で消しました。

ただし、新しい形の前に承認前のまま main に入った sub PR は、revert して、新しい形で出し直しました（#894 の移し方。4rtofl/Gasho.Mobile#52・#57 は revert せずに残すので、見張りの対象にもなりません）。revert より前のコミットまで submodule を進める Epic の PR は、その中身を revert なしで運ぶので、待ちます。

- Epic の PR が submodule を進める範囲（Gasho.Epic の main の gitlink から行き先まで）に、revert された sub PR があり、その revert が範囲に無いときは、自分に承認があっても、`bump:patch` でも、`ui-ux` の親でも、`epic-acceptance` は pending のままで、説明に、どの sub PR の revert を待つかが出ます（例：「4rtofl/Gasho.Daemon#270・#269 の revert を待つ（revert 前の中身を運ぶ）」）。本文の「一緒に出るほかの変更」と「マージ」の節にも出ます
- revert も範囲にあれば待ちません。Gasho.Epic の main の gitlink が revert の後に進むと（#895 のマージ）、見張りは何もしなくなります
- revert の PR は、#894 の 11〜16 番めの sub-issue を閉じた PR で、本文の `Reverts 4rtofl/<リポジトリ>#<番号>` の行（1 件 1 行）で、どの PR を revert したかを読みます。範囲より後にある revert も見るので、bot は、動くたびに 1 回、#894 の sub-issue とそれを閉じた PR を読みます（検索は使いません）。読めないときは、`epic-acceptance` を通さない側に倒します

詳しくは 「[一緒に出るほかの変更](docs/epic-review.md#一緒に出るほかの変更)」にあります。

振り分けの規則（必須の条件 H1〜H13、点数 S1〜S18、閾値）と、自動レビューが見る観点は、「[Epic の PR のレビューの振り分け](docs/epic-review.md#振り分け)」にあります。

### 検証ステージ

親の Issue に `ui-ux` があり、Gasho.Web・Gasho.Hub・Gasho.Daemon・Gasho.Plugins のどれかに sub-issue がある Epic の PR は、Draft が外れると、CF の検証ステージに上がります（[#614](https://github.com/4rtofl/Gasho.Epic/issues/614)）。ステージは、PR の submodule が指すコミットから作るので、承認の要る Epic では、マージ前の sub PR の head から作られます（[#897](https://github.com/4rtofl/Gasho.Epic/issues/897)）。Chusai が main を取り込むなどして sub PR の head が変わると、作り直されます。上がると、bot がその URL と上がっているコミットを PR にコメントします（[#664](https://github.com/4rtofl/Gasho.Epic/issues/664)。上げ直すと、同じコメントを書き換えます）。レビューする人は、そのコメントの URL（PR のステータス `staging` の詳細（Details）のリンクと同じ）を開き、Discord でログインして、その PR の画面をモックのエージェントで触って確かめます。入力欄で「/」を打つと、モックのシナリオ（待つあいだ・質問など）を選べます。変更がどのシナリオでも見えないときは、同じ親の Issue で、Gasho.Daemon にシナリオを足す sub-issue を立てます（[#717](https://github.com/4rtofl/Gasho.Epic/issues/717)。「[sub-issue を立てる](#sub-issue-を立てる)」）。

- `review:ui-ux` の PR がはじめて上がると（破棄のあとにまた上がったときも）、bot が Discord のチャンネルに、レビューを頼まれた人と bot がレビューを頼む人に選んだ人（今の中身にまだ Approve していない人）のメンションとステージの URL を送ります（[#706](https://github.com/4rtofl/Gasho.Epic/issues/706)・[#1049](https://github.com/4rtofl/Gasho.Epic/issues/1049)）。上げ直しでは送りません。知らせのあとに bot がレビューを頼んだ人には、10 分ほどのうちに届きます。メンションされるには、メンテナーに GitHub の名前と Discord のユーザー ID を伝えます
- Request changes をした PR は、そのあとに PR の中身（sub PR の差分）が変わり、sub PR の必須のチェックがそろって、直しの入ったコミットがステージに上がると、bot が Discord で、Request changes が残っている人にもう一度レビューを頼みます（[#740](https://github.com/4rtofl/Gasho.Epic/issues/740)・[#1049](https://github.com/4rtofl/Gasho.Epic/issues/1049)）。知らせには、Request changes のあとに変わった sub PR が並びます。1 つの Request changes に 1 回です。頼まれたら、ステージで直しを確かめ、Approve し直すか、また Request changes します
- Discord で知らされてから 24 時間たっても、その PR にレビュー（Approve・Request changes・コメント）を 1 つも出していないと、bot が Discord で「まだレビューされていません。レビューをお願いします」ともう一度知らせます（[#875](https://github.com/4rtofl/Gasho.Epic/issues/875)）。レビューの無いまま 24 時間たつごとに届きます。レビューを出すか、頼まれなくなるか、今のコミットに Approve すると止まります
- Approve の要る Epic の PR（`review:ui-ux`、`bump:minor`・`bump:major` など）が、今の中身に Approve がそろってから 1 時間たってもマージされないと、bot が Discord で @4rna-y に「Approve のあと止まっています」と、止まっている訳（`epic-acceptance` の説明）を知らせます（[#1049](https://github.com/4rtofl/Gasho.Epic/issues/1049)）。止まったままなら 24 時間ごとに届きます。`hold` を付けた PR には送りません
- 対象の PR のラベル `staging` は、Draft が外れて最初のビルドのあとに、bot が付けます。`staging` の無い Draft の PR に push しても、Staging build と Staging の job は動きません（[#1694](https://github.com/4rtofl/Gasho.Epic/issues/1694)）
- 対象にしたい Epic の PR にはラベル `staging` を、外したい PR には `staging:skip` を付けます
- 同じブラウザーで同時に開ける PR は 1 つだけです。今どの PR かは、画面の端の「検証ステージ · PR #<番号>」で分かります
- プラグインの画面には、その PR の Gasho.Plugins が指すコミットのプラグインが並び、入れて動かせます（[#760](https://github.com/4rtofl/Gasho.Epic/issues/760)）。ステージは外に出ないので、GitHub を読むプラグイン（github など）は GitHub を読めません。プラグインが並ばないときは、画面に理由が出ます
- その PR がリリースされるときの版で動きます（[#688](https://github.com/4rtofl/Gasho.Epic/issues/688)）。Gasho.Web は、前からある Beta 機能を出したままにしているので（[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）、ステージでもそのまま確かめられます
- 15 分触らないと休みます。「休止中」が出たら「再開する」で起こします。枠が埋まっているときは、順番を待ちます
- 入れるのは、許可の一覧に Discord のユーザー ID が載っている人だけです。載っていなければ、メンテナーに ID を伝えます
- 今のコミットに Approve がそろうか、PR が閉じると、検証ステージから消えます。bot のコメントは「破棄しました」と理由に書き換わり、URL が消えます

Gasho.Senju は、検証ステージに載せません（[#822](https://github.com/4rtofl/Gasho.Epic/issues/822)）。gasho-senju は、GUI の機械に常駐して、その機械の画面を撮り、入力を送るアプリです。確かめたいのは、本物のデスクトップ（X11、Wayland の GNOME・KDE と PipeWire のポータルの同意、macOS の画面収録とアクセシビリティの許可、Windows のデスクトップ）での動きです。ステージは、ブラウザーから入る、画面の無い Linux のコンテナーなので、載せても撮れるのはコンテナーの仮の画面で、レビューする人が確かめたいものになりません。

- Gasho.Senju の変更は、Gasho.Senju の CI が撮った画像の Artifact（`wayland-gnome-shots`・`wayland-kde-shots`・`windows-shots`・`macos-shots`）、sub PR の本文の画像（[#809](https://github.com/4rtofl/Gasho.Epic/issues/809)）、`build.yml` の Artifact `build-linux-x64` を手元のデスクトップで動かすこと（上の「[ビルドと試験](#ビルドと試験)」）で確かめます
- 同じ親の Gasho.Web・Gasho.Hub・Gasho.Daemon の変更（Gasho.Senju を使う画面など）は、今までどおりステージに上がります。ステージには gasho-senju がつながらないので、端末の一覧は空のままです

仕組みと、動かすのに要る鍵は、「[検証ステージ](docs/staging.md)」にあります。

### 自動レビューの追いかけの Issue

自動レビューは、4 つの観点ごとに、ok・gap（足りない所や確かめきれない所）・problem・n/a で答えます。gap は合格で、追いかけの Issue になります（観点ごとに 1 つ、4 つまで）。人のレビューに回すのは、problem があるときなど、「[自動レビュー](docs/epic-review.md#自動レビュー)」に書いた場合だけです（[#273](https://github.com/4rtofl/Gasho.Epic/issues/273)）。

gap があって「approve と追いかけの Issue」になると、Epic の PR はマージされ、足りない所が Gasho.Epic の Issue として立ちます。この Issue には、立てる bot が `bump:patch`・Task を付け、`ui-ux` は付けません（試験・文書・残った作業が主なため。[#618](https://github.com/4rtofl/Gasho.Epic/issues/618)）。本文で CODEOWNERS の人に知らせます。知らせを受けた人が中身を見て、違えばラベルを付け替えます。`bump:patch` の Epic の PR は人が見ずにマージされるので、人のレビューに回すときは `bump:minor` に、画面が変わるなら `ui-ux` も付けます。進めるときは、取りかかる人が sub-issue を立ててつなぎます（つなぐまで、Epic の PR は開きません）。要らなければ、not planned で閉じます。

### Gasho.Epic の PR

Gasho.Epic の sub PR（Gasho.Epic の親につながった Gasho.Epic の sub-issue を閉じる PR）も、ほかのリポジトリの sub PR と同じ決まり（「[sub PR の自動マージ](docs/sub-pr-auto-merge.md)」）で、必須のチェック（`epic-acceptance`・`scripts`）が通ると自動でマージされます（[#866](https://github.com/4rtofl/Gasho.Epic/issues/866)）。ただし、次のどれかを変える PR は対象にせず、人がマージします。理由は、Actions の「Sub PR auto-merge (Gasho.Epic)」の job の summary に「`<ファイル>` を変えるので、人がマージする」と出ます。

- 誰が承認するか：`.github/CODEOWNERS`（GitHub が読むほかの場所の `CODEOWNERS`・`docs/CODEOWNERS` も）
- 自動マージそのものの決まり：`scripts/sub-pr/` の下、それが使う `scripts/lib/` の下とルートの `package.json`・`package-lock.json`、それを呼ぶ workflow（`.github/workflows/sub-pr-auto-merge*.yml`）

変えたファイルが多くて読み切れない PR も、人がマージします。Gasho.Epic の PR には `epic-approved` は付かず、承認の要る Epic の sub PR でも、Epic の PR の承認を待たずに main に入ります。Gasho.Epic の main は、gitlink のほかはリリースに出ないためです（[#896](https://github.com/4rtofl/Gasho.Epic/issues/896)）。判定は Gasho.Epic の main の `scripts/` で動くので、この決まりを書き換える PR にも、その PR の中の書き換えは効きません。

Gasho.Epic の PR にも、ほかのリポジトリと同じく、Chusai が main を取り込みます（上の「[sub PR](#sub-pr)」）。bot の `epic/` のブランチの PR は扱いません。bot が作り直すと、Chusai の push が消えるからです。bot は、その PR にラベル `chusai:skip` を付けます（[#905](https://github.com/4rtofl/Gasho.Epic/issues/905)。外しても、bot が次に動いたときに付け直します）。

ほかの PR（sub-issue を閉じない PR）は、bot の `epic/` のブランチのもののほかは、今までどおり、必須のチェックが通ったあと人がマージします。Gasho.Epic の中だけで終わる親には Epic の PR が無い（bot が Draft を閉じる）ので、あとで人がまとめて見る場所はありません。

## リリース

リリースは、Gasho.Epic の main の submodule が指すコミット（gitlink）からだけ出ます（[#232](https://github.com/4rtofl/Gasho.Epic/issues/232)）。

- sub PR が各リポジトリの main に入っても、それだけではリリースに出ません。gitlink を進める Epic の PR がマージされるまで待ちます
- 承認の要る Epic の sub PR は、承認まで main に入りません（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。そのため、ほかの Epic の PR が gitlink をどこまで進めても、承認前の中身はリリースに出ません
- リリースを出すリポジトリ（Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.GPUI・Gasho.Plugins・Gasho.Senju・Gasho.Installer）の `release.yml` は、Cloudflare の Worker（[`infra/release-trigger`](infra/release-trigger)）が 15 分ごとに起動します。gitlink が前のリリースから進んでいれば、gitlink のコミットにタグを打って出します。各リポジトリの main にはコミットを push しません
- Gasho.GPUI・Gasho.Hub・Gasho.Web は、出すコミットの macOS の確かめが通っているときだけ出ます（[#1549](https://github.com/4rtofl/Gasho.Epic/issues/1549)。「[main で流す macOS の確かめ](#main-で流す-macos-の確かめ)」）
- Gasho.Senju のタグは `senju-v<版>` で、成果物は `gasho-senju-darwin-arm64.zip`（署名して公証した `Gasho Senju.app`）・`gasho-senju-linux-x64.tar.gz`・`gasho-senju-windows-x64.zip` と `manifest.json` です（[4rtofl/Gasho.Senju#5](https://github.com/4rtofl/Gasho.Senju/issues/5)）。版は、ほかのアプリと同じく `versions.json` の系列で決まり、最初のリリースは `<系列>.0` です。Worker は、Gasho.Senju だけをほかと別の Cron で、5 分ずらして起動します（毎時 5・20・35・50 分。[#822](https://github.com/4rtofl/Gasho.Epic/issues/822)）。Worker の App に Gasho.Senju がまだ無く、同じ Cron に置くと、ほかのリリースの起動も止まるためです。Gasho.Senju の main に `release.yml` が入るまでは、起動できないことをログに書くだけにしています（[`infra/release-trigger` の README](infra/release-trigger/README.md#gashosenju-と-gashoinstaller-の-release)）
- Gasho.Installer のタグは `installer-v<版>` で、成果物は `gasho-installer-darwin-arm64.zip`（Gasho.Senju と同じ Developer ID で署名して公証した `Gasho Installer.app`）・`gasho-installer-linux-x64.tar.gz`・`gasho-installer-windows-x64.zip`（署名しない。[#998](https://github.com/4rtofl/Gasho.Epic/issues/998)）と `manifest.json` です（[#1116](https://github.com/4rtofl/Gasho.Epic/issues/1116)）。公開の前に、3 つの OS のランナーで展開して開き、ウィンドウが開くことを確かめます。版の決め方は Gasho.Senju と同じです。Worker は、Gasho.Senju と同じ Cron で起動します。App に Gasho.Installer が入るまでは、その Cron の起動は Gasho.Senju のものも含めて落ちます。Gasho.Installer の main に `release.yml` が入るまでは、起動できないことをログに書くだけにしています
- 版の上げ方（x.y.z と、x.y を揃える系列）は、「[版](docs/versions.md)」にあります。リリースの細かい動きは、各リポジトリの README の「リリース」の節にあります

### Gasho と Gasho Canary

gasho-hub・gasho-daemon（と、撤退までの gasho-web）の版は 1 本で、上の流れで出た最新の版が、すべての利用者に届きます。Stable と Canary の違いは、アプリだけに置きます（[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。

- Gasho.GPUI は、同じコミットから Gasho（Stable）と Gasho Canary の 2 つのアプリを組みます。Gasho Canary は cargo の feature `canary` で組み、Beta 機能はこちらにだけ入ります（「[Beta 機能の流れ](docs/beta.md)」）
- Gasho Canary は、上の流れのまま、Epic の PR のマージで gitlink が進むと `gpui-v<版>` で出ます。Gasho（Stable）は、人が Canary から切り出したときと、急ぎの直しを入れたときだけ、`gpui-stable-v<版>` で出ます（[#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017)）。切り出す間隔は人が決めます。Gasho.Senju と Gasho.Installer は、1 つのアプリのままです
- 切り出し：公開済みの Canary の版を 1 つ選び、Gasho.GPUI の手で動かす workflow（`stable.yml`）に渡します。workflow が、その版のコミットに `stable` ブランチを進め、Stable を出します。`stable` は 1 本だけで、古い Stable は直しません
- 版の記録：出た Stable を確かめたら、`stable.json` の `gpui` にその版を書く PR を Gasho.Epic に出し、人がマージします。この PR がマージされるまで、`https://gasho.4rtofl.org/gpui/stable/latest.json` は前の Stable を返します
- 急ぎの直し：先に main に入れます（ふつうの sub PR と同じ流れ）。そのあと、同じ直しを `stable` へ cherry-pick する PR を Gasho.GPUI に出し、人がマージします。`stable` への PR は、sub PR の自動マージの対象になりません。マージしたら workflow で Stable を出し直し、`stable.json` の `gpui` を新しい版にします
- 手順の細部と版の番号は、「[Gasho と Gasho Canary](docs/release.md#gasho-と-gasho-canary)」にあります
- `stable.json` の `daemon`・`hub`・`web` は、install Worker のためだけに残しています。Gasho.Web の `/web/stable/` と、直した Worker を Cloudflare に入れるまでの Gasho.Hub・Gasho.Daemon の `/<アプリ>/stable/` が読み、キーが無いと 502 を返すためです。新しく版を上げる PR は出さず、キーは [#1020](https://github.com/4rtofl/Gasho.Epic/issues/1020) で消します。CI が確かめることは、「[`stable.json`](docs/release.md#stablejson)」にあります

## main のルールセット

10 のリポジトリの main は、ルールセットで次のように守ります。

- PR を通さずに push できません。Approve は必須にしません（レビューは Epic の PR でします）
- 下の必須のチェックが通るまで、マージできません。Gasho.Epic のほかの 9 つのリポジトリは、必須のチェックに `epic-approved` も入れます。承認の要る Epic の sub PR は、その Epic の PR が承認されるまで、人も bot もマージできません（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)。上の「[sub PR](#sub-pr)」）。Gasho.Senju のルールセットは、2026-12-16 に必須のチェックを 4 つ置きました（下の表）。Gasho.Installer のルールセットには、CI の 6 つのチェックを [#1116](https://github.com/4rtofl/Gasho.Epic/issues/1116) で足します（下の表）。Gasho.iOS のルールセット（30044691）は、2026-12-21 から、CI の `fmt`・`web`・`ios`（GitHub Actions）と、出どころを Gasho Triage の App に限った `epic-approved` を求めます（[#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169)）
- main の削除と強制 push はできません
- マージは squash だけです。merge と rebase は、リポジトリの設定でも切ってあります
- マージしたあと、PR のブランチは自動で消えます。Gasho.Epic だけは、bot が `epic/<n>` を作り直すので、消しません
- Gasho.Epic の main は、push しても Approve を外しません。bot が PR を作り直しても、Approve が外れないようにするためです（[#743](https://github.com/4rtofl/Gasho.Epic/issues/743)）

## 各リポジトリの必須のチェック

main のルールセットが求めるチェックです。手元で確かめるコマンドは、各リポジトリの CONTRIBUTING.md にあります。Gasho.GPUI・Gasho.Hub・Gasho.Web の macOS の確かめは、PR では流れず、必須でもありません（下の「[main で流す macOS の確かめ](#main-で流す-macos-の確かめ)」）。

| リポジトリ | 必須のチェック | CONTRIBUTING.md |
|---|---|---|
| Gasho.Epic | `epic-acceptance`・`scripts`（`stable.json` を変えない PR でも、`stable.json` を確かめる。検証ステージの `infra/staging/` の型と試験と、定期実行の Worker の `infra/release-trigger/` の試験も。`reuse lint` も。変えるのが submodule の更新と `versions.json` だけの PR では、重い手順を省く。下） | このファイル。手元では `pipx run reuse==6.3.0 lint`、`npm ci` のあと `npm run typecheck`・`npm test`・`GH_TOKEN=$(gh auth token) node scripts/stable/main.ts`。`infra/staging/` でも `npm ci`・`npm run typecheck`・`npm test`。`infra/release-trigger/` でも `npm ci`・`npm test` |
| Gasho.Daemon | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`darwin-arm64`・`protocol`・`epic-approved` | [Gasho.Daemon](https://github.com/4rtofl/Gasho.Daemon/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint` だけ（`protocol/schema/` を変えたときは `protocol/generate.sh` も）。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Hub | `go`（`reuse lint` も）・`install-worker`・`scripts (linux-x64)`・`native (linux-x64)`・`daemon-e2e (linux-x64)`・`package`・`tarball (linux-x64)`・`install.sh (linux-x64)`・`update (linux-x64)`・`epic-approved` | [Gasho.Hub](https://github.com/4rtofl/Gasho.Hub/blob/main/CONTRIBUTING.md) |
| Gasho.Web | `go`・`install-worker`・`install.sh (linux-x64)`・`test`・`typecheck`（`reuse lint` も）・`update (linux-x64)`・`web:build`・`epic-approved` | [Gasho.Web](https://github.com/4rtofl/Gasho.Web/blob/main/CONTRIBUTING.md) |
| Gasho.Mobile | `Android のテストとビルド`・`iOS のテストとビルド`・`デスクトップのテスト`（`reuse lint` も）・`epic-approved` | [Gasho.Mobile](https://github.com/4rtofl/Gasho.Mobile/blob/main/CONTRIBUTING.md)。手元では `pipx run reuse==6.3.0 lint` と、機能の画面が色を直に作っていないかの `grep` だけ。`./gradlew` のテストとビルドと `xcodebuild` は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.GPUI | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`windows-x64`・`epic-approved` | [Gasho.GPUI](https://github.com/4rtofl/Gasho.GPUI/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint` だけ。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Plugins | `plugins`（`reuse lint` も）・`UI/UX review`・`epic-approved` | [Gasho.Plugins](https://github.com/4rtofl/Gasho.Plugins/blob/main/CONTRIBUTING.md) |
| Gasho.Senju | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`epic-approved`（下の「[Gasho.Senju のあとで足すチェック](#gashosenju-のあとで足すチェック)」） | [Gasho.Senju](https://github.com/4rtofl/Gasho.Senju/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint`（リリースのスクリプトを変えたときは `node --test scripts/*.test.ts` も）だけ。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Installer | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`darwin-arm64`・`windows-x64`・`scripts`・`epic-approved` | [Gasho.Installer](https://github.com/4rtofl/Gasho.Installer/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint`（リリースのスクリプトを変えたときは `node --test scripts/*.test.ts` も）だけ。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.iOS | `fmt`（`reuse lint` も）・`web`・`ios`・`epic-approved`（出どころは Gasho Triage の App） | [Gasho.iOS](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md)。手元では `pipx run reuse==6.3.0 lint`・`cargo fmt --all --check`・`python3 -B -I ci/test_check_events.py` だけ。Rust と Xcode のビルドと試験は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |

Gasho.Daemon・Gasho.GPUI・Gasho.Plugins・Gasho.Hub・Gasho.Senju・Gasho.Installer の CI には、`ael` の job もあります（上の「[AEL](#aelael)」。[#1200](https://github.com/4rtofl/Gasho.Epic/issues/1200)）。PR と main への push で流れますが、必須のチェックではないので、表には入れていません。落ちても PR は止まりません。必須にするかは、2 週の様子見のあと、別の Issue で決めます。手元で確かめるコマンドはありません（手元の機械では `ael` を動かしません）。

`reuse lint` は、全てのファイルに著作権とライセンスの表示があるかを、[REUSE](https://reuse.software/) の決まりで確かめます（[#766](https://github.com/4rtofl/Gasho.Epic/issues/766)）。ルールセットを変えずに済むように、表の必須のチェックの job の中で流します。書き方は、下の「[著作権とライセンスの表示](#著作権とライセンスの表示)」と、各リポジトリの CONTRIBUTING.md の同じ名前の節にあります。

`epic-approved` は、CI の job ではなく、sub PR の bot と Epic の bot が PR の head に付けるコミットのステータスです（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。承認の要る Epic の sub PR では、その Epic の PR が承認されるまで pending で、ほかの PR にはすぐ success が付きます（上の「[sub PR](#sub-pr)」）。手元で確かめるコマンドはありません。今のステータスと bot が付けるものは `GH_TOKEN=$(gh auth token) node scripts/sub-pr/main.ts plan 4rtofl/<リポジトリ> <PR の番号>` で見られます。

Gasho.Epic の `scripts` は、PR が変えるものが submodule の指すコミットと `versions.json` だけのとき（Epic の PR）、`reuse lint`・型・試験・`stable.json` の確かめを省き、`versions.json` の中身を見る試験だけを流して成功で終わります（[#1694](https://github.com/4rtofl/Gasho.Epic/issues/1694)）。残りのファイルは、main の CI が確かめたものと同じだからです。見るのはブランチの名前ではなく変えたファイルで、ほかのファイルも変える PR、submodule を足す・消す PR、変えたファイルを決められない PR と、main への push では、すべてを流します。省いたことと理由は、job の Summary に出ます（[`scripts/ci/light.ts`](scripts/ci/light.ts)）。

Gasho.Epic の `epic-acceptance` は、`epic/` のブランチの PR では上の「Epic の PR」の条件で、ほかの PR では CI が終わったあとに bot が success で付けます。

### main で流す macOS の確かめ

Gasho.GPUI・Gasho.Hub・Gasho.Web の macOS の確かめは、PR では流しません。macOS のランナーが足りず、PR がその空きを待って止まっていたためです（[#1549](https://github.com/4rtofl/Gasho.Epic/issues/1549)）。確かめる中身は PR で流していたときと同じで、それぞれの `macos.yml` が次のときに流します。

- **main への push**：動いているもの（ランナーを待っているものも）は止めません。その後ろで待つのは最新のコミットの 1 つだけで、譲った古い run は取り消されます
- **手で流したとき**：macOS で動きが変わりうる変更（launchd、署名、install.sh、更新、ウィンドウなど）の PR では、マージの前に、ブランチを選んで流します。Draft の PR のブランチでも流せます。結果は必須ではないので、通るまでマージしたくなければ、PR を Draft にしておきます

```sh
gh workflow run macos.yml -R 4rtofl/<Gasho.GPUI か Gasho.Hub か Gasho.Web> --ref <ブランチ>
```

リリースは、出すコミットの macOS の確かめで決まります。通っていれば公開し、待ちか実行中なら次の起動で見直し、落ちていれば出しません。結果が無ければ（次の push に譲った、ランナーが付かずに取り消された）、リリースの中で同じ確かめを流し、通ったときだけ公開します。

main の macOS の確かめか、リリースの中の macOS の確かめが落ちると、bot が Discord に、リポジトリ・コミット・落ちた所・run のリンクを知らせます（[`macos-main.yml`](.github/workflows/macos-main.yml)。[#1550](https://github.com/4rtofl/Gasho.Epic/issues/1550)）。10 分ごとに調べ、同じ失敗は 1 回だけ知らせます。ランナーが付かずに取り消されたものと、次の push に譲ったものは知らせません。知らせが出たら、直す PR を出すか、変更のせいでなければ、その run の落ちた job を流し直します。直るまで、そのコミットはリリースに出ません。bot が今知らせるものは `GH_TOKEN=$(gh auth token) node scripts/macos/main.ts plan` で見られます（送りません）。

### Gasho.Senju のあとで足すチェック

Gasho.Senju のルールセット（2026-12-16 に置いた）が今求めるのは、表の 4 つだけです。`fmt`・`clippy (linux-x64)`・`test (linux-x64)` は GitHub Actions の job で、`epic-approved` は出どころの App を限っていません（bot の App の Gasho Triage が Gasho.Senju に入っていないため。上の「[sub PR](#sub-pr)」）。

Gasho.Senju の積み（[4rtofl/Gasho.Senju#6](https://github.com/4rtofl/Gasho.Senju/pull/6)・[#8](https://github.com/4rtofl/Gasho.Senju/pull/8)・[#9](https://github.com/4rtofl/Gasho.Senju/pull/9)・[#11](https://github.com/4rtofl/Gasho.Senju/pull/11)・[#12](https://github.com/4rtofl/Gasho.Senju/pull/12)）は、ほかにも次のチェックを置きます。どれも今は必須ではありません。積みが main に入ってから、人が許したものをルールセットに足し、この表を直します。

- `ci.yml`：`clippy (windows-x64)`・`test (windows-x64)`・`darwin-arm64`（macOS の clippy と試験を 1 つの job で。[#1165](https://github.com/4rtofl/Gasho.Epic/issues/1165)）・`test (linux-wayland-gnome)`・`test (linux-wayland-kde)`・`scripts`（リリースのスクリプトの試験）
- `build.yml`：`build (linux-x64)`（リリースと同じ形の linux-x64 のビルド）・`run (linux-x64, <image>)`（Ubuntu 22.04・24.04、Debian 12・13、Fedora、Arch Linux のコンテナーでの起動。6 つ）
- `release.yml` の試し：`native (darwin-arm64)`・`native (linux-x64)`・`native (windows-x64)`・`pack`。`release.yml`・`scripts/`・`macos/scripts/` を変えた PR でだけ流れるので、必須にはできません

### Gasho.Senju で人が行うこと

Gasho.Senju を貢献の流れに入れるために、人が手で行うことです（[#822](https://github.com/4rtofl/Gasho.Epic/issues/822)）。

- Gasho Triage の App を Gasho.Senju に入れる。入るまで、bot は Gasho.Senju の PR に `epic-approved` を付けられず、[#783](https://github.com/4rtofl/Gasho.Epic/pull/783) が承認されても、Gasho.Senju の積みを main に入れられません。入れたら、ルールセットの `epic-approved` の出どころを、ほかのリポジトリと同じく App に限ります
- 上の「Gasho.Senju のあとで足すチェック」を、積みが main に入ってからルールセットに足す
- リリースを動かす。次の順で行います（[`infra/release-trigger` の README](infra/release-trigger/README.md#gashosenju-と-gashoinstaller-の-release)）
  1. Gasho.Senju の Actions の secret（macOS の署名と公証の 6 つ）を置き、最初のリリースを pre-release にするなら、変数 `SENJU_PRERELEASE` を `true` にする
  2. リリースの Worker の App（`gasho-release-cron-app`）の Repository access に Gasho.Senju を足す
  3. Gasho.Epic の main から、`infra/release-trigger` を `npx cf deploy` する

  2 より先にデプロイしても、落ちるのは Gasho.Senju の Cron だけで、ほかのリリースは止まりません

### Gasho.iOS で人が行うこと

Gasho.iOS の試作（Gasho Canary。bundle ID は `org.Artofl.gasho.canary`）について、人が手で行うことのうち、まだ残っているものです（[#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169)・[#1457](https://github.com/4rtofl/Gasho.Epic/issues/1457)・[#1562](https://github.com/4rtofl/Gasho.Epic/issues/1562)）。Gasho.iOS は、リリースの Worker（`infra/release-trigger`）と検証ステージには載せません。TestFlight へは、Gasho.iOS の workflow（`ci.yml` の `testflight`）が、main に入るたびに新しいビルドを上げます（最初に上がったのは、2026-12-23 のビルド 194）。Apple の側の準備と、上げ方は、[Gasho.iOS の CONTRIBUTING.md の「TestFlight」](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md#testflight)にあります。

- 組織の App の Gasho Epic の Repository access に Gasho.iOS を足す。変えられるのは、組織のオーナーだけです。Gasho.iOS は公開のリポジトリなので、入っていなくても、Epic の bot は今のところ動いています
- TestFlight の内部のテストに上がっているビルドを、iPhone に入れて確かめる。内部のテストのグループには自動で配るので、新しいビルドは、そのまま iPhone の TestFlight に出ます。見ることは、[Gasho.iOS の CONTRIBUTING.md の「iPhone で確かめる」](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md#iphone-で確かめる)にあります

## 著作権とライセンスの表示

10 のリポジトリは、全てのファイルに、[REUSE](https://reuse.software/) の形で著作権とライセンスを書きます。Gasho.Senju の REUSE は積みの [4rtofl/Gasho.Senju#6](https://github.com/4rtofl/Gasho.Senju/pull/6) で入れ、main に入るのはその PR が入ってからです。Gasho.Epic では CI の `scripts` が `reuse lint` で確かめ、表示の無いファイルがあると落ちます。submodule の中は、それぞれのリポジトリが確かめます。

- ファイルを足したら、先頭に表示を入れます: `pipx run reuse==6.3.0 annotate --copyright 4rtofl --year <今年> --license MPL-2.0 <ファイル>`
- コメントを書けないファイル（JSON・画像・lock ファイルなど）と、作ったまま置くファイル（生成物・テストの fixture）は、`REUSE.toml` に書きます
- 第三者が作ったもの（フォント・音・絵・取り込んだ部品のコード）は、元の著作者とライセンスで書き、そのライセンスの本文を `LICENSES/` に置きます（`pipx run reuse==6.3.0 download <SPDX の ID>`）
- `reuse` は libmagic でファイルの文字コードを読みます。macOS では、先に `brew install libmagic` を入れます

## この決まりを変えるとき

このファイルは、貢献の流れを変える変更と一緒に直します。流れが変わったのにこのファイルが古いままだと、決まりと実際がずれていきます（[#297](https://github.com/4rtofl/Gasho.Epic/issues/297)）。

貢献の流れに入るのは、次のものです。

- Issue のテンプレートとラベル（変更の大きさと UI/UX の変更）
- ラベル
- Status
- ブランチと PR の書き方
- sub PR の自動マージ
- Epic の PR の振り分けと自動レビュー
- リリースと、Gasho・Gasho Canary の分け方
- main のルールセットと必須のチェック
- 各リポジトリの手元で確かめるコマンド

これらを変えるときは、次のようにします。

- 流れを変える Issue では、Gasho.Epic の sub-issue で、このファイルを直します。直す PR は、流れを変える PR と同じ Epic の PR で入れます。sub-issue を立てる人が、流れを変える Issue には、このファイルを直す Gasho.Epic の sub-issue も立てます
- 各リポジトリの必須のチェックや、手元で確かめるコマンドを変えるときは、そのリポジトリの CONTRIBUTING.md と、このファイルの「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」の表も直します
