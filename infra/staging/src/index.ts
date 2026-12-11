// The way in to the staging stage of Epic pull requests (#614, #623). README.md tells the whole.
//
// - /<number>/: after the Discord login (only the IDs in ALLOWED_DISCORD_IDS), puts the pull request in a cookie and
//   opens /. Every other path goes to that pull request's container while it is awake; a page load while it is asleep
//   wakes it (or queues it) and waits.
// - /_staging/api/deployments: the workflow puts a build up (POST {pr, sha}) and takes one down (DELETE …/<number>),
//   with NOTIFY_TOKEN. GET lists them; POST …/<number>/sleep puts one to sleep (the dashboard, #615, will too).
// - /staging/ (gasho-hub's paths for the front desk) never goes to a container from outside.

import * as auth from "./auth.ts";
import type { Env } from "./env.ts";
import * as pages from "./pages.ts";
import { isNavigation, PR_COOKIE, prOf, route } from "./route.ts";

export { ContainerProxy } from "@cloudflare/containers";
export { Reception } from "./reception.ts";
export { Slot } from "./slot.ts";

const REPO = "4rtofl/Gasho.Epic";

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
      if (r.kind === "app" && !isNavigation(request.method, request.headers)) return json({ error: "login required" }, 401);
      return redirect(`/auth/login?back=${encodeURIComponent(url.pathname)}`);
    }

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
