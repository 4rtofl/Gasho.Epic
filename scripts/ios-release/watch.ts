// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The watch on Gasho.iOS's release (4rtofl/Gasho.Epic#1954). Gasho.iOS's release.yml follows Gasho.GPUI's releases and
// uploads the iPhone app to TestFlight with no one looking (#1950); when it fails, the iPhone keeps the build before, and
// this tells Discord. It reads GitHub and posts from here, as the webhook is a secret of Gasho.Epic alone. main.ts gives
// it the clients. It is made after the watch on main's macOS checks (scripts/macos/, #1550).
//
// - Which runs: those of WORKFLOW on main made within LOOKBACK, completed, whose conclusion is failure or timed_out. One
//   that passed (it uploaded, or had nothing to upload), gave way to another (cancelled) or was skipped is not told.
// - Once for a pair: a run builds a release of Gasho.GPUI (a gpui-v* tag) with a commit of Gasho.iOS, and names its jobs
//   after the two (`release gpui-v1.143.0 @ 0123456 / web`; 4rtofl/Gasho.iOS#26). The release is started every 15 minutes
//   and builds a pair that failed again (up to 3 times), so only the first failure of a pair is told. Another release, or
//   another commit of Gasho.iOS, is another pair, and is told. A run with no such job failed before it chose a pair, and
//   is told on its own.
// - Once for a run: the runs looked at are kept in one comment of the bot's on LEDGER_ISSUE. The comment is written
//   before Discord is told, and what Discord did not take is put back, so the next sweep tries once more.

import { isStatus, type GitHub } from "../lib/github.ts";
import { defuse, DISCORD_LIMIT, type DiscordMessage } from "../notify/discord.ts";
import { COMMENT_AUTHORS, type Comment } from "../notify/mark.ts";

const OWNER = "4rtofl";
export const REPO = "Gasho.iOS";
export const WORKFLOW = "release.yml";
/** The issue whose comment keeps what was looked at: the one that made Gasho.iOS follow the releases. It may be closed. */
export const LEDGER_ISSUE = 1950;
/** How far back runs are listed, by when they were made: about a hundred runs, one every 15 minutes. */
export const LOOKBACK = 24 * 60 * 60 * 1000;
/** How long the comment keeps an entry after it is no longer listed: a reading that misses it does not tell it again. */
const KEEP = LOOKBACK + 24 * 60 * 60 * 1000;

export interface Run {
  id: number;
  run_attempt: number;
  event: string;
  head_branch: string | null;
  head_sha: string;
  /** The run's name. */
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
  steps?: { name: string; conclusion: string | null }[];
}

const TAG = /gpui-v\d+\.\d+\.\d+/;

/** What the run built: Gasho.GPUI's tag and Gasho.iOS's commit (short), from the run's title or a job's name. */
export function pairOf(run: Run, jobs: Job[]): { tag: string; sha: string } | undefined {
  for (const name of [run.display_title, ...jobs.map((j) => j.name)]) {
    const tag = TAG.exec(name)?.[0];
    if (tag) return { tag, sha: /@ ([0-9a-f]{7})\b/.exec(name)?.[1] ?? run.head_sha.slice(0, 7) };
  }
  return undefined;
}

// ---- What was looked at ----

export interface Entry {
  /** When the run was made. */
  at: string;
  /** What it built, `<tag>@<commit>`; none when it failed before it chose. */
  pair?: string;
  /** Discord was told of this run; not when its pair was told before. */
  told?: true;
}

export interface Ledger {
  /** By the run's ID. */
  runs: Record<string, Entry>;
}

const MARK = "gasho-ios-release";

