# Gasho に貢献する

Gasho の 7 つのリポジトリ（Gasho.Epic・Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Mobile・Gasho.GPUI・Gasho.Plugins）に変更を入れるときの決まりです。決まりの元はこのファイル 1 つで、各リポジトリの CONTRIBUTING.md と AGENTS.md は、ここを指します（[#257](https://github.com/4rtofl/Gasho.Epic/issues/257)）。

bot の仕組みと入れ方、細かい規則は [README](README.md) にあります。ここには、貢献する人が守ることと、Issue を立ててから変更がリリースに出るまでの流れを書きます。

## 流れ

1. Gasho.Epic に、テンプレートから Issue を立てる（親の Issue）
2. トリアージの bot が、変更の大きさ（`bump:*`）を決め、変更が要るリポジトリごとに sub-issue を立てる
3. sub-issue に取りかかる。自分を Assign し、Status を「In progress」にする
4. そのリポジトリにブランチを作り、PR（sub PR）を出す。必須のチェックが通ると、自動でマージされる
5. bot が、Gasho.Epic に submodule を進める PR（Epic の PR）を開いている。sub-issue がすべて閉じると、`bump:*` とレビューの振り分けに従ってマージされる
6. Epic の PR がマージされると、次の 15 分ごとの起動で、各リポジトリのリリースが出る
7. Feature（`beta` の付いた Issue）なら、Beta に出たあと、bot が「Beta の判定：<元の題>」の Issue を立てる。使ったコントリビューターが、正規版・プラグイン・改善・廃止を決め、判定のあとの作業に `triage` を付ける。流れは README の「[Beta 機能の流れ](README.md#beta-機能の流れ)」にあります

## Issue

### 立てる

- Issue は、Gasho.Epic にだけ立てます。どのリポジトリの変更でも、1 つのリポジトリの中で閉じる変更でも同じです（[#6](https://github.com/4rtofl/Gasho.Epic/issues/6)）。各リポジトリには Issue を立てません
- テンプレート（「変更の提案」「不具合」）から立てます。空の Issue は立てられません。トリアージの bot が、テンプレートの項目を手がかりにするためです
- ほかのリポジトリの Issue は、`4rtofl/Gasho.Hub#1` のように、リポジトリ名を付けて書きます。`#1` だけだと、そのリポジトリの Issue を指します

### トリアージ

テンプレートから立てると、`triage` のラベルが付きます。`triage` が付くと、トリアージの bot が次をします。

- 変更の大きさを決めて、`bump:major`・`bump:minor`・`bump:patch` のどれかと、Issue type を付ける
- 変更が要るリポジトリごとに sub-issue を立て、親の Issue につなぐ。sub-issue にも同じ `bump:*` を付ける
- 決めきれないときは、sub-issue を立てずに、コメントで聞く
- Feature と決めた Issue には `beta` を付ける。Feature は Beta 機能として出し、使ってから正規版・プラグイン・改善・廃止を決める（#263）。流れは README の「[Beta 機能の流れ](README.md#beta-機能の流れ)」にあります。Feature を立てるときは、テンプレートの「仮説」と「確かめ方」を書きます

bot が動くのは、Gasho.Epic で triage 以上の権限がある人が `triage` を付けたときだけです。それ以外の人が立てた Issue は、メンテナーが付け直すのを待ちます。やり直すときは、`triage` を外して付け直します。人が付けた `bump:*` は、bot が上書きしません。詳しくは README の「[Issue のトリアージ](README.md#issue-のトリアージ)」にあります。

### いくつかの Issue を束ねる

いくつかの親の Issue を束ねる親は、題の先頭に `[EpicGames]` を付け、ラベル `EpicGames` を付けます。束ねる親の sub-issue は、Gasho.Epic の親の Issue です。順番と、どのリポジトリが先に入るかは、親の Issue に書きます。

### 担当する

Issue に取りかかるときは、作業を始める前に、作業する sub-issue に自分を Assign し、Status を「In progress」にします。親の Issue（Gasho.Epic の Issue）も、最初の sub-issue に取りかかるときに、同じようにします。誰がどれを進めているかを、Issue の一覧から分かるようにするためです。

Status は Issue の「Status」で、組織 4rtofl のどのリポジトリでも同じ 7 つの値（Backlog・Todo・In progress・In review・Done・Not planned・Duplicate）を使います。コマンドで行うときは、次のようにします（`<リポジトリ>` と `<番号>` を置き換える）。

```sh
gh issue edit <番号> -R 4rtofl/<リポジトリ> --add-assignee @me
gh api graphql \
  -f query='mutation($issue: ID!) { setIssueStatus(input: {issueId: $issue, statusId: "IS_kgAE"}) { clientMutationId } }' \
  -f issue="$(gh issue view <番号> -R 4rtofl/<リポジトリ> --json id -q .id)"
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

### コミット

- エージェントが書いたコミットには、そのエージェントの trailer を付けます。Claude Code なら `Co-Authored-By:` と `Claude-Session:` です
- マージは squash だけです。PR のコミットは、1 つにまとめて main に入ります

## レビューとマージ

レビューは、各リポジトリの PR（sub PR）ではなく、Gasho.Epic の Epic の PR でまとめてします（[#175](https://github.com/4rtofl/Gasho.Epic/issues/175)）。

### sub PR

- 必須のチェックが通ると、人が見ずに自動でマージされます（[#180](https://github.com/4rtofl/Gasho.Epic/issues/180)）。`bump:*` は問いません。Approve は要りません
- 対象は、同じリポジトリのブランチから既定のブランチへの、Draft でない PR で、閉じる Issue がすべてそのリポジトリの sub-issue のものです。ほかの PR は、人が見てマージします
- 止めたいときは、Draft にするか、自動マージを外します
- 仕組みと入れ方は、README の「[sub PR の自動マージ](README.md#sub-pr-の自動マージ)」にあります

### Epic の PR

親の Issue が立つと、bot が Gasho.Epic にブランチ `epic/<親の番号>` の PR（Epic の PR）を開きます。sub PR がマージされるたびに、bot が submodule をそのマージのコミットに進めます。`epic/<親の番号>` は bot が作り直すので、手で push しません。

- ステータス `epic-acceptance` は、sub-issue がすべて、各リポジトリの main に入った PR で閉じると通ります
- sub-issue がすべて main に入ると、bot が Draft を外し、親の `bump:*` で分かれます
  - `bump:patch`：必須のチェックが通ると、人が見ずにマージされます
  - `bump:minor`・`bump:major`（`bump:*` の無い親も）：bot が、決まった規則で、自動レビュー（`review:auto`）か人のレビュー（`review:human`）に振り分けます。`review:human` では、[`.github/CODEOWNERS`](.github/CODEOWNERS) の人の、今のコミットへの Approve が要ります。`review:auto` では、Claude の自動レビューが approve すると通ります（自動の側を有効にするまでは、`review:human` と同じく Approve を待ちます）
- レビューの依頼は、人のレビューが要るときだけ、bot が CODEOWNERS の `*` の行の人に出します。`review:human` のとき、自動レビューが人に回したとき、自動の側を有効にするまでの `review:auto` のときです。自動の側が有効な `review:auto` と、`bump:patch` では、依頼は届きません（#238 で承認が要る `bump:patch` は、`bump:minor`・`bump:major` と同じく扱います）
- GitHub は、Draft が外れた PR で、変わったファイルの CODEOWNERS の owner に、自動でレビューを依頼します。Epic の PR は bot が出すので、そのままでは `review:auto` でも `*` の行の人に依頼が届きます。そこで CODEOWNERS では、Epic の PR が変えるファイル（6 つの submodule の gitlink と `versions.json`）に owner を置かない行を、`*` の行より後ろに置いています（[#301](https://github.com/4rtofl/Gasho.Epic/issues/301)）。GitHub は最後に当てはまった行を使い、owner の無いファイルには依頼を出しません。bot が依頼先と承認する人を読むのは `*` の行だけなので、この行を足しても変わりません
- 振り分けを変えるときは、ラベル `review:auto`・`review:human` を付け替えます
- 止めたいときは、PR に `hold` のラベルを付けます。bot は Draft を外さず、自動マージを有効にしません。やめるときは、PR を閉じます

#238 で、Epic の PR が、ほかの Epic の承認前の sub PR を運ぶときも、承認を要るようにします（`bump:patch` でも、承認が付くまで通りません）。

振り分けの規則（必須の条件 H1〜H13、点数 S1〜S18、閾値）と、自動レビューが見る観点は、README の「[Epic の PR のレビューの振り分け](README.md#epic-の-pr-のレビューの振り分け)」にあります。

### 自動レビューの追いかけの Issue

自動レビューは、4 つの観点ごとに、ok・gap（足りない所や確かめきれない所）・problem・n/a で答えます。gap は合格で、追いかけの Issue になります（観点ごとに 1 つ、4 つまで）。人のレビューに回すのは、problem があるときなど、README の「[自動レビュー](README.md#自動レビュー)」に書いた場合だけです（[#273](https://github.com/4rtofl/Gasho.Epic/issues/273)）。

gap があって「approve と追いかけの Issue」になると、Epic の PR はマージされ、足りない所が Gasho.Epic の Issue として立ちます。この Issue には `triage` を付けず、本文で CODEOWNERS の人に知らせます。bot が読んだ差分から立てた Issue が、人を通らずにトリアージと自動マージまで進まないようにするためです。知らせを受けた人が中身を見て、進めるなら `triage` を付けます。要らなければ、not planned で閉じます。

### Gasho.Epic の PR

Gasho.Epic の PR は、bot の `epic/` のブランチのもののほかは、自動ではマージされません。必須のチェックが通ったあと、人がマージします。

## リリース

リリースは、Gasho.Epic の main の submodule が指すコミット（gitlink）からだけ出ます（[#232](https://github.com/4rtofl/Gasho.Epic/issues/232)）。

- sub PR が各リポジトリの main に入っても、それだけではリリースに出ません。gitlink を進める Epic の PR がマージされるまで待ちます
- リリースを出すリポジトリ（Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.GPUI・Gasho.Plugins）の `release.yml` は、Cloudflare の Worker が 15 分ごとに起動します。gitlink が前のリリースから進んでいれば、gitlink のコミットにタグを打って出します。各リポジトリの main にはコミットを push しません
- 版の上げ方（x.y.z と、x.y を揃える系列）は、README の「[版](README.md#版)」にあります。リリースの細かい動きは、各リポジトリの README の「リリース」の節にあります

### チャネル（Beta と Stable）

利用者に届く版は、Beta と Stable の 2 つのチャネルに分かれます（[#261](https://github.com/4rtofl/Gasho.Epic/issues/261)）。

- Beta：上の流れで出た版は、すべて Beta に届きます。既定のチャネルは Beta です
- Stable：Gasho.Epic のルートの `stable.json` に書いた版の組が届きます。Beta で配った版の組を、人が選んで格上げします。格上げは、人が `stable.json` を書き換える PR を出し、必須のチェックが通ったあとにマージして行います。Publish する bot はありません
- `stable.json` の形と CI が確かめること、格上げの手順は、README の「[チャネル（Beta と Stable）](README.md#チャネルbeta-と-stable)」と「[Stable を Publish する](README.md#stable-を-publish-する)」にあります

## main のルールセット

7 つのリポジトリの main は、ルールセットで次のように守ります。

- PR を通さずに push できません。Approve は必須にしません（レビューは Epic の PR でします）
- 下の必須のチェックが通るまで、マージできません
- main の削除と強制 push はできません
- マージは squash だけです。merge と rebase は、リポジトリの設定でも切ってあります
- マージしたあと、PR のブランチは自動で消えます。Gasho.Epic だけは、bot が `epic/<n>` を作り直すので、消しません

## 各リポジトリの必須のチェック

main のルールセットが求めるチェックです。手元で確かめるコマンドは、各リポジトリの CONTRIBUTING.md にあります。

| リポジトリ | 必須のチェック | CONTRIBUTING.md |
|---|---|---|
| Gasho.Epic | `epic-acceptance`・`scripts`（`stable.json` を変えない PR でも、`stable.json` を確かめる） | このファイル。手元では `npm ci` のあと `npm run typecheck`・`npm test`・`GH_TOKEN=$(gh auth token) node scripts/stable/main.ts` |
| Gasho.Daemon | `fmt`・`clippy (linux-x64)`・`test (linux-x64)`・`darwin-arm64` | [Gasho.Daemon](https://github.com/4rtofl/Gasho.Daemon/blob/main/CONTRIBUTING.md) |
| Gasho.Hub | `go`・`install-worker`・`scripts (linux-x64)`・`native (linux-x64)`・`gasho-web`・`package`・`tarball (linux-x64)`・`install.sh (linux-x64)`・`update (linux-x64)`・`darwin-arm64` | [Gasho.Hub](https://github.com/4rtofl/Gasho.Hub/blob/main/CONTRIBUTING.md) |
| Gasho.Web | `go`・`install-worker`・`install.sh (darwin-arm64)`・`install.sh (linux-x64)`・`test`・`typecheck`・`update (darwin-arm64)`・`update (linux-x64)`・`web:build` | [Gasho.Web](https://github.com/4rtofl/Gasho.Web/blob/main/CONTRIBUTING.md) |
| Gasho.Mobile | `Android のテストとビルド`・`iOS のテストとビルド`・`デスクトップのテスト` | [Gasho.Mobile](https://github.com/4rtofl/Gasho.Mobile/blob/main/CONTRIBUTING.md) |
| Gasho.GPUI | `fmt`・`clippy (linux-x64)`・`test (linux-x64)`・`darwin-arm64`・`windows-x64` | [Gasho.GPUI](https://github.com/4rtofl/Gasho.GPUI/blob/main/CONTRIBUTING.md) |
| Gasho.Plugins | `plugins`・`UI/UX review` | [Gasho.Plugins](https://github.com/4rtofl/Gasho.Plugins/blob/main/CONTRIBUTING.md) |

Gasho.Epic の `epic-acceptance` は、`epic/` のブランチの PR では上の「Epic の PR」の条件で、ほかの PR では CI が終わったあとに bot が success で付けます。

## この決まりを変えるとき

このファイルは、貢献の流れを変える変更と一緒に直します。流れが変わったのにこのファイルが古いままだと、決まりと実際がずれていきます（[#297](https://github.com/4rtofl/Gasho.Epic/issues/297)）。

貢献の流れに入るのは、次のものです。

- Issue のテンプレートとトリアージ
- ラベル
- Status
- ブランチと PR の書き方
- sub PR の自動マージ
- Epic の PR の振り分けと自動レビュー
- リリースとチャネル
- main のルールセットと必須のチェック
- 各リポジトリの手元で確かめるコマンド

これらを変えるときは、次のようにします。

- 流れを変える Issue では、Gasho.Epic の sub-issue で、このファイルを直します。直す PR は、流れを変える PR と同じ Epic の PR で入れます。トリアージの bot も、流れを変える Issue には、このファイルを直す Gasho.Epic の sub-issue を立てます
- 各リポジトリの必須のチェックや、手元で確かめるコマンドを変えるときは、そのリポジトリの CONTRIBUTING.md と、このファイルの「[各リポジトリの必須のチェック](#各リポジトリの必須のチェック)」の表も直します
