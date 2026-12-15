// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// One pull request's container (#614, #623): a Durable Object per pull request (named pr-<number>), running
// container/entrypoint.sh. The front desk (reception.ts) alone decides when it starts and stops: a request that comes
// while it is not running gets 503, and does not start it (the Container class would, with no pull request to run).
//
// The container has no way out (enableInternet: false). Its one host, builds.internal, is answered here from R2 with
// the build of its own pull request and sha, so the container needs no key to take it.

import { Container, type OutboundHandlerContext } from "@cloudflare/containers";
import type { Env } from "./env.ts";

/** The port of the screen and gasho-hub (Caddy), and gasho-hub's own (GET /staging/idle). */
export const WEB_PORT = 8080;
export const HUB_PORT = 7742;

export interface Boot {
  pr: number;
  sha: string;
  /** The stage's origin: the screen reaches gasho-hub there. */
  origin: string;
}

interface BuildParams {
  pr: number;
  sha: string;
}

export class Slot extends Container<Env> {
  defaultPort = WEB_PORT;
  requiredPorts = [WEB_PORT];
  // The front desk puts it to sleep; this only catches one the front desk forgot (it was reset, say).
  sleepAfter = "2h";
  enableInternet = false;

  /** Starts the container on the pull request's build, and waits until the screen answers. */
  async boot(b: Boot): Promise<void> {
    await this.ctx.storage.put("boot", b);
    if (this.env.DEV_CONTAINER_URL) return this.devBoot();
    if (this.ctx.container?.running) await this.destroy().catch(() => {});
    await this.setOutboundByHost<BuildParams>("builds.internal", "build", { pr: b.pr, sha: b.sha });
    await this.startAndWaitForPorts({
      ports: [WEB_PORT],
      startOptions: {
        envVars: { GASHO_STAGING_PR: String(b.pr), GASHO_STAGING_SHA: b.sha, GASHO_STAGING_ORIGIN: b.origin },
      },
      cancellationOptions: { portReadyTimeoutMS: 180_000, waitInterval: 1000 },
    });
  }

  /** Stops the container. Its disk goes with it. */
  async halt(): Promise<void> {
    await this.ctx.storage.delete("boot");
    if (this.env.DEV_CONTAINER_URL) return;
    if (this.ctx.container?.running) await this.stop();
  }

  /** Whether the container runs (or is starting). */
  async running(): Promise<boolean> {
    if (this.env.DEV_CONTAINER_URL) return (await this.ctx.storage.get("boot")) !== undefined;
    return this.ctx.container?.running ?? false;
  }

  /** Whether the screen is up. */
  async ready(): Promise<boolean> {
    if (this.env.DEV_CONTAINER_URL) return (await this.ctx.storage.get("boot")) !== undefined && (await this.dev("/web/config.json")).ok;
    return (await this.getState()).status === "healthy";
  }

  /** What gasho-hub says on GET /staging/idle, or undefined when it does not answer. */
  async idle(): Promise<unknown> {
    if (this.env.DEV_CONTAINER_URL) {
      const res = await this.dev("/staging/idle", undefined, this.env.DEV_HUB_URL);
      return res.ok ? res.json() : undefined;
    }
    if (!this.ctx.container?.running) return undefined;
    try {
      const res = await this.containerFetch("http://hub/staging/idle", { headers: { accept: "application/json" } }, HUB_PORT);
      return res.ok ? await res.json() : undefined;
    } catch {
      return undefined;
    }
  }

  override async fetch(request: Request): Promise<Response> {
    if (this.env.DEV_CONTAINER_URL) {
      if ((await this.ctx.storage.get("boot")) === undefined) return new Response(JSON.stringify({ error: "asleep" }), { status: 503, headers: { "content-type": "application/json" } });
      const u = new URL(request.url);
      return fetch(new Request(new URL(u.pathname + u.search, this.env.DEV_CONTAINER_URL), request));
    }
    if (!this.ctx.container?.running) {
      return new Response(JSON.stringify({ error: "asleep" }), { status: 503, headers: { "content-type": "application/json", "retry-after": "5" } });
    }
    return super.fetch(request);
  }

  // ---- To try it by hand where wrangler dev cannot run containers (README.md「手元で試す」) ----
  // With DEV_CONTAINER_URL (only ever in .dev.vars), the "container" is one started by hand with docker run: starting
  // and stopping only mark it awake or asleep, and requests go to that URL. Unset, none of this runs.

  private async dev(path: string, init?: RequestInit, base = this.env.DEV_CONTAINER_URL): Promise<Response> {
    try {
      return await fetch(new URL(path, base), init);
    } catch {
      return new Response("unreachable", { status: 502 });
    }
  }

  private async devBoot(): Promise<void> {
    for (let i = 0; i < 60; i++) {
      if ((await this.dev("/web/config.json")).ok) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`DEV_CONTAINER_URL (${this.env.DEV_CONTAINER_URL}) does not answer`);
  }

  override onActivityExpired(): Promise<void> {
    return this.halt();
  }
}

// Through the setter the Container class keeps its handlers with (a static field of the class would go round it).
Slot.outboundHandlers = {
  /** GET http://builds.internal/bundle.tar.gz: the build this container runs, and nothing else. */
  async build(req: Request, env: Env, ctx: OutboundHandlerContext<BuildParams>) {
    const p = ctx.params;
    if (!p || req.method !== "GET" || new URL(req.url).pathname !== "/bundle.tar.gz") return new Response("not found", { status: 404 });
    const obj = await env.BUILDS.get(`pr/${p.pr}/${p.sha}/bundle.tar.gz`);
    if (!obj) return new Response("no build", { status: 404 });
    return new Response(obj.body, { headers: { "content-type": "application/gzip", "content-length": String(obj.size) } });
  },
};
