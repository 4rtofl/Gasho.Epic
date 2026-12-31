<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# gasho-release-trigger

ソースは Gasho.Epic の `infra/release-trigger` に置く。旧モノレポ（4rtofl/Gasho.Legacy）の `infra/release-trigger` から、中身を変えずに移した（4rtofl/Gasho.Epic#813）。4rtofl/Gasho.Legacy のものは直さない。直すときは Gasho.Epic に PR を出す。CI（`.github/workflows/ci.yml`）が、ここの試験を流す。デプロイは自動ではなく、PR が main に入ったあとに手で行う（下の「3. デプロイする」）。

GitHub Actions のワークフローを、決まった時刻に動かす Cloudflare Worker。今は次の 9 つを動かす。

- Gasho.Daemon の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと
- Gasho.Hub の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと
- Gasho.Web の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと。画面（gasho-web）と、プラグインの SDK（`@4rtofl/gasho-plugin-sdk`、4rtofl/Gasho.Epic#98）を公開する
- Gasho.Plugins の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと。版の上がったプラグインと catalog.json を公開する
- Gasho.GPUI の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと
- Gasho.Senju の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと。ほかの Release の5分あと（毎時 5・20・35・50 分）に、別の Cron で動かす（4rtofl/Gasho.Epic#822。下の「[Gasho.Senju と Gasho.Installer の Release](#gashosenju-と-gashoinstaller-の-release)」）
- Gasho.Installer の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと。Gasho.Senju と同じ Cron で動かす（4rtofl/Gasho.Epic#1116）
- Gasho.iOS の Release ワークフロー（`.github/workflows/release.yml`）：15分ごと。ほかの Release の10分あと（毎時 10・25・40・55 分）に、Gasho.iOS だけの Cron で動かす（4rtofl/Gasho.Epic#1954。下の「[Gasho.iOS の Release](#gashoios-の-release)」）
- Gasho.Epic の Epic ワークフロー（`.github/workflows/epic.yml`）：10分ごと。submodule の更新の bot で、手で親の Issue につないだ sub-issue を拾う（GitHub には、つないだときに動くきっかけが無い。4rtofl/Gasho.Epic#26）。Release と別の Cron にしてあるので、こちらの起動が失敗しても Release は止まらない

GitHub Actions の `schedule` は、遅れたり動かなかったりする。Gasho でも、`schedule` で一度も動かなかった。そこで、Cloudflare の Cron Trigger でこの Worker を動かし、GitHub の API（`POST /repos/<リポジトリ>/actions/workflows/<ワークフロー>/dispatches`）で、main のワークフローを `workflow_dispatch` として起動する。どの Cron で何を動かすかは、`cloudflare.config.ts` の `env.DISPATCHES` に、Cron の式ごとに書く。式は `triggers` の `schedule` と同じ文字列にする。

GitHub は、GitHub App `gasho-release-cron-app` として呼ぶ。Cron が動くたびに、App の秘密鍵で JWT（10 分足らずで切れる）を作り、それで installation のトークン（1 時間で切れる）をもらう。トークンは、その Cron が起動するリポジトリと、Actions の書き込みだけに絞ってもらう。そのトークンで各ワークフローを起動する。JWT とトークンの処理は [`infra/lib/github-app.ts`](../lib/github-app.ts) にあり、[`infra/github-events`](../github-events) と一緒に使う。期限のあるトークンを Worker に置かないので、期限ごとに作り直す手間はない。

公開するかどうかは、ワークフローの中で決める。この Worker は起動するだけである。トークンをもらえなかったとき、GitHub が起動を断ったときは、例外を投げる。起動を断られたときは、同じ Cron のほかのワークフローはそれでも起動する（トークンをもらえなかったときは、その Cron のどれも起動しない）。Cloudflare のダッシュボードで、この Worker のログと Cron の実行結果を見るとわかる。

Gasho.iOS のほかの Release はどれも、各リポジトリの main の先頭ではなく、Gasho.Epic の main の submodule が指すコミット（gitlink）から出す（4rtofl/Gasho.Epic#232）。sub PR が main に入っても、Epic の PR がマージされるまでは公開されない。Epic の PR がマージされると、次の15分の区切りで公開される。Gasho.Plugins・Gasho.GPUI を足したこの設定は、両方の `release.yml` が gitlink から出す形になって（4rtofl/Gasho.Epic#232 の Epic の PR がマージされて）から、2026-12-09 にデプロイした。

Gasho.Daemon の `release.yml` は、4rtofl/Gasho.Daemon#23（PR は 4rtofl/Gasho.Daemon#27）で gasho-daemon を GitHub Releases に公開する形にした。この Worker は、その PR が Gasho.Daemon の main にマージされてからデプロイした。

### Gasho の Release は無い

