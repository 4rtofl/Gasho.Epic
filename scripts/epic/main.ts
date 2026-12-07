// The submodule-update bot (4rtofl/Gasho.Epic#13), run by .github/workflows/epic.yml.
//
// For a parent issue in Gasho.Epic that went through triage (it has a bump:* label) and has sub-issues, the bot keeps
// one pull request on the branch epic/<parent>: one commit on top of main that moves each submodule to the merge commit
// of its last done sub-issue. The commit status `epic-acceptance` on that pull request says whether every sub-issue
// that counts is done. Each run works the state out again from GitHub, so running it twice changes nothing.
//
// A run works out only the parents its event touches (#91; scopeOf in plan.ts says which). A workflow_dispatch with no
// issue works out every parent again: the ones the bot handles, and the ones with an open pull request. A Cloudflare
// Worker (4rtofl/Gasho's infra/release-trigger) starts that every 10 minutes: GitHub has no event for linking a
// sub-issue to a parent, and the workflow runs one at a time and drops all but the newest waiting run, so it also picks
// up what the dropped runs left. When the App's rate limit runs out, a run stops there and ends without failing: it logs
// the parents it did not get to, and the next 10-minute run does them. Every run logs the API requests it made.
// Things every parent reads the same (main, .gitmodules, versions.json, the releases) are read once a run.
// For a bump:minor or bump:major parent, the same commit raises the series in versions.json (#14), once the series on
// main has come out (an app published <series>.0); until then the series on main takes the parent's work too.
// Pull requests on other branches get `epic-acceptance` from the workflow itself, not from here.
// The bot turns on auto-merge (squash) on its pull request whenever it is off (#81): it merges with no one looking once
// the required checks (`scripts` and `epic-acceptance`) pass. A person holds it back by making it a draft or closing it;
// auto-merge someone turned on already stays as it is (whoever it was: the Gasho Triage App, which ran this bot before
// #86, too).
//
//   node scripts/epic/main.ts            act on the event in GITHUB_EVENT_NAME / GITHUB_EVENT_PATH
//   node scripts/epic/main.ts plan N     print what it would do for parent N; writes nothing
//                                        (--any: also for a parent without a bump:* label, to look at it)
//
// Environment: GH_TOKEN (the Gasho Epic App's token, #86: Gasho.Epic contents and pull requests, issues of all the
// repositories), STATUS_TOKEN (the workflow's GITHUB_TOKEN with statuses: write; not for plan).

import { appendFileSync, readFileSync } from "node:fs";
import { env, github, isRateLimited, isStatus, type GitHub } from "../lib/github.ts";
import {
  CONTEXT,
  EPIC,
  OWNER,
  APP_RELEASES,
  VERSIONS,
  acceptance,
  autoMergeStep,
  branchOf,
  bumpOf,
  commitMessage,
  epicIssueOfUrl,
  isHandled,
  issueParents,
  mergeableNow,
  nextSeries,
  parentOfBranch,
  parseVersions,
  parseGitmodules,
  prBody,
  prTitle,
  scopeOf,
  targets,
  usageLines,
  versionsText,
  type Acceptance,
  type Change,
  type Scope,
  type SeriesChange,
  type SubIssue,
  type Versions,
} from "./plan.ts";

const app: GitHub = github(env("GH_TOKEN"));
let statusClient: GitHub | undefined;
const statuses = () => (statusClient ??= github(env("STATUS_TOKEN")));
const REPO = `/repos/${OWNER}/${EPIC}`;

interface Issue {
  number: number;
  title: string;
  state: string;
  html_url: string;
  labels: { name: string }[];
  sub_issues_summary?: { total: number };
  pull_request?: unknown;
}
interface Pull {
  number: number;
  state: string;
  title: string;
  body: string | null;
  merged_at: string | null;
  html_url: string;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
}

