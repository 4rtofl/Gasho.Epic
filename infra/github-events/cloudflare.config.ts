// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import { bindings, defineConfig } from "cf/config";

// GitHub App「Gasho Triage」の webhook で、各リポジトリの Issue の出来事を受け、Gasho.Epic に repository_dispatch で知らせる
// （4rtofl/Gasho.Epic#1800）。README.md を参照
export default defineConfig({
	worker: {
		name: "gasho-github-events",
		compatibilityDate: "2026-11-01",
		entrypoint: "src/index.ts",
		// webhook の宛先は https://gasho-github-events.<アカウントのサブドメイン>.workers.dev/。独自のドメインにするときは、
		// workersDev を false にして、domains: ["<ホスト名>"] を足す（README.md の「独自のドメインにする」）
		workersDev: true,
		// 版ごとの URL は作らない。webhook の宛先は 1 つでよい
		previewUrls: false,
		observability: {
			enabled: true,
		},
		env: {
			// GitHub App「Gasho Triage」の Client ID（JWT の iss）。秘密ではない。インストールの ID は webhook に入っている
			GITHUB_APP_CLIENT_ID: bindings.text("Iv23liebq2CEJz3AseW8"),
			// App の秘密鍵（PKCS#8 の PEM）と、App の webhook の設定に入れたものと同じ secret。入れ方は README.md を参照
			GITHUB_APP_PRIVATE_KEY: bindings.secret(),
			GITHUB_WEBHOOK_SECRET: bindings.secret(),
		},
	},
});