Gasho（モノレポ）からは、もう何も公開しない。最後まで残っていたプラグインの SDK の公開も Gasho.Web に移り（4rtofl/Gasho.Epic#98）、Gasho の `release.yml` は消した。Gasho の E2E と、GashoPlugins の E2E も、この Worker からは起動しない。ポリレポに移ったあとの Gasho には App を入れないためである。

### ワークフローを足す

Gasho.Mobile などの Release や E2E は、それぞれのリポジトリにワークフローができたときに `env.DISPATCHES` に足す（Gasho.Hub と Gasho.Web の Release、Gasho.Epic の Epic は足した）。新しい時刻で動かすときは、`triggers` にも同じ式の `triggers.scheduled` を足す。

足す前に、そのリポジトリを App の Repository access に入れておく（下の「1. GitHub App」）。入っていないリポジトリを DISPATCHES に足すと、その Cron のトークンをもらえず、同じ Cron のほかの起動もすべて失敗する。トークンは Cron ごとにもらうので、落ちるのはそのリポジトリと同じ Cron の起動だけで、ほかの Cron は動く。App に入れるより先に足すリポジトリは、Gasho.Senju と Gasho.Installer、Gasho.iOS のように、ほかと別の Cron に置く（下）。

まだワークフローが無いリポジトリを先に足すときは、その項目に `mayBeMissing: true` を付ける。GitHub の 404 を失敗にせず、ログに書くだけにする。ワークフローが main に入ったら外す（外さないと、ワークフローの名前を変えたときなどの 404 に気付けない）。

### Gasho.Senju と Gasho.Installer の Release

Gasho.Senju と Gasho.Installer の Release は、ほかの5つの Release（`*/15 * * * *`）と別の Cron（`5,20,35,50 * * * *`）にしてある（Gasho.Senju は 4rtofl/Gasho.Epic#822、Gasho.Installer は 4rtofl/Gasho.Epic#1116 で足した）。この設定が Gasho.Epic の main に入ったときは、まだ次の 2 つがそろっていないためである。

- App の Repository access に Gasho.Senju と Gasho.Installer が無い。同じ Cron に置くと、その Cron のトークンをもらえず、ほかの5つの Release も起動しない。別の Cron なら、トークンをもらえずに落ちるのはこの Cron だけで、ほかの Release と Gasho.Epic の bot は動く。Cloudflare のログには、この Cron が15分ごとに `installation token of Gasho.Senju, Gasho.Installer failed: HTTP 422` で落ちたと出る。2 つは同じ Cron なので、App に片方しか無いあいだは、両方とも起動しない
- Gasho.Installer の main に `release.yml` が無い（4rtofl/Gasho.Epic#1116 の sub PR で入る）。そのため `mayBeMissing: true` を付けてあり、404 はログに書くだけにする。そのリポジトリの main に `release.yml` が入ったら外す（Gasho.Senju の main には入っている）

そのため、App に 2 つを入れる前にこの設定をデプロイしても、ほかのリリースは止まらない。2 つのリリースを動かすには、人が次の順で行う。

1. Gasho.Installer から、macOS の署名と公証の組織の Actions の secret（`APPLE_DEVELOPER_ID_P12`・`APPLE_DEVELOPER_ID_PASSWORD`・`APPLE_TEAM_ID`・`APPLE_NOTARY_KEY`・`APPLE_NOTARY_KEY_ID`・`APPLE_NOTARY_ISSUER_ID`）が見えるようにする（Gasho.Senju からは見えている）。見えるまでは、本当のリリースは macOS の job で落ちて出ない。最初のリリースを pre-release にするなら、Actions の変数 `SENJU_PRERELEASE`・`INSTALLER_PRERELEASE` を `true` にする（各リポジトリの CONTRIBUTING.md の「リリース」）
2. App の Repository access に `4rtofl/Gasho.Senju` と `4rtofl/Gasho.Installer` を足す（下の「1. GitHub App」）
3. main から `npx cf deploy` する（下の「3. デプロイする」）

App に 2 つが入り、2 つの main に `release.yml` が入れば、ほかと同じ `*/15 * * * *` にまとめてもよい。

### Gasho.iOS の Release

Gasho.iOS の `release.yml` は、iPhone の Gasho Canary を TestFlight に上げる（4rtofl/Gasho.Epic#1950）。ほかの Release と違い、Gasho.Epic の gitlink からは出さない。起動されるたびに、いちばん新しい Gasho.GPUI のリリース（`gpui-v*` のタグ）と、前に上げたときの印（Gasho.iOS のタグ）を比べ、Gasho.GPUI のバージョンが新しいか、Gasho.iOS の main が進んでいれば、組んで確かめてから上げる。どちらも同じなら、何もせずに成功で終わる。この Worker は、ほかと同じく起動するだけで、inputs は渡さない。

