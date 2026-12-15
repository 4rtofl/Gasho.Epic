// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The front desk (#614, #623): one Durable Object (named "main") that keeps the slots, the queue and each pull
// request's deployment, and starts and stops the containers (slot.ts). What it decides is in schedule.ts; this file
// keeps the state and does the effects. The dashboard (#615) reads list() and calls setN(), sleep() and remove().
//
// An alarm runs every minute while something is awake or queued: it asks each awake container's gasho-hub when a
// person last did something (GET /staging/idle) and puts it to sleep after 15 minutes, and wakes the queue.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";
import * as schedule from "./schedule.ts";

const TICK_MS = 60_000;
/** An awake one whose container is not running this long after the wake lost its start (a deploy, say): start it again. */
const BOOT_LOST_MS = 4 * 60_000;

export type { Listing } from "./schedule.ts";

export class Reception extends DurableObject<Env> {
  private async load(): Promise<schedule.State> {
    return (await this.ctx.storage.get<schedule.State>("state")) ?? schedule.emptyState();
  }

  private max(): number {
    const m = Number(this.env.MAX_INSTANCES);
    return Number.isFinite(m) && m > 0 ? m : schedule.DEFAULT_N;
  }

  /** Keeps the state, then does the effects (starting a container takes a while: it is not waited for). */
  private async apply(r: schedule.Result): Promise<void> {
    await this.ctx.storage.put("state", r.state);
    const origin = (await this.ctx.storage.get<string>("origin")) ?? "";
    for (const e of r.effects) {
      const slot = this.env.SLOT.getByName(`pr-${e.pr}`);
      if (e.kind === "stop") await slot.halt().catch((err) => console.error(`stop #${e.pr}: ${err}`));
      else
        this.ctx.waitUntil(
          slot.boot({ pr: e.pr, sha: e.sha, origin }).catch(async (err) => {
            // It did not come up: put it back to sleep, so that its slot frees and the next visit tries again.
            console.error(`start #${e.pr}: ${err}`);
            await this.sleep(e.pr);
          }),
        );
    }
    if (r.state.deployments.some((d) => d.phase !== "asleep") && (await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    }
  }

  async deploy(pr: number, sha: string): Promise<void> {
    await this.apply(schedule.deploy(await this.load(), pr, sha, Date.now()));
  }

  /** Whether there was a deployment to take down. */
  async remove(pr: number): Promise<boolean> {
    const s = await this.load();
    const had = s.deployments.some((d) => d.pr === pr);
    await this.apply(schedule.remove(s, pr, Date.now()));
    if (had) await this.env.SLOT.getByName(`pr-${pr}`).halt().catch(() => {});
    return had;
  }

  /** A person opened the pull request's stage (origin: where they opened it). */
  async visit(pr: number, origin: string): Promise<schedule.View & { ready?: boolean }> {
    await this.ctx.storage.put("origin", origin);
    const r = schedule.visit(await this.load(), pr, Date.now());
    await this.apply(r);
    if (r.view.kind !== "awake") return r.view;
    const slot = this.env.SLOT.getByName(`pr-${pr}`);
    const ready = await slot.ready();
    const d = r.state.deployments.find((x) => x.pr === pr);
    if (!ready && d?.awakeSince !== undefined && Date.now() - d.awakeSince > BOOT_LOST_MS && !(await slot.running())) {
      console.log(`#${pr}: awake but its container is not running: starting it again`);
      await this.apply({ state: r.state, effects: [{ kind: "start", pr, sha: d.sha }] });
    }
    return { ...r.view, ready };
  }

  async sleep(pr: number): Promise<void> {
    await this.apply(schedule.sleep(await this.load(), pr, Date.now()));
  }

  /** Changes n (the slots awake at once) with no deploy. Over max_instances is refused. */
  async setN(n: number): Promise<{ ok: true; n: number } | { ok: false; error: string }> {
    const r = schedule.setN(await this.load(), n, this.max(), Date.now());
    if (r.error) return { ok: false, error: r.error };
    await this.apply(r);
    return { ok: true, n: r.state.n };
  }

  async list(): Promise<schedule.Listing> {
    const s = await this.load();
    const now = Date.now();
    return {
      n: s.n,
      max: this.max(),
      deployments: s.deployments.map((d) => ({ ...d, awakeTotalMs: schedule.awakeMsOf(d, now) })),
      queue: schedule.queue(s).map((d) => d.pr),
    };
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    let s = (await this.load());
    for (const d of schedule.awake(s)) {
      const idle = schedule.parseIdle(await this.env.SLOT.getByName(`pr-${d.pr}`).idle());
      if (schedule.shouldSleep(d, idle, now)) {
        console.log(`#${d.pr} sleeps: no one for 15 minutes`);
        const r = schedule.sleep(s, d.pr, now);
        await this.apply(r);
        s = r.state;
      }
    }
    await this.apply(schedule.tick(s, now));
    if ((await this.load()).deployments.some((d) => d.phase !== "asleep")) await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }
}
