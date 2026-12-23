// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The watch on main's macOS checks (4rtofl/Gasho.Epic#1550). Gasho.GPUI, Gasho.Hub and Gasho.Web check macOS on main, not
// on their pull requests (#1549), so a failure stops no pull request: this tells Discord of it. It reads GitHub and posts
// from here, as the webhook is a secret of Gasho.Epic alone. main.ts gives it the clients.
//
// - Which runs: those of WORKFLOW on main, by a push or by hand, made within LOOKBACK and completed. A run by hand on
//   another branch is not main's.
// - What is told: a job on a macOS runner (its labels, not its name) that failed, or went past its time limit.
// - What is not: a job no runner took, or that gave way to the next push. GitHub gives it the conclusion cancelled, with no
//   runner, though the run's own conclusion may be failure: so the jobs are read, not the run's conclusion alone. A job
//   that a person stopped is not told either: it is cancelled as one past its limit is, and only its annotation tells
//   them apart.
// - Once: the runs looked at are kept in one comment of the bot's on LEDGER_ISSUE. A run told of is not told of again, even
//   when it is run again and fails again; one not told of is looked at again only when it is run again. The comment is
//   written before Discord is told, and what Discord did not take is put back, so the next sweep tries once more.

import { isStatus, type GitHub } from "../lib/github.ts";
import { defuse, DISCORD_LIMIT, type DiscordMessage } from "../staging/discord.ts";
import { COMMENT_AUTHORS, type Comment } from "../staging/plan.ts";

const OWNER = "4rtofl";
export const REPOS = ["Gasho.GPUI", "Gasho.Hub", "Gasho.Web"] as const;
/** The workflow of main's macOS checks: the same file name in the three. */
export const WORKFLOW = "macos.yml";
/** The issue whose comment keeps what was looked at: the one that moved the checks to main. It may be closed. */
export const LEDGER_ISSUE = 1549;
/** How far back runs are listed, by when they were made: a job may wait for a runner for hours, and then run. */
export const LOOKBACK = 3 * 24 * 60 * 60 * 1000;
/** How long the comment keeps a run: longer than it is listed, so that none is forgotten while still listed. */
const KEEP = LOOKBACK + 24 * 60 * 60 * 1000;

export interface Run {
  id: number;
  run_attempt: number;
  event: string;
  head_branch: string | null;
  head_sha: string;
  /** The first line of the commit's message, for a push. */
  display_title: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
}

export interface Job {
  id: number;
  name: string;
  conclusion: string | null;
  /** What the job runs on (runs-on). */
  labels: string[];
  /** 0 or null when no runner took it. */
  runner_id: number | null;
  steps?: { name: string; conclusion: string | null }[];
}

export interface Failure {
  job: string;
  /** The steps that failed. */
  steps: string[];
  timedOut: boolean;
}

const ran = (j: Job) => Boolean(j.runner_id) && j.labels.some((l) => /^macos\b/i.test(l));

/** The jobs on macOS that ran and were cancelled: past their time limit, or stopped by a person. */
const stopped = (jobs: Job[]) => jobs.filter((j) => ran(j) && j.conclusion === "cancelled");

/** The macOS checks of a run that failed. `overran` says of a cancelled job that it was past its time limit. */
export function failuresOf(jobs: Job[], overran: (j: Job) => boolean): Failure[] {
  return jobs.filter(ran).flatMap((j) => {
    const timedOut = j.conclusion === "timed_out" || (j.conclusion === "cancelled" && overran(j));
    if (!timedOut && j.conclusion !== "failure") return [];
    return [{ job: j.name, steps: (j.steps ?? []).filter((s) => s.conclusion === "failure").map((s) => s.name), timedOut }];
  });
}

// ---- What was looked at ----

export interface Entry {
  /** The attempt looked at. */
  attempt: number;
  /** When the run was made. */
  at: string;
  /** Discord was told of the run: its commit, short. */
  told?: string;
}

export interface Ledger {
  /** By `<repository>/<run>`. */
  runs: Record<string, Entry>;
}