Gasho.iOS は、自分だけの Cron（`10,25,40,55 * * * *`）に置いてある（4rtofl/Gasho.Epic#1954）。この設定が Gasho.Epic の main に入ったときに、次の 2 つがそろっているとは限らないためである。

- App の Repository access に Gasho.iOS が無い。ほかの Cron に置くと、その Cron のトークンをもらえず、同じ Cron のほかの Release も起動しない（Gasho.Senju・Gasho.Installer の Cron に置いても同じ）。自分だけの Cron なら、トークンをもらえずに落ちるのはこの Cron だけで、ほかの Release と Gasho.Epic の bot は動く。Cloudflare のログには、この Cron が15分ごとに `installation token of Gasho.iOS failed: HTTP 422` で落ちたと出る
- Gasho.iOS の main に `release.yml` が無い（4rtofl/Gasho.iOS#26 で入る）。そのため `mayBeMissing: true` を付けてあり、404 はログに書くだけにする。Gasho.iOS の main に `release.yml` が入ったら外す

そのため、App に Gasho.iOS を入れる前にこの設定をデプロイしても、ほかのリリースは止まらない。Gasho.iOS のリリースを動かすには、人が次の順で行う。

1. App の Repository access に `4rtofl/Gasho.iOS` を足す（下の「1. GitHub App」）。変えられるのは、4rtofl のオーナーだけである
2. main から `npx cf deploy` する（下の「3. デプロイする」）
3. 次の区切り（毎時 10・25・40・55 分）のあと、`gh run list -R 4rtofl/Gasho.iOS --workflow release.yml` に `workflow_dispatch` の実行が並ぶのを確かめる

`release.yml` の実行が落ちたとき（上げる前の確かめが落ちた、上げられなかった）は、この Worker ではなく、Gasho.Epic の Actions（[`.github/workflows/macos-main.yml`](../../.github/workflows/macos-main.yml) の step、[`scripts/ios-release/`](../../scripts/ios-release/)）が、10 分ごとに Gasho.iOS の実行を読んで Discord に知らせる。Discord の Webhook の secret が Gasho.Epic にだけあるためである。同じ組（同じ Gasho.GPUI のタグと、同じ Gasho.iOS のコミット）の失敗は、最初の 1 回だけ知らせる。この Worker が起動できなかったこと（上の 422 や 404）は、Discord には出ない。Cloudflare のログで見る。

## 準備

### 1. GitHub App

使う App は `gasho-release-cron-app`（持ち主は 4rna-y の個人アカウント）。4rtofl に入れてあり、その入れた先（installation）の ID が `188211228` である。権限は Repository permissions の Actions の Read and write と、Metadata の Read だけにする。

App が入っているのは、4rtofl の Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Mobile・Gasho.GPUI・Gasho.Plugins・Gasho.Epic である（Gasho.Plugins は 4rtofl/Gasho.Epic#232 で足した）。Gasho.Senju と Gasho.Installer はまだ入っていない（上の「[Gasho.Senju と Gasho.Installer の Release](#gashosenju-と-gashoinstaller-の-release)」）。Gasho.iOS も、入っているかをまだ確かめていない（上の「[Gasho.iOS の Release](#gashoios-の-release)」）。App の Client ID と installation の ID は秘密ではないので、`cloudflare.config.ts` の `env`（`GITHUB_APP_CLIENT_ID`・`GITHUB_APP_INSTALLATION_ID`）に書いてある。

4rtofl の Settings → GitHub Apps → `gasho-release-cron-app` の Configure で、Repository access に `env.DISPATCHES` にあるリポジトリが全部入っていることを確かめる（今は `4rtofl/Gasho.Daemon`・`4rtofl/Gasho.Hub`・`4rtofl/Gasho.Web`・`4rtofl/Gasho.Plugins`・`4rtofl/Gasho.GPUI`・`4rtofl/Gasho.Senju`・`4rtofl/Gasho.Installer`・`4rtofl/Gasho.iOS`・`4rtofl/Gasho.Epic`。`4rtofl/Gasho.Senju` と `4rtofl/Gasho.Installer` は、まだ足していない。`4rtofl/Gasho.iOS` は、足したかをまだ確かめていない）。DISPATCHES にリポジトリを足すときは、先にここに足す。先に足せないときは、そのリポジトリを別の Cron に置く（上の「ワークフローを足す」）。

### 2. 秘密鍵を入れる

App の画面（4rna-y の Settings → Developer settings → GitHub Apps → `gasho-release-cron-app`）の Private keys で、Generate a private key を押すと、鍵の `.pem` が落ちてくる。この鍵は PKCS#1（`-----BEGIN RSA PRIVATE KEY-----`）で、Worker の WebCrypto は読めない。PKCS#8 に変換し、変換したものはファイルに残さずに、そのまま Worker の secret に入れる。

