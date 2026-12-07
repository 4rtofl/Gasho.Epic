// The submodule-update bot (4rtofl/Gasho.Epic#13), run by .github/workflows/epic.yml.
//
// For a parent issue in Gasho.Epic that went through triage (it has a bump:* label) and has sub-issues, the bot keeps
// one pull request on the branch epic/<parent>: one commit on top of main that moves each submodule to the merge commit
// of its last done sub-issue. The commit status `epic-acceptance` on that pull request says whether every sub-issue
// that counts is done. Each run works the state out again from GitHub, so running it twice changes nothing.
//
// A run works out only the parents its event touches (scopeOf in plan.ts, #87): the parent of the issue that moved, the
// parent of the epic/<n> branch whose CI finished, the parents with an open pull request when main moves. The 10-minute run
// (a Cloudflare Worker, 4rtofl/Gasho's infra/release-trigger, starts the workflow: GitHub has no event for linking a
// sub-issue to a parent) and a run started by hand work out every parent: the ones the bot handles, and the ones with an
// open pull request. The workflow runs one at a time and drops all but the newest waiting run: the parents of a dropped
// run wait for the next 10-minute run.
// The API calls are few: a parent is read in one GraphQL query, and main once a run. When GitHub refuses a call for its
// rate limit, the run waits up to a minute; for longer, it stops there and ends green, and a later run catches up.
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
//   node scripts/epic/main.ts plan-event NAME FILE
//                                        print which parents the event in FILE (named NAME) works out, and what it
//                                        would do for each; writes nothing
//
// Environment: GH_TOKEN (the Gasho Epic App's token, #86: Gasho.Epic contents and pull requests, issues of all the
// repositories), STATUS_TOKEN (the workflow's GITHUB_TOKEN with statuses: write; not for plan).

import { appendFileSync, readFileSync } from "node:fs";
import { RateLimitError, env, github, isStatus, type GitHub } from "../lib/github.ts";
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
  isHandled,
  mergeableNow,
  nextSeries,
  parentsOfIssue,
  parentsWithOpenPull,
  parseVersions,
  parseGitmodules,
  prBody,
  prTitle,
  scopeOf,
  targets,
  versionsText,
  type Acceptance,
  type Change,
  type SeriesChange,
  type SubIssue,
} from "./plan.ts";

/** A rate-limit refusal shorter than this is waited out (#87); a longer one ends the run (green). */
const MAX_WAIT_MS = 60_000;
const app: GitHub = github(env("GH_TOKEN"), { maxWaitMs: MAX_WAIT_MS });
let statusClient: GitHub | undefined;
const statuses = () => (statusClient ??= github(env("STATUS_TOKEN"), { maxWaitMs: MAX_WAIT_MS }));
const REPO = `/repos/${OWNER}/${EPIC}`;

/** The bot's pull request, as the parent query reads it. */
interface Pull {
  id?: string;
  number: number;
  state: "open" | "closed";
  merged: boolean;
  title: string;
  body: string;
  url: string;
  headSha: string;
  draft?: boolean;
  autoMergeBy?: string | null;
  autoMerge?: boolean;
}

const SUB_ISSUE_FIELDS = `
  number title state stateReason closedAt
  repository { name defaultBranchRef { name } }
  timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
    nodes { ... on ClosedEvent { closer {
      __typename
      ... on PullRequest { number merged mergedAt baseRefName mergeCommit { oid } }
      ... on Commit { oid }
    } } }
  }`;

const PULL_FIELDS = `id number state title body mergedAt url isDraft headRefOid headRepository { nameWithOwner } autoMergeRequest { enabledBy { login } }`;

/** Everything the bot reads about one parent, in one query (#87): the issue, its sub-issues, its pull requests and branch. */
const PARENT = `query($owner: String!, $name: String!, $number: Int!, $branch: String!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $number) {
      __typename
      ... on Issue {
        number title state url
        labels(first: 100) { nodes { name } }
        subIssues(first: 100) { totalCount nodes { ${SUB_ISSUE_FIELDS} } }
      }
    }
    pullRequests(headRefName: $branch, first: 10, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { ${PULL_FIELDS} } }
    ref(qualifiedName: $ref) { target { ... on Commit { oid message tree { oid } parents(first: 2) { nodes { oid } } } } }
  }
}`;

function toSubIssue(n: any): SubIssue {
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
}

const toPull = (p: any): Pull => ({
  id: p.id,
  number: p.number,
  state: p.state === "OPEN" ? "open" : "closed",
  merged: p.state === "MERGED" || p.mergedAt != null,
  title: p.title,
  body: p.body ?? "",
  url: p.url,
  headSha: p.headRefOid,
  draft: p.isDraft,
  autoMerge: p.autoMergeRequest != null,
  autoMergeBy: p.autoMergeRequest?.enabledBy?.login,
});

