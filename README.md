<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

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
| `Gasho.Senju` | [4rtofl/Gasho.Senju](https://github.com/4rtofl/Gasho.Senju) | GUI の機械に常駐する gasho-senju（画面を撮り、入力を送る） |
| `Gasho.Installer` | [4rtofl/Gasho.Installer](https://github.com/4rtofl/Gasho.Installer) | GUI のインストーラー |

旧モノレポは [4rtofl/Gasho.Legacy](https://github.com/4rtofl/Gasho.Legacy) に名前を変えました。アーカイブするので入れていません。構成の経緯は [#2](https://github.com/4rtofl/Gasho.Epic/issues/2) にあります。

## 取ってくる

```sh
git clone --recurse-submodules https://github.com/4rtofl/Gasho.Epic.git
```

clone 済みなら、`git submodule update --init` で、このリポジトリが指すコミットに合わせます。

## 貢献する

Issue の立て方、担当の付け方、ブランチと PR の書き方、レビューとマージの流れ、リリースの出方、各リポジトリの必須のチェックは、[CONTRIBUTING.md](CONTRIBUTING.md) にあります。9 つのリポジトリに共通の決まりの元は、そのファイル 1 つです。この README には、構成と、bot の動きと入れ方を書きます。

bot の動き（Issue のラベル、自動マージ、Epic の PR の振り分けと自動レビュー、リリースとチャネルなど）を変えたときは、CONTRIBUTING.md も同じ Epic の中で直します（[この決まりを変えるとき](CONTRIBUTING.md#この決まりを変えるとき)）。

## bot と GitHub App

このリポジトリの bot は、次の GitHub App のトークンで動きます。API の上限（1 時間に 5,000 回）は App のインストールごとに数えるので、呼び出しの多い Epic の bot は App を分けて、ほかの bot を止めないようにしています（#86）。

| bot | ワークフロー | App | secret |
|---|---|---|---|
| Issue のラベル（label・sync） | [`triage.yml`](.github/workflows/triage.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| sub PR の自動マージとステータス `epic-approved`（Commit statuses の権限が要る。#896） | [`sub-pr-auto-merge.yml`](.github/workflows/sub-pr-auto-merge.yml)（各リポジトリが呼ぶ。このリポジトリでは [`sub-pr-auto-merge-epic.yml`](.github/workflows/sub-pr-auto-merge-epic.yml) が呼ぶ） | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| submodule の更新（Epic の bot） | [`epic.yml`](.github/workflows/epic.yml) | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| Beta の判定の Issue | [`beta.yml`](.github/workflows/beta.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| 検証ステージ（ラベル `staging`・ステータス `staging`・URL のコメント・Discord への知らせ。Commit statuses の権限が要る。#965） | [`staging.yml`](.github/workflows/staging.yml) | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` と「[検証ステージ](#検証ステージ)」の鍵 |
| 検証ステージに上げるかの判定（読むだけ。#965） | [`staging-build.yml`](.github/workflows/staging-build.yml) の `plan` | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| Epic の PR とほかの PR のステータス `epic-acceptance`（Commit statuses の権限が要る。#965） | [`epic.yml`](.github/workflows/epic.yml) の `epic`（`STATUS_TOKEN`）と `other-pull-request` | Gasho Triage | `TRIAGE_APP_PRIVATE_KEY` |
| `stable.json` の確かめ（必須のチェック `scripts` の中。リリースとタグを読むだけ。#965） | [`ci.yml`](.github/workflows/ci.yml) の `scripts` | Gasho Epic | `EPIC_APP_PRIVATE_KEY` |
| PR に main を取り込み、衝突を直す（Chusai。`epic/` のブランチの PR は扱わない） | [`chusai.yml`](.github/workflows/chusai.yml)（[4rtofl/Chusai](https://github.com/4rtofl/Chusai) の workflow を呼ぶ。検証のコマンドは [`.github/chusai.json`](.github/chusai.json)） | chusai-bot | `CHUSAI_APP_ID`・`CHUSAI_APP_PRIVATE_KEY`・`CHUSAI_ANTHROPIC_API_KEY`（Org のもの） |

Actions のトークン（`GITHUB_TOKEN`）で GitHub の API を呼ぶ所は、なるべく App のトークンにしています（#965）。`GITHUB_TOKEN` の上限は、このリポジトリの全部のワークフローで分け合い、それを使い切って CI・Staging・Epic の bot が落ちていたためです（#963）。

- ステータスを書く所は、Commit statuses の権限がある Gasho Triage に、読むだけの所は Gasho Epic にして、1 つの App の枠に寄せすぎないようにしています。トークンは、要る権限とリポジトリだけに絞ります
- App のトークンを作れないとき（App の権限が足りない、secret が無い、fork からの PR で secret が渡らない）は、落ちずに warning（題は「トークン」）を出し、`GITHUB_TOKEN` で続けます。job の `permissions` は、その戻り先のためです
- `GITHUB_TOKEN` のままなのは、Staging build の artifact を取る所（`staging.yml` の `download-artifact`。どちらの App にも Actions の権限が無い）と、GitHub Packages からプラグインの SDK を入れる所（`staging-build.yml` の「Gasho.Plugins の依存」。REST の API の呼び出しではなく、PR のコードを動かす job に App の鍵を渡さない）です
- App が書くので、検証ステージのコメントの書き手は `gasho-triage[bot]` になります（戻ったときと #965 の前は `github-actions[bot]`。どちらも bot のコメントとして書き換えます）。App のトークンで付けたラベル `staging` ではワークフローが動くので、Staging build は、bot が付け外しした `staging` では動きません

## Issue のラベル

Issue は、このリポジトリにだけ、テンプレート（「変更の提案」「不具合」）から立てます（[CONTRIBUTING.md](CONTRIBUTING.md#issue)）。テンプレートでは、「変更の大きさ」（Feature・patch・nitpick）と「UI/UX の変更」（あり・なし）を必ず選びます。bot（Gasho Triage。[`.github/workflows/triage.yml`](.github/workflows/triage.yml) の `label`、中身は [`scripts/triage/`](scripts/triage/)）が、その答えを読み、決まった対応でラベルと Issue type を付けます。AI は呼びません（#610・#618。それまでは、`triage` のラベルで Claude が決めていた）。

| 変更の大きさ | `bump:*` | Issue type | `beta` |
| --- | --- | --- | --- |
| Feature | `bump:minor` | Feature | 付ける |
| patch | `bump:patch` | Bug（「不具合」）か Task（「変更の提案」） | 付けない |
| nitpick | `bump:patch` | Task | 付けない |

- UI/UX の変更が「あり」なら `ui-ux` を付け、「なし」に書き換えられたら外す。`ui-ux` は、Epic の PR の Approve の決まり（#611。「[UI/UX の変更がある Epic の PR](#uiux-の変更がある-epic-の-pr)」）と検証ステージ（#614）が読む
- すでにつながった、開いている sub-issue があれば、それにも同じ `bump:*` を付ける
- 動くのは、Issue が立ったとき、本文が直されたとき、Beta の判定の Issue で判定のラベル（`beta:*`）を付け外ししたとき。本文が直されたときは、答えの変わった欄だけを見直す（題やほかの欄の直しでは何もしない）。Issue type は、変更の大きさの答えが変わったときに付け直す
- 人が付けた・外した `bump:*`・`beta`・`ui-ux`（そのラベルの最後の付け外しの actor が人）は、上書きしない
- 答えが読めないとき（本文を手で書き換えて、選択肢の語で始まらない）は、その欄のラベルを付けず、コメントで知らせる。答えは、行の頭の語（`Feature`・`patch`・`nitpick`、`あり`・`なし`）で読む。大きさの語の大文字・小文字は問わない
- bot が起こした事象（bot が立てた Issue、bot のラベルの付け外し）では動かない。bot が付けたラベルで、また動くことは無い
- 人が `bump:*` を付けたら（`sync`）、bot はそれを正とし、bot が付けたほかの `bump:*` を外して、開いている sub-issue のラベルもそれに合わせる
- ラベル `bump:*`・`beta`・`ui-ux` は、無ければ bot が作る
- 書き込まずに確かめるときは、`GH_TOKEN=$(gh auth token) node scripts/triage/main.ts plan <番号>`（その Issue が今立ったとしたら、何をするか）

テンプレートを通らない、bot が立てる Issue には、立てる処理がラベルを付けます。

- 自動レビューの追いかけの Issue：`bump:patch`・Task、`ui-ux` なし（「[自動レビュー](#自動レビュー)」）
- Beta の判定の Issue：立てるときは、作業の大きさが決まらないので付けない。本文の最後に「変更の大きさ」「UI/UX の変更」の欄を置き、判定した人が書き換えると、上と同じに付く（「[Beta 機能の流れ](#beta-機能の流れ)」）

bot は sub-issue を立てません（#461）。sub-issue は、取りかかる人（エージェントも含む）が、変更が要るリポジトリに立てて、この Issue につなぎます。立て方と本文の形は、CONTRIBUTING.md の「[sub-issue を立てる](CONTRIBUTING.md#sub-issue-を立てる)」にあります。

Feature の Issue には `beta` が付きます。その sub-issue には、立てる人が「Beta 機能のフラグで包む（#262）」の節を入れます。次の「[Beta 機能の流れ](#beta-機能の流れ)」を見てください。

## Beta 機能の流れ

機能の追加（Feature）は、Beta 機能として Beta チャネルに出し、コントリビューターが自分の Gasho で使ってから、正規版・プラグイン・改善・廃止を決めます（#263）。利用者の使い方は集めません。判定は、使ったコントリビューターの相談で決めます。Beta の期間と判定の期日は置きません。

1. 起票：「変更の提案」のテンプレートで立てる。Feature なら「仮説」（何がよくなるはずか）と「確かめ方」（どんな場面で使ってみるか）を書く
2. Beta：変更の大きさを Feature と申告した Issue に、bot が `beta` を付ける。sub-issue を立てる人が、各 sub-issue の本文に「Beta 機能のフラグで包む（#262）」の節を入れる。機能は、Gasho.Hub の Beta 機能の一覧（`go/internal/beta/features.json`。形は 4rtofl/Gasho.Hub の `docs/beta-features.md`）に載り、Beta チャネルで On のときだけ動く。Stable では、Beta 機能は常に Off
3. 判定の Issue：`beta` の Issue が Epic の PR のマージで閉じる（Beta チャネルに出る）と、bot（[`beta.yml`](.github/workflows/beta.yml)）が、このリポジトリに「Beta の判定：<元の題>」の Issue を立てる。本文は、元の Issue へのリンク、仮説、確かめ方、#218 の基準の問いのチェックリスト
4. 判定：使って気づいたことを、判定の Issue にコメントする。決められると思ったら、そこで相談して決め、`beta:ga`（正規版）・`beta:plugin`（プラグイン）・`beta:iterate`（改善）・`beta:drop`（廃止）のどれか 1 つを付ける
5. 判定のあとの作業：判定の Issue に作業（フラグの分岐を消す、Gasho.Plugins に移す、コードを消す、直す）を書き足し、本文の最後の「変更の大きさ」「UI/UX の変更」の行を、`Feature`・`patch`・`nitpick` と `あり`・`なし` に書き換える。bot が `bump:*`・Issue type・`ui-ux` を付ける（「[Issue のラベル](#issue-のラベル)」）。作業の sub-issue は、取りかかる人が立てて、判定の Issue につなぐ。Beta 機能の一覧の状態と結果、`judge` も、その作業で変える
6. 改善（`beta:iterate`）なら、bot が判定の Issue に `beta` を付ける（判定のラベルが 1 つだけで、本文の変更の大きさが読めるとき。判定のラベルを付け替えると付け直す）。それが Epic の PR のマージで閉じると、bot がもう一度「Beta の判定：<元の題>（2 周め）」を立てる。何周まで許すかは決めていない

判定の Issue の bot が行うのは、判定の Issue を立てることだけです。判定を決めること、期限を置くこと、知らせを送ることはしません。

- 立てないとき：`beta` の無い Issue、not planned で閉じた Issue、手やほかの PR（Epic の PR でないもの）で閉じた Issue
- 同じ Issue に 2 つ立てない：判定の Issue の本文に、どの Issue で立てたかの印（`<!-- gasho-beta-judged: <番号> -->`）を入れ、閉じた Issue を指す Issue（timeline の cross-reference）にその印があれば立てない
- ラベル `beta`・`beta:*` は、無ければ bot が作る（`beta` は Issue のラベルの bot が付けるとき、`beta:*` は判定の Issue を立てるとき）
- 人が付けた・外した `beta` は、`bump:*` と同じく、bot が上書きしない。本文の変更の大きさが Feature でなくなったときは、bot が付けた `beta` だけを外す
- 取りこぼしたとき（実行が落ちた・止まった）は、Actions の「Beta」を、閉じた Issue の番号を入れて手で動かす（`gh workflow run beta.yml -R 4rtofl/Gasho.Epic -f issue=<番号>`）。条件の確かめと、2 つ立てない防ぎは同じに通る
- 書き込まずに確かめるときは、`GH_TOKEN=$(gh auth token) node scripts/beta/main.ts plan <番号>`

この流れは、#263 が入ったあとに立つ Feature から使います。それより前の Feature と、#261・#262・#263 は対象外です。

判定とは別に、Beta で配った版の組を Stable に格上げするのは、「[Stable を Publish する](#stable-を-publish-する)」の手順です。Stable の利用者には、Beta 機能は届きません。正規版にした機能は、判定のあとの作業（フラグの分岐を消す）が入った版が Stable に格上げされたときに届きます。

## sub PR の自動マージ

レビューは、各リポジトリの PR（sub PR）ではなく、このリポジトリの submodule の更新の PR（`epic/<親の番号>`。下の「bot が更新する」）でまとめてします（#175）。sub PR は、必須のチェックが通ると、人が見ずにマージされます（#180）。中身は [`.github/workflows/sub-pr-auto-merge.yml`](.github/workflows/sub-pr-auto-merge.yml) と `scripts/sub-pr/` で、各リポジトリの `.github/workflows/sub-pr-auto-merge.yml` が、自分の PR でこれを呼びます。このリポジトリ（Gasho.Epic）では [`.github/workflows/sub-pr-auto-merge-epic.yml`](.github/workflows/sub-pr-auto-merge-epic.yml) が、自分の PR（bot の `epic/` のブランチのものを除く）で呼びます（#866）。

- 対象は、同じリポジトリのブランチから既定のブランチ（ルールセットに必須のチェックがあるもの）への、Draft でない PR で、閉じる Issue がすべてそのリポジトリの Issue で、このリポジトリの親につながった sub-issue のものです。`bump:*` は問いません。ただし、承認の要る Epic の sub PR は、その Epic の PR が承認されるまで待ちます（下の「[承認の要る Epic の sub PR](#承認の要る-epic-の-sub-prepic-approved)」）。ほかの PR は、人が見てマージします
- 対象なら、bot（Gasho Triage）が自動マージを有効にします。必須のチェックが通るとマージされ、閉じた sub-issue から、下の submodule の更新に進みます。チェックが落ちればマージされません。チェックがもう通っていれば、すぐにマージします
- 本文の書き換えなどで対象でなくなると、bot は自分が有効にした自動マージを外します。人が有効にした自動マージには触りません
- 既定のブランチのルールセットに必須のチェックが無いと、有効にしたとたんに CI を待たずにマージされるので、対象にしません（#33）
- このリポジトリ（Gasho.Epic）の PR だけは、変えたファイルも見ます（#866）。誰が承認するか（`.github/CODEOWNERS`。GitHub が読むほかの場所の `CODEOWNERS`・`docs/CODEOWNERS` も）と、自動マージそのものの決まり（`scripts/sub-pr/` の下、それが使う `scripts/lib/` の下とルートの `package.json`・`package-lock.json`、`.github/workflows/sub-pr-auto-merge*.yml`）のどれかを変える PR は対象にせず、人がマージします。job の summary に「`<ファイル>` を変えるので、人がマージする」と出ます。変えたファイルが多くて読み切れない PR（1000 を超える）も対象にしません。bot が有効にしたあとで、これらのファイルを触ると、bot は自分が有効にした自動マージを外します。ほかのリポジトリでは、同じ名前のファイルでも外しません
- 判定は、いつも Gasho.Epic の main の `scripts/` で動き、PR のコードは取ってきません。対象かどうかを決めるコードを PR が書き換えても、その PR の判定には効きません
- Claude は呼びません。Approve も必須にしません。ルールセットは 1 つ（PR と必須のチェック）のままで、bot はバイパスしません
- sub PR を止めたいときは、Draft にするか、自動マージを外します（bot は、push や本文の書き換え、Ready for review で動いたときに、また有効にします）
- 手元では `GH_TOKEN=$(gh auth token) node scripts/sub-pr/main.ts plan 4rtofl/<リポジトリ> <PR の番号>` で、対象かどうかと、bot がすることが見られます（何も書き換えません）

### 承認の要る Epic の sub PR（`epic-approved`）

承認の要る Epic の sub PR は、その Epic の PR が承認されるまで、各リポジトリの main に入りません（#894・#896）。main には承認済みのものしか無くなるので、15 分ごとのリリースに承認前の中身が出ません。

- 承認の要る Epic は、Epic の PR が承認を求めるものです：親の Issue が `bump:minor`・`bump:major`（`bump:*` が無いものも）か、`ui-ux` のもの。`ui-ux` でも sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれかにある親は、`bump:*` で決めます（#677・#1065・#1112）。判定は [`scripts/lib/epic-approval.ts`](scripts/lib/epic-approval.ts) の 1 か所にあり、Epic の bot も同じものを使います
- bot（Gasho Triage）は、PR が動くたびに、PR の head にコミットのステータス `epic-approved` を付けます
  - 承認の要る Epic の sub PR（閉じる Issue のどれかの親が、承認の要る Epic のもの）：pending（「Epic の PR #N の承認を待つ」）。必須のチェックが通っても、自動マージを有効にしません。bot が前に有効にした自動マージは外します。新しく pending を付けたとき（Chusai が main を取り込んで head が変わったときなど）は、Gasho.Epic に `sub-issue-changed` を送り、Epic の bot を待たせずに動かします
  - それ以外の PR（承認の要らない Epic の sub PR、sub PR でない PR）：すぐ success（「Epic の PR の承認は要らない」）。自動マージは今までどおりです
  - Gasho.Epic の PR には付けません。Gasho.Epic の main は、gitlink のほかはリリースに出ないためです（#866 の sub PR も関門の対象にしません）
- success にするのは Epic の bot だけです。Epic の PR が今の中身で承認されると、Epic の bot が、その Epic の sub PR の head に success（「Epic の PR #N が承認された」）を付け、sub PR を見直させます（[`scripts/sub-pr/run.ts`](scripts/sub-pr/run.ts) の `approveSubPr`）。base が main の sub PR は、そこで自動マージが有効になります。承認が外れたとき（中身が変わった、Request changes）に pending に戻すのも Epic の bot です（#897）。sub PR の bot は、Epic の bot の success を上書きしません。自分が付けた「承認は要らない」の success だけは、親の `bump:*` が変わって承認が要るようになったとき、pending に戻します
- 積んだ sub PR（同じ Epic の同じリポジトリで、base が前の sub PR のブランチのもの）にも、base によらず同じステータスを付けます。ただ、base が main でないあいだは、自動マージを有効にしません（有効にすると、下の sub PR のブランチへマージされ、sub-issue が閉じないため）。下の sub PR が main に入り、GitHub が base を main に付け替えると（`pull_request` の `edited`）、bot が見直して自動マージを有効にします
- GitHub は、base が既定のブランチでない PR の本文の `Closes #N` を Issue に結び付けません（PR の `closingIssuesReferences` が空になる）。そこで bot は、PR の本文の閉じるキーワードも読み、GitHub が結び付けたものと合わせて、閉じる Issue に数えます（#954。中身は [`scripts/lib/closing.ts`](scripts/lib/closing.ts)）。語は GitHub と同じ close・closes・closed・fix・fixes・fixed・resolve・resolves・resolved（大文字・小文字は問わない）で、同じリポジトリの `#N` と `4rtofl/<同じリポジトリ>#N` を読みます。コードブロックとインラインコードの中は読みません。本文だけが挙げる Issue があるときだけ、その親を読む問い合わせを 1 回足します（base が main の PR は、ふつう GitHub が結び付けるので、足しません）。挙げた番号が PR や、無い番号なら、GitHub と同じく数えません。どちらか一方でも承認の要る Epic の sub-issue を挙げれば、pending にします
- ステータスを書くには、Gasho Triage の App に Commit statuses（Read and write）の権限が要ります。ワークフローは、その権限だけのトークンを別に作り、作れないときも止まりません。権限が無いあいだは、`epic-approved` を付けず、承認の要らない PR は今までどおり自動でマージし、承認の要る Epic の sub PR は自動マージを有効にしません（job の summary に「付けられない」と出ます）
- 各リポジトリのルールセットが `epic-approved` を必須のチェックにすると（#894 の 3〜8 つめの作業）、人のマージも承認まで止まります。必須にする前に、開いている PR に付け直します（下）

ルールセットに足すときや、権限を足したあとで、開いている PR に一度に付け直すには、各リポジトリのワークフローを PR ごとに手で動かします。判定と付け方は、PR が動いたときと同じです。

```sh
repo=4rtofl/Gasho.Hub   # 付け直すリポジトリ
for n in $(gh pr list -R "$repo" --state open --json number -q '.[].number'); do
  gh workflow run sub-pr-auto-merge.yml -R "$repo" -f pr="$n"
done
```

`plan` では、`epic-approved` の判定（`gate`）と、今のステータスと、付けるもの（`status`）も見られます。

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

2. secret の `TRIAGE_APP_PRIVATE_KEY`（Gasho Triage の秘密鍵。入っている）
3. リポジトリの設定の「Allow auto-merge」
4. 既定のブランチのルールセット（PR と必須のチェック。必須のチェックに `epic-approved` も入れる。#894）

前は、閉じる Issue がすべて `bump:patch` の PR だけを、Claude がレビューしてから自動マージしていました（#6 の作業 7 の patch review）。#180 で、すべてのリポジトリがこのやり方に切り替え、patch review は消しました。

## 版

どのリポジトリも、版は x.y.z です。x は大型の変更（言語・フレームワークの刷新など）、y は機能の追加、z は軽微な修正で上げます。y が上がれば z を 0 に、x が上がれば y と z を 0 に戻します（#6）。

- アプリ（gasho-daemon・gasho-hub・gasho-web・Mobile・GPUI・gasho-senju・gasho-installer）は、x.y を揃えます。揃える x.y（系列）は、このリポジトリの [`versions.json`](versions.json) にあります。`series` が系列で、`issue` はその系列にした Issue です
- 各リポジトリの `scripts/release.ts` は、リリースのたびに `https://raw.githubusercontent.com/4rtofl/Gasho.Epic/main/versions.json` を読みます
  - 系列が、最後のリリースの x.y より新しければ、`<系列>.0` を出します。そのリポジトリに変更が無くても出します
  - 同じなら、変更があるときだけ z を上げます。`enhancement` のラベルで y は上げません
  - 古いとき、読めないときは、リリースを止めます
- z は揃えません。各リポジトリが自分の修正ごとに上げます
- Mobile・GPUI・gasho-senju・gasho-installer は、最初のリリースから系列に合わせます（最初のリリースは `<系列>.0`）
- 揃えないもの：Gasho.Plugins の各プラグインと plugin-sdk（Gasho.Web の `plugin-sdk-v*`）。それぞれの版で数えます。上げ方の決まりは同じです

### 系列を上げる

系列は手で書き換えません。`bump:minor`・`bump:major` の親の Issue の submodule の更新の PR（下の「bot が更新する」）に、bot が系列を上げる変更を入れます。

- `bump:minor` は y を上げ、`bump:major` は x を上げて y を 0 にします。`bump:patch` では上げません
- 系列が上がるのは、その PR が main に入ったとき、つまり sub-issue の作業がすべて各リポジトリの main に入ったあとです
- 上げるのは、今の系列がもう出たとき（gasho-daemon・gasho-hub・gasho-web のどれかが `<系列>.0` を出したとき）だけです。GPUI・gasho-senju・gasho-installer の `<系列>.0` は数えません（`scripts/epic/plan.ts` の `APP_RELEASES`）。gasho-senju は、最初のリリースで、ほかより先に `<系列>.0` を出すことがあり、数えると gasho-daemon などが `<系列>.0` を出す前に系列が上がって、その版が飛ぶためです（#822）。まだ出ていなければ、その親の作業も今の系列に入るので、`bump:minor` では上げません。`bump:major` は、今の系列が x.0 なら上げず、それ以外なら x を上げます。リリースの前に `bump:minor` の Issue がいくつ入っても、y は 1 つしか上がらず、出ない版はできません
- 最初の系列は 1.3 です（#14）

## submodule の更新

submodule は、追加したときや最後に更新したときのコミットを指したままです。各リポジトリの最新に追いつかせ続けることはしません。このリポジトリの submodule が指すのは、「この組み合わせで揃っている」と確かめたコミットです。

### bot が更新する

このリポジトリの親の Issue は、bot（[`.github/workflows/epic.yml`](.github/workflows/epic.yml)）が、ブランチ `epic/<親の番号>` の PR で submodule を更新します。レビューは、この PR でまとめてします（#175・#180）。

- 親の Issue が立つと（テンプレートで立てて、本文で変更の大きさを申告したものは、sub-issue がまだ無くても）、bot が `epic/<親の番号>` に空のコミットを置き、Draft の PR を開きます。PR には `Closes #<親の番号>` と、sub-issue ごとのチェックリストが付きます
- PR を開くのは、sub-issue が 1 つでもほかのリポジトリにある親と、テンプレートの「変更の大きさ」を申告して sub-issue を待つ親です（古いテンプレートの「変更の大きさの見立て」は数えない。bot が立てた Issue は、sub-issue がつながってから開く）。`[EpicGames]` の親（sub-issue がこのリポジトリの親）には開きません。sub-issue がすべてこのリポジトリの中になった親と、not planned で閉じた親の Draft の PR は、bot が閉じます。bot が自分で閉じた Draft は、ほかのリポジトリの sub-issue がつながるなどしてまた PR を開く親になると、bot が開き直します（開き直せないとき、たとえばブランチが消えていれば、新しい PR を開きます。[#816](https://github.com/4rtofl/Gasho.Epic/issues/816)）。誰が閉じたかは、PR を Issue として読んだ `closed_by` が、PR を開いた bot 自身かどうかで見ます。人が閉じた bot の PR（と、誰が閉じたかわからないもの）は、bot は開き直さず、新しい PR も開きません（要るなら、人が開き直します）。bot の PR でない（本文に bot の印の無い）閉じた PR は数えず、bot は自分の PR を開きます（#68）
- sub-issue が立った・閉じた（PR が main に入って閉じたときも）・開き直したときは、そのリポジトリの `epic-notify.yml` が、このリポジトリに知らせます
- bot は、`epic/<親の番号>` に、submodule をその PR のマージのコミットに進めるコミットを置きます。同じリポジトリに sub-issue が 2 つ以上あれば、最後に入ったコミットを指します。承認の要る Epic では、承認までは、マージ前の sub PR の head を指します（下の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」）
- bot は、sub PR の Assignee を、Epic の PR の Assignee に足します（[#1029](https://github.com/4rtofl/Gasho.Epic/issues/1029)。`scripts/epic/main.ts` の `assignSubPullPeople`）。足すのは、main に入った sub PR と、承認の要る Epic では、PR が指すマージ前の sub PR（Draft を除く）の Assignee です。動くたびに読み直し、まだ入っていない人だけを足します。外すことはしないので、人が付けた Assignee は残ります。Epic の PR の Assignee は、`ui-ux` の Approve から除く人（親の Issue の Assignee。#887）には入りません
- PR のステータス `epic-acceptance` は、数に入る sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります。not planned で閉じた sub-issue は数えません。main のルールセットが `epic-acceptance` を求めるので、通るまでマージできません。`epic/` 以外のブランチの PR には、CI が終わったあとに、bot が `epic-acceptance` を success で付けます
- bot は、どの親でも、sub PR の本文の「完了の条件と試験」を、閉じる sub-issue の「完了の条件」と比べます（#1105・#1107）。足りない sub PR があるあいだは `epic-acceptance` を通さず、そろったら Epic の PR の本文に、sub PR ごとの条件と試験の対応を並べます（下の「[sub PR の完了の条件と試験](#sub-pr-の完了の条件と試験)」）
- sub-issue は、各リポジトリの PR に `Closes 4rtofl/Gasho.Hub#1` のように書いて閉じます。main に入った PR なしで閉じた sub-issue（手で閉じた・main に直接 push したコミットで閉じた・duplicate で閉じた）があると、`epic-acceptance` は通りません。やめた作業は not planned で閉じます
- sub-issue がすべて main に入ると（承認の要る Epic では、sub-issue のすべてに、必須のチェックが通った sub PR がそろうと）、bot が Draft を外します。親の Issue に `ui-ux`（UI/UX の変更がある）があれば、`bump:*` によらず、親の Issue に Assign された人（Assign が無ければ起票者）以外の Org の人 1 人の Approve を待ちます（下の「UI/UX の変更がある Epic の PR」。sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれかにある親は外しています。#677・#1065・#1112）。無ければ、親の `bump:*` で分かれます
  - `bump:patch`：必須のチェック（`scripts` と `epic-acceptance`）が通ると、人が見ずにマージされます
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：bot が、決まった規則で `review:auto`（自動レビュー）か `review:human`（人のレビュー）に振り分けます（下の「Epic の PR のレビューの振り分け」）
    - `review:human`：bot が [`.github/CODEOWNERS`](.github/CODEOWNERS) の人にレビューを依頼します。`epic-acceptance` は、今の中身に CODEOWNERS の人の Approve が付くまで通りません。Approve が付くとマージされます。main が進んで bot がコミットを作り直しても、中身（sub PR ごとの差分の組。#897 より前は、main に入った sub PR と、それぞれのマージのコミットの組）が同じなら、前の Approve を数えます。中身が変わったら、Approve し直します（#745）。Changes requested を付けると、その人が Approve し直すまで通りません
    - `review:auto`：bot が Claude で軽くレビューし、approve なら `epic-acceptance` が通ってマージされます。ただし、自動の側を有効にするまでは（試しに並べて走らせる間は）、`review:human` と同じく CODEOWNERS の Approve を待ちます
  - どの場合も、承認前のまま main に入り、そのあと revert した sub PR を、その revert なしで一緒に運ぶあいだは、承認があっても、`bump:patch` でも、`epic-acceptance` は通りません（#899。下の「一緒に出るほかの変更」）。ほかの Epic の sub PR を運ぶことでは待ちません
- `ui-ux` の無い PR のレビューの依頼は、人のレビューが要るとき（`review:human`、自動レビューが人に回したとき、自動の側を有効にするまでの `review:auto`）だけ、bot が出します（`scripts/epic/lane.ts` の `asksOwners`）。自動の側が有効な `review:auto` と、`bump:patch` では、依頼は届きません
- GitHub は、`.github/CODEOWNERS` があると、Draft が外れた PR で、変わったファイルの owner に自動でレビューを依頼します（PR を出した本人には依頼しません）。Epic の PR は bot が出すので、そのままでは `review:auto` でも `*` の行の人に依頼が届きます。そこで CODEOWNERS では、Epic の PR が変えるファイル（8 つの submodule の gitlink と `versions.json`）に owner を置かない行を、`*` の行より後ろに置いています（#301）。GitHub は最後に当てはまった行を使い、owner の無いファイルには依頼を出しません。bot が読むのは `*`・`/*`・`**` の行だけ（`scripts/epic/plan.ts` の `parseCodeowners`）なので、依頼先と承認する人は変わりません。Epic の PR が変えるファイルが増えたら、この行も足します
- 自動マージは、Draft を外したあと、bot が Gasho Epic の App で有効にします（squash。切れていれば、動くたびに有効にし直します。#81）。チェックがもう通っていれば、すぐにマージします。人が自動マージを有効にしてあれば、そのままにします。この bot が、人が見ずにマージするのは、bot が作った `epic/` のブランチの PR だけです。Gasho.Epic の sub PR は、上の「sub PR の自動マージ」でマージされます（#866）。ほかの PR は、今までどおり人がマージします
- 止めたいときは、PR に `hold` のラベルを付けます。bot は Draft を外さず、自動マージを有効にせず、有効になっていれば外します。外すと、bot が次に動いたときに（すぐに動きます）、Draft を外し、自動マージを有効にし直します。Draft に戻す・自動マージを外すだけでは、次に bot が動くと元に戻ります。やめるときは、PR を閉じます（bot は開き直しません）
- `epic/<親の番号>` のブランチは bot が作り直すので、手で push しません
- bot は、PR にラベル `chusai:skip` を付けます（#905）。Chusai（[`chusai.yml`](.github/workflows/chusai.yml)）が main を取り込んで push しても、bot が次に作り直すと消えるので、Chusai はこのラベルの PR を扱いません。PR を開いた直後に付け、外されていれば、bot が動くたびに付け直します。`epic/` のブランチの PR のイベント（開いた・push した など）では、`chusai.yml` の job は動きません
- bot は、API の上限（1 時間に 5,000 回）に当たらないよう、動いたきっかけに関わる親だけを作り直します（#91）。親の Issue が変わったときはその親（と、それがつながる親）、sub-issue の知らせではその sub-issue の親、`epic/<n>` の PR の CI が終わったとき・レビューが付いたとき・`hold` を付け外ししたときは親 n、main が進んだときは PR が開いている親です。すべての親を作り直すのは、10 分ごとの見直しと、手で動かしたときだけです
- GitHub には、sub-issue を親につないだとき・外したときに動くきっかけがありません。Issue を親につないだとき（取りかかる人が sub-issue を立ててつないだときも）は、bot が 10 分ごとにすべての親を見直して拾います（Cloudflare の Worker が、10 分ごとに「Epic」を起動します。[`infra/release-trigger`](infra/release-trigger)）。すぐにやり直すなら、Actions の「Epic」を手で動かします（Issue の番号を入れればその親だけ、空ならすべての親）
- bot は、使った API の回数と残りの回数を、実行のログと Summary に出します。API の上限に当たったときは、その時点で作り直しを止め、終えなかった親を出して成功で終えます。残りは、次の 10 分ごとの見直しが作り直します

### 承認の要る Epic の PR（マージ前の sub PR）

承認の要る Epic（上の「[承認の要る Epic の sub PR](#承認の要る-epic-の-sub-prepic-approved)」。`bump:minor`・`bump:major`・`bump:*` の無いもの、`ui-ux` のもの）の sub PR は、Epic の PR が承認されるまで各リポジトリの main に入りません（#894）。そのため、Epic の PR は、マージ前の sub PR を指して検証・レビューし、承認のあとに sub PR を main に入れてからマージします（#897。中身は [`scripts/epic/premerge.ts`](scripts/epic/premerge.ts)）。

1. **作業中**：submodule は、各リポジトリのマージ前の sub PR の head を指します。同じ Epic の同じリポジトリに sub PR が 2 つ以上あるときは積みます（後の sub PR の base を前の sub PR のブランチにする）。submodule は、いちばん上の sub PR の head を指します。積まずに base が main の sub PR が 2 つ以上あるときは、本文の受け入れの条件に「積んでください」と出して待ちます。Draft の sub PR は指しません
   - 積んだ上の sub PR は、GitHub が sub-issue に結び付けないので（上の「承認の要る Epic の sub PR」）、bot は、sub-issue を参照する PR（timeline の `CROSS_REFERENCED_EVENT`。sub-issue を読む問い合わせで、新しい順に 50 件まで）から探します。GitHub が結び付けていない、同じリポジトリの開いている PR（bot の `epic/<n>` は除く）があるときだけ、その本文を 1 回の問い合わせで読み、閉じるキーワードで sub-issue を挙げていれば、その sub-issue の sub PR に数えます（#954）。参照が 50 件より多い sub-issue は、積んだ sub PR を読み切れないので、そろっていないとして待ちます
2. **そろった**：数に入る sub-issue のすべてが、main に入ったか、マージ前の sub PR が「そろった」（Draft でない・積みが正しい・そのリポジトリの main のルールセットが求めるチェックが `epic-approved` のほかすべて通った・Chusai が人の判断を求めていない）になると、bot が Draft を外し、今までどおりレビューに進みます（`review:ui-ux`、振り分け、`review:auto`）。振り分けと自動レビューは、マージ前の sub PR の差分を読みます。検証ステージも、Draft が外れると、submodule が指すマージ前の sub PR の head から作られます。待っている sub-issue には、本文のチェックリストに、何を待っているか（sub PR が無い、Draft、チェック待ち、積んでいない、Chusai が人の判断を求めている、参照が多くて読み切れない）が出ます
3. **承認された**：今の中身に Approve が付き（`review:auto` の自動レビューの approve も）、スクリーンショットの関門も通ると（`hold` が無いとき）、bot が Gasho Triage の App のトークンで、sub PR の head の `epic-approved` を success にし、sub PR を見直させます（`scripts/sub-pr/run.ts` の `approveSubPr`）。sub PR は自動マージで、各リポジトリの main に、積みの下から順に入ります。`epic-acceptance` は「承認済み。sub PR を main に入れるのを待つ（残り：…）」で pending のままです
4. **すべて main に入った**：sub-issue がすべて、main に入った PR で閉じると、bot が submodule を main のマージのコミットに進めます。中身が同じなので Approve を数え、`epic-acceptance` が通って、自動マージでマージされます

- 中身のキーは、sub PR ごとの差分の、ファイルごとの名前と状態、足した行と消した行の集まりです（文脈の行と行番号は入れない。[`scripts/epic/content.ts`](scripts/epic/content.ts) の `diffKey`）。マージ前は sub PR のファイルの差分から、マージ後は squash のマージのコミットの差分から作ります。Chusai が衝突せずに main を取り込んだだけなら、また sub PR が main に入っても、キーは変わらず、Approve をそのまま数えます。衝突を解いて足した行・消した行が変わると、キーが変わり、Approve し直します。読んだ差分のキーは本文（隠しコメント `gasho-epic-diffs`）に残し、sub PR の head かマージのコミットが変わったものだけ読み直します。#897 より前の Epic の PR の Approve（main に入った sub PR とマージのコミットのキー）は、開いている sub PR が無いあいだは、今までどおり数えます
- submodule がマージ前の sub PR の head を指すあいだは、ほかの関門の結果がどうでも、`epic-acceptance` は通りません。main に無いコミットを指す gitlink が main に入らないためです
- 承認が外れたとき（中身が変わった、Request changes、`hold` を付けた）は、bot が、開いている sub PR の head の `epic-approved` を pending に戻します。sub PR の bot が付けた「承認は要らない」の success が残っていたときも、pending に戻します
- Chusai が main を取り込むと sub PR の head が変わり、sub PR の bot が pending を付けて Epic の bot を動かします。bot は submodule を新しい head に向け直し、中身が同じなら、承認済みの sub PR に、また success を付けます
- sub PR の head が、main の gitlink が指すコミットを含まない（sub PR を作ったあとに、ほかの Epic で gitlink が進んだ）ときも、submodule はその head を指し、本文にそう出します。マージのときは、両方を含む main のマージのコミットに進めます
- sub PR を main に入れるトークン（`SUB_PR_TOKEN`。Gasho Triage の App の Commit statuses・Contents・Pull requests の書き込み）が作れないとき、また App に権限が無くて書き込みが 403 などで断られたときは、bot は sub PR を main に入れず、承認済みの Epic の PR の本文（「マージ」の節）と `epic-acceptance` に、どの sub PR の何を待っているかを出して待ちます。直ると、次に動いたとき（10 分ごとの見直しでも）に続けます
- 承認の要らない Epic（`bump:patch` で `ui-ux` の無いもの、sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれかにある `bump:patch`）は、今までどおり、sub PR が main に入ってから進めます
- 新しい形の Epic の sub PR は、承認まで main に入らないので、後続の Epic の PR は、運ぶもので待ちません（運ぶものの待ちと、code owner のラベルで先に出す形は、#899 で消しました）。新しい形の前に承認前のまま main に入った sub PR は revert して出し直し、revert なしでそれを運ぶ Epic の PR だけを止めます（下の「一緒に出るほかの変更」）。運ぶものを数えるときも、自分の開いている sub PR のコミット（Chusai の取り込みのマージのコミットも）は数えません
- 手元では `GH_TOKEN=$(gh auth token) node scripts/epic/main.ts plan <親の番号>` で、指すコミット・そろい方・付ける `epic-approved`（`would set epic-approved of …`）が見られます（何も書き換えません）

### UI/UX の変更がある Epic の PR

親の Issue にラベル `ui-ux`（UI/UX の変更がある。Issue のテンプレートの申告で bot が付ける。「[Issue のラベル](#issue-のラベル)」）がある Epic の PR は、レビューの振り分け（`review:auto`・`review:human`）をせず、親の Issue に Assign された人（Assign が無ければ起票者）以外の Org の人 1 人の Approve でマージします（#611・#619・#711・#887。中身は [`scripts/epic/pair.ts`](scripts/epic/pair.ts)）。UI/UX の変わる PR を、マージの前に人が触って確かめるためです。

- `bump:*` によりません。`bump:patch` でも Approve を待ちます
- sub-issue がすべて main に入ると（承認の要る Epic では、sub-issue のすべてに、そろったマージ前の sub PR があると。上の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」。bot が Draft を外すとき）、bot が PR にラベル `review:ui-ux` を付け（無ければ作ります。`review:auto`・`review:human` が付いていれば外します）、PR の本文に節「レビュー（UI/UX の変更）」を出します
- 待つ人数は、`scripts/epic/pair.ts` の `NEEDED` です（#711 で 2 から 1 にしました）。ラベルの名前と節の見出しには人数を入れないので、人数を変えても変わりません
- ラベルは、#711 までは `review:two-approvals` でした。bot は、`review:ui-ux` がまだ無く `review:two-approvals` があると、作る代わりに `review:two-approvals` の名前を `review:ui-ux` に変えます（色はそのまま、説明は今の人数に）。名前を変えると、付いている PR がすべて一度に変わるので、検証ステージ（Discord の知らせ）は古い名前の PR を見落としません。両方が付いた PR からは、bot が次に見直したときに `review:two-approvals` を外します。検証ステージは、古い名前も `review:ui-ux` と同じに読みます
- bot は、レビューから除く人を決めます（#887）。親の Issue に Assign された人です（bot は除きません）。Assign が無ければ、親の Issue を立てた人（起票者）です。起票者が bot なら、誰も除きません。除くと Org の人が誰も残らない（全員が Assign されている）ときも、誰も除きません
- bot は、除いた残りの Org の人からランダムに 1 人を選び、その人にだけレビューを依頼します（#887）。今の中身にその人がもうレビューしていれば、依頼し直しません
  - 選んだ人は、PR の本文の隠しコメント（下の `gasho-epic-two-approvals` の `reviewer`）に書きます。10 分ごとの見直しや head の更新では選び直さず、同じ人に依頼します。sub-issue が足されて、sub-issue がそろった状態でなくなっても、本文に残します
  - 選び直すのは、選んだ人が除く人になった（Assign された）ときと、Org の人でなくなったときだけです
  - 選んだとき（はじめて選ぶときと選び直すとき）は、ほかの Org の人に出ているレビューの依頼を取り消します。#887 より前に 2 人に依頼した PR では、依頼済みの人から選びます。選んだあとに人が出した依頼は取り消しません
- `epic-acceptance` は、除いた人以外の Org の人のうち 1 人の Approve が、今の中身に付くと通ります。依頼した人でなくても数えます。自動マージは有効にしておくので、通るとマージされます
  - 除いた人の Approve は数えません（Epic の PR を開くのは bot なので、GitHub はその人の Approve を止めません。bot が数えません）。誰も除かないときは、Org の人の誰の Approve も数えます
  - main が進んで bot がコミットを作り直しても、中身（sub PR ごとの差分の組。#897 より前は、main に入った sub PR と、それぞれのマージのコミットの組）が同じなら、前のコミットへの Approve を数えます。Chusai が衝突せずに main を取り込んだだけなら中身は変わらず、衝突を解いて差分が変わると変わります。中身が変わったら、Approve し直します（#745）
  - Changes requested を付けた Org の人がいると（除いた人も含みます）、その人が Approve し直すまで通りません
- Org の人は、Org 4rtofl のメンバー（`orgs/4rtofl/members` の全ページ）から bot を除いた人です（#644）。Gasho Epic の App に Organization permissions の Members（Read-only）があれば、メンバーであることを公開していない人も入ります。レビューの `author_association` は使いません（Org の非公開メンバーは、見る側によって `MEMBER` と出ないことがあるため）。依頼先も、数える人も、この 1 つの集合から決めます
  - App にまだ Members の権限が無く、Members の読み取りだけのトークン（`epic.yml` の `MEMBERS_TOKEN`）を作れなかったときと、メンバーの一覧を読めない（403・404）ときは、前の読み方に戻ります：Gasho.Epic の collaborators（`affiliation=all`）から、outside collaborators（`affiliation=outside`）と bot を除いた人です。この一覧には、公開していないメンバーが出ないことがあります（#630）。bot は動きを止めず、ログと workflow の notice で「Members の読み取りが無いので、公開していないメンバーを数えられない」と知らせます。Members の権限の無いトークンでは、メンバーの一覧を読みません（公開しているメンバーだけが 200 で返り、取りこぼしに気づけないため）。ほかの失敗（API の上限・5xx・ネットワーク）は、bot のほかの読み取りと同じく、戻さずに扱います（上限なら止めて次の補いに任せ、ほかは実行を落とす）
- Approve がそろったかは、ほかの処理から読めます。PR の本文の隠しコメント `<!-- gasho-epic-two-approvals {"head":…,"approved":…,"by":[…],"reviewer":…} -->`（`scripts/epic/pair.ts` の `parsePairState`。`head` が PR の今の head と同じときだけ当てにします。`reviewer` は bot がレビューを依頼する人で、#887 より前の本文には無く、sub-issue がすべて main に入る前にも無いことがあります）と、`epic.yml` の job `epic` の出力 `approved`（その実行で Approve がそろった PR の `[{pr, parent, head, by}]`）です。検証ステージの破棄（#614）が読みます。隠しコメントの名前と出力の名前は、2 人を待っていたころのままにしています（#711）
- 親の Issue に `ui-ux` を付け外しすると、bot がすぐにその親を作り直します。外すと、`review:ui-ux` も外れ、`bump:*` の今までの流れに戻ります（出したレビューの依頼は、PR に残ります）

#### UI/UX のレビューから外しているリポジトリ

sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれか（またはそのいくつか）にある親は、`ui-ux` があっても、`review:ui-ux` の Approve を待ちません。どれも変更が検証ステージに上がらず、レビューする人が触って確かめる場が無いためです。

- Gasho.GPUI：一時的な扱いです（#677）
- Gasho.Installer：ずっとの扱いです（#1065）。インストーラーの画面は、インストールする機械の上で動き、検証ステージで触れません
- Gasho.Senju：ずっとの扱いです（#1112）。Senju の画面（Windows の通知領域・macOS のメニューバー・Linux の印など）は、Senju を入れた機械の上で動き、検証ステージで触れません

- Epic の PR は、`ui-ux` の無い PR と同じに、親の `bump:*` で進みます。`bump:patch` は、必須のチェックが通ると人が見ずにマージされ、`bump:minor`・`bump:major` は、下の「Epic の PR のレビューの振り分け」に入ります。PR の本文の「マージ」に、Approve を待たない理由を、外したリポジトリごとに出します（一時的な扱いか、ずっとの扱いか。`scripts/epic/pair.ts` の `pairExemptNote`）
- 外すのは、sub-issue が 1 つ以上あり、開いているものも閉じたものも、すべて一覧のリポジトリにあるときだけです。ほかのリポジトリの sub-issue が 1 つでもあれば（not planned で閉じたものも）、`review:ui-ux` の Approve を待ちます。sub-issue をすべて読めなかったときも外しません
- もう付いている `review:ui-ux`（と古い `review:two-approvals`）は、bot が次に見直したときに外します。出したレビューの依頼は取り下げないので、PR に残ります
- 検証ステージの対象と、ラベル `ui-ux` の付け方は変わりません
- 外すリポジトリの一覧は、[`scripts/lib/epic-approval.ts`](scripts/lib/epic-approval.ts) の `PAIR_EXEMPTIONS` です（一時的か、と元の Issue も書きます。名前だけの一覧は `PAIR_EXEMPT_REPOS`）。Gasho.GPUI を元に戻すには、その行を消します。開いている PR も、bot が次に見直したときに `review:ui-ux` の Approve を待つ形に戻ります。あわせて、この節と、CONTRIBUTING.md の「流れ」の図・「変更の大きさと UI/UX の変更」・「Epic の PR」を直します

#### sub PR のスクリーンショット

親の Issue に `ui-ux` がある Epic の PR は、sub PR の本文のスクリーンショットをそろえてから通します（#809・#811。中身は [`scripts/epic/shots.ts`](scripts/epic/shots.ts)）。どの画面がどう変わったかを、レビューする人が PR を開いてすぐに見られるようにするためです。検証ステージに上がらない Gasho.GPUI・Gasho.Mobile の画面も、これで見られます。

- 対象は、`ui-ux` のある親のすべての Epic の PR です。上の、sub-issue がすべて Gasho.GPUI・Gasho.Installer・Gasho.Senju のどれかにある親（`review:ui-ux` の Approve を待たない親）も入ります。`ui-ux` の無い親は、今までと変わりません
- 画面を変えた sub PR は、本文に画像（`![説明](URL)` か `<img ...>`）を貼ります。画面を変えない sub PR は、本文に `画面の変更：なし` の行を書きます（`画面の変更: なし`・`- 画面の変更：なし`・`` `画面の変更：なし` `` のような書き方も読みます）。コードブロック・`` ` `` の中・HTML のコメントの中は読みません
- bot が読むのは、sub-issue を閉じて main に入った sub PR と、承認の要る Epic（上の「[承認の要る Epic の PR](#承認の要る-epic-の-prマージ前の-sub-pr)」）のマージ前の sub PR です（#897）。not planned で閉じた sub-issue と、この決まりが main に入る前に main に入った sub PR は数えません。決まりが入った時刻は、`scripts/epic/shots.ts` が入った main のいちばん古いコミット（`SHOTS_FILE` を変えた直近 100 件のうち）の日時で、bot が 1 回の実行で 1 度だけ読みます。それより前にマージされた sub PR は、節に「数えない sub PR」として名前だけ出ます
- PR の本文の節「スクリーンショット」に、sub PR ごとの画像を並べます。bot は、https の画像だけを、URL・alt・width を取り出して `<img>` に書き直して出します（1 つの sub PR につき 10 枚まで。ほかは枚数だけ出します）。画像の中身（本当にその画面か、新しいか）は見ません。見るのはレビューする人です
- 画像も `画面の変更：なし` の行も無い sub PR が 1 つでもあると、sub-issue がすべて main に入っても、`epic-acceptance` は failure になり、説明にその sub PR が出ます。Approve など、ほかの条件はそのままで、そろっていても通りません。節には、その sub PR の名前と直し方が出ます
- Gasho.Installer と Gasho.Senju の sub PR には、画像も `画面の変更：なし` の行も求めません（#1084・#1112）。どちらも無くても `epic-acceptance` を止めず、節には「求めないので止めない」と出します。画像があれば、ほかの sub PR と同じに並べます。止めないので、足りない sub PR として作り直すたびに読み直すことはせず、head か数える sub PR が変わったときに読み直します。同じ親のほかのリポジトリの sub PR は今までどおりで、Gasho.GPUI も外しません（`review:ui-ux` の Approve から外す `PAIR_EXEMPTIONS` とは別の決まりです）。外すリポジトリの一覧は、`scripts/epic/shots.ts` の `SHOTS_EXEMPT_REPOS` です（人がマージする `scripts/lib/` には置きません。#866）
- sub PR の本文は、マージのあとでも直せます。bot は、読んだ中身を PR の本文の隠しコメント `<!-- gasho-epic-shots {...} -->` に残します。足りない sub PR があるあいだは、head が変わらなくても、作り直すたびに（10 分ごとの見直しでも）その sub PR の本文を読み直すので、直すと次の作り直しで止めが外れます。すべてそろったら、今までどおり head か数える sub PR が変わったときだけ読み直します（#90）。読むのは GraphQL の 1 回で、数える sub PR の本文をまとめて読みます
- sub PR の必須のチェックと、各リポジトリのルールセットは変えません。止めるのは Epic の PR だけです
- 決まりが入る前の Epic の PR を手元で見るときは、`node scripts/epic/main.ts plan <親の番号> --shots-since=<ISO の日時>` で、決まりが入った時刻を与えます

##### 画像の置き場（ブランチ `screenshots`）

エージェントのセッション（Gasho が起動した Claude Code など）は、CLI から GitHub の user-attachments に画像を上げられません。そこで、Gasho.Epic のブランチ `screenshots` に画像を置き、コミットを固定した URL を本文に貼ります（#839・#841。中身は [`scripts/shots/branch.ts`](scripts/shots/branch.ts)）。人は、今までどおり user-attachments で貼ってもかまいません。

- `screenshots` は、画像だけを置くブランチです。main とは歴史をつながず（最初のコミットに親が無い）、main にマージしません。先頭に README.md（役目と決まり）と REUSE.toml（画像は Gasho.Mobile のスクリーンショットと同じく `2026 4rtofl`・`MPL-2.0`）があります。どのリポジトリの PR の画像も、ここに置きます。各リポジトリにはブランチを作りません
- 置き場所は `<リポジトリ>/<PR の番号>/<名前>` です（例：`Gasho.Web/271/home.png`）。足すだけで、消す・書き換える・force push はしません。同じ名前がもうあれば断るので、撮り直した画像は別の名前（`home-2.png` など）で置きます
- 貼る URL は、push したコミットに固定したもの（`https://raw.githubusercontent.com/4rtofl/Gasho.Epic/<コミットの SHA>/<置き場所>`）です。ブランチ名の入った URL は使いません。bot（`scripts/epic/shots.ts`）は https の画像をそのまま読むので、この URL も節に並びます
- 置くのは `scripts/shots/push.ts` です。Git Data API で push するので、Gasho.Epic の作業ツリーは要りません（main の `scripts/` と Node 24 があればよい）。トークンは `GH_TOKEN`（か `GITHUB_TOKEN`）、無ければ `gh auth token` を使います。Gasho.Epic に push できるトークンが要ります

```sh
node scripts/shots/push.ts --repo Gasho.Web --pr 271 shots/home.png=ホームの画面 shots/grant-dialog.png=画面を許すダイアログ
```

- 引数は `<ファイル>[=<説明>]` です。説明は Markdown の alt になります（省くと、拡張子を除いた名前）。置く名前は、ファイルの名前（英数字と `.` `_` `-`）です
- 標準出力に、画像ごとに 1 行の Markdown（`![説明](URL)`）が出ます。そのまま sub PR の本文に貼ります
- 次のときは何も push せず、1 で終わります：PR（`4rtofl/<リポジトリ>#<番号>`）が見つからない、画像でない（中身で見て PNG・JPEG・GIF・WebP だけ。拡張子と中身が合わないものも）、5 MB を超える、同じ名前がもうある
- `screenshots` が無ければ、最初の push で作ります。ほかの人が同時に push していたら（ref が先に進んだ・ブランチが先に作られた）、取り直してやり直します（5 回まで）。ref は fast-forward でしか進めません
- 古い画像の片付けは、まだ決めていません

### sub PR の完了の条件と試験

Epic の PR は、sub PR の本文に、完了の条件と試験の対応がそろってから通します（#1105・#1107。中身は [`scripts/epic/tests-map.ts`](scripts/epic/tests-map.ts)）。条件と試験の対応を残し、レビューする人と自動レビューが、条件ごとに何で確かめたかを 1 か所で見られるようにするためです。`bump:patch` で `ui-ux` の無い親は、人が見ずにマージされるので、ふるまいを守るのは試験だけです。

- 対象は、bot が Epic の PR を開くすべての親です。`ui-ux` の有無も `bump:*` も問いません。sub-issue がすべて Gasho.Epic にある親は、bot が Epic の PR を閉じるので、対象外です
- sub PR は、本文に `## 完了の条件と試験` の節を書きます。閉じる sub-issue の `## 完了の条件` を同じ番号で、番号を付けた箇条書きで並べ、それぞれの下に `試験：`（確かめる試験のファイルと名前）か `試験にしない：`（わけと確かめ方）の行を書きます（書き方は CONTRIBUTING.md の「[PR の本文](CONTRIBUTING.md#pr-の本文)」）。`- 試験：`・`**試験**:` のような書き方も読みます。`試験：` の後ろが空の行は、無いものと数えます。コードブロック・`` ` `` の中・HTML のコメントの中は読みません
- bot が読むのは、スクリーンショットと同じ sub PR（sub-issue を閉じて main に入った sub PR と、承認の要る Epic のマージ前の sub PR）と、それが閉じる sub-issue の本文です。sub-issue の `## 完了の条件` の項目は、`-` の箇条書きでも番号付きでも数えます（字下げした下の項目は数えません）。sub-issue を 2 つ以上閉じる sub PR は、その全部の項目の数と比べます。sub-issue に `## 完了の条件` の節が無ければ、0 と数え、節にそう出します
- 次のどれかに当たる sub PR が 1 つでもあると、sub-issue がすべてそろっても、`epic-acceptance` は failure になり、説明に「完了の条件と試験の足りない sub PR がある」とその sub PR が出ます。Approve・スクリーンショットなど、ほかの条件はそのままで、そろっていても通りません
  - `## 完了の条件と試験` の節が無い（節には、そのことと直し方が出ます）
  - 番号付きの項目の数が、閉じる sub-issue の完了の条件の数と合わない（節には、両方の数が出ます）
  - `試験：` も `試験にしない：` も無い項目がある（節には、その項目の番号が出ます）
- そろったら、PR の本文の節「完了の条件と試験」に、sub PR ごとの条件と試験の対応を並べます。条件は 120 字、試験の行は 200 字で切ります。本文が長くなりすぎないよう、並べる項目は全部の sub PR で 1 万字までにし、超えた sub PR は「sub PR の本文で見てください」と出します（GitHub の本文の上限は 65,536 字）。HTML は書き直し、`@` のメンションは知らせないようにして出します
- この決まりが main に入る前に開いた sub PR は数えません（今進んでいる Epic の PR を止めないため）。スクリーンショットはマージの時刻で比べますが、こちらは sub PR を開いた時刻（`createdAt`）で比べます。決まりが入った時刻は、`scripts/epic/tests-map.ts` が入った main のいちばん古いコミット（`TESTS_FILE` を変えた直近 100 件のうち）の日時です。数えない sub PR は、節に名前だけ出ます
- 読み直しは、スクリーンショットと同じです。bot は、読んだ中身を PR の本文の隠しコメント `<!-- gasho-epic-tests {...} -->` に残し、足りない sub PR があるあいだは、作り直すたびに（10 分ごとの見直しでも）その sub PR と sub-issue の本文を読み直します。直すと、次の作り直しで止めが外れます。すべてそろったら、head か sub PR が変わったときだけ読み直します。読むのは GraphQL の 1 回です
- 試験の名前が本当にあるか、その試験が条件を確かめているか、試験が実装より先に書かれ、先に落ちたかは、bot は見ません。条件を確かめているかは、自動レビュー（観点「完了の条件」）とレビューする人が見ます
- sub PR の必須のチェックと、各リポジトリのルールセットは変えません。止めるのは Epic の PR だけです
- 決まりが入る前の Epic の PR を手元で見るときは、`node scripts/epic/main.ts plan <親の番号> --tests-since=<ISO の日時>` で、決まりが入った時刻を与えます

### Epic の PR のレビューの振り分け

親の Issue に `ui-ux` の無い（または、`review:ui-ux` の Approve から外している。#677・#1065）、`bump:minor`・`bump:major` の Epic の PR は、sub-issue がすべて main に入ると（bot が Draft を外すとき）、bot が sub PR の差分から、自動レビュー（`review:auto`）か人のレビュー（`review:human`）かを決めます（#215・#216）。決めるのは決まった規則で、Claude には決めさせません。規則（パス・語・重み・閾値）は [`scripts/epic/rules.ts`](scripts/epic/rules.ts) の 1 つのファイルにあり、`scripts/epic/route.test.ts` で試験します。`bump:patch` は振り分けず、必須のチェックが通ると自動でマージされます（revert した sub PR を revert なしで運ぶあいだは待ちます。下の「一緒に出るほかの変更」）。振り分けでも自動レビューでも、一緒に運ぶほかの PR（下の「一緒に出るほかの変更」）の差分を、自分の sub PR の差分と同じに数えます。

1. 必須の条件（H1〜H12）に 1 つでも当たれば、人のレビュー
2. 当たらなければ、点数（S1〜S18）を足し、**5 点以上なら人のレビュー**、4 点以下なら自動レビュー
3. 自動レビューが「人に回す」と答えたら、人のレビューに戻す（H13）

| 必須の条件 | 判定のしかた |
|---|---|
| H1 `bump:major` | 親のラベル |
| H2 自動化の仕組みそのもの | Gasho.Epic の `scripts/`・`.github/`・`infra/`（検証ステージ）・`versions.json`（この規則のファイルも）、各リポジトリの `sub-pr-auto-merge.yml`・`epic-notify.yml` |
| H3 DB のスキーマ・migration | Hub `go/internal/{migrations,hubdb}` |
| H4 protocol から名前が消えた・型が変わった | Daemon の `protocol.schema.json` を sub PR の前後で比べる（定義・プロパティ・`anyOf` の型・enum の値が消えた、必須になった、型・`$ref`・`const` が変わった）。schema を変えていなければ、protocol のファイルの消えた名前で見る |
| H5 plugin-sdk の公開名が消えた | Web `packages/plugin-sdk/src` の export・`SDK_EXPORTS` |
| H6 自己更新・インストーラー・リリース | `selfupdate`・`install`・`release`・`latest` など、`infra/install/`、`scripts/release*`、Daemon `daemon/src/install.rs` |
| H7 接続の認証・接続元の制限 | Hub `go/internal/{auth,origins,netallow}`、Web `go/internal/netallow` |
| H8 遠隔からファイル・シェルに届く経路 | Daemon `daemon/src/{media,files,folders,shells,terminal}`・`terminal-host/src`、Hub `go/internal/{media,files}`、Web `go/internal/files`、Plugins `remote-control-shell/src/daemon` |
| H9 権限確認の答えを変える | Daemon `daemon/src/{permissions,hook_relay,tool_hold,accounts}`、または足した行に `"decision"`・`allow_always`・`bypass_permissions`・`skip_permissions`・`dangerously*` |
| H10 workflow の権限・secret・トークン | workflow の差分に `permissions:`・`secrets.`・`id-token`・`create-github-app-token`・`contents: write`・`pull_request_target` |
| H11 not planned で閉じた sub-issue がある | 範囲を削ったので、親の終わりの条件を満たすかは人が決める |
| H12 途中の経過 | `hold` が付いたことがある、`epic/<n>` に bot 以外が push した、Epic の PR に人のコメントがある |

| 点数 | 点 |
|---|---|
| S1 リリース済みのリポジトリでの本体の変更行 | 300 未満 0／1,000 未満 +1／3,000 未満 +2／それ以上 +3 |
| S2 触ったリリース済みのリポジトリの数 | 2 つ +1／3 つ以上 +2 |
| S3 リリースの無いリポジトリ（今は Mobile・Senju）だけを触った | −2（リリースのタグの有無で決めるので、リリースが出たら外れる） |
| S4 試験が少ない（リリース済みの本体が 200 行を超え、試験が本体の 15% 未満） | +1 |
| S5 protocol に足しただけ／S6 plugin-sdk に足しただけ | 各 +1 |
| S7 セッションの中核（Daemon `daemon/src/{launch,managed,sessions,hibernate,asleep,screen,daemon}`、Hub `go/internal/{relay,ws,store}`） | +1 |
| S8 保存される設定／S9 リリース済みの画面（Web `apps/web/src`、Plugins `*/src/web`） | 各 +1 |
| S10 依存の新規追加（版上げは 0）／S11 プロセスの起動／S12 ファイルの削除・上書き／S13 `unsafe`・FFI／S14 HTML に入る経路／S15 受け口の追加 | 各 +1 |
| S16 workflow の変更（H10 でないもの）／S17 権限・資格情報の語 | 各 +1 |
| S18 親の Issue type が Feature | +1 |

- 同じ指標は、ファイルがいくつ当たっても 1 回だけ数えます。行数と語は、本体のファイルだけで数えます（試験・lock・生成物・文書は除く）。語は sub PR が足した行だけで見ます。Rust は、`#[test]` を含む hunk と、`#[cfg(test)]` の `mod tests {` から先を試験として数えます
- Issue の本文・コメント・差分の中身は、人のレビューに回す材料にだけ使い、自動に下げる材料には使いません
- 振り分けは、head が変わったときだけやり直します（sub PR の差分を読むと API の呼び出しが増えるため。#90・#91）。結果は PR の本文の節「レビューの振り分け」（当たった指標・点・閾値・待っているもの）と、ラベル `review:auto`・`review:human` に出ます。ラベルが無ければ、bot が作ります
- レビューの依頼は、`review:human` になったとき（自動レビューが人に回したときも）と、自動の側を有効にするまでの `review:auto` のときに、bot が CODEOWNERS の `*` の行の人に出します。自動の側が有効な `review:auto` では、依頼は届きません（GitHub の自動の依頼も、CODEOWNERS で Epic の PR のファイルに owner を置かないので出ません。上の「bot が更新する」と #301）
- **振り分けを変えるとき**は、ラベルを付け替えます。`review:human` を付ければ人のレビュー、`review:auto` を付ければ自動レビューになり、bot はそれに従い続けます。bot は、自分で人から自動へは変えません（自動から人へは、head が変わって規則の答えが人になったとき・自動レビューが人に回したときに変えます）
- 手元では `GH_TOKEN=$(gh auth token) node scripts/epic/main.ts plan <親の番号>` で、振り分けと本文が見られます（何も書き換えません）

#### 一緒に出るほかの変更

Epic の PR は、submodule を自分の sub PR のマージのコミットまで進めます。各リポジトリの main は一本の履歴なので、それより前に main に入った PR も、一緒に gitlink に入り、次のリリースで出ます（#238。#233 が #224・#225・#226・#187 の sub PR を運んだ）。bot は、本文の「## submodule」の下の「### 一緒に出るほかの変更」に、次の 2 つに分けて並べます（#239）。

- **ほかの Epic の sub PR**：sub-issue の親（ほかの Epic の Issue）ごと
- **Epic につながらない PR**：Epic の sub-issue を閉じていない PR（人が直接マージしたものなど）と、PR を通らずに main に入ったコミット

compare が並べきれなかったコミット（250 を超える分）は、確かめられなかったと書きます。

承認の要る Epic の sub PR は、その Epic の PR の承認まで main に入らないので（#894）、main にあるものは承認済みか、承認の要らないものです。そのため、運ぶものでは待ちません。#771・#863 の、運ばれる側の Epic の承認を待つ形と、code owner のラベルで先に出す形は、#899 で消しました。Draft の Epic（#895 など）の sub PR を運んでも待ちません。運ぶ PR の差分は、振り分けと自動レビューで、今までどおり自分の sub PR の差分と同じに数えます。中身のキー（#745）は自分の sub PR だけで決めます。運ばれた側の Epic の PR の sub-issue の行には、どの Epic の PR で先に main の gitlink に入ったかが出ます（例：「#233 で先に main の gitlink に入った」）。

ただし、新しい形の前に承認前のまま main に入った sub PR は、revert して、新しい形で出し直しました（#894 の移し方）。revert より前のコミットまで submodule を進める Epic の PR は、その中身を revert なしで運びます。そこで、次の見張りを置きます（`scripts/epic/revert.ts`）。

- Epic の PR が submodule を進める範囲（Gasho.Epic の main の gitlink から行き先まで）に、revert された sub PR のマージのコミットがあり、その revert の PR のマージのコミットが範囲に無いときは、`epic-acceptance` を pending にします。この PR の承認があっても、`bump:patch` でも、承認の要る Epic でも同じです。説明に、どの sub PR の revert を待つかが出ます（例：「4rtofl/Gasho.Daemon#270・#269 の revert を待つ（revert 前の中身を運ぶ）」）。本文の「一緒に出るほかの変更」の先頭の「revert を待つもの」と、「マージ」の節にも出ます。自動マージは有効のままです
- revert も範囲にあれば、待ちません。Gasho.Epic の main の gitlink が revert の後に進むと（#895 のマージ）、範囲に revert された sub PR が無くなり、見張りは何もしなくなります。見張りを消すのは、別の Issue でします
- revert の PR は、#894 の 11〜16 番めの sub-issue（4rtofl/Gasho.Daemon#285・4rtofl/Gasho.Hub#281・4rtofl/Gasho.Web#307・4rtofl/Gasho.GPUI#478・4rtofl/Gasho.Mobile#76・4rtofl/Gasho.Plugins#361。`scripts/epic/revert.ts` の `REVERT_SUB_ISSUES`）を閉じた、main にマージされた PR です。その本文の `Reverts 4rtofl/<リポジトリ>#<番号>` の行（1 件 1 行。同じリポジトリのものだけ数えます）で、どの PR を revert したかを読みます。revert の PR は範囲より後（行き先から main の先頭まで）にもあるので、範囲からは探さず、bot が動くたびに 1 回、GraphQL で #894 の sub-issue とそれを閉じた PR を読み、もう 1 回で、revert された PR のマージのコミットを読みます。親がいくつあっても、この 2 回だけです（revert がまだ無ければ 1 回）。search は使いません（入ったばかりの PR がしばらく出ず、結果を黙って欠かすことがあり、見落とすと止めるべき PR を通すため）
- 読み取りは、止める側に倒します。GraphQL が失敗した、6 つの sub-issue のどれかが読めない、閉じているのに main に入った revert の PR（本文に `Reverts` の行）が無い、revert された PR のマージのコミットが読めない、のどれかなら、bot はその親の `epic-acceptance` を書き換えずに（前のものが残ります）止まり、その回は失敗します（API の上限のときは、今までどおり失敗せずに止まります）。まだ開いている sub-issue は、revert がまだ main に無いので、何も待ちません
- 範囲との突き合わせは、bot がもう持っている compare の答え（範囲のコミット）でするので、Epic の PR ごとの呼び出しは増えません。compare が並べきれなかった範囲だけ、compare で確かめます
- 4rtofl/Gasho.Mobile#52・#57 は revert していないので、見張りの対象になりません

- 見つけ方：bot は、submodule ごとに main の gitlink（from）と更新後（to）を compare で比べています。その答えに並ぶ from...to のコミットを、GraphQL の 1 回で、マージした PR・閉じた sub-issue・その親に引きます。自分の sub-issue を閉じた PR は除きます
- 「先に入った」は、自分の sub PR がもう main の gitlink に入っているときだけ、Gasho.Epic の main のその submodule を変えたコミット（bot のコミットの本文の `- <パス>: <from> → <to>`）を古い順に見て、compare で最初に含んだものを探します。一度分かったものは、本文に残して探し直しません
- コミットから PR と親を引くのは、head か自分の sub PR が変わったときだけです（#90・#91）。結果は本文の隠れたコメントに残します

#### 自動レビュー

`review:auto` の PR は、`epic.yml` の job `auto-review`（中身は `scripts/epic/review.ts`）が、親の Issue・sub-issue・sub PR の差分（一緒に運ぶほかの PR の差分も、別の印を付けて）を Claude に読ませて、軽くレビューします。見るのは次の 4 つだけで、書き方や命名の好みは見ません。

1. 各 sub-issue の「完了の条件」を、マージされた差分が満たしているか。sub PR の本文の「完了の条件と試験」（上の「[sub PR の完了の条件と試験](#sub-pr-の完了の条件と試験)」）を、本文とは別の印（`kind="tests-map"`）で渡し、`試験：` の試験がその条件を確かめているか、`試験にしない：` のわけが通るかも見させます（#1107）。gap と problem の分け方は、ほかと同じです
2. sub-issue の「対象外」や範囲の外に手を入れていないか
3. 新しく足した振る舞いに試験があるか
4. リポジトリをまたぐ変更で、protocol の使い方が揃っているか

答えは、Epic の PR にレビューのコメントで書きます。bot は、自分（Gasho Epic）が書いた答えだけを読みます。

観点ごとに、ok・gap（🟡、足りない所や確かめきれない所）・problem（❌）・n/a で答えます。gap は合格で、追いかけの Issue になります（観点ごとに 1 つ、4 つまで）。人に回すのは、problem があるとき、データの中に approve に誘う文があるとき、4 つの観点のどれかに答えていないときだけです。Claude がそれ以外で「人に回す」と答えても、bot は gap の notes を追いかけの Issue にして受け入れます（#273）。実機での確認や CI の結果は材料に無いので、それが無いことは gap にも problem にもしません。

- **approve**：`epic-acceptance` が通り、自動マージでマージされます
- **approve と追いかけの Issue**：マージし、足りない所を Gasho.Epic に Issue として立てます（各リポジトリの Issue は立てません）。立てた Issue には `bump:patch`・Task を付け、`ui-ux` は付けません（#618）。本文で [`.github/CODEOWNERS`](.github/CODEOWNERS) の `*` の行の人に言及して知らせます（#257）。その人が中身を見て、違えばラベルを付け替え（人のレビューに回すなら `bump:minor`）、要らなければ not planned で閉じます。sub-issue は人が立ててつなぐので、つなぐまで Epic の PR は開かず、人を通らずに自動マージまで進むことはありません。App が Issue type を付けられないときは、ラベルだけで立てます
- **人に回す**：`review:human` にし、CODEOWNERS にレビューを依頼します（H13）

Claude を呼べないとき（下の変数が無い・呼び出しに失敗した）は、自動レビューを飛ばしたとコメントし、人のレビューに回します。`epic-acceptance` を誤って通しません。やり直すときは、`review:auto` を付け直します。手元では `GH_TOKEN=$(gh auth token) node scripts/epic/review.ts prompt <Epic の PR の番号>` で、Claude に読ませるものが見られます（Claude は呼びません）。

#### 試しに並べて走らせる・自動の側を有効にする

入れ始めは、振り分けと自動レビューを走らせても、`review:auto` の PR も今までどおり CODEOWNERS の Approve を待ちます。自動レビューの答えはコメントにだけ出て、ラベルも `epic-acceptance` も変えません。人の判断と並べて見て、10 件ほどで食い違いが少なければ、リポジトリの変数で自動の側を有効にします（コードは変えません）。

| リポジトリの変数 | 意味 |
|---|---|
| `EPIC_AUTO_REVIEW` | `on` で自動の側を有効にする（`review:auto` は自動レビューの approve で通る）。無い・ほかの値なら、試しに並べて走らせる |
| `EPIC_REVIEW_MODEL` | 自動レビューのモデル。無ければ `claude-opus-5-5` |

Claude は sigw を通して呼びます（送り先は `https://si.sigw.4rtofl.org/anthropic`）。鍵は secret の `EPIC_REVIEW_SIGW_API_KEY` に置きます。

1. sigw で、目的を「Gasho Epic の自動レビュー」にした普通の sigw キーを発行する（「Org ユーザーを識別する」は入れない）。Anthropic の API キーを登録し、使えるモデルを `claude-opus-5-5`（`EPIC_REVIEW_MODEL` を使うならそれも）に絞り、月の上限額を決める
2. 名前を付けた個人トークンを発行し、キーとつないだ `sgk_….sgu_…` を secret `EPIC_REVIEW_SIGW_API_KEY` に入れる。使った分は、その個人トークンの持ち主に付く

「Org ユーザーを識別する」キー（sigw の Action で OIDC トークンを取り替える）は使いません。取り替えは、実行の actor が `GITHUB_MEMBERS` にいないと断られますが、自動レビューを頼む実行の actor は、どれも bot（Worker の workflow_dispatch・workflow_run・repository_dispatch）だからです。自動レビューの job は、PR のきっかけ（`pull_request`・`pull_request_review`）で動いた実行では動かず、次の main の実行（CI のあと・知らせ・10 分ごとの補い）に任せます。PR のマージのコミットで動く実行に secret を渡さず、main の scripts と workflow でだけ使うためです。

bot には、次を用意します。

1. GitHub App「Gasho Epic」を作り、組織 4rtofl に入れる
   - Repository permissions：Contents・Pull requests・Issues は Read and write、Metadata は Read-only。Issues の書き込みは、App がマージした PR の `Closes #<親の番号>` で親の Issue を閉じるために要ります（GitHub は、マージした App に Issues の書き込みが無いと閉じません。#102）
   - Organization permissions：Members は Read-only。`ui-ux` の Epic の PR の「Org の人」を、公開していないメンバーも含めて Org のメンバーの一覧から決めるために要ります（#644。上の「UI/UX の変更がある Epic の PR」）。あとから足したときは、Org 4rtofl の設定の GitHub Apps で、Gasho Epic のインストールの権限の更新を承認するまで効きません。無いあいだは、collaborators の読み方に戻り、そう知らせます。`epic.yml` は、Members の読み取りだけのトークンを、ほかのトークンと分けて作ります（権限の無いトークンは作られないので、その段は失敗しても止めません）
   - 入れるリポジトリ：Gasho.Epic と、sub-issue を読む Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Mobile・Gasho.GPUI・Gasho.Plugins・Gasho.Senju・Gasho.Installer
   - Webhook は使わない
2. このリポジトリの secret の `EPIC_APP_PRIVATE_KEY`（Gasho Epic の秘密鍵）。App の Client ID は、`epic.yml` に書きます（秘密ではありません）
3. リポジトリの設定の「Allow auto-merge」
4. ラベルの `hold`（止めるとき PR に付ける）と、[`.github/CODEOWNERS`](.github/CODEOWNERS)（`*` の行に `bump:minor`・`bump:major` の PR のレビュアー、その後ろに Epic の PR が変えるファイルの owner を置かない行）。ラベルの `review:auto`・`review:human`・`review:ui-ux` は、無ければ bot が作ります（`review:ui-ux` は、古い `review:two-approvals` があれば、その名前を変えます）
5. 自動レビューを動かすなら、上の「試しに並べて走らせる・自動の側を有効にする」の sigw のキー（secret `EPIC_REVIEW_SIGW_API_KEY`）と、リポジトリの変数

### 手で更新するとき

- bot が PR を開かない親の Issue（bot を入れる前の Epic など）の作業が、関わるリポジトリのすべてで main に入ったとき
- 調べものなどで新しいコードが要るときは、手元で `git submodule update --remote` してかまいません。ただし、コミットするのは上のときだけにします

各リポジトリでリリースしたときに、submodule を手で更新することはしません。向きは逆で、リリースは、このリポジトリの main の submodule が指すコミットから出ます（下の「リリース」）。そのため、手で更新した PR がマージされると、進めた submodule は、次の 15 分ごとの起動でリリースに出ます。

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

コミットの本文と PR には、更新した理由（親の Issue の番号）を書きます。main には直接 push せず、PR にします（main のルールセットが、PR を通さない push を断ります）。

## リリース

リリースは、このリポジトリの main の submodule が指すコミット（gitlink）からだけ出ます（#232）。sub PR が各リポジトリの main に入っても、gitlink を進める Epic の PR がマージされるまでは出ません。レビューを Epic の PR でまとめてするので（#175）、レビューを待たずに公開されないようにするためです。

1. sub PR が、各リポジトリの main に入る。この時点では、リリースに出ない
2. bot が、Epic の PR（`epic/<親の番号>`）で submodule を sub PR のマージのコミットに進める
3. Epic の PR が、`bump:*` とレビューの振り分けに従ってマージされ、main の gitlink が進む
4. Cloudflare の Worker（[`infra/release-trigger`](infra/release-trigger)）が、15 分ごとに、リリースを出すリポジトリ（Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.GPUI・Gasho.Plugins・Gasho.Senju・Gasho.Installer）の `release.yml` を起動する。Gasho.Senju と Gasho.Installer だけは別の Cron で、5 分ずらして起動する（#822・#1116。[`infra/release-trigger` の README](infra/release-trigger/README.md#gashosenju-と-gashoinstaller-の-release)）。Gasho.Mobile は、まだリリースを出していない
5. 各リポジトリの `scripts/release.ts` が、`https://api.github.com/repos/4rtofl/Gasho.Epic/contents/<submodule のパス>` から gitlink を読み、前のタグから gitlink のコミットまでを見て、上の「版」の決まりで次の版があれば、gitlink のコミットにタグを打ってタグだけを push し、リリースを出す。各リポジトリの main にはコミットを push しない

- gitlink が読めなければ、何も出さずに止まります。前のタグが gitlink のコミットの祖先でないときは、何も出さずに成功で終わり、gitlink が進むのを待ちます
- リリースの説明には、gitlink を進めた Epic の PR と、それが閉じる Issue が書かれます（分かるときだけ）
- 細かい動きは、各リポジトリの README の「リリース」の節にあります

### チャネル（Beta と Stable）

利用者に届く版は、Beta と Stable の 2 つのチャネルに分けます（#261）。既定は Beta です。

- Beta：上の流れで出た版を、そのまま届けます。版は `x.y.z` のままで、`-beta` は付けません。各リポジトリの Worker の `/<アプリ>/latest.json` は、GitHub の `releases/latest` を返すので、pre-release は届きません
- Stable：ルートの [`stable.json`](stable.json) に書いた版の組を届けます。Beta で配った版の組を、人が選んで格上げします。Stable 用にビルドし直すことはしません

`stable.json` は次の形です。`epic` は Gasho.Epic の main のコミット（40 桁）で、各版は、そのコミットの時点で出ていた版です。

```json
{
  "epic": "942901198a0aaa6b202ee6242f51c981ec62558c",
  "daemon": "1.42.0",
  "hub": "1.42.0",
  "web": "1.42.0"
}
```

CI（必須のチェック `scripts`）の `node scripts/stable/main.ts` が、すべての PR と main への push で、次を確かめます。ひとつでも違えば落ちます。

- `epic` が、Gasho.Epic の main の祖先のコミットであること
- 4rtofl/Gasho.Daemon の `daemon-v<版>`、4rtofl/Gasho.Hub の `hub-v<版>`、4rtofl/Gasho.Web の `web-v<版>` のリリースがあり、下書きでも pre-release でもないこと
- 各版が、`epic` のコミットの時点で出ていた中身の版であること。リリースのタグは、その時の main の gitlink のコミットに打たれます。そこで、`epic` のコミットの gitlink の履歴（同じコミットも含む）にタグがあるリリースのうち、下書きでも pre-release でもない一番新しいものを探し、書いた版のタグのコミットがそれと同じコミットであることを求めます
  - 比べるのは版の番号ではなく、タグのコミットです。変更の無いリポジトリでも系列が上がると、同じコミットに次の版が出ます（例：1.42.0 と 1.43.0。#291）。同じコミットの版なら、どれを書いても通ります。`epic` のあとで同じコミットに出た版でも通ります
  - `epic` にしたコミットにまだタグが打たれていなければ、一つ前のリリースのコミットの版が求められます
  - 中身が古すぎる版（一番新しいリリースより前のコミット）と、新しすぎる版（gitlink の履歴に無いコミット）は落ちます。落ちたときは、正しいコミットと、そのコミットに出た版を示します

各リポジトリのタグとその履歴は、REST API ではなく git（`git ls-remote` と、木を取らない `git fetch --filter=tree:0`）で読みます（#966）。API で読むと、古い `epic` ほど新しいリリースのすべてと比べることになり（2026-12-16 には 1 回に 93 回）、それをすべての PR の CI で繰り返すと、API の枠（Gasho Epic の App のもの。作れないときは、Gasho.Epic のワークフローが分け合う Actions のトークンのもの。#965）を減らすためです。API を使うのは、リリースの一覧と Gasho.Epic の中身の 10 回ほどで、使った回数と残りをログと job の Summary に出します。git で読めないときは、API で読みます。

手元では `GH_TOKEN=$(gh auth token) node scripts/stable/main.ts` で確かめられます。

#### Stable を Publish する

Publish は人が手で行います。いつ、どの組を出すかの基準や、Publish する bot は作りません。

1. 格上げする Gasho.Epic の main のコミットを選ぶ。Beta で、その組を使って確かめたものにする
2. そのコミットの時点で出ていた版を調べる。各リポジトリのリリースのうち、タグがそのコミットの gitlink の履歴にあり、下書きでも pre-release でもない一番新しいもののコミットに出た版を選ぶ。同じコミットにいくつか版があれば、どれでもよい（中身は同じ）。`stable.json` に書いて `node scripts/stable/main.ts` を走らせれば、違うときに正しいコミットとその版を教えてくれる
3. `stable.json` を書き換える PR を出す。本文には、前の Stable から入る Epic の PR を書く（`git log --oneline <前の epic>..<新しい epic>` で、Gasho.Epic の main に入った PR が並ぶ）
4. CI が通ったら、人がマージする。sub-issue を閉じない PR なので、自動ではマージされない

前の組に戻す PR も出せます（新しく入れる人に前の組を配りたいとき）。CI はそれを止めません。すでに入っている版を下げないことは、更新する側（Gasho サーバー・gasho-daemon・gasho-web）が守ります。

## 検証ステージ

UI/UX の変わる Epic の PR を、マージの前に Org の人がブラウザーで触って確かめる場です（#614・#623）。CF の Workers・Durable Objects・Containers・R2 で動きます。中身は [`infra/staging/`](infra/staging/)（入口の Worker・受付の DO・枠のコンテナ）、[`scripts/staging/`](scripts/staging/)（判定とビルド）、[`staging-build.yml`](.github/workflows/staging-build.yml)・[`staging.yml`](.github/workflows/staging.yml)・[`staging-deploy.yml`](.github/workflows/staging-deploy.yml) です。手元での試し方と作りの細かいところは [infra/staging/README.md](infra/staging/README.md) にあります。

### 対象ときっかけ

- 対象：親の Issue に `ui-ux` があり、Gasho.Web・Gasho.Hub・Gasho.Daemon・Gasho.Plugins のどれかに sub-issue がある Epic の PR。bot がラベル `staging` を付けます。人は `staging` を付けてほかの Epic の PR も対象にでき、`staging:skip` を付けて外せます（`staging:skip` は bot が付けません）
- Draft が外れたとき・head が変わったとき：Staging build が、鍵なしで、PR の submodule が指すコミットから daemon・hub・web とプラグインをビルドします（プラグインは #760）。承認の要る Epic では、submodule がマージ前の sub PR の head を指すので、そこから作ります（#897。各リポジトリの main に無く `refs/pull/<番号>/head` にだけあるコミットも、`git submodule update --init --depth 1` が取ってきます）。そのあと main の Staging（`workflow_run`）が、R2 の `pr/<番号>/<sha>/` に置き、受付に知らせ、head にステータス `staging` を付けます。詳細（Details）のリンクがステージです。続けて、bot（`github-actions[bot]`）がステージの URL と上がっているコミットを PR にコメントします（#664）。bot のコメントは PR に 1 つで、上げ直すと、足さずに書き換えます
- 今のコミットに Approve がそろったとき（#611 が PR の本文に書く隠しコメント）・PR が閉じたとき・`staging:skip` が付いたとき：受付から消し、R2 のビルドを消します。`staging` は「破棄した」になり、bot のコメントも「破棄しました」と理由に書き換わって URL が消えます（bot のコメントが無ければ付けません。管理ダッシュボードから手で破棄したときは、ステータスもコメントも変わりません）。また上がると、同じコメントに URL が戻ります
- ステージの gasho-daemon・gasho-hub・gasho-web は、その PR がリリースされるときの版を名乗ります（#688）。各リポジトリの main のソースの番号は古いままなので、ビルドの前に書き込みます（コミットはしません）。版が低いと、gasho-hub が Beta 機能を無効にするためです。版は、PR の `versions.json` の系列と、各リポジトリの最後のリリースのタグから決めます。系列を上げる PR では `<系列>.0`、上げない PR では、最後のリリースの z + 1 です。決められない・書き込めない・ビルドしたものの版が違うときは、Staging build が落ちます。系列が最後のリリースより古い PR も落ちますが、bot が main の上に作り直すと直ります
- `review:ui-ux`（#619・#711。古い名前の `review:two-approvals` も同じに読みます）の PR は、はじめて上がったとき（破棄のあとにまた上がったときも）、Discord のチャンネルにも Webhook で知らせます（#706。[`scripts/staging/discord.ts`](scripts/staging/discord.ts)）。「レビューをお願いします」と、PR の番号と題、ステージの URL、PR の URL を送り、今レビューを頼まれている人と、bot がレビューを頼む人に選んだ人（PR の本文の隠しコメント `gasho-epic-two-approvals` の `reviewer`。#887）のうち、今のコミットにまだ Approve していない人をメンションします（#1049。Approve した人は GitHub が依頼から外すので、そのあと中身が変わってまた上がっても、選ばれた人に届くようにするためです。今の中身に Approve した人と、Request changes が残っている人は外します。対応の secret に無い人は、メンションせずに GitHub の名前を書きます。誰もいなければメンションなし）。通知が飛ぶのはメンションした人だけで、題に `@everyone` などがあっても飛びません
  - 送ったことは、bot のコメントの最後の隠し行 `<!-- gasho-staging discord -->` に残します。上げ直してコメントを書き換えても残るので、コミットが進んでも送りません。破棄でコメントが「破棄しました」になると消えるので、また上がると送ります。目印の無い、#706 より前のコメントの PR は、次に上がったときに 1 回送ります
- Request changes を受けた `review:ui-ux` の PR に直しが入ると、Request changes した人に、Discord でもう一度レビューを頼みます（#740・#1049）。送るのは、Org の人の Request changes が残ったまま（その人の、コメントでない最後のレビューが Request changes）の PR で、次の 3 つがそろったときです：その Request changes のあとに PR の中身（#745・#897 の差分のキー。PR の本文の隠しコメント `gasho-epic-content`）が変わった、bot が今の head の sub PR の差分を読んだ（隠しコメント `gasho-epic-diffs`。sub PR の必須のチェックがそろったとき、`allReady` だけ読みます）、ステージに上がっているコミットが今の中身を持つ。コミットが変わっただけでは送りません（main が進んで bot が作り直しても、中身は同じです）。上がったとき（Staging）と、10 分ごとの job `remind` の両方が見ます。「直しが入りました。もう一度レビューをお願いします」と、PR の番号と題、Request changes のあとに変わった sub PR（差分が変わった・増えた・減ったもの）、ステージの URL、PR の URL を送り、Request changes が残っている人をメンションします（対応の secret に無い人は GitHub の名前で書きます）
  - Request changes のときの中身は、はじめてその Request changes を見たときに、隠し行に `"cr":{"<レビューの id>":{"key":"…","pulls":{"Gasho.Web#229":"…"}}}` と残します。中身の表（`gasho-epic-content`）にそのレビューのコミットがあれば、そのコミットの中身のキーを使います。sub PR ごとの差分のキーが分からないとき（はじめて見たのが直しのあと）は、今の sub PR をすべて並べます。表にも無く、bot がまだ差分を読んでいなければ、次の回まで待ちます。#894 のあとは sub PR が承認のあとにしか main に入らず、sub-issue も閉じないので、#740 の「sub-issue がすべて閉じた」は使いません
  - Org の人は、bot でなく、レビューの `author_association` が OWNER・MEMBER・COLLABORATOR の人、今レビューを頼まれている人、対応の secret に載っている人です。検証ステージのトークン（Gasho Triage の App のもの。作れないときは `GITHUB_TOKEN`）では Org の非公開メンバーを読めず、そのレビューは `author_association` が NONE に見えるためです。公開リポジトリでは誰でも Request changes できるので、どれにも当たらない人のものは数えません
  - 1 つの Request changes に 1 回です。送った Request changes のレビューの id を、隠し行に `<!-- gasho-staging discord {"rereviewed":[…]} -->` と残します。値の無い隠し行は、まだ送り直していないと読みます。同じ人がまた Request changes して直れば、また送ります。はじめての知らせと同じときに当たれば、1 通にまとめます（先に頼み直す行、次の行にほかの人へのレビューの依頼）。送れなかったときは、送ったことにせず（Request changes のときの中身は残します）、次の回にもう一度送ります
  - コメントを書いてから送ります。コメントが書けなければ送りません（上げ直しのたびに送り続けないため）。送るのに失敗したら（429・500 など）、warning を出し、目印を消して、次に上がったときにもう一度送ります
  - `review:ui-ux` の無い PR（人が `staging` を付けた PR など）には送りません
- Discord で知らせた `review:ui-ux` の PR が上がっているあいだ、知らせてから 24 時間たってもレビューの無い人には、Discord でもう一度知らせます（#875）。Epic の 10 分ごとの補い（`epic.yml` の workflow_dispatch。CF の Worker が起動する）が成功で終わるたびに、Staging の job `remind` が見ます（#966。Epic が終わるたびに見ると、上がっている PR のコメントとレビューを読む回数が多すぎるため）。そのため、知らせは 24 時間から最大 10 分ほど（補いが取り消されたら、その次の補いまで）遅れます。「まだレビューされていません。レビューをお願いします」と、PR の番号と題、ステージの URL、PR の URL を送ります
  - 送るのは、今もレビューを頼まれていて、今のコミットに Approve しておらず、その人に最後に知らせたあとに、その PR へのレビュー（Approve・Request changes・コメント）を 1 つも出していない人だけです。メンションするのもその人だけです（対応の secret に無い人は GitHub の名前で書きます）。送るとその人の時計は 0 に戻り、レビューの無いまま 24 時間たつごとに、また送ります
  - 人ごとの最後に知らせた時刻を、隠し行に `<!-- gasho-staging discord {"told":{"yu1sh":"2026-12-16T03:00:00Z"}} -->` と残します（`rereviewed` と並べて書きます）。はじめての知らせ（#706）と頼み直し（#740）を送ったときも、その人の時刻を書きます。はじめての知らせを送った時刻も `"since"` に書きます（#1049）
  - 知らせのあとに頼まれた人（bot が依頼し直した、選び直したなど）で時刻の無い人には、次の回に「レビューをお願いします」をすぐ送ります（#1049。#852 では、はじめての知らせが誰もメンションせず、そのあと bot が依頼し直しても届きませんでした）。同じ人には、時刻があるあいだ 24 時間の知らせ直しのほかは送りません。#875 より前のコメント（誰の時刻も `since` も無い）だけは、今までどおり時計を始めるだけで送りません
  - 頼み直し・知らせのあとに頼まれた人・24 時間の知らせ直しが同じ回に当たれば、1 通にまとめます（行ごとに分けます）
  - ステージから破棄された PR（コメントが「破棄しました」）、`review:ui-ux` か `staging` の無い PR、`staging:skip` の付いた PR、今のコミットに Approve がそろった PR には送りません
  - コメントを書いてから送ります。送るのに失敗したら、warning を出し、時刻を戻して、次の回にもう一度送ります。コメントを書く直前に読み直し、上げ直しや破棄で書き換わっていたら、その回は送りません
- Approve の要る Epic の PR（`review:ui-ux`、`bump:minor`・`bump:major` など。`scripts/lib/epic-approval.ts` の `approvalNeeded`）が、今の中身に Approve がそろってから 1 時間たってもマージされないと、Discord で @4rna-y にだけ知らせます（#1049。ステージに上がっているかは問いません）。止まったままなら、24 時間ごとに知らせ直します。Epic の 10 分ごとの補いのあとの job `remind` が見ます（`main.ts stalled`）
  - 「Approve がそろった」は Epic の bot の判定です。承認のゲートとスクリーンショットが通り、Draft でなく、`hold` が無い（人が止めたものには送りません）とき、bot が PR の本文に隠し行 `<!-- gasho-epic-approved {"key":"…","at":"…","why":"…"} -->` を書きます（[`scripts/epic/approved.ts`](scripts/epic/approved.ts)）。`at` は、その中身のキーで承認されたのをはじめて見た時刻で、キーが同じあいだ保ちます（main が進んで作り直しても、sub PR が main に入っても同じです）。`why` は、その回に bot が書いた `epic-acceptance` の説明です。承認でなくなると（中身が変わった・Request changes・`hold`）行が消え、時計が止まります
  - 「Approve のあと止まっています」と、PR の番号と題、止まっている訳（`epic-acceptance` の説明）、PR の URL を送ります。メンションするのは、対応の secret の `4rna-y` の組だけです（無ければ名前で書き、warning を出します）
  - 知らせた時刻は、PR に bot のコメント（`<!-- gasho-epic-stalled {"told":"…"} -->` と、知らせたことの 1 行）を 1 つ作って残し、知らせ直すたびに書き換えます。コメントを書いてから送り、送るのに失敗したら、warning を出してコメントを元に戻し（新しく作ったものは消し）、次の回にもう一度送ります
- コメントに失敗しても、ログに warning を出すだけで、上げる・破棄する実行とステータス `staging` は成功のままです。書き換えるのは bot が書いたコメントだけで、人のコメントには触りません
- 入口の Worker は、main への push で `infra/staging/` が変わったときに、Staging deploy がデプロイします
- 鍵がまだ無いあいだは、どの workflow も落ちずに飛ばし、notice を出します

### 開き方

- `https://<ステージのホスト>/<PR の番号>/` を開きます。Discord でログインし、許可の一覧（Discord のユーザー ID）に載っている人だけが入れます
- 画面は origin の `/` の直下で動きます（hub の口も画面も `/` から始まるため）。`/<番号>/` を開くと、Worker が PR を cookie に覚えて `/` を開きます。**同じブラウザーで同時に開ける PR は 1 つだけです。** 別の PR の `/<番号>/` を開くと切り替わり、前の PR の画面の保存（localStorage など）は消えます。今どの PR かは、画面の端の「検証ステージ · PR #<番号>」で分かります
- 中では、その PR の gasho-daemon・gasho-hub・gasho-web が動きます。エージェントは Gasho.Daemon のモック（`GASHO_MOCK_AGENTS=1`）で、AI は呼びません。ログインや鍵もありません。起動のたびに見本の会話が入ります。セッションの入力欄で「/」を打つと、モックのシナリオ（待つあいだ・質問など）が名前と説明つきで並び、選んで送ると、そのとおりに会話が進みます（#717）。シナリオの書き方は、4rtofl/Gasho.Daemon の `docs/mock-agents.md` にあります。見たい状態のシナリオが無いときは、Gasho.Daemon に足します（CONTRIBUTING.md の「[sub-issue を立てる](CONTRIBUTING.md#sub-issue-を立てる)」）
- 同時に起きている枠は n（既定 2）までです。埋まっているときは待ち行列に入り、ページに順番が出ます（ページを閉じると順番を失います）
- プラグイン（#760）：プラグインの画面には、その PR の Gasho.Plugins が指すコミットのプラグインが並び、検索して入れられます。daemon の部分のあるもの（kanban・ok など）も動きます。ビルドが Gasho.Plugins の `node scripts/release.ts pack`（4rtofl/Gasho.Plugins#327）で、リリースと同じ形（`catalog/catalog.json` と `<id>-v<版>/<id>-<版>.tgz`）に書き出してビルドに入れ、コンテナの中の代わりの gh が、gasho-hub の `gh release download` に答えます。コンテナは外に出ないので、GitHub は読めません（GitHub のログインが要るプラグインの github・github-implement・github-review は、ステージでは GitHub を読めません。GitHub から clone することもできません）。AI を呼ぶもの（OK の予測、Conversession の会議）も、ステージには claude・codex が無いので、daemon の部分は動いても、答えは出ません
  - Gasho.Plugins が `pack` を持たないコミット（#327 より前）のときや、ビルドに失敗したときは、プラグインなしで上がります。理由は、Staging build のログの warning と、プラグインの画面（「このステージのビルドにはプラグインが入っていません（理由）」）に出ます
  - プラグインのビルドに要る SDK（`@4rtofl/gasho-plugin-sdk`）は、GitHub Packages の private のパッケージです。Staging build は、読み取りだけのトークン（GITHUB_TOKEN の `packages: read`）を、手順「Gasho.Plugins の依存」の `npm ci --ignore-scripts` にだけ渡します（`scripts/staging/plugins-deps.sh`）。依存のスクリプトとビルドは、トークンなしで動かします
- 15 分、人が触らない（動いているセッションも無い）と休みます。休むとコンテナが止まり、ディスクの中身（会話）も消えます。画面に「休止中」が出るので、「再開する」で起こします

### 利用者が用意するもの

マージのあとに、利用者が CF と GitHub で用意します。この PR の作業では、CF には何もしていません。

1. **ホスト名**：Worker が origin の `/` 全体を使うので、ほかのサイトのパスの下には置けません。workers.dev のままにするか、Workers のカスタムドメイン（例：`gasho-staging.4rtofl.org` のような 1 段のサブドメイン）を選びます。カスタムドメインにするときは、`infra/staging/wrangler.jsonc` に `routes`（`custom_domain: true`）を足す PR を出します
2. **R2 のバケット** `gasho-epic-staging`
3. **Discord の OAuth アプリ**：Redirect に `https://<ホスト>/auth/callback` を足します。スコープは `identify` だけです
4. **Worker の secret**（`npx wrangler secret put <名前>`。`infra/staging/` で）：`DISCORD_CLIENT_SECRET`、`SESSION_SECRET`（長い乱数）、`NOTIFY_TOKEN`（長い乱数。下の `STAGING_NOTIFY_TOKEN` と同じ値）、`CF_ANALYTICS_TOKEN`（管理ダッシュボードの費用の見込みに使う、分析 API の鍵。Account の **Account Analytics の読み取りだけ**に絞る。無いと、費用の欄に「鍵が無い」と出て、ほかの欄は動く）
5. **GitHub の Environment `staging`**（Worker のデプロイだけが使う）
   - secret `CLOUDFLARE_API_TOKEN`（Workers Scripts・Containers・Workers R2 Storage の編集だけ）と `CLOUDFLARE_ACCOUNT_ID`
   - 変数 `STAGING_ALLOWED_DISCORD_IDS`（入れる人の Discord のユーザー ID。カンマで区切る。人が増えたら足して、Staging deploy を手で動かす）と `STAGING_DISCORD_CLIENT_ID`
   - 変数 `STAGING_BILLING_DAY`：アカウントの請求の期間が始まる日（1〜28）。無いと 1 日として、費用の見込みの期間を決める
   - （無くてよい）変数 `STAGING_DO_NAMESPACE_IDS`・`STAGING_CONTAINER_APP_ID`：費用の見込みを絞る ID を手で入れるとき。ふつうは Staging deploy が引いて入れる（[infra/staging/README.md の「費用の見込み」](infra/staging/README.md#費用の見込み)）
6. **リポジトリの secret と変数**（Staging が R2 に上げ、受付に知らせるのに使う）
   - secret `STAGING_R2_ACCESS_KEY_ID`・`STAGING_R2_SECRET_ACCESS_KEY`：R2 の API トークン。バケット `gasho-epic-staging` の Object Read & Write だけに絞る
   - secret `STAGING_R2_ENDPOINT`：`https://<アカウントの ID>.r2.cloudflarestorage.com`
   - secret `STAGING_NOTIFY_TOKEN`：Worker の `NOTIFY_TOKEN` と同じ値
   - 変数 `STAGING_URL`：`https://<ホスト>`
   - secret `STAGING_DISCORD_WEBHOOK_URL`（#706）：知らせる Discord のチャンネルの Webhook の URL。チャンネルの「チャンネルの編集」→「連携サービス」→「ウェブフック」で作り、「ウェブフック URL をコピー」した値を入れます。無いあいだは知らせず、notice を出します（上げるのは止めません）
   - secret `STAGING_DISCORD_MENTIONS`（#706）：GitHub のユーザー名と Discord のユーザー ID の対応。`totosuki=123…,yu1sh=456…` のように `名前=ID` を並べます（区切りはカンマ・空白・改行。名前は大文字と小文字を区別しません。ID は数字だけ。Discord の開発者モードで、ユーザーを右クリック→「ユーザー ID をコピー」）。無い人や、無いときは、メンションせずに名前を書きます。人が増えたら足します。Approve のあと止まった PR の知らせ（#1049）は `4rna-y` の組で送ります
7. **SDK のパッケージの Actions access**（#760）：GitHub のパッケージ `gasho-plugin-sdk`（4rtofl の Packages）の「Package settings」→「Manage Actions access」に、Gasho.Epic を Read で足します。無いと、Staging build がプラグインの依存を入れられず、プラグインなしで上がります

Webhook の URL と Discord のユーザー ID は、公開の Actions のログに出しません（はじめての知らせ・頼み直し・24 時間後の知らせ・Approve のあと止まった PR の知らせのどれでも）。対応の secret の中の 5 桁以上の数字はすべて `::add-mask::` で伏せ、書き間違えた組は数と位置だけを warning に出し、送るのに失敗したときは HTTP のステータスだけを出します。

鍵は、PR のコードが動く job（Staging build の `build`）には渡りません。R2 と受付の鍵は main の Staging（`workflow_run`）だけが、CF の API トークンは main への push の Staging deploy だけが使います。Staging build の判定（`plan`）は、main の scripts だけを動かし、Gasho Epic の App の読み取りだけのトークン（Pull requests・Issues）で PR と親を読みます（#965）。

### 管理ダッシュボード

`https://<ステージのホスト>/admin` で、枠ごとの PR・待ち行列・デプロイの一覧と、今の請求の期間の費用の見込みを見て、n（同時に起きている枠の数）を変え、デプロイを手で休ませる・破棄できます（#615・#631）。入れるのは、検証ステージと同じ許可の一覧の人です。n はデプロイし直さずに変わり、`max_instances` を超える値は断られます。

費用は、CF の分析 API から検証ステージの Worker・DO・コンテナ・R2 の使用量だけを読み、値段を掛けた**込みの量を引く前の額（上限の見込み）**です。込みの量はアカウントのほかの Worker と分け合っていて、ほかの使用量を読まないので引いていません。細かいところは [infra/staging/README.md の「管理ダッシュボード」](infra/staging/README.md#管理ダッシュボードadmin)にあります。

### インスタンスの大きさ

モックを入れた構成（gasho-daemon・gasho-hub・gasho-web・Caddy）を Docker で測り、lite（1/16 vCPU・256 MiB・2 GB）にしました。

| 測ったとき | メモリー |
|---|---|
| 起動のあと、何もしていない | RSS で Caddy 45〜50 MB・gasho-hub 33〜36 MB・gasho-daemon 9〜11 MB・gasho-web 7〜11 MB |
| 画面を開き、Claude Code・Codex・Antigravity のモックで 4 セッションを動かして会話した最大 | cgroup の memory.peak で 119〜120 MiB（うちファイルのキャッシュ約 73 MiB、anon 約 33 MiB） |

lite と同じ制限（`--cpus 0.0625 --memory 256m`）でも、起動から画面が返るまで約 17 秒で、会話もできました。ビルド（`bundle.tar.gz`）は 33 MiB、展開すると 70 MiB です。

方式は既定（`default`）のままにしています。`durable_object` の方式ならスナップショットで休む前の状態を残せますが、`max_instances` が書けず（wrangler が断る）、同時に動くコンテナの上限を CF の設定で抑えられなくなるためです。休むと状態は消え、起きるたびに見本の会話が入り直します。
