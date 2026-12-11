# 検証ステージ（infra/staging）

Epic の PR の検証ステージの入口の Worker・受付の Durable Object・枠のコンテナです（#614・#623）。流れと、利用者が用意するものは、Gasho.Epic の [README の「検証ステージ」](../../README.md#検証ステージ)にあります。

## 作り

| ファイル | 役目 |
|---|---|
| `src/index.ts` | 入口の Worker。Discord の認証、`/<番号>/` での PR の切り替え、受付への問い合わせ、コンテナへの中継、workflow の口（`/_staging/api/`） |
| `src/route.ts` | パスの振り分け。Worker 自身の口は `/auth/`・`/_staging/`・`/admin`（#615 のために空けてある）。hub の受付用の口（`/staging/`）は外から通さない |
| `src/auth.ts` | Discord OAuth（`identify` だけ）、許可の一覧、署名した cookie |
| `src/reception.ts`・`src/schedule.ts` | 受付の DO（名前 `main` の 1 つ）。枠・待ち行列・PR ごとの状態・起きていた時間。決めることは `schedule.ts`（Cloudflare に依らない）にある。alarm で 1 分ごとに、起きている枠の gasho-hub に `GET /staging/idle` を聞き、15 分触られていなければ休ませる |
| `src/slot.ts` | 枠のコンテナ（PR ごとの DO `pr-<番号>`）。受付が起こす・休ませる。コンテナは外に出られず、`builds.internal` だけを、自分の PR と sha のビルドで R2 から答える |
| `container/` | コンテナ。起動のたびに R2 のビルド（`bundle.tar.gz`）を取り、gasho-hub・gasho-web・gasho-daemon（モック）を起動し、Caddy で 1 つの口（8080）にまとめる |

受付の DO の口（#615 の管理ダッシュボードが使う）：`list()`、`setN(n)`（`max_instances` まで。デプロイし直さずに変わる）、`sleep(pr)`、`remove(pr)`。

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
   git submodule update --init Gasho.Daemon Gasho.Hub Gasho.Web
   docker build -t gasho-staging-builder -f scripts/staging/builder.Dockerfile scripts/staging
   docker run --rm -v "$PWD:/src" -w /src gasho-staging-builder scripts/staging/build.sh out/staging 999 "$(printf 'f%.0s' {1..40})"
   ```

2. `infra/staging/.dev.vars` を書く（git には入らない）。Discord の代わりに、手元で答える偽物を立ててもよい（`DISCORD_BASE`）

   ```
   DISCORD_CLIENT_ID=...
   DISCORD_CLIENT_SECRET=...
   SESSION_SECRET=dev-session-secret
   NOTIFY_TOKEN=dev-notify-token
   ALLOWED_DISCORD_IDS=<自分の Discord のユーザー ID>
   ```

3. 手元の R2 に置き、`wrangler dev` を起動して、受付に登録する

   ```sh
   cd infra/staging
   npx wrangler r2 object put gasho-epic-staging/pr/999/ffff…ffff/bundle.tar.gz --file ../../out/staging/bundle.tar.gz --local
   npx wrangler dev
   curl -X POST -H 'authorization: Bearer dev-notify-token' localhost:8787/_staging/api/deployments -d '{"pr":999,"sha":"ffff…ffff"}'
   ```

4. `http://localhost:8787/999/` を開く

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
