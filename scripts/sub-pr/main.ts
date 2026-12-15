// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The sub PR auto-merge (4rtofl/Gasho.Epic#180), run by .github/workflows/sub-pr-auto-merge.yml, which each repository
// calls from its own pull requests. It replaced the patch review (#6, work 7): no Claude reads the pull request; the
// review is on the Epic pull request that moves the submodules (#175).
//
//   node scripts/sub-pr/main.ts           act on the pull request SUB_PR of GITHUB_REPOSITORY
//   node scripts/sub-pr/main.ts plan R N  print what it would do for pull request N of R (owner/name); writes nothing
//
// Environment: GH_TOKEN (the Gasho Triage App's installation token for the repository and Gasho.Epic: contents and pull
// requests of the repository, issues to read), GITHUB_REPOSITORY and SUB_PR (not for plan), optionally MERGE_METHOD
// (squash, merge or rebase). GITHUB_STEP_SUMMARY gets what was decided.

import { appendFileSync } from "node:fs";
import { env, github, type GitHub } from "../lib/github.ts";
import { EPIC_REPO, eligibility, mergeableNow, step, type ChangedFiles, type ClosingIssue, type Eligibility, type PullRequest } from "./plan.ts";

/** The Gasho Triage App (#11): the auto-merge it turned on is the bot's. */
const APP_SLUG = "gasho-triage";
/** Closing issues read at most. */
const MAX_CLOSING = 50;
/** Changed files read at most, in Gasho.Epic (#866); past that, a person merges. The REST API lists 3000 at most. */
const MAX_FILES = 1000;
const MERGE_METHODS = { squash: "SQUASH", merge: "MERGE", rebase: "REBASE" } as const;

let client: GitHub | undefined;
const api = () => (client ??= github(env("GH_TOKEN")));

/** REST gives a bot's login as name[bot], GraphQL as name. */
const isBot = (login: string | undefined) => login?.replace(/\[bot\]$/, "") === APP_SLUG;

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

async function load(repo: string, number: number): Promise<{ pr: PullRequest; closing: ClosingIssue[]; closingTotal: number; changedFiles: number }> {
  const [owner, name] = repo.split("/");
  const data = await api().graphql<any>(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        nameWithOwner
        defaultBranchRef { name }
        pullRequest(number: $number) {
          id number state isDraft baseRefName headRefOid changedFiles
          headRepository { nameWithOwner }
          autoMergeRequest { enabledBy { login } }
          closingIssuesReferences(first: ${MAX_CLOSING}) {
            totalCount
            nodes { number repository { nameWithOwner } parent { number repository { nameWithOwner } } }
          }
        }
      }
    }`,
    { owner, name, number },
  );
  const r = data.repository;
  const p = r?.pullRequest;
  if (!p) throw new Error(`${repo}#${number} is not a pull request`);
  return {
    pr: {
      number: p.number,
      state: String(p.state).toLowerCase(),
      draft: p.isDraft,
      headRepo: p.headRepository?.nameWithOwner ?? null,
      baseRepo: r.nameWithOwner,
      baseRef: p.baseRefName,
      defaultBranch: r.defaultBranchRef?.name ?? "main",
      headSha: p.headRefOid,
      nodeId: p.id,
      autoMerge: p.autoMergeRequest != null,
      autoMergeBy: p.autoMergeRequest?.enabledBy?.login,
    },
    closing: p.closingIssuesReferences.nodes.map((i: any) => ({
      repo: i.repository.nameWithOwner,
      number: i.number,
      parentRepo: i.parent?.repository?.nameWithOwner ?? null,
      parentNumber: i.parent?.number,
    })),
    closingTotal: p.closingIssuesReferences.totalCount,
    changedFiles: p.changedFiles,
  };
}

/** How many status checks the rulesets require on the branch. */
async function requiredChecks(repo: string, branch: string): Promise<number> {
  const rules = await api().all<{ type: string; parameters?: { required_status_checks?: unknown[] } }>(`/repos/${repo}/rules/branches/${encodeURIComponent(branch)}`);
  return rules.filter((r) => r.type === "required_status_checks").reduce((n, r) => n + (r.parameters?.required_status_checks?.length ?? 0), 0);
}

/**
 * The files the pull request changes, both sides of a rename. Not complete when there are more than MAX_FILES, or when
 * the list comes back shorter than GitHub's count of them.
 */
async function files(repo: string, number: number, count: number): Promise<ChangedFiles> {
  if (count > MAX_FILES) return { paths: [], complete: false };
  const list = await api().all<{ filename: string; previous_filename?: string }>(`/repos/${repo}/pulls/${number}/files`);
  return { paths: list.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])), complete: list.length >= count };
}

async function decide(repo: string, number: number) {
  const { pr, closing, closingTotal, changedFiles } = await load(repo, number);
  // Only Gasho.Epic keeps files out of auto-merge (#866), so only its pull requests' files are read.
  const changed = pr.baseRepo === EPIC_REPO ? await files(repo, number, changedFiles) : undefined;
  const verdict: Eligibility =
    closingTotal > closing.length ? { ok: false, why: `閉じる Issue が ${MAX_CLOSING} より多い` } : eligibility(pr, closing, await requiredChecks(repo, pr.baseRef), changed);
  return { pr, closing, files: changed, verdict, step: step(pr, verdict, isBot) };
}

/** Turns on auto-merge; when GitHub refuses because the required checks passed already, merges now. */
async function enable(repo: string, pr: PullRequest): Promise<string> {
  const key = (process.env.MERGE_METHOD || "squash") as keyof typeof MERGE_METHODS;
  const method = MERGE_METHODS[key];
  if (!method) throw new Error(`unknown MERGE_METHOD ${key}; use squash, merge or rebase`);
  try {
    await api().graphql(
      `mutation($id: ID!, $method: PullRequestMergeMethod!) {
        enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method }) { clientMutationId }
      }`,
      { id: pr.nodeId, method },
    );
    return "自動マージを有効にした（必須のチェックが通ったらマージされる）";
  } catch (e) {
    if (!mergeableNow(e)) throw e;
  }
  await api().rest("PUT", `/repos/${repo}/pulls/${pr.number}/merge`, { merge_method: key, sha: pr.headSha });
  return "必須のチェックがもう通っていたので、すぐにマージした";
}

async function run() {
  const repo = env("GITHUB_REPOSITORY");
  const number = Number(env("SUB_PR"));
  if (!Number.isInteger(number) || number <= 0) throw new Error(`SUB_PR is not a pull request number: ${process.env.SUB_PR}`);
  const { pr, closing, step: s } = await decide(repo, number);
  console.log(`${repo}#${number} closes ${closing.map((i) => `${i.repo}#${i.number}${i.parentRepo ? ` (under ${i.parentRepo}#${i.parentNumber})` : ""}`).join(", ") || "nothing"}`);
  if (s.kind === "leave") return summary(`そのまま：${s.why}`);
  if (s.kind === "disable") {
    await api().graphql(`mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }`, { id: pr.nodeId });
    return summary(`bot が有効にした自動マージを外した：${s.why}`);
  }
  summary(await enable(repo, pr));
}

if (process.argv[2] === "plan") {
  const [repo, n] = [process.argv[3], Number(process.argv[4])];
  if (!repo?.includes("/") || !Number.isInteger(n)) throw new Error("usage: plan owner/name number");
  const { closing, files: changed, verdict, step: s } = await decide(repo, n);
  console.log(JSON.stringify({ closing, files: changed, verdict, step: s }, null, 2));
} else {
  await run();
}
