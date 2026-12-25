// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { createHmac, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import config from "../cloudflare.config.ts";
import { type Env, handle } from "../src/index.ts";

const CLIENT_ID = "Iv23liebq2CEJz3AseW8";
const INSTALLATION_ID = 4242;
const TOKEN_URL = `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`;
const DISPATCH_URL = "https://api.github.com/repos/4rtofl/Gasho.Epic/dispatches";
const INSTALLATION_TOKEN = "ghs_installationTokenOfTheTests";
const WEBHOOK_SECRET = "webhook-secret-of-the-tests";
const NOW = Date.UTC(2026, 11, 26, 0, 0, 0);

// A key made for the tests only, in the form the Worker's secret holds: a PKCS#8 PEM.
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string;

const env: Env = { GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET };

interface Payload {
	action: string;
	issue?: { number: number; title: string };
	repository?: { name: string; owner: { login: string } };
	installation?: { id: number };
}

const issues = (action: string, over: Partial<Payload> = {}): Payload => ({
	action,
	issue: { number: 922, title: "知らせの試験 🔔" },
	repository: { name: "Gasho.GPUI", owner: { login: "4rtofl" } },
	installation: { id: INSTALLATION_ID },
	...over,
});

const sign = (body: string | Uint8Array, secret = WEBHOOK_SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** A webhook as GitHub delivers it. signature: null leaves the header out. */
function webhook(event: string, payload: unknown, signature?: string | null): Request {
	const body = typeof payload === "string" ? payload : JSON.stringify(payload);
	const headers = new Headers({ "Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": "delivery-1" });
	const s = signature === undefined ? sign(body) : signature;
	if (s !== null) headers.set("X-Hub-Signature-256", s);
	return new Request("https://gasho-github-events.example.workers.dev/", { method: "POST", headers, body });
}

interface Call {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: unknown;
}

/** Plays GitHub: answers the token and the dispatch as given (201 and 204 by default), and records the requests. */
function github(answers: { token?: () => Response; dispatch?: () => Response } = {}) {
	const calls: Call[] = [];
	const fetcher = (async (url: string, init: RequestInit) => {
		calls.push({ url, method: init.method!, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
		if (url === TOKEN_URL) return answers.token?.() ?? Response.json({ token: INSTALLATION_TOKEN, expires_at: "2026-12-26T01:00:00Z" }, { status: 201 });
		if (url === DISPATCH_URL) return answers.dispatch?.() ?? new Response(null, { status: 204 });
		return new Response('{"message":"Not Found"}', { status: 404 });
	}) as typeof fetch;
	return { calls, fetcher };
}

/** Handles the request, and gives the answer, the requests to GitHub and what was logged. */
async function run(request: Request, gh = github(), over: Partial<Env> = {}) {
	const logs: string[] = [];
	const response = await handle(request, { ...env, ...over }, gh.fetcher, (s) => logs.push(s), () => NOW);
	return { status: response.status, headers: response.headers, text: await response.text(), calls: gh.calls, logs };
}

const isSuccess = (status: number) => status >= 200 && status < 300;

describe("1. an Issue opened, closed or reopened in another repository of 4rtofl", () => {
	for (const action of ["opened", "closed", "reopened"]) {
		test(`${action}: one sub-issue-changed to Gasho.Epic with the repository's name and the Issue's number, and success`, async () => {
			const r = await run(webhook("issues", issues(action)));
			assert.ok(isSuccess(r.status), `HTTP ${r.status} ${r.text}`);
			const dispatches = r.calls.filter((c) => c.url !== TOKEN_URL);
			assert.equal(dispatches.length, 1);
			const [d] = dispatches;
			assert.equal(d!.url, DISPATCH_URL);
			assert.equal(d!.method, "POST");
			assert.equal(d!.headers.Authorization, `Bearer ${INSTALLATION_TOKEN}`);
			assert.ok(d!.headers["User-Agent"]);
			assert.deepEqual(d!.body, { event_type: "sub-issue-changed", client_payload: { repo: "Gasho.GPUI", number: 922 } });
		});
	}
});

describe("2. a webhook whose signature is not there or not right", () => {
	const payload = issues("closed");
	const body = JSON.stringify(payload);
	const cases: Record<string, Request> = {
		"no header": webhook("issues", payload, null),
		"another secret": webhook("issues", payload, sign(body, "another-secret")),
		"another body": webhook("issues", payload, sign(`${body} `)),
		"sha1": webhook("issues", payload, `sha1=${createHmac("sha1", WEBHOOK_SECRET).update(body).digest("hex")}`),
		"no algorithm": webhook("issues", payload, sign(body).slice("sha256=".length)),
		"cut short": webhook("issues", payload, sign(body).slice(0, -2)),
		"one digit off": webhook("issues", payload, sign(body).replace(/.$/, (c) => (c === "0" ? "1" : "0"))),
		"not hexadecimal": webhook("issues", payload, `sha256=${"zz".repeat(32)}`),
		"empty": webhook("issues", payload, "sha256="),
		"an event that is ignored": webhook("ping", { zen: "z" }, sign("x")),
		"a body that is not JSON": webhook("issues", "not json", sign("x")),
	};
	for (const [name, request] of Object.entries(cases)) {
		test(`${name}: 401, and GitHub is not called`, async () => {
			const r = await run(request);
			assert.equal(r.status, 401);
			assert.deepEqual(r.calls, []);
		});
	}
	test("the signature is of the bytes received, not of the text they decode to", async () => {
		// 0xff is no UTF-8: decoding and encoding it again gives other bytes.
		const bytes = new Uint8Array([...new TextEncoder().encode(body), 0xff]);
		const request = (signature: string) =>
			new Request("https://example.com/", { method: "POST", headers: { "X-GitHub-Event": "ping", "X-Hub-Signature-256": signature }, body: bytes });
		assert.ok(isSuccess((await run(request(sign(bytes)))).status));
		assert.equal((await run(request(sign(new TextEncoder().encode(new TextDecoder().decode(bytes)))))).status, 401);
	});
	test("a Worker without its webhook secret lets nothing in: 5xx, whatever the signature, and GitHub is not called", async () => {
		for (const secret of ["", undefined as unknown as string]) {
			const r = await run(webhook("issues", payload, sign(body, "")), github(), { GITHUB_WEBHOOK_SECRET: secret });
			assert.ok(r.status >= 500, `HTTP ${r.status}`);
			assert.deepEqual(r.calls, []);
			assert.match(r.logs.join("\n"), /GITHUB_WEBHOOK_SECRET/);
		}
	});
});

describe("3. other actions of issues, and other events", () => {
	const cases: Record<string, Request> = {
		...Object.fromEntries(["labeled", "edited", "assigned", "deleted", "transferred"].map((a) => [`issues ${a}`, webhook("issues", issues(a))])),
		"pull_request closed": webhook("pull_request", { ...issues("closed"), pull_request: { number: 1 } }),
		"issue_comment opened": webhook("issue_comment", issues("opened")),
		"ping": webhook("ping", { zen: "Keep it logically awesome.", hook_id: 1 }),
		"installation created": webhook("installation", { action: "created", installation: { id: INSTALLATION_ID } }),
	};
	for (const [name, request] of Object.entries(cases)) {
		test(`${name}: success, and GitHub is not called`, async () => {
			const r = await run(request);
			assert.ok(isSuccess(r.status), `HTTP ${r.status}`);
			assert.deepEqual(r.calls, []);
		});
	}
});

describe("4. Gasho.Epic's own Issues, and another owner's repository", () => {
	const cases: Record<string, Payload["repository"]> = {
		"4rtofl/Gasho.Epic": { name: "Gasho.Epic", owner: { login: "4rtofl" } },
		"someone/Gasho.GPUI": { name: "Gasho.GPUI", owner: { login: "someone" } },
	};
	for (const [name, repository] of Object.entries(cases)) {
		test(`${name}: success, and GitHub is not called`, async () => {
			const r = await run(webhook("issues", issues("closed", { repository })));
			assert.ok(isSuccess(r.status), `HTTP ${r.status}`);
			assert.deepEqual(r.calls, []);
		});
	}
});

test("5. the installation token is asked for once, as the App, for Gasho.Epic and contents: write only", async () => {
	const { calls } = await run(webhook("issues", issues("opened")));
	const asked = calls.filter((c) => c.url === TOKEN_URL);
	assert.equal(asked.length, 1);
	assert.equal(asked[0]!.method, "POST");
	assert.deepEqual(asked[0]!.body, { repositories: ["Gasho.Epic"], permissions: { contents: "write" } });
	const [header, payload, signature] = /^Bearer (.+)$/.exec(asked[0]!.headers.Authorization!)![1]!.split(".");
	assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), createPublicKey(PEM), Buffer.from(signature!, "base64url")));
	const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<string, unknown>;
	assert.deepEqual(claims, { iat: NOW / 1000 - 60, exp: NOW / 1000 + 540, iss: CLIENT_ID });
});

