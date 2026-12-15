// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the front desk (the Reception Durable Object) decides, with no Cloudflare in it, so node --test can test it:
// which pull requests are awake in a slot, which wait in the queue, and when one goes to sleep (#614, #623).
//
// - A deployment is one pull request's build (pr/<number>/<sha>/ in R2). It starts asleep: nothing runs until a person
//   opens /<number>/.
// - n is the number of slots: deployments awake at once. Asleep ones do not count. When a person opens an asleep one and
//   a slot is free, it wakes; else it waits in the queue, and the page shows its place.
// - A waiting page asks again every few seconds. A place nobody asked about for QUEUE_TTL_MS is given up.
// - A deployment no person touched for IDLE_MS, with no session at work, goes to sleep, and the head of the queue wakes.
// - The time each one was awake is added up, for the dashboard (#615).
//
// The functions return the new state and what to do to the containers (effects); reception.ts does it.

export const DEFAULT_N = 2;
export const IDLE_MS = 15 * 60_000;
export const QUEUE_TTL_MS = 2 * 60_000;
/** With a session at work, it sleeps after this long with no person's input. */
export const BUSY_MAX_MS = 60 * 60_000;

export type Phase = "asleep" | "awake" | "queued";

export interface Deployment {
  pr: number;
  sha: string;
  /** When this sha was put up (ms). */
  deployedAt: number;
  phase: Phase;
  /** The slot (0 to n − 1), while awake. */
  slot?: number;
  /** When it woke (ms), while awake. */
  awakeSince?: number;
  /** The time awake before awakeSince (ms). */
  awakeMs: number;
  /** When it joined the queue and when its page last asked (ms), while queued. */
  queuedAt?: number;
  polledAt?: number;
}

export interface State {
  n: number;
  deployments: Deployment[];
}

export type Effect = { kind: "start"; pr: number; sha: string } | { kind: "stop"; pr: number };

export interface Result {
  state: State;
  effects: Effect[];
}

/** What the front desk tells the dashboard (#615). */
export interface Listing {
  n: number;
  /** max_instances: n cannot go over it. */
  max: number;
  deployments: (Deployment & { awakeTotalMs: number })[];
  /** The pull requests in the queue, first come first. */
  queue: number[];
}

export type View = { kind: "missing" } | { kind: "awake"; sha: string } | { kind: "queued"; position: number; of: number };

export const emptyState = (n = DEFAULT_N): State => ({ n, deployments: [] });

const clone = (s: State): State => ({ n: s.n, deployments: s.deployments.map((d) => ({ ...d })) });
const find = (s: State, pr: number) => s.deployments.find((d) => d.pr === pr);
export const awake = (s: State) => s.deployments.filter((d) => d.phase === "awake");
/** The queue, first come first. */
export const queue = (s: State) =>
  s.deployments.filter((d) => d.phase === "queued").sort((a, b) => (a.queuedAt ?? 0) - (b.queuedAt ?? 0) || a.pr - b.pr);

/** The time awake in all, up to now (ms). */
export const awakeMsOf = (d: Deployment, now: number) => d.awakeMs + (d.phase === "awake" && d.awakeSince !== undefined ? Math.max(0, now - d.awakeSince) : 0);

function freeSlot(s: State): number {
  const used = new Set(awake(s).map((d) => d.slot));
  let i = 0;
  while (used.has(i)) i++;
  return i;
}

function wake(s: State, d: Deployment, now: number, effects: Effect[]) {
  d.slot = freeSlot(s);
  d.phase = "awake";
  d.awakeSince = now;
  delete d.queuedAt;
  delete d.polledAt;
  effects.push({ kind: "start", pr: d.pr, sha: d.sha });
}

function putToSleep(d: Deployment, now: number, effects: Effect[]) {
  if (d.phase === "awake") {
    d.awakeMs = awakeMsOf(d, now);
    effects.push({ kind: "stop", pr: d.pr });
  }
  d.phase = "asleep";
  delete d.slot;
  delete d.awakeSince;
  delete d.queuedAt;
  delete d.polledAt;
}

/** Gives up the places no page asked about for QUEUE_TTL_MS, and wakes the head of the queue while a slot is free. */
function fill(s: State, now: number, effects: Effect[]) {
  for (const d of queue(s)) if (now - (d.polledAt ?? 0) >= QUEUE_TTL_MS) putToSleep(d, now, effects);
  for (const d of queue(s)) {
    if (awake(s).length >= s.n) break;
    wake(s, d, now, effects);
  }
}

