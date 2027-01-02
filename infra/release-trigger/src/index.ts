// Runs GitHub Actions workflows by workflow_dispatch on Cloudflare's Cron Triggers: for now, the Release workflows of
// Gasho.Daemon, Gasho.Hub, Gasho.Plugins and Gasho.GPUI every 15 minutes, Gasho.Senju's and Gasho.Installer's
// every 15 minutes in a cron of their own (4rtofl/Gasho.Epic#822), Gasho.Epic's submodule bot every 10 minutes, and
// once a day Gasho.GPUI's repositories.yml, which puts Gasho Canary's packages into the repositories of apt, dnf and
// pacman and into Homebrew's tap (4rtofl/Gasho.Epic#2256; cloudflare.config.ts). GitHub Actions' own schedule did not fire, so Cloudflare keeps the rhythm instead. Whether anything
// gets published is still decided by the workflow itself; this Worker only starts the workflows.
//
// It calls GitHub as the GitHub App gasho-release-cron-app: each cron invocation signs a JWT with the App's private
// key, exchanges it for an installation token that lasts an hour and is narrowed to the cron's repositories and to
// Actions: write, and dispatches with that token.

import * as app from "../../lib/github-app.ts";
import { appJwt, githubHeaders } from "../../lib/github-app.ts";

/** A workflow to dispatch. */
export interface Dispatch {
	repo: string; // owner/repo
	workflow: string; // the workflow's file name or ID
	ref: string; // the branch the workflow runs on
	/** A workflow that may not be there yet: GitHub's 404 is logged, not a failure. */
	mayBeMissing?: boolean;
}

export interface Env {
	/** What each Cron Trigger dispatches, by its expression (the schedules of triggers in cloudflare.config.ts). */
	DISPATCHES: Record<string, Dispatch[]>;
	/** The GitHub App's Client ID, the JWT's issuer. */
	GITHUB_APP_CLIENT_ID: string;
	/** The ID of the App's installation on the repositories' owner. */
	GITHUB_APP_INSTALLATION_ID: string;
	/** The App's private key, as a PKCS#8 PEM (secret). */
	GITHUB_APP_PRIVATE_KEY: string;
}

const WORKER = "gasho-release-trigger";
const GITHUB_HEADERS = githubHeaders(WORKER);

export { appJwt };

/** Imports the App's private key from a PKCS#8 PEM; the BEGIN/END lines and any whitespace are allowed. */
export const importPrivateKey = (pem: string): Promise<CryptoKey> => app.importPrivateKey(pem, WORKER);

/**
 * Exchanges the App's JWT for an installation token, narrowed to the repositories (names without the owner) and to
 * Actions: write. Throws with GitHub's answer when it gives none.
 */
export const installationToken = (installationId: string, jwt: string, repositories: string[], fetcher: typeof fetch = fetch): Promise<string> =>
	app.installationToken(installationId, jwt, { repositories, permissions: { actions: "write" } }, WORKER, fetcher);

/** Dispatches the workflow; "missing" when it is not there and may not be. Throws with GitHub's answer otherwise. */
export async function dispatch(d: Dispatch, token: string, fetcher: typeof fetch = fetch): Promise<"dispatched" | "missing"> {
	const url = `https://api.github.com/repos/${d.repo}/actions/workflows/${d.workflow}/dispatches`;
	const res = await fetcher(url, {
		method: "POST",
		headers: { ...GITHUB_HEADERS, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify({ ref: d.ref }),
	});
	// 204 when the run was queued (200 with the run's details when the API is asked for them).
	if (res.status === 204 || res.status === 200) return "dispatched";
	if (res.status === 404 && d.mayBeMissing) return "missing";
	const text = (await res.text()).slice(0, 500);
	throw new Error(`workflow_dispatch of ${d.repo} ${d.workflow} failed: HTTP ${res.status} ${text}`);
}

/** The repositories' names without their owner, which must be one: an installation token is for one owner. */
function repositoryNames(cron: string, targets: Dispatch[]): string[] {
	const owners = new Set(targets.map((d) => d.repo.split("/")[0]));
	if (owners.size > 1) {
		throw new Error(`the cron "${cron}" dispatches to more than one owner (${[...owners].join(", ")}); one installation token covers one owner`);
	}
	return [...new Set(targets.map((d) => d.repo.split("/")[1] ?? d.repo))];
}

/**
 * Gets an installation token for the cron's repositories and dispatches every workflow of the cron, each whatever
 * happens to the others. Throwing marks the cron invocation as failed in Cloudflare's logs and metrics.
 */
export async function runCron(
	cron: string,
	env: Env,
	fetcher: typeof fetch = fetch,
	log: (s: string) => void = console.log,
	now: () => number = Date.now,
): Promise<void> {
	const targets = env.DISPATCHES[cron];
	if (!targets?.length) throw new Error(`nothing to dispatch for the cron "${cron}" (DISPATCHES in cloudflare.config.ts)`);
	const repositories = repositoryNames(cron, targets);
	const key = await importPrivateKey(env.GITHUB_APP_PRIVATE_KEY);
	const jwt = await appJwt(env.GITHUB_APP_CLIENT_ID, key, now());
	const token = await installationToken(env.GITHUB_APP_INSTALLATION_ID, jwt, repositories, fetcher);
	const results = await Promise.allSettled(targets.map((d) => dispatch(d, token, fetcher)));
	const errors: string[] = [];
	results.forEach((r, i) => {
		const d = targets[i]!;
		if (r.status === "rejected") errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
		else if (r.value === "missing") log(`${d.repo} has no ${d.workflow} yet (HTTP 404); not dispatched`);
	});
	if (errors.length > 0) throw new Error(errors.join("\n"));
}

export default {
	async scheduled(controller: { cron: string }, env: Env): Promise<void> {
		await runCron(controller.cron, env);
	},
};
