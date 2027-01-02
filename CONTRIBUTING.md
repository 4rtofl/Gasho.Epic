<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Gasho に貢献する

Gasho の 10 のリポジトリ（Gasho.Epic・Gasho.Daemon・Gasho.Hub・Gasho.Mobile・Gasho.GPUI・Gasho.Plugins・Gasho.Senju・Gasho.Installer・Gasho.iOS・Gasho.Android）に変更を入れるときの決まりです。決まりの元はこのファイル 1 つで、各リポジトリの CONTRIBUTING.md と AGENTS.md は、ここを指します（[#257](https://github.com/4rtofl/Gasho.Epic/issues/257)）。

bot の仕組みと入れ方、細かい規則は [docs/](docs/) にあります（目次は [README](README.md#docs)）。ここには、貢献する人が守ることと、Issue を立ててから変更がリリースに出るまでの流れを書きます。

## 流れ

1. Gasho.Epic に、テンプレートから Issue を立てる（親の Issue）
2. 立てる人がテンプレートで選んだ「変更の大きさ」から、bot が `bump:*`・Issue type・`beta` を付ける（AI は呼ばない）
3. 取りかかる人が、変更が要るリポジトリに sub-issue を立てて親の Issue につなぎ、取りかかる。sub-issue に自分を Assign し、Status を「In progress」にする。親の Issue と、それを束ねる `[EpicGames]` の Issue にも、自分を Assign する
4. 実装の前に、完了の条件ごとの試験案を AI が点検し、sub-issue に記録する（下の「[試験の妥当性を確かめる（ATDD）](#試験の妥当性を確かめるatdd)」）。そのリポジトリにブランチを作り、完了の条件ごとの試験を実装より先のコミットに書いてから実装し、自分を Assign した PR（sub PR）を出す。本文の「完了の条件と試験」に条件と試験の対応を、「試験レビュー」に最終の試験コードを照らした結果を書く。承認の要らない Epic（`bump:patch`）の sub PR は、必須のチェックが通ると、自動でマージされる。承認の要る Epic（`bump:minor`・`bump:major`）の sub PR と、親の `bump:*` によらず `.ael/` の禁じる依存を緩める sub PR（緩めるかどうかを bot が判断できないものも）は、必須のチェックが通っても main に入らず、Epic の PR の承認を待つ（下の「[AEL](#aelael)」）
5. bot が、Gasho.Epic に submodule を進める PR（Epic の PR）を開いている。bot は、sub PR の Assignee を Epic の PR に足し、sub PR の本文の条件と試験の対応を確かめて並べる。承認の要らない Epic では、sub-issue がすべて閉じると、必須のチェックが通ってマージされる。承認の要る Epic と、`.ael/` の禁じる依存を緩める開いた sub PR（判断できないものも）がある Epic では、Epic の PR はマージ前の sub PR を指し、sub PR がそろい、変更依頼（Request changes）が残っていなければ、CODEOWNERS の人（4rna-y）にレビューを依頼する。承認されると、bot が sub PR を main に入れてから、Epic の PR をマージする。main と衝突した sub PR は、承認のあとに Chusai が解き、Approve はそのまま数える。Chusai が直せなかった sub PR は、担当が直し、Approve し直しになる。ほかの Epic の sub PR を一緒に運んでも待たない。ただし、新しい形の前に承認前のまま main に入り、そのあと revert した sub PR を、その revert なしで運ぶあいだは待つ
6. Epic の PR がマージされると、次の 15 分ごとの起動で、各リポジトリのリリースが出る
7. Feature（`beta` の付いた Issue）は Gasho Canary のビルドにだけ入る。Epic の PR のマージで Gasho Canary に出たら、bot が「Beta の判定：<元の題>」の Issue を立てる。Gasho Canary で使ったコントリビューターが、正規版・プラグイン・改善・廃止を決め、判定のあとの作業を書いて、本文の「変更の大きさ」を書き換える。作業の sub-issue は、ほかの Issue と同じに、取りかかる人が立てる。流れは 「[Beta 機能の流れ](docs/beta.md)」にあります

図にすると、次のようになります。橙は人（エージェントも含む）がすること、青は bot がすることです。Gasho.Epic 自身の PR（`epic/` のブランチ以外）や `hold` などの例外は、図には入れず、下の各節に書いています。図の Chusai は、PR の衝突を解く bot です（下の「[sub PR](#sub-pr)」）。図の「承認の要る Epic」は、Epic の PR が承認を求める親（`bump:minor`・`bump:major`・`bump:*` の無いもの）のことです（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)。下の「[sub PR](#sub-pr)」）。図の「`.ael/` を変える」は、sub PR が `.ael/` の下のファイルを変えることです。その sub PR は、親の `bump:*` によらず承認の要る Epic と同じに待ち、その親の Epic の PR も CODEOWNERS の人の Approve を待ちます（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)。下の「[AEL](#aelael)」）。

```mermaid
flowchart TD
  parentIssue["Gasho.Epic に親の Issue を立てる<br>テンプレートで「変更の大きさ」を選ぶ"]:::person
  addLabels["選んだ答えからラベルを付ける<br>Feature は bump:minor と beta、patch・nitpick は bump:patch"]:::bot
  subIssue["変更が要るリポジトリに sub-issue を立てる<br>親の Issue につなぎ、Status を In progress にする<br>sub-issue・親の Issue・[EpicGames] の Issue に自分を Assign する"]:::person
  subPr["試験案を AI が点検し、sub-issue の「実装前の試験レビュー」に書く<br>ブランチを作り、完了の条件ごとの試験を実装より先のコミットに書き、<br>自分を Assign した sub PR を出す<br>本文の「完了の条件と試験」に条件と試験の対応を、「試験レビュー」に照合の結果を書く<br>本文にスクリーンショットか「画面の変更：なし」を書く（無くても止まらない）"]:::person
  autoMerge["必須のチェックが通ると、sub PR を自動でマージする<br>main と衝突したら、Chusai が解く<br>Epic の PR の submodule も進め、sub PR の Assignee を Epic の PR に足す"]:::bot
  holdSub["sub PR を main に入れず、epic-approved を pending にして待つ<br>Epic の PR の submodule を、マージ前の sub PR の head に向け、<br>sub PR の Assignee を Epic の PR に足す<br>承認を待つあいだ、Chusai は sub PR に動かない"]:::bot
  testsMap["sub PR の本文の完了の条件と試験の対応を Epic の PR に並べる<br>節が無い・項目の数が合わない・試験の行が無い項目がある sub PR があると、<br>Epic の PR を通さない（この決まりより前に開いた sub PR は数えない）<br>スクリーンショットも並べ、足りない sub PR を出す（こちらは止めない）"]:::bot
  checkOnly["sub-issue がすべて main に入ると、Epic の PR の Draft を外し、<br>必須のチェックだけを見る"]:::bot
  ready{"sub PR がそろったか<br>Draft でない・必須のチェックが通った・変更依頼が残っていない など<br>（main との衝突は見ない）"}:::bot
  fixWaiting["Epic の PR の本文に出た理由を見て、sub PR を直す"]:::person
  askReview["Epic の PR の Draft を外し、review:human を付け、<br>CODEOWNERS の人（4rna-y）にレビューを依頼する"]:::bot
  humanReview["CODEOWNERS の人が Approve する"]:::person
  subToMain["sub PR の epic-approved を success にし、<br>sub PR を積みの下から main に入れる<br>Epic の PR の submodule を main のマージのコミットに進める"]:::bot
  chusaiFix["Chusai が sub PR に main を取り込み、衝突を解いて push する<br>前の Approve はそのまま数える"]:::bot
  fixConflict["担当が sub PR の衝突を直して push する"]:::person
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
  subPr -->|"承認の要らない Epic（bump:patch）で、.ael/ を緩めない"| autoMerge
  subPr -->|"承認の要る Epic（bump:minor・bump:major）か、.ael/ を緩めうる"| holdSub
  autoMerge --> testsMap
  holdSub --> testsMap
  testsMap -->|"bump:patch で、.ael/ を緩めうる開いた sub PR が無い"| checkOnly
  testsMap -->|"bump:minor・bump:major か、.ael/ を緩めうる開いた sub PR がある"| ready
  ready -->|"そろっていない（変更依頼が残っている など）"| fixWaiting
  fixWaiting --> ready
  ready -->|"そろった"| askReview
  askReview -->|"Approve の前に崩れたら、Draft に戻す"| ready
  askReview --> humanReview
  humanReview --> subToMain
  subToMain -->|"main と衝突した sub PR がある"| chusaiFix
  chusaiFix -->|"解けた"| subToMain
  chusaiFix -->|"直せない（sub PR に Request changes を付ける）"| fixConflict
  fixConflict -->|"Approve し直し"| ready
  subToMain -->|"すべて main に入った"| carryWait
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
- テンプレート（「変更の提案」「不具合」）から立てます。空の Issue は立てられません。bot が、テンプレートの「変更の大きさ」を読んでラベルを付けるためです
- ほかのリポジトリの Issue は、`4rtofl/Gasho.Hub#1` のように、リポジトリ名を付けて書きます。`#1` だけだと、そのリポジトリの Issue を指します

### 変更の大きさ

テンプレートでは、「変更の大きさ」を必ず選びます（[#610](https://github.com/4rtofl/Gasho.Epic/issues/610)）。Feature（機能を足す・変える）・patch（直す・整える）・nitpick（文言・試験・文書など、ふるまいの変わらない小さな直し）。迷ったら大きいほうを選びます

Issue が立つと、bot（AI は呼ばない）が、答えから次のラベルと Issue type を付けます。

| 変更の大きさ | `bump:*` | Issue type | `beta` |
| --- | --- | --- | --- |
| Feature | `bump:minor` | Feature | 付ける |
| patch | `bump:patch` | Bug（「不具合」）か Task（「変更の提案」） | 付けない |
| nitpick | `bump:patch` | Task | 付けない |

- Epic の PR のレビューは、`bump:*` だけで決まります（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。`bump:minor`・`bump:major` は CODEOWNERS の人（4rna-y）の Approve を待ち、`bump:patch` は必須のチェックだけで通ります（下の「[Epic の PR](#epic-の-pr)」）。前のテンプレートの「UI/UX の変更」の答えと、前に付いた `ui-ux` は、レビューに使いません
- `bump:major` は選択肢に置きません。要るときは、人がラベルを付け替えます
- Feature は Beta 機能として Gasho Canary のビルドにだけ入れ、使ってから正規版・プラグイン・改善・廃止を決めます（#263・[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。`beta` は、その印です。流れは 「[Beta 機能の流れ](docs/beta.md)」にあります。Feature を立てるときは、テンプレートの「仮説」と「確かめ方」を書きます

見立てが変わったら、本文の答えを書き換えます。答えが変わっていれば、bot がラベルを付け直します。人が付けた・外した `bump:*`・`beta` は、bot が上書きしません。人が `bump:*` を付けると、bot は、開いている sub-issue のラベルもそれに合わせます。詳しくは 「[Issue のラベル](docs/issue-labels.md)」にあります。

bot は sub-issue を立てません（[#461](https://github.com/4rtofl/Gasho.Epic/issues/461)）。sub-issue の分け方は、取りかかる人が作業の中で決めます。

### sub-issue を立てる

sub-issue は、取りかかる人（エージェントも含む）が立てます。

- 変更が要るリポジトリに、1 つのリポジトリに 1 つを目安に立てます。調べるだけ・確かめるだけのリポジトリには立てません
- 立てたら、Gasho.Epic の親の Issue の sub-issue につなぎます（親の Issue の「Create sub-issue」か「Add existing issue」、または `gh api` で `POST /repos/4rtofl/Gasho.Epic/issues/<親の番号>/sub_issues`）
- 親と同じ `bump:*` を付けます。そのリポジトリにラベルが無ければ、Gasho.Epic と同じ名前で作ります
- 貢献の流れを変える親なら、Gasho.Epic にも、このファイルを直す sub-issue を立てます（「[この決まりを変えるとき](#この決まりを変えるとき)」）
- 画面の変更が、Gasho.Daemon のモックのシナリオで見えないとき（モックが、その画面の状態を作れないとき）は、同じ親の Issue で、Gasho.Daemon にシナリオを足す sub-issue も立てます（[#717](https://github.com/4rtofl/Gasho.Epic/issues/717)）。シナリオの書き方は、4rtofl/Gasho.Daemon の `docs/mock-agents.md` にあります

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
   - 試験にしにくい条件（見た目、実機でしか見えない動きなど）は、そうと分かるように書き、確かめ方（スクリーンショット・モックのエージェント・実機）を添えます
4. `## 対象外`：この sub-issue ではやらないこと
5. Feature（親に `beta` が付いている）なら、`## Beta 機能` の節を足します。`#1016` は、Gasho.Epic の中なら `#1016`、ほかのリポジトリなら `4rtofl/Gasho.Epic#1016` と書きます。そのリポジトリに当たらない行は消します。判定の Issue の作業では足しません。正規版なら、Canary の実装を Stable の側に移し、古いほうを消すことを「やること」に書きます

```markdown
## Beta 機能

- Gasho Canary のビルドにだけ入れる（4rtofl/Gasho.Epic#1016）。Gasho（Stable）のビルドには入れない
- アプリ（Gasho.GPUI）では、Stable の画面の上に分岐を足さず、画面やモジュールの単位で `#[cfg(feature = "canary")]` の別のファイルに書く
- gasho-hub・gasho-daemon では、口を足す形で入れる。アプリは、対応しているかを見て使う。gasho-daemon が自分から動きを変える機能は、アプリが頼んだときだけ動かす（決まりは 4rtofl/Gasho.Hub の `docs/compatibility.md`）
```

作業に順番があるとき（protocol を変えてから、それを使う側を変えるなど）は、どれが先に main に入る必要があるかを、親の Issue か sub-issue に書きます。

承認の要る Epic（`bump:minor`・`bump:major`・`bump:*` の無いもの）で、同じリポジトリに sub-issue が 2 つ以上あるときは、その sub PR を積みます（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。承認の要る Epic の sub PR は、承認まで main に入らない（下の「[sub PR](#sub-pr)」）ので、後の sub PR は、前の sub PR の上に作ります。

- 後の sub PR のブランチは、前の sub PR のブランチから作り、PR の base を前の sub PR のブランチにします（`gh pr create --base feat/<前の番号>-<名前>`）。いちばん下の sub PR だけ、base を main にします
- Epic の PR の submodule は、いちばん上の sub PR の head を指します。積まずに base が main の sub PR が同じ Epic の同じリポジトリに 2 つ以上あると、Epic の PR の本文に「積んでください」と出て、そろったと数えません
- 承認のあと、bot は下から順に main に入れます。マージした sub PR のブランチは消えるので、GitHub が上の sub PR の base を main に付け替え、bot がそれを見て自動マージを有効にします
- 前の sub PR を直したら、上の sub PR のブランチにも取り込みます（`git merge`）。Epic の PR は、いちばん上の sub PR の head だけを見るためです
- 承認の要らない Epic（`bump:patch`）では、sub PR はチェックが通るとすぐ main に入るので、積まずに、どれも base を main にします

親につないだ sub-issue は、10 分ごとの見直しで、Epic の bot に拾われます。bot の実行が混んでいると、見直しが取り消され、30 分より長くかかることがあります。Epic の PR のチェックリストと `epic-acceptance` に、その sub-issue が入ります。すぐに反映するなら、Actions の「Epic」を、親の番号を入れて手で動かします。

### いくつかの Issue を束ねる

Gasho.Epic の親の Issue を 2 つ以上に分けて進める大きさの変更では、それらを束ねる親を立てます。束ねる親は、題の先頭に `[EpicGames]` を付け、ラベル `EpicGames` と `board`（カンバンに出す Epic の印）を付けます。sub-issue が多くても、親の Issue 1 つで済むなら、束ねる親は立てず、どちらのラベルも付けません。束ねる親の sub-issue は、Gasho.Epic の親の Issue です。順番と、どのリポジトリが先に入るかは、束ねる親に書きます。

### 担当する

Issue に取りかかるときは、作業を始める前に、作業する sub-issue に自分を Assign し、Status を「In progress」にします。親の Issue（Gasho.Epic の Issue）と、それを束ねる `[EpicGames]` の Issue（上の「[いくつかの Issue を束ねる](#いくつかの-issue-を束ねる)」）にも、まだ入っていなければ自分を Assign します。2 人目以降が、同じ親の別の sub-issue に取りかかるときも同じです（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)）。親の Issue の Status は、最初の sub-issue に取りかかる人が「In progress」にします。誰がどれを進めているかを、Issue と PR の一覧から分かるようにするためです。

誰を Assign するかは、次のとおりです。

- sub-issue：取りかかった人
- 親の Issue：その親の sub-issue に取りかかった人の全員
- `[EpicGames]` の Issue：束ねる親の sub-issue に取りかかった人の全員
- sub PR：作った人（下の「[Assign](#assign)」）
- Epic の PR：bot が、sub PR の Assignee を足す（下の「[Epic の PR](#epic-の-pr)」）

Epic の PR の Approve は、CODEOWNERS の人が親の Issue を立てていても、親の Issue に Assign されていても数えます（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。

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
CONTRIBUTING.md を作り、README と AGENTS.md を今の運用に揃える（4rtofl/Gasho.Epic#257）
```

### PR の本文

作業した sub-issue を、`Closes 4rtofl/Gasho.<リポジトリ>#<番号>` の形で書きます。同じリポジトリの Issue でも、`Closes #<番号>` ではなく、この形にします。PR がマージされると sub-issue が閉じ、bot が Epic の PR を進めます。

```text
Closes 4rtofl/Gasho.Hub#115
```

- 閉じる Issue が、すべてそのリポジトリの sub-issue のときだけ、自動マージの対象になります
- sub-issue は、main に入った PR で閉じます。手で閉じた sub-issue があると、Epic の PR は通りません。やめた作業は、not planned で閉じます
- 画面を変えた sub PR の本文に、スクリーンショット（`![説明](URL)` か `<img ...>`）を貼ります。画面を変えない sub PR（Daemon・Hub の下回りなど）は、本文に `画面の変更：なし` の行を書きます。bot が、Epic の PR に画像と、どちらも無い sub PR を並べます（[#809](https://github.com/4rtofl/Gasho.Epic/issues/809)。下の「[Epic の PR](#epic-の-pr)」）。どちらも無くても、チェックは落とさず、Epic の PR も止めません（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。Gasho.Installer と Gasho.Senju の sub PR は、どちらも無くても足りないものに数えず、画像があれば同じに並べます（[#1084](https://github.com/4rtofl/Gasho.Epic/issues/1084)・[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）。マージの前でもあとでも本文を直せます。コードの中（`` ` `` や ```` ``` ````）と HTML のコメントの中に書いたものは数えません
- 閉じる sub-issue の「完了の条件」と試験の対応を、`## 完了の条件と試験` の節に書きます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。完了の条件を同じ番号で、番号を付けた箇条書きで並べ、それぞれの下に `試験：`（確かめる試験のファイルと名前）か `試験にしない：`（わけと確かめ方）の行を書きます。sub-issue を 2 つ以上閉じる sub PR は、全部の条件を続けて並べます。節が無い・項目の数が閉じる sub-issue の完了の条件の数と合わない・どちらの行も無い項目がある sub PR があると、Epic の PR は通りません（下の「[Epic の PR](#epic-の-pr)」）。sub PR の必須のチェックには入らず、止まるのは Epic の PR だけです。スクリーンショットと同じに、マージの前でもあとでも本文を直せ、コードの中と HTML のコメントの中に書いたものは数えません。この決まりが main に入る前に開いた sub PR には求めません。試験の名前が本当にあるか、その試験が条件を確かめているかは、bot は見ず、レビューする人が見ます
- 最終の試験コードを、sub-issue の `## 実装前の試験レビュー` と完了の条件に照らした結果を、`## 試験レビュー` の節に書きます（[#2309](https://github.com/4rtofl/Gasho.Epic/issues/2309)。下の「[試験の妥当性を確かめる（ATDD）](#試験の妥当性を確かめるatdd)」）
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
node scripts/shots/push.ts --repo Gasho.GPUI --pr 271 home.png=ホームの画面 grant-dialog.png=画面を許すダイアログ
```

### Assign

- sub PR は、作った人が自分を Assign します（`gh pr create --assignee @me`。作ったあとなら `gh pr edit <番号> -R 4rtofl/<リポジトリ> --add-assignee @me`）
- Epic の PR は、bot が Assign します。bot は、sub PR の Assignee を Epic の PR に足します（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)。下の「[Epic の PR](#epic-の-pr)」）

### コミット

- エージェントが書いたコミットには、そのエージェントの trailer を付けます。Claude Code なら `Co-Authored-By:` と `Claude-Session:` です
- 取りかかる人（エージェントも含む）は、完了の条件ごとの試験を、実装より先のコミットに書きます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。作ったものに合わせた試験にならず、条件の読み違いを試験で見つけられるようにするためです。手元で試験を流すリポジトリ（Gasho.Hub・Gasho.Plugins・Gasho.Epic など）では、実装の前に流して、落ちることを確かめます。手元でビルドしないリポジトリ（下の「[ビルドと試験](#ビルドと試験)」の Gasho.Daemon・Gasho.GPUI・Gasho.Senju・Gasho.Installer・Gasho.Mobile・Gasho.iOS・Gasho.Android。[#860](https://github.com/4rtofl/Gasho.Epic/issues/860)）では、手元での落ちることの確かめは求めません。先に落ちたことは、CI の `ATDD` が確かめて報告します（下の「[試験の妥当性を確かめる（ATDD）](#試験の妥当性を確かめるatdd)」）
- マージは squash だけです。PR のコミットは、1 つにまとめて main に入ります

## ビルドと試験

Gasho.Daemon・Gasho.GPUI・Gasho.Senju・Gasho.Installer（Rust）、Gasho.Mobile（Gradle・Xcode）、Gasho.iOS（Rust・Xcode）、Gasho.Android（Rust・Gradle）のビルドと試験は、手元で流さず、GitHub Actions に任せます（[#860](https://github.com/4rtofl/Gasho.Epic/issues/860)。Gasho.Senju は [#822](https://github.com/4rtofl/Gasho.Epic/issues/822)、Gasho.Installer は [#1116](https://github.com/4rtofl/Gasho.Epic/issues/1116)、Gasho.iOS は [#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169)、Gasho.Android は [#1766](https://github.com/4rtofl/Gasho.Epic/issues/1766) で足した）。いくつものセッションが同じ機械で同時にビルドすると、CPU とメモリとディスクを使い切り、ほかのセッションまで遅くなるからです。PR の CI（`ci.yml`）は、手元で流すのと同じ試験とビルドを回します。Gasho.Daemon・Gasho.GPUI・Gasho.Senju・Gasho.Installer では `clippy (linux-x64)`・`test (linux-x64)` など、Gasho.Mobile では `デスクトップのテスト`・`Android のテストとビルド`・`iOS のテストとビルド` です。Gasho.iOS では、`reuse lint`・`ci/test_check_events.py`・`ci/workflows.test.mjs`・`ci/light.test.mjs` を流し、固定した Gasho.GPUI のコミットが Gasho.GPUI の main にあるかを確かめる `fmt`、`web/host.test.mjs` を流し、そのコミットの Gasho.GPUI のアプリを Linux で wasm32 に組み、できたページを Chromium で開いて確かめる `web`、そのページを入れたアプリをシミュレーター向けに組み、Swift の試験と起動の確かめを流す `ios` です。手で流したとき（`workflow_dispatch`）だけ、TestFlight に上げる `testflight` の job も流れます（下の「[Gasho.iOS で人が行うこと](#gashoios-で人が行うこと)」）。GitHub の macOS のランナーでは、シミュレーターが WebGL で描けないので、画面が描けるかは、`web` の Chromium と実機（TestFlight）で確かめます。Gasho.Android では、`reuse lint`・`cargo fmt`・`ci/gpui-on-main.test.mjs` を流し、固定した Gasho.GPUI のコミットが Gasho.GPUI の main にあるかを確かめる `fmt`（Draft の PR では、main に無くても警告だけ）、Android の要らない所の試験と全体の clippy を流す `test`、アプリのライブラリーを組む `rust (arm64-v8a)`・`rust (x86_64)`、APK を組む `apk`、その APK をエミュレーターで動かし、試験用のサーバーに登録して確かめる `emulator` です。アプリとこれらの job は [4rtofl/Gasho.Android#4](https://github.com/4rtofl/Gasho.Android/pull/4) で入り、それが main に入るまで、main の CI は `reuse lint` を流す `fmt` だけです。

- 手元で流すのは、そのリポジトリの CONTRIBUTING.md の「手元で確かめる」にある軽い確かめだけです。Gasho.Daemon では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint`、Gasho.GPUI ではそれに加えて、画面の文の訳を確かめる `node scripts/check-translations.ts`（下の「[Gasho.GPUI の画面の文](#gashogpui-の画面の文)」）、Gasho.Senju と Gasho.Installer では Gasho.Daemon の 2 つに加えて、リリースのスクリプトを変えたときの `node --test scripts/*.test.ts`、Gasho.Mobile では `pipx run reuse==6.3.0 lint` と、機能の画面が色を直に作っていないかの `grep`、Gasho.iOS では `pipx run reuse==6.3.0 lint`・`python3 -B -I ci/test_check_events.py`・`node --test web/host.test.mjs`・`node --test ci/workflows.test.mjs`・`node --test ci/light.test.mjs`、Gasho.Android では `pipx run reuse==6.3.0 lint`・`cargo fmt --all --check`・`node --test ci/gpui-on-main.test.mjs`（あとの 2 つは、アプリが main に入ってから）です（下の「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」の表にもあります）
- `cargo build`・`cargo clippy`・`cargo test`、`./gradlew` のテストとビルド、`xcodebuild` は流しません。PR の CI に任せ、落ちたら `gh run view <run> --log-failed` で読んで直します。Gasho.Epic の submodule の中で触るときも同じです
- Gasho.GPUI・Gasho.Hub の macOS の確かめは、PR の CI では流れません。main への push で流れ、PR のブランチでは手で流します（下の「[main で流す macOS の確かめ](#main-で流す-macos-の確かめ)」）
- Gasho.Daemon で `protocol/schema/` を変えたときの `protocol/generate.sh` は、手元で流します。作り直したファイルを commit するためで、動かすのは小さな `protogen` だけです
- 試す前にマージされたくないときは、Draft の PR で CI を回します。sub PR の自動マージは Draft を対象にしません。CI の `pull_request` は Draft でも走ります
- できたバイナリが要るとき（画面を撮る、動きを確かめる）は、手元でビルドせず、ビルドの workflow を流して、Artifact を `gh run download` で受け取ります。Gasho.Mobile の Android のデバッグ用の APK も同じです。Gasho.Android の APK は、ビルドの workflow ではなく、CI（`ci.yml`）の Artifact の `gasho-canary-apk` を受け取ります（[実機に入れる](https://github.com/4rtofl/Gasho.Android/blob/main/CONTRIBUTING.md#実機に入れる)）。手順は、下の表と、各リポジトリの CONTRIBUTING.md にあります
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

## 試験の妥当性を確かめる（ATDD）

完了の条件ごとに書いた試験が、条件を本当に確かめているか、誤った実装を見分けられるかを、3 つの方法で見ます（[#2309](https://github.com/4rtofl/Gasho.Epic/issues/2309)）。10 のリポジトリに共通の手順で、元はこの節です。リポジトリごとの対象と動かし方は、それぞれの CONTRIBUTING.md にあります。

| いつ | だれが | 何をする | どこに残る |
|---|---|---|---|
| 実装の前 | 取りかかる AI | 試験案を書き、点検して直す | sub-issue の本文の `## 実装前の試験レビュー` |
| 実装のあと、PR を Ready にする前 | 取りかかった AI | 最終の試験コードを、試験案と条件に照らす | PR の本文の `## 試験レビュー` |
| PR を出したとき・push したとき | CI の `ATDD` | Red–Green とミューテーションテスト | `ATDD` の job の Summary |

### 実装前と実装後の試験レビュー

レビューは、作業しているエージェントが、ふだんの作業の中で行います。新しい外部のサービスや鍵は使いません。人が取りかかるときは、同じことを自分で行うか、手元のエージェントに頼みます。

1. 試験を書く前に、完了の条件ごとに、試験案を「前提」「操作」「期待結果」で書きます。番号は、完了の条件の番号に合わせます
2. 試験案を親の「終わりの条件」と sub-issue の「完了の条件」に照らし、次を点検します
   - 条件のうち、どの試験も確かめていないところがないか
   - 境界値（ちょうど・1 つ手前・1 つ先・0 件・上限）と、異常系（失敗・時間切れ・権限が無い・壊れた入力）があるか
   - 誤った実装でも通らないか。いつも同じ値を返す、何もしない、例外を握りつぶす、別の理由で落ちる、を当てはめます
3. 見つけた指摘と、試験案をどう直したかを書きます。直さないものは、残る制限として、わけを書きます
4. sub-issue の本文の終わりに `## 実装前の試験レビュー` として足します。もとの本文は消しません
5. 試験を、実装より先のコミットに書きます
6. 実装のあと、最終の試験コードを読み直し、PR の本文の `## 試験レビュー` に、条件ごとに、試験が試験案のとおりか、変えたところとそのわけ、`ATDD` の結果をどう読んだか、残る制限を書きます。試験のファイルと名前は、今までどおり `## 完了の条件と試験` に書きます

文書だけの変更や、すべての条件が `試験にしない：` の変更でも、`## 実装前の試験レビュー` に、試験にしないわけと代わりの確かめ方を書きます。bot はこの 2 つの節を見ません。中身は、レビューする人が照合します。

### CI の `ATDD`

`.github/workflows/atdd.yml` が、PR ごとに、Red–Green とミューテーションテストの結果を Summary に書きます。**報告だけ**で、必須のチェックではなく、今ある必須のチェックも弱めません。`ATDD` が成功で終わっても、報告を書けたことしか表さないので、Summary の「判定」を読みます。PR に書き足すものは、ふつうありません。判定で job を落とさないのは、必須のチェックが `epic-approved` だけのリポジトリで、bot がすべてのチェックの成功を待つためです。

10 のリポジトリで、次をそろえます。

- `pull_request` だけで動き、権限は `contents: read` だけ、`persist-credentials: false` で、secret を渡しません。PR の本文・ブランチ名・試験の名前を、シェルに展開しません
- 1 つの job は 30 分まで、試す変異は 5 つまでです。同じ PR の古い実行は止めます。前の push の結果は使い回しません
- そのリポジトリだけで動きます。ほかのリポジトリの、main に入っていないものには頼りません
- Summary の見出しは「ATDD」「Red–Green」「ミューテーションテスト」です。比べたコミットの SHA、試験の名前、判定とわけ、所要時間を書きます

**Red–Green** は、試験だけを先に足したコミットと、PR の head で、同じ試験を動かします。先のコミットは、履歴から見つけます（最初に実装を変えたコミットより前で、試験を変えた最後のコミット）。断言で落ちた試験が、変わらないまま head で通ったときだけ「確かめた」になります。対象の試験が 1 つでも「確かめた」でなければ、全体を成功と数えません。

| わけ | 意味 | すること |
|---|---|---|
| 確かめた | 実装の前に断言で落ち、あとに通った | 落ちたときの文が、条件の破れを表しているかを読む |
| 実装前から成功 | 実装が無くても通る | 条件を確かめていないか、もとからあるふるまいの試験。後者なら `## 試験レビュー` にそう書く |
| 試験 0 件 | 変えた試験が無い、または試験のファイルに試験が無い | 試験を足すか、本文に `試験にしない：` のわけを書く |
| 実行していない | 飛ばす印（skip）などで動いていない | 動く環境で確かめる |
| 途中で試験が変わった | 先のコミットのあとで、試験か、試験が使うファイルを変えた | 変えたわけを `## 試験レビュー` に書く |
| 先行コミットなし | 試験だけを先に足したコミットが無い | 次から試験を先にコミットする。見かけのために履歴を作り直さない |
| ビルド失敗 | 試験をビルドできない、読み込めない | まだ無い関数を呼ぶ試験で起こる。ふるまいの確かめにはなっていない |
| 想定外の失敗 | 断言でない失敗（例外・panic など） | 条件の破れを断言で見るように直せるかを考える |
| 実装後に失敗 | head でも落ちる | 直す |
| 履歴不足 | main から分かれた所のコミットを読めない | 取ってくる履歴の深さを直す |
| 時間切れ | 時間の上限までに終わらなかった | 何に時間がかかったかを見る |

**ミューテーションテスト** は、通常の試験がすべて通ったあとで、PR が変えた行だけをわざと誤らせ（`>=` を `>` にするなど）、試験が落ちるかを見ます。通常の試験が落ちたときは、変異を試しません（「試していない」）。

| 結果 | 意味 | すること |
|---|---|---|
| 検出 | 試験が落ちて、誤りに気づいた | なし |
| 生存 | 試験がすべて通り、気づかなかった | その行の境界の試験が要るかを考える。ふるまいの変わらない変異もあるので、生存だけで試験の不備とは決めない |
| 実行不能 | 変異した実装をビルドできない・読み込めない、またはそれを通る試験が無い | 試験が無いほうなら、試験が要るかを考える |
| 時間切れ | 終わらなくなったか、残り時間が無い | 検出とは数えない |

「対象外」は、文書だけ・submodule の更新だけ・本文の条件がすべて `試験にしない：`・未対応の種類のファイルだけ、などの PR に付き、わけを書きます。成功の意味ではありません。

### 対象と例外

- Gasho.Epic：`npm test`（`scripts/` と、`infra/` の Worker）。細かい決まりは下
- Gasho.Daemon：Rust のワークスペースの試験。ブラウザーの試験と、ほかを分けて書く
- Gasho.Hub：`go test` と Node.js の試験。変えたパッケージと試験の対応を書く
- Gasho.GPUI：Rust のワークスペースの試験。ふつうのビルドと Canary を分けて書く
- Gasho.Mobile：Gradle の `jvmTest`、Android のホストの試験、iOS のシミュレーターの試験。プラットフォームを分けて書く
- Gasho.Plugins：Node.js の試験と、`scripts/wasm.ts` で流す Rust の試験。SDK の機能と、プラグインの部位を分けて書く
- Gasho.Senju：Rust の試験。Xvfb と Wayland を分けて書く
- Gasho.Installer：`cargo test` と、配布用のスクリプトの Node.js の試験。OS を分けて書く
- Gasho.iOS：Swift のシミュレーターの試験と、`web/`・`ci/` の Node.js の試験。署名と配布は対象にしない
- Gasho.Android：Android の要らない Rust の試験と、エミュレーターの試験。実機の要る試験を分けて書く

これは、#2309 の各 sub-issue で決めた対象です。実際に動く範囲と、まだ動かせない環境は、各リポジトリの CONTRIBUTING.md に書きます。手元でビルドと試験を流さない決まり（上の「[ビルドと試験](#ビルドと試験)」）は変わりません。

Gasho.Epic の `ATDD` は [`scripts/atdd/main.ts`](scripts/atdd/main.ts) が行います。

- 変異するのは、`scripts/`・`infra/` の TypeScript の、比較（境界を先に試す）・`&&` と `||`・真偽の値です。変異ごとに、その実装を読み込む試験だけを動かします。通常の試験は、`npm test` と同じ試験を、変えたパッケージの全部で流します
- workflow・設定・JSON の変更は「未対応」です。それらを確かめる試験を一緒に変えたときは、Red–Green だけを見ます
- 試験だけが使うファイルは、`testing/` か `fixtures/` に置きます。ほかの場所に置くと、実装と数えます
- もとからある試験の中身だけを直したときは、実装の前に落ちた試験だけを対象に数えます。実装と試験を何度も往復した PR では、最初の実装より前に書いた試験だけを確かめます
- 本文は、workflow が動き始めたときのものを読みます。本文だけを直しても、やり直しません。次の push で読み直します
- 揺れる試験（たまに落ちる試験）は見分けません。検出の「理由」に出る試験の名前が、変異と関係のないものなら、検出と読みません
- Summary は API で読めないので、同じものをログにも出します。`gh run view <run> -R 4rtofl/Gasho.Epic --log` で読めます
- 手元では、`GITHUB_EVENT_PATH` に PR の出来事の JSON を渡すと、同じものが動きます。試験（`node --test 'scripts/atdd/*.test.ts'`）が例になります

### 測ることと、必須にするかの判断

当面は報告だけです。必須にするかは、次を見てから、別の Issue で人が決めます。

- 所要時間：Summary の「所要時間」と、job の時間。必須のチェックより遅くないか
- 誤検出：「成功と数えない」「生存」のうち、直すところが無かったもの
- 見つかった不備：`ATDD` か試験レビューで見つかり、試験を直したもの

取りかかった人は、誤検出と見つかった不備を、PR の `## 試験レビュー` に 1 行で書きます。あとで PR を検索して数えるためです。10 のリポジトリで試したあと、リポジトリと確かめ（Red–Green・ミューテーションテスト）ごとに、誤検出がほとんど無く、不備が実際に見つかり、時間が見合うものだけを候補にします。ミューテーションテストの「生存」は、ふるまいの変わらない変異を見分けられないので、必須の条件にしません。

## AEL（`.ael/`）

Gasho.GPUI と Gasho.Plugins は、コンポーネントの間の依存の向きを [AEL](https://ael.sh/docs/)（Agentic Engineering Language。[0xff-ai/ael](https://github.com/0xff-ai/ael)、Apache-2.0）で `.ael/` に書いています（[#1200](https://github.com/4rtofl/Gasho.Epic/issues/1200)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)）。ほかのリポジトリでは使いません。ふだんの変更の確かめは、完了の条件ごとの試験（ATDD）で行い、AEL は、動きが正しくても起きて試験では見つけにくい、依存の向きの違反だけを見ます。書き方と受け持ちは、2 つのリポジトリの CONTRIBUTING.md の「AEL」の節にあります。

- `.ael/` には、コンポーネントと受け持つファイル（`impl.Bind` の `owns`）、禁じる依存（`forbids`）とその理由（`Decision`）を KCL で書きます。CI の `ael` の job の `ael check` が、LLM を呼ばずに、構文木でコードと突き合わせます。禁じた依存を破ると、理由の Decision を添えて落ちます。試験との結び付け（`verified_by`）と `.ael/ael.pins`、版を比べる `ael diff` はやめました
- エージェントは、コードに触る前に、スキル ael-understand（2 つのリポジトリの `.claude/skills/`・`.agents/skills/`）で `.ael/` を読みます
- ファイルを足す・消す・動かすときは、同じ PR で `owns` も直します。`.ael/` に合わせるためだけにコードを曲げたり、落ちたのを黙らせるために `forbids` を緩めたりしません
- 禁じる依存を緩める `.ael/` の変更は、CODEOWNERS の `*` の行の人が決めます。緩める sub PR は、親の `bump:*` によらず、その人の Approve まで main に入りません（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)。下の「[sub PR](#sub-pr)」「[Epic の PR](#epic-の-pr)」）。緩める変更は、次のものです
  - `forbids` の項目を減らす（親のコンポーネントから受け継ぐものも）
  - `forbids` を持つコンポーネントを消す
  - Waiver を足す・広げる
  - 検査から外すファイルを増やす（`kcl.mod` の `[ael] ignore`）
- 緩めるかどうかを bot が判断できない変更も、同じに承認を待ちます。差分が読めない・切れている、残っているファイルの持ち主を変える、コンポーネントの `parent`・`external` を変える、`packages` を減らす、`kcl.mod` のほかの設定を変える、bot の読めない書き方（変数、`if`、文字列の埋め込みなど）がある、などです
- ほかの `.ael/` の変更は、親の `bump:*` のとおりに扱います。`owns` に新しいファイルを足す、消したファイルを `owns` から外す、同じコンポーネントの中でファイルの名前を変える、`forbids` を増やす、`uses` や説明の文を直す、などです。何と判定したかは、sub PR の `auto-merge` の job の Summary に出ます
- `ael` の版（今は v0.3.0）は、2 つのリポジトリの CI の `ael` の job に固定し、リリースの `SHA256SUMS` で確かめて使います。上げるときは、Gasho.Epic に Issue を立て、2 つのリポジトリをまとめて上げます。bot の判定（[`scripts/lib/ael.ts`](scripts/lib/ael.ts)）が新しい版の意味と合うかも、そのとき確かめます
- 手元の機械では `ael` を動かしません（`ael hook install` も入れません。入れるかは利用者が決めます）。確かめは CI の `ael` の job に任せ、落ちたら `gh run view <run> --log-failed` で読んで直します。試す前にマージされたくないときは、Draft の PR で CI を回します
- `ael` の job は、main のルールセットの必須のチェックではありません（下の「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」）。落ちても PR は止まらないので、落ちたら、出した人が読んで直します

## レビューとマージ

レビューは、各リポジトリの PR（sub PR）ではなく、Gasho.Epic の Epic の PR でまとめてします（[#175](https://github.com/4rtofl/Gasho.Epic/issues/175)）。

各リポジトリには `CODEOWNERS` を置きません（[#2215](https://github.com/4rtofl/Gasho.Epic/issues/2215)）。置くと、GitHub が、Draft の外れた sub PR で owner に自動でレビューを依頼し、要らない依頼が届くためです。承認する人を決めるのは、Gasho.Epic の [`.github/CODEOWNERS`](.github/CODEOWNERS) だけです。

### sub PR

- 必須のチェックが通ると、人が見ずに自動でマージされます（[#180](https://github.com/4rtofl/Gasho.Epic/issues/180)）。sub PR に Approve は要りません。ただし、承認の要る Epic の sub PR は、Epic の PR が承認されるまでマージされません（下）
- 対象は、同じリポジトリのブランチから既定のブランチへの、Draft でない PR で、閉じる Issue がすべてそのリポジトリの sub-issue のものです。ほかの PR は、人が見てマージします
- 止めたいときは、PR に `hold` のラベルを付けます。自動マージがもう有効でも、bot が外します（人が有効にしたものも）。`hold` があるあいだは、必須のチェックが通っても、Epic の PR が承認されても、bot はマージしません。`hold` を外すと、条件がそろっていれば、bot がまた自動マージを有効にします（[#1186](https://github.com/4rtofl/Gasho.Epic/issues/1186)）。Draft にしても止まります
- 必須のチェックが 6 時間以上前のもので、そのあとに main が進んでいる sub PR は、main に入れる直前に、bot が最新の main をブランチに取り込み、CI をやり直します（[#2239](https://github.com/4rtofl/Gasho.Epic/issues/2239)）。新しい head で必須のチェックが通ると、そのまま main に入ります。前の Approve は残ります。落ちたら、担当が直して push します。bot が main を取り込めなかったとき（わけは、`auto-merge` の job の Summary か、Epic の PR の本文に出ます）は、衝突なら Chusai が解くのを待ち、ほかは人が main を取り込んで push します。詳しくは「[古い CI の結果ではマージしない](docs/sub-pr-auto-merge.md#古い-ci-の結果ではマージしない)」にあります
- 仕組みと入れ方は、「[sub PR の自動マージ](docs/sub-pr-auto-merge.md)」にあります

承認の要る Epic の sub PR は、その Epic の PR が承認されるまで、各リポジトリの main に入りません（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。main には承認済みのものしか無くなるので、15 分ごとのリリースに承認前の中身が出ず、承認前の Epic が、それに依らない後続の Epic の PR を止めません。

- 承認の要る Epic は、Epic の PR が承認を求める親です。親の Issue が `bump:minor`・`bump:major`（`bump:*` の無いものも）のものです（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。`bump:patch` の Epic の sub PR は、今までどおり、チェックが通るとすぐ main に入ります。ただし、`.ael/` の禁じる依存を緩める sub PR と、緩めるかどうかを bot が判断できない sub PR は、親の `bump:*` によらず、承認の要る Epic の sub PR と同じに、Epic の PR の承認まで main に入りません（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)。何が緩める変更かは、上の「[AEL](#aelael)」）。待つのはその sub PR だけで、同じ親のほかの sub PR は、チェックが通るとすぐ main に入ります。bot は、開いた sub PR の変えたファイルと、変更の前と後の `.ael/` を読んで決めます。変えたファイルが読み切れないほど多いとき（1,000 を超えるとき）も、緩めるとみて待ちます
- bot は、sub PR の head にコミットのステータス `epic-approved` を付けます。承認の要る Epic の sub PR と、上の `.ael/` を緩めうる sub PR には pending（「Epic の PR #N の承認を待つ」）を、ほかの PR にはすぐ success（「Epic の PR の承認は要らない」）を付けます。Gasho.Epic の PR には付けません。`epic-approved` は、Gasho.Epic のほかの 9 つのリポジトリで、main の必須のチェックです（下の「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」）。そのため、人のマージも承認まで止まります
- pending のあいだ、bot は自動マージを有効にしません。Epic の PR が今の中身で承認されると、Epic の bot が `epic-approved` を success（「Epic の PR #N が承認された」）にし、自動マージで main に入れます。承認が外れたとき（中身が変わった、Request changes、`hold` を付けた）は、pending に戻します。Chusai が衝突を解いて差分が変わったときは、承認は外れません（下の「[Epic の PR](#epic-の-pr)」の「Approve の数え方」）
- 承認のあとに、Chusai と、main を取り込む bot のほかの人やエージェントが sub PR に push すると、差分が変わったぶん Approve し直しになります（[#1932](https://github.com/4rtofl/Gasho.Epic/issues/1932)）。承認のあとは、Chusai が直せなかったときなど、要るときだけ push します
- `epic-approved` は bot だけが付けます。手で付けたり、success にしたりしません
- 積んだ sub PR（上の「[sub-issue を立てる](#sub-issue-を立てる)」）は、base が main でないあいだは、承認のあとでも自動マージを有効にしません。下の sub PR が main に入り、GitHub が base を main に付け替えると、bot が有効にします
- main と衝突した PR は、Chusai（[4rtofl/Chusai](https://github.com/4rtofl/Chusai)。PR のブランチに main を取り込み、衝突を Claude Code で解いて push する、4rtofl の GitHub App）が直します。`chusai.yml` は、Gasho の 10 のリポジトリのすべてに入っています。push の前に流す検証のコマンドは、各リポジトリの `.github/chusai.json` にあります
  - Chusai が扱うのは、Draft でなく、main と衝突した PR だけです（[#1932](https://github.com/4rtofl/Gasho.Epic/issues/1932)。ラベル `chusai:run` を付けた PR は、Draft でも扱います）。Draft の PR と、衝突していない PR には、main を取り込まず、検証も流しません。衝突していなくても、main と合わせると壊れる変更は、main の CI で見つけて直します。例外は、CI の結果が 6 時間以上前の sub PR だけで、Chusai ではなく自動マージの bot が、main に入れる直前に取り込んで確かめ直します（[#2239](https://github.com/4rtofl/Gasho.Epic/issues/2239)。上の「sub PR」のはじめ）
  - base が main でない PR は扱いません。積んだ sub PR の上のものは、base が main に付け替わってから扱われます
  - 承認を待つ sub PR では動きません。Epic の PR の承認が今の中身に数えられていないあいだ（`hold` や変更依頼が Epic の PR にあるあいだも）、bot が sub PR にラベル `chusai:skip` を付け、Chusai はこのラベルのある PR を飛ばします。承認されると、bot は自分が付けた `chusai:skip` を外し、そのとき main と衝突している、base が main の sub PR に、1 回の承認につき 1 回ずつ Chusai を呼びます。承認のあと、ほかの sub PR の CI を待つだけで `epic-approved` が pending に戻っても、付け直しません。人が付けた `chusai:skip` は外しません。bot が付けたあとに人の意思で残したいときは、一度外して付け直します
  - Chusai は、承認のときに bot が呼ぶほか、毎朝 1 回（4:07 JST ごろ）と、PR にラベル `chusai:run` を付けたときに動きます（[#2084](https://github.com/4rtofl/Gasho.Epic/issues/2084)）。main への push や、PR への push・Draft を外したことでは動きません。main が進むたびに、同じ PR の衝突を何度も解き直さないためです。承認の要らない Epic（`bump:patch`）の sub PR が衝突すると、次の朝の実行で Chusai が解きます
  - 次の朝を待たずに解きたいときは、その PR にラベル `chusai:run` を付けます（[#1964](https://github.com/4rtofl/Gasho.Epic/issues/1964)）。Draft の PR でも動きます。ラベルは Chusai が動き始めるときに外すので、もう一度動かすには付け直します。衝突を直したあとに付けると、Chusai が自分の Request changes をすぐに取り下げます。`chusai:skip` のある PR では、付けても衝突を解きません
  - Chusai が直せないときは、その sub PR に、人の判断を求めるコメントと Request changes が付きます。Claude の呼び出しそのものが落ちたときも（上限に達した、API のエラー、push が拒否されたなど）、わけを書いたコメントと Request changes が付き、Chusai は次の回で呼び直します。Request changes は、同じ先頭のコミット・同じ種類につき 1 回だけで、人が取り下げても出し直しません。Request changes が付いたら、sub PR の担当（Assign された人。エージェントも含む）が衝突を直して push します。衝突が無くなると、Chusai が次に動いたときに、自分の Request changes だけを取り下げます（`chusai:skip` の付いた PR と Draft の PR でも行います。ほかの人の変更依頼には触りません）。承認のあとに担当が直して差分が変わると、Approve し直しになります

### Epic の PR

bot は親の Issue の「やりたいこと」「背景」「終わりの条件」「仮説」「守ること・対象外」「確かめ方」を Epic の PR にそのまま載せます。不具合では「期待したこと」「起きたこと」「再現の手順」も使います。空欄は省き、画像があれば確かめ方の前に並べます。変更内容は親が求める条件です。実装の詳細は「関連する変更」の sub PR で確認できます。試験、submodule の更新、レビューとマージの状況は、折りたたみを開くと読めます。説明を直すときは親の Issue を編集してください。bot が次に本文を作り直すときに反映します。

親の Issue が立つと、bot が Gasho.Epic にブランチ `epic/<親の番号>` の PR（Epic の PR）を開きます。sub PR がマージされるたびに、bot が submodule をそのマージのコミットに進めます。承認の要る Epic では、承認までは、マージ前の sub PR の head（積んだものは、いちばん上の head）を指します（下の段落）。`epic/<親の番号>` は bot が作り直すので、手で push しません。

main が進んでも、進めるもの（submodule の from・to と、系列の from・to）が変わらないあいだは、Draft でもそうでなくても、bot は Epic の PR の head を残します（[#1566](https://github.com/4rtofl/Gasho.Epic/issues/1566)・[#1806](https://github.com/4rtofl/Gasho.Epic/issues/1806)）。中身が同じ作り直しで CI を走らせないためです。main のルールセットは、PR が main に追いついていることを求めないので、残した head のままマージできます。進めるものが変わったとき（同じ submodule をほかの Epic の PR が先に進めたときなど）、系列を進める PR で main の `versions.json` が変わったとき、Draft を外すとき（外す前）、人が push したとき、積んだ sub PR の下のものだけが変わったとき（下の「Approve の数え方」）は、いまの main の上に作り直します。本文（sub-issue のチェックリストなど）とステータスは、head を残したときも更新します。

- sub-issue がすべて Gasho.Epic の中にある親、`[EpicGames]` の親、not planned で閉じた親の Draft は、bot が閉じます（[#180](https://github.com/4rtofl/Gasho.Epic/issues/180)）。bot が自分で閉じた Draft は、ほかのリポジトリの sub-issue をつなぐと、次に bot が動いたときに開き直され、今までどおり submodule が進みます。開き直せないとき（ブランチ `epic/<親の番号>` が消えたときなど）は、新しい PR が開きます（[#816](https://github.com/4rtofl/Gasho.Epic/issues/816)）。人が閉じた Epic の PR は、bot は開き直さず、新しい PR も開きません（[#68](https://github.com/4rtofl/Gasho.Epic/issues/68)）
- bot は、sub PR の Assignee を Epic の PR の Assignee に足します（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)）。足すのは、main に入った sub PR と、承認の要る Epic では、Epic の PR が指すマージ前の sub PR（Draft を除く）の Assignee です。すでに入っている人は重ねて足しません。bot は Assignee を外さないので、人が付けた Assignee は残ります。
- ステータス `epic-acceptance` は、sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。承認の要る Epic では、承認のあとも、sub PR が main に入るまでは「承認済み。sub PR を main に入れるのを待つ」で pending のままで、sub PR ごとに、待っている理由（Draft・`hold`・main か下の sub PR との衝突・変更依頼・Chusai の側の失敗・Chusai が人の判断を求めている・必須のチェック）が、本文にも出ます
- sub-issue がすべて main に入ると（承認の要る Epic では、sub-issue のすべてに、そろった sub PR があると）、bot が Draft を外し、親の `bump:*` で分かれます（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）
  - `bump:patch`：必須のチェックが通ると、人が見ずにマージされます。ただし、`.ael/` の禁じる依存を緩めるか、緩めるかどうかを bot が判断できない開いた sub PR があるあいだは、承認の要る Epic と同じに扱います（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)・[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)）。Epic の PR はマージ前の sub PR を指し、CODEOWNERS の `*` の行の人の、今の中身への Approve を待ちます。Approve されると、bot がその sub PR の `epic-approved` を success にして main に入れ、すべて main に入ると Epic の PR がマージされます。本文の最初の段落に、どの sub PR が、なぜ待つかが出ます
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：bot が、ラベル `review:human` を付け、[`.github/CODEOWNERS`](.github/CODEOWNERS) の `*` の行の人（4rna-y）にレビューを依頼します。`epic-acceptance` は、その人の Approve が今の中身に付くと通ります（中身は下の「Approve の数え方」）。その人が親の Issue を立てていても、親の Issue に Assign されていても、数えます。ほかの人の Approve では通りません。Changes requested を付けると、その人が Approve し直すまで通りません
- どの親でも、bot が、sub PR（sub-issue を閉じて main に入った sub PR と、承認の要る Epic では、マージ前の sub PR も）と、それが閉じる sub-issue の本文を読みます（[#1105](https://github.com/4rtofl/Gasho.Epic/issues/1105)）。`## 完了の条件と試験` の節が無い、項目の数が閉じる sub-issue の `## 完了の条件` の項目の数（`-` の箇条書きでも番号付きでも数えます）と合わない、`試験：` も `試験にしない：` も無い項目がある、のどれかに当たる sub PR が 1 つでもあれば、Approve などほかの条件がそろっても `epic-acceptance` は通らず、Epic の PR の本文の「完了の条件と試験」の節に、その sub PR と足りないもの（節が無いこと、両方の数、項目の番号）が出ます。そろったら、同じ節に、sub PR ごとの条件と試験の対応が並び、レビューする人が 1 か所で見られます（長いときは、sub PR の本文で見るように出します）。この決まりが main に入る前に開いた sub PR は数えません。読んだ中身は本文（隠しコメント）に残し、足りない sub PR があるあいだは作り直すたびに（10 分ごとの見直しでも）、そろったら head が変わったときだけ読み直します。sub-issue がすべて Gasho.Epic にある親は、bot が Epic の PR を閉じるので対象外です。試験が本当にあるか、条件を確かめているかは、bot では見ません。詳しくは 「[sub PR の完了の条件と試験](docs/epic-pr.md#sub-pr-の完了の条件と試験)」にあります
- どの親でも、bot が、同じ sub PR の本文から、Epic の PR の本文の「画面の変化」の節に、sub PR ごとの画像を並べます（[#809](https://github.com/4rtofl/Gasho.Epic/issues/809)）。画像も `画面の変更：なし` の行も無い sub PR は、「レビューとマージの状況」の中に名前が出ます。見せるだけで、`epic-acceptance` は止めません（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）。Gasho.Installer と Gasho.Senju の sub PR は、どちらも無くても足りないものに数えず、節に「求めない」と出します（画像があれば並べます。[#1084](https://github.com/4rtofl/Gasho.Epic/issues/1084)・[#1112](https://github.com/4rtofl/Gasho.Epic/issues/1112)）。not planned で閉じた sub-issue と、この決まりが main に入る前に main に入った sub PR は数えません。読み直しは、完了の条件と試験と同じです。画像の中身（本当にその画面か）は bot は見ず、レビューする人が見ます。詳しくは 「[sub PR のスクリーンショット](docs/epic-pr.md#sub-pr-のスクリーンショット)」にあります
- どの場合も、新しい形の前に承認前のまま main に入り、そのあと revert した sub PR を、その revert なしで一緒に運ぶあいだは、承認があっても、`bump:patch` でも、`epic-acceptance` は通りません（下の段落）
- Approve の数え方（[#745](https://github.com/4rtofl/Gasho.Epic/issues/745)）：承認の要る Epic の PR の中身は、sub PR ごとの差分の組です（[#897](https://github.com/4rtofl/Gasho.Epic/issues/897)）。差分は、ファイルごとの名前と状態、足した行と消した行で、文脈の行と行番号は入れません。GitHub が行を返さないファイル（画像など、または差分がとても大きい sub PR の一部）は、行の代わりに変更後のファイルの中身（blob）で見分けます。マージ前は sub PR の差分から作り、読んだ head のまま main に入ったら、それを引き継ぎます。引き継げないときは、squash のマージのコミットの差分から作ります。そのため、衝突せずに main を取り込んでも、sub PR が main に入っても、中身は変わりません。承認の要らない Epic では、main に入った sub PR と、それぞれのマージのコミットの組です。bot は、置いた head ごとに中身のキーを PR の本文（隠しコメント）に残します。main が進んで bot が PR を作り直し、head が変わっても、Approve したコミットのキーが今のキーと同じなら、その Approve を数えます。新しい sub PR が加わる、担当が push して差分が変わる、などしてキーが変わると、数えず、Approve し直しを求めます。ただし、承認のあとに push したのが Chusai だけなら、差分が変わっても、前の Approve を数えます（次の項目）。積んだ sub PR の下のものだけが変わったとき（submodule はいちばん上の head を指すので、進めるものは変わりません）も、bot は Epic の PR のコミットを作り直して head を変え、前の Approve を数えません（[#1780](https://github.com/4rtofl/Gasho.Epic/issues/1780)）。sub PR のチェックがそろっていないあいだは、最後に読んだ差分のキーを残すので、そのあいだに head が変わっても、そろったときに中身が同じなら数えます。sub PR のチェックがそろう前に付けた Approve は、そのあと sub PR に push されるか、main が進んで Epic の PR が作り直されると、中身が同じでも数えないことがあるので、レビューの依頼が届いてから付けます。#897 より前の Epic の PR の Approve（main に入った sub PR とマージのコミットのキー）は、開いている sub PR が無いあいだは、今までどおり数えます。本文にキーが無いコミット（#745 より前のものや、手で push したもの）への Approve は、今の head のときだけ数えます。Changes requested は、今までどおり、その人が Approve し直すまで残ります。Gasho.Epic の main のルールセットは push で Approve を外さない（[#743](https://github.com/4rtofl/Gasho.Epic/issues/743)）ので、作り直しても Approve は残り、キーで数えられます
- 承認のあとの Chusai の push（[#1932](https://github.com/4rtofl/Gasho.Epic/issues/1932)）：承認のあとに push したのが Chusai だけなら、差分が変わっても、前の Approve を数えます。CI が古いときに main を取り込む bot の push も、Chusai の push と同じに数えます（[#2239](https://github.com/4rtofl/Gasho.Epic/issues/2239)）。bot は、承認が数えられた時点の sub PR ごとの先頭を本文（隠しコメント）に残し、そこから今の先頭までの push を GitHub の記録でたどります。見分けは、コミットの作り手の名前（偽れる）ではなく、push した主で行います。ほかの主の push が 1 つでもあって差分が変われば、Approve し直しです。force push があるとき、記録を読めないとき・たどれないとき、sub PR が増えたか減ったときも、数えません。人が main を取り込んだだけの push も、そのあとに Chusai が解いて差分が変わると、Approve し直しになります。そのため、承認のあとの衝突は、Request changes が付くまで Chusai に任せます。承認より前の push で差分が変わったときは、push した主が誰でも、今の中身への Approve を待ちます。Approve した差分と main に入る差分の違いをあとから読めるように、bot は、Epic の PR のコメントに、Chusai が衝突を解いて差分が変わった sub PR と、解いたコミットを並べます
- レビューの依頼は、Approve を待つ PR でだけ、bot が CODEOWNERS の `*` の行の人に出します。`bump:patch`（`.ael/` を緩めうる開いた sub PR の無いもの）では、依頼は届きません
- GitHub は、Draft が外れた PR で、変わったファイルの CODEOWNERS の owner に、自動でレビューを依頼します。Epic の PR は bot が出すので、そのままでは `bump:patch` でも `*` の行の人に依頼が届きます。そこで CODEOWNERS では、Epic の PR が変えるファイル（9 つの submodule の gitlink と `versions.json`）に owner を置かない行を、`*` の行より後ろに置いています（[#301](https://github.com/4rtofl/Gasho.Epic/issues/301)）。GitHub は最後に当てはまった行を使い、owner の無いファイルには依頼を出しません。bot が依頼先と承認する人を読むのは `*` の行だけなので、この行を足しても変わりません
- Approve を待つかを変えるときは、親の Issue の `bump:*` を付け替えます。`review:human` は bot が付け外しする印で、手で付け替えても変わりません
- #1741 より前に開いた Epic の PR に残っている `review:ui-ux`・`review:auto` と、bot がほかの人に出したレビューの依頼は、bot が次に見たときに外します（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）
- 止めたいときは、PR に `hold` のラベルを付けます。bot は Draft を外さず、自動マージを有効にしません。やめるときは、PR を閉じます
- エージェントが取りかかった親で `review:human` が付いたときは、エージェントが、Approve が付いて Epic の PR がマージされるまで見張り、止まったら利用者に知らせます（[#748](https://github.com/4rtofl/Gasho.Epic/issues/748)。決まりは各リポジトリの `AGENTS.md` の「承認を待つ Epic の PR を見張る」）。待つのには、使えるなら `gh event listen` を使います（[#1919](https://github.com/4rtofl/Gasho.Epic/issues/1919)）

承認の要る Epic の PR は、マージ前の sub PR を指して検証・レビューし、承認のあとに sub PR を main に入れてからマージします（[#897](https://github.com/4rtofl/Gasho.Epic/issues/897)）。

1. 作業中：submodule は、各リポジトリのマージ前の sub PR の head（積んだものは、いちばん上の head）を指します。Draft の sub PR は指しません
2. そろった：数に入る sub-issue のすべてが、main に入ったか、マージ前の sub PR がそろうと（Draft でない、積み方が正しい、そのリポジトリの必須のチェックが `epic-approved` のほかすべて通った、Chusai が人の判断を求めていない、変更依頼が残っていない）、bot が Draft を外し、レビューに進みます（`review:human`）。main との衝突は、承認のあとに Chusai が解くので、条件にしません。Chusai の側の失敗（Claude の呼び出しが落ちたなど）の Request changes だけが残る sub PR は、変更依頼が残っていると数えません（[#1962](https://github.com/4rtofl/Gasho.Epic/issues/1962)）。衝突が残っているだけで、承認のあとにまた Chusai を呼ぶためです。頼む前も、頼んだあとも同じです。人の変更依頼と、Chusai が人の判断を求めた Request changes は、数えます。待っている sub-issue には、本文のチェックリストに、何を待っているか（sub PR が無い、Draft、チェック待ち、積んでいない、Chusai が人の判断を求めている、変更依頼が残っている）が出ます。レビューを頼んだあとも見続け、Approve の前に sub PR が Draft に戻るか変更依頼が付くと、Epic の PR を Draft に戻し、`review:human` とレビューの依頼も外します。直ると、付け直してまた頼みます。必須のチェックが流れ直しただけでは、Draft に戻しません。sub PR の変更依頼と Draft は bot にすぐには届かないので、反映は 10 分ごとの見直しを待つことがあります
3. 承認された：今の中身に Approve が付き、完了の条件と試験の関門も通り、`hold` が無ければ、bot が sub PR の `epic-approved` を success にし、sub PR が自動マージで main に入ります（積んだものは下から順に）。main と衝突した sub PR は、Chusai が解いてから入ります。Chusai が直せないときは、その sub PR に Request changes が付き、担当が直すと、Approve し直しになります（上の「[sub PR](#sub-pr)」）。承認のあとに付いた変更依頼が止めるのは、その sub PR だけです。Epic の PR は Draft に戻らず、ほかの sub PR は main に入ります
4. すべて main に入った：bot が submodule を main のマージのコミットに進めます。中身が同じなので Approve を数え、`epic-acceptance` が通ってマージされます。submodule がマージ前の sub PR の head を指すあいだは、ほかの条件がそろっても `epic-acceptance` は通りません

承認のあとに sub PR を main に入れるのも、衝突を解くのも bot なので、Chusai が直せないときのほかは、人の手は要りません。入れられないとき（bot の権限が足りないなど）は、Epic の PR の本文の「マージ」の節と `epic-acceptance` に、どの sub PR の何を待っているかが出ます。詳しくは 「[承認の要る Epic の PR](docs/epic-pr.md#承認の要る-epic-の-prマージ前の-sub-pr)」にあります。

承認前の Epic の sub PR は、リリースに出しません（[#771](https://github.com/4rtofl/Gasho.Epic/issues/771)）。新しい形（#894）では、承認の要る Epic の sub PR は承認まで main に入らないので、main にあるものは承認済みか、承認の要らないものです。各リポジトリの main は一本の履歴なので、Epic の PR が submodule を自分の sub PR まで進めると、それより前に main に入ったほかの Epic の sub PR も一緒に入りますが、それで待つことはありません。Draft の Epic の sub PR を運ぶときも待ちません。運ぶものは、Epic の PR の本文の「一緒に出るほかの変更」に並びます。中身のキー（上の「Approve の数え方」）は自分の sub PR だけで決め、運ぶ PR は入れません。運ばれる側の Epic の承認を待つ形（[#863](https://github.com/4rtofl/Gasho.Epic/issues/863)）と、code owner のラベルで先に出す形は、[#899](https://github.com/4rtofl/Gasho.Epic/issues/899) で消しました。

ただし、新しい形の前に承認前のまま main に入った sub PR は、revert して、新しい形で出し直しました（#894 の移し方。4rtofl/Gasho.Mobile#52・#57 は revert せずに残すので、見張りの対象にもなりません）。revert より前のコミットまで submodule を進める Epic の PR は、その中身を revert なしで運ぶので、待ちます。

- Epic の PR が submodule を進める範囲（Gasho.Epic の main の gitlink から行き先まで）に、revert された sub PR があり、その revert が範囲に無いときは、自分に承認があっても、`bump:patch` でも、`epic-acceptance` は pending のままで、説明に、どの sub PR の revert を待つかが出ます（例：「4rtofl/Gasho.Daemon#270・#269 の revert を待つ（revert 前の中身を運ぶ）」）。本文の「一緒に出るほかの変更」と「マージ」の節にも出ます
- revert も範囲にあれば待ちません。Gasho.Epic の main の gitlink が revert の後に進むと（#895 のマージ）、見張りは何もしなくなります
- revert の PR は、#894 の 11〜16 番めの sub-issue を閉じた PR で、本文の `Reverts 4rtofl/<リポジトリ>#<番号>` の行（1 件 1 行）で、どの PR を revert したかを読みます。範囲より後にある revert も見るので、bot は、動くたびに 1 回、#894 の sub-issue とそれを閉じた PR を読みます（検索は使いません）。読めないときは、`epic-acceptance` を通さない側に倒します

詳しくは 「[一緒に出るほかの変更](docs/epic-review.md#一緒に出るほかの変更)」にあります。

### Discord への知らせ

承認を待つ Epic の PR（`review:human`）は、bot が Discord のチャンネルで知らせます。知らせには PR の URL が付きます。

- レビューを頼まれた人（CODEOWNERS の人）に、1 回だけ知らせます（[#706](https://github.com/4rtofl/Gasho.Epic/issues/706)・[#1742](https://github.com/4rtofl/Gasho.Epic/issues/1742)）。頼んでから 10 分ほどのうちに届きます（GitHub Actions が混んでいるときは、1 時間あまりかかることがあります）。Approve のあとに中身が変わって頼み直したときは、もう一度知らせます
- Request changes のあとに PR の中身（sub PR の差分）が変わり、sub PR の必須のチェックがそろうと、Request changes が残っている人にもう一度レビューを頼みます（[#740](https://github.com/4rtofl/Gasho.Epic/issues/740)・[#1049](https://github.com/4rtofl/Gasho.Epic/issues/1049)）。知らせには、そのあとに変わった sub PR が並びます。1 つの Request changes に 1 回です。頼まれたら、直しを確かめ、Approve し直すか、また Request changes します
- 知らせてから 24 時間たっても、その PR にレビュー（Approve・Request changes・コメント）を 1 つも出していないと、「まだレビューされていません。レビューをお願いします」ともう一度知らせます（[#875](https://github.com/4rtofl/Gasho.Epic/issues/875)）。レビューの無いまま 24 時間たつごとに届きます。レビューを出すか、頼まれなくなると止まります
- 今の中身に Approve が付いてから 1 時間たってもマージされないと、@4rna-y に「Approve のあと止まっています」と、止まっている訳（`epic-acceptance` の説明）を知らせます（[#1049](https://github.com/4rtofl/Gasho.Epic/issues/1049)）。止まったままなら 24 時間ごとに届きます。`hold` を付けた PR には送りません

仕組みと、動かすのに要る secret は、「[Discord への知らせ](docs/discord.md)」にあります。

### 画面の変更を確かめる

マージの前に、画面をブラウザーで触る場は用意していません（[#1742](https://github.com/4rtofl/Gasho.Epic/issues/1742)）。レビューする人は、Epic の PR の「スクリーンショット」の節と、「完了の条件と試験」の節で確かめます。

- AI を呼ばずに画面の状態を作るには、Gasho.Daemon のモックのエージェント（`GASHO_MOCK_AGENTS=1`）を使います。入力欄で「/」を打つと、モックのシナリオ（待つあいだ・質問など）を選べます（[#717](https://github.com/4rtofl/Gasho.Epic/issues/717)）。書き方は、4rtofl/Gasho.Daemon の `docs/mock-agents.md` にあります
- Gasho.Senju の変更は、Gasho.Senju の CI が撮った画像の Artifact（`wayland-gnome-shots`・`wayland-kde-shots`・`windows-shots`・`macos-shots`）、sub PR の本文の画像（[#809](https://github.com/4rtofl/Gasho.Epic/issues/809)）、`build.yml` の Artifact `build-linux-x64` を手元のデスクトップで動かすこと（上の「[ビルドと試験](#ビルドと試験)」）で確かめます（[#822](https://github.com/4rtofl/Gasho.Epic/issues/822)）

### Gasho.Epic の PR

Gasho.Epic の sub PR（Gasho.Epic の親につながった Gasho.Epic の sub-issue を閉じる PR）も、ほかのリポジトリの sub PR と同じ決まり（「[sub PR の自動マージ](docs/sub-pr-auto-merge.md)」）で、必須のチェック（`epic-acceptance`・`scripts`）が通ると自動でマージされます（[#866](https://github.com/4rtofl/Gasho.Epic/issues/866)）。ただし、次のどれかを変える PR は対象にせず、人がマージします。理由は、Actions の「Sub PR auto-merge (Gasho.Epic)」の job の summary に「`<ファイル>` を変えるので、人がマージする」と出ます。

- 誰が承認するか：`.github/CODEOWNERS`（GitHub が読むほかの場所の `CODEOWNERS`・`docs/CODEOWNERS` も）
- 自動マージそのものの決まり：`scripts/sub-pr/` の下、それが使う `scripts/lib/` の下とルートの `package.json`・`package-lock.json`、それを呼ぶ workflow（`.github/workflows/sub-pr-auto-merge*.yml`）

変えたファイルが多くて読み切れない PR も、人がマージします。Gasho.Epic の PR には `epic-approved` は付かず、承認の要る Epic の sub PR でも、Epic の PR の承認を待たずに main に入ります。Gasho.Epic の main は、gitlink のほかはリリースに出ないためです（[#896](https://github.com/4rtofl/Gasho.Epic/issues/896)）。判定は Gasho.Epic の main の `scripts/` で動くので、この決まりを書き換える PR にも、その PR の中の書き換えは効きません。

Gasho.Epic の PR も、ほかのリポジトリと同じく、Draft でなく、main と衝突したら、Chusai が解きます（上の「[sub PR](#sub-pr)」）。`epic-approved` が付かないので、承認の要る Epic の sub PR でも、承認を待たずに動きます。bot の `epic/` のブランチの PR は扱いません。bot が作り直すと、Chusai の push が消えるからです。bot は、その PR にラベル `chusai:skip` を付けます（[#905](https://github.com/4rtofl/Gasho.Epic/issues/905)。外しても、bot が次に動いたときに付け直します）。

ほかの PR（sub-issue を閉じない PR）は、bot の `epic/` のブランチのもののほかは、今までどおり、必須のチェックが通ったあと人がマージします。Gasho.Epic の中だけで終わる親には Epic の PR が無い（bot が Draft を閉じる）ので、あとで人がまとめて見る場所はありません。

## リリース

リリースは、Gasho.Epic の main の submodule が指すコミット（gitlink）からだけ出ます（[#232](https://github.com/4rtofl/Gasho.Epic/issues/232)）。

- sub PR が各リポジトリの main に入っても、それだけではリリースに出ません。gitlink を進める Epic の PR がマージされるまで待ちます
- 承認の要る Epic の sub PR は、承認まで main に入りません（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。そのため、ほかの Epic の PR が gitlink をどこまで進めても、承認前の中身はリリースに出ません
- リリースを出すリポジトリ（Gasho.Daemon・Gasho.Hub・Gasho.GPUI・Gasho.Plugins・Gasho.Senju・Gasho.Installer）の `release.yml` は、Cloudflare の Worker（[`infra/release-trigger`](infra/release-trigger)）が 15 分ごとに起動します。gitlink が前のリリースから進んでいれば、gitlink のコミットにタグを打って出します。各リポジトリの main にはコミットを push しません
- Gasho.GPUI・Gasho.Hub は、出すコミットの macOS の確かめが通っているときだけ出ます（[#1549](https://github.com/4rtofl/Gasho.Epic/issues/1549)。「[main で流す macOS の確かめ](#main-で流す-macos-の確かめ)」）
- Gasho.Senju のタグは `senju-v<版>` で、成果物は `gasho-senju-darwin-arm64.zip`（署名して公証した `Gasho Senju.app`）・`gasho-senju-linux-x64.tar.gz`・`gasho-senju-windows-x64.zip` と `manifest.json` です（[4rtofl/Gasho.Senju#5](https://github.com/4rtofl/Gasho.Senju/issues/5)）。版は、ほかのアプリと同じく `versions.json` の系列で決まり、最初のリリースは `<系列>.0` です。Worker は、Gasho.Senju だけをほかと別の Cron で、5 分ずらして起動します（毎時 5・20・35・50 分。[#822](https://github.com/4rtofl/Gasho.Epic/issues/822)）。Worker の App に Gasho.Senju がまだ無く、同じ Cron に置くと、ほかのリリースの起動も止まるためです。Gasho.Senju の main に `release.yml` が入るまでは、起動できないことをログに書くだけにしています（[`infra/release-trigger` の README](infra/release-trigger/README.md#gashosenju-と-gashoinstaller-の-release)）
- Gasho.Installer のタグは `installer-v<版>` で、成果物は `gasho-installer-darwin-arm64.zip`（Gasho.Senju と同じ Developer ID で署名して公証した `Gasho Installer.app`）・`gasho-installer-linux-x64.tar.gz`・`gasho-installer-windows-x64.zip`（署名しない。[#998](https://github.com/4rtofl/Gasho.Epic/issues/998)）と `manifest.json` です（[#1116](https://github.com/4rtofl/Gasho.Epic/issues/1116)）。公開の前に、3 つの OS のランナーで展開して開き、ウィンドウが開くことを確かめます。版の決め方は Gasho.Senju と同じです。Worker は、Gasho.Senju と同じ Cron で起動します。App に Gasho.Installer が入るまでは、その Cron の起動は Gasho.Senju のものも含めて落ちます。Gasho.Installer の main に `release.yml` が入るまでは、起動できないことをログに書くだけにしています
- Gasho Canary の apt・dnf・pacman のリポジトリと Homebrew の tap には、リリースのたびではなく、1 日 1 回まとめて反映します（[#2168](https://github.com/4rtofl/Gasho.Epic/issues/2168)）。同じ Worker が、リリースとは別の Cron で、Gasho.GPUI の `repositories.yml` を日本時間の 4:23 に起動します。最新のリリースを反映するだけで、版は上げません
- 版の上げ方（x.y.z と、x.y を揃える系列）は、「[版](docs/versions.md)」にあります。リリースの細かい動きは、各リポジトリの README の「リリース」の節にあります

### Gasho と Gasho Canary

gasho-hub・gasho-daemon の版は 1 本で、上の流れで出た最新の版が、すべての利用者に届きます。Stable と Canary の違いは、アプリだけに置きます（[#1016](https://github.com/4rtofl/Gasho.Epic/issues/1016)）。

- Gasho.GPUI は、同じコミットから Gasho（Stable）と Gasho Canary の 2 つのアプリを組みます。Gasho Canary は cargo の feature `canary` で組み、Beta 機能はこちらにだけ入ります（「[Beta 機能の流れ](docs/beta.md)」）
- Gasho Canary は、上の流れのまま、Epic の PR のマージで gitlink が進むと `gpui-v<版>` で出ます。Gasho（Stable）は、人が Canary から切り出したときと、急ぎの直しを入れたときだけ、`gpui-stable-v<版>` で出ます（[#1017](https://github.com/4rtofl/Gasho.Epic/issues/1017)）。切り出す間隔は人が決めます。Gasho.Senju と Gasho.Installer は、1 つのアプリのままです
- 切り出し：公開済みの Canary の版を 1 つ選び、Gasho.GPUI の手で動かす workflow（`stable.yml`）に渡します。workflow が、その版のコミットに `stable` ブランチを進め、Stable を出します。`stable` は 1 本だけで、古い Stable は直しません
- 版の記録：出た Stable を確かめたら、`stable.json` の `gpui` にその版を書く PR を Gasho.Epic に出し、人がマージします。この PR がマージされるまで、`https://gasho.4rtofl.org/gpui/stable/latest.json` は前の Stable を返します
- 急ぎの直し：先に main に入れます（ふつうの sub PR と同じ流れ）。そのあと、同じ直しを `stable` へ cherry-pick する PR を Gasho.GPUI に出し、人がマージします。`stable` への PR は、sub PR の自動マージの対象になりません。マージしたら workflow で Stable を出し直し、`stable.json` の `gpui` を新しい版にします
- 手順の細部と版の番号は、「[Gasho と Gasho Canary](docs/release.md#gasho-と-gasho-canary)」にあります
- `stable.json` の `daemon`・`hub`・`web` は、install Worker のためだけに残しています。`daemon`・`hub` は、直した Worker を Cloudflare に入れるまでの Gasho.Hub・Gasho.Daemon の `/<アプリ>/stable/` が読み、`web` は、撤退した gasho-web の配信の Worker の `/web/stable/latest.json` が今も読み、キーが無いとどちらも 502 を返すためです。この Worker は、公開済みの gasho-hub 1.2.0〜1.128.0 が更新のときに `/web/` を読むので、消しません。新しく版を上げる PR は出さず、値は変えません。CI が確かめることは、「[`stable.json`](docs/release.md#stablejson)」にあります

## main のルールセット

10 のリポジトリの main は、ルールセットで次のように守ります。

- PR を通さずに push できません。Approve は必須にしません（レビューは Epic の PR でします）
- 下の必須のチェックが通るまで、マージできません。Gasho.Epic のほかの 9 つのリポジトリは、必須のチェックに `epic-approved` も入れます。承認の要る Epic の sub PR は、その Epic の PR が承認されるまで、人も bot もマージできません（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)。上の「[sub PR](#sub-pr)」）。Gasho.Senju のルールセットは、2026-12-16 に必須のチェックを 4 つ置きました（下の表）。Gasho.Installer のルールセットには、CI の 6 つのチェックを [#1116](https://github.com/4rtofl/Gasho.Epic/issues/1116) で足します（下の表）。Gasho.iOS のルールセット（30044691）は、2026-12-21 から、CI の `fmt`・`web`・`ios`（GitHub Actions）と、出どころを Gasho Triage の App に限った `epic-approved` を求めます（[#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169)）。Gasho.Android のルールセット（30054497）が今求めるのは、出どころを Gasho Triage の App に限った `epic-approved` だけです（[#1766](https://github.com/4rtofl/Gasho.Epic/issues/1766)）。CI の 6 つの job は、まだ入っていません。アプリが main に入ってから、人が足します（下の「[Gasho.Android で人が行うこと](#gashoandroid-で人が行うこと)」）。足すまでは、CI が落ちても、マージは止まりません
- main の削除と強制 push はできません
- マージは squash だけです。merge と rebase は、リポジトリの設定でも切ってあります
- マージしたあと、PR のブランチは自動で消えます。Gasho.Epic だけは、bot が `epic/<n>` を作り直すので、消しません
- Gasho.Epic の main は、push しても Approve を外しません。bot が PR を作り直しても、Approve が外れないようにするためです（[#743](https://github.com/4rtofl/Gasho.Epic/issues/743)）

## 各リポジトリの必須のチェック

main のルールセットが求めるチェックです。手元で確かめるコマンドは、各リポジトリの CONTRIBUTING.md にあります。Gasho.GPUI・Gasho.Hub の macOS の確かめは、PR では流れず、必須でもありません（下の「[main で流す macOS の確かめ](#main-で流す-macos-の確かめ)」）。

| リポジトリ | 必須のチェック | CONTRIBUTING.md |
|---|---|---|
| Gasho.Epic | `epic-acceptance`・`scripts`（`stable.json` を変えない PR でも、`stable.json` を確かめる。Cloudflare の Worker の `infra/release-trigger/`・`infra/github-events/` の試験も。`reuse lint` も。変えるのが submodule の更新と `versions.json` だけの PR では、重い手順を省く。下） | このファイル。手元では `pipx run reuse==6.3.0 lint`、`npm ci` のあと `npm run typecheck`・`npm test`・`GH_TOKEN=$(gh auth token) node scripts/stable/main.ts`。`infra/release-trigger/` と `infra/github-events/` でも `npm ci`・`npm test` |
| Gasho.Daemon | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`darwin-arm64`・`protocol`・`epic-approved` | [Gasho.Daemon](https://github.com/4rtofl/Gasho.Daemon/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint` だけ（`protocol/schema/` を変えたときは `protocol/generate.sh` も）。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Hub | `go`（`reuse lint` も）・`install-worker`・`scripts (linux-x64)`・`native (linux-x64)`・`daemon-e2e (linux-x64)`・`package`・`tarball (linux-x64)`・`install.sh (linux-x64)`・`update (linux-x64)`・`epic-approved` | [Gasho.Hub](https://github.com/4rtofl/Gasho.Hub/blob/main/CONTRIBUTING.md) |
| Gasho.Mobile | `Android のテストとビルド`・`iOS のテストとビルド`・`デスクトップのテスト`（`reuse lint` も）・`epic-approved` | [Gasho.Mobile](https://github.com/4rtofl/Gasho.Mobile/blob/main/CONTRIBUTING.md)。手元では `pipx run reuse==6.3.0 lint` と、機能の画面が色を直に作っていないかの `grep` だけ。`./gradlew` のテストとビルドと `xcodebuild` は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.GPUI | `fmt`（`reuse lint` と、画面の文の訳の検査も。下の「[Gasho.GPUI の画面の文](#gashogpui-の画面の文)」）・`clippy (linux-x64)`・`test (linux-x64)`・`windows-x64`・`epic-approved` | [Gasho.GPUI](https://github.com/4rtofl/Gasho.GPUI/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check`・`pipx run reuse==6.3.0 lint`・`node scripts/check-translations.ts` だけ。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Plugins | `plugins`（`reuse lint` も）・`UI/UX review`・`epic-approved` | [Gasho.Plugins](https://github.com/4rtofl/Gasho.Plugins/blob/main/CONTRIBUTING.md) |
| Gasho.Senju | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`epic-approved`（下の「[Gasho.Senju のあとで足すチェック](#gashosenju-のあとで足すチェック)」） | [Gasho.Senju](https://github.com/4rtofl/Gasho.Senju/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint`（リリースのスクリプトを変えたときは `node --test scripts/*.test.ts` も）だけ。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Installer | `fmt`（`reuse lint` も）・`clippy (linux-x64)`・`test (linux-x64)`・`darwin-arm64`・`windows-x64`・`scripts`・`epic-approved` | [Gasho.Installer](https://github.com/4rtofl/Gasho.Installer/blob/main/CONTRIBUTING.md)。手元では `cargo fmt --all --check` と `pipx run reuse==6.3.0 lint`（リリースのスクリプトを変えたときは `node --test scripts/*.test.ts` も）だけ。clippy と test は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.iOS | `fmt`（`reuse lint` も）・`web`・`ios`・`epic-approved`（出どころは Gasho Triage の App） | [Gasho.iOS](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md)。手元では `pipx run reuse==6.3.0 lint`・`python3 -B -I ci/test_check_events.py`・`node --test web/host.test.mjs`・`node --test ci/workflows.test.mjs`・`node --test ci/light.test.mjs` だけ。Gasho.GPUI のアプリ（wasm32）と Xcode のビルドと試験は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |
| Gasho.Android | `epic-approved`（出どころは Gasho Triage の App）。CI の `fmt`（`reuse lint` も）・`test`・`rust (arm64-v8a)`・`rust (x86_64)`・`apk`・`emulator` は、まだ必須ではない（下の「[Gasho.Android で人が行うこと](#gashoandroid-で人が行うこと)」） | [Gasho.Android](https://github.com/4rtofl/Gasho.Android/blob/main/CONTRIBUTING.md)。手元では `pipx run reuse==6.3.0 lint`・`cargo fmt --all --check`・`node --test ci/gpui-on-main.test.mjs` だけ（あとの 2 つは、アプリが main に入ってから）。Rust と Gradle のビルドと試験は CI に任せる（上の「[ビルドと試験](#ビルドと試験)」） |

Gasho.GPUI と Gasho.Plugins の CI には、依存の向きを確かめる `ael` の job もあります（上の「[AEL](#aelael)」。[#2052](https://github.com/4rtofl/Gasho.Epic/issues/2052)）。PR と main への push で流れますが、必須のチェックではないので、表には入れていません。落ちても PR は止まりません。手元で確かめるコマンドはありません（手元の機械では `ael` を動かしません）。

`reuse lint` は、全てのファイルに著作権とライセンスの表示があるかを、[REUSE](https://reuse.software/) の決まりで確かめます（[#766](https://github.com/4rtofl/Gasho.Epic/issues/766)）。ルールセットを変えずに済むように、表の必須のチェックの job の中で流します。書き方は、下の「[著作権とライセンスの表示](#著作権とライセンスの表示)」と、各リポジトリの CONTRIBUTING.md の同じ名前の節にあります。

`epic-approved` は、CI の job ではなく、sub PR の bot と Epic の bot が PR の head に付けるコミットのステータスです（[#894](https://github.com/4rtofl/Gasho.Epic/issues/894)）。承認の要る Epic の sub PR では、その Epic の PR が承認されるまで pending で、ほかの PR にはすぐ success が付きます（上の「[sub PR](#sub-pr)」）。手元で確かめるコマンドはありません。今のステータスと bot が付けるものは `GH_TOKEN=$(gh auth token) node scripts/sub-pr/main.ts plan 4rtofl/<リポジトリ> <PR の番号>` で見られます。

Gasho.Epic の `scripts` は、PR が変えるものが submodule の指すコミットと `versions.json` だけのとき（Epic の PR）、`reuse lint`・型・試験・`stable.json` の確かめを省き、`versions.json` の中身を見る試験だけを流して成功で終わります（[#1694](https://github.com/4rtofl/Gasho.Epic/issues/1694)）。残りのファイルは、main の CI が確かめたものと同じだからです。見るのはブランチの名前ではなく変えたファイルで、ほかのファイルも変える PR、submodule を足す・消す PR、変えたファイルを決められない PR と、main への push では、すべてを流します。省いたことと理由は、job の Summary に出ます（[`scripts/ci/light.ts`](scripts/ci/light.ts)）。

Gasho.Epic の `epic-acceptance` は、`epic/` のブランチの PR では上の「Epic の PR」の条件で、ほかの PR では CI が終わったあとに bot が success で付けます。

### 製品コードに触れない PR で省くもの

次の 6 つのリポジトリの CI は、main への PR で変えたファイルが、すべてそのリポジトリの一覧に入るとき、重いビルドと試験を省きます（[#2221](https://github.com/4rtofl/Gasho.Epic/issues/2221)）。必須のチェックは同じ名前で付き、成功します。macOS と Windows のランナーは使いません。`reuse lint` や整形などの軽い確かめは、いつもどおり流れます。

どの一覧にもあるのは、根の `README.md`・`CONTRIBUTING.md`・`AGENTS.md`・`CLAUDE.md`、`docs/`、`LICENSES/`、`REUSE.toml`、`.github/ISSUE_TEMPLATE/`、`.github/chusai.json` と、bot を呼ぶ workflow（`chusai.yml`・`sub-pr-auto-merge.yml`）です。ほかはリポジトリごとに違うので、正確には一覧のファイルを見ます。

| リポジトリ | 一覧 | ほかに一覧にあるおもなもの | 省くもの |
|---|---|---|---|
| Gasho.GPUI | [`scripts/skip-heavy.ts`](https://github.com/4rtofl/Gasho.GPUI/blob/main/scripts/skip-heavy.ts) | `infra/`、リリースと macOS の workflow、`.ael/`・`.agents/`・`.claude/` | Linux・Windows・wasm32・Android の clippy とビルドと試験 |
| Gasho.Senju | [`scripts/light.ts`](https://github.com/4rtofl/Gasho.Senju/blob/main/scripts/light.ts) | `infra/` | Linux・Windows・macOS の clippy と試験、`build.yml` のビルドと起動の確かめ |
| Gasho.Daemon | [`scripts/light.ts`](https://github.com/4rtofl/Gasho.Daemon/blob/main/scripts/light.ts) | `infra/install/`、`release.yml` | Linux と macOS の clippy と試験、配布物のビルドとインストールの確かめ |
| Gasho.Installer | [`scripts/ci-light.ts`](https://github.com/4rtofl/Gasho.Installer/blob/main/scripts/ci-light.ts) | `LICENSE`、`assets/readme/` | Linux・Windows・macOS の clippy と試験 |
| Gasho.Mobile | [`tools/ci/skip_heavy.py`](https://github.com/4rtofl/Gasho.Mobile/blob/main/tools/ci/skip_heavy.py) | `assets/readme/` | Gradle と Xcode のビルドと試験 |
| Gasho.iOS | [`ci/light.mjs`](https://github.com/4rtofl/Gasho.iOS/blob/main/ci/light.mjs) | `LICENSE`、`assets/readme/` | Gasho.GPUI のアプリのビルドと Chromium の確かめ、`ios` の中身 |

- 一覧に無いファイルを 1 つでも変えた・足した・消した PR では、すべて流します。名前を変えたファイルは、前と後の両方の名前を見ます
- 変えたファイルを決められないとき、判定が落ちたとき、main への push でも、すべて流します
- ほかの PR に積んだ PR（base が main でない PR）では、判定せずにすべて流します。base を main に変えても CI は流れ直さないので、下の PR との差だけで省くと、下の PR のコードを確かめていない成功が残るためです
- 判定には、PR のものではなく、main の側にあるスクリプトを使います。一覧を変えた PR は、変える前の一覧で判定されます
- 省いたことと理由は、判定した job の Summary に出ます

一覧に足してよいのは、製品のビルドにも、省く試験にも使われないと、コード（`include_str!` などの埋め込み、試験やスクリプトの読み込み、workflow）を検索して確かめたファイルだけです。迷うものは足しません。判定のスクリプトがあるフォルダー（`scripts/`、Gasho.Mobile の `tools/`、Gasho.iOS の `ci/`）と、PR を確かめる workflow（`ci.yml` など）は足しません。

### main で流す macOS の確かめ

Gasho.GPUI・Gasho.Hub の macOS の確かめは、PR では流しません。macOS のランナーが足りず、PR がその空きを待って止まっていたためです（[#1549](https://github.com/4rtofl/Gasho.Epic/issues/1549)）。確かめる中身は PR で流していたときと同じで、それぞれの `macos.yml` が次のときに流します。

- **main への push**：動いているもの（ランナーを待っているものも）は止めません。その後ろで待つのは最新のコミットの 1 つだけで、譲った古い run は取り消されます
- **手で流したとき**：macOS で動きが変わりうる変更（launchd、署名、install.sh、更新、ウィンドウなど）の PR では、マージの前に、ブランチを選んで流します。Draft の PR のブランチでも流せます。結果は必須ではないので、通るまでマージしたくなければ、PR を Draft にしておきます

```sh
gh workflow run macos.yml -R 4rtofl/<Gasho.GPUI か Gasho.Hub> --ref <ブランチ>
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

### sub-issue の知らせの Worker で人が行うこと

各リポジトリの Issue の出来事を Gasho.Epic に知らせる Worker（[`infra/github-events`](infra/github-events)）を動かすために、人が手で行うことです（[#1800](https://github.com/4rtofl/Gasho.Epic/issues/1800)）。手順は [README](infra/github-events/README.md#準備人が行う) にあります。

1. Gasho Triage の App の秘密鍵を新しく作り、webhook の secret と一緒に、Gasho.Epic の main から `infra/github-events` を `npx cf deploy` する（初めてのときは、2 つの secret を `--secrets-file` で渡す）
2. Gasho Triage の App の設定で、webhook を有効にし、宛先を Worker の URL に、secret を同じ値にし、`Issues` を購読する
3. sub-issue が閉じてから 1 分以内に、Gasho.Epic の `Epic` が `repository_dispatch` で動くのを確かめ、run のリンクを [#1801](https://github.com/4rtofl/Gasho.Epic/issues/1801) に書く

sub-issue の出来事を知らせるのは、この Worker です。届かなかった知らせは、10 分ごとの見直しが拾います。

貢献の流れにリポジトリを足すときは、App の Repository access にそのリポジトリを足します。入っていないリポジトリの出来事は、Worker に届きません。

### Gasho.iOS で人が行うこと

Gasho.iOS は、iPhone の Gasho Canary です（bundle ID は `org.Artofl.gasho.canary`）。Gasho.GPUI のアプリ（Gasho Canary）を wasm32 に組み、WKWebView で表示するので、画面はデスクトップと同じです（[#1660](https://github.com/4rtofl/Gasho.Epic/issues/1660)・[#1663](https://github.com/4rtofl/Gasho.Epic/issues/1663)）。

Gasho.GPUI の画面の変更は、Gasho.GPUI の main に入っただけでは、iPhone に出ません。Gasho.iOS は、組み込む Gasho.GPUI のコミットを `gasho-gpui.commit` に固定していて、main を自動では追いかけないためです。Gasho.iOS の PR で `gasho-gpui.commit` を進め、更新したブランチから手動で TestFlight に上げたビルドで確認します。進め方は、[Gasho.iOS の CONTRIBUTING.md の「組み込む Gasho.GPUI」](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md#組み込む-gashogpui)にあります。

Gasho.iOS は、リリースの Worker（`infra/release-trigger`）には載せません。TestFlight へは、Gasho.iOS の workflow（`ci.yml` の `testflight`）が、手動実行で新しいビルドを上げます（最初に上がったのは、2026-12-23 のビルド 194）。Apple の側の準備と、上げ方は、[Gasho.iOS の CONTRIBUTING.md の「TestFlight」](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md#testflight)にあります。

人が手で行うことのうち、まだ残っているのは次のものです（[#1169](https://github.com/4rtofl/Gasho.Epic/issues/1169)・[#1457](https://github.com/4rtofl/Gasho.Epic/issues/1457)・[#1663](https://github.com/4rtofl/Gasho.Epic/issues/1663)）。

- 組織の App の Gasho Epic の Repository access に Gasho.iOS を足す。変えられるのは、組織のオーナーだけです。Gasho.iOS は公開のリポジトリなので、入っていなくても、Epic の bot は今のところ動いています
- TestFlight の内部のテストに上がっているビルドを、iPhone に入れて確かめる。内部のテストのグループには自動で配るので、新しいビルドは、そのまま iPhone の TestFlight に出ます。見ることは、[Gasho.iOS の CONTRIBUTING.md の「iPhone で確かめる」](https://github.com/4rtofl/Gasho.iOS/blob/main/CONTRIBUTING.md#iphone-で確かめる)にあり、結果は [#1663](https://github.com/4rtofl/Gasho.Epic/issues/1663) に書きます

### Gasho.Android で人が行うこと

Gasho.Android は、Android の Gasho Canary です（application ID は `org.Artofl.gasho.canary`）。Gasho.GPUI のアプリ（Gasho Canary）の画面を、gpui-mobile の上でそのまま動かします（[#1765](https://github.com/4rtofl/Gasho.Epic/issues/1765)・[#1768](https://github.com/4rtofl/Gasho.Epic/issues/1768)）。アプリは [4rtofl/Gasho.Android#4](https://github.com/4rtofl/Gasho.Android/pull/4) で入ります。この節の、コミットの固定・APK・CI の job と、Gasho.Android の CONTRIBUTING.md の手順は、それが main に入ってからのものです。

Gasho.GPUI の画面の変更は、Gasho.GPUI の main に入っただけでは、Android に出ません。Gasho.Android は、次の 3 つをコミットで固定していて、main を自動では追いかけないためです。

- Gasho.GPUI：main にあるコミット
- gpui-mobile：[4rtofl/gpui-mobile](https://github.com/4rtofl/gpui-mobile) のブランチ `gasho` のコミット
- gpui の fork（[4rtofl/gpui](https://github.com/4rtofl/gpui)）：固定した Gasho.GPUI の `Cargo.toml` と同じコミット

Gasho.Android の PR で Gasho.GPUI のコミットを進めるときは、gpui の fork のコミットも合わせ、要れば gpui-mobile も進めます。手順は、[Gasho.Android の CONTRIBUTING.md の「固定するコミットを進める」](https://github.com/4rtofl/Gasho.Android/blob/main/CONTRIBUTING.md#固定するコミットを進める)にあります。

Gasho.Android は、リリースの Worker（`infra/release-trigger`）には載せません。APK は debug の署名で、CI の Artifact から端末に入れます。

人が手で行うことのうち、まだ残っているのは次のものです（[#1766](https://github.com/4rtofl/Gasho.Epic/issues/1766)・[#1768](https://github.com/4rtofl/Gasho.Epic/issues/1768)）。

- アプリが main に入ってから、ルールセット（30054497）の必須のチェックに、CI の `fmt`・`test`・`rust (arm64-v8a)`・`rust (x86_64)`・`apk`・`emulator` を足す。先に足すと、その job がまだ無い PR は、マージできなくなります。足すときは、6 つすべてを足します。前の job が落ちて飛ばされた job を、GitHub は通ったものとして数えるためです。足したら、上の「[main のルールセット](#main-のルールセット)」と表も直します
- CI の APK を Android の実機に入れて、日本語の変換と、指での操作を確かめる。エミュレーターの試験では見えないためです。入れ方は、[Gasho.Android の CONTRIBUTING.md の「実機に入れる」](https://github.com/4rtofl/Gasho.Android/blob/main/CONTRIBUTING.md#実機に入れる)にあり、結果は [#1768](https://github.com/4rtofl/Gasho.Epic/issues/1768) に書きます
- 組織の App の Gasho Epic と Chusai（chusai-bot）の Repository access に Gasho.Android が入っているかを確かめ、無ければ足す。変えられるのは、組織のオーナーだけです

Gasho Triage の App と、Actions の secret の `TRIAGE_APP_PRIVATE_KEY` は、もう入っています。

## Gasho.GPUI の画面の文

Gasho.GPUI の画面の文は、言語ごとの訳のファイル（`locales/<言語>/`）に書きます。文を足す・変える PR には、選べるすべての言語の訳を、同じ PR に入れます（[#1309](https://github.com/4rtofl/Gasho.Epic/issues/1309)）。`.rs` のファイルには、新しいものにも前からあるものにも、日本語の文を直接書けません。

- 訳が揃っていないと、必須のチェック `fmt` が落ちます。日本語の文を変えて、ほかの言語の訳を直していないときも落ちます
- 手元では、Gasho.GPUI で `node scripts/check-translations.ts` を流して確かめます。落ちる条件と直し方は、Gasho.GPUI の CONTRIBUTING.md の「[画面の文](https://github.com/4rtofl/Gasho.GPUI/blob/main/CONTRIBUTING.md#画面の文)」にあります
- 訳し方は、Gasho.GPUI のスキル [translate-texts](https://github.com/4rtofl/Gasho.GPUI/blob/main/.agents/skills/translate-texts/SKILL.md) と[用語集](https://github.com/4rtofl/Gasho.GPUI/blob/main/locales/glossary.md)にあります
- Gasho サーバー・gasho-daemon のエラー文とプラグインの画面の文は、まだ訳しません

## 著作権とライセンスの表示

10 のリポジトリは、全てのファイルに、[REUSE](https://reuse.software/) の形で著作権とライセンスを書きます。Gasho.Senju の REUSE は積みの [4rtofl/Gasho.Senju#6](https://github.com/4rtofl/Gasho.Senju/pull/6) で入れ、main に入るのはその PR が入ってからです。Gasho.Epic では CI の `scripts` が `reuse lint` で確かめ、表示の無いファイルがあると落ちます。submodule の中は、それぞれのリポジトリが確かめます。

- ファイルを足したら、先頭に表示を入れます: `pipx run reuse==6.3.0 annotate --copyright 4rtofl --year <今年> --license MPL-2.0 <ファイル>`
- コメントを書けないファイル（JSON・画像・lock ファイルなど）と、作ったまま置くファイル（生成物・テストの fixture）は、`REUSE.toml` に書きます
- 第三者が作ったもの（フォント・音・絵・取り込んだ部品のコード）は、元の著作者とライセンスで書き、そのライセンスの本文を `LICENSES/` に置きます（`pipx run reuse==6.3.0 download <SPDX の ID>`）
- `reuse` は libmagic でファイルの文字コードを読みます。macOS では、先に `brew install libmagic` を入れます

## この決まりを変えるとき

このファイルは、貢献の流れを変える変更と一緒に直します。流れが変わったのにこのファイルが古いままだと、決まりと実際がずれていきます（[#297](https://github.com/4rtofl/Gasho.Epic/issues/297)）。

貢献の流れに入るのは、次のものです。

- Issue のテンプレートとラベル（変更の大きさ）
- ラベル
- Status
- ブランチと PR の書き方
- sub PR の自動マージ
- Epic の PR のレビュー
- リリースと、Gasho・Gasho Canary の分け方
- main のルールセットと必須のチェック
- 試験の妥当性の確かめ（試験レビューと、CI の `ATDD`）
- 各リポジトリの手元で確かめるコマンド

これらを変えるときは、次のようにします。

- 流れを変える Issue では、Gasho.Epic の sub-issue で、このファイルを直します。直す PR は、流れを変える PR と同じ Epic の PR で入れます。sub-issue を立てる人が、流れを変える Issue には、このファイルを直す Gasho.Epic の sub-issue も立てます
- 各リポジトリの必須のチェックや、手元で確かめるコマンドを変えるときは、そのリポジトリの CONTRIBUTING.md と、このファイルの「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」の表も直します
