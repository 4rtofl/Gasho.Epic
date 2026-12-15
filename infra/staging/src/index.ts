// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The way in to the staging stage of Epic pull requests (#614, #623). README.md tells the whole.
//
// - /<number>/: after the Discord login (only the IDs in ALLOWED_DISCORD_IDS), puts the pull request in a cookie and
//   opens /. Every other path goes to that pull request's container while it is awake; a page load while it is asleep
//   wakes it (or queues it) and waits.
// - /_staging/api/deployments: the workflow puts a build up (POST {pr, sha}) and takes one down (DELETE …/<number>),
//   with NOTIFY_TOKEN. GET lists them; POST …/<number>/sleep puts one to sleep.
// - /admin: the dashboard (#615, #631), for the same people. It shows the slots, the queue, the deployments and this
//   billing period's cost, and changes n and puts deployments to sleep or takes them down.
// - /staging/ (gasho-hub's paths for the front desk) never goes to a container from outside.

import * as admin from "./admin.ts";
import * as auth from "./auth.ts";
import * as costs from "./costs.ts";
import type { Env } from "./env.ts";
import * as pages from "./pages.ts";
import { isNavigation, PR_COOKIE, prOf, type Route, route } from "./route.ts";

export { ContainerProxy } from "@cloudflare/containers";
export { Reception } from "./reception.ts";
export { Slot } from "./slot.ts";

const REPO = "4rtofl/Gasho.Epic";
/** The Worker's and the bucket's names (wrangler.jsonc): the cost is narrowed to them. */
const SCRIPT_NAME = "gasho-epic-staging";
const BUCKET_NAME = "gasho-epic-staging";

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const reception = (env: Env) => env.RECEPTION.getByName("main");

function redirect(to: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", ...headers } });
}

async function api(request: Request, env: Env, pr: number | undefined, action?: "sleep"): Promise<Response> {
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!env.NOTIFY_TOKEN || !auth.sameSecret(token, env.NOTIFY_TOKEN)) return json({ error: "unauthorized" }, 401);
  if (pr === undefined && request.method === "GET") return json(await reception(env).list());
  if (pr === undefined && request.method === "POST") {
    const body = (await request.json().catch(() => undefined)) as { pr?: unknown; sha?: unknown } | undefined;
    const n = Number(body?.pr);
    if (!Number.isInteger(n) || n <= 0 || typeof body?.sha !== "string" || !/^[0-9a-f]{40}$/.test(body.sha)) return json({ error: "want {pr, sha}" }, 400);
    if (!(await env.BUILDS.head(`pr/${n}/${body.sha}/bundle.tar.gz`))) return json({ error: `no build at pr/${n}/${body.sha}/` }, 409);
    await reception(env).deploy(n, body.sha);
    return json({ ok: true });
  }
  if (pr !== undefined && action === "sleep" && request.method === "POST") {
    await reception(env).sleep(pr);
    return json({ ok: true });
  }
  if (pr !== undefined && !action && request.method === "DELETE") return json({ removed: await reception(env).remove(pr) });
  return json({ error: "method not allowed" }, 405);
}

/** This billing period's cost, or why it is not shown. Never throws: the rest of the dashboard works without it. */
async function costView(env: Env, now: number): Promise<admin.CostView> {
  if (!env.CF_ANALYTICS_TOKEN) return { kind: "missing", message: "分析 API の鍵（Worker の secret CF_ANALYTICS_TOKEN）が無いので、費用は出せません（README の「検証ステージ」）。" };
  if (!/^[0-9a-f]{32}$/.test(env.CF_ACCOUNT_ID ?? "")) return { kind: "missing", message: "アカウントの ID（CF_ACCOUNT_ID）が無いので、費用は出せません。Staging deploy が入れます。" };
  try {
    const c = await costs.costs({
      target: {
        accountId: env.CF_ACCOUNT_ID ?? "",
        scriptName: SCRIPT_NAME,
        bucketName: BUCKET_NAME,
        doNamespaceIds: costs.namespaceIds(env.DO_NAMESPACE_IDS?.trim() ? env.DO_NAMESPACE_IDS : env.DO_NAMESPACE_IDS_AUTO),
        containerAppId: costs.appId(env.CONTAINER_APP_ID) ?? costs.appId(env.CONTAINER_APP_ID_AUTO),
      },
      token: env.CF_ANALYTICS_TOKEN,
      now: new Date(now),
      billingDay: costs.billingDay(env.BILLING_DAY),
      url: env.CF_GRAPHQL_URL,
    });
    return { kind: "costs", costs: c };
  } catch (err) {
    return { kind: "missing", message: `費用を出せませんでした：${err instanceof Error ? err.message : err}` };
  }
}

