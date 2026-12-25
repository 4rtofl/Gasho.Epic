<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# 検証ステージ（infra/staging）

Epic の PR の検証ステージの入口の Worker・受付の Durable Object・枠のコンテナと、管理ダッシュボード（`/admin`）です（#614・#623・#615・#631）。流れと、利用者が用意するものは、Gasho.Epic の [docs/staging.md](../../docs/staging.md) にあります。

## 作り

| ファイル | 役目 |
|---|---|
| `src/index.ts` | 入口の Worker。Discord の認証、`/<番号>/` での PR の切り替え、受付への問い合わせ、コンテナへの中継、workflow の口（`/_staging/api/`） |
| `src/route.ts` | パスの振り分け。Worker 自身の口は `/auth/`・`/_staging/`・`/admin`。hub の受付用の口（`/staging/`）は外から通さない |
| `src/admin.ts` | 管理ダッシュボード（`/admin`）の画面。枠・待ち行列・デプロイ・費用の見込みと、n を変える・休ませる・破棄するフォーム |
| `src/costs.ts` | 費用の見込み（Cloudflare に依らない）。値段の定数 `PRICES`（出典と確かめた日はコメント）、請求の期間、分析 API への問い合わせと値段の掛け算 |
| `deploy/ids.ts` | Staging deploy が、デプロイの前とあとに、DO の名前空間とコンテナのアプリの ID を引く（費用を絞るのに使う） |
| `dev/fake-services.ts` | 手元で試すための Discord と分析 API の偽物。デプロイしない |
| `src/auth.ts` | Discord OAuth（`identify` だけ）、許可の一覧、署名した cookie |
| `src/reception.ts`・`src/schedule.ts` | 受付の DO（名前 `main` の 1 つ）。枠・待ち行列・PR ごとの状態・起きていた時間。決めることは `schedule.ts`（Cloudflare に依らない）にある。alarm で 1 分ごとに、起きている枠の gasho-hub に `GET /staging/idle` を聞き、15 分触られていなければ休ませる |
| `src/slot.ts` | 枠のコンテナ（PR ごとの DO `pr-<番号>`）。受付が起こす・休ませる。コンテナは外に出られず、`builds.internal` だけを、自分の PR と sha のビルドで R2 から答える |
| `container/` | コンテナ。起動のたびに R2 のビルド（`bundle.tar.gz`）を取り、gasho-hub・gasho-web・gasho-daemon（モック。AI は呼ばず、入力欄の「/」でシナリオを選べる。書き方は Gasho.Daemon の `docs/mock-agents.md`）を起動し、Caddy で 1 つの口（8080）にまとめる。起動のはじめに、裏で `node` を一度読み込む（下の「[プラグイン](#プラグイン)」の daemon の部分）。gasho-hub・gasho-web・gasho-daemon・Caddy のどれかが止まるとコンテナを止める（次の要求で枠が起動し直す）が、読み込みが終わっても失敗しても止めない。`GET /web/update` は Caddy が答える（下の「[版](#版)」）。プラグインは下の「[プラグイン](#プラグイン)」 |

受付の DO の口（管理ダッシュボードが使う）：`list()`、`setN(n)`（1 から `max_instances` までの整数。超える値は断る。デプロイし直さずに変わる）、`sleep(pr)`、`remove(pr)`。

## 版

gasho-hub は、gasho-web と gasho-daemon の版を見て Beta 機能を有効にします。各リポジトリの main のソースの番号は古いままなので（リリースのときに、コミットせずに書き込む）、`scripts/staging/build.sh` は、ビルドの前に、その PR がリリースされるときの版を submodule のソースに書き込みます（`scripts/staging/version.ts`。#688）。

- 系列は、ビルドする PR の `versions.json` の `series`。最後のリリースは、各リポジトリのタグ（`daemon-v*`・`hub-v*`・`web-v*`）を `git ls-remote` で読む。公開のリポジトリなので、鍵は要らない
- 系列が最後のリリースより新しければ `<series>.0`、同じなら z + 1。各リポジトリの `scripts/release.ts` の `nextVersion`（変更があるとき）と同じ決め方。変更の無いリポジトリも z + 1 にする
- 書き込みは、各リポジトリのリリースと同じ `node scripts/release.ts apply` に任せる。版の書き場所が変わっても、ここは直さずに済む
- 系列が最後のリリースより古い、タグが読めない、書き込めない、ビルドしたものの `version` が書き込んだ版と違う、のどれかなら、ビルドを落とす
- 入れた版は `manifest.json` の `versions` に残る。コンテナのログの `staging: build:` の行でも見られる

設定の画面の「Web」の行は、`GET /web/update` を読みます。gasho-web は、ブラウザーの登録を `GASHO_HUB_URL`（ステージの外向きの URL）に聞きますが、コンテナは外に出られません。そのため、この読み取りだけは Caddy が、gasho-web の版と「検証ステージなので、ここからは更新できません。」を答えます（`container/entrypoint.sh`）。形は、Gasho.Web の `WebUpdateInfo` です。

## プラグイン

ステージのプラグインの画面には、その PR の Gasho.Plugins が指すコミットのプラグインが並びます（#760）。

- ビルド：`scripts/staging/build.sh` が、Gasho.Plugins で `npm rebuild`・`npm run build` のあと `node scripts/release.ts pack <出力>`（4rtofl/Gasho.Plugins#327）を流し、リリースと同じ形のファイルを、tarball の `plugins/<リリース>/<ファイル>` に入れる（`plugins/catalog/catalog.json` と `plugins/<id>-v<版>/<id>-<版>.tgz`）。`manifest.json` の `commits` に Gasho.Plugins のコミット、`plugins` に入ったかどうかが残る
- 依存：SDK（`@4rtofl/gasho-plugin-sdk`）は GitHub Packages の private のパッケージで、npmjs には無い。依存を入れるのは `scripts/staging/plugins-deps.sh` だけで、読み取りだけのトークン（`NODE_AUTH_TOKEN`）を見るのも、それだけ。`npm ci --ignore-scripts` で、依存のスクリプトは動かさない（あとで build.sh がトークンなしで `npm rebuild` する）。Gasho.Plugins の `.npmrc` は、入れるあいだ脇に置き、トークンは `//npm.pkg.github.com/` にだけ送る。CI では、Staging build の手順「Gasho.Plugins の依存」が、GITHUB_TOKEN（`packages: read`）で動かす
- 入らないとき：Gasho.Plugins のコミットに `pack` が無い（#327 より前）、依存を入れられない、ビルドか `pack` に失敗した、のどれかなら、プラグインなしで上げる。Web・Hub・Daemon は止めない。理由は、ビルドのログの `::warning::`、tarball の `plugins/.unavailable`、コンテナのログの `staging: no plugins:` の行、プラグインの画面（「このステージのビルドにはプラグインが入っていません（理由）。」）に出る
- 代わりの gh（`container/gh`）：コンテナは外に出られないので、gasho-hub の `gh release download <リリース> --repo <…> --pattern <ファイル> --output <出力>` に、`/opt/gasho/plugins/<リリース>/<ファイル>` を写して答える（ステージのプラグインの出どころは 1 つなので、`--repo` は見ない）。無いファイルには、gh と同じく `release not found` で失敗する（gasho-hub が「リリースが見つかりません。」と出す）。ほかのコマンドには「検証ステージでは GitHub につながりません」と答えて失敗する（`gh --version` だけは答える）。PATH には置かず、`GASHO_GH_BIN` で gasho-hub と gasho-daemon に渡す
  - gasho-daemon にも渡すのは、gasho-daemon が gh を、セットアップの確かめ（`gh --version`・`gh auth status`）、「GitHub から clone」、プラグインの `ctx.github`、自動処理の GitHub の読み取りに使うため。渡さないと「gh が見つかりません」になるが、渡すと、どれも「検証ステージでは GitHub につながりません」と分かる文で失敗し、セットアップは「GitHub CLI：ログインしていません」の注意になる
- daemon の部分：イメージに Node.js 24 を入れ（`node` だけ。npm は入れない）、gasho-daemon を `GASHO_PLUGINS=none` なしで起動する。gasho-daemon は、プラグインの daemon の部分を PATH の `node` で動かす（`node daemon.js`）
  - gasho-daemon は、daemon の部分の起動を 10 秒しか待たない（Gasho.Daemon の `plugin_host.rs` の `READY`）。起きたばかりのコンテナでは、初めての `node`（約 120 MB）をまだ読んでいないディスクから読むので、一度目の起動が間に合わないことがある（#824 の見立て）。そのため、`entrypoint.sh` は起動のはじめに、裏で `/usr/local/bin/node` を最後まで読み、`node -e 0` を一度動かす。待たないのでステージが上がるのは遅らせず、かかった秒数はコンテナのログの `staging: node read in <秒>s` の行に出る（失敗したら `staging: could not read node` の行）
- 外には出ないまま（`src/slot.ts` の `enableInternet = false`）。コンテナに鍵は置かない
- メモリーと CPU：コンテナは `basic`（1/4 vCPU・1 GiB）。wasm の daemon の部分は、初めて動かすときに gasho-daemon が component を機械語にするので、CPU とメモリーが要る。いちばん大きいカンバンは、手元の Docker で `basic` と同じ大きさに絞ると 161 秒で動き、1/16 vCPU・256 MiB では 10 分たっても用意が終わらない（#1725）。結果は `$XDG_CACHE_HOME` の下に残るが、コンテナのディスクは起きるたびに新しくなるので、起きたあとはもう一度用意が要る。wasm でない daemon の部分は、1 つごとに Node.js のプロセスが 1 つ増える（手元で測った値は #760 の PR にある）

## 管理ダッシュボード（`/admin`）

検証ステージと同じ Discord のログインと許可の一覧で入ります。一覧（`/_staging/`）からもリンクがあります。

- 枠：起きている枠ごとに、PR と起きてからの時間。空いている枠の数
- 待ち行列：待っている PR と、待ち始めてからの時間
- デプロイ：PR ごとに、上げた sha・時刻・状態・起きていた時間の合計。「休ませる」「破棄する」（破棄は受付から消すだけで、R2 のビルドは消さない。PR が閉じるか Approve がそろうと、workflow が消す）
- n を変える：受付の DO が持つ数なので、デプロイし直さずに変わる。`max_instances`（`wrangler.jsonc`）を超える値は断る。減らしても起きている枠は止めず、休むのを待つ
- 費用の見込み（下）

フォームは、ほかのサイトから送れません（`Origin` を確かめる。cookie も `SameSite=Lax`）。操作は Worker のログに、誰がしたかと一緒に残ります。

### 費用の見込み

今の請求の期間（`BILLING_DAY` の日から翌月の同じ日まで、UTC）の、期間の初めから今までの額と、同じ調子で期間の終わりまで使ったときの額を出します。

- CF の GraphQL の分析 API から、**検証ステージの分だけ**を読みます。Worker はスクリプトの名前（`gasho-epic-staging`）、R2 はバケットの名前、DO は名前空間の ID（Reception・Slot）、コンテナはアプリの ID で絞ります。アカウントのほかの Worker の使用量は読みません
- 値段を掛けた、**込みの量を引く前の額（上限の見込み）**です。込みの量（Workers Paid の 1,000 万リクエストなど）はアカウントのほかの Worker と分け合っていて、ほかの使用量を読まないので引きません。請求の情報（支払い・請求書）も読みません
- 値段は `src/costs.ts` の `PRICES` にまとめてあります。出典（CF の料金のページ）と確かめた日はそのコメントにあります。値段が変わったら、ここだけ直します
- 出す項目：Workers（リクエスト・CPU 時間）、DO（リクエスト・WebSocket の受信・稼働時間・SQLite の行）、コンテナ（メモリー・CPU・ディスク・外への転送）、R2（Class A・B の操作・保存量）
- DO のリクエストはスクリプトの名前で絞るので、名前空間の ID が無くても出ます。稼働時間（分析 API の `duration`。128 MB として数えた GB 秒）と SQLite の行は、名前空間の ID で絞ります。DO の保存量は、分析 API が名前空間で絞れない（`durableObjectsStorageGroups` に `namespaceId` のフィルターが無い）ので出しません
- 残したこと：コンテナの値（`containersUsageAdaptiveGroups` の `allocatedMemory`・`allocatedDisk` がバイト秒、`cpuTimeSec` が秒、`txBytes` がバイト）は、CF のドキュメントのとおりに数えています。データがまだ無く、実際の値では確かめていないので、最初のデプロイのあとに、CF のダッシュボードのコンテナの使用量と比べて確かめます
- 分析 API の鍵（`CF_ANALYTICS_TOKEN`）が無いときは「鍵が無い」と出し、ほかの欄は動きます。ID が無い欄や、分析 API が断った欄は「出せません」と理由を出し、ほかの欄は出します

DO の名前空間とコンテナのアプリの ID は、Staging deploy が、デプロイの鍵（もとから Workers のスクリプトとコンテナを読める）で、デプロイの前とあとに引きます（`deploy/ids.ts`）。Worker の変数 `DO_NAMESPACE_IDS_AUTO`・`CONTAINER_APP_ID_AUTO` に入れ、デプロイで変わったとき（初めてのデプロイなど）だけ、引き直した値でもう一度デプロイします。引けなくても workflow は落ちず、notice を出します。

手で入れるとき（引けないときや、上書きしたいとき）は、GitHub の Environment `staging` の変数 `STAGING_DO_NAMESPACE_IDS`（Reception と Slot の ID をカンマで区切る）と `STAGING_CONTAINER_APP_ID` に入れます。引いた値より優先します。ID は次で調べます：

- DO の名前空間：CF のダッシュボードの Workers & Pages → Durable Objects で、スクリプト `gasho-epic-staging` の `Reception` と `Slot` の ID。または `curl -H "Authorization: Bearer <鍵>" https://api.cloudflare.com/client/v4/accounts/<アカウントの ID>/workers/durable_objects/namespaces`
- コンテナのアプリ：`npx wrangler containers list`（`infra/staging/` で）の `gasho-epic-staging-slot` の ID

workflow の口（`Authorization: Bearer <NOTIFY_TOKEN>`）：

| 要求 | 何をするか |
|---|---|
| `POST /_staging/api/deployments` `{"pr": <番号>, "sha": "<40 桁>"}` | R2 にビルドがあれば、受付に登録する（休んだ状態で） |
| `DELETE /_staging/api/deployments/<番号>` | 受付から消す。`{"removed": true/false}` |
| `POST /_staging/api/deployments/<番号>/sleep` | 休ませる |
| `GET /_staging/api/deployments` | 受付の状態 |

## 試験

```sh
cd infra/staging
npm ci
npm run typecheck
npm test
```

Gasho.Epic の CI（必須のチェック `scripts`）が、同じことを確かめます。

## 手元で試す

CF には何もしません。`wrangler dev` と Docker だけで試します。

1. ビルドを作る（Go・Rust・Node が無ければ、ビルド用のイメージで）

   ```sh
   git submodule update --init Gasho.Daemon Gasho.Hub Gasho.Web Gasho.Plugins
   docker build -t gasho-staging-builder -f scripts/staging/builder.Dockerfile scripts/staging
   # プラグインの SDK を読むトークン（read:packages）。たとえば gh auth token（gh auth refresh -s read:packages で足す）
   export NODE_AUTH_TOKEN=$(gh auth token)
   docker run --rm -e NODE_AUTH_TOKEN -v "$PWD:/src" -w /src gasho-staging-builder scripts/staging/build.sh out/staging 999 "$(printf 'f%.0s' {1..40})"
   ```

   `-e NODE_AUTH_TOKEN` は、値をコマンドに書かずに、手元の環境からコンテナに渡します。build.sh は、はじめに環境から外し、`scripts/staging/plugins-deps.sh`（Gasho.Plugins の `npm ci --ignore-scripts`）にだけ渡します。トークンが無いと、プラグインなしでビルドします（warning が出ます）。Gasho.Plugins の `node_modules` は、`plugins-deps.sh` が入れたもの（`node_modules/.gasho-staging-deps` がある）を使い回すので、Gasho.Plugins の依存を変えたら `node_modules` を消します

   版の書き換えが submodule に残ります。戻すときは `git submodule foreach 'git checkout -- .'`（submodule のほかの変更も消えます）。手元の `versions.json` の系列が最後のリリースより古いと、ビルドは落ちます（main を取り込む）

2. `infra/staging/.dev.vars` を書く（git には入らない）。Discord の代わりに、手元で答える偽物を立ててもよい（`DISCORD_BASE`）

   ```
   DISCORD_CLIENT_ID=...
   DISCORD_CLIENT_SECRET=...
   SESSION_SECRET=dev-session-secret
   NOTIFY_TOKEN=dev-notify-token
   ALLOWED_DISCORD_IDS=<自分の Discord のユーザー ID>
   ```

   偽物は `node dev/fake-services.ts`（`127.0.0.1:8790`）で立ちます。Discord の代わりに `DISCORD_BASE=http://127.0.0.1:8790`（入る人の ID は `FAKE_DISCORD_ID`、既定 `100000000000000001`）、分析 API の代わりに次を書くと、`/admin` の費用に作り物の使用量が出ます。**手元の wrangler のログインで、本物の分析 API を呼ばないでください。**

   ```
   CF_GRAPHQL_URL=http://127.0.0.1:8790/graphql
   CF_ANALYTICS_TOKEN=dev
   CF_ACCOUNT_ID=00000000000000000000000000000000
   DO_NAMESPACE_IDS_AUTO=11111111111111111111111111111111,22222222222222222222222222222222
   CONTAINER_APP_ID_AUTO=a1b2c3d4-0000-4000-8000-000000000001
   ```

   `.dev.vars` は、`wrangler dev` を起動し直さないと読み直されません

3. 手元の R2 に置き、`wrangler dev` を起動して、受付に登録する

   ```sh
   cd infra/staging
   npx wrangler r2 object put gasho-epic-staging/pr/999/ffff…ffff/bundle.tar.gz --file ../../out/staging/bundle.tar.gz --local
   npx wrangler dev
   curl -X POST -H 'authorization: Bearer dev-notify-token' localhost:8787/_staging/api/deployments -d '{"pr":999,"sha":"ffff…ffff"}'
   ```

4. `http://localhost:8787/999/` を開く。管理ダッシュボードは `http://localhost:8787/admin`

コンテナから手元の機械へのつながりをファイアウォールが止めている機械では、`wrangler dev` がコンテナを起動できません（`bridge.rs … overloaded: operation timed out`）。そのときは、コンテナを `docker run` で起動し、`.dev.vars` に `DEV_CONTAINER_URL` と `DEV_HUB_URL` を書くと、枠はそのコンテナにつなぎます。起こす・休ませるは印を付けるだけで、コンテナは止まりません。

```sh
docker build -t gasho-staging-slot infra/staging/container
docker run -d --name gs-slot -p 127.0.0.1:18080:8080 -p 127.0.0.1:17742:7742 -v "$PWD/out/staging:/bundle:ro" \
  -e GASHO_STAGING_PR=999 -e GASHO_STAGING_SHA=ffff…ffff \
  -e GASHO_STAGING_ORIGIN=http://localhost:8787 -e GASHO_HUB_ALLOW_ORIGINS=http://localhost:8787 gasho-staging-slot
# .dev.vars に足す
DEV_CONTAINER_URL=http://127.0.0.1:18080
DEV_HUB_URL=http://127.0.0.1:17742
```

`DEV_CONTAINER_URL` は手元の試しのためだけのものです。デプロイする Worker には設定しません。
