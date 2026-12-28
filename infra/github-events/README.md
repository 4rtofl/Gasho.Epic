<!--
SPDX-FileCopyrightText: 2026 4rtofl

SPDX-License-Identifier: MPL-2.0
-->

# gasho-github-events

各リポジトリの Issue が立った・閉じた・開き直したことを、Gasho.Epic の bot（[`epic.yml`](../../.github/workflows/epic.yml)）に知らせる Cloudflare Worker（[4rtofl/Gasho.Epic#1800](https://github.com/4rtofl/Gasho.Epic/issues/1800)）。各リポジトリにあった `epic-notify.yml` の代わりである。GitHub Actions では、API を 1 回呼ぶだけの知らせも、重い job と同じ列でランナーを待つ。Worker なら待たない。

GitHub App「Gasho Triage」の webhook を受けて、次の順に動く。

1. POST でなければ 405 を返す
2. `X-Hub-Signature-256` を、受け取った本文と secret の `GITHUB_WEBHOOK_SECRET` で確かめる。無い・合わないときは 401 を返す。合うまで、本文は読まない
3. `issues` の `opened`・`closed`・`reopened` で、4rtofl の Gasho.Epic 以外のリポジトリのものだけを扱う。ほかは、何もせずに 200 を返す
4. App の秘密鍵で JWT を作り、webhook に入っている installation のトークンをもらう。トークンは、Gasho.Epic の Contents の書き込みだけに絞る
5. Gasho.Epic に `repository_dispatch`（`event_type` は `sub-issue-changed`、`client_payload` は `repo` と `number`）を送り、200 を返す。トークンをもらえない・送れないときは、理由をログに出して 502 を返す

送り直しはしない。取りこぼした知らせは、10 分ごとの見直し（[`infra/release-trigger`](../release-trigger) が起動する）が拾う。

App の JWT とトークンの処理は、`infra/release-trigger` と同じもの（[`infra/lib/github-app.ts`](../lib/github-app.ts)）を使う。直したら、両方の Worker をデプロイする。

GitHub Actions で同じ知らせを送っていた各リポジトリの `epic-notify.yml` は、この Worker が本番で動いたのを確かめたあとに消した。sub-issue の出来事を知らせるのは、この Worker である。

## 準備（人が行う）

順番は、1. 秘密鍵を作る → 2. デプロイする → 3. App の webhook を設定する → 4. 確かめる。先に `npx cf auth login` でログインしておく。

Cloudflare のアカウントは、4rtofl の Org のもの（`infra/release-trigger` と同じ）を使う。`cf` には、Org 用のログイン（プロファイル）を `--profile` で、Org のアカウントの ID を `CLOUDFLARE_ACCOUNT_ID` で、コマンドごとに指す。ログインの名前は人ごとに違うので、`npx cf auth list` で確かめる。Org のログインではアカウントが 2 つ以上見えることがあり、指さないと「More than one account available but unable to select one in non-interactive mode」で止まる。ID は秘密ではないが、ここには書かない。次で読む。

```sh
npx cf auth list
npx cf accounts list --profile <ログインの名前>
```

下のコマンドの `<アカウントの ID>` と `<ログインの名前>` には、ここで確かめたものを入れる。

### 1. 秘密鍵を作る

4rtofl の Settings → Developer settings → GitHub Apps → Gasho Triage の Private keys で、Generate a private key を押すと、鍵の `.pem` が落ちてくる。今の鍵（各リポジトリの Actions の secret `TRIAGE_APP_PRIVATE_KEY`）は使い続けるので、消さない。App は鍵を複数持てる。

### 2. デプロイする

変更が Gasho.Epic の main に入ってから、main を手元に取って行う。PR のブランチからはデプロイしない。

初めてのデプロイでは、secret 2 つを `--secrets-file` で一緒に渡す。まだ無い Worker には `cf workers secrets update` で先に入れられず、secret の無いままの `cf deploy` は「required secrets have not been set」で断られるためである。次のコマンドは、鍵を PKCS#8 に変換し（GitHub がくれる PKCS#1 のままでは、Worker の WebCrypto が読めない）、webhook の secret を新しく作り、2 つを自分だけが読める一時ファイルに入れて渡し、終わったら消す。

```sh
git switch main && git pull
cd infra/github-events
npm ci
(
  umask 077
  secrets=$(mktemp)
  trap 'rm -f "$secrets"' EXIT
  export WEBHOOK_SECRET=$(openssl rand -hex 32)
  openssl pkcs8 -topk8 -nocrypt -in <落とした鍵>.pem |
    node -e 'console.log(JSON.stringify({ GITHUB_APP_PRIVATE_KEY: fs.readFileSync(0, "utf8"), GITHUB_WEBHOOK_SECRET: process.env.WEBHOOK_SECRET }))' > "$secrets"
  CLOUDFLARE_ACCOUNT_ID=<アカウントの ID> npx cf deploy --profile <ログインの名前> --secrets-file "$secrets" && echo "webhook の secret: $WEBHOOK_SECRET"
)
```

最後に出る webhook の secret は、3 で App に入れる。どこにも控えなくてよい（失くしたら、下の「鍵と secret を替える」で作り直す）。落とした鍵のファイルは消す。

デプロイの出力に、Worker の URL（`https://gasho-github-events.<アカウントのサブドメイン>.workers.dev`）が出る。ブラウザで開いて `POST only` と出れば、動いている。

2 回目からは、`CLOUDFLARE_ACCOUNT_ID=<アカウントの ID> npx cf deploy --profile <ログインの名前>` だけでよい。secret は前のものが残る。

### 3. App の webhook を設定する

Gasho Triage の App の設定（1 と同じ画面）で行う。

1. General の Webhook で、Active にチェックを入れる
2. Webhook URL に、Worker の URL を入れる
3. Secret に、2 で出た webhook の secret を入れ、SSL verification は有効のまま、Save changes を押す
4. Permissions & events の Subscribe to events で、`Issues` にチェックを入れて保存する。権限は変えない（要る Issues と Contents は、もう Read and write になっている）

webhook は、App が入っているリポジトリの出来事だけが届く。4rtofl の Settings → GitHub Apps → Gasho Triage の Configure の Repository access に、Gasho.Epic と、知らせるリポジトリ（Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Plugins・Gasho.GPUI・Gasho.Mobile・Gasho.Senju・Gasho.Installer・Gasho.iOS・Gasho.Android）が入っていることを確かめる。リポジトリを増やすときも、ここに足す。

### 4. 確かめる

Gasho.Epic 以外のリポジトリで、親につながった sub-issue が閉じたあと、1 分以内に、Gasho.Epic の `Epic` が `repository_dispatch` で作られる。

```sh
gh run list -R 4rtofl/Gasho.Epic --workflow epic.yml --event repository_dispatch --limit 5
```

Worker が知らせたことは、Worker のログ（`CLOUDFLARE_ACCOUNT_ID=<アカウントの ID> npx cf observability tail --worker gasho-github-events --profile <ログインの名前>`）に `Gasho.Hub#12 closed: told Gasho.Epic` のような行が出ることと、App の Advanced の Recent Deliveries の返事（`told Gasho.Epic`）でも確かめられる。

### 独自のドメインにする

`workers.dev` の代わりに独自のドメインを使うときは、`cloudflare.config.ts` の `workersDev` を `false` にして、`domains: ["<ホスト名>"]` を足し（ドメインは、同じ Cloudflare のアカウントにあるもの）、デプロイしてから、App の Webhook URL を `https://<ホスト名>/` に変える。`test/index.test.ts` の設定の試験も直す。

## 動かないとき

App の設定の Advanced の Recent Deliveries に、送った webhook と Worker の返事が並ぶ。Redeliver で送り直せる。理由は、Worker のログ（Cloudflare のダッシュボードか、`CLOUDFLARE_ACCOUNT_ID=<アカウントの ID> npx cf observability tail --worker gasho-github-events --profile <ログインの名前>`）に出る。ログに、秘密鍵・secret・トークン・webhook の本文は出さない。

- Recent Deliveries に `issues` が無い：webhook が Active でない、`Issues` を購読していない、そのリポジトリが App の Repository access に入っていない（3 を見る）
- 200 で `ignored: …`：扱わない出来事だった。`ping`、ほかの action、Gasho.Epic 自身の Issue は、これで正しい
- 400：本文が JSON でない。webhook の Content type を `application/json` にする
- 401：App の Secret と、Worker の `GITHUB_WEBHOOK_SECRET` が合わない。下の「鍵と secret を替える」で、両方に同じ値を入れ直す
- 500 で `not set up`：Worker に `GITHUB_WEBHOOK_SECRET` が無い
- 502：Gasho.Epic に知らせられなかった。ログの行で見分ける
  - `GITHUB_APP_PRIVATE_KEY is a PKCS#1 key`・`is not a PKCS#8 PEM RSA key`：鍵を変換して入れ直す
  - `installation token of Gasho.Epic failed: HTTP 401`：鍵が、App の画面にある鍵のどれとも合わないか、`GITHUB_APP_CLIENT_ID` が違う
  - `installation token of Gasho.Epic failed: HTTP 422`（または 403）：App が Gasho.Epic に入っていないか、App の権限に Contents の Read and write が無い
  - `repository_dispatch to 4rtofl/Gasho.Epic failed: HTTP …`：トークンはもらえたが、送るのを断られた。GitHub の返事が後ろに出る

急いで止めるときは、App の Webhook の Active を外す。Epic の PR の更新は、10 分ごとの見直しで続く。

## 鍵と secret を替える

秘密鍵：App の画面で新しい鍵を作り、変換して入れる。動いたのを確かめてから、App の画面で、この Worker の古い鍵だけを Delete する（`TRIAGE_APP_PRIVATE_KEY` の鍵を消すと、ほかの bot が止まる）。落とした鍵のファイルも消す。

```sh
openssl pkcs8 -topk8 -nocrypt -in <落とした鍵>.pem | CLOUDFLARE_ACCOUNT_ID=<アカウントの ID> npx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker gasho-github-events --type secret_text --profile <ログインの名前>
```

webhook の secret：新しい値を作って Worker に入れ、続けて同じ値を App の Secret に入れる。2 つがずれているあいだに届いた webhook は 401 になる。Recent Deliveries から送り直すか、10 分ごとの見直しに任せる。

```sh
secret=$(openssl rand -hex 32)
printf %s "$secret" | CLOUDFLARE_ACCOUNT_ID=<アカウントの ID> npx cf workers secrets update GITHUB_WEBHOOK_SECRET --worker gasho-github-events --type secret_text --profile <ログインの名前> && echo "$secret"
```

## テスト

```sh
npm ci
npm test
```

Gasho.Epic の CI（[`ci.yml`](../../.github/workflows/ci.yml) の必須のチェック `scripts`）も、ここで `npm ci` と `npm test` を流す。`npx cf build` で、デプロイするものを手元で作れる。
