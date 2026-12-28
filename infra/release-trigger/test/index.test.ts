import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import config from "../cloudflare.config.ts";
import { appJwt, dispatch, type Env, importPrivateKey, installationToken, runCron } from "../src/index.ts";

const EVERY15 = "*/15 * * * *";
const EVERY10 = "*/10 * * * *";
/** Gasho.Senju's and Gasho.Installer's Releases, five minutes after the others, in a cron of their own (4rtofl/Gasho.Epic#822). */
const SENJU = "5,20,35,50 * * * *";
/** Gasho.iOS's Release, ten minutes after the others, in a cron of its own (4rtofl/Gasho.Epic#1954). */
const IOS = "10,25,40,55 * * * *";
// Not in cloudflare.config.ts: a cron with several workflows, one that may be missing, as one may be added later.
const MULTI = "30 3 * * *";
const CLIENT_ID = "Iv23liFXQyM9f7I8rrbi";
const INSTALLATION_ID = "188211228";
const TOKEN_URL = `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`;
const INSTALLATION_TOKEN = "ghs_installation";

// A key made for the tests only, in the form the Worker's secret holds: a PKCS#8 PEM.
const keys = (await crypto.subtle.generateKey(
	{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
	true,
	["sign", "verify"],
)) as CryptoKeyPair;
const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
const PEM = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;

const env: Env = {
	DISPATCHES: {
		[EVERY15]: [{ repo: "4rtofl/Gasho.Daemon", workflow: "release.yml", ref: "main" }],
		[MULTI]: [
			{ repo: "4rtofl/Gasho.Daemon", workflow: "release.yml", ref: "main" },
			{ repo: "4rtofl/Gasho.Hub", workflow: "e2e.yml", ref: "main", mayBeMissing: true },
		],
	},
	GITHUB_APP_CLIENT_ID: CLIENT_ID,
	GITHUB_APP_INSTALLATION_ID: INSTALLATION_ID,
	GITHUB_APP_PRIVATE_KEY: PEM,
};

function decode(part: string): Record<string, unknown> {
	return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

/** Checks the JWT's signature with the test key's public half, and returns its header and payload. */
async function verifyJwt(jwt: string) {
	const [header, payload, signature] = jwt.split(".");
	const ok = await crypto.subtle.verify(
		"RSASSA-PKCS1-v1_5",
		keys.publicKey,
		Buffer.from(signature!, "base64url"),
		new TextEncoder().encode(`${header}.${payload}`),
	);
	assert.ok(ok, "the JWT's signature verifies with the public key");
	return { header: decode(header!), payload: decode(payload!) };
}

/**
 * Plays GitHub: hands out the installation token (with the status given as "token", 201 by default), answers each
 * dispatch with the status given for its repository (204 by default), and records the requests.
 */
function github(status: Record<string, number> = {}) {
	const tokenRequests: { headers: Record<string, string>; body: unknown }[] = [];
	const urls: string[] = [];
	const dispatchAuth: string[] = [];
	const fetcher = (async (url: string, init: RequestInit) => {
		const headers = init.headers as Record<string, string>;
		if (url === TOKEN_URL) {
			tokenRequests.push({ headers, body: JSON.parse(init.body as string) });
			const s = status.token ?? 201;
			return new Response(s === 201 ? JSON.stringify({ token: INSTALLATION_TOKEN, expires_at: "2026-12-02T01:00:00Z" }) : '{"message":"A JSON web token could not be decoded"}', { status: s });
		}
		urls.push(url);
		dispatchAuth.push(headers.Authorization!);
		const repo = /repos\/([^/]+\/[^/]+)\//.exec(url)?.[1] ?? "";
		const s = status[repo] ?? 204;
		return new Response(s === 204 ? null : '{"message":"Not Found"}', { status: s });
	}) as typeof fetch;
	return { tokenRequests, urls, dispatchAuth, fetcher };
}

test("the App's JWT is RS256, issued a minute ago, expires within 10 minutes, and verifies with the public key", async () => {
	const now = Date.UTC(2026, 11, 2, 0, 0, 0);
	const jwt = await appJwt(CLIENT_ID, await importPrivateKey(PEM), now);
	const { header, payload } = await verifyJwt(jwt);
	assert.deepEqual(header, { alg: "RS256", typ: "JWT" });
	const sec = now / 1000;
	assert.equal(payload.iat, sec - 60);
	assert.equal(payload.iss, CLIENT_ID);
	assert.ok((payload.exp as number) > sec && (payload.exp as number) < sec + 600, `exp ${payload.exp} is within 10 minutes of ${sec}`);
});

test("the key may come without its BEGIN/END lines, in one line, or with spaces around it", async () => {
	const body = PEM.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
	for (const pem of [body, `  ${PEM.replace(/\n/g, "\r\n")}  `, `-----BEGIN PRIVATE KEY-----${body}-----END PRIVATE KEY-----`]) {
		await verifyJwt(await appJwt(CLIENT_ID, await importPrivateKey(pem)));
	}
});

test("a PKCS#1 key is refused with how to convert it", async () => {
	await assert.rejects(importPrivateKey("-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----\n"), /PKCS#1.*openssl pkcs8 -topk8 -nocrypt -in <key>\.pem \| npx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker gasho-release-trigger --type secret_text$/);
	await assert.rejects(runCron(EVERY15, { ...env, GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----" }, github().fetcher), /PKCS#1/);
	await assert.rejects(importPrivateKey("not a key"), /not a PKCS#8 PEM RSA key/);
});

test("the installation token is asked for with the JWT, for the cron's repositories and Actions: write only", async () => {
	const gh = github();
	const now = Date.UTC(2026, 11, 2, 0, 0, 0);
	await runCron(MULTI, env, gh.fetcher, () => undefined, () => now);
	assert.equal(gh.tokenRequests.length, 1);
	const { headers, body } = gh.tokenRequests[0]!;
	const jwt = /^Bearer (.+)$/.exec(headers.Authorization!)?.[1];
	assert.ok(jwt);
	const { payload } = await verifyJwt(jwt);
	assert.equal(payload.iss, CLIENT_ID);
	assert.equal(payload.iat, now / 1000 - 60);
	assert.deepEqual(body, { repositories: ["Gasho.Daemon", "Gasho.Hub"], permissions: { actions: "write" } });
	// Both dispatches use the installation token, not the JWT.
	assert.deepEqual(gh.dispatchAuth, [`Bearer ${INSTALLATION_TOKEN}`, `Bearer ${INSTALLATION_TOKEN}`]);

	const every15 = github();
	await runCron(EVERY15, env, every15.fetcher);
	assert.deepEqual(every15.tokenRequests[0]!.body, { repositories: ["Gasho.Daemon"], permissions: { actions: "write" } });
});

test("no workflow is dispatched when GitHub gives no installation token, and the cron fails with GitHub's answer", async () => {
	const gh = github({ token: 401 });
	await assert.rejects(runCron(MULTI, env, gh.fetcher), /installation token of Gasho.Daemon, Gasho.Hub failed: HTTP 401 .*JSON web token/);
	assert.deepEqual(gh.urls, []);
	await assert.rejects(
		installationToken(INSTALLATION_ID, "jwt", ["Gasho"], (async () => new Response("{}", { status: 201 })) as typeof fetch),
		/HTTP 201/,
	);
});

test("a cron whose workflows belong to more than one owner fails before asking for a token", async () => {
	const gh = github();
	const mixed: Env = { ...env, DISPATCHES: { [MULTI]: [...env.DISPATCHES[MULTI]!, { repo: "someone/Other", workflow: "e2e.yml", ref: "main" }] } };
	await assert.rejects(runCron(MULTI, mixed, gh.fetcher), /more than one owner \(4rtofl, someone\)/);
	assert.equal(gh.tokenRequests.length, 0);
});

test("dispatches the workflow on the branch with the token", async () => {
	const calls: { url: string; init: RequestInit }[] = [];
	await dispatch({ repo: "4rtofl/Gasho.Daemon", workflow: "release.yml", ref: "main" }, "token", (async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		return new Response(null, { status: 204 });
	}) as typeof fetch);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, "https://api.github.com/repos/4rtofl/Gasho.Daemon/actions/workflows/release.yml/dispatches");
	assert.equal(calls[0].init.method, "POST");
	const headers = calls[0].init.headers as Record<string, string>;
	assert.equal(headers.Authorization, "Bearer token");
	assert.ok(headers["User-Agent"]);
	assert.deepEqual(JSON.parse(calls[0].init.body as string), { ref: "main" });
});

test("throws with GitHub's answer when the dispatch is refused", async () => {
	await assert.rejects(
		dispatch({ repo: "4rtofl/Gasho.Daemon", workflow: "release.yml", ref: "main" }, "token", (async () => new Response('{"message":"Bad credentials"}', { status: 401 })) as typeof fetch),
		/HTTP 401 .*Bad credentials/,
	);
});

test("each cron dispatches its own workflows", async () => {
	const every15 = github();
	await runCron(EVERY15, env, every15.fetcher);
	assert.deepEqual(every15.urls, ["https://api.github.com/repos/4rtofl/Gasho.Daemon/actions/workflows/release.yml/dispatches"]);
	const multi = github();
	await runCron(MULTI, env, multi.fetcher);
	assert.deepEqual(multi.urls.sort(), [
		"https://api.github.com/repos/4rtofl/Gasho.Daemon/actions/workflows/release.yml/dispatches",
		"https://api.github.com/repos/4rtofl/Gasho.Hub/actions/workflows/e2e.yml/dispatches",
	]);
	await assert.rejects(runCron("0 20 * * *", env, multi.fetcher), /nothing to dispatch/);
});

test("a workflow that may be missing is only logged when GitHub has none; any other failure still throws", async () => {
	const logs: string[] = [];
	await runCron(MULTI, env, github({ "4rtofl/Gasho.Hub": 404 }).fetcher, (s) => logs.push(s));
	assert.deepEqual(logs, ["4rtofl/Gasho.Hub has no e2e.yml yet (HTTP 404); not dispatched"]);
	await assert.rejects(runCron(MULTI, env, github({ "4rtofl/Gasho.Hub": 401 }).fetcher, () => undefined), /Gasho\.Hub e2e.yml failed: HTTP 401/);
	// Gasho.Daemon's Release is not one that may be missing: the other is still dispatched, and the cron fails.
	const both = github({ "4rtofl/Gasho.Daemon": 404 });
	await assert.rejects(runCron(MULTI, env, both.fetcher, () => undefined), /4rtofl\/Gasho\.Daemon release.yml failed: HTTP 404/);
	assert.equal(both.urls.length, 2);
});

test("a refused dispatch does not keep the other from being dispatched, and the cron fails", async () => {
	const refused = github({ "4rtofl/Gasho.Daemon": 403 });
	await assert.rejects(runCron(MULTI, env, refused.fetcher, () => undefined), /4rtofl\/Gasho\.Daemon release.yml failed: HTTP 403/);
	assert.equal(refused.urls.length, 2);
	await assert.rejects(runCron(EVERY15, env, github({ "4rtofl/Gasho.Daemon": 404 }).fetcher, () => undefined), /Gasho\.Daemon release.yml failed: HTTP 404/);
});

/** The Worker of cloudflare.config.ts, as plain data: its settings, its triggers and its bindings by name. */
const worker = (config as unknown as { worker: Record<string, unknown> & { triggers: unknown[]; env: Record<string, { type: string; value?: unknown }> } }).worker;

/** The values the Worker finds in its env for the config's variables; the secrets have none. */
function configVars(): Env {
	return Object.fromEntries(Object.entries(worker.env).filter(([, b]) => b.type !== "secret").map(([name, b]) => [name, b.value])) as unknown as Env;
}

test("cloudflare.config.ts keeps the Worker's settings of the wrangler.jsonc it replaced: the name, the entrypoint, the compatibility date, no workers.dev, observability, and the bindings", () => {
	assert.equal(worker.name, "gasho-release-trigger");
	assert.equal(worker.entrypoint, "src/index.ts");
	assert.equal(worker.compatibilityDate, "2026-11-01");
	assert.equal(worker.workersDev, false);
	assert.deepEqual(worker.observability, { enabled: true });
	assert.deepEqual(Object.fromEntries(Object.entries(worker.env).map(([name, b]) => [name, b.type])), {
		GITHUB_APP_CLIENT_ID: "text",
		GITHUB_APP_INSTALLATION_ID: "text",
		DISPATCHES: "json",
		GITHUB_APP_PRIVATE_KEY: "secret",
	});
	assert.deepEqual(worker.env.GITHUB_APP_PRIVATE_KEY, { type: "secret" });
});

test("the Worker is deployed and tailed with cf, and wrangler.jsonc is gone", () => {
	assert.equal(existsSync(new URL("../wrangler.jsonc", import.meta.url)), false);
	const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
	assert.equal(scripts.deploy, "cf deploy");
	assert.equal(scripts.tail, "cf observability tail --worker gasho-release-trigger");
});

test("the steps for the Worker in README.md and CONTRIBUTING.md run no wrangler command", () => {
	const command = /wrangler (?:deploy|dev|tail|login|secret)\b/;
	assert.doesNotMatch(readFileSync(new URL("../README.md", import.meta.url), "utf8"), command);
	const lines = readFileSync(new URL("../../../CONTRIBUTING.md", import.meta.url), "utf8").split("\n").filter((l) => l.includes("infra/release-trigger"));
	assert.ok(lines.length > 0);
	for (const line of lines) assert.doesNotMatch(line, command);
});

test("cloudflare.config.ts dispatches Gasho.Daemon's, Gasho.Hub's, Gasho.Web's, Gasho.Plugins' and Gasho.GPUI's Releases every 15 minutes, Gasho.Senju's and Gasho.Installer's in a cron of their own, Gasho.iOS's in another (4rtofl/Gasho.Epic#1954, 1) and Gasho.Epic's bot every 10, with a cron for every DISPATCHES entry", () => {
	const vars = configVars();
	assert.deepEqual(worker.triggers, [EVERY15, SENJU, IOS, EVERY10].map((schedule) => ({ type: "scheduled", schedule })));
	assert.deepEqual(vars.DISPATCHES, {
		[EVERY15]: [
			{ repo: "4rtofl/Gasho.Daemon", workflow: "release.yml", ref: "main" },
			{ repo: "4rtofl/Gasho.Hub", workflow: "release.yml", ref: "main" },
			{ repo: "4rtofl/Gasho.Web", workflow: "release.yml", ref: "main" },
			{ repo: "4rtofl/Gasho.Plugins", workflow: "release.yml", ref: "main" },
			{ repo: "4rtofl/Gasho.GPUI", workflow: "release.yml", ref: "main" },
		],
		// Until their release.yml is on their main, GitHub's 404 is logged only (Gasho.Installer's comes with 4rtofl/Gasho.Epic#1116).
		[SENJU]: [
			{ repo: "4rtofl/Gasho.Senju", workflow: "release.yml", ref: "main", mayBeMissing: true },
			{ repo: "4rtofl/Gasho.Installer", workflow: "release.yml", ref: "main", mayBeMissing: true },
		],
		// Every 15 minutes, as the others. Until its release.yml is on its main (4rtofl/Gasho.iOS#26), GitHub's 404 is logged only.
		[IOS]: [{ repo: "4rtofl/Gasho.iOS", workflow: "release.yml", ref: "main", mayBeMissing: true }],
		[EVERY10]: [{ repo: "4rtofl/Gasho.Epic", workflow: "epic.yml", ref: "main" }],
	});
	assert.equal(vars.GITHUB_APP_CLIENT_ID, CLIENT_ID);
	assert.equal(vars.GITHUB_APP_INSTALLATION_ID, INSTALLATION_ID);
});

test("while the App has no Gasho.Senju or Gasho.Installer, only their cron fails: the other Releases and Gasho.Epic's bot are still dispatched (4rtofl/Gasho.Epic#822)", async () => {
	const live: Env = { ...configVars(), GITHUB_APP_PRIVATE_KEY: PEM };
	/** GitHub, with an App whose Repository access has every repository but `missing`: it refuses a token for it. */
	const without = (missing = "Gasho.Senju") => {
		const gh = github();
		const fetcher = (async (url: string, init: RequestInit) => {
			if (url === TOKEN_URL && (JSON.parse(init.body as string) as { repositories: string[] }).repositories.includes(missing)) {
				return new Response('{"message":"There is at least one repository that does not exist or is not accessible to the parent installation."}', { status: 422 });
			}
			return gh.fetcher(url, init);
		}) as typeof fetch;
		return { ...gh, fetcher };
	};

	const every15 = without();
	await runCron(EVERY15, live, every15.fetcher);
	assert.deepEqual(every15.tokenRequests[0]!.body, { repositories: ["Gasho.Daemon", "Gasho.Hub", "Gasho.Web", "Gasho.Plugins", "Gasho.GPUI"], permissions: { actions: "write" } });
	assert.equal(every15.urls.length, 5);
	const every10 = without();
	await runCron(EVERY10, live, every10.fetcher);
	assert.deepEqual(every10.urls, ["https://api.github.com/repos/4rtofl/Gasho.Epic/actions/workflows/epic.yml/dispatches"]);
	for (const missing of ["Gasho.Senju", "Gasho.Installer"]) {
		const senju = without(missing);
		await assert.rejects(runCron(SENJU, live, senju.fetcher), /installation token of Gasho\.Senju, Gasho\.Installer failed: HTTP 422/);
		assert.deepEqual(senju.urls, []);
	}

	// Once the App has both: Gasho.Installer's Release is dispatched with Gasho.Senju's, and while one has no release.yml
	// on its main, its 404 is logged, and the cron succeeds.
	const both = github();
	await runCron(SENJU, live, both.fetcher);
	assert.deepEqual(both.tokenRequests[0]!.body, { repositories: ["Gasho.Senju", "Gasho.Installer"], permissions: { actions: "write" } });
	assert.deepEqual(both.urls, [
		"https://api.github.com/repos/4rtofl/Gasho.Senju/actions/workflows/release.yml/dispatches",
		"https://api.github.com/repos/4rtofl/Gasho.Installer/actions/workflows/release.yml/dispatches",
	]);
	const logs: string[] = [];
	await runCron(SENJU, live, github({ "4rtofl/Gasho.Installer": 404 }).fetcher, (s) => logs.push(s));
	assert.deepEqual(logs, ["4rtofl/Gasho.Installer has no release.yml yet (HTTP 404); not dispatched"]);
});

test("while the App has no Gasho.iOS, or Gasho.iOS's main has no release.yml, the other Releases and Gasho.Epic's bot are still dispatched (4rtofl/Gasho.Epic#1954, 2)", async () => {
	const live: Env = { ...configVars(), GITHUB_APP_PRIVATE_KEY: PEM };
	/** GitHub, with an App whose Repository access has no Gasho.iOS: it refuses a token asked for it. */
	const withoutIos = () => {
		const gh = github();
		const fetcher = (async (url: string, init: RequestInit) => {
			if (url === TOKEN_URL && (JSON.parse(init.body as string) as { repositories: string[] }).repositories.includes("Gasho.iOS")) {
				return new Response('{"message":"There is at least one repository that does not exist or is not accessible to the parent installation."}', { status: 422 });
			}
			return gh.fetcher(url, init);
		}) as typeof fetch;
		return { ...gh, fetcher };
	};

	// No cron but Gasho.iOS's own asks for a token for Gasho.iOS: a token is refused as a whole when one repository is not the App's.
	const others = Object.keys(live.DISPATCHES).filter((cron) => cron !== IOS);
	assert.deepEqual(others, [EVERY15, SENJU, EVERY10]);
	const expected: Record<string, number> = { [EVERY15]: 5, [SENJU]: 2, [EVERY10]: 1 };
	for (const cron of others) {
		const gh = withoutIos();
		await runCron(cron, live, gh.fetcher);
		assert.equal(gh.urls.length, expected[cron], cron);
		assert.ok(!gh.urls.some((u) => u.includes("Gasho.iOS")), cron);
	}
	// Its own cron fails, and says why in Cloudflare's log.
	const ios = withoutIos();
	await assert.rejects(runCron(IOS, live, ios.fetcher), /installation token of Gasho\.iOS failed: HTTP 422/);
	assert.deepEqual(ios.urls, []);

	// The App has Gasho.iOS, but its main has no release.yml yet: the 404 is logged, and the cron succeeds.
	const logs: string[] = [];
	await runCron(IOS, live, github({ "4rtofl/Gasho.iOS": 404 }).fetcher, (s) => logs.push(s));
	assert.deepEqual(logs, ["4rtofl/Gasho.iOS has no release.yml yet (HTTP 404); not dispatched"]);

	// Both there: the Release is dispatched on main.
	const both = github();
	await runCron(IOS, live, both.fetcher);
	assert.deepEqual(both.tokenRequests[0]!.body, { repositories: ["Gasho.iOS"], permissions: { actions: "write" } });
	assert.deepEqual(both.urls, ["https://api.github.com/repos/4rtofl/Gasho.iOS/actions/workflows/release.yml/dispatches"]);
});