/** A form post from the dashboard's own page: the browser says where it comes from (no other site may post here). */
function sameOrigin(request: Request, origin: string): boolean {
  const o = request.headers.get("origin");
  if (o) return o === origin;
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/** What /admin?done=… says after a form did its work (only these, with numbers: nothing else of the URL is shown). */
function doneNotice(q: URLSearchParams): admin.Notice | undefined {
  const v = Number(q.get("v"));
  if (!Number.isInteger(v) || v <= 0) return undefined;
  switch (q.get("done")) {
    case "n":
      return { ok: true, text: `n を ${v} にしました。` };
    case "sleep":
      return { ok: true, text: `PR #${v} を休ませました。` };
    case "remove":
      return { ok: true, text: `PR #${v} のデプロイを破棄しました。` };
  }
  return undefined;
}

async function adminAction(request: Request, env: Env, r: Extract<Route, { kind: "adminAction" }>, user: auth.User, url: URL, now: number): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405, headers: { allow: "POST" } });
  if (!sameOrigin(request, url.origin)) return pages.errorPage("このサイトの画面からだけ操作できます。", 403);
  const desk = reception(env);
  const done = (what: string, v: number) => new Response(null, { status: 303, headers: { location: `/admin?done=${what}&v=${v}`, "cache-control": "no-store" } });
  if (r.action === "setN") {
    const form = await request.formData().catch(() => undefined);
    const raw = String(form?.get("n") ?? "").trim();
    const res = await desk.setN(/^-?\d+$/.test(raw) ? Number(raw) : Number.NaN);
    if (!res.ok) {
      return admin.adminPage({ user: user.name, listing: await desk.list(), costs: await costView(env, now), repo: REPO, now, notice: { ok: false, text: res.error }, status: 400 });
    }
    console.log(`${user.name} (${user.id}) set n to ${res.n}`);
    return done("n", res.n);
  }
  if (r.action === "sleep") {
    await desk.sleep(r.pr);
    console.log(`${user.name} (${user.id}) put #${r.pr} to sleep`);
    return done("sleep", r.pr);
  }
  await desk.remove(r.pr);
  console.log(`${user.name} (${user.id}) took #${r.pr} down`);
  return done("remove", r.pr);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const r = route(url.pathname);
    const now = Date.now();
    const secure = url.protocol === "https:";
    const jar = auth.cookies(request.headers.get("cookie"));
    const allowed = auth.allowList(env.ALLOWED_DISCORD_IDS);
    const secret = env.SESSION_SECRET ?? "";

    if (r.kind === "blocked") return new Response("not found", { status: 404 });
    if (r.kind === "api") return api(request, env, r.pr, r.action);

    if (r.kind === "logout") return redirect("/_staging/", { "set-cookie": auth.setCookie(auth.SESSION_COOKIE, "", 0, secure) });

    if (r.kind === "login") {
      if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !secret) return pages.errorPage("Discord の OAuth アプリか SESSION_SECRET が設定されていません（README.md）。", 503);
      const state = auth.nonce();
      const value = await auth.sign(secret, { kind: "state", state, back: auth.safeReturn(url.searchParams.get("back")), exp: now + auth.STATE_MS });
      return redirect(auth.authorizeUrl(env.DISCORD_BASE || auth.DISCORD, env.DISCORD_CLIENT_ID, `${url.origin}/auth/callback`, state), {
        "set-cookie": auth.setCookie(auth.STATE_COOKIE, value, auth.STATE_MS, secure),
      });
    }

    if (r.kind === "callback") {
      const st = await auth.verify(secret, jar[auth.STATE_COOKIE], now);
      const code = url.searchParams.get("code");
      if (!st || st.kind !== "state" || st.state !== url.searchParams.get("state") || !code) return pages.errorPage("ログインをやり直してください（state が合いません）。", 400);
      let user: auth.User;
      try {
        user = await auth.discordUser(env.DISCORD_BASE || auth.DISCORD, {
          clientId: env.DISCORD_CLIENT_ID ?? "",
          clientSecret: env.DISCORD_CLIENT_SECRET ?? "",
          code,
          redirectUri: `${url.origin}/auth/callback`,
        });
      } catch (err) {
        return pages.errorPage(`Discord でログインできませんでした：${err instanceof Error ? err.message : err}`, 502);
      }
      if (!allowed.has(user.id)) return pages.forbiddenPage(user.id);
      const headers = new Headers({ location: typeof st.back === "string" ? auth.safeReturn(st.back) : "/", "cache-control": "no-store" });
      headers.append("set-cookie", auth.setCookie(auth.SESSION_COOKIE, await auth.sessionValue(secret, user, now), auth.SESSION_MS, secure));
      headers.append("set-cookie", auth.setCookie(auth.STATE_COOKIE, "", 0, secure));
      return new Response(null, { status: 302, headers });
    }

    // Everything else is for the people of the allow list only.
    const user = await auth.sessionUser(secret, jar[auth.SESSION_COOKIE], allowed, now);
    if (!user) {
      if ((r.kind === "app" || r.kind === "adminAction") && !isNavigation(request.method, request.headers)) return json({ error: "login required" }, 401);
      return redirect(`/auth/login?back=${encodeURIComponent(url.pathname)}`);
    }

    if (r.kind === "admin") {
      const [listing, cost] = await Promise.all([reception(env).list(), costView(env, now)]);
      return admin.adminPage({ user: user.name, listing, costs: cost, repo: REPO, now, notice: doneNotice(url.searchParams) });
    }

    if (r.kind === "adminAction") return adminAction(request, env, r, user, url, now);

    if (r.kind === "list") {
      const l = await reception(env).list();
      return pages.listPage(user.name, l.deployments.map((d) => ({ pr: d.pr, sha: d.sha, phase: d.phase })), REPO);
    }

    if (r.kind === "status") {
      return json(await reception(env).visit(r.pr, url.origin));
    }

    if (r.kind === "open") {
      const before = prOf(jar[PR_COOKIE]);
      const cookie = auth.setCookie(PR_COOKIE, String(r.pr), auth.SESSION_MS, secure);
      return pages.switchPage(r.pr, cookie, before !== undefined && before !== r.pr);
    }

    // The screen: to the container of the pull request in the cookie.
    const pr = prOf(jar[PR_COOKIE]);
    if (pr === undefined) return isNavigation(request.method, request.headers) ? redirect("/_staging/") : json({ error: "no stage chosen" }, 404);
    const nav = isNavigation(request.method, request.headers);
    const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    if (nav || upgrade) {
      const view = await reception(env).visit(pr, url.origin);
      if (view.kind === "missing") return nav ? pages.missingPage(pr) : json({ error: "missing" }, 404);
      if (view.kind !== "awake" || !view.ready) return nav ? pages.waitPage(pr, view) : json({ error: "asleep" }, 503);
    }
    // gasho-hub's registration is the container's own (entrypoint.sh): the person's cookies stay here.
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    return env.SLOT.getByName(`pr-${pr}`).fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;