describe("6. when GitHub gives no token or refuses the dispatch: 5xx, the reason in the log, and no secret there", () => {
	/** What must be in no log: the key (any of its lines), the webhook secret, the token, and a JWT. */
	const assertNoSecret = (text: string) => {
		for (const line of PEM.split("\n").filter((l) => l && !l.startsWith("-----"))) assert.ok(!text.includes(line), "the private key is in the text");
		assert.ok(!text.includes(WEBHOOK_SECRET), "the webhook secret is in the text");
		assert.ok(!text.includes(INSTALLATION_TOKEN), "the token is in the text");
		assert.doesNotMatch(text, /eyJ[\w-]+\.[\w-]+/, "a JWT is in the text");
		assert.ok(!text.includes("知らせの試験"), "the webhook's body is in the text");
	};
	const throwing = (message: string) => () => {
		throw new TypeError(message);
	};
	const cases: Record<string, { gh?: ReturnType<typeof github>; over?: Partial<Env>; payload?: Payload; reason: RegExp; dispatches: number }> = {
		"the token refused": { gh: github({ token: () => new Response('{"message":"A JSON web token could not be decoded"}', { status: 401 }) }), reason: /installation token.*HTTP 401.*JSON web token/, dispatches: 0 },
		"no token in the answer": { gh: github({ token: () => new Response("{}", { status: 201 }) }), reason: /installation token.*HTTP 201/, dispatches: 0 },
		"an answer cut short, with the token in it": { gh: github({ token: () => new Response(`${INSTALLATION_TOKEN}"`, { status: 201 }) }), reason: /./, dispatches: 0 },
		"GitHub not reached for the token": { gh: github({ token: throwing("fetch failed") }), reason: /fetch failed/, dispatches: 0 },
		"the dispatch refused": { gh: github({ dispatch: () => new Response('{"message":"Resource not accessible by integration"}', { status: 403 }) }), reason: /repository_dispatch.*HTTP 403.*Resource not accessible/, dispatches: 1 },
		"the dispatch answered with the credentials": { gh: github({ dispatch: () => new Response(`bad credentials: ${INSTALLATION_TOKEN}`, { status: 500 }) }), reason: /repository_dispatch.*HTTP 500/, dispatches: 1 },
		"GitHub not reached for the dispatch": { gh: github({ dispatch: throwing("fetch failed") }), reason: /fetch failed/, dispatches: 1 },
		"a PKCS#1 key": { over: { GITHUB_APP_PRIVATE_KEY: PEM.replaceAll("PRIVATE KEY", "RSA PRIVATE KEY") }, reason: /PKCS#1.*--worker gasho-github-events/, dispatches: 0 },
		"a broken key": { over: { GITHUB_APP_PRIVATE_KEY: PEM.replace("MII", "M*I") }, reason: /GITHUB_APP_PRIVATE_KEY/, dispatches: 0 },
		"no key": { over: { GITHUB_APP_PRIVATE_KEY: undefined as unknown as string }, reason: /GITHUB_APP_PRIVATE_KEY/, dispatches: 0 },
		"no installation in the webhook": { payload: issues("closed", { installation: undefined }), reason: /installation/, dispatches: 0 },
	};
	for (const [name, c] of Object.entries(cases)) {
		test(name, async () => {
			const r = await run(webhook("issues", c.payload ?? issues("closed")), c.gh, c.over);
			assert.ok(r.status >= 500 && r.status < 600, `HTTP ${r.status}`);
			assert.match(r.logs.join("\n"), c.reason);
			assert.match(r.logs.join("\n"), /Gasho\.GPUI#922/, "the log says which Issue");
			assert.equal(r.calls.filter((x) => x.url === DISPATCH_URL).length, c.dispatches);
			assertNoSecret(r.logs.join("\n"));
			assertNoSecret(r.text);
		});
	}
	test("the log of a success has no secret either", async () => {
		const r = await run(webhook("issues", issues("closed")));
		assertNoSecret(r.logs.join("\n"));
		assertNoSecret(r.text);
	});
});

test("a signed webhook whose body is not JSON (another content type): 400, the reason in the log, and GitHub is not called", async () => {
	const r = await run(webhook("issues", `payload=${encodeURIComponent(JSON.stringify(issues("closed")))}`));
	assert.equal(r.status, 400);
	assert.match(r.logs.join("\n"), /application\/json/);
	assert.deepEqual(r.calls, []);
});

describe("7. methods other than POST", () => {
	for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
		test(`${method}: 405, and GitHub is not called`, async () => {
			const r = await run(new Request("https://example.com/", { method }));
			assert.equal(r.status, 405);
			assert.equal(r.headers.get("Allow"), "POST");
			assert.deepEqual(r.calls, []);
		});
	}
});

test("cloudflare.config.ts: a Worker of its own on workers.dev, with the App's Client ID as a value and the two secrets as secrets", () => {
	const worker = (config as unknown as { worker: Record<string, unknown> & { env: Record<string, { type: string; value?: unknown }> } }).worker;
	assert.equal(worker.name, "gasho-github-events");
	assert.equal(worker.entrypoint, "src/index.ts");
	assert.equal(worker.workersDev, true);
	assert.equal(worker.previewUrls, false);
	assert.deepEqual(worker.observability, { enabled: true });
	assert.deepEqual(worker.env, {
		GITHUB_APP_CLIENT_ID: { type: "text", value: CLIENT_ID },
		GITHUB_APP_PRIVATE_KEY: { type: "secret" },
		GITHUB_WEBHOOK_SECRET: { type: "secret" },
	});
});

test("the App's JWT and the installation token are made by the code both Workers share, not by a copy", () => {
	for (const path of ["../src/index.ts", "../../release-trigger/src/index.ts"]) {
		const source = readFileSync(new URL(path, import.meta.url), "utf8");
		assert.match(source, /from "\.\.\/\.\.\/lib\/github-app\.ts"/, path);
		assert.doesNotMatch(source, /RSASSA-PKCS1-v1_5|access_tokens/, path);
	}
});
