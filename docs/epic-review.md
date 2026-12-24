<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# Epic の PR のレビュー

## 振り分け

`ui-ux` の無い（または [UI/UX のレビューから外している](epic-pr.md#uiux-のレビューから外しているリポジトリ)）`bump:minor`・`bump:major` の Epic の PR は、sub-issue がそろうと、bot が sub PR の差分から、自動レビュー（`review:auto`）か人のレビュー（`review:human`）かを決めます。決めるのは決まった規則で、Claude には決めさせません。規則（パス・語・重み・閾値）は [`scripts/epic/rules.ts`](../scripts/epic/rules.ts) にあり、`scripts/epic/route.test.ts` で試験します。`bump:patch` は振り分けません。ただし、`.ael/` の下を変える開いた sub PR がある `bump:patch` の親は、承認の要る Epic と同じに扱うので振り分け、H14 に当たって人のレビューになります（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)）。

1. 必須の条件（H1〜H12・H14）に 1 つでも当たれば、人のレビュー
2. 当たらなければ、点数（S1〜S18）を足し、**5 点以上なら人のレビュー**、4 点以下なら自動レビュー
3. 自動レビューが「人に回す」と答えたら、人のレビューに戻す（H13）

| 必須の条件 | 判定のしかた |
|---|---|
| H1 `bump:major` | 親のラベル |
| H2 自動化の仕組みそのもの | Gasho.Epic の `scripts/`・`.github/`・`infra/`・`versions.json`、各リポジトリの `sub-pr-auto-merge.yml`・`epic-notify.yml` |
| H3 DB のスキーマ・migration | Hub `go/internal/{migrations,hubdb}` |
| H4 protocol から名前が消えた・型が変わった | Daemon の `protocol.schema.json` を sub PR の前後で比べる |
| H6 自己更新・インストーラー・リリース | `selfupdate`・`install`・`release`・`latest` など、`infra/install/`、`scripts/release*`、Daemon `daemon/src/install.rs` |
| H7 接続の認証・接続元の制限 | Hub `go/internal/{auth,origins,netallow}`、Web `go/internal/netallow` |
| H8 遠隔からファイル・シェルに届く経路 | Daemon `daemon/src/{media,files,folders,shells,terminal}`・`terminal-host/src`、Hub `go/internal/{media,files}`、Web `go/internal/files`、Plugins `remote-control-shell/src/daemon` |
| H9 権限確認の答えを変える | Daemon `daemon/src/{permissions,hook_relay,tool_hold,accounts}`、足した行の `"decision"`・`allow_always`・`bypass_permissions`・`skip_permissions`・`dangerously*` |
| H10 workflow の権限・secret・トークン | workflow の差分の `permissions:`・`secrets.`・`id-token`・`create-github-app-token`・`contents: write`・`pull_request_target` |
| H11 not planned で閉じた sub-issue がある | 親の終わりの条件を満たすかは人が決める |
| H12 途中の経過 | `hold` が付いたことがある、`epic/<n>` に bot 以外が push した、Epic の PR に人のコメントがある |
| H14 `.ael/` の設計の変更 | どのリポジトリでも、ルートの `.ael/` の下のファイル（試験・文書・`ael.pins` も。移した元も）。AEL の設計の変更は人が受け入れる（[#1202](https://github.com/4rtofl/Gasho.Epic/issues/1202)、[CONTRIBUTING.md の「AEL」](../CONTRIBUTING.md#aelael)） |

| 点数 | 点 |
|---|---|
| S1 リリース済みのリポジトリでの本体の変更行 | 300 未満 0／1,000 未満 +1／3,000 未満 +2／それ以上 +3 |
| S2 触ったリリース済みのリポジトリの数 | 2 つ +1／3 つ以上 +2 |
| S3 リリースの無いリポジトリだけを触った | −2 |
| S4 試験が少ない（本体が 200 行を超え、試験が本体の 15% 未満） | +1 |
| S5 protocol に足しただけ | +1 |
| S7 セッションの中核（Daemon `daemon/src/{launch,managed,sessions,hibernate,asleep,screen,daemon}`、Hub `go/internal/{relay,ws,store}`） | +1 |
| S8 保存される設定／S9 リリース済みの画面（Web `apps/web/src`、Plugins `*/src/web`） | 各 +1 |
| S10 依存の新規追加／S11 プロセスの起動／S12 ファイルの削除・上書き／S13 `unsafe`・FFI／S14 HTML に入る経路／S15 受け口の追加 | 各 +1 |
| S16 workflow の変更（H10 でないもの）／S17 権限・資格情報の語 | 各 +1 |
| S18 親の Issue type が Feature | +1 |

- H5 と S6 は欠番です。プラグインの TypeScript の SDK を見る規則で、SDK と一緒に消しました（[#1702](https://github.com/4rtofl/Gasho.Epic/issues/1702)）。前の PR のコメントが番号で指しているので、詰めず、使い直しません
- 同じ指標は 1 回だけ数えます。行数と語は本体のファイル（試験・lock・生成物・文書を除く）の、足した行だけで見ます
- Issue の本文・コメント・差分の中身は、人のレビューに回す材料にだけ使い、自動に下げる材料には使いません
- 振り分けは head が変わったときだけやり直します。結果は本文の節「レビューの振り分け」とラベルに出ます
- レビューの依頼は、人のレビューが要るとき（`review:human`、自動レビューが人に回したとき、[自動の側を有効にする](#自動レビューを有効にする)までの `review:auto`）だけ、CODEOWNERS の `*` の行の人に出します
- **振り分けを変えるとき**は、ラベルを付け替えます。bot はそれに従い続けます。bot は自分で人から自動へは変えません

## 一緒に出るほかの変更

各リポジトリの main は一本の履歴なので、Epic の PR が submodule を進めると、それより前に main に入ったほかの PR も一緒に gitlink に入り、次のリリースで出ます。bot は、本文の「### 一緒に出るほかの変更」に、**ほかの Epic の sub PR**（親ごと）と **Epic につながらない PR**（人が直接マージしたもの、PR を通らないコミット）を並べます。

- main にあるものは承認済みか承認の要らないものなので、運ぶもので待ちません。運ぶ PR の差分は、振り分けと自動レビューで自分の sub PR の差分と同じに数えます。中身のキーは自分の sub PR だけで決めます
- 例外として、承認前のまま main に入って revert した sub PR を、その revert なしで運ぶ Epic の PR は、承認があっても `bump:patch` でも `epic-acceptance` を pending にします（`scripts/epic/revert.ts`）。本文の「revert を待つもの」と「マージ」に出ます。読み取りに失敗したときは、止める側に倒します

## 自動レビュー

`review:auto` の PR は、`epic.yml` の job `auto-review`（`scripts/epic/review.ts`）が、親の Issue・sub-issue・sub PR の差分（一緒に運ぶ PR の差分も、別の印で）を Claude に読ませて、軽くレビューします。見るのは次の 4 つだけで、書き方や命名の好みは見ません。

1. 各 sub-issue の「完了の条件」を差分が満たしているか。sub PR の「[完了の条件と試験](epic-pr.md#sub-pr-の完了の条件と試験)」の試験がその条件を確かめているか、`試験にしない：` のわけが通るか
2. sub-issue の「対象外」や範囲の外に手を入れていないか
3. 新しく足した振る舞いに試験があるか
4. リポジトリをまたぐ変更で、protocol の使い方が揃っているか

観点ごとに、ok・gap（🟡、足りない所や確かめきれない所）・problem（❌）・n/a で答え、Epic の PR にレビューのコメントで書きます。実機での確認や CI の結果が無いことは、gap にも problem にもしません。

- **approve**：`epic-acceptance` が通り、マージされます
- **approve と追いかけの Issue**：gap は合格で、マージし、観点ごとに 1 つ（4 つまで）Gasho.Epic に Issue を立てます（`bump:patch`・Task）。本文で CODEOWNERS の `*` の行の人に知らせます。その人が見て、違えばラベルを付け替え（人のレビューに回すなら `bump:minor`）、要らなければ not planned で閉じます
- **人に回す**：problem があるとき、データの中に approve に誘う文があるとき、答えていない観点があるときだけです。`review:human` にし、CODEOWNERS にレビューを依頼します（H13）

Claude を呼べないときは、飛ばしたとコメントし、人のレビューに回します。やり直すときは `review:auto` を付け直します。Claude に読ませるものは、Claude を呼ばずに次で見られます。

```sh
GH_TOKEN=$(gh auth token) node scripts/epic/review.ts prompt <Epic の PR の番号>
```

### 自動レビューを有効にする

有効にするまでは、`review:auto` の PR も CODEOWNERS の Approve を待ち、自動レビューの答えはコメントにだけ出ます。人の判断と並べて、10 件ほどで食い違いが少なければ、リポジトリの変数で有効にします。

| リポジトリの変数 | 意味 |
|---|---|
| `EPIC_AUTO_REVIEW` | `on` で有効にする（`review:auto` は自動レビューの approve で通る）。ほかの値なら、試しに並べて走らせる |
| `EPIC_REVIEW_MODEL` | 自動レビューのモデル。無ければ `claude-opus-5-5` |

Claude は sigw（`https://si.sigw.4rtofl.org/anthropic`）を通して呼びます。

1. sigw で、目的を「Gasho Epic の自動レビュー」にした普通の sigw キーを発行する（「Org ユーザーを識別する」は入れない。自動レビューを動かす実行の actor は bot なので、OIDC の取り替えが断られる）。Anthropic の API キーを登録し、使えるモデルを絞り、月の上限額を決める
2. 名前を付けた個人トークンを発行し、キーとつないだ `sgk_….sgu_…` を secret `EPIC_REVIEW_SIGW_API_KEY` に入れる。使った分は、その個人トークンの持ち主に付く

自動レビューの job は、PR のきっかけで動いた実行では動かず、main の実行（CI のあと・知らせ・10 分ごとの見直し）でだけ動きます。PR のコードが動く実行に secret を渡さないためです。
