// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Runs main.ts against a fake GitHub API (#91): which parents each event reads, and how a run ends when the rate limit
// runs out.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { approvedComment, parseApprovedState } from "./approved.ts";
import { ABSORBED_STEP, MAIN_STEP } from "./dropped.ts";
import { contentComment, contentKeyOf, diffKey } from "./content.ts";
import { reviewKey } from "./lane.ts";
import { PAIR_EXEMPT_REPOS, parsePairState } from "./pair.ts";
import { CHUSAI_SKIP_LABEL, HOLD_LABEL, MARKER, commitMessage } from "./plan.ts";
import { REVERT_PARENT, REVERT_SUB_ISSUES } from "./revert.ts";

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown };
type Route = (req: IncomingMessage, path: string, body: string) => Reply | undefined;

const EPIC = "/repos/4rtofl/Gasho.Epic";
const LIMIT = { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4321", "x-ratelimit-reset": "1796634000", "x-ratelimit-resource": "core" };
const issue = (
  number: number,
  labels: string[] = [],
  subIssues = 0,
  body: string | null = null,
): {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
  labels: { name: string }[];
  sub_issues_summary: { total: number };
  user?: { login: string; type: string };
  assignees?: { login: string; type: string }[];
} => ({
  number,
  title: `parent ${number}`,
  body,
  state: "open",
  html_url: `https://github.com/4rtofl/Gasho.Epic/issues/${number}`,
  labels: labels.map((name) => ({ name })),
  sub_issues_summary: { total: subIssues },
});
const rateLimited: Reply = {
  status: 403,
  headers: { ...LIMIT, "x-ratelimit-remaining": "0" },
  body: { message: "API rate limit exceeded for installation ID 1." },
};

/** Runs main.ts for the event against a server that answers with the route; returns what it asked and printed. */
async function run(name: string, event: unknown, route: Route, extra: Record<string, string> = {}, args: string[] = []) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const path = req.url ?? "";
      asked.push(`${req.method} ${path}`);
      const r = route(req, path, body) ?? { status: 500, body: { message: `the test has no answer for ${req.method} ${path}` } };
      res.writeHead(r.status ?? 200, { "content-type": "application/json", ...LIMIT, ...r.headers });
      res.end(r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = mkdtempSync(join(tmpdir(), "epic-main-test-"));
  writeFileSync(join(dir, "event.json"), JSON.stringify(event));
  writeFileSync(join(dir, "summary.md"), "");
  writeFileSync(join(dir, "output"), "");
  const env = {
    // epic.yml's token for the organization's members (#644); a test takes it away with MEMBERS_TOKEN: ""
    MEMBERS_TOKEN: "members",
    ...extra,
    GITHUB_OUTPUT: join(dir, "output"),
    PATH: process.env.PATH,
    GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    GH_TOKEN: "app",
    STATUS_TOKEN: "status",
    GITHUB_EVENT_NAME: name,
    GITHUB_EVENT_PATH: join(dir, "event.json"),
    GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
  };
  const result = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [join(import.meta.dirname, "main.ts"), ...args], { env }, (error, stdout, stderr) => {
      resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
  server.close();
  return { ...result, asked, summary: readFileSync(join(dir, "summary.md"), "utf8"), output: readFileSync(join(dir, "output"), "utf8") };
}

/** A parent the bot does not handle (no bump:* label) and with no pull request: two requests, and it stops. */
const unhandled: Route = (_req, path) => {
  const m = /^\/repos\/4rtofl\/Gasho\.Epic\/issues\/(\d+)$/.exec(path);
  if (m) return { body: issue(Number(m[1])) };
  if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: [] };
};


const MAIN = "d".repeat(40);
/** The organization's members as the App reads them with the Members permission (#644): the private member yu1sh too. */
const MEMBERS = ["4rna-y", "totosuki", "yu1sh"].map((login) => ({ login, type: "User" })).concat([{ login: "gasho-epic[bot]", type: "Bot" }]);
const COLLABORATORS = ["4rna-y", "totosuki", "yu1sh", "guest"].map((login) => ({ login, type: "User" })).concat([{ login: "gasho-epic[bot]", type: "Bot" }]);
const TREE = "e".repeat(40);
const NEW = "f".repeat(40);
const OLD = "a".repeat(40);
/** An earlier commit of main, its tree, and the tree a commit on it that moves something has (#1567). */
const OLD_MAIN = "7".repeat(40);
const OLD_TREE = "6".repeat(40);
const OLD_MOVED = "5".repeat(40);

/** A done (CLOSED) or open sub-issue in Gasho.Hub, as GraphQL gives it. */
const hubSub = (state: "OPEN" | "CLOSED") => ({
  number: 5,
  title: "hub",
  state,
  stateReason: state === "CLOSED" ? "COMPLETED" : null,
  closedAt: state === "CLOSED" ? "2026-12-08T00:00:00Z" : null,
  repository: { name: "Gasho.Hub", defaultBranchRef: { name: "main" } },
  timelineItems: {
    nodes: state === "CLOSED" ? [{ closer: { __typename: "PullRequest", number: 6, merged: true, mergedAt: "2026-12-08T00:00:00Z", baseRefName: "main", mergeCommit: { oid: "1".repeat(40) } } }] : [],
  },
});

/** #894's sub-issues as the query of the reverts reads them (#899): the six open, but those closed by the closers given. */
const revertSubIssues = (closed: Record<string, unknown[]> = {}) => ({
  repository: {
    issue: {
      subIssues: {
        nodes: REVERT_SUB_ISSUES.map(({ repo, number }) => {
          const by = closed[`${repo}#${number}`];
          return { number, state: by ? "CLOSED" : "OPEN", stateReason: by ? "COMPLETED" : null, repository: { name: repo }, timelineItems: { nodes: (by ?? []).map((closer) => ({ closer })) } };
        }),
      },
    },
  },
});

/**
 * A small Gasho.Epic for reconcile: parents, their sub-issues, and at most one pull request (#9 on epic/<n>, its head at
 * NEW). Remembers what was written.
 */
function fake(o: {
  parents: ReturnType<typeof issue>[];
  subs: unknown[];
  pull?: Record<string, unknown>;
  autoMergeBy?: string;
  reviews?: unknown[];
  /** The files of the sub PR Gasho.Hub#6 (#216). */
  files?: unknown[];
  /** Gasho.Hub as a submodule at OLD, and what else goes in when it moves to the sub PR's commit (#239). */
  carried?: { compare: unknown; commits: unknown };
  /**
   * The reverts (#899): the closers of #894's revert sub-issues by `<repo>#<number>` (all open by default), how the
   * query of them answers (a Reply, e.g. an error), and the answer to the merge commits of what they revert.
   */
  reverts?: { closed?: Record<string, unknown[]>; reply?: Reply; reverted?: unknown };
  /** Gasho.Hub as a submodule that main points at the sub PR's commit already, put there by #233 (#239). */
  inMain?: boolean;
  /** How orgs/4rtofl/members answers (#644): MEMBERS by default. */
  members?: Reply;
  /** The collaborators of every affiliation, for the fallback: COLLABORATORS by default. */
  collaborators?: unknown[];
  /** The labels Gasho.Epic has (GET labels/<name> is 404 for the others): none by default. */
  repoLabels?: string[];
  /** How PATCH labels/<name> (the rename, #711) answers: 200 by default. */
  rename?: Reply;
  /** Who closed the pull request (its `closed_by`, read as an issue, #816): nobody known by default. */
  closedBy?: string;
  /** How PATCH pulls/9 with `state: open` (the reopening, #816) answers: 200 by default. */
  reopen?: Reply;
  /** When the screenshot rule (scripts/epic/shots.ts) came into main (#811): not on main by default. */
  shotsSince?: string;
  /** The bodies of the sub PRs, by `<repo>#<number>` (#811): none by default. */
  subBodies?: Record<string, string | null>;
  /** When the rule of the conditions and their tests (scripts/epic/tests-map.ts) came into main (#1107): not on main by default. */
  testsSince?: string;
  /** When the sub PRs were opened, by `<repo>#<number>` (#1107): 2026-12-07T00:00:00Z by default. */
  created?: Record<string, string>;
  /** The bodies of the sub-issues, by `<repo>#<number>` (#1107): none by default. */
  issueBodies?: Record<string, string | null>;
  /**
   * Gasho.Hub as a submodule at OLD, for a parent that waits for an approval (#897): the answer to the heads of its open
   * sub PRs (headsQuery), and the rules of Gasho.Hub's main (`ci` required by default).
   */
  premerge?: { heads?: unknown; rules?: Reply };
  /** The pull request has no chusai:skip on (#905): it has by default. */
  noChusaiSkip?: boolean;
  /** The bodies of the pull requests that mention a sub-issue, by `<repo>#<number>` (premerge.ts mentionedQuery, #954). */
  mentionedBodies?: Record<string, string>;
  /** The assignees of the sub PRs, by `<repo>#<number>` (plan.ts assigneesQuery, #1029): none by default. */
  assignees?: Record<string, string[]>;
  /** The commit at the head of epic/<n> (#1567): one the bot would build again (another message) by default. */
  head?: { message: string; parents?: string[]; tree?: string };
  /** The apps have published `<series>.0`: not by default. */
  seriesReleased?: boolean;
}) {
  const writes: { method: string; path: string; body: any }[] = [];
  const mutations: string[] = [];
  const queries: string[] = [];
  const pull: Record<string, any> | undefined = o.pull && { number: 9, state: "open", title: "t", body: "", merged_at: null, html_url: `https://github.com/4rtofl/Gasho.Epic/pull/9`, node_id: "PR_9", labels: [], requested_reviewers: [], user: { login: "gasho-epic[bot]", type: "Bot" }, head: { sha: NEW, ref: "epic/x", repo: { full_name: "4rtofl/Gasho.Epic" } }, ...o.pull };
  // An open pull request has chusai:skip on from the bot's earlier runs (#905), unless the test says otherwise
  if (pull && !o.noChusaiSkip) pull.labels = [...pull.labels, { name: CHUSAI_SKIP_LABEL.name }];
  const route: Route = (req, path, body) => {
    const json = body ? JSON.parse(body) : undefined;
    if (req.method !== "GET" && path !== "/graphql") writes.push({ method: req.method ?? "", path, body: json });
    if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: o.parents };
    if (path === `${EPIC}/issues/9` && pull) return { body: { ...pull, closed_by: o.closedBy ? { login: o.closedBy, type: o.closedBy.endsWith("[bot]") ? "Bot" : "User" } : null } };
    const m = /^\/repos\/4rtofl\/Gasho\.Epic\/issues\/(\d+)$/.exec(path);
    if (m) return { body: o.parents.find((p) => p.number === Number(m[1])) };
    if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: pull ? [pull] : [] };
    if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [] };
    if (path === "/graphql") {
      const q: string = json.query;
      queries.push(q);
      if (q.includes(`issue(number: ${REVERT_PARENT})`)) return o.reverts?.reply ?? { body: { data: revertSubIssues(o.reverts?.closed) } };
      if (q.includes("subIssues")) return { body: { data: { repository: { issue: { subIssues: { nodes: o.subs } } } } } };
      if (q.includes("StackedBodies")) {
        const data: Record<string, Record<string, unknown>> = {};
        for (const part of q.split(/(?=r\d+: repository)/).slice(1)) {
          const [, alias, repo] = /^(r\d+): repository\(owner: "4rtofl", name: "([^"]+)"\)/.exec(part)!;
          data[alias] = {};
          for (const [, n] of part.matchAll(/p(\d+): pullRequest/g)) {
            const body = o.mentionedBodies?.[`${repo}#${n}`];
            data[alias][`p${n}`] = body === undefined ? null : { number: Number(n), body };
          }
        }
        return { body: { data } };
      }
      if (q.includes("SubPullAssignees")) {
        const data: Record<string, Record<string, unknown>> = {};
        for (const part of q.split(/(?=r\d+: repository)/).slice(1)) {
          const [, alias, repo] = /^(r\d+): repository\(owner: "4rtofl", name: "([^"]+)"\)/.exec(part)!;
          data[alias] = {};
          for (const [, n] of part.matchAll(/p(\d+): pullRequest/g)) data[alias][`p${n}`] = { assignees: { nodes: (o.assignees?.[`${repo}#${n}`] ?? []).map((login) => ({ login })) } };
        }
        return { body: { data } };
      }
      if (q.includes("statusCheckRollup")) return { body: { data: o.premerge?.heads ?? {} } };
      if (q.includes("associatedPullRequests")) return { body: { data: o.carried?.commits ?? {} } };
      if (/p\d+: pullRequest\(number: \d+\) \{ merged mergeCommit/.test(q)) return { body: { data: o.reverts?.reverted ?? {} } };
      if (q.includes("number title createdAt body")) {
        // tests-map.ts testsQuery: the sub PRs (p<n>) and the sub-issues (i<n>) of each repository
        const data: Record<string, Record<string, unknown>> = {};
        for (const part of q.split(/(?=r\d+: repository)/).slice(1)) {
          const [, alias, repo] = /^(r\d+): repository\(owner: "4rtofl", name: "([^"]+)"\)/.exec(part)!;
          data[alias] = {};
          for (const [, n] of part.matchAll(/p(\d+): pullRequest/g)) {
            const body = o.subBodies?.[`${repo}#${n}`];
            data[alias][`p${n}`] = body === undefined ? null : { number: Number(n), title: `sub ${n}`, createdAt: o.created?.[`${repo}#${n}`] ?? "2026-12-07T00:00:00Z", body };
          }
          for (const [, n] of part.matchAll(/i(\d+): issue/g)) {
            const body = o.issueBodies?.[`${repo}#${n}`];
            data[alias][`i${n}`] = body === undefined ? null : { number: Number(n), body };
          }
        }
        return { body: { data } };
      }
      if (q.includes("number title body")) {
        // shots.ts bodiesQuery: r<i>: repository(... name: "<repo>") { p<n>: pullRequest(number: <n>) ... }
        const data: Record<string, Record<string, unknown>> = {};
        for (const part of q.split(/(?=r\d+: repository)/).slice(1)) {
          const [, alias, repo] = /^(r\d+): repository\(owner: "4rtofl", name: "([^"]+)"\)/.exec(part)!;
          data[alias] = {};
          for (const [, n] of part.matchAll(/p(\d+): pullRequest/g)) {
            const body = o.subBodies?.[`${repo}#${n}`];
            data[alias][`p${n}`] = body === undefined ? null : { number: Number(n), title: `sub ${n}`, body };
          }
        }
        return { body: { data } };
      }
      if (q.includes("labels: timelineItems")) return { body: { data: { repository: { pullRequest: { labels: { nodes: [] }, pushes: { nodes: [] }, talk: { nodes: [] } } } } } };
      if (q.trim().startsWith("mutation")) {
        mutations.push(q);
        return { body: { data: {} } };
      }
      const draft = pull ? pull.draft && !mutations.some((x) => x.includes("markPullRequestReadyForReview")) : true;
      return { body: { data: { repository: { pullRequest: { id: "PR_9", state: "OPEN", isDraft: draft, headRefOid: NEW, autoMergeRequest: o.autoMergeBy ? { enabledBy: { login: o.autoMergeBy } } : null } } } } };
    }
    if (path === `${EPIC}/git/ref/heads/main`) return { body: { object: { sha: MAIN } } };
    if (path === `${EPIC}/git/commits/${MAIN}`) return { body: { tree: { sha: TREE } } };
    if (path.startsWith(`${EPIC}/git/trees/`)) return { body: { tree: o.carried || o.inMain || o.premerge ? [{ path: "Gasho.Hub", mode: "160000", sha: o.inMain ? "1".repeat(40) : OLD }] : [] } };
    if (o.premerge && path.startsWith(`/repos/4rtofl/Gasho.Hub/compare/${OLD}...`)) {
      const to = path.split("...")[1];
      return { body: { status: "ahead", total_commits: 1, commits: [{ sha: to }] } };
    }
    if (path.startsWith("/repos/4rtofl/Gasho.Hub/rules/branches/main?")) return o.premerge?.rules ?? { body: [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci" }, { context: "epic-approved" }] } }] };
    if (/^\/repos\/4rtofl\/Gasho\.Hub\/statuses\/[0-9a-f]{40}$/.test(path)) return { body: {} };
    if (path === `${EPIC}/commits?sha=${MAIN}&path=Gasho.Hub&per_page=100`) {
      const message = "submodule を更新する: Gasho.Hub（#232） (#233)\n\n- Gasho.Hub: aaaaaaa → 1111111（4rtofl/Gasho.Hub#6）\n";
      return { body: [{ sha: "c".repeat(40), commit: { message, committer: { date: "2026-12-09T00:05:00Z" } } }] };
    }
    if (path === `${EPIC}/commits?sha=${MAIN}&path=scripts%2Fepic%2Fshots.ts&per_page=100`) {
      // newest first: the rule came in with the oldest
      const commit = (date: string) => ({ sha: "9".repeat(40), commit: { message: "shots", committer: { date } } });
      return { body: o.shotsSince ? [commit("2026-12-20T00:00:00Z"), commit(o.shotsSince)] : [] };
    }
    if (path === `${EPIC}/commits?sha=${MAIN}&path=scripts%2Fepic%2Ftests-map.ts&per_page=100`) {
      const commit = (date: string) => ({ sha: "8".repeat(40), commit: { message: "tests", committer: { date } } });
      return { body: o.testsSince ? [commit("2026-12-20T00:00:00Z"), commit(o.testsSince)] : [] };
    }
    if (path === `/repos/4rtofl/Gasho.Hub/compare/${"1".repeat(40)}...1111111`) return { body: { status: "identical" } };
    if (path === `${EPIC}/contents/.gitmodules?ref=${MAIN}`) return { body: o.carried || o.inMain || o.premerge ? '[submodule "Gasho.Hub"]\n\tpath = Gasho.Hub\n\turl = https://github.com/4rtofl/Gasho.Hub.git\n' : "" };
    if (path === `${EPIC}/git/trees` && req.method === "POST") return { body: { sha: json.base_tree === OLD_TREE ? OLD_MOVED : "0".repeat(40) } };
    // main's history, for a draft whose head stays on an earlier commit of it (#1567)
    if (path === `${EPIC}/commits?sha=${MAIN}&per_page=100&page=1`) return { body: [{ sha: MAIN, commit: { tree: { sha: TREE } } }, { sha: OLD_MAIN, commit: { tree: { sha: OLD_TREE } } }] };
    if (path === `/repos/4rtofl/Gasho.Hub/compare/${OLD}...${"1".repeat(40)}`) return { body: o.carried?.compare };
    if (/^\/repos\/4rtofl\/Gasho\.Hub\/pulls\/\d+\/files/.test(path) && !path.includes("/pulls/6/")) return { body: [] };
    if (path === `${EPIC}/contents/versions.json?ref=${MAIN}`) return { body: '{ "series": "1.5", "issue": 1 }' };
    if (path === `${EPIC}/contents/.github/CODEOWNERS?ref=${MAIN}`) return { body: "* @4rna-y\n" };
    if (path.includes("/releases/tags/") && o.seriesReleased) return { body: { draft: false } };
    if (path.includes("/releases/tags/")) return { status: 404, body: { message: "Not Found" } };
    if (path.startsWith("/repos/4rtofl/Gasho.Hub/pulls/6/files")) return { body: o.files ?? [] };
    // The squash merge commit of a sub PR, for the key of its diff (content.ts diffKey, #897): the sub PR's files
    if (/^\/repos\/4rtofl\/Gasho\.(Hub|GPUI)\/commits\/[0-9a-f]{40}$/.test(path)) return { body: { files: o.files ?? [] } };
    if (path.startsWith("/repos/4rtofl/Gasho.GPUI/pulls/6/files")) return { body: o.files ?? [] };
    if (path.startsWith("/repos/4rtofl/Gasho.GPUI/releases?")) return { body: [{ draft: false }] };
    if (path.startsWith("/repos/4rtofl/Gasho.Hub/releases?")) return { body: [{ draft: false }] };
    if (path.startsWith(`${EPIC}/labels/`)) {
      const name = decodeURIComponent(path.slice(`${EPIC}/labels/`.length));
      if (req.method === "PATCH") return o.rename ?? { body: { name: json.new_name } };
      return (o.repoLabels ?? []).includes(name) ? { body: { name } } : { status: 404, body: { message: "Not Found" } };
    }
    if (path === `${EPIC}/labels` || path.startsWith(`${EPIC}/issues/9/labels`)) return { body: [] };
    if (path.startsWith(`${EPIC}/git/ref/heads/epic/`)) return pull ? { body: { object: { sha: NEW } } } : { status: 404, body: { message: "Not Found" } };
    if (path === `${EPIC}/git/commits/${NEW}`) return { body: { sha: NEW, tree: { sha: o.head?.tree ?? "0".repeat(40) }, parents: (o.head?.parents ?? [MAIN]).map((sha) => ({ sha })), message: o.head?.message ?? "old" } };
    if (path === `${EPIC}/git/commits`) return { body: { sha: NEW } };
    if (path === `${EPIC}/git/refs` || path.startsWith(`${EPIC}/git/refs/heads/`)) return { body: {} };
    if (path === `${EPIC}/pulls` && req.method === "POST") return { body: { ...json, number: 9, state: "open", merged_at: null, html_url: "https://github.com/4rtofl/Gasho.Epic/pull/9", node_id: "PR_9", labels: [], requested_reviewers: [], head: { sha: NEW, ref: json.head, repo: { full_name: "4rtofl/Gasho.Epic" } } } };
    if (path === `${EPIC}/pulls/9` && req.method === "PATCH" && json?.state === "open") return o.reopen ?? { body: { ...pull, state: "open" } };
    if (path === `${EPIC}/pulls/9`) return { body: pull ?? {} };
    if (path.startsWith(`${EPIC}/pulls/9/reviews`)) return { body: o.reviews ?? [] };
    // #644: the people of the organization are its members; without the Members permission, the collaborators but the
    // outside ones (#619)
    if (path.startsWith("/orgs/4rtofl/members?")) return o.members ?? { body: MEMBERS };
    if (path.startsWith(`${EPIC}/collaborators?affiliation=all`)) return { body: o.collaborators ?? COLLABORATORS };
    if (path.startsWith(`${EPIC}/collaborators?affiliation=outside`)) return { body: [{ login: "guest", type: "User" }] };
    if (path === `${EPIC}/pulls/9/requested_reviewers`) return { body: {} };
    if (path === `${EPIC}/issues/9/assignees`) return { body: {} };
    if (path.startsWith(`${EPIC}/commits/${NEW}/statuses`)) return { body: [] };
    if (path === `${EPIC}/statuses/${NEW}`) return { body: {} };
  };
  const of = (method: string, part: string) => writes.filter((w) => w.method === method && (part.endsWith("/") ? w.path.includes(part) : w.path.endsWith(part))).map((w) => w.body);
  return { route, asked: () => writes, mutations, queries, posted: (part: string) => of("POST", part), patched: (part: string) => of("PATCH", part), deleted: (part: string) => of("DELETE", part) };
}