const SUB_ISSUES = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      subIssues(first: 100) {
        nodes {
          number title state stateReason closedAt
          repository { name defaultBranchRef { name } }
          timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
            nodes { ... on ClosedEvent { closer {
              __typename
              ... on PullRequest { number merged mergedAt baseRefName mergeCommit { oid } }
              ... on Commit { oid }
            } } }
          }
        }
      }
    }
  }
}`;

async function subIssues(parent: number): Promise<SubIssue[]> {
  const data = await app.graphql<any>(SUB_ISSUES, { owner: OWNER, name: EPIC, number: parent });
  return (data.repository.issue.subIssues.nodes as any[]).map((n): SubIssue => {
    const c = n.timelineItems.nodes[0]?.closer;
    return {
      repo: n.repository.name,
      number: n.number,
      title: n.title,
      state: n.state,
      stateReason: n.stateReason,
      defaultBranch: n.repository.defaultBranchRef?.name ?? "main",
      closedAt: n.closedAt ?? undefined,
      closer:
        c?.__typename === "PullRequest"
          ? { kind: "pull_request", number: c.number, merged: c.merged, baseRefName: c.baseRefName, mergeCommit: c.mergeCommit?.oid, mergedAt: c.mergedAt ?? undefined }
          : c?.__typename === "Commit"
            ? { kind: "commit", oid: c.oid }
            : undefined,
    };
  });
}

/** The pull requests from the parent's branch, newest first. */
async function pullsOf(parent: number): Promise<Pull[]> {
  const head = encodeURIComponent(`${OWNER}:${branchOf(parent)}`);
  return app.rest<Pull[]>("GET", `${REPO}/pulls?head=${head}&state=all&sort=created&direction=desc&per_page=10`);
}

/** Turns on auto-merge (squash) on the bot's open pull request when it is off (#81), pinned to the bot's commit. */
async function autoMerge(number: number, botHead: string, dryRun: boolean) {
  const data = await app.graphql<any>(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) { id state isDraft headRefOid autoMergeRequest { enabledBy { login } } }
      }
    }`,
    { owner: OWNER, name: EPIC, number },
  );
  const p = data.repository.pullRequest;
  if (p.state !== "OPEN") return;
  const step = autoMergeStep({ draft: p.isDraft, headSha: p.headRefOid, autoMerge: p.autoMergeRequest != null, autoMergeBy: p.autoMergeRequest?.enabledBy?.login }, botHead);
  if (step.kind === "leave") return console.log(`auto-merge of #${number}: left as it is (${step.why})`);
  if (dryRun) return console.log(`would turn on auto-merge (squash) of #${number} at ${botHead.slice(0, 7)}`);
  try {
    await app.graphql(
      `mutation($id: ID!, $oid: GitObjectID!) {
        enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH, expectedHeadOid: $oid }) { clientMutationId }
      }`,
      { id: p.id, oid: botHead },
    );
    return console.log(`turned on auto-merge (squash) of #${number} at ${botHead.slice(0, 7)}: it merges once the required checks pass`);
  } catch (e) {
    if (!mergeableNow(e)) throw e;
  }
  // GitHub refuses auto-merge when the required checks passed already; merge now, still only that commit.
  await app.rest("PUT", `${REPO}/pulls/${number}/merge`, { merge_method: "squash", sha: botHead });
  console.log(`merged #${number} at ${botHead.slice(0, 7)}: the required checks had passed`);
}

async function setStatus(sha: string, a: Acceptance, targetUrl: string, dryRun: boolean) {
  if (dryRun) return console.log(`would set ${CONTEXT} on ${sha.slice(0, 7)}: ${a.state} ${a.description}`);
  const current = await statuses().rest<{ context: string; state: string; description: string | null }[]>(
    "GET",
    `${REPO}/commits/${sha}/statuses?per_page=100`,
  );
  const last = current.find((s) => s.context === CONTEXT);
  if (last && last.state === a.state && last.description === a.description) return;
  await statuses().rest("POST", `${REPO}/statuses/${sha}`, { state: a.state, description: a.description, context: CONTEXT, target_url: targetUrl });
  console.log(`${CONTEXT} on ${sha.slice(0, 7)}: ${a.state} ${a.description}`);
}

