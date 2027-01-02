// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The labeling bot (4rtofl/Gasho.Epic#618; the triage bot of #12 before it), run by .github/workflows/triage.yml. It
// calls no AI: the person who opens an issue declares the size of the change, and whether the official site's text
// changes, in the issue form, and the bot reads it (plan.ts).
//
//   node scripts/triage/main.ts label    an issue was opened, its body edited, or a verdict label of a judge issue
//                                        moved: put on bump:*, the issue type, `beta` and `site` as the body declares.
//                                        It opens no sub-issues: the person who takes the work on opens them (#461)
//   node scripts/triage/main.ts sync     a person put a bump:* label on an issue: put the same on its open sub-issues
//                                        (label and sync leave the sub-issues in 4rtofl/Gasho alone, #1761)
//   node scripts/triage/main.ts plan N   print what label would do for issue N as if it were just opened; writes nothing
//
// Environment: GH_TOKEN (the Gasho Triage App's installation token; any token that reads Gasho.Epic for plan),
// GITHUB_EVENT_PATH (not for plan).

import { readFileSync } from "node:fs";
import {
  BUMPS,
  BUMP_ORDER,
  EPIC,
  OWNER,
  SITE,
  bumpLabelChange,
  buildPlan,
  renderUnreadableComment,
  takesBump,
  type Bump,
  type LabelEvent,
  type Trigger,
} from "./plan.ts";
import { GitHubError, env, github, type GitHub } from "../lib/github.ts";
import { BETA, VERDICT_LABELS, parseJudgeMarker } from "../beta/plan.ts";

let client: GitHub | undefined;
const api = () => (client ??= github(env("GH_TOKEN")));
const gh = <T>(method: string, path: string, body?: unknown) => api().rest<T>(method, path, body);
const ghAll = <T>(path: string) => api().all<T>(path);

interface Label {
  name: string;
}
interface Issue {
  number: number;
  body: string | null;
  state: string;
  labels: Label[];
  repository_url: string;
  pull_request?: unknown;
}

const names = (labels: Label[]) => labels.map((l) => l.name);
const repoOf = (issue: Issue) => issue.repository_url.split("/").at(-1)!;
const issuePath = (repo: string, n: number) => `/repos/${OWNER}/${repo}/issues/${n}`;

const labelsMade = new Set<string>();
/** Makes the label in the repository if it lacks it, with the same color and description as in Gasho.Epic. */
async function ensureLabel(repo: string, l: { label: string; color: string; description: string }) {
  const key = `${repo}:${l.label}`;
  if (labelsMade.has(key)) return;
  try {
    await gh("GET", `/repos/${OWNER}/${repo}/labels/${encodeURIComponent(l.label)}`);
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 404)) throw e;
    await gh("POST", `/repos/${OWNER}/${repo}/labels`, { name: l.label, color: l.color, description: l.description });
    console.log(`made the label ${l.label} in ${repo}`);
  }
  labelsMade.add(key);
}

/** Leaves `bump` the only bump:* label on the issue. */
async function setBump(repo: string, issue: Issue, bump: Bump) {
  const change = bumpLabelChange(names(issue.labels), bump);
  for (const l of change.remove) await gh("DELETE", `${issuePath(repo, issue.number)}/labels/${encodeURIComponent(l)}`);
  if (change.add) {
    await ensureLabel(repo, BUMPS[bump]);
    await gh("POST", `${issuePath(repo, issue.number)}/labels`, { labels: [change.add] });
  }
  if (change.remove.length > 0 || change.add) console.log(`${repo}#${issue.number}: ${BUMPS[bump].label}`);
}

/** The open sub-issues that get the issue's bump:*. */
const bumpedSubIssues = async (number: number) => (await ghAll<Issue>(`${issuePath(EPIC, number)}/sub_issues`)).filter((s) => s.state === "open" && takesBump(repoOf(s)));

/** What the event asks the bot to look at, or undefined when it asks nothing. */
function triggerOf(event: any): Trigger | undefined {
  switch (event.action) {
    case "opened":
      return { kind: "opened" };
    case "edited":
      // An edit of the title alone carries no changes.body
      return event.changes?.body ? { kind: "edited", before: event.changes.body.from ?? null } : undefined;
    case "labeled":
    case "unlabeled":
      return VERDICT_LABELS.includes(event.label?.name) ? { kind: "verdict" } : undefined;
  }
  return undefined;
}