describe("main.ts", () => {
  it("reopening one parent works out that parent only", async () => {
    const r = await run("issues", { action: "reopened", issue: { ...issue(73), parent_issue_url: null } }, unhandled);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.asked, [`GET ${EPIC}/issues/73`, `GET ${EPIC}/pulls?head=4rtofl%3Aepic%2F73&state=all&sort=created&direction=desc&per_page=10`]);
    assert.match(r.stdout, /parents: #73\n/);
    assert.match(r.stdout, /Gasho Epic App: 2 API request\(s\); core 4321\/5000 left/);
    assert.match(r.summary, /Gasho Epic App: 2 API request\(s\)/);
  });

  it("an issue under a parent works out the issue and its parent", async () => {
    const event = { action: "closed", issue: { ...issue(91, ["bump:patch"]), parent_issue_url: "https://api.github.com/repos/4rtofl/Gasho.Epic/issues/90" } };
    const r = await run("issues", event, unhandled);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #91 #90\n/);
    assert.deepEqual(r.asked.filter((a) => /\/issues\/\d+$/.test(a)), [`GET ${EPIC}/issues/91`, `GET ${EPIC}/issues/90`]);
  });

  it("a sub-issue's notice works out its parent only, looked up on GitHub", async () => {
    const r = await run("repository_dispatch", { action: "sub-issue-changed", client_payload: { repo: "Gasho.Hub", number: 5 } }, (req, path, body) => {
      if (path === "/repos/4rtofl/Gasho.Hub/issues/5/parent") return { body: { number: 73, repository_url: "https://api.github.com/repos/4rtofl/Gasho.Epic" } };
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73\n/);
    assert.deepEqual(r.asked.slice(0, 2), ["GET /repos/4rtofl/Gasho.Hub/issues/5/parent", `GET ${EPIC}/issues/73`]);
    assert.equal(r.asked.length, 3);
  });

  it("a notice for an issue with no parent works out nothing", async () => {
    const r = await run("repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: 6 } }, (_req, path) => {
      if (path === "/repos/4rtofl/Gasho.Hub/issues/6/parent") return { status: 404, body: { message: "Not Found" } };
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: none\n/);
    assert.equal(r.asked.length, 1);
  });

  it("main moving works out the parents with an open pull request", async () => {
    const r = await run("push", { after: "b".repeat(40) }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) {
        return {
          body: [
            { head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } },
            { head: { ref: "feat/91", repo: { full_name: "4rtofl/Gasho.Epic" } } },
          ],
        };
      }
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73\n/);
    assert.ok(!r.asked.some((a) => a.includes("/issues?state=open")), r.asked.join("\n"));
  });

  it("a workflow_dispatch with no issue works out every parent", async () => {
    const r = await run("workflow_dispatch", { inputs: { issue: "" } }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: [issue(73, ["bump:patch"], 1), issue(74), issue(75, ["bump:minor"], 2)] };
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [{ head: { ref: "epic/74", repo: { full_name: "4rtofl/Gasho.Epic" } } }] };
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73 #74 #75 \(all\)\n/);
  });

  it("reads main, .gitmodules and versions.json once a run, whatever the number of parents", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1), issue(74, ["bump:patch"], 1)], subs: [hubSub("OPEN")] });
    const r = await run("workflow_dispatch", { inputs: {} }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    for (const part of ["/git/ref/heads/main", "/contents/.gitmodules", "/contents/versions.json", "/git/trees/"]) {
      assert.equal(r.asked.filter((a) => a.includes(part)).length, 1, part);
    }
  });

  it("opens a draft with an empty commit for a parent opened from an issue form, before it has sub-issues (#180, #618)", async () => {
    const body = "### 背景\n\nb\n\n### 変更の大きさ\n\npatch（直す・整える。版の z を上げる）\n\n### UI/UX の変更\n\nなし";
    const gh = fake({ parents: [issue(73, [], 0, body)], subs: [] });
    const r = await run("issues", { action: "opened", issue: { ...issue(73, [], 0, body), parent_issue_url: null } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/git/commits"), [{ message: "submodule を更新する: 進めるものは無い（#73）\n\n#73 の sub-issue の作業で、main の submodule より先に進めるものは無い。", tree: TREE, parents: [MAIN] }]);
    assert.deepEqual(gh.posted("/git/refs"), [{ ref: "refs/heads/epic/73", sha: NEW }]);
    const [pr] = gh.posted("/pulls") as { draft: boolean; head: string; body: string }[];
    assert.equal(pr.draft, true);
    assert.equal(pr.head, "epic/73");
    assert.match(pr.body, /\nCloses #73\n/);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending");
    assert.deepEqual(gh.mutations, []);
    assert.match(r.stdout, /auto-merge of #9: left as it is \(Draft である\)/);
    // No sub-issues to read: the only GraphQL request is the one about auto-merge
    assert.equal(r.asked.filter((a) => a === "POST /graphql").length, 1);
  });

  it("puts chusai:skip on the pull request it opens before anything else, and on an open one without it (#905)", async () => {
    const body = "### 背景\n\nb\n\n### 変更の大きさ\n\npatch（直す・整える。版の z を上げる）\n\n### UI/UX の変更\n\nなし";
    const gh = fake({ parents: [issue(73, [], 0, body)], subs: [] });
    const r = await run("issues", { action: "opened", issue: { ...issue(73, [], 0, body), parent_issue_url: null } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const writes = gh.asked().map((w) => `${w.method} ${w.path}`);
    const opened = writes.indexOf(`POST ${EPIC}/pulls`);
    assert.deepEqual(writes.slice(opened + 1, opened + 3), [`POST ${EPIC}/labels`, `POST ${EPIC}/issues/9/labels`]);
    assert.deepEqual(gh.posted(`${EPIC}/labels`), [CHUSAI_SKIP_LABEL]);
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["chusai:skip"] }]);

    const without = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("OPEN")], pull: { draft: true }, noChusaiSkip: true, repoLabels: ["chusai:skip"] });
    const w = await run("workflow_dispatch", { inputs: { issue: "73" } }, without.route);
    assert.equal(w.code, 0, w.stderr);
    assert.deepEqual(without.posted("/issues/9/labels"), [{ labels: ["chusai:skip"] }]);
    assert.deepEqual(without.posted(`${EPIC}/labels`), [], "the label is there already");

    const already = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("OPEN")], pull: { draft: true } });
    const a = await run("workflow_dispatch", { inputs: { issue: "73" } }, already.route);
    assert.equal(a.code, 0, a.stderr);
    assert.deepEqual(already.posted("/issues/9/labels"), []);
  });

  it("opens its own pull request past one a person opened on epic/<n> and closed (#68, #69)", async () => {
    const gh = fake({ parents: [issue(68, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { state: "closed", body: "by hand" } });
    const r = await run("workflow_dispatch", { inputs: { issue: "68" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [pr] = gh.posted("/pulls") as { draft: boolean; head: string }[];
    assert.equal(pr.head, "epic/68");
    assert.equal(pr.draft, true);
    assert.doesNotMatch(r.stdout, /closed without merging/);
  });

  it("does not open another after a person closed the bot's own pull request without merging (#68)", async () => {
    for (const closedBy of ["4rna-y", undefined]) {
      const gh = fake({ parents: [issue(68, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { state: "closed", body: `${MARKER}\nCloses #68` }, closedBy });
      const r = await run("workflow_dispatch", { inputs: { issue: "68" } }, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.equal(gh.posted("/pulls").length, 0);
      assert.equal(gh.patched("/pulls/9").length, 0);
      assert.equal(gh.posted("/git/commits").length, 0);
      assert.match(r.stdout, /pull\/9 was closed without merging \(.+\); not opening another for #68/);
    }
  });

  it("reopens the draft the bot closed itself, once a sub-issue in another repository is linked (#816)", async () => {
    const gh = fake({ parents: [issue(782, ["bump:minor"], 2)], subs: [hubSub("OPEN")], pull: { state: "closed", draft: true, body: `${MARKER}\nCloses #782` }, closedBy: "gasho-epic[bot]" });
    const r = await run("workflow_dispatch", { inputs: { issue: "782" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.patched("/pulls/9")[0], { state: "open" });
    assert.equal(gh.posted("/pulls").length, 0);
    assert.match(r.stdout, /reopened https:\/\/github\.com\/4rtofl\/Gasho\.Epic\/pull\/9: the bot had closed it/);
    // The branch moves after the reopening, and the pull request is worked out as an open one.
    const reopened = gh.asked().findIndex((w) => w.method === "PATCH" && w.path.endsWith("/pulls/9"));
    const moved = gh.asked().findIndex((w) => w.path.includes("/git/refs"));
    assert.ok(reopened >= 0 && reopened < moved, JSON.stringify(gh.asked()));
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending");
  });

  it("opens a new draft when the bot's own closed pull request cannot be reopened (#816)", async () => {
    const gh = fake({
      parents: [issue(782, ["bump:minor"], 2)],
      subs: [hubSub("OPEN")],
      pull: { state: "closed", draft: true, body: `${MARKER}\nCloses #782` },
      closedBy: "gasho-epic[bot]",
      reopen: { status: 422, body: { message: "Validation Failed" } },
    });
    const r = await run("workflow_dispatch", { inputs: { issue: "782" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /could not reopen .*pull\/9/);
    const [pr] = gh.posted("/pulls") as { draft: boolean; head: string }[];
    assert.equal(pr.head, "epic/782");
    assert.equal(pr.draft, true);
  });

  it("leaves the draft the bot closed while the sub-issues are still all in Gasho.Epic", async () => {
    const gh = fake({
      parents: [issue(782, ["bump:minor"], 1)],
      subs: [{ ...hubSub("OPEN"), repository: { name: "Gasho.Epic", defaultBranchRef: { name: "main" } } }],
      pull: { state: "closed", draft: true, body: `${MARKER}\nCloses #782` },
      closedBy: "gasho-epic[bot]",
    });
    const r = await run("workflow_dispatch", { inputs: { issue: "782" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(gh.patched("/pulls/9").length, 0);
    assert.equal(gh.posted("/pulls").length, 0);
    assert.match(r.stdout, /#782 gets no pull request: sub-issue がすべて Gasho.Epic の中にある/);
  });

  it("closes the draft of a parent whose sub-issues are all in Gasho.Epic", async () => {
    const gh = fake({ parents: [issue(73, ["bump:minor"], 1)], subs: [{ ...hubSub("OPEN"), repository: { name: "Gasho.Epic", defaultBranchRef: { name: "main" } } }], pull: { draft: true } });
    const r = await run("workflow_dispatch", { inputs: { issue: "73" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.patched(`/pulls/9`), [{ state: "closed" }]);
    assert.equal(gh.posted("/git/commits").length, 0);
  });

  it("closes the draft of a parent closed as not planned, and does not open one for an [EpicGames] parent", async () => {
    const closed = { ...issue(73, ["bump:minor"], 1), state: "closed", state_reason: "not_planned" };
    const gh = fake({ parents: [closed], subs: [], pull: { draft: true } });
    const r = await run("workflow_dispatch", { inputs: { issue: "73" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.patched(`/pulls/9`), [{ state: "closed" }]);

    const games = fake({ parents: [issue(73, ["EpicGames"], 2)], subs: [] });
    const g = await run("issues", { action: "opened", issue: { ...issue(73, ["EpicGames"], 2), parent_issue_url: null } }, games.route);
    assert.equal(g.code, 0, g.stderr);
    assert.equal(games.posted("/pulls").length, 0);
    assert.ok(!g.asked.includes("POST /graphql"), g.asked.join("\n"));
  });

  it("marks a bump:patch draft ready once every sub-issue is on main, and turns on auto-merge", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true } });
    const r = await run("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: NEW } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")), gh.mutations.join("\n"));
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), gh.mutations.join("\n"));
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.ok(!r.asked.some((a) => a.includes("/reviews")));
  });

  it("assigns the pull request to the assignees of the sub PRs on main it has not got, and takes no one off (#1029)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true, assignees: [{ login: "yu1sh" }] }, assignees: { "Gasho.Hub#6": ["4rna-y", "yu1sh"] } });
    const r = await run("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: NEW } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.match(gh.queries.find((q) => q.includes("SubPullAssignees")) ?? "", /name: "Gasho\.Hub"\) \{\s*p6: pullRequest\(number: 6\)/);
    assert.deepEqual(gh.posted(`${EPIC}/issues/9/assignees`), [{ assignees: ["4rna-y"] }]);
    assert.ok(!gh.asked().some((w) => w.method === "DELETE" && w.path.endsWith("/assignees")));
    const again = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true, assignees: [{ login: "4rna-y" }, { login: "yu1sh" }] }, assignees: { "Gasho.Hub#6": ["4rna-y"] } });
    assert.equal((await run("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: NEW } }, again.route)).code, 0);
    assert.deepEqual(again.posted("/assignees"), [], "the ones on it already are not added again");
  });

  it("keeps a draft with the hold label, and turns no auto-merge on", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true, labels: [{ name: "hold" }] } });
    const r = await run("pull_request", { action: "labeled", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.mutations, []);
    assert.match(r.stdout, /#9 stays a draft/);
  });

  it("turns off auto-merge when hold is put on a pull request out of draft", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, labels: [{ name: "hold" }] }, autoMergeBy: "gasho-epic" });
    const r = await run("pull_request", { action: "labeled", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(gh.mutations.some((m) => m.includes("disablePullRequestAutoMerge")), gh.mutations.join("\n"));
  });

  it("asks the code owners for a review of a bump:minor pull request, and passes once they approve the head", async () => {
    const gh = fake({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true } });
    const r = await run("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: NEW } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.equal(status.state, "pending");
    assert.match(status.description, /@4rna-y）の Approve を待つ/);
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), "auto-merge is on while it waits");

    const approved = fake({
      parents: [issue(73, ["bump:minor"], 1)],
      subs: [hubSub("CLOSED")],
      pull: { draft: false, requested_reviewers: [] },
      reviews: [{ user: { login: "4rna-y" }, state: "APPROVED", commit_id: NEW }],
    });
    const a = await run("pull_request_review", { action: "submitted", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } }, approved.route);
    assert.equal(a.code, 0, a.stderr);
    assert.equal((approved.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.deepEqual(approved.posted("/requested_reviewers"), []);
  });

  // #216: the review lanes of bump:minor and bump:major
  const minor = (o: Partial<Parameters<typeof fake>[0]> = {}) =>
    fake({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [] }, ...o });
  const ciDone = { workflow_run: { head_branch: "epic/73", head_sha: NEW } };
  const RISKY = [{ filename: "go/internal/files/files.go", status: "modified", additions: 3, deletions: 0, patch: "@@ -1 +1 @@\n+x" }];
  const SMALL = [{ filename: "go/internal/x/x.go", status: "modified", additions: 3, deletions: 0, patch: "@@ -1 +1 @@\n+x" }];

  it("routes a bump:minor pull request by its sub PRs: a hard rule makes it review:human, shown in the body", async () => {
    const gh = minor({ files: RISKY });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
    assert.deepEqual(gh.posted("/labels").find((l: any) => l?.name === "review:human")?.color, "d93f0b");
    const [body] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body.body, /## レビューの振り分け[\s\S]*H8 遠隔からマシンのファイル・シェルに届く経路/);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    assert.match((gh.posted("/statuses/")[0] as { description: string }).description, /^review:human：今の中身への CODEOWNERS/);
    assert.equal(r.output, "reviews=[]\napproved=[]\n");
  });

  it("routes a bump:minor pull request whose sub PR changes .ael/ to review:human by H14 (#1202)", async () => {
    const gh = minor({ files: [...SMALL, { filename: ".ael/hub.k", status: "modified", additions: 2, deletions: 0, patch: "@@ -1 +1 @@\n+x" }] });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
    const [body] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body.body, /## レビューの振り分け[\s\S]*H14 `\.ael\/` の設計の変更/);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    assert.equal(r.output, "reviews=[]\napproved=[]\n", "not handed to the automatic review");
  });

  it("runs review:auto side by side while EPIC_AUTO_REVIEW is not on: the automatic review is asked for, the code owners still approve", async () => {
    const gh = minor({ files: SMALL });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:auto"] }]);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    assert.match((gh.posted("/statuses/")[0] as { description: string }).description, /^review:auto（試し）：/);
    assert.match(r.output, /^reviews=\[\{"pr":9,"parent":73,"key":"[0-9a-f]{16}","head":"f{40}"\}\]$/m);
  });

  it("with EPIC_AUTO_REVIEW on, review:auto waits for the automatic review instead of the code owners, and passes on its approval", async () => {
    const gh = minor({ files: SMALL });
    const r = await run("workflow_run", ciDone, gh.route, { EPIC_AUTO_REVIEW: "on" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/requested_reviewers"), []);
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.deepEqual([status.state, status.description], ["pending", "review:auto：自動レビューを待つ"]);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    const key = /"key":"([0-9a-f]{16})"/.exec(body)![1];

    // The automatic review answered approve: the bot reads it (only the bot's own) and passes epic-acceptance, with the
    // route kept from the body (no sub PR read again: the head did not change).
    const approved = minor({
      files: SMALL,
      pull: { draft: false, requested_reviewers: [], body, labels: [{ name: "review:auto" }] },
      reviews: [
        { id: 1, user: { login: "someone", type: "User" }, state: "COMMENTED", commit_id: NEW, body: `<!-- gasho-epic-auto-review {"kind":"approve","key":"${key}","head":"x"} -->`, submitted_at: "2026-12-08T09:00:00Z" },
        { id: 2, user: { login: "gasho-epic[bot]", type: "Bot" }, state: "COMMENTED", commit_id: NEW, body: `<!-- gasho-epic-auto-review {"kind":"approve","key":"${key}","head":"x"} -->`, submitted_at: "2026-12-08T10:00:00Z" },
      ],
    });
    const a = await run("pull_request_review", { action: "submitted", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } }, approved.route, { EPIC_AUTO_REVIEW: "on" });
    assert.equal(a.code, 0, a.stderr);
    assert.equal((approved.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.ok(!a.asked.some((x) => x.includes("/pulls/6/files")), "the route was not worked out again");
    assert.equal(a.output, "reviews=[]\napproved=[]\n");

    // The answer "a person" makes it review:human and asks the code owners (H13).
    const human = minor({
      files: SMALL,
      pull: { draft: false, requested_reviewers: [], body, labels: [{ name: "review:auto" }] },
      reviews: [{ id: 2, user: { login: "gasho-epic[bot]", type: "Bot" }, state: "COMMENTED", commit_id: NEW, body: `<!-- gasho-epic-auto-review {"kind":"human","key":"${key}","head":"x"} -->`, submitted_at: "2026-12-08T10:00:00Z" }],
    });
    const h = await run("pull_request_review", { action: "submitted", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } }, human.route, { EPIC_AUTO_REVIEW: "on" });
    assert.equal(h.code, 0, h.stderr);
    assert.deepEqual(human.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
    assert.equal(human.deleted("/issues/9/labels/").length, 1);
    assert.deepEqual(human.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
  });

  // #239: what goes into the gitlink with the pull request. Gasho.Hub moves from OLD to the sub PR's commit (1…), past
  // Gasho.Hub#7 (commit 3…), which closed a sub-issue of #80. With `revert`, compare lists Gasho.Hub#12 (commit 4…) too.
  const H7 = "3".repeat(40);
  const H12 = "4".repeat(40);
  const carriedFrom = (revert = false) => ({
    compare: { status: "ahead", total_commits: revert ? 3 : 2, commits: [{ sha: H7 }, ...(revert ? [{ sha: H12 }] : []), { sha: "1".repeat(40) }] },
    commits: {
      r0: {
        [`c${H7}`]: {
          associatedPullRequests: {
            nodes: [
              {
                number: 7,
                merged: true,
                mergeCommit: { oid: H7 },
                baseRepository: { name: "Gasho.Hub" },
                closingIssuesReferences: { nodes: [{ number: 8, repository: { name: "Gasho.Hub" }, parent: { number: 80, repository: { name: "Gasho.Epic", owner: { login: "4rtofl" } } } }] },
              },
            ],
          },
        },
        [`c${H12}`]: { associatedPullRequests: { nodes: [{ number: 12, merged: true, mergeCommit: { oid: H12 }, baseRepository: { name: "Gasho.Hub" }, closingIssuesReferences: { nodes: [] } }] } },
      },
    },
  });
  /** Gasho.Hub#12 closed #894's sub-issue Gasho.Hub#281 and reverted Gasho.Hub#7 (#899): its body has the line, and it merged into main as 4…. */
  const pr = (number: number, base: string, oid: string, body: string) => ({ __typename: "PullRequest", number, merged: true, baseRefName: base, mergeCommit: { oid }, repository: { name: "Gasho.Hub" }, body });
  const reverted = {
    closed: {
      "Gasho.Hub#281": [
        // one into another branch, and one whose line is another repository's, count for nothing
        pr(13, "dev", "5".repeat(40), "Reverts 4rtofl/Gasho.Hub#6"),
        pr(14, "main", "6".repeat(40), "Reverts 4rtofl/Gasho.Web#6"),
        pr(12, "main", H12, "Closes #281\n\nReverts 4rtofl/Gasho.Hub#7\n"),
      ],
    },
    reverted: { r0: { p7: { merged: true, mergeCommit: { oid: H7 } } } },
  };

  it("bump:patch that carries another Epic's sub PR waits for nothing, and says what goes in with it (#899)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom() });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /## submodule[\s\S]*### 一緒に出るほかの変更[\s\S]*\*\*ほかの Epic の sub PR\*\*\n\n- #80：4rtofl\/Gasho\.Hub#7/);
    assert.doesNotMatch(body, /承認前|carry:ok|revert/);
    assert.match(body, /`bump:patch` なので、Draft が外れたあと/);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")));
    assert.ok(!r.asked.some((a) => a.includes("/reviews") || a.includes("/files")), r.asked.join("\n"));
    assert.ok(!gh.queries.some((q) => /headRefName: "epic\//.test(q)), "where the other Epics stand is not read (#899)");
    assert.match(r.stdout, /#73: carries 1 pull request\(s\) and 0 bare commit\(s\)\n/);

    // Same head next time: the commits are not looked up again
    const again = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, body }, carried: carriedFrom() });
    const a = await run("workflow_run", ciDone, again.route);
    assert.equal(a.code, 0, a.stderr);
    assert.ok(!again.queries.some((q) => q.includes("associatedPullRequests") && !q.includes("subIssues")), "the commits only when the head changes");
    assert.equal((again.posted("/statuses/") as { state: string }[])[0].state, "success");
  });

  it("does not wait for a draft Epic whose sub PR it carries, nor for a carry:ok, and reads a body from before #899 (#899)", async () => {
    // What #863 wrote: #80's Epic pull request was a draft, waited for
    const old =
      '<!-- gasho-epic-carry {"head":"' + NEW + '","key":"x","pulls":[],"commits":[],"epics":[{"parent":80,"pr":81,"kind":"pending","why":"Draft","hold":false}],"unchecked":[],"earlier":[]} -->';
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, body: old }, carried: carriedFrom() });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.doesNotMatch(body, /"epics"|承認前/);
  });

  it("bump:minor approved by a code owner passes while it carries another Epic's sub PR (#899)", async () => {
    const gh = fake({
      parents: [issue(73, ["bump:minor"], 1)],
      subs: [hubSub("CLOSED")],
      pull: { draft: false, requested_reviewers: [] },
      files: SMALL,
      reviews: [{ user: { login: "4rna-y" }, state: "APPROVED", commit_id: NEW }],
      carried: carriedFrom(),
    });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
  });

  it("waits while it carries a sub PR reverted out of main without its revert, and says which (#899)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(), reverts: reverted });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.deepEqual(status, { ...status, state: "pending", description: "4rtofl/Gasho.Hub#7 の revert を待つ（revert 前の中身を運ぶ）" });
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(
      body,
      /### 一緒に出るほかの変更\n\n\*\*revert を待つもの\*\*（承認前のまま main に入り、revert した sub PR。#894）\n\n- 4rtofl\/Gasho\.Hub#7：4rtofl\/Gasho\.Hub#12 で revert した。Gasho\.Hub の行き先 `1111111` はその revert より前なので/,
    );
    assert.match(body, /## マージ[\s\S]*revert した sub PR を、その revert なしで運ぶので（上の「一緒に出るほかの変更」）、マージしません/);
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), "auto-merge stays on while it waits");
    assert.match(r.stdout, /reverted out of main: Gasho\.Hub#7 by #12\n/);
    assert.match(r.stdout, /#73: carries without their reverts: Gasho\.Hub#7 \(reverted by #12\)/);
    assert.ok(!gh.queries.some((q) => q.includes("search(")), "no search: its index lags, and it may leave results out");
    assert.match(gh.queries.find((q) => q.includes("p7: pullRequest"))!, /r0: repository\(owner: "4rtofl", name: "Gasho\.Hub"\) \{\s*p7: pullRequest\(number: 7\)/);
    assert.ok(!gh.queries.some((q) => q.includes("p6: pullRequest") && !q.includes("SubPullAssignees")), "the reverts of another branch or repository are not read");

    // Approved, bump:minor waits all the same
    const minor = fake({
      parents: [issue(73, ["bump:minor"], 1)],
      subs: [hubSub("CLOSED")],
      pull: { draft: false, requested_reviewers: [] },
      files: SMALL,
      reviews: [{ user: { login: "4rna-y" }, state: "APPROVED", commit_id: NEW }],
      carried: carriedFrom(),
      reverts: reverted,
    });
    assert.equal((await run("workflow_run", ciDone, minor.route)).code, 0);
    assert.deepEqual((minor.posted("/statuses/") as { state: string; description: string }[])[0], {
      ...(minor.posted("/statuses/") as object[])[0],
      state: "pending",
      description: "4rtofl/Gasho.Hub#7 の revert を待つ（revert 前の中身を運ぶ）",
    });
  });

  it("does not wait when it carries the revert too (#899)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(true), reverts: reverted });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0].body, /revert を待つ/);
  });

  it("reads the reverts once a run, however many parents it works out (#899)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1), issue(74, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(), reverts: reverted });
    const r = await run("workflow_dispatch", {}, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73 #74 \(all\)/);
    assert.equal(gh.queries.filter((q) => q.includes("issue(number: 894)")).length, 1);
    assert.equal(gh.queries.filter((q) => q.includes("p7: pullRequest")).length, 1);
    assert.deepEqual((gh.posted("/statuses/") as { state: string }[]).map((s) => s.state), ["pending", "pending"]);
  });

  it("fails closed when the reverts cannot be read: no status is written, and the run fails (#899)", async () => {
    const cases: { why: string; reverts: NonNullable<Parameters<typeof fake>[0]["reverts"]> }[] = [
      { why: "the query failed", reverts: { reply: { body: { errors: [{ message: "Something went wrong" }] } } } },
      { why: "a sub-issue closed with no revert", reverts: { closed: { "Gasho.Hub#281": [] } } },
      { why: "the reverted pull request not read", reverts: { closed: reverted.closed, reverted: { r0: { p7: null } } } },
    ];
    for (const c of cases) {
      const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(), reverts: c.reverts });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.notEqual(r.code, 0, c.why);
      assert.deepEqual(gh.posted("/statuses/"), [], `${c.why}: the status written before stays`);
      assert.ok(!gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), c.why);
    }
    // rate-limited: the run stops there without failing, and writes nothing either
    const limited = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(), reverts: { reply: { body: { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] } } } });
    const l = await run("workflow_run", ciDone, limited.route);
    assert.equal(l.code, 0, l.stderr);
    assert.deepEqual(limited.posted("/statuses/"), []);
  });

  it("says which Epic pull request put a sub PR in main's gitlink first, and does not look for it again (#239)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true }, inMain: true });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /- \[x\] 4rtofl\/Gasho\.Hub#5：hub（4rtofl\/Gasho\.Hub#6 で main に入った。#233 で先に main の gitlink に入った）/);
    assert.match(r.stdout, /in main first: Gasho\.Hub#6 by #233/);

    // Main moved (a new head): what was found stays, with no request to find it again
    const again = fake({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { draft: true, body: body.replace(/"head":"f{40}"/, `"head":"${"7".repeat(40)}"`) }, inMain: true });
    const a = await run("workflow_run", ciDone, again.route);
    assert.equal(a.code, 0, a.stderr);
    // (when the rule of the tests came in is asked for every parent with a sub PR, #1107: not this)
    assert.ok(!a.asked.some((x) => (x.includes("/commits?sha=") && !x.includes("path=scripts%2Fepic%2Ftests-map.ts")) || x.includes("/compare/")), a.asked.join("\n"));
    assert.match((again.patched("/pulls/9") as { body: string }[])[0]?.body ?? body, /#233 で先に main の gitlink に入った/);
  });

  // #619, #711: a `ui-ux` parent waits for one person of the organization, not its author, whatever the bump:*
  const uiux = (o: Partial<Parameters<typeof fake>[0]> = {}, bump = "bump:patch") =>
    fake({ parents: [{ ...issue(73, [bump, "ui-ux"], 1), user: { login: "4rna-y", type: "User" } }], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [] }, files: SMALL, ...o });
  /** The ui-ux parent of 4rna-y, assigned to the people (#887). */
  const assignedTo = (...logins: string[]) => ({ ...issue(73, ["bump:patch", "ui-ux"], 1), user: { login: "4rna-y", type: "User" }, assignees: logins.map((login) => ({ login, type: "User" })) });
  const review = (login: string, state = "APPROVED", commit = NEW, association = "MEMBER") => ({ id: 1, user: { login, type: "User" }, author_association: association, state, commit_id: commit, body: "", submitted_at: "2026-12-11T00:00:00Z" });
  const reviewed = { action: "submitted", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } };

  it("a ui-ux pull request is not routed: review:ui-ux, one of the people but the author is asked, and bump:patch waits too", async () => {
    const gh = uiux();
    const r = await run("workflow_run", ciDone, gh.route, { EPIC_AUTO_REVIEW: "on" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:ui-ux"] }]);
    assert.deepEqual(gh.posted(`${EPIC}/labels`).find((l: any) => l?.name === "review:ui-ux"), {
      name: "review:ui-ux",
      color: "5319e7",
      description: "Epic の PR：Assign の人（無ければ起票者）以外の Org の人 1 人の Approve で受け入れる（#619・#711・#887）",
    });
    assert.deepEqual(gh.patched("/labels/"), [], "nothing to rename");
    // #887: one of them at random, kept in the body
    const [asked] = gh.posted("/requested_reviewers") as { reviewers: string[] }[];
    assert.equal(asked.reviewers.length, 1);
    assert.ok(["totosuki", "yu1sh"].includes(asked.reviewers[0]), asked.reviewers[0]);
    assert.deepEqual(gh.deleted("/requested_reviewers"), [], "no one else was asked");
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.equal(status.state, "pending");
    assert.equal(status.description, "review:ui-ux：起票者（@4rna-y）以外の Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）");
    assert.ok(!r.asked.some((x) => x.includes("/pulls/6/files")), "not routed");
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /## レビュー（UI\/UX の変更）/);
    assert.match(body, /今の中身に、除いた人以外の Org の人のうち 1 人の Approve が付くまで通りません/);
    assert.doesNotMatch(body, /2 人|two-approvals`/);
    assert.doesNotMatch(body, /## レビューの振り分け/);
    assert.match(body, new RegExp(`<!-- gasho-epic-two-approvals \\{"head":"f{40}","approved":false,"by":\\[\\],"reviewer":"${asked.reviewers[0]}"\\} -->`));
    assert.match(body, new RegExp(`ランダムに選んだ @${asked.reviewers[0]} です（#887）`));
    assert.equal(r.output, "reviews=[]\napproved=[]\n");
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), "auto-merge is on while it waits");
  });

  it("a ui-ux pull request passes on one approval of the head by either person but the author, and hands it on", async () => {
    // yu1sh is a private member: GitHub may not say MEMBER, but the members say so
    for (const [who, association] of [["totosuki", "MEMBER"], ["yu1sh", "CONTRIBUTOR"]]) {
      const gh = uiux({ reviews: [review(who, "APPROVED", NEW, association)] }, "bump:minor");
      const r = await run("pull_request_review", reviewed, gh.route);
      assert.equal(r.code, 0, r.stderr);
      const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
      assert.deepEqual([status.state, status.description], ["success", `review:ui-ux：@${who} が Approve した`]);
      assert.deepEqual(gh.posted("/requested_reviewers"), []);
      assert.equal(r.output, 'reviews=[]\napproved=[{"pr":9,"parent":73,"head":"' + NEW + `","by":["${who}"]}]\n`);
      const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
      assert.deepEqual(parsePairState(body)?.by, [who]);
      assert.equal(parsePairState(body)?.approved, true);
      assert.match(body, new RegExp(`今の中身に @${who} が Approve しました。`));
    }
  });

  it("a ui-ux pull request does not pass on none, the author's alone, an outside collaborator's, an older commit's, or with changes requested", async () => {
    for (const reviews of [
      [],
      [review("4rna-y")],
      [review("guest", "APPROVED", NEW, "COLLABORATOR")],
      [review("yu1sh", "APPROVED", "c".repeat(40))],
      [review("totosuki"), review("yu1sh", "CHANGES_REQUESTED")],
      [review("totosuki"), review("4rna-y", "CHANGES_REQUESTED")],
    ]) {
      const gh = uiux({ reviews });
      const r = await run("pull_request_review", reviewed, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending", JSON.stringify(reviews));
      assert.equal(r.output, "reviews=[]\napproved=[]\n");
    }
  });

  // #745: the bot builds the pull request again on a newer main; what it holds (the sub PRs and their merge commits) is the same
  const OLD = "a".repeat(40);
  // The key from before #897 (the sub PRs on main and their merge commits): an approval of a commit with it still counts
  // while no sub PR is open
  const KEY = reviewKey([{ repo: "Gasho.Hub", number: 6, commit: "1".repeat(40) }]);
  // A `ui-ux` parent waits for an approval: the key it writes now is of the sub PRs' diffs (#897)
  const DIFF_KEY = contentKeyOf([{ repo: "Gasho.Hub", number: 6, key: diffKey(SMALL) }]);
  const withTable = (key: string) => ({ draft: false, requested_reviewers: [], body: `old body\n${contentComment([{ commit: OLD, key }])}` });

  it("keeps the key of the head's content in the body, after the earlier heads", async () => {
    const fresh = uiux();
    assert.equal((await run("workflow_run", ciDone, fresh.route)).code, 0);
    assert.match((fresh.patched("/pulls/9")[0] as { body: string }).body, new RegExp(`<!-- gasho-epic-content \\[\\["${NEW}","${DIFF_KEY}"\\]\\] -->`));
    const kept = uiux({ pull: withTable("0".repeat(16)) });
    assert.equal((await run("workflow_run", ciDone, kept.route)).code, 0);
    assert.match((kept.patched("/pulls/9")[0] as { body: string }).body, new RegExp(`<!-- gasho-epic-content \\[\\["${OLD}","0{16}"\\],\\["${NEW}","${DIFF_KEY}"\\]\\] -->`));
  });

  it("a ui-ux pull request built again counts an approval of an earlier commit with the same content, and asks no one", async () => {
    const gh = uiux({ pull: withTable(KEY), reviews: [review("totosuki", "APPROVED", OLD)] });
    const r = await run("pull_request_review", reviewed, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.deepEqual([status.state, status.description], ["success", "review:ui-ux：@totosuki が Approve した"]);
    assert.deepEqual(gh.posted("/requested_reviewers"), [], "approved: no one more is asked");
    assert.equal(r.output, 'reviews=[]\napproved=[{"pr":9,"parent":73,"head":"' + NEW + '","by":["totosuki"]}]\n');
  });

  it("a ui-ux pull request does not count an earlier commit's approval when the content changed, nor past changes requested", async () => {
    for (const [pull, reviews] of [
      [withTable("0".repeat(16)), [review("totosuki", "APPROVED", OLD)]],
      [{ draft: false, requested_reviewers: [] }, [review("totosuki", "APPROVED", OLD)]],
      [withTable(KEY), [review("totosuki", "APPROVED", OLD), review("yu1sh", "CHANGES_REQUESTED", OLD)]],
    ] as const) {
      const gh = uiux({ pull, reviews: [...reviews] });
      const r = await run("pull_request_review", reviewed, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending", JSON.stringify([pull, reviews]));
      assert.equal(r.output, "reviews=[]\napproved=[]\n");
    }
  });

  it("review:human counts a code owner's approval of an earlier commit with the same content, and not when it changed", async () => {
    const same = minor({ files: RISKY, pull: withTable(KEY), reviews: [review("4rna-y", "APPROVED", OLD)] });
    assert.equal((await run("pull_request_review", reviewed, same.route)).code, 0);
    assert.equal((same.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.deepEqual(same.posted("/requested_reviewers"), []);
    const changed = minor({ files: RISKY, pull: withTable("0".repeat(16)), reviews: [review("4rna-y", "APPROVED", OLD)] });
    assert.equal((await run("pull_request_review", reviewed, changed.route)).code, 0);
    assert.equal((changed.posted("/statuses/") as { state: string }[])[0].state, "pending");
    assert.deepEqual(changed.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
  });

  it("a ui-ux pull request asks and counts the private members the App reads, and not from the collaborators", async () => {
    // hidden is a private member the collaborators do not show without the Members permission (#644)
    const members = { body: [...MEMBERS, { login: "hidden", type: "User" }] };
    const gh = uiux({ members, reviews: [review("hidden", "APPROVED", NEW, "CONTRIBUTOR")] });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/requested_reviewers"), [], "approved: no one more is asked");
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.deepEqual([status.state, status.description], ["success", "review:ui-ux：@hidden が Approve した"]);
    assert.ok(r.asked.some((x) => x.startsWith("GET /orgs/4rtofl/members?")), "read the members");
    assert.ok(!r.asked.some((x) => x.includes("/collaborators")), "did not read the collaborators");
    assert.doesNotMatch(r.stdout, /::notice::/);
    // the others are assigned: the private member is the one left to ask (#887)
    const asked = uiux({ members, parents: [assignedTo("4rna-y", "totosuki", "yu1sh")] });
    assert.equal((await run("workflow_run", ciDone, asked.route)).code, 0);
    assert.deepEqual(asked.posted("/requested_reviewers"), [{ reviewers: ["hidden"] }]);
  });

  it("a ui-ux pull request falls back on the collaborators when the App may not read the members, and says so", async () => {
    for (const status of [403, 404]) {
      const members: Reply = { status, body: { message: "Resource not accessible by integration" } };
      const gh = uiux({ members, collaborators: COLLABORATORS.filter((c) => c.login !== "yu1sh") });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["totosuki"] }], String(status));
      assert.match(r.stdout, /::notice::Gasho Epic の App に Org の Members の読み取りが無いので、公開していないメンバーを Org の人に数えられない/);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending");
    }
  });

  it("a ui-ux pull request reads the members with MEMBERS_TOKEN only: without it, the collaborators at once, and says so", async () => {
    // GH_TOKEN, without the Members permission, may get the public members only with 200: it never reads them
    const gh = uiux({ collaborators: COLLABORATORS.filter((c) => c.login !== "yu1sh") });
    const route: Route = (req, path, body) => {
      if (path.startsWith("/orgs/4rtofl/members?") && req.headers.authorization !== "Bearer members") return { status: 403, body: { message: "wrong token" } };
      return gh.route(req, path, body);
    };
    const r = await run("workflow_run", ciDone, route);
    assert.equal(r.code, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /::notice::/);
    assert.ok(!r.asked.some((x) => x.includes("/collaborators")));

    const none = uiux({ collaborators: COLLABORATORS.filter((c) => c.login !== "yu1sh") });
    const n = await run("workflow_run", ciDone, none.route, { MEMBERS_TOKEN: "" });
    assert.equal(n.code, 0, n.stderr);
    assert.ok(!n.asked.some((x) => x.includes("/orgs/4rtofl/members")), "did not read the members");
    assert.match(n.stdout, /::notice::Gasho Epic の App に Org の Members の読み取りが無いので/);
    assert.deepEqual(none.posted("/requested_reviewers"), [{ reviewers: ["totosuki"] }]);
  });

  it("a ui-ux pull request fails on any other failure to read the members, as the bot's other reads do", async () => {
    const gh = uiux({ members: { status: 502, body: { message: "Bad Gateway" } } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.notEqual(r.code, 0);
    assert.ok(!r.asked.some((x) => x.includes("/collaborators")), "no fallback");
    assert.deepEqual(gh.posted("/requested_reviewers"), []);
  });

  it("a ui-ux parent opened by a bot counts anyone of the organization", async () => {
    for (const who of ["4rna-y", "totosuki"]) {
      const gh = uiux({ parents: [{ ...issue(73, ["bump:patch", "ui-ux"], 1), user: { login: "gasho-triage[bot]", type: "Bot" } }], reviews: [review(who)] });
      const r = await run("pull_request_review", reviewed, gh.route);
      assert.equal(r.code, 0, r.stderr);
      const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
      assert.deepEqual([status.state, status.description], ["success", `review:ui-ux：@${who} が Approve した`]);
    }
  });

  // #887: the bot leaves out the parent's assignees (its author when no one is assigned) and asks one person, kept in the body
  const keptFor = (reviewer: string, head = OLD) => `old body\n<!-- gasho-epic-two-approvals {"head":"${head}","approved":false,"by":[],"reviewer":"${reviewer}"} -->`;
  const bodyOf = (gh: ReturnType<typeof fake>) => (gh.patched("/pulls/9") as { body: string }[])[0]?.body ?? "";

  it("a ui-ux parent with assignees leaves them out instead of its author: asks the one left, and passes on their approval only", async () => {
    const parents = [assignedTo("totosuki", "yu1sh")];
    const gh = uiux({ parents });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    const [status] = gh.posted("/statuses/") as { description: string }[];
    assert.equal(status.description, "review:ui-ux：Assign の人（@totosuki・@yu1sh）以外の Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）");
    assert.match(bodyOf(gh), /親の Issue に Assign された @totosuki・@yu1sh 以外の Org の人のうち 1 人が/);
    for (const [who, state] of [["totosuki", "pending"], ["yu1sh", "pending"], ["4rna-y", "success"]]) {
      const g = uiux({ parents, reviews: [review(who)] });
      assert.equal((await run("pull_request_review", reviewed, g.route)).code, 0);
      assert.equal((g.posted("/statuses/") as { state: string }[])[0].state, state, who);
    }
  });

  it("a ui-ux pull request asks the one kept in the body again, every run and on a new head, and no one else", async () => {
    for (let i = 0; i < 5; i++) {
      const gh = uiux({ pull: { draft: false, requested_reviewers: [], body: keptFor("yu1sh") } });
      assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
      assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["yu1sh"] }]);
      assert.deepEqual(gh.deleted("/requested_reviewers"), []);
      assert.deepEqual(parsePairState(bodyOf(gh)), { head: NEW, approved: false, by: [], reviewer: "yu1sh" });
    }
    // asked already: no one is asked, and a request someone else made after the choice stays
    const asked = uiux({ pull: { draft: false, requested_reviewers: [{ login: "yu1sh" }, { login: "totosuki" }], body: keptFor("yu1sh", NEW) } });
    assert.equal((await run("workflow_run", ciDone, asked.route)).code, 0);
    assert.deepEqual(asked.posted("/requested_reviewers"), []);
    assert.deepEqual(asked.deleted("/requested_reviewers"), []);
  });

  it("a ui-ux pull request chooses again when the one chosen is assigned now, and takes back their request", async () => {
    const gh = uiux({ parents: [assignedTo("yu1sh", "4rna-y")], pull: { draft: false, requested_reviewers: [{ login: "yu1sh" }], body: keptFor("yu1sh") } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.deleted("/requested_reviewers"), [{ reviewers: ["yu1sh"] }]);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["totosuki"] }]);
    assert.equal(parsePairState(bodyOf(gh))?.reviewer, "totosuki");
    assert.match(r.stdout, /chose @totosuki to ask for the review instead of @yu1sh/);
    // no longer one of the people: chosen again; the request of one outside the people is left
    const gone = uiux({ members: { body: MEMBERS.filter((m) => m.login !== "yu1sh") }, pull: { draft: false, requested_reviewers: [{ login: "yu1sh" }], body: keptFor("yu1sh") } });
    assert.equal((await run("workflow_run", ciDone, gone.route)).code, 0);
    assert.deepEqual(gone.posted("/requested_reviewers"), [{ reviewers: ["totosuki"] }]);
    assert.deepEqual(gone.deleted("/requested_reviewers"), []);
  });

  it("a ui-ux parent assigned to everyone asks one of them, and counts anyone's approval", async () => {
    const parents = [assignedTo("4rna-y", "totosuki", "yu1sh")];
    const gh = uiux({ parents });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    const [asked] = gh.posted("/requested_reviewers") as { reviewers: string[] }[];
    assert.equal(asked?.reviewers.length, 1);
    assert.ok(["4rna-y", "totosuki", "yu1sh"].includes(asked.reviewers[0]), asked.reviewers[0]);
    assert.equal((gh.posted("/statuses/") as { description: string }[])[0].description, "review:ui-ux：Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）");
    assert.match(bodyOf(gh), /Assign された人を除くと Org の人が残らないので、誰の Approve も数えます/);
    const g = uiux({ parents, reviews: [review("totosuki")] });
    assert.equal((await run("pull_request_review", reviewed, g.route)).code, 0);
    assert.equal((g.posted("/statuses/") as { state: string }[])[0].state, "success");
  });

  it("a ui-ux pull request from before #887 that asked two keeps one of them and takes back the other's request", async () => {
    const gh = uiux({ pull: { draft: false, requested_reviewers: [{ login: "totosuki" }, { login: "yu1sh" }] } });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    const reviewer = parsePairState(bodyOf(gh))?.reviewer ?? "";
    assert.ok(["totosuki", "yu1sh"].includes(reviewer), reviewer);
    assert.deepEqual(gh.deleted("/requested_reviewers"), [{ reviewers: [reviewer === "totosuki" ? "yu1sh" : "totosuki"] }]);
    assert.deepEqual(gh.posted("/requested_reviewers"), [], "asked already");
  });

  it("a ui-ux pull request not all on main again keeps the one chosen in the body, and approves nothing", async () => {
    const gh = uiux({
      parents: [{ ...issue(73, ["bump:patch", "ui-ux"], 2), user: { login: "4rna-y", type: "User" } }],
      subs: [hubSub("CLOSED"), { ...hubSub("OPEN"), number: 7, title: "hub 2" }],
      pull: { draft: false, requested_reviewers: [], body: `old body\n<!-- gasho-epic-two-approvals {"head":"${NEW}","approved":true,"by":["yu1sh"],"reviewer":"yu1sh"} -->` },
    });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.deepEqual(parsePairState(bodyOf(gh)), { head: NEW, approved: false, by: [], reviewer: "yu1sh" });
    assert.deepEqual(gh.posted("/requested_reviewers"), []);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending");
  });

  // #711: review:two-approvals becomes review:ui-ux. The bot renames the label when Gasho.Epic has no review:ui-ux yet, so
  // every pull request with it changes at once, and takes the old name off a pull request it reads with it.
  const OLD_PAIR = { name: "review:two-approvals" };
  const NEW_PAIR = { name: "review:ui-ux" };
  const LANE_LABELS = ["review:auto", "review:human"];
  const pairLabels = (gh: ReturnType<typeof fake>) => ({
    renamed: gh.asked().filter((w) => w.method === "PATCH" && w.path.startsWith(`${EPIC}/labels/`)),
    made: (gh.posted(`${EPIC}/labels`) as { name: string }[]).map((l) => l.name),
    put: gh.posted("/issues/9/labels"),
    off: gh.asked().filter((w) => w.method === "DELETE").map((w) => w.path),
  });

  it("renames review:two-approvals to review:ui-ux when only the old one is there, and moves the pull request onto it", async () => {
    const gh = uiux({ repoLabels: [...LANE_LABELS, OLD_PAIR.name], pull: { draft: false, labels: [OLD_PAIR], requested_reviewers: [] } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const l = pairLabels(gh);
    assert.deepEqual(l.renamed, [
      {
        method: "PATCH",
        path: `${EPIC}/labels/review%3Atwo-approvals`,
        body: { new_name: "review:ui-ux", color: "5319e7", description: "Epic の PR：Assign の人（無ければ起票者）以外の Org の人 1 人の Approve で受け入れる（#619・#711・#887）" },
      },
    ]);
    assert.deepEqual(l.made, [], "renamed, not made");
    assert.deepEqual(l.put, [{ labels: ["review:ui-ux"] }]);
    assert.deepEqual(l.off, [`${EPIC}/issues/9/labels/review%3Atwo-approvals`], "the old name does not stay");
    assert.match(r.stdout, /renamed the label review:two-approvals to review:ui-ux/);
    assert.match((gh.posted("/statuses/")[0] as { description: string }).description, /^review:ui-ux：/);
  });

  it("renames nothing when review:ui-ux is there, with the old one or not, and takes the old one off the pull request", async () => {
    for (const repoLabels of [[...LANE_LABELS, NEW_PAIR.name], [...LANE_LABELS, NEW_PAIR.name, OLD_PAIR.name]]) {
      const gh = uiux({ repoLabels, pull: { draft: false, labels: [NEW_PAIR, OLD_PAIR], requested_reviewers: [] } });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      const l = pairLabels(gh);
      assert.deepEqual([l.renamed, l.made, l.put], [[], [], []], JSON.stringify(repoLabels));
      assert.deepEqual(l.off, [`${EPIC}/issues/9/labels/review%3Atwo-approvals`]);
    }
    const settled = uiux({ repoLabels: [...LANE_LABELS, NEW_PAIR.name, OLD_PAIR.name], pull: { draft: false, labels: [NEW_PAIR], requested_reviewers: [] } });
    assert.equal((await run("workflow_run", ciDone, settled.route)).code, 0);
    assert.deepEqual(Object.values(pairLabels(settled)), [[], [], [], []], "a pull request with review:ui-ux only is left as it is");
  });

  it("makes review:ui-ux when neither is there, or when the old one went before the rename", async () => {
    for (const o of [{ repoLabels: LANE_LABELS }, { repoLabels: [...LANE_LABELS, OLD_PAIR.name], rename: { status: 404, body: { message: "Not Found" } } }]) {
      const gh = uiux({ ...o, pull: { draft: false, labels: [], requested_reviewers: [] } });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      const l = pairLabels(gh);
      assert.deepEqual(l.made, ["review:ui-ux"], JSON.stringify(o));
      assert.deepEqual(l.put, [{ labels: ["review:ui-ux"] }]);
    }
  });

  it("goes on when another run made review:ui-ux before the rename, and fails when the App may not rename", async () => {
    let made = false;
    const raced = uiux({ repoLabels: [...LANE_LABELS, OLD_PAIR.name], pull: { draft: false, labels: [OLD_PAIR], requested_reviewers: [] } });
    const route: Route = (req, path, body) => {
      if (path === `${EPIC}/labels/review%3Atwo-approvals` && req.method === "PATCH") {
        made = true;
        return { status: 422, body: { message: "Validation Failed" } };
      }
      if (path === `${EPIC}/labels/review%3Aui-ux` && made) return { body: { name: "review:ui-ux" } };
      return raced.route(req, path, body);
    };
    const r = await run("workflow_run", ciDone, route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(pairLabels(raced).made, []);
    assert.deepEqual(pairLabels(raced).put, [{ labels: ["review:ui-ux"] }]);

    const refused = uiux({ repoLabels: [...LANE_LABELS, OLD_PAIR.name], rename: { status: 403, body: { message: "Resource not accessible by integration" } }, pull: { draft: false, labels: [OLD_PAIR], requested_reviewers: [] } });
    const f = await run("workflow_run", ciDone, refused.route);
    assert.notEqual(f.code, 0, "fails as a failure to make the label does");
    assert.deepEqual(pairLabels(refused).made, [], "does not make a second label next to the old one");
  });

  // #677: for now, a `ui-ux` parent whose sub-issues are all in Gasho.GPUI goes on by its bump:*. Skipped once Gasho.GPUI
  // is off the list: the tests of the approvals above and below then cover it.
  const left = { skip: !PAIR_EXEMPT_REPOS.includes("Gasho.GPUI") };
  const gpuiSub = (state: "OPEN" | "CLOSED" = "CLOSED") => ({ ...hubSub(state), repository: { name: "Gasho.GPUI", defaultBranchRef: { name: "main" } } });
  const PAIR = NEW_PAIR;
  const OLD_BODY = `<!-- gasho-epic-two-approvals {"head":"${NEW}","approved":false,"by":[]} -->`;
  const gpuiParent = (bump: string, subs = 1, uiux = true) => [{ ...issue(73, uiux ? [bump, "ui-ux"] : [bump], subs), user: { login: "4rna-y", type: "User" } }];

  it("a ui-ux pull request of Gasho.GPUI only moves from the approvals to bump:patch: the label (old names too) and the old state go", left, async () => {
    const gh = uiux({ parents: gpuiParent("bump:patch"), subs: [gpuiSub()], pull: { draft: false, labels: [PAIR, OLD_PAIR], body: OLD_BODY, requested_reviewers: [{ login: "totosuki" }] } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.asked().filter((w) => w.method === "DELETE").map((w) => w.path), [`${EPIC}/issues/9/labels/review%3Aui-ux`, `${EPIC}/issues/9/labels/review%3Atwo-approvals`]);
    assert.deepEqual(gh.posted("/issues/9/labels"), []);
    assert.deepEqual(gh.posted("/requested_reviewers"), []);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /`ui-ux` がありますが、sub-issue がすべて Gasho\.GPUI にあるので/);
    assert.match(body, /`bump:patch` なので/);
    assert.doesNotMatch(body, /gasho-epic-two-approvals|## レビュー（UI/);
    assert.equal(r.output, "reviews=[]\napproved=[]\n");
  });

  it("a ui-ux pull request of Gasho.GPUI only is routed on bump:minor, and loses review:ui-ux and its old name", left, async () => {
    const gh = uiux({ parents: gpuiParent("bump:minor"), subs: [gpuiSub()], pull: { draft: false, labels: [PAIR, OLD_PAIR], body: OLD_BODY } });
    const r = await run("workflow_run", ciDone, gh.route, { EPIC_AUTO_REVIEW: "on" });
    assert.equal(r.code, 0, r.stderr);
    const [{ labels }] = gh.posted("/issues/9/labels") as { labels: string[] }[];
    assert.match(labels[0], /^review:(auto|human)$/);
    assert.equal(gh.asked().filter((w) => w.method === "DELETE" && w.path.endsWith("/review%3Atwo-approvals")).length, 1);
    assert.equal(gh.asked().filter((w) => w.method === "DELETE" && w.path.endsWith("/review%3Aui-ux")).length, 1);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /## レビューの振り分け/);
    assert.match(body, /`ui-ux` がありますが/);
    assert.doesNotMatch(body, /gasho-epic-two-approvals/);
    assert.match((gh.posted("/statuses/") as { description: string }[])[0].description, /^review:(auto|human)：/);
  });

  it("a ui-ux pull request keeps the approvals with a sub-issue elsewhere (not planned too), or one that was not read", async () => {
    const dropped = { ...hubSub("CLOSED"), number: 7, stateReason: "NOT_PLANNED" };
    for (const [subs, total] of [[[gpuiSub(), hubSub("CLOSED")], 2], [[gpuiSub(), dropped], 2], [[gpuiSub()], 2]] as const) {
      const gh = uiux({ parents: gpuiParent("bump:patch", total), subs: [...subs], pull: { draft: false, labels: [PAIR] } });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.equal(gh.deleted("/issues/9/labels/").length, 0);
      const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
      assert.equal(status.state, "pending");
      assert.match(status.description, /^review:ui-ux：/);
      assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0].body, /一時的/);
    }
  });

  it("a ui-ux parent with no sub-issue yet says it waits for the approvals", async () => {
    const gh = uiux({ parents: [{ ...gpuiParent("bump:patch", 0)[0], body: "### 変更の大きさ\n\npatch（直す・整える。版の z を上げる）\n" }], subs: [], pull: { draft: true } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /`ui-ux` があるので、`bump:\*` によらず/);
  });

  it("a bump:patch pull request loses review:ui-ux (or its old name) when ui-ux is taken off its parent", async () => {
    for (const label of [PAIR, OLD_PAIR]) {
      const gh = uiux({ parents: gpuiParent("bump:patch", 1, false), pull: { draft: false, labels: [label], body: OLD_BODY } });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(gh.asked().filter((w) => w.method === "DELETE").map((w) => w.path), [`${EPIC}/issues/9/labels/${encodeURIComponent(label.name)}`]);
    }
    const gh = uiux({ parents: gpuiParent("bump:patch", 1, false), pull: { draft: false, labels: [PAIR], body: OLD_BODY } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(gh.deleted("/issues/9/labels/").length, 1);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0].body, /gasho-epic-two-approvals|一時的/);
  });

  // #811: the screenshots of a `ui-ux` parent's sub PRs on main. Gasho.Hub#6 merged at 2026-12-08T00:00:00Z.
  const RULE = "2026-12-01T00:00:00Z";
  const IMAGE = '画面を変えた。\n\n<img width="600" alt="設定" src="https://github.com/user-attachments/assets/abc" />\n';
  const shotsQueries = (gh: ReturnType<typeof fake>) => gh.queries.filter((q) => q.includes("number title body")).length;
  const shotsLooked = (r: { asked: string[] }) => r.asked.some((x) => x.includes("path=scripts%2Fepic%2Fshots.ts"));

  it("a ui-ux pull request does not pass while a sub PR has neither an image nor 画面の変更：なし, and names it in the body", async () => {
    for (const body of ["本文だけ", "`![例](https://example.com/a.png)` と書く", null]) {
      const gh = uiux({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": body }, reviews: [review("totosuki")] });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
      assert.deepEqual([status.state, status.description], ["failure", "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.Hub#6"]);
      assert.equal(shotsQueries(gh), 1);
      const [{ body: pr }] = gh.patched("/pulls/9") as { body: string }[];
      assert.match(pr, /## スクリーンショット\n/);
      assert.match(pr, /### 4rtofl\/Gasho\.Hub#6(：sub 6)?\n\n\*\*画像も `画面の変更：なし` もありません。\*\* 4rtofl\/Gasho\.Hub#6 の本文に/);
      assert.match(pr, /スクリーンショットも `画面の変更：なし` の行も無いと、ほかの条件がそろっても `epic-acceptance` は通りません/);
      assert.match(pr, /<!-- gasho-epic-shots \{"head":"f{40}","key":"[0-9a-f]{16}","pulls":\[\{"repo":"Gasho\.Hub","number":6,.*"count":0,"none":false,"images":\[\]\}\]\} -->/);
      // the approval still counts for the staging stage: only the merge waits
      assert.equal(r.output, 'reviews=[]\napproved=[{"pr":9,"parent":73,"head":"' + NEW + '","by":["totosuki"]}]\n');
    }
  });

  it("a ui-ux pull request goes on as before once the sub PR has an image or 画面の変更：なし, and shows the images", async () => {
    for (const [body, shown] of [[IMAGE, /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n<img src="https:\/\/github\.com\/user-attachments\/assets\/abc" alt="設定" width="600">\n/], ["- **画面の変更**：なし", /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n画面の変更：なし\n/]] as const) {
      const waiting = uiux({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": body } });
      const w = await run("workflow_run", ciDone, waiting.route);
      assert.equal(w.code, 0, w.stderr);
      assert.deepEqual((waiting.posted("/statuses/") as { state: string }[]).map((s) => s.state), ["pending"], "waits for the approval as before");
      assert.match((waiting.patched("/pulls/9") as { body: string }[])[0].body, shown);
      const approved = uiux({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": body }, reviews: [review("totosuki")] });
      const a = await run("workflow_run", ciDone, approved.route);
      assert.equal(a.code, 0, a.stderr);
      assert.deepEqual((approved.posted("/statuses/") as { state: string; description: string }[]).map((s) => [s.state, s.description]), [["success", "review:ui-ux：@totosuki が Approve した"]]);
    }
  });

  it("reads the sub PRs again every run while one has neither, and only when the head changes once all have", async () => {
    const first = uiux({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": "本文だけ" } });
    await run("workflow_run", ciDone, first.route);
    const missing = (first.patched("/pulls/9") as { body: string }[])[0].body;
    // the sub PR's body was fixed after the merge: the next run reads it again with the same head, and lets it go
    const fixed = uiux({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": IMAGE }, pull: { draft: false, requested_reviewers: [], body: missing }, reviews: [review("totosuki")] });
    const f = await run("workflow_run", ciDone, fixed.route);
    assert.equal(f.code, 0, f.stderr);
    assert.equal(shotsQueries(fixed), 1);
    assert.equal((fixed.posted("/statuses/") as { state: string }[])[0].state, "success");
    const settled = (fixed.patched("/pulls/9") as { body: string }[])[0].body;
    // all have: with the same head, nothing is read, and what was read stays in the body
    const again = uiux({ shotsSince: RULE, subBodies: {}, pull: { draft: false, requested_reviewers: [], body: settled }, reviews: [review("totosuki")] });
    const g = await run("workflow_run", ciDone, again.route);
    assert.equal(g.code, 0, g.stderr);
    assert.equal(shotsQueries(again), 0);
    assert.equal((again.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.equal((again.patched("/pulls/9") as { body: string }[])[0]?.body ?? settled, settled, "the body stays as it is");
    // a new head: read again
    const moved = uiux({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": IMAGE }, pull: { draft: false, requested_reviewers: [], body: settled.replace(`gasho-epic-shots {"head":"${NEW}"`, `gasho-epic-shots {"head":"${OLD}"`) } });
    await run("workflow_run", ciDone, moved.route);
    assert.equal(shotsQueries(moved), 1);
  });

  it("does not count a sub PR merged before the rule came into main, and says so", async () => {
    const gh = uiux({ shotsSince: "2026-12-09T00:00:00Z", subBodies: {}, reviews: [review("totosuki")] });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(shotsQueries(gh), 0);
    assert.deepEqual((gh.posted("/statuses/") as { state: string; description: string }[]).map((s) => [s.state, s.description]), [["success", "review:ui-ux：@totosuki が Approve した"]]);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /main に入った sub PR は、まだありません。/);
    assert.match(body, /この決まりが main に入る前に main に入ったので、数えない sub PR：4rtofl\/Gasho\.Hub#6/);
  });

  it("looks at no screenshots while the rule is not on main, nor for a parent without ui-ux", async () => {
    const notYet = uiux({ subBodies: { "Gasho.Hub#6": "本文だけ" }, reviews: [review("totosuki")] });
    const n = await run("workflow_run", ciDone, notYet.route);
    assert.equal(n.code, 0, n.stderr);
    assert.ok(shotsLooked(n), "asks when the rule came in");
    assert.equal(shotsQueries(notYet), 0);
    assert.equal((notYet.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.doesNotMatch((notYet.patched("/pulls/9") as { body: string }[])[0].body, /## スクリーンショット|gasho-epic-shots/);
    const plain = uiux({ parents: gpuiParent("bump:patch", 1, false), subs: [hubSub("CLOSED")], shotsSince: RULE, subBodies: { "Gasho.Hub#6": "本文だけ" } });
    const p = await run("workflow_run", ciDone, plain.route);
    assert.equal(p.code, 0, p.stderr);
    assert.ok(!shotsLooked(p), "no request for it");
    assert.equal(shotsQueries(plain), 0);
    assert.equal((plain.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.doesNotMatch((plain.patched("/pulls/9") as { body: string }[])[0].body, /## スクリーンショット|gasho-epic-shots|画面の変更/);
  });

  it("a ui-ux pull request of Gasho.GPUI only looks at the screenshots too", left, async () => {
    for (const [body, state] of [["本文だけ", "failure"], [IMAGE, "success"]] as const) {
      const gh = uiux({ parents: gpuiParent("bump:patch"), subs: [gpuiSub()], shotsSince: RULE, subBodies: { "Gasho.GPUI#6": body } });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, state);
      const [{ body: pr }] = gh.patched("/pulls/9") as { body: string }[];
      assert.match(pr, /### 4rtofl\/Gasho\.GPUI#6/);
      assert.match(pr, /`ui-ux` がありますが、sub-issue がすべて Gasho\.GPUI にあるので/);
    }
  });

  // #1105, #1107: the conditions of completion and their tests in every sub PR's body, for every parent. Gasho.Hub#6
  // closed Gasho.Hub#5, and was opened at 2026-12-07T00:00:00Z.
  const TESTS_RULE = "2026-12-01T00:00:00Z";
  const SUB_ISSUE = "## やること\n\n- a\n\n## 完了の条件\n\n1. 〜すると、〜になる\n";
  const MAPPED = "直した。\n\n## 完了の条件と試験\n\n1. 〜すると、〜になる\n   試験：`scripts/epic/x.test.ts` の `does it`\n";
  const plainPatch = (o: Partial<Parameters<typeof fake>[0]> = {}) =>
    fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [] }, testsSince: TESTS_RULE, issueBodies: { "Gasho.Hub#5": SUB_ISSUE }, ...o });
  const testsQueries = (gh: ReturnType<typeof fake>) => gh.queries.filter((q) => q.includes("number title createdAt body")).length;
  const statusOf = (gh: ReturnType<typeof fake>) => (gh.posted("/statuses/") as { state: string; description: string }[]).map((s) => [s.state, s.description]);

  it("a pull request without ui-ux does not pass while a sub PR has no 完了の条件と試験, and names it in the body (#1107)", async () => {
    const gh = plainPatch({ subBodies: { "Gasho.Hub#6": "本文だけ" } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(statusOf(gh), [["failure", "完了の条件と試験の足りない sub PR がある：Gasho.Hub#6"]]);
    assert.equal(testsQueries(gh), 1);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /\n## 完了の条件と試験\n/);
    assert.match(body, /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n\*\*`## 完了の条件と試験` の節がありません。\*\*/);
    assert.match(body, /<!-- gasho-epic-tests \{"head":"f{40}","key":"[0-9a-f]{16}","pulls":\[\{"repo":"Gasho\.Hub","number":6,/);
    assert.match(body, /完了の条件と試験の対応が足りない sub PR があると、ほかの条件がそろっても `epic-acceptance` は通りません/);
  });

  it("shows both numbers for a sub PR whose items do not match, and the items with neither line (#1107)", async () => {
    const two = "## 完了の条件と試験\n\n1. 〜すると、〜になる\n2. 余分\n   試験：t\n";
    const gh = plainPatch({ subBodies: { "Gasho.Hub#6": two } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(statusOf(gh)[0]![0], "failure");
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /\*\*項目の数が合いません。\*\* この sub PR の項目：2、閉じる sub-issue（4rtofl\/Gasho\.Hub#5）の完了の条件：1/);
    assert.match(body, /\*\*`試験：` も `試験にしない：` も無い項目があります：1\*\*/);
  });

  it("lets go once the sub PR's body is fixed, lists the conditions and tests, and reads only when the head changes then (#1107)", async () => {
    const first = plainPatch({ subBodies: { "Gasho.Hub#6": "本文だけ" } });
    await run("workflow_run", ciDone, first.route);
    const missing = (first.patched("/pulls/9") as { body: string }[])[0]!.body;
    const fixed = plainPatch({ subBodies: { "Gasho.Hub#6": MAPPED }, pull: { draft: false, requested_reviewers: [], body: missing } });
    const f = await run("workflow_run", ciDone, fixed.route);
    assert.equal(f.code, 0, f.stderr);
    assert.equal(testsQueries(fixed), 1, "read again with the same head");
    assert.deepEqual(statusOf(fixed), [["success", "すべての sub-issue が main に入った（1/1）"]]);
    const settled = (fixed.patched("/pulls/9") as { body: string }[])[0]!.body;
    assert.match(settled, /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n1\. 〜すると、〜になる\n   試験：`scripts\/epic\/x\.test\.ts` の `does it`\n/);
    const again = plainPatch({ subBodies: {}, pull: { draft: false, requested_reviewers: [], body: settled } });
    const g = await run("workflow_run", ciDone, again.route);
    assert.equal(g.code, 0, g.stderr);
    assert.equal(testsQueries(again), 0);
    assert.equal(statusOf(again)[0]![0], "success");
    const moved = plainPatch({ subBodies: { "Gasho.Hub#6": MAPPED }, pull: { draft: false, requested_reviewers: [], body: settled.replace(`gasho-epic-tests {"head":"${NEW}"`, `gasho-epic-tests {"head":"${OLD}"`) } });
    await run("workflow_run", ciDone, moved.route);
    assert.equal(testsQueries(moved), 1);
  });

  it("a ui-ux pull request keeps its approval and screenshots as they are, and waits for the tests too (#1107)", async () => {
    const both = `${IMAGE}\n${MAPPED}`;
    const lacking = uiux({ shotsSince: RULE, testsSince: TESTS_RULE, issueBodies: { "Gasho.Hub#5": SUB_ISSUE }, subBodies: { "Gasho.Hub#6": IMAGE }, reviews: [review("totosuki")] });
    const l = await run("workflow_run", ciDone, lacking.route);
    assert.equal(l.code, 0, l.stderr);
    assert.deepEqual(statusOf(lacking), [["failure", "完了の条件と試験の足りない sub PR がある：Gasho.Hub#6"]]);
    const fixed = uiux({ shotsSince: RULE, testsSince: TESTS_RULE, issueBodies: { "Gasho.Hub#5": SUB_ISSUE }, subBodies: { "Gasho.Hub#6": both }, reviews: [review("totosuki")] });
    const f = await run("workflow_run", ciDone, fixed.route);
    assert.equal(f.code, 0, f.stderr);
    assert.deepEqual(statusOf(fixed), [["success", "review:ui-ux：@totosuki が Approve した"]]);
    const waiting = uiux({ shotsSince: RULE, testsSince: TESTS_RULE, issueBodies: { "Gasho.Hub#5": SUB_ISSUE }, subBodies: { "Gasho.Hub#6": both } });
    await run("workflow_run", ciDone, waiting.route);
    assert.deepEqual(statusOf(waiting).map((s) => s[0]), ["pending"], "still waits for the approval");
    const noShots = uiux({ shotsSince: RULE, testsSince: TESTS_RULE, issueBodies: { "Gasho.Hub#5": SUB_ISSUE }, subBodies: { "Gasho.Hub#6": MAPPED }, reviews: [review("totosuki")] });
    await run("workflow_run", ciDone, noShots.route);
    assert.deepEqual(statusOf(noShots), [["failure", "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.Hub#6"]]);
  });

  it("does not count a sub PR opened before the rule came into main, and says so (#1107)", async () => {
    const gh = plainPatch({ testsSince: "2026-12-09T00:00:00Z", subBodies: { "Gasho.Hub#6": "本文だけ" } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(statusOf(gh)[0]![0], "success");
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /この決まりが main に入る前に開いたので、数えない sub PR：4rtofl\/Gasho\.Hub#6/);
  });

  it("looks at no tests while the rule is not on main (#1107)", async () => {
    const gh = plainPatch({ testsSince: undefined, subBodies: { "Gasho.Hub#6": "本文だけ" } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.asked.some((x) => x.includes("path=scripts%2Fepic%2Ftests-map.ts")), "asks when the rule came in");
    assert.equal(testsQueries(gh), 0);
    assert.equal(statusOf(gh)[0]![0], "success");
    assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0]!.body, /## 完了の条件と試験|gasho-epic-tests/);
  });

  // #894, #897: a parent that waits for an approval points at its sub PRs before they are on main, and its sub PRs go
  // into main once it is approved.
  const H = "4".repeat(40);
  const H2 = "5".repeat(40);
  const openPull = (number: number, head: string, o: { base?: string; headRef?: string; draft?: boolean } = {}) => ({
    number,
    state: "OPEN",
    isDraft: o.draft ?? false,
    headRefOid: head,
    headRefName: o.headRef ?? `feat/${number}`,
    baseRefName: o.base ?? "main",
    repository: { name: "Gasho.Hub" },
  });
  /** An open sub-issue of Gasho.Hub with the open pull requests that close it. */
  const hubOpen = (prs: ReturnType<typeof openPull>[], number = 5) => ({ ...hubSub("OPEN"), number, closedByPullRequestsReferences: { nodes: prs } });
  /** The heads query's answer: each sub PR's checks (`ci`), epic-approved and Chusai's comment. */
  const heads = (prs: { number: number; head: string; ci?: string; approved?: { state: string; description: string }; chusai?: boolean }[]) => ({
    r0: Object.fromEntries(
      prs.map((p) => [
        `p${p.number}`,
        {
          headRefOid: p.head,
          commits: {
            nodes: [
              {
                commit: {
                  oid: p.head,
                  statusCheckRollup: {
                    contexts: {
                      nodes: [
                        { __typename: "CheckRun", name: "ci", status: p.ci === "PENDING" ? "IN_PROGRESS" : "COMPLETED", conclusion: p.ci === "PENDING" ? null : (p.ci ?? "SUCCESS") },
                        ...(p.approved ? [{ __typename: "StatusContext", context: "epic-approved", state: p.approved.state, description: p.approved.description }] : []),
                      ],
                    },
                  },
                },
              },
            ],
          },
          comments: { nodes: p.chusai ? [{ author: { login: "chusai[bot]" }, body: `<!-- chusai state=needs-human head=${p.head} main=${"c".repeat(40)} -->` }] : [] },
        },
      ]),
    ),
  });
  const pre = (o: Partial<Parameters<typeof fake>[0]> = {}, pulls = [openPull(6, H)], ci = "SUCCESS") =>
    uiux({ subs: [hubOpen(pulls)], pull: { draft: true, requested_reviewers: [] }, premerge: { heads: heads(pulls.map((p) => ({ number: p.number, head: p.headRefOid, ci }))) }, ...o });
  const hubStatuses = (gh: ReturnType<typeof fake>) => gh.asked().filter((w) => w.method === "POST" && w.path.startsWith("/repos/4rtofl/Gasho.Hub/statuses/"));
  const epicStatus = (gh: ReturnType<typeof fake>) => {
    const [s] = gh.posted(`${EPIC}/statuses/${NEW}`) as { state: string; description: string }[];
    return { state: s.state, description: s.description };
  };

  it("a parent that waits for an approval points at its ready sub PR's head, marks the pull request ready and asks for the review, and does not pass", async () => {
    const gh = pre();
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [tree] = gh.posted(`${EPIC}/git/trees`) as { tree: { path: string; sha: string }[] }[];
    assert.deepEqual(tree.tree, [{ path: "Gasho.Hub", mode: "160000", type: "commit", sha: H }]);
    const [commit] = gh.posted(`${EPIC}/git/commits`) as { message: string }[];
    assert.match(commit.message, /承認を待つあいだ、submodule をマージ前の sub PR の head に向ける[\s\S]*Gasho\.Hub: aaaaaaa → 4444444（マージ前の 4rtofl\/Gasho\.Hub#6）/);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /承認の要る Epic なので、sub PR は、この PR の承認まで各リポジトリの main に入りません/);
    assert.match(body, /- \[ \] 4rtofl\/Gasho\.Hub#5：hub（マージ前の 4rtofl\/Gasho\.Hub#6。必須のチェックが通った）/);
    assert.match(body, /<!-- gasho-epic-diffs /);
    assert.ok(gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")), "out of draft once the sub PRs are ready");
    const [asked] = gh.posted("/requested_reviewers") as { reviewers: string[] }[];
    assert.equal(asked?.reviewers.length, 1, "one of them (#887)");
    assert.ok(["totosuki", "yu1sh"].includes(asked.reviewers[0]), asked.reviewers[0]);
    const status = epicStatus(gh);
    assert.equal(status.state, "pending");
    assert.match(status.description, /review:ui-ux/);
    assert.deepEqual(hubStatuses(gh), [], "not approved: the sub PR is left alone");
  });

  it("stays a draft while a sub PR's required checks have not passed, and says which", async () => {
    const gh = pre({}, [openPull(6, H)], "PENDING");
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    assert.deepEqual(gh.posted("/requested_reviewers"), []);
    assert.match((gh.patched("/pulls/9")[0] as { body: string }).body, /4rtofl\/Gasho\.Hub#5：hub（4rtofl\/Gasho\.Hub#6：必須のチェックを待つ：ci）/);
    assert.match(epicStatus(gh).description, /そろった sub-issue：0\/1/);
  });

  it("assigns the pull request to the assignees of the open sub PRs it points at, but not of a draft (#1029)", async () => {
    const gh = pre({ assignees: { "Gasho.Hub#6": ["totosuki"] } });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.deepEqual(gh.posted(`${EPIC}/issues/9/assignees`), [{ assignees: ["totosuki"] }]);
    const draft = pre({ assignees: { "Gasho.Hub#6": ["totosuki"] } }, [openPull(6, H, { draft: true })]);
    assert.equal((await run("workflow_run", ciDone, draft.route)).code, 0);
    assert.deepEqual(draft.posted("/assignees"), []);
    assert.ok(!draft.queries.some((q) => q.includes("SubPullAssignees")));
  });

  it("two sub PRs of one repository on main wait to be stacked; stacked, it points at the top one", async () => {
    const two = pre({ subs: [hubOpen([openPull(6, H)]), hubOpen([openPull(7, H2)], 15)], premerge: { heads: heads([{ number: 6, head: H }, { number: 7, head: H2 }]) } });
    assert.equal((await run("workflow_run", ciDone, two.route)).code, 0);
    assert.match((two.patched("/pulls/9")[0] as { body: string }).body, /#6・#7 の base がどれも main。積んでください/);
    assert.ok(!two.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    const stacked = pre({ subs: [hubOpen([openPull(6, H)]), hubOpen([openPull(7, H2, { base: "feat/6" })], 15)], premerge: { heads: heads([{ number: 6, head: H }, { number: 7, head: H2 }]) } });
    assert.equal((await run("workflow_run", ciDone, stacked.route)).code, 0);
    assert.deepEqual((stacked.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), [H2]);
    assert.ok(stacked.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  // #954: GitHub links no Closes of a sub PR whose base is not main. The bot finds it from the pull requests that
  // mention the sub-issue, reading their bodies.
  const mentioning = (prs: ReturnType<typeof openPull>[], total = prs.length) => ({ totalCount: total, nodes: prs.map((p) => ({ source: { __typename: "PullRequest", ...p } })) });
  const stackedSubs = (mentions = mentioning([openPull(7, H2, { base: "feat/6" })])) => [hubOpen([openPull(6, H)]), { ...hubOpen([], 15), mentions }];
  const stackedHeads = heads([{ number: 6, head: H }, { number: 7, head: H2 }]);

  it("finds a stacked sub PR from the Closes in its body, points at it and looks at its checks (Mobile#80)", async () => {
    const gh = pre({ subs: stackedSubs(), premerge: { heads: stackedHeads }, mentionedBodies: { "Gasho.Hub#7": "出し直しです。\n\nCloses #15\n" } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), [H2]);
    const { body } = gh.patched("/pulls/9")[0] as { body: string };
    assert.match(body, /- \[ \] 4rtofl\/Gasho\.Hub#15：hub（マージ前の 4rtofl\/Gasho\.Hub#7。必須のチェックが通った）/);
    assert.ok(gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    assert.equal(gh.queries.filter((q) => q.includes("StackedBodies")).length, 1);
    assert.match(gh.queries.find((q) => q.includes("statusCheckRollup")) ?? "", /p7: pullRequest/, "the stacked sub PR's checks are read");
  });

  it("does not take a pull request that mentions a sub-issue without closing it, and waits on the stacked one's checks", async () => {
    const no = pre({ subs: stackedSubs(), premerge: { heads: stackedHeads }, mentionedBodies: { "Gasho.Hub#7": "#15 の続き。`Closes #15` は書かない" } });
    assert.equal((await run("workflow_run", ciDone, no.route)).code, 0);
    assert.deepEqual((no.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), [H]);
    assert.match((no.patched("/pulls/9")[0] as { body: string }).body, /4rtofl\/Gasho\.Hub#15：hub（sub PR がまだ無い）/);

    const red = pre({ subs: stackedSubs(), premerge: { heads: heads([{ number: 6, head: H }, { number: 7, head: H2, ci: "PENDING" }]) }, mentionedBodies: { "Gasho.Hub#7": "Closes #15" } });
    assert.equal((await run("workflow_run", ciDone, red.route)).code, 0);
    assert.match((red.patched("/pulls/9")[0] as { body: string }).body, /4rtofl\/Gasho\.Hub#15：hub（4rtofl\/Gasho\.Hub#7：必須のチェックを待つ：ci）/);
    assert.ok(!red.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  it("reads no bodies when no pull request GitHub did not link mentions a sub-issue, as for sub PRs on main", async () => {
    const gh = pre({ subs: [{ ...hubOpen([openPull(6, H)]), mentions: mentioning([openPull(6, H)]) }] });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.ok(!gh.queries.some((q) => q.includes("StackedBodies")));
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), [H]);
  });

  it("waits for a sub-issue mentioned more often than was read", async () => {
    const gh = pre({ subs: [{ ...hubOpen([openPull(6, H)]), mentions: mentioning([], 51) }] });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.match((gh.patched("/pulls/9")[0] as { body: string }).body, /4rtofl\/Gasho\.Hub#5 を参照する PR と Issue が多く、積んだ sub PR を読み切れない/);
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  it("waits while Chusai asks a person about a sub PR's head, and names it", async () => {
    const gh = pre({ premerge: { heads: heads([{ number: 6, head: H, chusai: true }]) } });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.match((gh.patched("/pulls/9")[0] as { body: string }).body, /4rtofl\/Gasho\.Hub#6 で Chusai が main の取り込みに人の判断を求めている/);
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  it("approved, it puts epic-approved on the sub PRs (plan shows it), and still does not pass while it points at them", async () => {
    const approved = { pull: { draft: false, requested_reviewers: [] }, reviews: [review("totosuki")] };
    const dry = pre(approved);
    const p = await run("workflow_run", ciDone, dry.route, {}, ["plan", "73"]);
    assert.equal(p.code, 0, p.stderr);
    assert.match(p.stdout, new RegExp(`would set epic-approved of 4rtofl/Gasho\\.Hub#6 at 4444444 to success`));
    assert.match(p.stdout, /would set epic-acceptance on fffffff: pending 承認済み。sub PR を main に入れるのを待つ（残り：4rtofl\/Gasho\.Hub#6）/);
    // Without the token for the sub PRs, nothing is written and the status says why
    const none = pre(approved);
    assert.equal((await run("workflow_run", ciDone, none.route)).code, 0);
    assert.deepEqual(hubStatuses(none), []);
    assert.deepEqual(epicStatus(none), { state: "pending", description: "承認済み。sub PR の `epic-approved` を書くトークン（SUB_PR_TOKEN）が無いので、bot は sub PR を main に入れられない" });
  });

  it("keeps in the body when it first saw it approved with what it holds, and the status it wrote, for the stage (#1049)", async () => {
    const approved = { pull: { draft: false, requested_reviewers: [] }, reviews: [review("totosuki")] };
    const gh = pre(approved);
    const before = Date.now();
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    const state = parseApprovedState(body);
    assert.ok(state, body);
    assert.equal(state.why, epicStatus(gh).description, "the description of epic-acceptance this run");
    assert.ok(Date.parse(state.at) >= before - 1000 && Date.parse(state.at) <= Date.now(), state.at);
    // The next run with the same content keeps the time
    const old = body.replace(state.at, "2026-12-18T03:49:00Z");
    const again = pre({ ...approved, pull: { ...approved.pull, body: old } });
    assert.equal((await run("workflow_run", ciDone, again.route)).code, 0);
    const kept = (again.patched("/pulls/9")[0] as { body: string } | undefined)?.body ?? old;
    assert.equal(parseApprovedState(kept)?.at, "2026-12-18T03:49:00Z");
    // Another content's time does not count
    const other = pre({ ...approved, pull: { ...approved.pull, body: old.replace(`"key":"${state.key}"`, '"key":"x"') } });
    assert.equal((await run("workflow_run", ciDone, other.route)).code, 0);
    assert.notEqual(parseApprovedState((other.patched("/pulls/9")[0] as { body: string }).body)?.at, "2026-12-18T03:49:00Z");
  });

  it("keeps no such line while it is not approved, or is held: the clock stops (#1049)", async () => {
    const line = approvedComment({ key: "k", at: "2026-12-18T03:49:00Z", why: "x" });
    for (const o of [
      { pull: { draft: false, requested_reviewers: [], body: line } },
      { pull: { draft: false, requested_reviewers: [], body: line }, reviews: [review("totosuki", "CHANGES_REQUESTED")] },
      { pull: { draft: false, requested_reviewers: [], body: line, labels: [{ name: "hold" }] }, reviews: [review("totosuki")] },
    ]) {
      const gh = pre(o);
      assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
      const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
      assert.equal(parseApprovedState(body), undefined, JSON.stringify(o));
    }
  });

  it("says in the body and the status what it waits for when the App may not write the sub PRs' epic-approved", async () => {
    const gh = pre({ pull: { draft: false, requested_reviewers: [] }, reviews: [review("totosuki")] });
    // The sub PR bot's first read with the Triage token (scripts/sub-pr/run.ts load) is refused
    const route: Route = (req, path, body) =>
      req.headers.authorization?.includes("triage") ? { status: 403, body: { message: "Resource not accessible by integration" } } : gh.route(req, path, body);
    const r = await run("workflow_run", ciDone, route, { SUB_PR_TOKEN: "triage" });
    assert.equal(r.code, 0, r.stderr);
    assert.match((gh.patched("/pulls/9")[0] as { body: string }).body, /\*\*承認済みですが、sub PR を main に入れられずに待っています\*\*：4rtofl\/Gasho\.Hub#6 の `epic-approved` を書けなかった（[\s\S]*403[\s\S]*Commit statuses の権限を確かめる/);
    assert.equal(epicStatus(gh).state, "pending");
    assert.match(epicStatus(gh).description, /^承認済み。4rtofl\/Gasho\.Hub#6 の `epic-approved` を書けなかった/);
  });

  it("puts a sub PR's epic-approved back to pending once the approval no longer stands", async () => {
    const gh = pre({
      pull: { draft: false, requested_reviewers: [] },
      reviews: [review("totosuki", "CHANGES_REQUESTED")],
      premerge: { heads: heads([{ number: 6, head: H, approved: { state: "SUCCESS", description: "Epic の PR #9 が承認された" } }]) },
    });
    const r = await run("workflow_run", ciDone, gh.route, { SUB_PR_TOKEN: "triage" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(
      hubStatuses(gh).map((w) => [w.path, w.body.state, w.body.context, w.body.description]),
      [[`/repos/4rtofl/Gasho.Hub/statuses/${H}`, "pending", "epic-approved", "Epic の PR #9 の承認を待つ"]],
    );
    assert.equal(epicStatus(gh).state, "pending");
  });

  it("counts the approval after Chusai takes main into the sub PR with no conflict, and not when the diff changed", async () => {
    // The first run, at H, wrote the key of the sub PR's diff for the head NEW; the approval was of NEW, which is OLD now
    const first = pre({ pull: { draft: false, requested_reviewers: [] } });
    assert.equal((await run("workflow_run", ciDone, first.route)).code, 0);
    const body = (first.patched("/pulls/9")[0] as { body: string }).body.replaceAll(NEW, OLD);
    const after = (files: unknown[]) =>
      pre({ pull: { draft: false, requested_reviewers: [], body }, reviews: [review("totosuki", "APPROVED", OLD)], files, premerge: { heads: heads([{ number: 6, head: H2 }]) } }, [openPull(6, H2)]);
    const same = after([{ ...SMALL[0], patch: "@@ -40,2 +40,3 @@ other context\n ctx\n+x" }]);
    const r = await run("workflow_run", ciDone, same.route, {}, ["plan", "73"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /承認済み。sub PR を main に入れるのを待つ/, "same lines added: the approval stands");
    assert.match(r.stdout, /would set epic-approved of 4rtofl\/Gasho\.Hub#6 at 5555555 to success/);
    const changed = after([{ ...SMALL[0], patch: "@@ -1 +1 @@\n+y" }]);
    const c = await run("workflow_run", ciDone, changed.route, {}, ["plan", "73"]);
    assert.equal(c.code, 0, c.stderr);
    assert.doesNotMatch(c.stdout, /承認済み/);
    assert.match(c.stdout, /would ask @totosuki @yu1sh for a review|would ask @yu1sh @totosuki for a review|would ask/);
  });

  it("once the sub PR is on main, it points at the merge commit, counts the approval of the same diff, and passes", async () => {
    const first = pre({ pull: { draft: false, requested_reviewers: [] } });
    assert.equal((await run("workflow_run", ciDone, first.route)).code, 0);
    const body = (first.patched("/pulls/9")[0] as { body: string }).body.replaceAll(NEW, OLD);
    const merged = uiux({ subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [], body }, reviews: [review("totosuki", "APPROVED", OLD)], premerge: {} });
    const r = await run("workflow_run", ciDone, merged.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((merged.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), ["1".repeat(40)]);
    assert.deepEqual(epicStatus(merged), { state: "success", description: "review:ui-ux：@totosuki が Approve した" });
    assert.ok(!merged.queries.some((q) => q.includes("statusCheckRollup")), "no open sub PR: no heads to read");
  });

  it("a bump:patch parent without ui-ux whose open sub PRs change nothing under .ael/ reads only their files, and points at main's commits only, as before", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubOpen([openPull(6, H)])], pull: { draft: true }, files: SMALL, premerge: { heads: heads([{ number: 6, head: H }]) } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.asked.some((a) => a.startsWith("GET /repos/4rtofl/Gasho.Hub/pulls/6/files")), "the open sub PR's files, for .ael/ (#1202)");
    assert.ok(!gh.queries.some((q) => q.includes("statusCheckRollup")));
    assert.ok(!gh.asked().some((w) => w.path.includes("/rules/")));
    assert.ok(!r.asked.some((a) => a.includes("/rules/")));
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`) as unknown[]).length, 0, "nothing to move");
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    assert.deepEqual(hubStatuses(gh), []);
  });

  // #1202: a bump:patch parent without ui-ux whose open sub PR changes .ael/ goes as a parent that waits for an approval
  const AEL = [...SMALL, { filename: ".ael/hub.k", status: "modified", additions: 2, deletions: 0, patch: "@@ -1 +1 @@\n+component Hub {" }];
  const patchAel = (o: Partial<Parameters<typeof fake>[0]> = {}, pulls = [openPull(6, H)]) =>
    fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubOpen(pulls)], pull: { draft: true, requested_reviewers: [] }, files: AEL, premerge: { heads: heads(pulls.map((p) => ({ number: p.number, head: p.headRefOid }))) }, ...o });

  it("a bump:patch parent whose open sub PR changes .ael/ points at its head, asks the code owners and does not pass (#1202)", async () => {
    const gh = patchAel();
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), [H]);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /`bump:patch` ですが、`\.ael\/` を変えた sub PR（4rtofl\/Gasho\.Hub#6）があるので、承認の要る Epic と同じに扱います/);
    assert.match(body, /H14 `\.ael\/` の設計の変更/);
    assert.doesNotMatch(body, /自動でマージします/);
    assert.ok(gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    const status = epicStatus(gh);
    assert.equal(status.state, "pending");
    assert.match(status.description, /4rna-y/);
    assert.deepEqual(hubStatuses(gh), [], "not approved: the sub PR is left pending");
  });

  it("approved by a code owner, it puts epic-approved success on the sub PR that changes .ael/, and passes once it is on main (#1202)", async () => {
    const approved = { pull: { draft: false, requested_reviewers: [] }, reviews: [review("4rna-y")] };
    const dry = patchAel(approved);
    const p = await run("workflow_run", ciDone, dry.route, {}, ["plan", "73"]);
    assert.equal(p.code, 0, p.stderr);
    assert.match(p.stdout, /would set epic-approved of 4rtofl\/Gasho\.Hub#6 at 4444444 to success/);
    assert.match(p.stdout, /would set epic-acceptance on fffffff: pending 承認済み。sub PR を main に入れるのを待つ（残り：4rtofl\/Gasho\.Hub#6）/);
    // The sub PR went into main: the Epic pull request points at the merge commit and passes, then merges
    const merged = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [] }, reviews: [review("4rna-y")], files: AEL, premerge: {} });
    const r = await run("workflow_run", ciDone, merged.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((merged.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), ["1".repeat(40)]);
    assert.equal(epicStatus(merged).state, "success");
    assert.ok(merged.mutations.some((m) => m.includes("enablePullRequestAutoMerge")));
  });

  it("leaves alone the success of a sub PR of the same parent that changes nothing under .ael/ (#1202)", async () => {
    const free = { state: "SUCCESS", description: "Epic の PR の承認は要らない" };
    const gh = patchAel(
      { subs: [hubOpen([openPull(6, H)]), hubOpen([openPull(7, H2, { base: "feat/6" })], 15)], premerge: { heads: heads([{ number: 6, head: H }, { number: 7, head: H2, approved: free }]) } },
    );
    const r = await run("workflow_run", ciDone, gh.route, { SUB_PR_TOKEN: "triage" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(hubStatuses(gh), [], "#7's success is the sub PR bot's, which it would only write again");
  });

  // ---- A draft whose pull request moves the same things stays on the commit of main it was built on (#1566, #1567) ----

  const HUB = "1".repeat(40);
  const moves = (from = OLD, to = HUB) => [{ path: "Gasho.Hub", repo: "Gasho.Hub", from, to, pr: 6 }];
  /** What the bot wrote for #73 moving Gasho.Hub, when main was at OLD_MAIN. */
  const built = { message: commitMessage(issue(73), moves()), parents: [OLD_MAIN], tree: OLD_MOVED };
  /** What the bot wrote for #73 when there was nothing to move, at OLD_MAIN: an empty commit. */
  const empty = { message: commitMessage(issue(73), []), parents: [OLD_MAIN], tree: OLD_TREE };
  const carriesNothing = { compare: { status: "ahead", total_commits: 1, commits: [{ sha: HUB }] }, commits: {} };
  /** #73 (bump:patch): Gasho.Hub#5 is on main and moves the submodule, and Gasho.Hub#7 is still open, so it stays a draft. */
  const half = (o: Partial<Parameters<typeof fake>[0]> = {}) =>
    fake({ parents: [issue(73, ["bump:patch"], 2)], subs: [hubSub("CLOSED"), { ...hubSub("OPEN"), number: 7, title: "later" }], pull: { draft: true }, carried: carriesNothing, head: built, ...o });
  /** main moved to MAIN: works out #73, the parent of the open pull request. */
  const mainMoved = (gh: ReturnType<typeof fake>) =>
    run("push", { after: MAIN }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [{ head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } }] };
      return gh.route(req, path, body);
    });
  const assertKept = (gh: ReturnType<typeof fake>, r: Awaited<ReturnType<typeof run>>) => {
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(gh.posted(`${EPIC}/git/commits`), [], "no new commit");
    assert.deepEqual(gh.patched("/git/refs/heads/epic/73"), [], "the head stays");
  };
  const assertRebuilt = (gh: ReturnType<typeof fake>, r: Awaited<ReturnType<typeof run>>, message = built.message, what = "one commit on main as it is now") => {
    assert.equal(r.code, 0, r.stderr);
    const commits = gh.posted(`${EPIC}/git/commits`) as { message: string; parents: string[] }[];
    assert.deepEqual(commits.map((c) => c.parents), [[MAIN]], what);
    assert.equal(commits[0].message, message);
    assert.deepEqual(gh.patched("/git/refs/heads/epic/73"), [{ sha: NEW, force: true }]);
  };

  it("keeps the head of a draft that moves the same things when main moves, whatever starts the run (#1567)", async () => {
    const pushed = half();
    assertKept(pushed, await mainMoved(pushed));
    const events: [string, unknown][] = [
      ["workflow_dispatch", { inputs: { issue: "" } }],
      ["workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: NEW } }],
      ["issues", { action: "labeled", issue: { ...issue(73, ["bump:patch"], 2), parent_issue_url: null } }],
    ];
    for (const [name, event] of events) {
      const gh = half();
      assertKept(gh, await run(name, event, gh.route));
    }
    // Nothing to move: an empty commit
    const none = half({ subs: [hubSub("OPEN")], carried: undefined, head: empty });
    assertKept(none, await mainMoved(none));
    // Held back: not marked ready, so it stays too
    const held = half({ subs: [hubSub("CLOSED")], pull: { draft: true, labels: [{ name: HOLD_LABEL }] } });
    assertKept(held, await mainMoved(held));
  });

  it("builds a draft again on main when what it moves changed: the submodule's from or to, or the series (#1567)", async () => {
    const from = half({ head: { ...built, message: commitMessage(issue(73), moves("2".repeat(40))) } });
    assertRebuilt(from, await mainMoved(from));
    const to = half({ head: { ...built, message: commitMessage(issue(73), moves(OLD, "2".repeat(40))) } });
    assertRebuilt(to, await mainMoved(to));
    const first = half({ head: empty });
    assertRebuilt(first, await mainMoved(first));
    // main's series went from 1.4 to 1.5 meanwhile: the pull request raises it to 1.6 now
    const series = (a: string, b: string) => commitMessage(issue(73), [], { from: a, to: b });
    const minor = (message: string) =>
      half({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("OPEN")], carried: undefined, seriesReleased: true, head: { message, parents: [OLD_MAIN], tree: OLD_MOVED } });
    const raised = minor(series("1.4", "1.5"));
    assertRebuilt(raised, await mainMoved(raised), series("1.5", "1.6"));
    const same = minor(series("1.5", "1.6"));
    assertKept(same, await mainMoved(same));
  });

  it("builds a draft again on main before it marks it ready (#1567)", async () => {
    const gh = half({ subs: [hubSub("CLOSED")] });
    const steps: string[] = [];
    const r = await run("workflow_dispatch", { inputs: { issue: "73" } }, (req, path, body) => {
      if (req.method === "PATCH" && path.endsWith("/git/refs/heads/epic/73")) steps.push("head");
      if (path === "/graphql" && body.includes("markPullRequestReadyForReview")) steps.push("ready");
      return gh.route(req, path, body);
    });
    assertRebuilt(gh, r);
    assert.deepEqual(steps, ["head", "ready"]);
  });

  it("builds a pull request out of draft again on main whenever main moves, as before (#1567)", async () => {
    for (const subs of [[hubSub("CLOSED")], [hubSub("CLOSED"), { ...hubSub("OPEN"), number: 7 }]]) {
      const gh = half({ subs, pull: { draft: false } });
      assertRebuilt(gh, await mainMoved(gh));
    }
  });

  it("builds a draft again when a person pushed to its branch (#1567)", async () => {
    const heads = {
      "a commit on top of the bot's": { message: "by hand", parents: ["2".repeat(40)], tree: "3".repeat(40) },
      "the bot's commit amended with its message": { ...built, tree: "3".repeat(40) },
      "the bot's commit on a commit that is not main's": { ...built, parents: ["2".repeat(40)] },
      "a merge of main with the bot's message": { ...built, parents: [OLD_MAIN, MAIN] },
      "an empty commit amended with its message": undefined,
    };
    for (const [what, head] of Object.entries(heads)) {
      const gh = head ? half({ head }) : half({ subs: [hubSub("OPEN")], carried: undefined, head: { ...empty, tree: "3".repeat(40) } });
      assertRebuilt(gh, await mainMoved(gh), head ? built.message : empty.message, what);
    }
  });

  it("writes the sub-issues that came and went in the body of a draft whose head it keeps, and its status (#1567)", async () => {
    const before = "- [ ] 4rtofl/Gasho.Hub#8：gone";
    const gh = half({ pull: { draft: true, body: `${MARKER}\n${before}` } });
    assertKept(gh, await mainMoved(gh));
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /- \[x\] 4rtofl\/Gasho\.Hub#5：hub/);
    assert.match(body, /- \[ \] 4rtofl\/Gasho\.Hub#7：later/);
    assert.ok(!body.includes(before));
    assert.deepEqual((gh.posted(`${EPIC}/statuses/${NEW}`) as { state: string }[]).map((s) => s.state), ["pending"]);
  });

  it("reads main's history once a run for all the drafts it keeps, and not when every head is on main as it is now (#1567)", async () => {
    const history = (r: { asked: string[] }) => r.asked.filter((a) => a.startsWith(`GET ${EPIC}/commits?sha=${MAIN}&per_page=100`)).length;
    const all = { inputs: { issue: "" } };
    // Three drafts, each with its own head on OLD_MAIN: epic/73 at 7373…, and so on
    const numbers = [73, 74, 75];
    const shaOf = (n: number) => String(n).repeat(20);
    const kept = fake({ parents: numbers.map((n) => issue(n, ["bump:patch"], 1)), subs: [hubSub("OPEN")], pull: { draft: true } });
    const r = await run("workflow_dispatch", all, (req, path, body) => {
      const n = numbers.find((n) => path.endsWith(`/epic/${n}`) || path.includes(shaOf(n)));
      if (n && path === `${EPIC}/git/ref/heads/epic/${n}`) return { body: { object: { sha: shaOf(n) } } };
      if (n && path === `${EPIC}/git/commits/${shaOf(n)}`) return { body: { sha: shaOf(n), tree: { sha: OLD_TREE }, parents: [{ sha: OLD_MAIN }], message: commitMessage(issue(n), []) } };
      return kept.route(req, path.replaceAll(n ? shaOf(n) : NEW, NEW), body);
    });
    assertKept(kept, r);
    assert.match(r.stdout, /parents: #73 #74 #75 \(all\)/);
    assert.equal(history(r), 1);
    const current = half({ head: { ...built, parents: [MAIN], tree: "0".repeat(40) } });
    const c = await run("workflow_dispatch", all, current.route);
    assertKept(current, c);
    assert.equal(history(c), 0);
  });

  it("stops at the rate limit without failing, and logs the parents it did not get to", async () => {
    const r = await run("workflow_dispatch", { inputs: {} }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: [issue(73, ["bump:patch"], 1), issue(74, ["bump:patch"], 1)] };
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [] };
      if (path === `${EPIC}/issues/73`) return rateLimited;
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /::warning::API の上限に当たったので、作り直しを止めた。終えなかった親：#73 #74。/);
    assert.match(r.summary, /終えなかった親：#73 #74。/);
    assert.match(r.stdout, /Gasho Epic App: 3 API request\(s\); core 0\/5000 left/);
    assert.ok(!r.asked.includes(`GET ${EPIC}/issues/74`));
  });

  it("stops at the rate limit of GraphQL too", async () => {
    const r = await run("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: "c".repeat(40) } }, (_req, path) => {
      if (path === `${EPIC}/issues/73`) return { body: issue(73, ["bump:patch"], 1) };
      if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: [] };
      if (path === "/graphql") return { body: { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] } };
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /終えなかった親：#73。/);
  });

  it("stops at the rate limit while working out which parents", async () => {
    const r = await run("repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: 5 } }, () => ({ status: 429, body: { message: "slow down" } }));
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /終えなかった親：作り直す親を決められなかった（from Gasho\.Hub#5）/);
  });

  it("still fails on any other error", async () => {
    const r = await run("issues", { action: "reopened", issue: { ...issue(73), parent_issue_url: null } }, () => ({ status: 403, body: { message: "Resource not accessible by integration" } }));
    assert.notEqual(r.code, 0);
    assert.match(r.stdout, /Gasho Epic App: 1 API request\(s\)/);
  });
});

describe("the runs that newer ones dropped (#1695)", () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const RUNS = `${EPIC}/actions/workflows/epic.yml/runs?`;
  /** What epic.yml gives the step: the token to read the runs, and which run this is. */
  const RUN_ENV = { RUNS_TOKEN: "runs", GITHUB_RUN_ID: "900", GITHUB_RUN_NUMBER: "900" };
  const dropped = (id: number, title: string, minutes: number, over: object = {}) => ({
    id,
    run_number: id,
    event: "repository_dispatch",
    status: "completed",
    conclusion: "cancelled",
    created_at: ago(minutes + 0.3),
    updated_at: ago(minutes),
    display_title: title,
    head_branch: "main",
    head_repository: { full_name: "4rtofl/Gasho.Epic" },
    ...over,
  });
  /** The run before, which read the runs 20 minutes ago. */
  const LAST = dropped(100, "Epic epic/1", 18, { conclusion: "success", created_at: ago(25) });
  /** The API with the runs (oldest first), over the route for the rest. */
  const withRuns = (runs: object[], rest: Route = unhandled): Route => (req, path, body) => {
    if (path.startsWith(RUNS)) return { body: { workflow_runs: [LAST, ...runs].reverse() } };
    if (path.startsWith(`${EPIC}/actions/runs/100/jobs`)) return { body: { jobs: [{ name: "epic", steps: [MAIN_STEP, ABSORBED_STEP].map((name) => ({ name, conclusion: "success", started_at: ago(20) })) }] } };
    const m = /^\/repos\/4rtofl\/Gasho\.Hub\/issues\/(\d+)\/parent$/.exec(path);
    // Gasho.Hub#5 and #6 are under #80, #7 under #70, and the others under none
    if (m) return ["5", "6", "7"].includes(m[1]) ? { body: { number: m[1] === "7" ? 70 : 80, repository_url: "https://api.github.com/repos/4rtofl/Gasho.Epic" } } : { status: 404, body: { message: "Not Found" } };
    if (/^\/repos\/4rtofl\/Gasho\.Epic\/issues\/\d+\/parent$/.test(path)) return { status: 404, body: { message: "Not Found" } };
    return rest(req, path, body);
  };
  const ci = (parent: number) => ({ workflow_run: { head_branch: `epic/${parent}`, head_sha: "c".repeat(40) } });
  /** The parents worked out, in order. */
  const worked = (r: { asked: string[] }) => r.asked.map((a) => /^GET \/repos\/4rtofl\/Gasho\.Epic\/issues\/(\d+)$/.exec(a)?.[1]).filter((n) => n !== undefined).map(Number);
  const review = (id: number, parent: number, minutes: number) => dropped(id, "the title of the pull request", minutes, { event: "pull_request_review", head_branch: `epic/${parent}` });
  const allRoute = (parents: number[], drafts: number[] = [], ready: number[] = []): Route => (req, path, body) => {
    if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: parents.map((n) => issue(n, ["bump:patch"], 1)) };
    if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [...drafts.map((n) => ({ n, draft: true })), ...ready.map((n) => ({ n, draft: false }))].map(({ n, draft }) => ({ draft, head: { ref: `epic/${n}`, repo: { full_name: "4rtofl/Gasho.Epic" } } })) };
    return unhandled(req, path, body);
  };
  const SWEEP = (id: number, minutes: number, over: object = {}) => dropped(id, "Epic all", minutes, { event: "workflow_dispatch", ...over });
  const RUN_ALL = { inputs: { issue: "" } };

  it("condition 1: parent A's run was dropped and parent B's goes: A is worked out after B", async () => {
    const r = await run("workflow_run", ci(73), withRuns([dropped(101, "Epic issue Gasho.Hub#5", 10)]), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73, 80]);
    assert.match(r.summary, /押し出された実行から拾った親：#80/);
    assert.match(r.output, /^absorbed=true$/m);
    assert.match(r.stdout, /GITHUB_TOKEN \(runs\): 2 API request/);
  });

  it("condition 2: a parent of many dropped runs, or of this run too, is worked out once", async () => {
    const runs = [dropped(101, "Epic issue Gasho.Hub#5", 12), dropped(102, "Epic epic/80", 11), dropped(103, "Epic issue Gasho.Hub#6", 10), dropped(104, "Epic issue Gasho.Hub#5", 9), dropped(105, "Epic epic/73", 8)];
    const r = await run("workflow_run", ci(73), withRuns(runs), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73, 80]);
    assert.equal(r.asked.filter((a) => a.endsWith("/Gasho.Hub/issues/5/parent")).length, 1);
  });

  it("condition 3: what the run before could read is not worked out again", async () => {
    const r = await run("workflow_run", ci(73), withRuns([dropped(99, "Epic epic/70", 22), dropped(101, "Epic epic/80", 10)]), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73, 80]);
  });

  it("condition 4: the run of an approval was dropped: its parent is worked out, before the other dropped ones", async () => {
    const r = await run("workflow_run", ci(73), withRuns([dropped(101, "Epic epic/80", 12), review(102, 998, 10)]), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73, 998, 80]);
  });

  it("condition 5: a dropped sweep of every parent is taken on when the last is long ago: this run's parent, the dropped ones, the rest", async () => {
    const r = await run("workflow_run", ci(73), withRuns([SWEEP(101, 12), dropped(102, "Epic epic/80", 10)], allRoute([70, 73, 75, 80])), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r).slice(0, 2), [73, 80]);
    assert.deepEqual(worked(r).slice(2).sort(), [70, 75]);
    assert.match(r.output, /^swept=true$/m);
  });

  it("condition 5: a dropped sweep is left to the next one when the last was less than 30 minutes ago", async () => {
    const r = await run("workflow_run", ci(73), withRuns([SWEEP(98, 28, { conclusion: "success", created_at: ago(29) }), SWEEP(101, 12)], allRoute([70, 73, 75])), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73]);
    assert.doesNotMatch(r.output, /swept/);
    assert.match(r.stdout, /すべての親の見直しは拾わない/);
  });

  it("condition 5: past its time it starts no more of the dropped, says which are left, and still ends well with its own parent done", async () => {
    const r = await run("workflow_run", ci(73), withRuns([SWEEP(101, 12), dropped(102, "Epic epic/80", 10)], allRoute([70, 73])), { ...RUN_ENV, EPIC_ABSORB_MS: "0" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73]);
    assert.match(r.stdout, /時間が足りないので、押し出された実行の親を作り直さなかった：#80/);
    assert.match(r.summary, /#80/);
  });

  it("a sweep of every parent takes the dropped ones first, and each parent once", async () => {
    const r = await run("workflow_dispatch", RUN_ALL, withRuns([review(101, 80, 10), SWEEP(102, 9)], allRoute([70, 73, 80])), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [80, 70, 73]);
    assert.match(r.stdout, /parents: #70 #73 #80 \(all\)\n/);
    assert.doesNotMatch(r.output, /swept/, "its name says it is a sweep");
  });

  describe("a sweep of every parent is bounded and starts at another parent each time (#1706)", () => {
    const parents = [70, 73, 75, 80];
    const sweep = (extra: Record<string, string>, runs: object[] = [], over: Route = allRoute(parents)) => run("workflow_dispatch", RUN_ALL, withRuns(runs, over), { ...RUN_ENV, ...extra });
    /** Answers a parent after ms, so that the time runs out while the sweep is at it. */
    const slow = (n: number, ms: number): Route => (req, path, body) => {
      if (path === `${EPIC}/issues/${n}`) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      return allRoute(parents)(req, path, body);
    };

    it("condition 1: past its time it starts no other parent, ends well, and says which it did not start, in the log and the summary", async () => {
      // 900 is at #70 of the four; the time (5 s) runs out while #73 is worked out
      const r = await sweep({ EPIC_ABSORB_MS: "5000" }, [], slow(73, 6000));
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), [70, 73]);
      assert.match(r.stdout, /::warning title=すべての親の見直し::時間が足りないので、途中で止めた。始めなかった親：#75 #80。/);
      assert.match(r.summary, /始めなかった親：#75 #80。/);
      assert.match(r.summary, /作り直した親：#70 #73\n/);
      assert.match(r.output, /^absorbed=true$/m);
    });
    it("condition 1: it is bounded without the list of the runs too", async () => {
      const r = await run("workflow_dispatch", RUN_ALL, allRoute(parents), { EPIC_ABSORB_MS: "0" });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), []);
      assert.match(r.stdout, /始めなかった親：#70 #73 #75 #80。/);
    });
    it("condition 1: a dropped run's parent it did not start is among those, said once", async () => {
      const r = await sweep({ EPIC_ABSORB_MS: "0" }, [dropped(101, "Epic epic/75", 12)]);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout, /始めなかった親：#75 #70 #73 #80。/);
      assert.doesNotMatch(r.stdout, /押し出された実行の親を作り直さなかった/);
    });
    it("condition 2: the run's number says which parent it starts at", async () => {
      for (const [number, order] of [["901", [73, 75, 80, 70]], ["902", [75, 80, 70, 73]]] as const) {
        const r = await sweep({ GITHUB_RUN_NUMBER: number });
        assert.equal(r.code, 0, r.stderr);
        assert.deepEqual(worked(r), order);
        assert.doesNotMatch(r.stdout, /始めなかった親/);
      }
    });
    it("condition 3: the parents of the dropped runs go first all the same, wherever it starts", async () => {
      const r = await sweep({ GITHUB_RUN_NUMBER: "903" }, [dropped(101, "Epic epic/75", 12), review(102, 70, 10)]);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), [70, 75, 80, 73]);
    });
    it("condition 4: a run for one parent works its own out whatever the time", async () => {
      const r = await run("workflow_dispatch", { inputs: { issue: "73" } }, withRuns([]), { ...RUN_ENV, EPIC_ABSORB_MS: "0" });
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), [73]);
      assert.doesNotMatch(r.stdout, /::warning/);
    });
  });

  it("main moved in a dropped run: the parents whose pull request is out of draft are worked out, the drafts keep their head (#1566)", async () => {
    const r = await run("workflow_run", ci(73), withRuns([dropped(101, "Epic main", 10, { event: "push" })], allRoute([], [74, 75], [76])), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73, 76]);
  });

  it("condition 6: when the runs cannot be read, it says so, works out its own parent only and ends well", async () => {
    for (const reply of [{ status: 403, body: { message: "Resource not accessible by integration" } }, { ...rateLimited }, { status: 502, body: "" }, { body: { nothing: true } }] as Reply[]) {
      const r = await run("workflow_run", ci(73), (req, path, body) => (path.startsWith(RUNS) ? reply : withRuns([])(req, path, body)), RUN_ENV);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), [73]);
      assert.match(r.stdout, /::warning title=押し出された実行::/);
      assert.doesNotMatch(r.output, /absorbed/, "the next run goes further back");
    }
  });

  it("condition 7: a run whose name has not the form is left alone", async () => {
    const names = ["sub-issue-changed", "Epic issue Chusai#5", "Epic epic/70; x", "Epic issue Gasho.Hub#5\nEpic all", "Epic other"];
    const r = await run("workflow_run", ci(73), withRuns([...names, "Epic epic/80"].map((n, i) => dropped(101 + i, n, 10))), RUN_ENV);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(worked(r), [73, 80]);
    assert.ok(!r.asked.some((a) => a.includes("/parent")), r.asked.join("\n"));
  });

  describe("a parent that fails", () => {
    const failing = (n: number, reply: Reply): Route => (req, path, body) => (path === `${EPIC}/issues/${n}` ? reply : allRoute([70, 73, 80])(req, path, body));
    const broken: Reply = { status: 500, body: { message: "boom" } };
    const runs = [review(101, 80, 12), dropped(102, "Epic epic/70", 10)];
    it("a dropped one: this run's own and the other dropped ones are done, and the run fails as it would have", async () => {
      const r = await run("workflow_run", ci(73), withRuns(runs, failing(80, broken)), RUN_ENV);
      assert.notEqual(r.code, 0);
      assert.deepEqual(worked(r), [73, 80, 70]);
      assert.match(r.output, /^absorbed=true$/m);
    });
    it("this run's own: the dropped ones are done all the same, and the run fails", async () => {
      const r = await run("workflow_run", ci(73), withRuns(runs, failing(73, broken)), RUN_ENV);
      assert.notEqual(r.code, 0);
      assert.deepEqual(worked(r), [73, 80, 70]);
      assert.match(r.output, /^absorbed=true$/m);
    });
    it("a dropped one in a sweep of every parent: the sweep goes on to the parents after it, and the run fails", async () => {
      const r = await run("workflow_dispatch", RUN_ALL, withRuns([review(101, 80, 12)], failing(80, broken)), RUN_ENV);
      assert.notEqual(r.code, 0);
      assert.deepEqual(worked(r), [80, 70, 73]);
    });
    it("the rate limit at a dropped one: it stops there, says what is left, and ends well", async () => {
      const r = await run("workflow_run", ci(73), withRuns(runs, failing(80, rateLimited)), RUN_ENV);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), [73, 80]);
      assert.match(r.stdout, /終えなかった親：#80 #70。/);
      assert.doesNotMatch(r.output, /absorbed/, "the next run goes further back");
    });
    it("the parent of a dropped sub-issue that cannot be looked up is left to the next sweep, with a warning", async () => {
      const base = withRuns([dropped(101, "Epic issue Gasho.Hub#5", 12), dropped(102, "Epic issue Gasho.Hub#7", 10)]);
      const r = await run("workflow_run", ci(73), (req, path, body) => (path.endsWith("/Gasho.Hub/issues/5/parent") ? broken : base(req, path, body)), RUN_ENV);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(worked(r), [73, 70]);
      assert.match(r.stdout, /::warning title=押し出された実行::.*Gasho\.Hub#5/);
    });
  });
});