/** What every parent reads the same from main: read once a run (#91). */
interface MainState {
  sha: string;
  tree: string;
  entries: { path: string; mode: string; sha: string }[];
  submodules: { path: string; repo: string }[];
  versions: Versions;
}
let mainState: Promise<MainState> | undefined;
const mainOnce = () => (mainState ??= readMain());

async function readMain(): Promise<MainState> {
  const sha = (await app.rest<{ object: { sha: string } }>("GET", `${REPO}/git/ref/heads/main`)).object.sha;
  const tree = (await app.rest<{ tree: { sha: string } }>("GET", `${REPO}/git/commits/${sha}`)).tree.sha;
  const entries = (await app.rest<{ tree: { path: string; mode: string; sha: string }[] }>("GET", `${REPO}/git/trees/${tree}?recursive=1`)).tree;
  const submodules = parseGitmodules((await app.text(`${REPO}/contents/.gitmodules?ref=${sha}`)) ?? "");
  const versions = await app.text(`${REPO}/contents/${VERSIONS}?ref=${sha}`);
  if (versions === undefined) throw new Error(`main has no ${VERSIONS}`);
  return { sha, tree, entries, submodules, versions: parseVersions(versions) };
}

const released = new Map<string, Promise<boolean>>();
const seriesReleasedOnce = (series: string) => released.get(series) ?? released.set(series, seriesReleased(series)).get(series)!;

