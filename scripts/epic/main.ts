// The submodule-update bot (4rtofl/Gasho.Epic#13), run by .github/workflows/epic.yml.
//
// For a parent issue in Gasho.Epic that went through triage (it has a bump:* label) and has sub-issues, the bot keeps
// one pull request on the branch epic/<parent>: one commit on top of main that moves each submodule to the merge commit
// of its last done sub-issue. The commit status `epic-acceptance` on that pull request says whether every sub-issue
// that counts is done. Each run works the state out again from GitHub, so running it twice changes nothing.
//
//   node scripts/epic/main.ts            act on the event in GITHUB_EVENT_NAME / GITHUB_EVENT_PATH
//   node scripts/epic/main.ts plan N     print what it would do for parent N; writes nothing
//                                        (--any: also for a parent without a bump:* label, to look at it)
//
// Environment: GH_TOKEN (the Gasho Triage App's token: Gasho.Epic contents and pull requests, issues of all the
// repositories), STATUS_TOKEN (the workflow's GITHUB_TOKEN with statuses: write; not for plan).

import { readFileSync } from "node:fs";
import { env, github, isStatus, type GitHub } from "../lib/github.ts";
import {
  CONTEXT,
  EPIC,
  OWNER,
  acceptance,
  branchOf,
  commitMessage,
  isHandled,
  parentOfBranch,
  parseGitmodules,
  prBody,
  prTitle,
  targets,
  type Acceptance,
  type Change,
  type SubIssue,
} from "./plan.ts";

const app: GitHub = github(env("GH_TOKEN"));
let statusClient: GitHub | undefined;
const statuses = () => (statusClient ??= github(env("STATUS_TOKEN")));
const REPO = `/repos/${OWNER}/${EPIC}`;
const NOTIFYING = ["Gasho.Daemon", "Gasho.Hub", "Gasho.Web", "Gasho.Mobile", "Gasho.GPUI", "Gasho.Plugins"];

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
  const submodules = parseGitmodules((await app.text(`${REPO}/contents/.gitmodules`)) ?? "");
  const mainSha = (await app.rest<{ object: { sha: string } }>("GET", `${REPO}/git/ref/heads/main`)).object.sha;
  const mainTree = (await app.rest<{ tree: { sha: string } }>("GET", `${REPO}/git/commits/${mainSha}`)).tree.sha;
  const entries = (await app.rest<{ tree: { path: string; mode: string; sha: string }[] }>("GET", `${REPO}/git/trees/${mainTree}?recursive=1`)).tree;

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

  const a = acceptance(subs);
  console.log(`${tag}: ${changes.length} submodule(s) to move, ${a.state} (${a.description})`);
  if (changes.length === 0 && !open) return console.log(`${tag}: nothing to move and no pull request; nothing to do`);

  const branch = branchOf(parentNumber);
  const message = commitMessage(parent, changes);
  let headSha = open?.head.sha;
  if (changes.length > 0) {
    if (dryRun) {
      console.log(`would point ${branch} at a commit on ${mainSha.slice(0, 7)}:\n${message}`);
    } else {
      const tree = await app.rest<{ sha: string }>("POST", `${REPO}/git/trees`, {
        base_tree: mainTree,
        tree: changes.map((c) => ({ path: c.path, mode: "160000", type: "commit", sha: c.to })),
      });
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
  }

  const title = prTitle(parent);
  const body = prBody(parent, subs, changes, kept);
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
}

/** The parents in Gasho.Epic of the issues a merged pull request closed, or of one issue. */
async function parentsFromDispatch(payload: any): Promise<number[]> {
  const repo = String(payload?.repo ?? "");
  const number = Number(payload?.number);
  if (!NOTIFYING.includes(repo) || !Number.isInteger(number) || number <= 0) throw new Error(`bad payload: ${JSON.stringify(payload)}`);
  const parentPart = "parent { number repository { name } }";
  const issues: any[] =
    payload.kind === "pull_request"
      ? (
          await app.graphql<any>(
            `query($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { pullRequest(number: $n) { closingIssuesReferences(first: 25) { nodes { ${parentPart} } } } } }`,
            { o: OWNER, r: repo, n: number },
          )
        ).repository.pullRequest.closingIssuesReferences.nodes
      : [
          (
            await app.graphql<any>(`query($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { issue(number: $n) { ${parentPart} } } }`, {
              o: OWNER,
              r: repo,
              n: number,
            })
          ).repository.issue,
        ];
  return [...new Set(issues.filter((i) => i?.parent?.repository.name === EPIC).map((i) => i.parent.number as number))];
}

/** For an issue in Gasho.Epic: itself if it is a parent, and its parent in Gasho.Epic if it is a sub-issue. */
async function parentsFromIssue(number: number): Promise<number[]> {
  const data = await app.graphql<any>(
    `query($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { issue(number: $n) { subIssuesSummary { total } parent { number repository { name } } } } }`,
    { o: OWNER, r: EPIC, n: number },
  );
  const issue = data.repository.issue;
  const out: number[] = [];
  if (issue.subIssuesSummary.total > 0) out.push(number);
  if (issue.parent?.repository.name === EPIC) out.push(issue.parent.number);
  return out;
}

async function allParents(): Promise<number[]> {
  const issues = await app.all<Issue>(`${REPO}/issues?state=open`);
  return issues.filter((i) => !i.pull_request && isHandled({ state: i.state, labels: i.labels.map((l) => l.name), subIssues: i.sub_issues_summary?.total ?? 0 })).map((i) => i.number);
}

async function onPullRequest(event: any) {
  const pr = event.pull_request;
  const ours = pr.head.repo?.full_name === `${OWNER}/${EPIC}`;
  const parent = ours ? parentOfBranch(pr.head.ref) : undefined;
  if (parent === undefined) {
    await setStatus(pr.head.sha, { state: "success", description: "Epic の submodule の更新の PR ではない" }, pr.html_url, false);
    return;
  }
  await reconcile(parent);
}

async function main() {
  if (process.argv[2] === "plan") return reconcile(Number(process.argv[3]), true, process.argv.includes("--any"));
  const name = env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  let parents: number[];
  if (name === "pull_request_target") return onPullRequest(event);
  if (name === "repository_dispatch") parents = await parentsFromDispatch(event.client_payload);
  else if (name === "issues") parents = await parentsFromIssue(event.issue.number);
  else if (name === "workflow_dispatch") parents = event.inputs?.issue ? [Number(event.inputs.issue)] : await allParents();
  else if (name === "push") parents = await allParents(); // main moved: the open pull requests are rebuilt on top of it
  else throw new Error(`unexpected event ${name}`);
  console.log(`parents: ${parents.map((p) => `#${p}`).join(" ") || "none"}`);
  for (const p of parents) await reconcile(p);
}

await main();