async function label(number: number, trigger: Trigger, dryRun: boolean) {
  const issue = await gh<Issue>("GET", issuePath(EPIC, number));
  if (issue.pull_request) return console.log("a pull request; nothing to do");
  const judge = parseJudgeMarker(issue.body) !== undefined;
  if (trigger.kind === "verdict" && !judge) return console.log("a verdict label on an issue that is not a judge issue; nothing to do");
  const events = await ghAll<LabelEvent>(`${issuePath(EPIC, number)}/events`);
  const plan = buildPlan({ body: issue.body, labels: names(issue.labels), events, judge }, trigger);
  console.log(JSON.stringify(plan, null, 2));
  if (dryRun) return;

  if (plan.labels) {
    for (const l of [...BUMP_ORDER.map((b) => BUMPS[b]), BETA, SITE]) if (plan.labels.includes(l.label)) await ensureLabel(EPIC, l);
  }
  if (plan.labels || plan.issueType) {
    const patch: Record<string, unknown> = {};
    if (plan.labels) patch.labels = plan.labels;
    if (plan.issueType) patch.type = plan.issueType;
    try {
      await gh("PATCH", issuePath(EPIC, number), patch);
    } catch (e) {
      if (!(e instanceof GitHubError && (e.status === 403 || e.status === 422)) || !plan.issueType) throw e;
      console.warn(`could not set the issue type: ${e.message}`);
      if (plan.labels) await gh("PATCH", issuePath(EPIC, number), { labels: plan.labels });
    }
  }
  // Sub-issues someone opened and tied to the issue already get its bump, as sync does
  if (plan.subBump) {
    for (const s of await bumpedSubIssues(number)) await setBump(repoOf(s), s, plan.subBump);
  }
  if (plan.unreadable.length > 0) {
    await gh("POST", `${issuePath(EPIC, number)}/comments`, { body: renderUnreadableComment(plan.unreadable) });
  }
}

/**
 * A person put a bump:* label on an issue: as #12 says, a person's choice wins. The bump:* labels the bot put on the
 * issue come off, and its open sub-issues get the person's label instead of theirs.
 */
async function sync(event: any) {
  const bump = BUMP_ORDER.find((b) => BUMPS[b].label === event.label?.name);
  if (!bump) throw new Error(`not a bump:* label: ${event.label?.name}`);
  const issue = await gh<Issue>("GET", issuePath(EPIC, event.issue.number));
  const labels = names(issue.labels);
  if (!labels.includes(BUMPS[bump].label)) return console.log(`${BUMPS[bump].label} is off again; nothing to do`);
  const events = await ghAll<LabelEvent>(`${issuePath(EPIC, issue.number)}/events`);
  for (const b of BUMP_ORDER) {
    if (b === bump || !labels.includes(BUMPS[b].label)) continue;
    const last = events.filter((e) => e.event === "labeled" && e.label?.name === BUMPS[b].label).at(-1);
    if (last?.actor?.type === "Bot") {
      await gh("DELETE", `${issuePath(EPIC, issue.number)}/labels/${encodeURIComponent(BUMPS[b].label)}`);
      console.log(`took the bot's ${BUMPS[b].label} off #${issue.number}`);
    }
  }
  const subs = await bumpedSubIssues(issue.number);
  if (subs.length === 0) return console.log("no open sub-issues to label; nothing more to do");
  for (const s of subs) await setBump(repoOf(s), s, bump);
}

const mode = process.argv[2];
if (mode === "plan") {
  const n = Number(process.argv[3]);
  if (!Number.isInteger(n) || n < 1) throw new Error("usage: node scripts/triage/main.ts plan <issue number>");
  await label(n, { kind: "opened" }, true);
} else {
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  if (mode === "label") {
    const trigger = triggerOf(event);
    if (!trigger) console.log(`${event.action}: nothing to look at`);
    else await label(event.issue.number, trigger, false);
  } else if (mode === "sync") await sync(event);
  else throw new Error(`unknown mode ${mode}; use label, sync or plan`);
}
