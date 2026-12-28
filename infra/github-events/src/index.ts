// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Receives the webhook of the GitHub App Gasho Triage, and tells Gasho.Epic's bot (.github/workflows/epic.yml) when an
// Issue of another repository of 4rtofl is opened, closed or reopened, by a repository_dispatch (4rtofl/Gasho.Epic#1800).
// Each repository's epic-notify.yml did this on GitHub Actions, where the notice waited for a runner behind the heavy jobs.
//
// Nothing of a webhook is read before its signature is found right. The notice carries the repository's name and the
// Issue's number only; the bot looks the rest up on GitHub. It is not sent again when it fails: Gasho.Epic's sweep every
// 10 minutes picks up what was missed.
import { appJwt, githubHeaders, importPrivateKey, installationToken } from "../../lib/github-app.ts";

export interface Env {
	/** The GitHub App's Client ID, the JWT's issuer. */
	GITHUB_APP_CLIENT_ID: string;
	/** The App's private key, as a PKCS#8 PEM (secret). */
	GITHUB_APP_PRIVATE_KEY: string;
	/** The secret of the App's webhook, which GitHub signs each webhook with (secret). */
	GITHUB_WEBHOOK_SECRET: string;
}

/** What is read of an `issues` webhook. */
interface IssuesPayload {
	action: string;
	issue: { number: number };
	repository: { name: string; owner: { login: string } };
	installation?: { id: number };
}

const WORKER = "gasho-github-events";
const OWNER = "4rtofl";
const EPIC = "Gasho.Epic";
const ACTIONS = ["opened", "closed", "reopened"];

const answer = (status: number, text: string, headers?: Record<string, string>) => new Response(`${text}\n`, { status, headers });

/** Whether the X-Hub-Signature-256 header is the HMAC-SHA256 of the body as received. crypto.subtle.verify compares in constant time. */
async function signed(body: ArrayBuffer, header: string | null, secret: string): Promise<boolean> {
	const hex = /^sha256=([0-9a-f]{64})$/.exec(header ?? "")?.[1];
	if (!hex) return false;
	const signature = Uint8Array.from(hex.match(/../g)!, (b) => Number.parseInt(b, 16));
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
	return crypto.subtle.verify("HMAC", key, signature, body);
}

/** The text without anything that looks like a GitHub token or a JWT: an error may quote GitHub's answer. */
const redact = (text: string) => text.replace(/\bgh[a-z]_[\w.-]+/g, "<token>").replace(/\beyJ[\w-]+\.[\w.-]+/g, "<JWT>");

/** Sends Gasho.Epic the notice epic.yml listens for, with a token for its contents only. Throws with GitHub's answer. */
async function notify(payload: IssuesPayload, env: Env, fetcher: typeof fetch, now: () => number): Promise<void> {
	if (!payload.installation) throw new Error("the webhook has no installation: it is not the GitHub App's");
	if (!env.GITHUB_APP_PRIVATE_KEY) throw new Error("the secret GITHUB_APP_PRIVATE_KEY is not set");
	const jwt = await appJwt(env.GITHUB_APP_CLIENT_ID, await importPrivateKey(env.GITHUB_APP_PRIVATE_KEY, WORKER), now());
	const token = await installationToken(payload.installation.id, jwt, { repositories: [EPIC], permissions: { contents: "write" } }, WORKER, fetcher);
	const res = await fetcher(`https://api.github.com/repos/${OWNER}/${EPIC}/dispatches`, {
		method: "POST",
		headers: { ...githubHeaders(WORKER), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify({ event_type: "sub-issue-changed", client_payload: { repo: payload.repository.name, number: payload.issue.number } }),
	});
	if (!res.ok) throw new Error(`repository_dispatch to ${OWNER}/${EPIC} failed: HTTP ${res.status} ${(await res.text()).slice(0, 500)}`);
}

/** Answers a webhook. The answer's text says what was done: the App's Recent Deliveries show it. */
export async function handle(
	request: Request,
	env: Env,
	fetcher: typeof fetch = fetch,
	log: (s: string) => void = console.log,
	now: () => number = Date.now,
): Promise<Response> {
	if (request.method !== "POST") return answer(405, "POST only", { Allow: "POST" });
	if (!env.GITHUB_WEBHOOK_SECRET) {
		log("the secret GITHUB_WEBHOOK_SECRET is not set: no webhook can be checked");
		return answer(500, "not set up");
	}
	const body = await request.arrayBuffer();
	if (!(await signed(body, request.headers.get("X-Hub-Signature-256"), env.GITHUB_WEBHOOK_SECRET))) {
		log("refused a webhook: X-Hub-Signature-256 is missing or wrong");
		return answer(401, "the signature is missing or wrong");
	}

	const event = request.headers.get("X-GitHub-Event");
	if (event !== "issues") return answer(200, `ignored: ${event}`);
	let payload: IssuesPayload;
	try {
		payload = JSON.parse(new TextDecoder().decode(body)) as IssuesPayload;
	} catch {
		log("refused a webhook: its body is not JSON (the webhook's content type must be application/json)");
		return answer(400, "the body is not JSON");
	}
	const { action, repository, issue } = payload;
	if (!ACTIONS.includes(action)) return answer(200, `ignored: issues ${action}`);
	if (repository.owner.login !== OWNER || repository.name === EPIC) return answer(200, `ignored: ${repository.owner.login}/${repository.name}`);

	const what = `${repository.name}#${issue.number} ${action}`;
	try {
		await notify(payload, env, fetcher, now);
	} catch (e) {
		log(redact(`${what}: ${EPIC} was not told: ${e instanceof Error ? e.message : String(e)}`));
		return answer(502, `${EPIC} was not told; the reason is in the Worker's log`);
	}
	log(`${what}: told ${EPIC}`);
	return answer(200, `told ${EPIC}`);
}

export default {
	fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
};
