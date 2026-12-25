// Runs GitHub Actions workflows by workflow_dispatch on Cloudflare's Cron Triggers: for now, the Release workflows of
// Gasho.Daemon, Gasho.Hub, Gasho.Web, Gasho.Plugins and Gasho.GPUI every 15 minutes, Gasho.Senju's and Gasho.Installer's
// every 15 minutes in a cron of their own (4rtofl/Gasho.Epic#822), and Gasho.Epic's submodule bot every 10 minutes
// (cloudflare.config.ts). GitHub Actions' own schedule did not fire, so Cloudflare keeps the rhythm instead. Whether anything
// gets published is still decided by the workflow itself; this Worker only starts the workflows.
//
// It calls GitHub as the GitHub App gasho-release-cron-app: each cron invocation signs a JWT with the App's private
// key, exchanges it for an installation token that lasts an hour and is narrowed to the cron's repositories and to
// Actions: write, and dispatches with that token.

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

const GITHUB_HEADERS = {
	Accept: "application/vnd.github+json",
	"User-Agent": "gasho-release-trigger",
	"X-GitHub-Api-Version": "2022-11-28",
};

function base64url(data: Uint8Array | string): string {
	const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Imports the App's private key from a PKCS#8 PEM; the BEGIN/END lines and any whitespace are allowed. */
export async function importPrivateKey(pem: string): Promise<CryptoKey> {
	if (/-----BEGIN RSA PRIVATE KEY-----/.test(pem)) {
		throw new Error(
			"GITHUB_APP_PRIVATE_KEY is a PKCS#1 key (BEGIN RSA PRIVATE KEY), as GitHub hands it out; WebCrypto needs PKCS#8. " +
				"Convert it and put it in again: openssl pkcs8 -topk8 -nocrypt -in <key>.pem | npx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker gasho-release-trigger --type secret_text",
		);
	}
	const body = pem
		.replace(/-----BEGIN PRIVATE KEY-----/, "")
		.replace(/-----END PRIVATE KEY-----/, "")
		.replace(/\s+/g, "");
	try {
		const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
		return await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
	} catch (e) {
		throw new Error(`GITHUB_APP_PRIVATE_KEY is not a PKCS#8 PEM RSA key: ${e instanceof Error ? e.message : String(e)}`);
	}
}

/**
 * The JWT that authenticates as the App (RS256): issued 60 seconds ago against clock drift, and expiring 9 minutes
 * from now, under GitHub's limit of 10.
 */
export async function appJwt(clientId: string, key: CryptoKey, nowMs: number = Date.now()): Promise<string> {
	const now = Math.floor(nowMs / 1000);
	const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
	const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: clientId }));
	const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${payload}`));
	return `${header}.${payload}.${base64url(new Uint8Array(signature))}`;
}

/**
 * Exchanges the App's JWT for an installation token, narrowed to the repositories (names without the owner) and to
 * Actions: write. Throws with GitHub's answer when it gives none.
 */
export async function installationToken(
	installationId: string,
	jwt: string,
	repositories: string[],
	fetcher: typeof fetch = fetch,
): Promise<string> {
	const url = `https://api.github.com/app/installations/${installationId}/access_tokens`;
	const res = await fetcher(url, {
		method: "POST",
		headers: { ...GITHUB_HEADERS, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
		body: JSON.stringify({ repositories, permissions: { actions: "write" } }),
	});
	const text = await res.text();
	if (res.status === 201 || res.status === 200) {
		const token = (JSON.parse(text) as { token?: unknown }).token;
		if (typeof token === "string" && token) return token;
	}
	throw new Error(`installation token of ${repositories.join(", ")} failed: HTTP ${res.status} ${text.slice(0, 500)}`);
}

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
