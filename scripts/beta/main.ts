// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The judge bot of the Beta flow (4rtofl/Gasho.Epic#263, #264), run by .github/workflows/beta.yml.
//
// When a `beta` issue of Gasho.Epic is closed by the merge of its Epic pull request (it went into main, and so into the
// Gasho Canary build, #1016),
// the bot opens "Beta の判定：<元の題>" in Gasho.Epic: a link to the issue, its hypothesis and how to try it, and the
// questions of #218. People judge there; the bot decides nothing, sets no deadline and sends no notice. A judge issue
// that said `beta:iterate` gets `beta` from the labeling bot (scripts/triage/), and when it closes the same way, the bot opens the next
// round for the same feature. It opens one judge issue per closed issue at most: it looks for one among the issues that
// refer to the closed issue (plan.ts existingJudge).
//
//   node scripts/beta/main.ts            act on the event in GITHUB_EVENT_NAME / GITHUB_EVENT_PATH (issues closed, or
//                                        workflow_dispatch with the closed issue's number, to open a missed one again)
//   node scripts/beta/main.ts plan N     print what it would do for the closed issue N; writes nothing
//
// Environment: GH_TOKEN (the Gasho Triage App's token with issues: write; any token that reads Gasho.Epic for plan),
// GITHUB_EVENT_NAME and GITHUB_EVENT_PATH (not for plan). GITHUB_STEP_SUMMARY gets what it did.

import { appendFileSync, readFileSync } from "node:fs";
import { env, github, isStatus } from "../lib/github.ts";
import {
  BETA,
  EPIC,
  OWNER,
  VERDICTS,
  VERDICT_ORDER,
  decide,
  existingJudge,
  judgeBody,
  judgeTitle,
  parseJudgeMarker,
  type ClosedIssue,
  type Closer,
} from "./plan.ts";

const api = github(env("GH_TOKEN"));
const REPO = `/repos/${OWNER}/${EPIC}`;

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

const PULL = "number merged baseRefName headRefName repository { nameWithOwner }";
const ISSUE = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      number title state stateReason body
      labels(first: 100) { nodes { name } }
      closed: timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
        nodes { ... on ClosedEvent { closer {
          __typename
          ... on PullRequest { ${PULL} }
          ... on Commit { associatedPullRequests(first: 10) { nodes { ${PULL} } } }
        } } }
      }
      refs: timelineItems(itemTypes: [CROSS_REFERENCED_EVENT], last: 100) {
        nodes { ... on CrossReferencedEvent { source { __typename ... on Issue { number body repository { nameWithOwner } } } } }
      }
    }
  }
}`;

async function read(number: number) {
  const data = await api.graphql<any>(ISSUE, { owner: OWNER, name: EPIC, number });
  const n = data.repository.issue;
  if (!n) throw new Error(`#${number} is not an issue of ${EPIC}`);
  const pull = (p: any) => ({ number: p.number, merged: p.merged, repo: p.repository.nameWithOwner, baseRefName: p.baseRefName, headRefName: p.headRefName });
  const c = n.closed.nodes[0]?.closer;
  const closer: Closer =
    c?.__typename === "PullRequest"
      ? { kind: "pull_request", pulls: [pull(c)] }
      : c?.__typename === "Commit"
        // GitHub at times records the merge commit of the closing pull request instead (#234)
        ? { kind: "commit", pulls: (c.associatedPullRequests?.nodes ?? []).map(pull) }
        : { kind: "none", pulls: [] };
  const issue: ClosedIssue = {
    number: n.number,
    title: n.title,
    state: n.state,
    stateReason: n.stateReason,
    labels: n.labels.nodes.map((l: any) => l.name),
    body: n.body,
    closer,
  };
  const refs = (n.refs.nodes as any[])
    .map((r) => r.source)
    .filter((s) => s?.__typename === "Issue")
    .map((s) => ({ number: s.number as number, repo: s.repository.nameWithOwner as string, body: s.body as string | null }));
  return { issue, refs };
}

/** Makes a label in Gasho.Epic if it lacks it, and puts the description of plan.ts on it if it says something else (#1173). */
async function ensureLabel(l: { label: string; color: string; description: string }) {
  try {
    const have = await api.rest<{ description: string | null }>("GET", `${REPO}/labels/${encodeURIComponent(l.label)}`);
    if ((have.description ?? "") !== l.description) {
      await api.rest("PATCH", `${REPO}/labels/${encodeURIComponent(l.label)}`, { description: l.description });
      console.log(`rewrote the description of ${l.label}`);
    }
  } catch (e) {
    if (!isStatus(e, 404)) throw e;
    await api.rest("POST", `${REPO}/labels`, { name: l.label, color: l.color, description: l.description });
    console.log(`made the label ${l.label}`);
  }
}

async function run(number: number, dryRun: boolean) {
  const { issue, refs } = await read(number);
  const d = decide(issue);
  if (d.kind === "skip") return summary(`#${number}：判定の Issue は立てない（${d.why}）`);
  const had = existingJudge(number, refs);
  if (had !== undefined) return summary(`#${number}：判定の Issue は、もう #${had} がある`);

  // A judge issue that said beta:iterate: the next round judges the same feature, with the original's text
  const marker = parseJudgeMarker(issue.body);
  let original: { number: number; title: string; body: string | null } = issue;
  if (marker) {
    const o = await api.rest<{ number: number; title: string; body: string | null }>("GET", `${REPO}/issues/${marker.original}`);
    original = { number: o.number, title: o.title, body: o.body };
  }
  const round = marker ? marker.round + 1 : 1;
  const title = judgeTitle(original.title, round);
  const body = judgeBody({ original, closed: number, epicPull: d.epicPull, round, previous: marker ? number : undefined });
  if (dryRun) {
    console.log(`would open「${title}」\n\n${body}`);
    return;
  }
  // People put the verdict labels on the judge issue: make them if they are not there yet, with `beta`
  for (const l of [BETA, ...VERDICT_ORDER.map((v) => VERDICTS[v])]) await ensureLabel(l);
  const made = await api.rest<{ number: number; html_url: string }>("POST", `${REPO}/issues`, { title, body });
  summary(`#${number}：判定の Issue [#${made.number}](${made.html_url}) を立てた（Epic の PR #${d.epicPull}、${round} 周め）`);
}

function isIssueNumber(v: unknown): boolean {
  return /^[1-9][0-9]{0,8}$/.test(String(v ?? "").trim());
}

if (process.argv[2] === "plan") {
  if (!isIssueNumber(process.argv[3])) throw new Error("usage: node scripts/beta/main.ts plan <issue number>");
  await run(Number(process.argv[3]), true);
} else {
  const name = env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  if (name === "issues") {
    if (event.action !== "closed") throw new Error(`unexpected action ${event.action}`);
    if (event.issue.pull_request) console.log("a pull request; nothing to do");
    else await run(event.issue.number, false);
  } else if (name === "workflow_dispatch") {
    const input = event.inputs?.issue;
    if (!isIssueNumber(input)) throw new Error(`not an issue number: ${JSON.stringify(input)}`);
    await run(Number(String(input).trim()), false);
  } else {
    throw new Error(`unexpected event ${name}`);
  }
}