interface Parent {
  kind: "issue" | "pull_request" | "missing";
  number: number;
  title: string;
  state: string;
  url: string;
  labels: string[];
  subs: SubIssue[];
  subIssues: number;
  /** The pull requests from the parent's branch, newest first. */
  pulls: Pull[];
  /** The head commit of the parent's branch, if there is one. */
  head?: { sha: string; tree: string; parents: string[]; message: string };
}

async function readParent(number: number): Promise<Parent> {
  const branch = branchOf(number);
  const data = await app.graphql<any>(PARENT, { owner: OWNER, name: EPIC, number, branch, ref: `refs/heads/${branch}` });
  const r = data.repository;
  const i = r.issueOrPullRequest;
  const t = r.ref?.target;
  return {
    kind: i == null ? "missing" : i.__typename === "Issue" ? "issue" : "pull_request",
    number,
    title: i?.title ?? "",
    state: String(i?.state ?? "").toLowerCase(),
    url: i?.url ?? "",
    labels: (i?.labels?.nodes ?? []).map((l: any) => l.name),
    subs: (i?.subIssues?.nodes ?? []).map(toSubIssue),
    subIssues: i?.subIssues?.totalCount ?? 0,
    pulls: (r.pullRequests.nodes as any[]).filter((p) => p.headRepository?.nameWithOwner === `${OWNER}/${EPIC}`).map(toPull),
    head: t?.oid ? { sha: t.oid, tree: t.tree.oid, parents: t.parents.nodes.map((p: any) => p.oid), message: t.message } : undefined,
  };
}

/** main as one run sees it, read once (#87): the commit, its tree, its submodules and versions.json. */
interface Main {
  sha: string;
  tree: string;
  /** The commit of each submodule at the top of the tree, by path. */
  gitlinks: Map<string, string>;
  submodules: { path: string; repo: string }[];
  versions: string | undefined;
}
let mainCache: Promise<Main> | undefined;
const readMain = () =>
  (mainCache ??= app
    .graphql<any>(
      `query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          ref(qualifiedName: "refs/heads/main") { target { ... on Commit {
            oid
            tree { oid entries { path type oid } }
            gitmodules: file(path: ".gitmodules") { object { ... on Blob { text } } }
            versions: file(path: "${VERSIONS}") { object { ... on Blob { text } } }
          } } }
        }
      }`,
      { owner: OWNER, name: EPIC },
    )
    .then((data): Main => {
      const c = data.repository.ref.target;
      return {
        sha: c.oid,
        tree: c.tree.oid,
        gitlinks: new Map((c.tree.entries as any[]).filter((e) => e.type === "commit").map((e) => [e.path, e.oid])),
        submodules: parseGitmodules(c.gitmodules?.object?.text ?? ""),
        versions: c.versions?.object?.text ?? undefined,
      };
    }));

/** Turns on auto-merge (squash) on the bot's open pull request when it is off (#81), pinned to the bot's commit. */
async function autoMerge(pr: Pull, botHead: string, dryRun: boolean) {
  const number = pr.number;
  // The parent query read the pull request; read it again only when this run moved its head or opened it.
  let p = pr.id !== undefined && pr.headSha === botHead ? pr : undefined;
  if (!p) {
    const data = await app.graphql<any>(
      `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${PULL_FIELDS} } } }`,
      { owner: OWNER, name: EPIC, number },
    );
    p = toPull(data.repository.pullRequest);
  }
  if (p.state !== "open") return;
  const step = autoMergeStep({ draft: p.draft ?? false, headSha: p.headSha, autoMerge: p.autoMerge ?? false, autoMergeBy: p.autoMergeBy }, botHead);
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
  // Read with the workflow's token: its calls are not the App's (the App's token may not read statuses either).
  const current = await statuses().rest<{ context: string; state: string; description: string | null }[]>(
    "GET",
    `${REPO}/commits/${sha}/statuses?per_page=100`,
  );
  const last = current.find((s) => s.context === CONTEXT);
  if (last && last.state === a.state && last.description === a.description) return;
  await statuses().rest("POST", `${REPO}/statuses/${sha}`, { state: a.state, description: a.description, context: CONTEXT, target_url: targetUrl });
  console.log(`${CONTEXT} on ${sha.slice(0, 7)}: ${a.state} ${a.description}`);
}

/** Whether any app has published the release `<series>.0` (a draft does not count); one query a run per series. */
const releasedCache = new Map<string, Promise<boolean>>();
function seriesReleased(series: string): Promise<boolean> {
  let p = releasedCache.get(series);
  if (!p) {
    const fields = APP_RELEASES.map(
      ({ repo, prefix }, i) => `r${i}: repository(owner: "${OWNER}", name: "${repo}") { release(tagName: "${prefix}${series}.0") { isDraft } }`,
    );
    p = app.graphql<any>(`query { ${fields.join("\n")} }`).then((data) => APP_RELEASES.some((_, i) => data[`r${i}`]?.release && !data[`r${i}`].release.isDraft));
    releasedCache.set(series, p);
  }
  return p;
}

