<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# 検証ステージ

Epic の PR の画面を、マージの前にブラウザーで触って確かめる場です。[#1742](https://github.com/4rtofl/Gasho.Epic/issues/1742) で消します。CF の Workers・Durable Objects・Containers・R2 で動きます。中身は [`infra/staging/`](../infra/staging/)（入口の Worker・受付の DO・枠のコンテナ）、[`scripts/staging/`](../scripts/staging/)（判定とビルド）、[`staging-build.yml`](../.github/workflows/staging-build.yml)・[`staging.yml`](../.github/workflows/staging.yml)・[`staging-deploy.yml`](../.github/workflows/staging-deploy.yml) です。作りと手元での試し方は [infra/staging/README.md](../infra/staging/README.md) にあります。

## 対象ときっかけ

- 対象：ラベル `staging` を付けた Epic の PR です。`staging:skip` を付けると外せます。親の Issue に前から `ui-ux` があり、Gasho.Web・Gasho.Hub・Gasho.Daemon・Gasho.Plugins のどれかに sub-issue がある Epic の PR には、Draft が外れて最初のビルドが終わると、bot が `staging` を付けます。新しい Issue には `ui-ux` が付かない（[#1741](https://github.com/4rtofl/Gasho.Epic/issues/1741)）ので、上げたいときは人が `staging` を付けます
- Draft が外れたとき・head が変わったとき：Staging build が、鍵なしで、PR の submodule が指すコミット（マージ前の sub PR の head も）から daemon・hub・web とプラグインをビルドし、main の Staging が R2 に置いて受付に知らせ、head にステータス `staging`（Details がステージ）を付けます。bot が、ステージの URL と上がっているコミットを PR に 1 つのコメントで書き、上げ直すと書き換えます
- `staging` の付いていない Draft の PR を開いた・push したとき：何も動かしません（[#1694](https://github.com/4rtofl/Gasho.Epic/issues/1694)）。Draft は上げず、上がっている PR には必ず `staging` が付いているので、破棄するものもありません。Draft を外す・PR を閉じる・人が `staging` や `staging:skip` を付け外しすると、Draft でも判定が動きます
- 判定を飛ばした Staging build は、同じ PR の動いているビルドを取り消さず、そのあとの Staging も動きません
- 今の中身に Approve がそろったとき・PR が閉じたとき・`staging:skip` が付いたとき：受付と R2 から消し、`staging` とコメントを「破棄した」にします
- ステージのアプリは、その PR がリリースされるときの版を名乗ります。出るときの版のまま確かめるためです（[#688](https://github.com/4rtofl/Gasho.Epic/issues/688)）
- 入口の Worker は、main への push で `infra/staging/` が変わったときに Staging deploy がデプロイします
- 鍵がまだ無いあいだは、どの workflow も落ちずに飛ばし、notice を出します

## Discord への知らせ

`review:human` の PR について、Discord のチャンネルに Webhook で知らせます（[`scripts/staging/discord.ts`](../scripts/staging/discord.ts)）。送ったことは bot のコメントの隠し行に残し、送れなかったときは次の回に送り直します。メンションするのは下の人だけです。

- **はじめて上がったとき**（破棄のあとにまた上がったときも）：「レビューをお願いします」と、今レビューを頼まれている人のうち、今の中身にまだ Approve していない人をメンションします
- **Request changes のあとに直しが入ったとき**：Request changes が残っている人に「もう一度レビューをお願いします」と、変わった sub PR を送ります。中身が変わり、ステージに上がっているものが今の中身を持つときだけで、1 つの Request changes に 1 回です
- **24 時間レビューが無いとき**：今もレビューを頼まれていて、最後の知らせのあとにレビューを出していない人に、24 時間ごとに送ります。知らせのあとに頼まれた人には、次の回にすぐ送ります
- **Approve のあと止まったとき**：Approve の要る Epic の PR（[`scripts/lib/epic-approval.ts`](../scripts/lib/epic-approval.ts) の `approvalNeeded`）が、今の中身の Approve から 1 時間たってもマージされないと、@4rna-y にだけ、止まっている訳（`epic-acceptance` の説明）を知らせ、24 時間ごとに知らせ直します。ステージに上がっているかは問いません。承認の時刻は、Epic の bot が本文に書く隠し行 `gasho-epic-approved`（[`scripts/epic/approved.ts`](../scripts/epic/approved.ts)）で見ます

破棄された PR、`review:human` か `staging` の無い PR、`staging:skip` の PR、Approve がそろった PR には、はじめの 3 つを送りません。2 つめ以降は、Epic の 10 分ごとの見直しのあとに Staging の job `remind` が見ます。Webhook の URL と Discord のユーザー ID は、Actions のログに出しません。

## 開き方

- `https://<ステージのホスト>/<PR の番号>/` を開きます。Discord でログインし、許可の一覧に載っている人だけが入れます
- 画面は origin の `/` で動くので、**同じブラウザーで同時に開ける PR は 1 つだけです。** 別の PR を開くと切り替わり、前の PR の画面の保存（localStorage など）は消えます。今の PR は、画面の端の「検証ステージ · PR #<番号>」で分かります
- エージェントは Gasho.Daemon のモック（`GASHO_MOCK_AGENTS=1`）で、AI は呼びません。入力欄で「/」を打つと、モックのシナリオが並びます。書き方は 4rtofl/Gasho.Daemon の `docs/mock-agents.md` にあり、見たい状態のシナリオが無ければ Gasho.Daemon に足します
- プラグインは、PR の Gasho.Plugins が指すコミットのものを入れられます。コンテナは外に出られないので、GitHub を読むものと AI を呼ぶものは答えを出せません
- 同時に起きている枠は n（既定 2）までで、埋まっていれば待ち行列に入ります
- 15 分触らないと休み、会話も消えます。「再開する」で起こします

## 利用者が用意するもの

1. **ホスト名**：Worker が origin の `/` 全体を使うので、ほかのサイトのパスの下には置けません。workers.dev のままか、Workers のカスタムドメイン（1 段のサブドメイン）にします。カスタムドメインは `infra/staging/wrangler.jsonc` に `routes`（`custom_domain: true`）を足す PR で入れます
2. **R2 のバケット** `gasho-epic-staging`
3. **Discord の OAuth アプリ**：Redirect に `https://<ホスト>/auth/callback`。スコープは `identify` だけ
4. **Worker の secret**（`infra/staging/` で `npx wrangler secret put <名前>`）：`DISCORD_CLIENT_SECRET`、`SESSION_SECRET`（長い乱数）、`NOTIFY_TOKEN`（長い乱数。`STAGING_NOTIFY_TOKEN` と同じ値）、`CF_ANALYTICS_TOKEN`（費用の見込みに使う。Account Analytics の読み取りだけ）
5. **GitHub の Environment `staging`**（Worker のデプロイだけが使う）
   - secret `CLOUDFLARE_API_TOKEN`（Workers Scripts・Containers・Workers R2 Storage の編集だけ）と `CLOUDFLARE_ACCOUNT_ID`
   - 変数 `STAGING_ALLOWED_DISCORD_IDS`（入れる人の Discord のユーザー ID をカンマで区切る。足したら Staging deploy を手で動かす）と `STAGING_DISCORD_CLIENT_ID`
   - 変数 `STAGING_BILLING_DAY`：請求の期間が始まる日（1〜28。無ければ 1）
   - （無くてよい）変数 `STAGING_DO_NAMESPACE_IDS`・`STAGING_CONTAINER_APP_ID`（[infra/staging/README.md の「費用の見込み」](../infra/staging/README.md#費用の見込み)）
6. **リポジトリの secret と変数**
   - secret `STAGING_R2_ACCESS_KEY_ID`・`STAGING_R2_SECRET_ACCESS_KEY`：バケット `gasho-epic-staging` の Object Read & Write だけの R2 の API トークン
   - secret `STAGING_R2_ENDPOINT`：`https://<アカウントの ID>.r2.cloudflarestorage.com`
   - secret `STAGING_NOTIFY_TOKEN`：Worker の `NOTIFY_TOKEN` と同じ値
   - 変数 `STAGING_URL`：`https://<ホスト>`
   - secret `STAGING_DISCORD_WEBHOOK_URL`：知らせるチャンネルの Webhook の URL（「チャンネルの編集」→「連携サービス」→「ウェブフック」）。無いあいだは知らせません。main の macOS の確かめの見張り（[`macos-main.yml`](../.github/workflows/macos-main.yml)）も、ここに送ります
   - secret `STAGING_DISCORD_MENTIONS`：GitHub のユーザー名と Discord のユーザー ID の対応（`totosuki=123…,yu1sh=456…`。区切りはカンマ・空白・改行）。人が増えたら足します。Approve のあと止まった PR の知らせは `4rna-y` の組で送ります
7. **SDK のパッケージの Actions access**：GitHub のパッケージ `gasho-plugin-sdk` の「Package settings」→「Manage Actions access」に、Gasho.Epic を Read で足します。無いと、プラグインなしで上がります

鍵は、PR のコードが動く job（Staging build の `build`）には渡りません。R2 と受付の鍵は main の Staging（`workflow_run`）だけが、CF の API トークンは main への push の Staging deploy だけが使います。

## 管理ダッシュボード

`https://<ステージのホスト>/admin` で、枠ごとの PR・待ち行列・デプロイと、今の請求の期間の費用の見込みを見て、n を変え、デプロイを手で休ませる・破棄できます。入れるのは、検証ステージと同じ許可の一覧の人です。n はデプロイし直さずに変わり、`max_instances` を超える値は断られます。費用は、込みの量を引く前の上限の見込みです（[infra/staging/README.md の「管理ダッシュボード」](../infra/staging/README.md#管理ダッシュボードadmin)）。

## インスタンスの大きさ

[`basic`](https://developers.cloudflare.com/containers/platform-details/limits/)（1/4 vCPU・メモリー 1 GiB・ディスク 4 GB）です。wasm のプラグインは、初めて動かすときに component を機械語にするので、そのあいだ CPU とメモリーが要ります。手元の Docker で同じ大きさに絞り、いちばん大きいカンバンの component で測って決めました（#1725）。

| 大きさ | カンバンの用意 |
|---|---|
| 1/16 vCPU・256 MiB（前の大きさと同じ） | 10 分たっても終わらない |
| 1/4 vCPU・1 GiB（`basic` と同じ） | 161 秒で動く |

機械語にした結果はコンテナのディスクに残り、同じ component の 2 回目からは使い回します。ただし、コンテナのディスクは起きるたびに新しくなるので、休んだステージが起きたあとは、もう一度この用意が要ります。

方式は `default` です。`durable_object` では `max_instances` が書けないためです。