Cloudflare には `npx cf auth login` でログインしておく（wrangler のログインは引き継がれない）。

```sh
cd infra/release-trigger
openssl pkcs8 -topk8 -nocrypt -in <落とした鍵>.pem | npx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker gasho-release-trigger --type secret_text
```

入れたら、落とした鍵のファイルを消す。鍵は Worker の secret にあれば足りる。失くしても、App の画面で新しく作れる。PKCS#1 のまま入れてしまうと、Cron ごとに、変換の仕方を書いたエラーが Cloudflare のログに出る。

### 3. デプロイする

先に 2 の secret を入れてから、デプロイする。secret を入れる前にデプロイすると、次の Cron が鍵が無いために失敗する。

デプロイは、変更が Gasho.Epic の main に入ってから、main を手元に取って行う。PR のブランチからはデプロイしない（main と違うものが動いてしまう）。

```sh
git switch main && git pull
cd infra/release-trigger
npm ci
npx cf deploy
```

`npx cf observability tail --worker gasho-release-trigger` を開いておくと、次の15分の区切りで起動したことがわかる。GitHub 側では `gh run list -R 4rtofl/Gasho.Daemon --workflow release.yml` に、`workflow_dispatch` の実行が15分ごとに並ぶ。

### personal access token から移るとき

この Worker は以前、fine-grained personal access token を secret の `GITHUB_TOKEN` に入れて使っていた。App に移ったら、新しい Worker で Gasho.Daemon の Release が `workflow_dispatch` で起動したのを確かめてから、古いトークンを消す。

- GitHub の Settings → Developer settings → Personal access tokens → Fine-grained tokens で、そのトークンを Delete する
- Worker の secret からも消す：`npx cf workers secrets delete GITHUB_TOKEN --worker gasho-release-trigger`

## 失敗したとき

Cloudflare のダッシュボードで、この Worker のログ（または `npx cf observability tail --worker gasho-release-trigger`）を見る。

- `installation token of … failed: HTTP 401`：JWT が通っていない。Worker の鍵が、App の画面にある鍵のどれとも合わない（消した鍵を入れたままなど）か、`GITHUB_APP_CLIENT_ID` が違う。2 の手順で鍵を入れ直す
- `installation token of … failed: HTTP 404`：`GITHUB_APP_INSTALLATION_ID` が違うか、App が 4rtofl から外されている。4rtofl の Settings → GitHub Apps で、入れた先の URL の末尾の数字が `188211228` かを見る
- `installation token of … failed: HTTP 422`（または 403）：トークンを頼んだリポジトリが、App の Repository access に入っていないか、App の権限に Actions の Read and write が無い。1 の Repository access と権限を見る
- `workflow_dispatch of … failed: HTTP 403`・`HTTP 404`：トークンはもらえたが、起動を断られた。ワークフローのファイル名や、ワークフローが止められていないか（下の「公開を止める」）、Repository access を見る

## 公開を止める

Gasho.Epic の PR がマージされると、最長15分で公開される。マージしても公開したくないときは、そのリポジトリのワークフローを止める。

```sh
gh workflow disable release.yml -R 4rtofl/Gasho.Daemon   # 止める
gh workflow enable release.yml -R 4rtofl/Gasho.Daemon    # 戻す
```

止めているあいだも Worker は起動を頼むが、GitHub が断るので Cloudflare のログに失敗が出る（同じ Cron のほかのワークフローは起動する）。長く止めるときは、Cloudflare のダッシュボードでこの Worker の Cron を外す。ただし Cron を外すと、その Cron で動かすワークフローがすべて止まる。

## 鍵を替える

App の秘密鍵に期限は無い。漏れたかもしれないとき、また替えたいときは、次の順で替える。

1. App の画面の Private keys で、Generate a private key を押して新しい鍵を作る（古い鍵もしばらく使えたままになる）
2. 「2. 秘密鍵を入れる」と同じく、変換して `npx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker gasho-release-trigger --type secret_text` で入れ、落とした鍵のファイルを消す
3. 次の15分の区切りで、Gasho.Daemon の Release が `workflow_dispatch` で起動したのを確かめる
4. App の画面で、古い鍵を Delete する

## テスト

```sh
npm test
```

Gasho.Epic の CI（`.github/workflows/ci.yml` の必須のチェック `scripts`）も、ここで `npm ci` と `npm test` を流す。依存は Gasho.Epic のルートの `package.json` と分けてある。ルートの `npm ci` で cf や wrangler まで入らないようにするためである。

Worker の操作は `cf` で行うが、`cf build`（`cf deploy` が使う）が中で wrangler を呼ぶので、`devDependencies` に wrangler も残してある。