/** Brings the parent's branch, pull request and `epic-acceptance` in line with its sub-issues. */
async function reconcile(parentNumber: number, dryRun = false, any = false) {
  const tag = `#${parentNumber}`;
  const parent = await readParent(parentNumber);
  if (parent.kind === "missing") return console.log(`${tag} is not an issue of ${EPIC}; nothing to do`);
  if (parent.kind === "pull_request") return console.log(`${tag} is a pull request; nothing to do`);
  const labels = parent.labels;
  const pulls = parent.pulls;
  const open = pulls.find((p) => p.state === "open");
  if (!isHandled({ state: parent.state, labels: any ? [...labels, "bump:patch"] : labels, subIssues: parent.subIssues })) {
    console.log(`${tag} is not handled (open, a bump:* label and sub-issues are needed)`);
    if (open) await setStatus(open.headSha, { state: "failure", description: `親の ${tag} が開いていないか、bump:* か sub-issue が無い` }, parent.url, dryRun);
    return;
  }
  const latest = pulls[0];
  if (!open && latest && !latest.merged) {
    return console.log(`a person closed ${latest.url} without merging; not opening another for ${tag}`);
  }

  const subs = parent.subs;
  const main = await readMain();
  const mainSha = main.sha;
  const mainTree = main.tree;

  const changes: Change[] = [];
  const kept: { path: string; why: string }[] = [];
  for (const t of targets(subs, main.submodules)) {
    const now = main.gitlinks.get(t.path);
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
  if (main.versions === undefined) throw new Error(`main has no ${VERSIONS}`);
  const now = parseVersions(main.versions);
  const bump = bumpOf(labels);
  const next = bump === "minor" || bump === "major" ? nextSeries(now, bump, parentNumber, await seriesReleased(now.series)) : undefined;
  const series: SeriesChange | undefined = next && { from: now.series, to: next.series };

  const a = acceptance(subs);
  console.log(`${tag}: ${changes.length} submodule(s) to move, ${a.state} (${a.description})`);
  if (changes.length === 0 && !open) return console.log(`${tag}: nothing to move and no pull request; nothing to do`);

  const branch = branchOf(parentNumber);
  const message = commitMessage(parent, changes, series);
  // With an open pull request, the branch is rebuilt even with no changes, so it never keeps an older state.
  let headSha = open?.headSha;
  if (dryRun) {
    console.log(`would point ${branch} at a commit on ${mainSha.slice(0, 7)}:\n${message}`);
  } else {
    const items: object[] = changes.map((c) => ({ path: c.path, mode: "160000", type: "commit", sha: c.to }));
    if (next) items.push({ path: VERSIONS, mode: "100644", type: "blob", content: versionsText(next) });
    const tree = items.length === 0 ? { sha: mainTree } : await app.rest<{ sha: string }>("POST", `${REPO}/git/trees`, { base_tree: mainTree, tree: items });
    const head = parent.head;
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
    console.log(`would ${open ? `update ${open.url}` : "open a pull request"}: ${title}\n\n${body}`);
  } else if (!open) {
    try {
      const made = await app.rest<{ number: number; html_url: string; head: { sha: string } }>("POST", `${REPO}/pulls`, { title, body, head: branch, base: "main" });
      pr = { number: made.number, state: "open", merged: false, title, body, url: made.html_url, headSha: made.head.sha };
      console.log(`opened ${made.html_url}`);
    } catch (e) {
      if (!isStatus(e, 422)) throw e;
      pr = (await readParent(parentNumber)).pulls.find((p) => p.state === "open"); // another run opened it just now
      if (!pr) throw e;
    }
  } else if (open.title !== title || open.body !== body) {
    await app.rest("PATCH", `${REPO}/pulls/${open.number}`, { title, body });
    console.log(`updated ${open.url}`);
  }
  if (headSha) await setStatus(headSha, a, parent.url, dryRun);
  // Only the bot's own branch gets here: pull requests on other branches still wait for a person (#81).
  if (pr && headSha) await autoMerge(pr, headSha, dryRun);
}

/** The open pull requests into main, as parentsWithOpenPull reads them. */
async function openPullParents(): Promise<number[]> {
  const pulls = await app.all<{ head: { ref: string; repo: { full_name: string } | null } }>(`${REPO}/pulls?state=open&base=main`);
  return parentsWithOpenPull(pulls.map((p) => ({ headRef: p.head.ref, headRepo: p.head.repo?.full_name })));
}

/** Every parent to work out: the open ones the bot handles, and those whose pull request is open (to fail it if not). */
async function allParents(): Promise<number[]> {
  const issues = await app.all<{ number: number; state: string; labels: { name: string }[]; sub_issues_summary?: { total: number }; pull_request?: unknown }>(
    `${REPO}/issues?state=open`,
  );
  const handled = issues.filter((i) => !i.pull_request && isHandled({ state: i.state, labels: i.labels.map((l) => l.name), subIssues: i.sub_issues_summary?.total ?? 0 }));
  return [...new Set([...handled.map((i) => i.number), ...(await openPullParents())])].sort((a, b) => a - b);
}

/** The parent in Gasho.Epic of an issue in any repository of the organization (one query). */
async function parentOf(repo: string, number: number): Promise<{ owner: string; repo: string; number: number } | undefined> {
  const data = await app.graphql<any>(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issueOrPullRequest(number: $number) { ... on Issue { parent { number repository { name owner { login } } } } }
      }
    }`,
    { owner: OWNER, name: repo, number },
  );
  const p = data.repository?.issueOrPullRequest?.parent;
  return p ? { owner: p.repository.owner.login, repo: p.repository.name, number: p.number } : undefined;
}

/** The parents the event works out (#87). */
async function parentsFor(name: string, event: any): Promise<number[]> {
  const scope = scopeOf(name, event);
  switch (scope.kind) {
    case "all":
      return allParents();
    case "parents":
      return scope.parents;
    case "open-pulls":
      return openPullParents();
    case "issue": {
      const parents = parentsOfIssue(scope, await parentOf(scope.repo, scope.number));
      if (parents.length === 0) console.log(`${scope.repo}#${scope.number} has no parent in ${EPIC}`);
      return parents;
    }
    case "none":
      console.log(`nothing to work out: ${scope.why}`);
      return [];
  }
}

