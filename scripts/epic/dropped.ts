// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The runs of epic.yml that newer ones dropped, for the next run to do their work (4rtofl/Gasho.Epic#1695).
//
// The job `epic` runs one at a time (the concurrency group `epic`), and GitHub keeps one waiting run only: a newer one
// that comes to wait cancels it. So a dropped run always has a newer one after it, and nothing is lost as long as each
// run that goes takes on what was cancelled since the run before it looked. readDropped works that out from the list of
// the workflow's runs:
//
// - "The run before" is the newest run that read the list and tried all it took from it, which its step ABSORBED_STEP
//   says (also of a run that failed for one parent: one that keeps failing must not come back run after run). It goes
//   further back past the runs that did not: cancelled while they waited, fallen over before main.ts or in it, out of
//   the API's limit, or without the list. Those that fell over before main.ts are taken on as the dropped ones are.
// - It looked when that step started. What was cancelled after that is this run's to take on, whatever its number: runs
//   made in the same second may wait in another order than they were made in, so numbers alone would lose some. GitHub
//   may list a run as cancelled some seconds late, so LAG before that counts too. Two runs may both take one on at that
//   boundary, which only costs time: working a parent out again changes nothing.
// - A run a person cancelled, and one that ran out of `timeout-minutes` (GitHub ends it as cancelled), look the same as
//   a dropped one, and are taken on too: finding out would take a request for each, and doing a parent twice is harmless.
// - Skipped runs (the job's `if`) and the runs for other pull requests (`Epic other`) had nothing to do for a parent.
//
// Whom a run is for is in its name (`run-name` of epic.yml): the kind, a number, and for an issue its repository. Only
// runs of main's epic.yml in this repository are read by it. A pull request's run goes by the pull request's own
// epic.yml, which a fork may change, so that one is read by the branch and the repository GitHub says instead.
//
// A dropped sweep of every parent (`Epic all`) is taken on only when the last sweep ended SWEEP_MS ago: a sweep takes
// 4 to 7 minutes, and with one dropped every 10 minutes, each run would take that long and keep the approvals waiting.
// A run that took one on says so with its step SWEPT_STEP, since its name does not.
//
// The requests count against GITHUB_TOKEN's limit, which every workflow of the repository shares (#963): two a run
// mostly (a page of runs, the jobs of the run before), and MAX_PAGES + MAX_JOB_READS at most.

import { readFileSync } from "node:fs";
import { EPIC, OWNER, parentOfBranch, parseGitmodules } from "./plan.ts";

/** The names of the steps in epic.yml's job `epic`: main.ts, and what the job says of it afterwards. */
export const MAIN_STEP = "親を作り直す";
export const ABSORBED_STEP = "押し出された実行の分まで終えた";
export const SWEPT_STEP = "押し出された見直しを拾った";

/** A dropped sweep of every parent is taken on when the last one ended this long ago. */
export const SWEEP_MS = 30 * 60_000;
/** How late GitHub may list a run as cancelled. */
const LAG = 30_000;
/** The pages of 100 runs, and the runs whose jobs are read, at most. */
const MAX_PAGES = 3;
export const MAX_JOB_READS = 4;

/** A run of epic.yml, as GitHub lists it. */
export interface Run {
  id: number;
  run_number: number;
  event: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  updated_at: string;
  display_title: string;
  head_branch: string | null;
  head_repository: { full_name: string } | null;
}

/** What a run is for: every parent, main having moved, an issue (and its parent), a parent, or no parent at all. */
export type Target = { kind: "all" } | { kind: "main" } | { kind: "other" } | Issue | Parent;
type Issue = { kind: "issue"; repo: string; number: number };
type Parent = { kind: "parent"; parent: number };

export interface Dropped {
  /** The parents, and the issues whose parents to look up, each once, in the order to do them. */
  targets: (Issue | Parent)[];
  /** A run for main having moved is among them. */
  main: boolean;
  /** A sweep of every parent among them: none, one to take on, or one to leave since the last was not long ago. */
  sweep: "none" | "due" | "recent";
  /** How many runs these are from. */
  runs: number;
}

