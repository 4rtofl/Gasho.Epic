// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the Workers of infra/ share to call GitHub as a GitHub App: the App's JWT, signed with its private key, and the
// installation token GitHub gives for it. Each Worker's build bundles this file; it has no package of its own.

/** The headers of a request to GitHub's API. */
export const githubHeaders = (worker: string) => ({
	Accept: "application/vnd.github+json",
	"User-Agent": worker,
	"X-GitHub-Api-Version": "2022-11-28",
});

function base64url(data: Uint8Array | string): string {
	const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Imports the App's private key (the Worker's secret GITHUB_APP_PRIVATE_KEY) from a PKCS#8 PEM; the BEGIN/END lines and
 * any whitespace are allowed.
 */
export async function importPrivateKey(pem: string, worker: string): Promise<CryptoKey> {
	if (/-----BEGIN RSA PRIVATE KEY-----/.test(pem)) {
		throw new Error(
			"GITHUB_APP_PRIVATE_KEY is a PKCS#1 key (BEGIN RSA PRIVATE KEY), as GitHub hands it out; WebCrypto needs PKCS#8. " +
				`Convert it and put it in again: openssl pkcs8 -topk8 -nocrypt -in <key>.pem | npx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker ${worker} --type secret_text`,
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

/** What an installation token is asked for: it can do no more than this. */
export interface TokenScope {
	/** The repositories' names, without the owner. */
	repositories: string[];
	permissions: Record<string, "read" | "write">;
}

/** Exchanges the App's JWT for an installation token narrowed to the scope. Throws with GitHub's answer when it gives none. */
export async function installationToken(
	installationId: string | number,
	jwt: string,
	scope: TokenScope,
	worker: string,
	fetcher: typeof fetch = fetch,
): Promise<string> {
	const url = `https://api.github.com/app/installations/${installationId}/access_tokens`;
	const res = await fetcher(url, {
		method: "POST",
		headers: { ...githubHeaders(worker), Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
		body: JSON.stringify({ repositories: scope.repositories, permissions: scope.permissions }),
	});
	const text = await res.text();
	if (res.status === 201 || res.status === 200) {
		const token = (JSON.parse(text) as { token?: unknown }).token;
		if (typeof token === "string" && token) return token;
	}
	throw new Error(`installation token of ${scope.repositories.join(", ")} failed: HTTP ${res.status} ${text.slice(0, 500)}`);
}
