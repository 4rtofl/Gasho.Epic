// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import { bindings, defineConfig, triggers } from "cf/config";

// GitHub Actions のワークフローを、Cloudflare の Cron から workflow_dispatch で動かす。
// 今は Gasho.Daemon・Gasho.Hub・Gasho.Web・Gasho.Plugins・Gasho.GPUI の Release（.github/workflows/release.yml。Gasho.Web のものはプラグインの SDK も公開する。
// どれも Gasho.Epic の main の submodule が指すコミットから出す。4rtofl/Gasho.Epic#232）を15分ごとに、Gasho.Senju と Gasho.Installer の Release を
// 15分ごとに（ほかの Release の5分あと。4rtofl/Gasho.Epic#822）、Gasho.iOS の Release（Gasho.GPUI のリリースを追いかけて TestFlight に上げる）を
// 15分ごとに（ほかの Release の10分あと。4rtofl/Gasho.Epic#1954）、Gasho.Epic の Epic（.github/workflows/epic.yml。submodule の更新の bot）を10分ごとに動かす。
// GitHub Actions の schedule は動かないことがあるため。README.md を参照
export default defineConfig({
	worker: {
		name: "gasho-release-trigger",
		compatibilityDate: "2026-11-01",
		entrypoint: "src/index.ts",
		workersDev: false,
		observability: {
			enabled: true,
		},
		triggers: [
			triggers.scheduled({ schedule: "*/15 * * * *" }),
			triggers.scheduled({ schedule: "5,20,35,50 * * * *" }),
			triggers.scheduled({ schedule: "10,25,40,55 * * * *" }),
			triggers.scheduled({ schedule: "*/10 * * * *" }),
		],
		env: {
			// GitHub を呼ぶ GitHub App（gasho-release-cron-app）の Client ID（JWT の iss）と、4rtofl に入れた先（installation）の ID。どちらも秘密ではない
			GITHUB_APP_CLIENT_ID: bindings.text("Iv23liFXQyM9f7I8rrbi"),
			GITHUB_APP_INSTALLATION_ID: bindings.text("188211228"),
			// Cron の式（triggers の schedule と同じ文字列）ごとに、動かすワークフロー。
			// ここに書くリポジトリは、先に App の Repository access に入れておく。入っていないと、その Cron の起動がどれも失敗する
			DISPATCHES: bindings.json({
				"*/15 * * * *": [
					{ repo: "4rtofl/Gasho.Daemon", workflow: "release.yml", ref: "main" },
					{ repo: "4rtofl/Gasho.Hub", workflow: "release.yml", ref: "main" },
					{ repo: "4rtofl/Gasho.Web", workflow: "release.yml", ref: "main" },
					{ repo: "4rtofl/Gasho.Plugins", workflow: "release.yml", ref: "main" },
					{ repo: "4rtofl/Gasho.GPUI", workflow: "release.yml", ref: "main" },
				],
				// Gasho.Senju と Gasho.Installer は、ほかの Release と別の Cron にする（4rtofl/Gasho.Epic#822）。App の Repository access に
				// まだ無いので、同じ Cron に置くと、その Cron のトークンをもらえず、ほかの5つの Release も起動しなくなる。別の Cron なら、落ちるのは
				// この Cron だけになる。mayBeMissing は、そのリポジトリの main に release.yml が入ったら外す
				"5,20,35,50 * * * *": [
					{ repo: "4rtofl/Gasho.Senju", workflow: "release.yml", ref: "main", mayBeMissing: true },
					{ repo: "4rtofl/Gasho.Installer", workflow: "release.yml", ref: "main", mayBeMissing: true },
				],
				// Gasho.iOS も、自分だけの Cron にする（4rtofl/Gasho.Epic#1954）。App の Repository access に Gasho.iOS が入る前にデプロイしても、
				// トークンをもらえずに落ちるのはこの Cron だけで、ほかの Release（Gasho.Senju・Gasho.Installer も）は止まらない。
				// mayBeMissing は、Gasho.iOS の main に release.yml が入ったら（4rtofl/Gasho.iOS#26）外す
				"10,25,40,55 * * * *": [{ repo: "4rtofl/Gasho.iOS", workflow: "release.yml", ref: "main", mayBeMissing: true }],
				// Gasho.Epic の bot は、Release と別の Cron にする。トークンは Cron ごとにもらうので、こちらが失敗しても Release は止まらない
				"*/10 * * * *": [{ repo: "4rtofl/Gasho.Epic", workflow: "epic.yml", ref: "main" }],
			}),
			// App の秘密鍵（PKCS#8 の PEM）。GitHub から落とした PKCS#1 の鍵を openssl pkcs8 -topk8 -nocrypt で変換して、
			// npx cf workers secrets update GITHUB_APP_PRIVATE_KEY で入れる。README.md を参照
			GITHUB_APP_PRIVATE_KEY: bindings.secret(),
		},
	},
});
