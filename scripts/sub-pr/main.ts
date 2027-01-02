// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The sub PR auto-merge (4rtofl/Gasho.Epic#180), run by .github/workflows/sub-pr-auto-merge.yml, which each repository
// calls from its own pull requests. It replaced the patch review (#6, work 7): no Claude reads the pull request; the
// review is on the Epic pull request that moves the submodules (#175). It also puts the commit status `epic-approved`
// on the pull request's head (#896): pending on a sub PR of an Epic that waits for an approval, success on any other.
//
//   node scripts/sub-pr/main.ts           act on the pull request SUB_PR of GITHUB_REPOSITORY
//   node scripts/sub-pr/main.ts plan R N  print what it would do for pull request N of R (owner/name); writes nothing
//
// Environment: GH_TOKEN (the Gasho Triage App's installation token for the repository and Gasho.Epic: contents and pull
// requests of the repository, issues to read), optionally STATUS_TOKEN (the same App's token with commit statuses to
// write; without it, `epic-approved` is neither read nor written, plan reads it with GH_TOKEN), optionally
// TAKE_IN_TOKEN (the same App's token with contents and workflows to write, only to take main into the pull request's
// branch, #2285; without it, GH_TOKEN does), GITHUB_REPOSITORY and SUB_PR (not for plan), optionally MERGE_METHOD (squash, merge or rebase). GITHUB_STEP_SUMMARY gets what was decided.

import { appendFileSync } from "node:fs";
import { env, github } from "../lib/github.ts";
import { decide, review, type Clients, type MergeMethod } from "./run.ts";

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

function clients(plan: boolean): Clients {
  const api = github(env("GH_TOKEN"));
  const token = process.env.STATUS_TOKEN;
  const takeIn = process.env.TAKE_IN_TOKEN;
  return { api, statuses: token ? github(token) : plan ? api : undefined, takeIn: takeIn ? github(takeIn) : undefined };
}

if (process.argv[2] === "plan") {
  const [repo, n] = [process.argv[3], Number(process.argv[4])];
  if (!repo?.includes("/") || !Number.isInteger(n)) throw new Error("usage: plan owner/name number");
  const d = await decide(clients(true), repo, n);
  console.log(JSON.stringify({ closing: d.closing, files: d.files, gate: d.gate, epicPulls: d.pulls, status: { now: d.now, ...d.status }, verdict: d.verdict, step: d.step, oldChecks: d.old }, null, 2));
} else {
  const repo = env("GITHUB_REPOSITORY");
  const number = Number(env("SUB_PR"));
  if (!Number.isInteger(number) || number <= 0) throw new Error(`SUB_PR is not a pull request number: ${process.env.SUB_PR}`);
  const c = clients(false);
  const { decision: d, lines } = await review(c, repo, number, (process.env.MERGE_METHOD || "squash") as MergeMethod);
  console.log(`${repo}#${number} closes ${d.closing.map((i) => `${i.repo}#${i.number}${i.parentRepo ? ` (under ${i.parentRepo}#${i.parentNumber})` : ""}`).join(", ") || "nothing"}`);
  if (!c.statuses) console.log(`::notice::STATUS_TOKEN is not set: epic-approved is neither read nor written`);
  for (const line of lines) summary(line);
}