/** A build of the pull request was put up. A new one starts asleep; an awake one starts again on the new sha. */
export function deploy(state: State, pr: number, sha: string, now: number): Result {
  const s = clone(state);
  const effects: Effect[] = [];
  const d = find(s, pr);
  if (!d) {
    s.deployments.push({ pr, sha, deployedAt: now, phase: "asleep", awakeMs: 0 });
  } else if (d.sha !== sha) {
    d.sha = sha;
    d.deployedAt = now;
    if (d.phase === "awake") effects.push({ kind: "stop", pr }, { kind: "start", pr, sha });
  }
  return { state: s, effects };
}

/** The deployment is gone (its approvals came, or the pull request closed). Its slot goes to the head of the queue. */
export function remove(state: State, pr: number, now: number): Result {
  const s = clone(state);
  const effects: Effect[] = [];
  const d = find(s, pr);
  if (d) {
    putToSleep(d, now, effects);
    s.deployments = s.deployments.filter((x) => x.pr !== pr);
  }
  fill(s, now, effects);
  return { state: s, effects };
}

/** A person opened (or a waiting page asked about) /<pr>/: wake it, or queue it, and say which. */
export function visit(state: State, pr: number, now: number): Result & { view: View } {
  const s = clone(state);
  const effects: Effect[] = [];
  fill(s, now, effects);
  const d = find(s, pr);
  if (!d) return { state: s, effects, view: { kind: "missing" } };
  if (d.phase === "asleep") {
    if (awake(s).length < s.n && queue(s).length === 0) wake(s, d, now, effects);
    else {
      d.phase = "queued";
      d.queuedAt = now;
    }
  }
  if (d.phase === "queued") {
    d.polledAt = now;
    const q = queue(s);
    return { state: s, effects, view: { kind: "queued", position: q.findIndex((x) => x.pr === pr) + 1, of: q.length } };
  }
  return { state: s, effects, view: { kind: "awake", sha: d.sha } };
}

/** Puts an awake (or queued) deployment to sleep, and wakes the head of the queue. */
export function sleep(state: State, pr: number, now: number): Result {
  const s = clone(state);
  const effects: Effect[] = [];
  const d = find(s, pr);
  if (d) putToSleep(d, now, effects);
  fill(s, now, effects);
  return { state: s, effects };
}

/** Why n cannot be set to this value (an integer from 1 to max, max_instances), or undefined when it can. */
export function badN(n: unknown, max: number): string | undefined {
  if (typeof n !== "number" || !Number.isInteger(n)) return "n は整数で指定してください";
  if (n < 1) return "n は 1 以上にしてください";
  if (n > max) return `n は max_instances（${max}）を超えられません`;
  return undefined;
}

/**
 * Changes n. A value over max (max_instances), under 1 or not an integer is refused: the state stays and `error` says
 * why. Fewer slots do not stop the ones awake: they sleep as they go idle, and no new one wakes until fewer than n are
 * awake.
 */
export function setN(state: State, n: number, max: number, now: number): Result & { error?: string } {
  const error = badN(n, max);
  if (error) return { state: clone(state), effects: [], error };
  const s = clone(state);
  const effects: Effect[] = [];
  s.n = n;
  fill(s, now, effects);
  return { state: s, effects };
}

/** Wakes the queue as slots free and gives up the places nobody waits for (the alarm calls it). */
export function tick(state: State, now: number): Result {
  const s = clone(state);
  const effects: Effect[] = [];
  fill(s, now, effects);
  return { state: s, effects };
}

/** What gasho-hub answers on GET /staging/idle (Gasho.Hub's docs/staging.md). */
export interface Idle {
  lastUserInputAt: string | null;
  busySessions: number;
}

/** Parses the hub's answer; undefined when it is not that shape. */
export function parseIdle(v: unknown): Idle | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const last = o.lastUserInputAt;
  if (last !== null && (typeof last !== "string" || Number.isNaN(Date.parse(last)))) return undefined;
  if (typeof o.busySessions !== "number" || !Number.isFinite(o.busySessions)) return undefined;
  return { lastUserInputAt: last, busySessions: o.busySessions };
}

/**
 * Whether an awake deployment should sleep: no session at work, and no person did anything for IDLE_MS since the later
 * of their last input and the wake. When the hub did not answer (idle is undefined), only the time since the wake counts.
 */
export function shouldSleep(d: Deployment, idle: Idle | undefined, now: number): boolean {
  if (d.phase !== "awake" || d.awakeSince === undefined) return false;
  const last = idle?.lastUserInputAt ? Date.parse(idle.lastUserInputAt) : 0;
  const quiet = now - Math.max(last, d.awakeSince);
  // A session at work keeps it awake, but not for ever: a stuck one would hold the slot.
  if (idle && idle.busySessions > 0) return quiet >= BUSY_MAX_MS;
  return quiet >= IDLE_MS;
}