export function ledgerBody(ledger: Ledger): string {
  const told = Object.entries(ledger.runs)
    .filter(([, e]) => e.told)
    .sort(([, a], [, b]) => b.at.localeCompare(a.at))
    .map(([id, e]) => `- ${e.pair ? `\`${e.pair}\`：` : ""}https://github.com/${OWNER}/${REPO}/actions/runs/${id}`);
  return `<!-- ${MARK} ${JSON.stringify(ledger)} -->
Gasho.iOS のリリース（TestFlight）の見張り（#1954）の記録です。bot が書き換えます。この数日に Discord へ知らせた失敗（同じ組は最初の 1 回だけ）：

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

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

/** The message of a run that failed. It mentions no one. */
export function failureMessage(o: { run: Run; jobs: Job[] }): DiscordMessage {
  const pair = pairOf(o.run, o.jobs);
  const where = o.jobs
    .filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out")
    .map((j) => {
      const why = j.conclusion === "timed_out" ? "時間切れ" : (j.steps ?? []).filter((s) => s.conclusion === "failure").map((s) => s.name).join("・");
      return defuse(why ? `${j.name}（${why}）` : j.name);
    });
  const commit = `<https://github.com/${OWNER}/${REPO}/commit/${o.run.head_sha}>`;
  const lines = [
    `iPhone の Gasho Canary のリリース（TestFlight）が落ちました：${REPO}`,
    pair ? `組：Gasho.GPUI の \`${pair.tag}\` と Gasho.iOS の \`${pair.sha}\` ${commit}` : `コミット：\`${o.run.head_sha.slice(0, 7)}\` ${commit}（Gasho.GPUI のリリースを選ぶ前に落ちた）`,
    `落ちた所：${cut(where.join("、"), 500) || "落ちた job が見つからない"}`,
    `run：<${o.run.html_url}>`,
    pair ? "iPhone には前のビルドが残ります。同じ組がまた落ちても、知らせはこの 1 回です" : "iPhone には前のビルドが残ります",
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

/** The runs of WORKFLOW on main made within LOOKBACK; none when Gasho.iOS has no such workflow. */
async function runsOf(gh: GitHub, now: number): Promise<Run[] | undefined> {
  const from = `${new Date(now - LOOKBACK).toISOString().slice(0, 19)}Z`;
  const runs: Run[] = [];
  for (let page = 1; ; page++) {
    const path = `/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/runs?branch=main&created=${encodeURIComponent(`>=${from}`)}&per_page=100&page=${page}`;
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

/** Looks at Gasho.iOS's release once, and tells Discord of what failed. False when a part of it did not go through. */
export async function sweep(o: Sweep): Promise<boolean> {
  const { gh, now, log } = o;
  let ok = true;
  const warn = (line: string) => {
    ok = false;
    o.warn(line);
  };

  const comment = ledgerComment(await gh.all<Comment>(`/repos/${o.repo}/issues/${LEDGER_ISSUE}/comments`));
  const ledger = ledgerOf(comment?.body ?? undefined);

  let runs: Run[] | undefined;
  try {
    runs = await runsOf(gh, now);
  } catch (e) {
    warn(`${REPO} の ${WORKFLOW} の実行を読めなかった：${reason(e)}`);
    return ok;
  }
  if (!runs) {
    // Until 4rtofl/Gasho.iOS#26 is on its main. Not a warning: this runs every 10 minutes.
    log(`${REPO} has no ${WORKFLOW} on its main; nothing to watch`);
    return ok;
  }
  const failed = runs
    .filter((r) => r.status === "completed" && (r.conclusion === "failure" || r.conclusion === "timed_out") && r.head_branch === "main")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  log(`${REPO}: ${runs.length} run(s) of ${WORKFLOW} on main, ${failed.length} failed`);

  const looked: [string, Entry][] = [];
  const due: { key: string; pair?: string; message: DiscordMessage }[] = [];
  const pairs = new Set(Object.values(ledger.runs).flatMap((e) => (e.pair ? [e.pair] : [])));
  for (const run of failed) {
    const key = String(run.id);
    if (ledger.runs[key]) continue;
    let jobs: Job[];
    try {
      jobs = (await gh.rest<{ jobs: Job[] }>("GET", `/repos/${OWNER}/${REPO}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`)).jobs;
    } catch (e) {
      warn(`${REPO} の run ${run.id} の job を読めなかった。次の回に、もう一度見る：${reason(e)}`);
      continue;
    }
    const p = pairOf(run, jobs);
    const pair = p && `${p.tag}@${p.sha}`;
    if (pair && pairs.has(pair)) {
      looked.push([key, { at: run.created_at, pair }]);
      log(`${key} (${pair}): failed again; told before`);
      continue;
    }
    if (pair) pairs.add(pair);
    looked.push([key, { at: run.created_at, ...(pair ? { pair } : {}), told: true }]);
    due.push({ key, ...(pair ? { pair } : {}), message: failureMessage({ run, jobs }) });
    log(`${key} (${pair ?? "no pair"}): failed`);
  }

  if (!o.post) {
    for (const d of due) log(`would tell Discord:\n${d.message.content}`);
    return ok;
  }
  if (looked.length === 0) return ok;

  const given = new Set(runs.map((r) => String(r.id)));
  const kept = Object.fromEntries([...Object.entries(ledger.runs).filter(([key, e]) => given.has(key) || now - Date.parse(e.at) < KEEP), ...looked]);
  let id = comment?.id;
  const write = async () => {
    const body = ledgerBody({ runs: kept });
    if (id === undefined) id = (await gh.rest<{ id: number }>("POST", `/repos/${o.repo}/issues/${LEDGER_ISSUE}/comments`, { body })).id;
    else await gh.rest("PATCH", `/repos/${o.repo}/issues/comments/${id}`, { body });
  };
  await write();

  let undo = false;
  for (const d of due) {
    const refused = await o.post(d.message);
    if (!refused) {
      log(`Discord: told of ${d.key}`);
      continue;
    }
    warn(`${REPO} のリリースの失敗（run ${d.key}）を Discord に知らせられなかった（${refused}）。次の回に、もう一度送る`);
    // The runs of its pair looked at in this sweep go with it: the next sweep tells of the first again.
    for (const [key, e] of looked) if (key === d.key || (d.pair && e.pair === d.pair)) delete kept[key];
    undo = true;
  }
  if (undo) await write();
  return ok;
}