const MARK = "gasho-macos-main";
const keyOf = (repo: string, run: Run) => `${repo}/${run.id}`;

export function ledgerBody(ledger: Ledger): string {
  const told = Object.entries(ledger.runs)
    .filter(([, e]) => e.told)
    .sort(([, a], [, b]) => b.at.localeCompare(a.at))
    .map(([key, e]) => {
      const [repo, id] = key.split("/");
      return `- ${repo} \`${e.told}\`：https://github.com/${OWNER}/${repo}/actions/runs/${id}`;
    });
  return `<!-- ${MARK} ${JSON.stringify(ledger)} -->
main の macOS の確かめの見張り（#1550）の記録です。bot が書き換えます。この数日に Discord へ知らせた失敗：

${told.length ? told.join("\n") : "なし"}`;
}

/** What the comment keeps; empty with no comment. Throws when it does not read: going on would tell everything again. */
export function ledgerOf(body: string | undefined): Ledger {
  if (body === undefined) return { runs: {} };
  const m = new RegExp(`^<!-- ${MARK} (.*) -->`).exec(body);
  try {
    const v = JSON.parse(m![1]);
    if (typeof v?.runs === "object" && v.runs !== null && !Array.isArray(v.runs)) return { runs: v.runs };
  } catch {
    // Told below.
  }
  throw new Error(`#${LEDGER_ISSUE} の記録のコメント（${MARK}）を読めない。直すか消すと、また見張る（消すと、${LOOKBACK / 86_400_000} 日以内の失敗を知らせ直す）`);
}

const ledgerComment = (comments: Comment[]) =>
  comments.find((c) => c.user?.type === "Bot" && COMMENT_AUTHORS.includes(c.user.login) && (c.body ?? "").startsWith(`<!-- ${MARK} `));

// ---- The message ----

/** The message of a run whose macOS checks failed. It mentions no one. */
export function failureMessage(o: { repo: string; run: Run; failures: Failure[] }): DiscordMessage {
  const { repo, run } = o;
  const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
  const jobs = o.failures.map((f) => {
    const why = f.timedOut ? "時間切れ" : f.steps.join("・");
    return defuse(why ? `${f.job}（${why}）` : f.job);
  });
  const lines = [
    `main の macOS の確かめが落ちました：${repo}`,
    `コミット：\`${run.head_sha.slice(0, 7)}\` ${cut(defuse(run.display_title), 200)} <https://github.com/${OWNER}/${repo}/commit/${run.head_sha}>`,
    `落ちた所：${cut(jobs.join("、"), 500)}`,
    `run：<${run.html_url}>`,
  ];
  return { content: lines.join("\n").slice(0, DISCORD_LIMIT), allowed_mentions: { parse: [], users: [] } };
}

// ---- The sweep ----