/** The repositories whose issues a run may be for: Gasho.Epic and those of the submodules. */
export function knownRepos(): string[] {
  return [EPIC, ...parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8")).map((s) => s.repo)];
}

/** What the name epic.yml gave a run says, or undefined for any other string. */
export function parseRunName(name: string, repos: string[]): Target | undefined {
  if (name === "Epic all") return { kind: "all" };
  if (name === "Epic main") return { kind: "main" };
  if (name === "Epic other") return { kind: "other" };
  const parent = /^Epic (?:epic\/|parent #?)([1-9][0-9]{0,8})$/.exec(name);
  if (parent) return { kind: "parent", parent: Number(parent[1]) };
  const issue = /^Epic issue ([A-Za-z0-9._-]+)#([1-9][0-9]{0,8})$/.exec(name);
  if (issue && repos.includes(issue[1])) return { kind: "issue", repo: issue[1], number: Number(issue[2]) };
  return undefined;
}

const isPullRequest = (run: Run) => run.event === "pull_request" || run.event === "pull_request_review";

/** What the run is for, or undefined when the bot cannot tell or does not trust what it says. */
export function targetOf(run: Run, repos: string[]): Target | undefined {
  if (run.head_repository?.full_name !== `${OWNER}/${EPIC}`) return undefined;
  if (isPullRequest(run)) {
    const parent = parentOfBranch(run.head_branch ?? "");
    return parent === undefined ? undefined : { kind: "parent", parent };
  }
  return run.head_branch === "main" ? parseRunName(run.display_title, repos) : undefined;
}

/** The list, starting at another place for each number: a sweep cut short leaves other parents each time. */
export function rotate<T>(list: T[], by: number): T[] {
  const at = list.length > 0 ? by % list.length : 0;
  return [...list.slice(at), ...list.slice(0, at)];
}

interface Step {
  name: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at?: string | null;
}
interface Api {
  rest<T>(method: string, path: string): Promise<T>;
}

/** The dropped runs this run (its id) is to take on. Throws when GitHub does not say. */
export async function readDropped(api: Api, o: { run: number; repos: string[]; now: number }): Promise<Dropped> {
  const base = `/repos/${OWNER}/${EPIC}/actions`;
  const runs = new Map<number, Run>();
  let pages = 0;
  let more = true;
  const nextPage = async () => {
    const page = await api.rest<{ workflow_runs: Run[] }>("GET", `${base}/workflows/epic.yml/runs?per_page=100&exclude_pull_requests=true&page=${++pages}`);
    for (const r of page.workflow_runs) if (r.id !== o.run) runs.set(r.id, r);
    more = page.workflow_runs.length === 100 && pages < MAX_PAGES;
  };
  const time = (at: string) => Date.parse(at);

  /** The runs that went, or fell over before main.ts, newest first: not the dropped, the waiting nor those of no parent. */
  const went = () =>
    [...runs.values()]
      .filter((r) => r.conclusion === "success" || r.conclusion === "failure" || r.status === "in_progress")
      .filter((r) => (targetOf(r, o.repos)?.kind ?? "other") !== "other")
      .sort((a, b) => b.run_number - a.run_number);

  // The job `epic` of a run: when main.ts started, whether it tried all it took from the list, and when it took a sweep on
  const jobs = new Map<number, { started?: number; through: boolean; swept?: number }>();
  const jobOf = async (r: Run) => {
    const known = jobs.get(r.id);
    if (known) return known;
    const { jobs: list } = await api.rest<{ jobs: { name: string; steps?: Step[] }[] }>("GET", `${base}/runs/${r.id}/jobs?per_page=100`);
    const steps = list.find((j) => j.name === "epic")?.steps ?? [];
    const main = steps.find((s) => s.name === MAIN_STEP && s.conclusion !== "skipped" && s.started_at);
    const passed = (name: string) => steps.find((s) => s.name === name && s.conclusion === "success");
    const swept = passed(SWEPT_STEP);
    const job = { started: main && time(main.started_at!), through: !!passed(ABSORBED_STEP), swept: swept && time(swept.completed_at ?? swept.started_at ?? r.updated_at) };
    jobs.set(r.id, job);
    return job;
  };

  // The run before: from when on the cancelled runs are this run's
  await nextPage();
  let since: number | undefined;
  let before: Run | undefined;
  const fellOver: Run[] = [];
  const looked = new Set<number>();
  while (since === undefined) {
    const next = went().find((r) => !looked.has(r.id));
    if (!next) {
      if (more) await nextPage();
      else since = 0; // none in all that was read: every dropped run there is this run's
      continue;
    }
    before = next;
    // Enough requests: it cannot have looked before it was made
    if (jobs.size >= MAX_JOB_READS) since = time(next.created_at);
    else {
      looked.add(next.id);
      const job = await jobOf(next);
      if (job.started !== undefined && job.through) since = job.started;
      else if (job.started === undefined) fellOver.push(next);
    }
  }
  // A run made just before that one may have been cancelled after it: read past it
  while (more && before && Math.min(...[...runs.values()].map((r) => time(r.created_at))) > time(before.created_at) - 60_000) await nextPage();

  const taken = [...runs.values()]
    .filter((r) => (r.conclusion === "cancelled" || r.conclusion === "timed_out") && time(r.updated_at) >= since - LAG)
    .concat(fellOver)
    .map((run) => ({ run, target: targetOf(run, o.repos) }))
    .filter((t): t is { run: Run; target: Exclude<Target, { kind: "other" }> } => t.target !== undefined && t.target.kind !== "other")
    // An approval or a `hold` first: someone waits for it
    .sort((a, b) => Number(isPullRequest(b.run)) - Number(isPullRequest(a.run)) || a.run.run_number - b.run.run_number);

  const targets = new Map<string, Issue | Parent>();
  for (const { target: t } of taken) if (t.kind === "issue" || t.kind === "parent") targets.set(JSON.stringify(t), t);

  /** Whether a sweep ended less than SWEEP_MS ago: one by its name, or one a run took on. */
  const sweptLately = async () => {
    const from = o.now - SWEEP_MS;
    const lately = went().filter((r) => r.status === "in_progress" || time(r.updated_at) > from);
    if (lately.some((r) => r.conclusion === "success" && targetOf(r, o.repos)?.kind === "all")) return true;
    for (const r of lately) {
      if (!jobs.has(r.id) && jobs.size >= MAX_JOB_READS) return false; // so many runs went that one more sweep does no harm
      if (((await jobOf(r)).swept ?? 0) > from) return true;
    }
    return false;
  };
  return {
    targets: [...targets.values()],
    main: taken.some((t) => t.target.kind === "main"),
    sweep: !taken.some((t) => t.target.kind === "all") ? "none" : (await sweptLately()) ? "recent" : "due",
    runs: taken.length,
  };
}