function describe(name: string, event: any): string {
  if (name === "repository_dispatch") return `${name}: from ${event.client_payload?.repo}#${event.client_payload?.number}`;
  if (name === "issues") return `${name}: #${event.issue.number} ${event.action}`;
  if (name === "workflow_run") return `${name}: ${event.workflow_run.head_branch} at ${String(event.workflow_run.head_sha).slice(0, 7)}`;
  if (name === "push") return `${name}: ${String(event.after ?? "").slice(0, 7)}`;
  return name;
}

/** The calls this run made and what is left, in the log and the step summary (#87). */
function report(outcome: string) {
  const clients: [string, GitHub | undefined][] = [
    ["Gasho Epic の App", app],
    ["GITHUB_TOKEN（epic-acceptance）", statusClient],
  ];
  const lines = ["## Epic の API の呼び出し", "", outcome, "", "| トークン | REST | GraphQL | 残り（REST） | 残り（GraphQL） |", "|---|---|---|---|---|"];
  const left = (c: GitHub, r: string) => {
    const l = c.limits.get(r);
    return l ? `${l.remaining}/${l.limit}（${l.reset.toISOString()} に戻る）` : "-";
  };
  for (const [label, c] of clients) {
    if (!c) continue;
    lines.push(`| ${label} | ${c.calls.rest} | ${c.calls.graphql} | ${left(c, "core")} | ${left(c, "graphql")} |`);
    console.log(`api calls (${label}): REST ${c.calls.rest}, GraphQL ${c.calls.graphql}; left: REST ${left(c, "core")}, GraphQL ${left(c, "graphql")}`);
  }
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (path) appendFileSync(path, `${lines.join("\n")}\n`);
}

async function run(): Promise<string> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "plan") {
    await reconcile(Number(args[0]), true, args.includes("--any"));
    return `plan #${args[0]}`;
  }
  const dryRun = command === "plan-event";
  const name = dryRun ? args[0] : env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(dryRun ? args[1] : env("GITHUB_EVENT_PATH"), "utf8"));
  console.log(describe(name, event));
  const parents = await parentsFor(name, event);
  console.log(`parents: ${parents.map((p) => `#${p}`).join(" ") || "none"}`);
  for (const p of parents) await reconcile(p, dryRun);
  return `${describe(name, event)}。作り直した親：${parents.map((p) => `#${p}`).join(" ") || "なし"}`;
}

try {
  report(await run());
} catch (e) {
  if (!(e instanceof RateLimitError)) {
    report(`失敗した：${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    throw e;
  }
  // The rest waits for a later run: every run works its parents out again from GitHub, and the 10-minute run does all.
  const why = `API の上限に当たったので、ここで止める（${e.resetAt.toISOString()} に戻る）。残りは、あとの起動（10 分ごと）が作り直す：${e.message.split("\n")[0]}`;
  console.log(`rate limited; stopping here, green: back at ${e.resetAt.toISOString()} (${e.message.split("\n")[0]})`);
  report(why);
}