export interface Sweep {
  gh: GitHub;
  /** Where LEDGER_ISSUE is. */
  repo: string;
  now: number;
  /** Tells Discord; what went wrong, if it did not take it. Without it, nothing is written or told (plan). */
  post?: (m: DiscordMessage) => Promise<string | undefined>;
  log: (line: string) => void;
  warn: (line: string) => void;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The runs of WORKFLOW on main made within LOOKBACK; none when the repository has no such workflow. */
async function runsOf(gh: GitHub, repo: string, now: number): Promise<Run[] | undefined> {
  const from = `${new Date(now - LOOKBACK).toISOString().slice(0, 19)}Z`;
  const runs: Run[] = [];
  for (let page = 1; ; page++) {
    const path = `/repos/${OWNER}/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&created=${encodeURIComponent(`>=${from}`)}&per_page=100&page=${page}`;
    try {
      const { workflow_runs } = await gh.rest<{ workflow_runs: Run[] }>("GET", path);
      runs.push(...workflow_runs);
      if (workflow_runs.length < 100) return runs;
    } catch (e) {
      if (isStatus(e, 404)) return undefined;
      throw e;
    }
  }
}

async function failuresIn(gh: GitHub, repo: string, run: Run): Promise<Failure[]> {
  const { jobs } = await gh.rest<{ jobs: Job[] }>("GET", `/repos/${OWNER}/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  const overran = new Set<number>();
  for (const j of stopped(jobs)) {
    const notes = await gh.all<{ message?: string | null }>(`/repos/${OWNER}/${repo}/check-runs/${j.id}/annotations`);
    if (notes.some((n) => /exceeded the maximum execution time/i.test(n.message ?? ""))) overran.add(j.id);
  }
  return failuresOf(jobs, (j) => overran.has(j.id));
}

/** Looks at the three repositories once, and tells Discord of what failed. False when a part of it did not go through. */
export async function sweep(o: Sweep): Promise<boolean> {
  const { gh, now, log } = o;
  let ok = true;
  const warn = (line: string) => {
    ok = false;
    o.warn(line);
  };

  const comment = ledgerComment(await gh.all<Comment>(`/repos/${o.repo}/issues/${LEDGER_ISSUE}/comments`));
  const ledger = ledgerOf(comment?.body ?? undefined);
  const looked: [string, Entry][] = [];
  const due: { key: string; repo: string; run: Run; failures: Failure[] }[] = [];

  for (const repo of REPOS) {
    let runs: Run[] | undefined;
    try {
      runs = await runsOf(gh, repo, now);
    } catch (e) {
      warn(`${repo} の main の macOS の確かめを読めなかった：${reason(e)}`);
      continue;
    }
    if (!runs) {
      // Not a failure: but once it was there, a new name would leave main unwatched.
      o.warn(`${repo} に ${WORKFLOW} が無いので、main の macOS の確かめを見ていない`);
      continue;
    }
    const ended = runs.filter(
      (r) => r.status === "completed" && r.conclusion !== "success" && r.head_branch === "main" && (r.event === "push" || r.event === "workflow_dispatch"),
    );
    log(`${repo}: ${runs.length} run(s) of ${WORKFLOW} on main, ${ended.length} ended without success`);
    for (const run of ended) {
      const key = keyOf(repo, run);
      const before = ledger.runs[key];
      if (before && (before.told || before.attempt >= run.run_attempt)) continue;
      try {
        const failures = await failuresIn(gh, repo, run);
        const told = failures.length > 0;
        looked.push([key, { attempt: run.run_attempt, at: run.created_at, ...(told ? { told: run.head_sha.slice(0, 7) } : {}) }]);
        if (told) due.push({ key, repo, run, failures });
        log(`${key} attempt ${run.run_attempt} (${run.conclusion}): ${told ? "a macOS check failed" : "no macOS check failed (no runner, gave way, or stopped)"}`);
      } catch (e) {
        warn(`${repo} の run ${run.id} の job を読めなかった。次の回に、もう一度見る：${reason(e)}`);
      }
    }
  }
  due.sort((a, b) => a.run.created_at.localeCompare(b.run.created_at));

  if (!o.post) {
    for (const d of due) log(`would tell Discord:\n${failureMessage(d).content}`);
    return ok;
  }
  if (looked.length === 0) return ok;

  const runs = Object.fromEntries([...Object.entries(ledger.runs).filter(([, e]) => now - Date.parse(e.at) < KEEP), ...looked]);
  let id = comment?.id;
  const write = async () => {
    const body = ledgerBody({ runs });
    if (id === undefined) id = (await gh.rest<{ id: number }>("POST", `/repos/${o.repo}/issues/${LEDGER_ISSUE}/comments`, { body })).id;
    else await gh.rest("PATCH", `/repos/${o.repo}/issues/comments/${id}`, { body });
  };
  await write();

  let undo = false;
  for (const d of due) {
    const failed = await o.post(failureMessage(d));
    if (!failed) {
      log(`Discord: told of ${d.key}`);
      continue;
    }
    warn(`${d.repo} の main の macOS の失敗（run ${d.run.id}）を Discord に知らせられなかった（${failed}）。次の回に、もう一度送る`);
    delete runs[d.key];
    undo = true;
  }
  if (undo) await write();
  return ok;
}