/** Whether any app has published the release `<series>.0` (a draft does not count). */
async function seriesReleased(series: string): Promise<boolean> {
  for (const { repo, prefix } of APP_RELEASES) {
    try {
      const r = await app.rest<{ draft: boolean }>("GET", `/repos/${OWNER}/${repo}/releases/tags/${prefix}${series}.0`);
      if (!r.draft) return true;
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
  }
  return false;
}

/** Brings the parent's branch, pull request and `epic-acceptance` in line with its sub-issues. */
async function reconcile(parentNumber: number, dryRun = false, any = false) {
  const tag = `#${parentNumber}`;
  const parent = await app.rest<Issue>("GET", `${REPO}/issues/${parentNumber}`);
  if (parent.pull_request) return console.log(`${tag} is a pull request; nothing to do`);
  const labels = parent.labels.map((l) => l.name);
  const pulls = await pullsOf(parentNumber);
  const open = pulls.find((p) => p.state === "open");
  if (!isHandled({ state: parent.state, labels: any ? [...labels, "bump:patch"] : labels, subIssues: parent.sub_issues_summary?.total ?? 0 })) {
    console.log(`${tag} is not handled (open, a bump:* label and sub-issues are needed)`);
    if (open) await setStatus(open.head.sha, { state: "failure", description: `親の ${tag} が開いていないか、bump:* か sub-issue が無い` }, parent.html_url, dryRun);
    return;
  }
  const latest = pulls[0];
  if (!open && latest && !latest.merged_at) {
    return console.log(`a person closed ${latest.html_url} without merging; not opening another for ${tag}`);
  }

  const subs = await subIssues(parentNumber);
  const { sha: mainSha, tree: mainTree, entries, submodules, versions: now } = await mainOnce();

  const changes: Change[] = [];
  const kept: { path: string; why: string }[] = [];
  for (const t of targets(subs, submodules)) {
    const now = entries.find((e) => e.path === t.path && e.mode === "160000")?.sha;
    if (!now) {
      kept.push({ path: t.path, why: "main に、この submodule が無い" });
      continue;
    }
    if (now === t.commit) continue;
    const cmp = await app.rest<{ status: string }>("GET", `/repos/${OWNER}/${t.repo}/compare/${now}...${t.commit}`);
    if (cmp.status === "ahead") changes.push({ path: t.path, repo: t.repo, from: now, to: t.commit, pr: t.pr });
    else if (cmp.status === "diverged") kept.push({ path: t.path, why: `main の \`${now.slice(0, 7)}\` と \`${t.commit.slice(0, 7)}\` が分かれている` });
    // behind or identical: main already points at a later commit, which has this work too
  }

  // bump:minor and bump:major raise the series in versions.json in the same commit (#14).
  const bump = bumpOf(labels);
  const next = bump === "minor" || bump === "major" ? nextSeries(now, bump, parentNumber, await seriesReleasedOnce(now.series)) : undefined;
  const series: SeriesChange | undefined = next && { from: now.series, to: next.series };

  const a = acceptance(subs);
  console.log(`${tag}: ${changes.length} submodule(s) to move, ${a.state} (${a.description})`);
  if (changes.length === 0 && !open) return console.log(`${tag}: nothing to move and no pull request; nothing to do`);

  const branch = branchOf(parentNumber);
  const message = commitMessage(parent, changes, series);
  // With an open pull request, the branch is rebuilt even with no changes, so it never keeps an older state.
  let headSha = open?.head.sha;
  if (dryRun) {
    console.log(`would point ${branch} at a commit on ${mainSha.slice(0, 7)}:\n${message}`);
  } else {
    const items: object[] = changes.map((c) => ({ path: c.path, mode: "160000", type: "commit", sha: c.to }));
    if (next) items.push({ path: VERSIONS, mode: "100644", type: "blob", content: versionsText(next) });
    const tree = items.length === 0 ? { sha: mainTree } : await app.rest<{ sha: string }>("POST", `${REPO}/git/trees`, { base_tree: mainTree, tree: items });
    let head: { sha: string; tree: string; parents: string[]; message: string } | undefined;
    try {
      const ref = await app.rest<{ object: { sha: string } }>("GET", `${REPO}/git/ref/heads/${branch}`);
      const c = await app.rest<{ sha: string; tree: { sha: string }; parents: { sha: string }[]; message: string }>("GET", `${REPO}/git/commits/${ref.object.sha}`);
      head = { sha: c.sha, tree: c.tree.sha, parents: c.parents.map((p) => p.sha), message: c.message };
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    const same = head && head.tree === tree.sha && head.parents.length === 1 && head.parents[0] === mainSha && head.message === message;
    if (same) headSha = head!.sha;
    else {
      const commit = await app.rest<{ sha: string }>("POST", `${REPO}/git/commits`, { message, tree: tree.sha, parents: [mainSha] });
      if (head) await app.rest("PATCH", `${REPO}/git/refs/heads/${branch}`, { sha: commit.sha, force: true });
      else await app.rest("POST", `${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
      headSha = commit.sha;
      console.log(`pointed ${branch} at ${commit.sha.slice(0, 7)}`);
    }
  }

  const title = prTitle(parent);
  const body = prBody(parent, subs, changes, kept, series);
  let pr = open;
  if (dryRun) {
    console.log(`would ${open ? `update ${open.html_url}` : "open a pull request"}: ${title}\n\n${body}`);
  } else if (!open) {
    try {
      pr = await app.rest<Pull>("POST", `${REPO}/pulls`, { title, body, head: branch, base: "main" });
      console.log(`opened ${pr.html_url}`);
    } catch (e) {
      if (!isStatus(e, 422)) throw e;
      pr = (await pullsOf(parentNumber)).find((p) => p.state === "open"); // another run opened it just now
      if (!pr) throw e;
    }
  } else if (open.title !== title || (open.body ?? "") !== body) {
    await app.rest("PATCH", `${REPO}/pulls/${open.number}`, { title, body });
    console.log(`updated ${open.html_url}`);
  }
  if (headSha) await setStatus(headSha, a, parent.html_url, dryRun);
  // Only the bot's own branch gets here: pull requests on other branches still wait for a person (#81).
  if (pr && headSha) await autoMerge(pr.number, headSha, dryRun);
}

/** Every parent to work out: the open ones the bot handles, and those whose pull request is open (to fail it if not). */
async function allParents(): Promise<number[]> {
  const issues = await app.all<Issue>(`${REPO}/issues?state=open`);
  const handled = issues.filter((i) => !i.pull_request && isHandled({ state: i.state, labels: i.labels.map((l) => l.name), subIssues: i.sub_issues_summary?.total ?? 0 }));
  return [...new Set([...handled.map((i) => i.number), ...(await openPullParents())])].sort((a, b) => a - b);
}

/** The parents whose pull request (on the bot's branch epic/<n>) is open. */
async function openPullParents(): Promise<number[]> {
  const pulls = await app.all<Pull>(`${REPO}/pulls?state=open&base=main`);
  const parents = pulls.filter((p) => p.head.repo?.full_name === `${OWNER}/${EPIC}`).map((p) => parentOfBranch(p.head.ref));
  return [...new Set(parents.filter((n) => n !== undefined))].sort((a, b) => a - b);
}

/** The issue's parent in Gasho.Epic, or undefined when it has none there. */
async function parentOf(repo: string, number: number): Promise<number | undefined> {
  try {
    const p = await app.rest<{ number: number; repository_url: string }>("GET", `/repos/${OWNER}/${repo}/issues/${number}/parent`);
    return epicIssueOfUrl(`${p.repository_url}/issues/${p.number}`);
  } catch (e) {
    if (isStatus(e, 404)) return undefined;
    throw e;
  }
}

async function parentsOf(scope: Scope): Promise<number[]> {
  switch (scope.kind) {
    case "all":
      return allParents();
    case "parents":
      return scope.parents;
    case "open-pulls":
      return openPullParents();
    case "none":
      return [];
    case "issue": {
      // An issues event carries parent_issue_url; a notice from another repository carries only the repository and number.
      const parent = scope.parentUrl === undefined ? await parentOf(scope.repo, scope.number) : epicIssueOfUrl(scope.parentUrl);
      return issueParents(scope, parent);
    }
  }
}

/** Writes to the log, and to the job summary when there is one (GITHUB_STEP_SUMMARY). */
function summary(lines: string[]) {
  for (const l of lines) console.log(l);
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, lines.map((l) => `${l}\n`).join(""));
}

function reportUsage() {
  const clients = [{ name: "Gasho Epic App", usage: app.usage() }];
  if (statusClient) clients.push({ name: "GITHUB_TOKEN (statuses)", usage: statusClient.usage() });
  summary(["", "### API", "", ...usageLines(clients).map((l) => `- ${l}`)]);
}

async function main() {
  if (process.argv[2] === "plan") return reconcile(Number(process.argv[3]), true, process.argv.includes("--any"));
  const name = env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  const scope = scopeOf(name, event);
  console.log(`${name}: ${scope.why}`);
  let parents: number[] | undefined;
  const done: number[] = [];
  try {
    parents = await parentsOf(scope);
    console.log(`parents: ${parents.map((p) => `#${p}`).join(" ") || "none"}${scope.kind === "all" ? " (all)" : ""}`);
    for (const p of parents) {
      await reconcile(p);
      done.push(p);
    }
    summary([`### Epic`, "", `${name}: ${scope.why}`, "", `作り直した親：${done.map((p) => `#${p}`).join(" ") || "なし"}`]);
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    // The rate limit ran out: stop here and end without failing. The next 10-minute run works out every parent (#91).
    const left = parents ? parents.filter((p) => !done.includes(p)) : undefined;
    const what = left ? left.map((p) => `#${p}`).join(" ") : `作り直す親を決められなかった（${scope.why}）`;
    console.log(`::warning::API の上限に当たったので、作り直しを止めた。終えなかった親：${what}。次の 10 分ごとの補いで作り直す`);
    console.log(String(e instanceof Error ? e.message : e));
    summary([
      `### Epic`,
      "",
      `${name}: ${scope.why}`,
      "",
      `作り直した親：${done.map((p) => `#${p}`).join(" ") || "なし"}`,
      "",
      `**API の上限に当たったので止めた。** 終えなかった親：${what}。次の 10 分ごとの補いで作り直します。`,
    ]);
  }
}

try {
  await main();
} finally {
  reportUsage();
}
