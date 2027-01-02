// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Runs main.ts against a fake GitHub API (#91): which parents each event reads, and how a run ends when the rate limit
// runs out.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { approvedComment, parseApprovedState } from "./approved.ts";
import { CHUSAI_LOGIN, parseApprovedHeads, type Activity } from "./solved.ts";
import { ABSORBED_STEP, MAIN_STEP } from "./dropped.ts";
import { contentComment, contentKeyOf, diffKey, parseContentKeys, reviewKey } from "./content.ts";
import { CHUSAI_SKIP_LABEL, HOLD_LABEL, MARKER, commitMessage } from "./plan.ts";
import { REVERT_PARENT, REVERT_SUB_ISSUES } from "./revert.ts";

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown };
type Route = (req: IncomingMessage, path: string, body: string) => Reply | undefined;

const EPIC = "/repos/4rtofl/Gasho.Epic";
const CHUSAI_DISPATCH = `${EPIC}/actions/workflows/chusai-approved.yml/dispatches`;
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
      let r: Reply;
      try {
        r = route(req, path, body) ?? { status: 500, body: { message: `the test has no answer for ${req.method} ${path}` } };
      } catch (e) {
        r = { status: 500, body: { message: `the test's answer for ${req.method} ${path} threw: ${e}` } }; // unanswered, main.ts would wait for ever
      }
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
const TREE = "e".repeat(40);
const NEW = "f".repeat(40);
const OLD = "a".repeat(40);
/** An earlier commit of main, its tree, and the tree a commit on it that moves something has (#1567). */
const OLD_MAIN = "7".repeat(40);
const OLD_TREE = "6".repeat(40);
const OLD_MOVED = "5".repeat(40);
/** versions.json on main. */
const VERSIONS_NOW = '{ "series": "1.5", "issue": 1 }';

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
  /** The labels Gasho.Epic has (GET labels/<name> is 404 for the others): none by default. */
  repoLabels?: string[];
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
  /** versions.json at OLD_MAIN (#1808): as main has it by default. */
  oldVersions?: string;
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
      const turned = mutations.findLast((x) => /markPullRequestReadyForReview|convertPullRequestToDraft/.test(x));
      const draft = turned ? turned.includes("convertPullRequestToDraft") : pull ? pull.draft : true;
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
    // The tree of a sub PR's head, for a change of .ael/ (#2057): none to read, unless a test gives one
    if (/^\/repos\/4rtofl\/Gasho\.Hub\/git\/trees\/[0-9a-f]{40}\?recursive=1$/.test(path)) return { status: 404, body: { message: "Not Found" } };
    // The labels of the sub PRs, and the workflow that calls Chusai (#1938)
    if (path === "/repos/4rtofl/Gasho.Hub/labels" || /^\/repos\/4rtofl\/Gasho\.Hub\/issues\/\d+\/labels/.test(path)) return { body: [] };
    if (path === CHUSAI_DISPATCH) return { status: 204 };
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
    // main's history, for a head that stays on an earlier commit of it (#1567, #1808)
    if (path === `${EPIC}/commits?sha=${MAIN}&per_page=100&page=1`) return { body: [{ sha: MAIN, commit: { tree: { sha: TREE } } }, { sha: OLD_MAIN, commit: { tree: { sha: OLD_TREE } } }] };
    if (path === `/repos/4rtofl/Gasho.Hub/compare/${OLD}...${"1".repeat(40)}`) return { body: o.carried?.compare };
    if (/^\/repos\/4rtofl\/Gasho\.Hub\/pulls\/\d+\/files/.test(path) && !path.includes("/pulls/6/")) return { body: [] };
    if (path === `${EPIC}/contents/versions.json?ref=${MAIN}`) return { body: VERSIONS_NOW };
    if (path === `${EPIC}/contents/versions.json?ref=${OLD_MAIN}`) return { body: o.oldVersions ?? VERSIONS_NOW };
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

  const minor = (o: Partial<Parameters<typeof fake>[0]> = {}) =>
    fake({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [] }, files: SMALL, ...o });
  const ciDone = { workflow_run: { head_branch: "epic/73", head_sha: NEW } };
  const RISKY = [{ filename: "go/internal/files/files.go", status: "modified", additions: 3, deletions: 0, patch: "@@ -1 +1 @@\n+x" }];
  const SMALL = [{ filename: "go/internal/x/x.go", status: "modified", additions: 3, deletions: 0, patch: "@@ -1 +1 @@\n+x" }];
  const review = (login: string, state = "APPROVED", commit = NEW, association = "MEMBER") => ({ id: 1, user: { login, type: "User" }, author_association: association, state, commit_id: commit, body: "", submitted_at: "2026-12-11T00:00:00Z" });
  const reviewed = { action: "submitted", pull_request: { number: 9, head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } } };
  /** What the bot no longer writes (#1741): the lanes, the pairs, their labels and hidden comments. */
  const FORMER = /review:auto|review:ui-ux|review:two-approvals|自動レビュー|レビューの振り分け|gasho-epic-review|gasho-epic-two-approvals|Org の人/;
  /** Whether the run read who the people of the organization are. */
  const readPeople = (r: { asked: string[] }) => r.asked.some((x) => x.includes("/members") || x.includes("/collaborators"));

  // #1741: the bump:* alone decides who approves an Epic pull request
  it("asks 4rna-y whatever the sub PRs change and with ui-ux or not, for bump:minor, bump:major and no bump:* (#1741)", async () => {
    for (const labels of [["bump:minor"], ["bump:minor", "ui-ux"], ["bump:major", "ui-ux"], ["ui-ux"], []]) {
      for (const files of [SMALL, RISKY]) {
        const what = JSON.stringify([labels, files[0].filename]);
        const gh = minor({ parents: [issue(73, labels, 1)], files });
        const r = await run("workflow_run", ciDone, gh.route, { EPIC_AUTO_REVIEW: "on" });
        assert.equal(r.code, 0, r.stderr);
        assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:human"] }], what);
        assert.deepEqual((gh.posted(`${EPIC}/labels`) as { name: string; color: string }[]).map((l) => [l.name, l.color]), [["review:human", "d93f0b"]], what);
        assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }], what);
        const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
        assert.deepEqual([status.state, status.description], ["pending", "今の中身への CODEOWNERS（@4rna-y）の Approve を待つ"], what);
        const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
        assert.doesNotMatch(body, FORMER, what);
        assert.match(body, /bot が CODEOWNERS にレビューを依頼します/, what);
        assert.ok(!readPeople(r), what);
        assert.ok(!r.asked.some((x) => x.includes("/pulls/6/files")), "nothing is routed by the files");
        assert.doesNotMatch(r.output, /reviews=|approved=/, what);
        assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), "auto-merge is on while it waits");
      }
    }
  });

  it("passes on 4rna-y's approval, whoever opened the parent or is assigned to it, and on no one else's (#1741)", async () => {
    const person = (login: string) => ({ login, type: "User" });
    for (const by of ["4rna-y", "totosuki"]) {
      for (const assignees of [[], [person("4rna-y")], [person("totosuki")]]) {
        const parents = [{ ...issue(73, ["bump:minor", "ui-ux"], 1), user: person(by), assignees }];
        const what = JSON.stringify([by, assignees]);
        const ok = minor({ parents, reviews: [review("4rna-y")] });
        assert.equal((await run("pull_request_review", reviewed, ok.route)).code, 0);
        assert.equal((ok.posted("/statuses/") as { state: string }[])[0].state, "success", what);
        assert.match((ok.posted("/statuses/") as { description: string }[])[0].description, /@4rna-y が Approve した$/, what);
        assert.deepEqual(ok.posted("/requested_reviewers"), [], what);
        const others = minor({ parents, reviews: [review("totosuki"), review("yu1sh", "APPROVED", NEW, "CONTRIBUTOR")] });
        assert.equal((await run("pull_request_review", reviewed, others.route)).code, 0);
        assert.equal((others.posted("/statuses/") as { state: string }[])[0].state, "pending", what);
        assert.deepEqual(others.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }], what);
      }
    }
  });

  it("does not pass on an approval of an older commit, nor while 4rna-y requests changes (#1741)", async () => {
    for (const reviews of [[review("4rna-y", "APPROVED", "c".repeat(40))], [review("4rna-y"), review("4rna-y", "CHANGES_REQUESTED")]]) {
      const gh = minor({ reviews });
      assert.equal((await run("pull_request_review", reviewed, gh.route)).code, 0);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "pending", JSON.stringify(reviews));
    }
  });

  it("bump:patch passes on the required checks alone, with ui-ux too: no label, no one asked (#1741)", async () => {
    for (const labels of [["bump:patch"], ["bump:patch", "ui-ux"]]) {
      const gh = minor({ parents: [issue(73, labels, 1)] });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      const what = JSON.stringify(labels);
      assert.deepEqual(gh.posted("/issues/9/labels"), [], what);
      assert.deepEqual(gh.posted("/requested_reviewers"), [], what);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success", what);
      const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
      assert.match(body, /`bump:patch` なので、Draft が外れたあと、必須のチェック/, what);
      assert.doesNotMatch(body, FORMER, what);
      assert.ok(!r.asked.some((x) => x.includes("/pulls/9/reviews")), "no approval to read");
      assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), what);
    }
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
    // (when the rules of the tests and the screenshots came in is asked for every parent with a sub PR, #1107: not this)
    assert.ok(!a.asked.some((x) => (x.includes("/commits?sha=") && !/path=scripts%2Fepic%2F(tests-map|shots)\.ts/.test(x)) || x.includes("/compare/")), a.asked.join("\n"));
    assert.match((again.patched("/pulls/9") as { body: string }[])[0]?.body ?? body, /#233 で先に main の gitlink に入った/);
  });

  // #745: the bot builds the pull request again on a newer main; what it holds (the sub PRs and their merge commits) is the same
  const OLD = "a".repeat(40);
  // The key from before #897 (the sub PRs on main and their merge commits): an approval of a commit with it still counts
  // while no sub PR is open
  const KEY = reviewKey([{ repo: "Gasho.Hub", number: 6, commit: "1".repeat(40) }]);
  // A parent that waits for an approval: the key it writes now is of the sub PRs' diffs (#897)
  const DIFF_KEY = contentKeyOf([{ repo: "Gasho.Hub", number: 6, key: diffKey(SMALL) }]);
  const withTable = (key: string) => ({ draft: false, requested_reviewers: [], body: `old body\n${contentComment([{ commit: OLD, key }])}` });

  it("keeps the key of the head's content in the body, after the earlier heads", async () => {
    const fresh = minor();
    assert.equal((await run("workflow_run", ciDone, fresh.route)).code, 0);
    assert.match((fresh.patched("/pulls/9")[0] as { body: string }).body, new RegExp(`<!-- gasho-epic-content \\[\\["${NEW}","${DIFF_KEY}"\\]\\] -->`));
    const kept = minor({ pull: withTable("0".repeat(16)) });
    assert.equal((await run("workflow_run", ciDone, kept.route)).code, 0);
    assert.match((kept.patched("/pulls/9")[0] as { body: string }).body, new RegExp(`<!-- gasho-epic-content \\[\\["${OLD}","0{16}"\\],\\["${NEW}","${DIFF_KEY}"\\]\\] -->`));
  });

  it("counts a code owner's approval of an earlier commit with the same content, and not when it changed", async () => {
    const same = minor({ files: RISKY, pull: withTable(KEY), reviews: [review("4rna-y", "APPROVED", OLD)] });
    assert.equal((await run("pull_request_review", reviewed, same.route)).code, 0);
    assert.equal((same.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.deepEqual(same.posted("/requested_reviewers"), []);
    for (const pull of [withTable("0".repeat(16)), { draft: false, requested_reviewers: [] }]) {
      const changed = minor({ files: RISKY, pull, reviews: [review("4rna-y", "APPROVED", OLD)] });
      assert.equal((await run("pull_request_review", reviewed, changed.route)).code, 0);
      assert.equal((changed.posted("/statuses/") as { state: string }[])[0].state, "pending");
      assert.deepEqual(changed.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    }
  });

  // #1741: the pull requests opened under the former rules (a `ui-ux` parent asked one of the organization with
  // review:ui-ux; review:auto) move to the new form in one run
  const UI_UX = { name: "review:ui-ux" };
  const STAGING = { name: "staging" };
  /** The hidden comment of a `ui-ux` pull request, with whom the bot had asked. */
  const chosen = (reviewer: string, head = NEW) => `<!-- gasho-epic-two-approvals {"head":"${head}","approved":false,"by":[],"reviewer":"${reviewer}"} -->`;
  const formerBody = (reviewer: string, more = "") => `old\n\n## レビュー（UI/UX の変更）\n\n親の Issue に \`ui-ux\` があるので\n\n${chosen(reviewer)}\n${more}`;
  const takenOff = (gh: ReturnType<typeof fake>) =>
    gh
      .asked()
      .filter((w) => w.method === "DELETE" && w.path.startsWith(`${EPIC}/issues/9/labels/`))
      .map((w) => decodeURIComponent(w.path.split("/").at(-1)!));

  it("moves a bump:patch + ui-ux pull request to the checks alone: its label, the bot's request and the old state go (#1741)", async () => {
    // As #1466 (asked totosuki), #1637 (asked 4rna-y) and #1641 (no request left) stood
    for (const [reviewer, requested] of [["totosuki", ["totosuki"]], ["4rna-y", ["4rna-y"]], ["yu1sh", []]] as const) {
      const gh = minor({
        parents: [{ ...issue(73, ["bump:patch", "ui-ux"], 1), user: { login: "4rna-y", type: "User" } }],
        pull: { draft: false, labels: [UI_UX, STAGING], requested_reviewers: requested.map((login) => ({ login })), body: formerBody(reviewer) },
        reviews: [review("yu1sh", "COMMENTED")],
      });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(takenOff(gh), ["review:ui-ux"], reviewer);
      assert.deepEqual(gh.deleted("/requested_reviewers"), requested.length ? [{ reviewers: [reviewer] }] : [], reviewer);
      assert.deepEqual(gh.posted("/requested_reviewers"), [], reviewer);
      assert.deepEqual(gh.posted("/issues/9/labels"), [], reviewer);
      assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success", reviewer);
      assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0].body, FORMER, reviewer);
      assert.ok(!readPeople(r));
    }
  });

  it("moves a bump:minor + ui-ux pull request to review:human and 4rna-y, and takes back the request of another (#1741)", async () => {
    // As #1461 (asked yu1sh), and #1559 and #1289 (no request left) stood; review:two-approvals is the label's older name
    for (const requested of [["yu1sh"], []]) {
      const gh = minor({
        parents: [{ ...issue(73, ["bump:minor", "ui-ux"], 1), user: { login: "4rna-y", type: "User" } }],
        pull: { draft: false, labels: [UI_UX, { name: "review:two-approvals" }, STAGING], requested_reviewers: requested.map((login) => ({ login })), body: formerBody("yu1sh") },
        reviews: [review("yu1sh", "COMMENTED")],
      });
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
      assert.deepEqual(takenOff(gh).sort(), ["review:two-approvals", "review:ui-ux"]);
      assert.deepEqual(gh.deleted("/requested_reviewers"), requested.length ? [{ reviewers: ["yu1sh"] }] : []);
      assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
      const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
      assert.deepEqual([status.state, status.description], ["pending", "今の中身への CODEOWNERS（@4rna-y）の Approve を待つ"]);
      assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0].body, FORMER);
    }
  });

  it("counts an approval 4rna-y gave under the former rules, and no longer another person's (#1741)", async () => {
    const parents = [issue(73, ["bump:minor", "ui-ux"], 1)];
    const table = contentComment([{ commit: OLD, key: DIFF_KEY }]);
    const pull = { draft: false, labels: [UI_UX], requested_reviewers: [], body: formerBody("4rna-y", table) };
    const own = minor({ parents, pull, reviews: [review("4rna-y", "APPROVED", OLD)] });
    assert.equal((await run("workflow_run", ciDone, own.route)).code, 0);
    assert.equal((own.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.deepEqual(own.posted("/requested_reviewers"), [], "approved: not asked again");
    const other = minor({ parents, pull, reviews: [review("totosuki", "APPROVED", OLD)] });
    assert.equal((await run("workflow_run", ciDone, other.route)).code, 0);
    assert.equal((other.posted("/statuses/") as { state: string }[])[0].state, "pending");
    assert.deepEqual(other.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
  });

  it("takes back only the request the bot made: 4rna-y's own on a pull request that waits, and a person's, stay (#1741)", async () => {
    const parents = [issue(73, ["bump:minor", "ui-ux"], 1)];
    const asked = (reviewer: string, ...people: string[]) => ({ draft: false, labels: [UI_UX], requested_reviewers: people.map((login) => ({ login })), body: formerBody(reviewer) });
    const mine = minor({ parents, pull: asked("4rna-y", "4rna-y") });
    assert.equal((await run("workflow_run", ciDone, mine.route)).code, 0);
    assert.deepEqual([mine.deleted("/requested_reviewers"), mine.posted("/requested_reviewers")], [[], []]);
    const both = minor({ parents, pull: asked("yu1sh", "yu1sh", "totosuki") });
    assert.equal((await run("workflow_run", ciDone, both.route)).code, 0);
    assert.deepEqual(both.deleted("/requested_reviewers"), [{ reviewers: ["yu1sh"] }]);
    const byHand = minor({ parents: [issue(73, ["bump:patch"], 1)], pull: { draft: false, requested_reviewers: [{ login: "totosuki" }] } });
    assert.equal((await run("workflow_run", ciDone, byHand.route)).code, 0);
    assert.deepEqual(byHand.deleted("/requested_reviewers"), []);
  });

  it("moves a review:auto pull request to review:human, and clears the route of a review:human one (#1741)", async () => {
    const routed = (route: string) => `old\n\n## レビューの振り分け\n\nx\n\n<!-- gasho-epic-review {"head":"${NEW}","routing":{"route":"${route}","hard":[],"score":[],"total":0,"threshold":5},"key":"${"0".repeat(16)}","log":[]} -->\n`;
    const auto = minor({ pull: { draft: false, labels: [{ name: "review:auto" }], requested_reviewers: [], body: routed("auto") } });
    assert.equal((await run("workflow_run", ciDone, auto.route)).code, 0);
    assert.deepEqual(auto.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
    assert.deepEqual(takenOff(auto), ["review:auto"]);
    assert.deepEqual(auto.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    assert.doesNotMatch((auto.patched("/pulls/9") as { body: string }[])[0].body, FORMER);
    // As #1507 and #1292 stood
    const human = minor({ pull: { draft: false, labels: [{ name: "review:human" }], requested_reviewers: [{ login: "4rna-y" }], body: routed("human") } });
    assert.equal((await run("workflow_run", ciDone, human.route)).code, 0);
    assert.deepEqual([human.posted("/issues/9/labels"), takenOff(human), human.posted("/requested_reviewers"), human.deleted("/requested_reviewers")], [[], [], [], []]);
    assert.doesNotMatch((human.patched("/pulls/9") as { body: string }[])[0].body, FORMER);
  });

  it("takes review:human off once the parent no longer waits for an approval (#1741)", async () => {
    const gh = minor({ parents: [issue(73, ["bump:patch"], 1)], pull: { draft: false, labels: [{ name: "review:human" }], requested_reviewers: [] } });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.deepEqual(takenOff(gh), ["review:human"]);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
  });

  it("writes nothing more the next time it looks at a pull request it moved (#1741)", async () => {
    for (const bump of ["bump:patch", "bump:minor"]) {
      const parents = [issue(73, [bump, "ui-ux"], 1)];
      const first = minor({ parents, pull: { draft: false, labels: [UI_UX, STAGING], requested_reviewers: [{ login: "yu1sh" }], body: formerBody("yu1sh"), title: "parent 73（#73）" } });
      assert.equal((await run("workflow_run", ciDone, first.route)).code, 0);
      const { body } = (first.patched("/pulls/9") as { body: string }[])[0];
      const waits = bump === "bump:minor";
      const again = minor({ parents, pull: { draft: false, labels: waits ? [{ name: "review:human" }, STAGING] : [STAGING], requested_reviewers: waits ? [{ login: "4rna-y" }] : [], body, title: "parent 73（#73）" } });
      assert.equal((await run("workflow_run", ciDone, again.route)).code, 0);
      assert.deepEqual([takenOff(again), again.posted("/issues/9/labels"), again.posted("/requested_reviewers"), again.deleted("/requested_reviewers"), again.patched("/pulls/9")], [[], [], [], [], []], bump);
    }
  });

  // #811, #1741: the screenshots of every parent's sub PRs on main, shown and never waited for. Gasho.Hub#6 merged at
  // 2026-12-08T00:00:00Z.
  const RULE = "2026-12-01T00:00:00Z";
  const IMAGE = '画面を変えた。\n\n<img width="600" alt="設定" src="https://github.com/user-attachments/assets/abc" />\n';
  const shotsQueries = (gh: ReturnType<typeof fake>) => gh.queries.filter((q) => q.includes("number title body")).length;
  const shotsLooked = (r: { asked: string[] }) => r.asked.some((x) => x.includes("path=scripts%2Fepic%2Fshots.ts"));
  const patch = (o: Partial<Parameters<typeof fake>[0]> = {}) => minor({ parents: [issue(73, ["bump:patch"], 1)], ...o });
  /** What `epic-acceptance` says once 4rna-y approved it and every sub-issue is on main. */
  const APPROVED = "すべての sub-issue が main に入った（1/1）。@4rna-y が Approve した";
  const MISSING = /\*\*画像も `画面の変更：なし` も無い sub PR\*\*：4rtofl\/Gasho\.Hub#6/;

  it("passes with a sub PR that has neither an image nor 画面の変更：なし, and names it in the section (#1741)", async () => {
    for (const body of ["本文だけ", "`![例](https://example.com/a.png)` と書く", null]) {
      for (const gh of [patch({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": body } }), minor({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": body }, reviews: [review("4rna-y")] })]) {
        const r = await run("workflow_run", ciDone, gh.route);
        assert.equal(r.code, 0, r.stderr);
        assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
        assert.equal(shotsQueries(gh), 1);
        const [{ body: pr }] = gh.patched("/pulls/9") as { body: string }[];
        assert.match(pr, /## スクリーンショット\n/);
        assert.match(pr, MISSING);
        assert.match(pr, /### 4rtofl\/Gasho\.Hub#6(：sub 6)?\n\n\*\*画像も `画面の変更：なし` もありません。\*\* 4rtofl\/Gasho\.Hub#6 の本文に/);
        assert.doesNotMatch(pr, /スクリーンショット[^\n]*`epic-acceptance` は通りません|親の Issue に `ui-ux`/);
        assert.match(pr, /<!-- gasho-epic-shots \{"head":"f{40}","key":"[0-9a-f]{16}","pulls":\[\{"repo":"Gasho\.Hub","number":6,.*"count":0,"none":false,"images":\[\]\}\]\} -->/);
      }
    }
  });

  it("shows the images, or 画面の変更：なし, of the sub PRs, and names none as lacking", async () => {
    for (const [body, shown] of [[IMAGE, /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n<img src="https:\/\/github\.com\/user-attachments\/assets\/abc" alt="設定" width="600">\n/], ["- **画面の変更**：なし", /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n画面の変更：なし\n/]] as const) {
      const waiting = minor({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": body } });
      const w = await run("workflow_run", ciDone, waiting.route);
      assert.equal(w.code, 0, w.stderr);
      assert.deepEqual((waiting.posted("/statuses/") as { state: string }[]).map((s) => s.state), ["pending"], "waits for the approval as before");
      const [{ body: pr }] = waiting.patched("/pulls/9") as { body: string }[];
      assert.match(pr, shown);
      assert.doesNotMatch(pr, MISSING);
    }
  });

  it("reads the sub PRs again every run while one has neither, and only when the head changes once all have", async () => {
    const reviews = [review("4rna-y")];
    const first = minor({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": "本文だけ" } });
    await run("workflow_run", ciDone, first.route);
    const missing = (first.patched("/pulls/9") as { body: string }[])[0].body;
    // the sub PR's body was fixed after the merge: the next run reads it again with the same head
    const fixed = minor({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": IMAGE }, pull: { draft: false, requested_reviewers: [], body: missing }, reviews });
    const f = await run("workflow_run", ciDone, fixed.route);
    assert.equal(f.code, 0, f.stderr);
    assert.equal(shotsQueries(fixed), 1);
    const settled = (fixed.patched("/pulls/9") as { body: string }[])[0].body;
    assert.doesNotMatch(settled, MISSING);
    // all have: with the same head, nothing is read, and what was read stays in the body
    const again = minor({ shotsSince: RULE, subBodies: {}, pull: { draft: false, requested_reviewers: [], body: settled }, reviews });
    const g = await run("workflow_run", ciDone, again.route);
    assert.equal(g.code, 0, g.stderr);
    assert.equal(shotsQueries(again), 0);
    assert.equal((again.patched("/pulls/9") as { body: string }[])[0]?.body ?? settled, settled, "the body stays as it is");
    // a new head: read again
    const moved = minor({ shotsSince: RULE, subBodies: { "Gasho.Hub#6": IMAGE }, pull: { draft: false, requested_reviewers: [], body: settled.replace(`gasho-epic-shots {"head":"${NEW}"`, `gasho-epic-shots {"head":"${OLD}"`) } });
    await run("workflow_run", ciDone, moved.route);
    assert.equal(shotsQueries(moved), 1);
  });

  it("does not count a sub PR merged before the rule came into main, and says so", async () => {
    const gh = patch({ shotsSince: "2026-12-09T00:00:00Z", subBodies: {} });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(shotsQueries(gh), 0);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /main に入った sub PR は、まだありません。/);
    assert.match(body, /この決まりが main に入る前に main に入ったので、数えない sub PR：4rtofl\/Gasho\.Hub#6/);
  });

  it("looks at no screenshots while the rule is not on main, nor for a parent with no sub PR", async () => {
    const notYet = patch({ subBodies: { "Gasho.Hub#6": "本文だけ" } });
    const n = await run("workflow_run", ciDone, notYet.route);
    assert.equal(n.code, 0, n.stderr);
    assert.ok(shotsLooked(n), "asks when the rule came in");
    assert.equal(shotsQueries(notYet), 0);
    assert.equal((notYet.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.doesNotMatch((notYet.patched("/pulls/9") as { body: string }[])[0].body, /## スクリーンショット|gasho-epic-shots/);
    const none = patch({ subs: [hubSub("OPEN")], shotsSince: RULE });
    const p = await run("workflow_run", ciDone, none.route);
    assert.equal(p.code, 0, p.stderr);
    assert.ok(!shotsLooked(p), "no request for it");
    assert.equal(shotsQueries(none), 0);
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

  it("a bump:patch pull request does not pass while a sub PR has no 完了の条件と試験, and names it in the body (#1107)", async () => {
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

  it("a pull request that waits for an approval waits for the tests too (#1107)", async () => {
    const o = { testsSince: TESTS_RULE, issueBodies: { "Gasho.Hub#5": SUB_ISSUE } };
    const lacking = minor({ ...o, subBodies: { "Gasho.Hub#6": IMAGE }, reviews: [review("4rna-y")] });
    const l = await run("workflow_run", ciDone, lacking.route);
    assert.equal(l.code, 0, l.stderr);
    assert.deepEqual(statusOf(lacking), [["failure", "完了の条件と試験の足りない sub PR がある：Gasho.Hub#6"]]);
    const fixed = minor({ ...o, subBodies: { "Gasho.Hub#6": MAPPED }, reviews: [review("4rna-y")] });
    const f = await run("workflow_run", ciDone, fixed.route);
    assert.equal(f.code, 0, f.stderr);
    assert.deepEqual(statusOf(fixed), [["success", APPROVED]]);
    const waiting = minor({ ...o, subBodies: { "Gasho.Hub#6": MAPPED } });
    await run("workflow_run", ciDone, waiting.route);
    assert.deepEqual(statusOf(waiting).map((s) => s[0]), ["pending"], "still waits for the approval");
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

  // #1761: a parent with `site` waits until its sub-issues in 4rtofl/Gasho have a pull request, and not for the merge.
  // The App may not be installed in 4rtofl/Gasho.
  const sitePull = (o: Record<string, unknown> = {}) => ({
    number: 4,
    state: "OPEN",
    isDraft: false,
    headRefOid: "3".repeat(40),
    headRefName: "fix/3-windows",
    baseRefName: "main",
    repository: { name: "Gasho" },
    ...o,
  });
  /** An open sub-issue in 4rtofl/Gasho with the pull requests GitHub linked to it. */
  const siteSub = (pulls: unknown[] = [], o: Record<string, unknown> = {}) => ({
    ...hubSub("OPEN"),
    number: 3,
    title: "Windows の説明を直す",
    repository: { name: "Gasho", defaultBranchRef: { name: "main" } },
    closedByPullRequestsReferences: { nodes: pulls },
    ...o,
  });
  const siteParent = (subs: unknown[], o: Partial<Parameters<typeof fake>[0]> = {}, labels = ["bump:patch", "site"]) =>
    fake({ parents: [issue(73, labels, subs.length)], subs, pull: { draft: false, requested_reviewers: [] }, ...o });
  const epicBody = (gh: ReturnType<typeof fake>) => (gh.patched("/pulls/9") as { body: string }[])[0].body;
  const NO_SITE_SUB = "サイトの説明を直す 4rtofl/Gasho の sub-issue が要る（親の Issue に site がある）";

  it("condition 4: a parent with site and no sub-issue in 4rtofl/Gasho does not pass, and the body asks for one (#1761)", async () => {
    const gh = siteParent([hubSub("CLOSED")]);
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(statusOf(gh), [["failure", NO_SITE_SUB]]);
    assert.match(epicBody(gh), /\n## サイト記載内容の変更\n[\s\S]*\*\*4rtofl\/Gasho の sub-issue が要ります。\*\*/);
    // Before the other sub-issues are in, the body asks for it already
    const early = siteParent([hubSub("OPEN")], { pull: { draft: true } });
    assert.equal((await run("workflow_run", ciDone, early.route)).code, 0);
    assert.deepEqual(statusOf(early), [["pending", "main に入った sub-issue：0/1"]]);
    assert.match(epicBody(early), /\*\*4rtofl\/Gasho の sub-issue が要ります。\*\*/);
  });

  it("condition 5: it does not pass while the site's sub-issue has no pull request that closes it, or a draft only (#1761)", async () => {
    for (const [pulls, note] of [[[], ""], [[sitePull({ isDraft: true })], " 4rtofl\\/Gasho#4 は Draft"], [[sitePull({ repository: { name: "Gasho.Hub" } })], ""], [[sitePull({ baseRefName: "feat/x" })], ""]] as const) {
      const gh = siteParent([hubSub("CLOSED"), siteSub([...pulls])]);
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(statusOf(gh), [["failure", "閉じる PR の無いサイトの sub-issue がある：4rtofl/Gasho#3"]]);
      assert.match(epicBody(gh), new RegExp(`- \\[ \\] 4rtofl\\/Gasho#3：Windows の説明を直す（\\*\\*閉じる PR が要ります。\\*\\*${note}）`));
    }
  });

  it("condition 6: it goes by the other sub-issues once the site's has an open pull request that is no draft, or a merged one, open itself or not (#1761)", async () => {
    const byPull = { state: "CLOSED", stateReason: "COMPLETED", timelineItems: { nodes: [{ closer: { __typename: "PullRequest", number: 4, merged: true, mergedAt: "2026-12-08T00:00:00Z", baseRefName: "main", mergeCommit: { oid: "2".repeat(40) } } }] } };
    for (const site of [siteSub([sitePull()]), siteSub([sitePull({ state: "MERGED" })]), siteSub([], byPull)]) {
      const gh = siteParent([hubSub("CLOSED"), site]);
      const r = await run("workflow_run", ciDone, gh.route);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(statusOf(gh), [["success", "すべての sub-issue が main に入った（1/1）"]]);
      assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")));
      assert.ok(!r.asked.some((a) => a.includes("/repos/4rtofl/Gasho/")), "nothing else is read of the site's repository");
      const waiting = siteParent([hubSub("OPEN"), site], { pull: { draft: true } });
      assert.equal((await run("workflow_run", ciDone, waiting.route)).code, 0);
      assert.deepEqual(statusOf(waiting), [["pending", "main に入った sub-issue：0/1"]]);
    }
  });

  it("condition 7: without site, a sub-issue in 4rtofl/Gasho counts as any other, and the body says nothing of the site (#1761)", async () => {
    const gh = siteParent([hubSub("CLOSED"), siteSub([sitePull()])], { pull: { draft: true } }, ["bump:patch"]);
    const files: Route = (req, path, body) => (path.startsWith("/repos/4rtofl/Gasho/pulls/4/files") ? { body: [] } : gh.route(req, path, body));
    const r = await run("workflow_run", ciDone, files);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(statusOf(gh), [["pending", "main に入った sub-issue：1/2"]]);
    assert.match(epicBody(gh), /\n- \[ \] 4rtofl\/Gasho#3：Windows の説明を直す\n/);
    assert.doesNotMatch(epicBody(gh), /サイト記載内容|`site`/);
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  it("a parent with site whose sub-issues are the site's only waits for another one (#1761)", async () => {
    const gh = siteParent([siteSub([sitePull({ state: "MERGED" })])], { pull: { draft: true } });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(statusOf(gh)[0]![0], "pending");
    assert.match(epicBody(gh), /4rtofl\/Gasho のほかに sub-issue がありません/);
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  it("a parent of Gasho.Epic only keeps its pull request with site, and waits for the site's (#1761)", async () => {
    const epicSub = { ...hubSub("CLOSED"), repository: { name: "Gasho.Epic", defaultBranchRef: { name: "main" } } };
    const gh = siteParent([epicSub]);
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(statusOf(gh), [["failure", NO_SITE_SUB]]);
    const ready = siteParent([epicSub, siteSub([sitePull()])]);
    assert.equal((await run("workflow_run", ciDone, ready.route)).code, 0);
    assert.equal(statusOf(ready)[0]![0], "success");
  });

  /** The route of gh where GraphQL answers the parent's sub-issues with those errors. */
  const withErrors = (gh: ReturnType<typeof fake>, errors: unknown[]): Route => (req, path, body) => {
    const reply = gh.route(req, path, body);
    const asksSubs = path === "/graphql" && body.includes("subIssues") && !body.includes(`issue(number: ${REVERT_PARENT})`);
    return asksSubs ? { ...reply, body: { ...(reply?.body as object), errors } } : reply;
  };
  const refusedAt = (i: number, type = "FORBIDDEN") => ({ type, path: ["repository", "issue", "subIssues", "nodes", i], message: "Resource not accessible by integration" });

  it("a sub-issue the App may not read stops neither the parent nor the sweep: it does not pass, and says what to look at (#1761)", async () => {
    for (const labels of [["bump:patch", "site"], ["bump:patch"]]) {
      const gh = siteParent([hubSub("CLOSED"), null], { parents: [issue(73, labels, 2), issue(74, labels, 2)] }, labels);
      const r = await run("workflow_dispatch", { inputs: {} }, withErrors(gh, [refusedAt(1)]));
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.summary, /作り直した親：#73 #74/);
      assert.equal(statusOf(gh).length, 2);
      for (const [state, description] of statusOf(gh)) {
        assert.equal(state, "failure");
        assert.match(description, /読めない sub-issue が 1 件ある.*Gasho Epic の App/);
      }
      assert.match(epicBody(gh), /- \[ \] \*\*bot が読めない sub-issue が 1 件あります。\*\*/);
    }
  });

  it("keeps the draft of a parent whose other sub-issues are all in Gasho.Epic when the App may not read one (#1761)", async () => {
    const epicSub = { ...hubSub("CLOSED"), repository: { name: "Gasho.Epic", defaultBranchRef: { name: "main" } } };
    const gh = siteParent([epicSub, null], { pull: { draft: true } }, ["bump:patch"]);
    const r = await run("workflow_run", ciDone, withErrors(gh, [refusedAt(1)]));
    assert.equal(r.code, 0, r.stderr);
    assert.ok(!(gh.patched("/pulls/9") as { state?: string }[]).some((p) => p.state === "closed"));
    assert.match(statusOf(gh)[0]![1], /読めない sub-issue が 1 件ある/);
    assert.match(epicBody(gh), /\*\*bot が読めない sub-issue が 1 件あります。\*\*/);
  });

  it("says so too when GitHub leaves the sub-issue out of the list of a parent with site (#1761)", async () => {
    const gh = siteParent([hubSub("CLOSED")], { parents: [issue(73, ["bump:patch", "site"], 2)] });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.match(statusOf(gh)[0]![1], /読めない sub-issue が 1 件ある/);
  });

  it("still fails when GraphQL answers the sub-issues with any other error (#1761)", async () => {
    for (const errors of [[refusedAt(1, "INTERNAL")], [{ type: "FORBIDDEN", path: ["repository", "issue"], message: "no" }]]) {
      const gh = siteParent([hubSub("CLOSED"), null]);
      const r = await run("workflow_run", ciDone, withErrors(gh, errors));
      assert.notEqual(r.code, 0);
      assert.deepEqual(statusOf(gh), []);
    }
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
  /** The heads query's answer: each sub PR's checks (`ci`), epic-approved, Chusai's comment, its reviews and its conflict. */
  const heads = (prs: { number: number; head: string; ci?: string; approved?: { state: string; description: string }; chusai?: boolean; changes?: boolean; stuck?: "failed" | "needs-human"; conflict?: boolean; conflictUnknown?: boolean; skipBy?: string }[]) => ({
    r0: Object.fromEntries(
      prs.map((p) => [
        `p${p.number}`,
        {
          headRefOid: p.head,
          labels: { nodes: p.skipBy ? [{ name: CHUSAI_SKIP_LABEL.name }] : [] },
          labeled: { nodes: p.skipBy ? [{ actor: { __typename: p.skipBy === "gasho-triage" ? "Bot" : "User", login: p.skipBy }, label: { name: CHUSAI_SKIP_LABEL.name } }] : [] },
          // A person's request for changes (changes) and Chusai's (stuck, #1962)
          reviewDecision: p.changes || p.stuck ? "CHANGES_REQUESTED" : null,
          latestOpinionatedReviews: {
            nodes: [
              ...(p.changes ? [{ state: "CHANGES_REQUESTED", author: { login: "yu1sh" }, body: "直してください" }] : []),
              ...(p.stuck ? [{ state: "CHANGES_REQUESTED", author: { login: "chusai-bot" }, body: `<!-- chusai review state=${p.stuck} head=${p.head} main=${"c".repeat(40)} -->\n### Chusai` }] : []),
            ],
          },
          mergeable: p.conflict ? "CONFLICTING" : p.conflictUnknown ? "UNKNOWN" : "MERGEABLE",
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
          comments: { nodes: p.chusai ? [{ author: { login: "chusai-bot" }, body: `<!-- chusai state=needs-human head=${p.head} main=${"c".repeat(40)} -->` }] : [] },
        },
      ]),
    ),
  });
  const pre = (o: Partial<Parameters<typeof fake>[0]> = {}, pulls = [openPull(6, H)], ci = "SUCCESS") =>
    minor({ subs: [hubOpen(pulls)], pull: { draft: true, requested_reviewers: [] }, premerge: { heads: heads(pulls.map((p) => ({ number: p.number, head: p.headRefOid, ci }))) }, ...o });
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
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    const status = epicStatus(gh);
    assert.equal(status.state, "pending");
    assert.match(status.description, /@4rna-y）の Approve を待つ/);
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

  it("condition 10: waits while Chusai asks a person about a sub PR's head, and names it (#1939)", async () => {
    const gh = pre({ premerge: { heads: heads([{ number: 6, head: H, chusai: true }]) } });
    assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
    assert.match((gh.patched("/pulls/9")[0] as { body: string }).body, /4rtofl\/Gasho\.Hub#6 で Chusai が main の取り込みに人の判断を求めている/);
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
  });

  it("approved, it puts epic-approved on the sub PRs (plan shows it), and still does not pass while it points at them", async () => {
    const approved = { pull: { draft: false, requested_reviewers: [] }, reviews: [review("4rna-y")] };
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

  it("approved, it keeps the sub PRs out of main while the site has no pull request, and lets them go once it has (#1761)", async () => {
    for (const [site, step] of [[siteSub(), undefined], [siteSub([sitePull()]), "success"]] as const) {
      const gh = pre({
        parents: [issue(73, ["bump:minor", "site"], 2)],
        subs: [hubOpen([openPull(6, H)]), site],
        pull: { draft: false, requested_reviewers: [] },
        reviews: [review("4rna-y")],
      });
      const p = await run("workflow_run", ciDone, gh.route, {}, ["plan", "73"]);
      assert.equal(p.code, 0, p.stderr);
      assert.equal(/would set epic-approved of 4rtofl\/Gasho\.Hub#6 at 4444444 to (\w+)/.exec(p.stdout)?.[1], step);
      assert.match(p.stdout, step ? /would set epic-acceptance on fffffff: pending 承認済み。sub PR を main に入れるのを待つ/ : /would set epic-acceptance on fffffff: failure 閉じる PR の無いサイトの sub-issue がある/);
    }
  });

  it("keeps in the body when it first saw it approved with what it holds, and the status it wrote, for the stage (#1049)", async () => {
    const approved = { pull: { draft: false, requested_reviewers: [] }, reviews: [review("4rna-y")] };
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
      { pull: { draft: false, requested_reviewers: [], body: line }, reviews: [review("4rna-y", "CHANGES_REQUESTED")] },
      { pull: { draft: false, requested_reviewers: [], body: line, labels: [{ name: "hold" }] }, reviews: [review("4rna-y")] },
    ]) {
      const gh = pre(o);
      assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
      const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
      assert.equal(parseApprovedState(body), undefined, JSON.stringify(o));
    }
  });

  it("says in the body and the status what it waits for when the App may not write the sub PRs' epic-approved", async () => {
    const gh = pre({ pull: { draft: false, requested_reviewers: [] }, reviews: [review("4rna-y")] });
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
      reviews: [review("4rna-y", "CHANGES_REQUESTED")],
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
      pre({ pull: { draft: false, requested_reviewers: [], body }, reviews: [review("4rna-y", "APPROVED", OLD)], files, premerge: { heads: heads([{ number: 6, head: H2 }]) } }, [openPull(6, H2)]);
    const same = after([{ ...SMALL[0], patch: "@@ -40,2 +40,3 @@ other context\n ctx\n+x" }]);
    const r = await run("workflow_run", ciDone, same.route, {}, ["plan", "73"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /承認済み。sub PR を main に入れるのを待つ/, "same lines added: the approval stands");
    assert.match(r.stdout, /would set epic-approved of 4rtofl\/Gasho\.Hub#6 at 5555555 to success/);
    const changed = after([{ ...SMALL[0], patch: "@@ -1 +1 @@\n+y" }]);
    const c = await run("workflow_run", ciDone, changed.route, {}, ["plan", "73"]);
    assert.equal(c.code, 0, c.stderr);
    assert.doesNotMatch(c.stdout, /承認済み/);
    assert.match(c.stdout, /would ask @4rna-y for a review/);
  });

  it("once the sub PR is on main, it points at the merge commit, counts the approval of the same diff, and passes", async () => {
    const first = pre({ pull: { draft: false, requested_reviewers: [] } });
    assert.equal((await run("workflow_run", ciDone, first.route)).code, 0);
    const body = (first.patched("/pulls/9")[0] as { body: string }).body.replaceAll(NEW, OLD);
    const merged = minor({ subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [], body }, reviews: [review("4rna-y", "APPROVED", OLD)], premerge: {} });
    const r = await run("workflow_run", ciDone, merged.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((merged.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), ["1".repeat(40)]);
    assert.deepEqual(epicStatus(merged), { state: "success", description: APPROVED });
    assert.ok(!merged.queries.some((q) => q.includes("statusCheckRollup")), "no open sub PR: no heads to read");
  });

  it("a bump:patch parent whose open sub PRs change nothing under .ael/ reads only their files, and points at main's commits only, as before", async () => {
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

  // #1202, #2057: a bump:patch parent whose open sub PR loosens .ael/, or may, goes as a parent that waits for an approval.
  // Gasho.Hub's tree is not there to read here, so that a change of .ael/ may loosen it
  const AEL = [...SMALL, { filename: ".ael/hub.k", status: "modified", additions: 2, deletions: 0, patch: "@@ -1 +1 @@\n+component Hub {" }];
  const patchAel = (o: Partial<Parameters<typeof fake>[0]> = {}, pulls = [openPull(6, H)]) =>
    fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubOpen(pulls)], pull: { draft: true, requested_reviewers: [] }, files: AEL, premerge: { heads: heads(pulls.map((p) => ({ number: p.number, head: p.headRefOid }))) }, ...o });

  it("condition 4: a bump:patch parent whose open sub PR changes .ael/ in a way that cannot be told points at its head, asks the code owners and does not pass (#1202)", async () => {
    const gh = patchAel();
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`)[0] as { tree: { sha: string }[] }).tree.map((t) => t.sha), [H]);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /`bump:patch` ですが、`\.ael\/` の禁じる依存を緩めるか、緩めるかどうかを bot が判断できない sub PR（4rtofl\/Gasho\.Hub#6：[^）]*読めない[^）]*）があるので、承認の要る Epic と同じに扱います/);
    assert.match(body, /`\.ael\/` を緩めうる sub PR があるので、sub-issue がすべてそろうと、bot が CODEOWNERS にレビューを依頼します/);
    assert.doesNotMatch(body, /自動でマージします/);
    assert.ok(gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    assert.deepEqual(gh.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    const status = epicStatus(gh);
    assert.equal(status.state, "pending");
    assert.match(status.description, /4rna-y/);
    assert.deepEqual(hubStatuses(gh), [], "not approved: the sub PR is left pending");
  });

  /** Gasho.Hub with a spec at the head of #6, which the sub PR's change of `.ael/hub.k` made (#2057). */
  const withSpec = (route: Route, text: string): Route => (req, path, body) => {
    if (path === `/repos/4rtofl/Gasho.Hub/git/trees/${H}?recursive=1`) return { body: { truncated: false, tree: [".ael/hub.k", "old.go", "new.go"].map((p) => ({ path: p, type: "blob", mode: "100644" })) } };
    if (path === `/repos/4rtofl/Gasho.Hub/contents/.ael/hub.k?ref=${H}`) return { body: text };
    return route(req, path, body);
  };
  const OWNS = `impl.Bind(ref.component("hub")) {owns = [impl.glob("new.go")]}`;
  const HUB_K = `import ael\nael.Component("web") {}\nael.Component("hub") {forbids = [ref.component("web")]}\n`;
  const ownsOnly = [{ filename: ".ael/hub.k", status: "modified", additions: 1, deletions: 0, patch: `@@ -3 +3,2 @@\n ael.Component("hub") {forbids = [ref.component("web")]}\n+${OWNS}` }, { filename: "new.go", status: "added", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+x" }];

  it("condition 1: a bump:patch parent whose open sub PR only adds a file to owns goes on main's commits only (#2057)", async () => {
    const gh = patchAel({ files: ownsOnly });
    const r = await run("workflow_run", ciDone, withSpec(gh.route, `${HUB_K}${OWNS}\n`));
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`) as unknown[]).length, 0, "nothing to move");
    assert.ok(!gh.mutations.some((m) => m.includes("markPullRequestReadyForReview")));
    assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[]).map((p) => p.body).join(), /承認の要る Epic と同じ/);
  });

  it("condition 1: lets go such a sub PR that waited under the rule before #2057", async () => {
    const waiting = { state: "PENDING", description: "Epic の PR #9 の承認を待つ" };
    const gh = patchAel({ files: ownsOnly, premerge: { heads: heads([{ number: 6, head: H, approved: waiting }]) } });
    const did: string[] = [];
    const r = await run("workflow_run", ciDone, withSpec(withSubPr(gh, ["bump:patch"], did, 2), `${HUB_K}${OWNS}\n`), { SUB_PR_TOKEN: "triage" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(did, ["status success", "enable"]);
  });

  it("condition 2: a bump:patch parent whose open sub PR takes a forbids item out waits, and its pull request says why (#2057)", async () => {
    const files = [{ filename: ".ael/hub.k", status: "modified", additions: 1, deletions: 1, patch: `@@ -3 +3 @@\n-ael.Component("hub") {forbids = [ref.component("web")]}\n+ael.Component("hub") {}` }];
    const gh = patchAel({ files });
    const r = await run("workflow_run", ciDone, withSpec(gh.route, HUB_K.replace("forbids = [ref.component(\"web\")]", "")));
    assert.equal(r.code, 0, r.stderr);
    assert.match((gh.patched("/pulls/9") as { body: string }[])[0].body, /sub PR（4rtofl\/Gasho\.Hub#6：[^）]*`hub`[^）]*`web`[^）]*）/);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    assert.equal(epicStatus(gh).state, "pending");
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

  // #1741: under the former rules the sub PRs of a bump:patch + ui-ux parent waited too. The sub PR bot sees one again
  // only when something happens to it, so the Epic bot looks at those left with epic-approved pending.
  const patchUiux = (approved: { state: string; description: string }, o: Partial<Parameters<typeof fake>[0]> = {}) =>
    fake({ parents: [issue(73, ["bump:patch", "ui-ux"], 1)], subs: [hubOpen([openPull(6, H)])], pull: { draft: true, labels: [{ name: "review:ui-ux" }], requested_reviewers: [], body: formerBody("yu1sh") }, files: SMALL, premerge: { heads: heads([{ number: 6, head: H, approved }]) }, ...o });
  const WAITING = { state: "PENDING", description: "Epic の PR #9 の承認を待つ" };
  /** Answers what the sub PR bot (scripts/sub-pr/run.ts) asks of Gasho.Hub#6 with the Triage token, and the rest as gh does. */
  const withSubPr = (gh: ReturnType<typeof fake>, labels: string[], did: string[], changedFiles = 1): Route => (req, path, body) => {
    if (!req.headers.authorization?.includes("triage")) return gh.route(req, path, body);
    const REPO = "4rtofl/Gasho.Hub";
    if (path === "/graphql") {
      const q: string = JSON.parse(body).query;
      if (q.includes("enablePullRequestAutoMerge")) return did.push("enable"), { body: { data: {} } };
      const parent = { number: 73, repository: { nameWithOwner: "4rtofl/Gasho.Epic" }, labels: { nodes: labels.map((name) => ({ name })) } };
      return { body: { data: { repository: { nameWithOwner: REPO, defaultBranchRef: { name: "main" }, pullRequest: { id: "PR_6", number: 6, state: "OPEN", isDraft: false, baseRefName: "main", headRefOid: H, changedFiles, body: null, headRepository: { nameWithOwner: REPO }, labels: { nodes: [] }, autoMergeRequest: null, closingIssuesReferences: { totalCount: 1, nodes: [{ number: 5, repository: { nameWithOwner: REPO }, parent }] } } } } } };
    }
    if (path === `/repos/${REPO}/commits/${H}/status`) return { body: { statuses: [{ context: "epic-approved", state: "pending", description: WAITING.description }] } };
    if (path === `/repos/${REPO}/statuses/${H}`) return did.push(`status ${JSON.parse(body).state}`), { body: {} };
    return gh.route(req, path, body);
  };

  it("lets go the open sub PRs of a bump:patch + ui-ux parent that waited under the former rules (#1741)", async () => {
    const gh = patchUiux(WAITING);
    const did: string[] = [];
    const r = await run("workflow_run", ciDone, withSubPr(gh, ["bump:patch", "ui-ux"], did), { SUB_PR_TOKEN: "triage" });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(did, ["status success", "enable"], "as the sub PR bot does for a sub PR that waits for nothing");
    assert.deepEqual((gh.posted(`${EPIC}/git/trees`) as unknown[]).length, 0, "points at main's commits only");
    assert.deepEqual(takenOff(gh), ["review:ui-ux"]);
    assert.doesNotMatch((gh.patched("/pulls/9") as { body: string }[])[0].body, /承認の要る Epic/);
  });

  it("does so only for a pending one, of a parent that has ui-ux, and goes on without the token or the permission (#1741)", async () => {
    const free = { state: "SUCCESS", description: "Epic の PR の承認は要らない" };
    for (const [gh, extra] of [
      [patchUiux(free), { SUB_PR_TOKEN: "triage" }],
      [patchUiux(WAITING), {}],
    ] as const) {
      const did: string[] = [];
      const r = await run("workflow_run", ciDone, withSubPr(gh, ["bump:patch", "ui-ux"], did), extra);
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(did, []);
    }
    const plain = patchUiux(WAITING, { parents: [issue(73, ["bump:patch"], 1)] });
    assert.equal((await run("workflow_run", ciDone, plain.route, { SUB_PR_TOKEN: "triage" })).code, 0);
    assert.ok(!plain.queries.some((q) => q.includes("statusCheckRollup")), "no request for a parent without ui-ux");
    const refused = patchUiux(WAITING);
    const route: Route = (req, path, body) =>
      req.headers.authorization?.includes("triage") ? { status: 403, body: { message: "Resource not accessible by integration" } } : refused.route(req, path, body);
    const r = await run("workflow_run", ciDone, route, { SUB_PR_TOKEN: "triage" });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /::warning::[^\n]*4rtofl\/Gasho\.Hub#6/);
    assert.equal(epicStatus(refused).state, "pending", "the run went on to the end");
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

  // ---- The approvals of a parent whose sub PRs are stacked, run after run (#1780, #1781) ----

  /** A sub PR of Gasho.Hub in the stack below: its files are what counts of it (content.ts diffKey). */
  type StackPull = { issue: number; head: string; base: string; ci: string; line: string; under?: string; merged?: string; approved?: string; big?: { sha?: string }; draft?: boolean; changes?: boolean; stuck?: "failed" | "needs-human"; conflict?: boolean; conflictUnknown?: boolean; skipBy?: string };
  /**
   * Gasho.Epic with #73 (bump:minor) and its stack in Gasho.Hub (#6, #7 on it, #8 on top), whose state stays from one run
   * to the next: main, the commits and the head of epic/73, the pull request's body, the reviews, and the sub PRs'
   * epic-approved. A test changes it, then steps.
   */
  function stack() {
    const sha = (text: string) => createHash("sha1").update(text).digest("hex");
    const commits = new Map<string, { message: string; tree: string; parents: string[] }>([[NEW, { message: "old", tree: TREE, parents: [OLD_MAIN] }]]);
    const pr = (number: number, issue: number, base: string): StackPull => ({ issue, head: sha(`#${number}`), base, ci: "SUCCESS", line: `line of ${number}` });
    const treeOf = (main: string) => sha(`tree of ${main}`);
    const w = {
      main: MAIN,
      /** main's commits, newest first, and where its gitlink of Gasho.Hub is. */
      history: [MAIN, OLD_MAIN],
      hub: OLD,
      head: NEW,
      body: "",
      reviews: [] as ReturnType<typeof review>[],
      pulls: { 6: pr(6, 5, "main"), 7: pr(7, 15, "feat/6"), 8: pr(8, 25, "feat/7") } as Record<number, StackPull>,
      labels: ["bump:minor"],
      /** How the workflow that calls Chusai answers, and what it was asked (#1938). */
      dispatch: { status: 204 } as Reply,
      calls: [] as unknown[],
      /** The sub PRs with chusai:skip on. */
      skipped: () => Object.entries(w.pulls).filter(([, p]) => !p.merged && p.skipBy).map(([n]) => Number(n)),
      /** The Epic pull request is a draft, its labels, and whom the bot asked for a review and has no answer of (#1936). */
      draft: false,
      on: [] as string[],
      requested: [] as string[],
      /** The bot's request stays from one run to the next (GitHub keeps it until the person reviews). */
      keepRequests: false,
      /** The body cannot be written: the run fails after it moved the head. */
      bodyFails: false,
      /** What GitHub lists of each branch of Gasho.Hub (#1939), newest first; its answer instead, when it refuses. */
      activity: {} as Record<string, Activity[]>,
      activityFails: undefined as Reply | undefined,
      /** The comments on the Epic pull request (#1939). */
      comments: [{ id: 1, body: "<!-- gasho-epic-chusai -->\na person's copy", user: { login: "yu1sh", type: "User" } }] as { id: number; body: string; user: { login: string; type: string } }[],
      commits,
      files: (number: number) => {
        const { line, under, big, merged } = w.pulls[number];
        const lines: { filename: string; status: string; additions: number; deletions: number; patch?: string; sha?: string }[] = [line, ...(under ? [under] : [])].map((l) => ({ filename: `go/${l}.go`, status: "modified", additions: 1, deletions: 0, patch: `@@ -1 +1 @@\n+${l}` }));
        // A file GitHub leaves out of a large diff: no patch, and its lines counted only in the merge commit (Plugins#475)
        return big ? [...lines, { filename: `go/${number}.json`, status: "added", additions: merged ? 330 : 0, deletions: 0, ...big }] : lines;
      },
      /** A person approves the head as it is now. */
      approve: () => void w.reviews.push(review("4rna-y", "APPROVED", w.head)),
      /** Gasho.Epic's main moves. */
      moveMain: () => void w.history.unshift((w.main = sha(`main after ${w.main}`))),
      /** Another Epic pull request goes into main, and moves Gasho.Hub there: #73 moves it from elsewhere now. */
      moveHub() {
        w.moveMain();
        w.hub = sha(`Gasho.Hub at ${w.main}`);
      },
      /** A push to a sub PR: a new head, and its checks run; with a line, what it changes is another. By a person, or by. */
      push(number: number, line?: string, by = "yu1sh") {
        const p = w.pulls[number];
        (w.activity[`feat/${number}`] ??= []).unshift({ before: p.head, after: sha(`${p.head} pushed`), activity_type: "push", actor: { login: by } });
        Object.assign(p, { head: sha(`${p.head} pushed`), ci: "PENDING", approved: undefined, under: undefined, line: line ?? p.line });
      },
      pass: () => void Object.values(w.pulls).forEach((p) => (p.ci = "SUCCESS")),
      /**
       * The bottom sub PR goes into main, and the one on it is on main now: until it takes main in, its files on GitHub
       * have the lines of the one under it too (the squash commit is not in it).
       */
      merge(number: number) {
        w.pulls[number].merged = sha(`merge of #${number}`);
        (w.activity[`feat/${number}`] ??= []).unshift({ before: w.pulls[number].head, after: "0".repeat(40), activity_type: "branch_deletion", actor: { login: "gasho-triage[bot]" } });
        for (const p of Object.values(w.pulls)) if (p.base === `feat/${number}`) Object.assign(p, { base: "main", under: w.pulls[number].line });
      },
      rows: () => Object.fromEntries(parseContentKeys(w.body).map((k) => [k.commit, k.key])),
      /** The sub PRs not on main whose epic-approved is success. */
      free: () => Object.entries(w.pulls).filter(([, p]) => !p.merged && p.approved === "success").map(([n]) => Number(n)),
      async step(args: string[] = []) {
        const all = Object.entries(w.pulls).map(([n, p]) => ({ ...p, number: Number(n) }));
        const open = all.filter((p) => !p.merged);
        const subs = all.map((p) => {
          if (!p.merged) return hubOpen([openPull(p.number, p.head, { base: p.base, draft: p.draft })], p.issue);
          const closer = { __typename: "PullRequest", number: p.number, merged: true, mergedAt: "2026-12-08T00:00:00Z", baseRefName: "main", headRefOid: p.head, mergeCommit: { oid: p.merged } };
          return { ...hubSub("CLOSED"), number: p.issue, timelineItems: { nodes: [{ closer }] } };
        });
        const approved = (p: StackPull) => (p.approved ? { state: p.approved.toUpperCase(), description: p.approved === "success" ? "Epic の PR #9 が承認された" : "Epic の PR #9 の承認を待つ" } : undefined);
        const gh = fake({
          parents: [issue(73, w.labels, all.length)],
          subs,
          pull: { draft: w.draft, labels: w.on.map((name) => ({ name })), requested_reviewers: w.requested.map((login) => ({ login })), body: w.body, head: { sha: w.head, ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } },
          reviews: w.reviews,
          premerge: { heads: heads(open.map((p) => ({ number: p.number, head: p.head, ci: p.ci, approved: approved(p), changes: p.changes, stuck: p.stuck, conflict: p.conflict, conflictUnknown: p.conflictUnknown, skipBy: p.skipBy }))) },
        });
        const statuses: { state: string; description: string }[] = [];
        const from = w.head;
        const r = await run("workflow_run", ciDone, (req, path, body) => {
          const json = body ? JSON.parse(body) : undefined;
          const HUB_REPO = "/repos/4rtofl/Gasho.Hub";
          // What the sub PR bot (scripts/sub-pr/run.ts) asks of a sub PR, and writes
          const at = all.find((p) => path === `${HUB_REPO}/statuses/${p.head}`);
          if (at && req.method === "POST") return (w.pulls[at.number].approved = json.state), { body: {} };
          // chusai:skip on the sub PRs, and the calls of Chusai (#1938)
          const labels = /^\/repos\/4rtofl\/Gasho\.Hub\/issues\/(\d+)\/labels/.exec(path);
          if (labels && req.headers.authorization?.includes("triage")) {
            if (req.method === "POST") assert.deepEqual(json, { labels: ["chusai:skip"] });
            else assert.ok(req.method === "DELETE" && path.endsWith("/labels/chusai%3Askip"), path);
            w.pulls[Number(labels[1])].skipBy = req.method === "POST" ? "gasho-triage" : undefined;
            return { body: [] };
          }
          if (path === CHUSAI_DISPATCH) {
            assert.match(req.headers.authorization ?? "", /actions/);
            w.calls.push(json);
            return w.dispatch;
          }
          const files = /\/pulls\/(\d+)\/files/.exec(path);
          if (files) return { body: w.files(Number(files[1])) };
          if (path.startsWith(`${HUB_REPO}/rules/branches/feat`)) return { body: [] };
          const branch = /\/activity\?ref=([^&]+)&per_page=100$/.exec(path);
          if (branch) return w.activityFails ?? { body: w.activity[decodeURIComponent(branch[1]).replace("refs/heads/", "")] ?? [] };
          if (path.startsWith(`${EPIC}/issues/9/comments`)) {
            if (req.method === "POST") w.comments.push({ id: w.comments.length + 1, body: json.body, user: { login: "gasho-epic[bot]", type: "Bot" } });
            return { body: w.comments };
          }
          const comment = w.comments.find((c) => path === `${EPIC}/issues/comments/${c.id}`);
          if (comment && req.method === "PATCH") return (comment.body = json.body), { body: {} };
          if (path.startsWith(`${HUB_REPO}/compare/`) && path.endsWith("...1111111")) return { body: { status: "identical" } };
          const asked = all.find((p) => path === `${HUB_REPO}/commits/${p.head}/status`);
          if (asked) {
            const now = approved(w.pulls[asked.number]);
            return { body: { statuses: now ? [{ context: "epic-approved", state: now.state.toLowerCase(), description: now.description }] : [] } };
          }
          if (path === `${EPIC}/pulls?state=open&head=4rtofl:epic%2F73`) return { body: [{ number: 9, html_url: "https://github.com/4rtofl/Gasho.Epic/pull/9" }] };
          if (path === `${EPIC}/dispatches`) return { body: {} };
          if (req.headers.authorization?.includes("triage") && path === "/graphql") {
            if (json.query.trim().startsWith("mutation")) return { body: { data: {} } };
            const p = all.find((p) => p.number === json.variables.number)!;
            const nameWithOwner = "4rtofl/Gasho.Hub";
            const parent = { number: 73, repository: { nameWithOwner: "4rtofl/Gasho.Epic" }, labels: { nodes: w.labels.map((name) => ({ name })) } };
            return { body: { data: { repository: { nameWithOwner, defaultBranchRef: { name: "main" }, pullRequest: { id: `PR_${p.number}`, number: p.number, state: "OPEN", isDraft: false, baseRefName: p.base, headRefOid: p.head, changedFiles: 1, body: null, headRepository: { nameWithOwner }, labels: { nodes: [] }, autoMergeRequest: null, closingIssuesReferences: { totalCount: 1, nodes: [{ number: p.issue, repository: { nameWithOwner }, parent }] } } } } } };
          }
          const merged = all.find((p) => p.merged && path === `${HUB_REPO}/commits/${p.merged}`);
          if (merged) return { body: { files: w.files(merged.number) } };
          // The branch, its commits and the body, kept for the next run
          if (path === `${EPIC}/git/ref/heads/main`) return { body: { object: { sha: w.main } } };
          if (path === `${EPIC}/git/commits/${w.main}`) return { body: { tree: { sha: treeOf(w.main) } } };
          if (path === `${EPIC}/commits?sha=${w.main}&per_page=100&page=1`) return { body: w.history.map((c) => ({ sha: c, commit: { tree: { sha: treeOf(c) } } })) };
          if (path.startsWith(`${EPIC}/git/trees/`) && req.method === "GET") return { body: { tree: [{ path: "Gasho.Hub", mode: "160000", sha: w.hub }] } };
          if (path.startsWith(`${HUB_REPO}/compare/${w.hub}...`)) return { body: { status: "ahead", total_commits: 1, commits: [{ sha: path.split("...")[1] }] } };
          if (path === `${EPIC}/git/ref/heads/epic/73`) return { body: { object: { sha: w.head } } };
          const commit = commits.get(path.slice(`${EPIC}/git/commits/`.length));
          if (commit) return { body: { sha: path.split("/").at(-1), message: commit.message, tree: { sha: commit.tree }, parents: commit.parents.map((sha) => ({ sha })) } };
          if (path === `${EPIC}/git/trees` && req.method === "POST") return { body: { sha: sha(body) } };
          if (path === `${EPIC}/git/commits` && req.method === "POST") {
            const made = sha(`commit ${commits.size}`);
            commits.set(made, json);
            return { body: { sha: made } };
          }
          if (path === `${EPIC}/git/refs/heads/epic/73`) return (w.head = json.sha), { body: {} };
          if (path === `${EPIC}/pulls/9` && req.method === "PATCH") {
            if (w.bodyFails) return { status: 502, body: { message: "Bad Gateway" } };
            w.body = json.body;
            return { body: {} };
          }
          if (path.startsWith(`${EPIC}/commits/${w.head}/statuses`)) return { body: [] };
          if (path === `${EPIC}/statuses/${w.head}`) return statuses.push(json), { body: {} };
          return gh.route(req, path.replaceAll(w.main, MAIN), body);
        }, { SUB_PR_TOKEN: "triage", CHUSAI_TOKEN: "actions" }, args);
        if (!w.bodyFails) assert.equal(r.code, 0, r.stderr);
        const asked4rna = gh.posted("/requested_reviewers").length > 0;
        const turned = gh.mutations.flatMap((m) => /markPullRequestReadyForReview|convertPullRequestToDraft/.exec(m)?.[0] ?? []);
        if (turned.length > 0) w.draft = turned.at(-1) === "convertPullRequestToDraft";
        for (const { reviewers } of gh.deleted("/requested_reviewers") as { reviewers: string[] }[]) w.requested = w.requested.filter((u) => !reviewers.includes(u));
        if (w.keepRequests && asked4rna) w.requested = ["4rna-y"];
        for (const { labels } of gh.posted(`${EPIC}/issues/9/labels`) as { labels: string[] }[]) w.on.push(...labels);
        w.on = w.on.filter((name) => !gh.asked().some((a) => a.method === "DELETE" && a.path === `${EPIC}/issues/9/labels/${encodeURIComponent(name)}`));
        return { ...r, status: statuses.at(-1), rebuilt: w.head !== from, asked4rna, turned };
      },
    };
    return w;
  }
  /** The stack once its first run is done and 4rna-y approved what it holds; the run after it let the sub PRs go. */
  async function approvedStack(bigs: Record<number, { sha?: string }> = {}) {
    const w = stack();
    for (const [n, big] of Object.entries(bigs)) w.pulls[Number(n)].big = big;
    await w.step();
    w.approve();
    const r = await w.step();
    assert.equal(r.rebuilt, false);
    assert.deepEqual(w.free(), [6, 7, 8]);
    return { w, at: w.head, key: w.rows()[w.head] };
  }

  it("condition 1: writing the table while the sub PRs' checks run keeps the key of the head's diffs (#1781)", async () => {
    const { w, at, key } = await approvedStack();
    w.merge(6);
    w.push(7);
    for (let i = 0; i < 2; i++) {
      const r = await w.step();
      assert.equal(r.rebuilt, false, "the top sub PR stays, and so does the head");
      assert.match(r.status!.description, /^承認済み。.*Gasho\.Hub#7（必須のチェックを待っている）/);
      assert.equal(w.rows()[at], key);
    }
  });

  it("condition 2: counts the approval once the checks pass, though the head was built again meanwhile (#1781)", async () => {
    const { w, at, key } = await approvedStack();
    w.push(7);
    await w.step();
    for (let i = 0; i < 2; i++) {
      w.moveHub();
      assert.equal((await w.step()).rebuilt, true);
    }
    assert.notEqual(w.head, at);
    w.pass();
    const r = await w.step();
    assert.match(r.status!.description, /^承認済み。/);
    assert.equal(r.asked4rna, false);
    assert.equal(w.rows()[w.head], key);
    assert.deepEqual(w.free(), [6, 7, 8]);
  });

  it("condition 3: does not count the approval once a sub PR's diff changed (#1781)", async () => {
    const { w, key } = await approvedStack();
    w.push(8, "another line");
    await w.step();
    w.moveHub();
    await w.step();
    w.pass();
    const r = await w.step();
    assert.match(r.status!.description, /Approve を待つ/);
    assert.equal(r.asked4rna, true);
    assert.notEqual(w.rows()[w.head], key);
    assert.deepEqual(w.free(), []);
  });

  it("condition 4: nor when only a sub PR under the top one changed, which leaves the submodule where it was (#1781)", async () => {
    // Seen while its checks run, or only once they passed
    for (const seen of [true, false]) {
      const { w, at, key } = await approvedStack();
      w.push(6, "another line");
      if (seen) assert.equal((await w.step()).rebuilt, false, "nothing to tell the change by until the checks pass");
      w.pass();
      const r = await w.step();
      assert.equal(r.rebuilt, true, "a head of its own for what it holds now");
      assert.match(r.status!.description, /Approve を待つ/);
      assert.equal(r.asked4rna, true);
      assert.deepEqual(w.free(), []);
      assert.equal(w.rows()[at], key, "the approved commit keeps what it held");
      assert.notEqual(w.rows()[w.head], key);
      const again = await w.step();
      assert.equal(again.rebuilt, false, "once");
      assert.deepEqual(w.free(), []);
      w.approve();
      assert.match((await w.step()).status!.description, /^承認済み。/);
      assert.deepEqual(w.free(), [6, 7, 8]);
    }
  });

  it("condition 4: a bump:patch parent whose sub PRs change .ael/ goes the same way (#1781)", async () => {
    const w = stack();
    w.labels = ["bump:patch"];
    const files = w.files;
    w.files = (n) => files(n).map((f) => ({ ...f, filename: `.ael/${n}.k` }));
    await w.step();
    w.approve();
    await w.step();
    assert.deepEqual(w.free(), [6, 7, 8]);
    w.push(6, "another line");
    w.pass();
    assert.equal((await w.step()).rebuilt, true);
    assert.deepEqual(w.free(), []);
  });

  it("condition 4: a run that ended after it moved the head, before it wrote the body, is made up for by the next one (#1781)", async () => {
    const { w, at, key } = await approvedStack();
    w.push(6, "another line");
    w.pass();
    w.bodyFails = true;
    const failed = await w.step();
    assert.equal(failed.code, 1);
    assert.equal(failed.rebuilt, true);
    w.bodyFails = false;
    const r = await w.step();
    assert.equal(r.rebuilt, false, "it is not built over and over");
    assert.match(r.status!.description, /Approve を待つ/);
    assert.equal(w.rows()[at], key);
    assert.notEqual(w.rows()[w.head], key);
    assert.deepEqual(w.free(), []);
  });

  /** The stack once #8 was pushed: its checks run, the head is new, and 4rna-y approved it already. */
  async function approvedEarly() {
    const w = stack();
    await w.step();
    w.push(8, "another line");
    assert.equal((await w.step()).rebuilt, true);
    w.approve();
    return w;
  }

  it("condition 4: nor an approval of a head given before the checks passed, once a sub PR under the top one changed (#1781)", async () => {
    const w = await approvedEarly();
    w.push(6, "yet another line");
    w.pass();
    const r = await w.step();
    assert.equal(r.rebuilt, true);
    assert.match(r.status!.description, /Approve を待つ/);
    assert.equal(r.asked4rna, true);
    assert.deepEqual(w.free(), []);
    assert.equal((await w.step()).rebuilt, false, "once");
    assert.deepEqual(w.free(), []);
  });

  it("condition 5: an approval of a head given before the checks passed counts when nothing was pushed since, on the same head (#1781)", async () => {
    const w = await approvedEarly();
    await w.step();
    w.pass();
    const r = await w.step();
    assert.equal(r.rebuilt, false);
    assert.match(r.status!.description, /^承認済み。/);
    assert.deepEqual(w.free(), [6, 7, 8]);
  });

  it("condition 4: plan says it would build the head again, and does not count the approval (#1781)", async () => {
    const { w } = await approvedStack();
    w.push(6, "another line");
    w.pass();
    const r = await w.step(["plan", "73"]);
    assert.equal(r.rebuilt, false);
    assert.match(r.stdout, /would ask @4rna-y for a review/);
    assert.doesNotMatch(r.stdout, /承認済み/);
  });

  it("condition 5: main taken into a sub PR, or a sub PR gone into main, builds no head of its own (#1781)", async () => {
    const { w, at } = await approvedStack();
    w.push(6);
    await w.step();
    w.pass();
    const taken = await w.step();
    assert.equal(taken.rebuilt, false);
    assert.match(taken.status!.description, /^承認済み。/);
    w.merge(6);
    const merged = await w.step();
    assert.equal(merged.rebuilt, false);
    assert.equal(w.head, at);
    assert.deepEqual(w.free(), [7, 8]);
  });

  it("condition 5: nor does a sub PR whose base went into main, though its files have those lines too until it takes main in (#1781)", async () => {
    const { w, at } = await approvedStack();
    w.merge(6);
    w.pulls[8].ci = "PENDING"; // not ready for a while: the diffs are not looked at
    assert.match((await w.step()).status!.description, /必須のチェックを待っている/);
    w.pass();
    const r = await w.step();
    assert.equal(r.rebuilt, false);
    assert.equal(w.head, at);
    assert.match(r.status!.description, /^承認済み。/);
    assert.deepEqual(w.free(), [7, 8]);
  });

  it("condition 6: every sub PR on main, an approval of a commit with the merge commits' key still counts (#1781)", async () => {
    const w = stack();
    for (const n of [6, 7, 8]) w.merge(n);
    const legacy = reviewKey(Object.entries(w.pulls).map(([n, p]) => ({ repo: "Gasho.Hub", number: Number(n), commit: p.merged! })));
    w.body = contentComment([{ commit: OLD, key: legacy }]);
    w.reviews = [review("4rna-y", "APPROVED", OLD)];
    assert.equal((await w.step()).status!.state, "success");
    w.body = contentComment([{ commit: OLD, key: "0".repeat(16) }]);
    assert.equal((await w.step()).status!.state, "pending");
  });

  it("condition 7: a sub PR that went into main at the head the approval saw keeps its key, whatever the merge commit lists (#1781)", async () => {
    // Seen at once, or once the checks of another ran meanwhile, with the head built again or not
    for (const [wait, move] of [[false, false], [true, false], [true, true]]) {
      const { w, key } = await approvedStack({ 6: {} });
      w.merge(6);
      const asked: string[] = [];
      if (wait) {
        w.pulls[8].ci = "PENDING";
        if (move) w.moveHub();
        asked.push(...(await w.step()).asked);
        w.pass();
      }
      const r = await w.step();
      assert.match(r.status!.description, /^承認済み。/);
      assert.equal(r.rebuilt, false);
      assert.deepEqual(w.free(), [7, 8]);
      w.moveHub();
      const later = await w.step();
      assert.match(later.status!.description, /^承認済み。/, "and from then on");
      assert.equal(w.rows()[w.head], key);
      assert.ok(![...asked, ...r.asked, ...later.asked].some((a) => a.endsWith(`/Gasho.Hub/commits/${w.pulls[6].merged}`)), "the merge commit is not read");
    }
  });

  it("condition 7: one that went into main at another head is read from the merge commit (#1781)", async () => {
    for (const [line, state] of [[undefined, /^承認済み。/], ["another line", /Approve を待つ/]] as const) {
      const { w } = await approvedStack();
      w.push(6, line);
      w.pass();
      w.merge(6);
      const r = await w.step();
      assert.match(r.status!.description, state);
      assert.ok(r.asked.some((a) => a.endsWith(`/Gasho.Hub/commits/${w.pulls[6].merged}`)));
    }
  });

  it("condition 8: does not count the approval once a file with no patch holds something else (#1781)", async () => {
    for (const n of [6, 8]) {
      const { w } = await approvedStack({ [n]: { sha: "b1" } });
      w.push(n);
      w.pass();
      assert.match((await w.step()).status!.description, /^承認済み。/, "main taken in: the file is the same");
      w.push(n);
      w.pulls[n].big = { sha: "b2" };
      w.pass();
      const r = await w.step();
      assert.equal(r.rebuilt, true);
      assert.match(r.status!.description, /Approve を待つ/);
      assert.deepEqual(w.free(), []);
    }
  });

  it("keeps the approval of the head whose key a run before #1781 wrote over with the merge commits' (#1781)", async () => {
    const { w, at } = await approvedStack();
    w.merge(6);
    // What that run left while the checks of #7 ran: the merge commits' key for the head, and no diffs
    w.body = contentComment([{ commit: at, key: reviewKey([{ repo: "Gasho.Hub", number: 6, commit: w.pulls[6].merged! }]) }]);
    const r = await w.step();
    assert.equal(r.rebuilt, false);
    assert.match(r.status!.description, /^承認済み。/);
    assert.deepEqual(w.free(), [7, 8]);
  });

  // #1932, #1936: a sub PR someone asked changes on keeps the review from being asked, and what the sub PRs wait for shows.
  describe("the requests for changes on the sub PRs, and what each waits for once approved (#1936)", () => {
    const READY = "markPullRequestReadyForReview";
    const BACK = "convertPullRequestToDraft";
    /** The stack as the bot first sees it: a draft. */
    const draftStack = () => Object.assign(stack(), { draft: true, keepRequests: true });
    /** The stack out of draft, with 4rna-y asked for a review and no approval yet. */
    async function askedStack() {
      const w = draftStack();
      const r = await w.step();
      assert.deepEqual([r.turned, r.asked4rna, w.requested, w.on], [[READY], true, ["4rna-y"], ["review:human"]]);
      return w;
    }

    it("condition 1: a request for changes on a sub PR alone keeps the draft, and no one is asked for a review", async () => {
      const w = draftStack();
      w.pulls[7].changes = true;
      const r = await w.step();
      assert.deepEqual([r.turned, r.asked4rna, w.draft, w.on], [[], false, true, []]);
    });

    it("condition 2: the checklist and epic-acceptance say which sub PRs wait for it, each of them", async () => {
      const w = draftStack();
      w.pulls[6].changes = w.pulls[8].changes = true;
      const r = await w.step();
      assert.match(w.body, /- \[ \] 4rtofl\/Gasho\.Hub#5：hub（4rtofl\/Gasho\.Hub#6 に変更依頼が残っている）/);
      assert.match(w.body, /- \[ \] 4rtofl\/Gasho\.Hub#15：hub（マージ前の 4rtofl\/Gasho\.Hub#7。/);
      assert.match(w.body, /- \[ \] 4rtofl\/Gasho\.Hub#25：hub（4rtofl\/Gasho\.Hub#8 に変更依頼が残っている）/);
      assert.deepEqual(r.status, { state: "pending", description: "そろった sub-issue：1/3（変更依頼が残っている：4rtofl/Gasho.Hub#6・4rtofl/Gasho.Hub#8）", context: "epic-acceptance", target_url: r.status && (r.status as any).target_url });
    });

    it("condition 3: once it is gone, the draft goes out and the review is asked for", async () => {
      const w = draftStack();
      w.pulls[7].changes = true;
      await w.step();
      w.pulls[7].changes = false;
      const r = await w.step();
      assert.deepEqual([r.turned, r.asked4rna, w.draft, w.on], [[READY], true, false, ["review:human"]]);
      assert.match(r.status!.description, /Approve を待つ/);
    });

    for (const [what, broken] of [["goes back to draft", "draft"], ["gets a request for changes", "changes"]] as const) {
      it(`condition 4: asked and not approved, a sub PR that ${what} turns the pull request back into a draft; mended, the review is asked for again`, async () => {
        const w = await askedStack();
        w.pulls[7][broken] = true;
        const back = await w.step();
        assert.deepEqual([back.turned, back.asked4rna, w.draft, w.requested, w.on], [[BACK], false, true, [], []]);
        assert.match(back.status!.description, broken === "draft" ? /4rtofl\/Gasho\.Hub#7 が Draft/ : /変更依頼が残っている：4rtofl\/Gasho\.Hub#7/);
        const still = await w.step();
        assert.deepEqual([still.turned, still.asked4rna], [[], false], "once is enough");
        w.pulls[7][broken] = false;
        const again = await w.step();
        assert.deepEqual([again.turned, again.asked4rna, w.draft, w.requested, w.on], [[READY], true, false, ["4rna-y"], ["review:human"]]);
      });
    }

    it("condition 4: it is asked for again though 4rna-y commented on the same content before", async () => {
      const w = await askedStack();
      w.requested = [];
      w.reviews.push(review("4rna-y", "COMMENTED", w.head));
      w.pulls[7].changes = true;
      assert.deepEqual((await w.step()).turned, [BACK]);
      w.pulls[7].changes = false;
      const again = await w.step();
      assert.deepEqual([again.turned, again.asked4rna], [[READY], true]);
    });

    it("condition 4: an approval of what a sub PR no longer holds does not keep the pull request out of draft", async () => {
      const { w } = await approvedStack();
      w.push(7, "another line");
      w.pulls[7].draft = true;
      const r = await w.step();
      assert.deepEqual(r.turned, [BACK]);
      assert.doesNotMatch(r.status!.description, /承認済み/);
    });

    it("condition 4: checks that run again turn nothing back", async () => {
      const w = await askedStack();
      w.push(7);
      const r = await w.step();
      assert.deepEqual([r.turned, w.draft, w.requested], [[], false, ["4rna-y"]]);
    });

    it("condition 4: plan says it would turn it back, and writes nothing", async () => {
      const w = await askedStack();
      w.pulls[7].changes = true;
      const r = await w.step(["plan", "73"]);
      assert.match(r.stdout, /would turn #9 back into a draft/);
      assert.deepEqual([r.turned, w.draft, w.requested], [[], false, ["4rna-y"]]);
    });

    it("condition 5: a sub PR in conflict with main holds the review back in nothing", async () => {
      const w = draftStack();
      w.pulls[6].conflict = true;
      const r = await w.step();
      assert.deepEqual([r.turned, r.asked4rna], [[READY], true]);
      assert.match(r.status!.description, /Approve を待つ/);
      assert.deepEqual((await w.step()).turned, [], "nor turns it back");
    });

    it("condition 6: approved, epic-acceptance and the body say what each sub PR waits for: a conflict, a request for changes, its checks", async () => {
      const { w } = await approvedStack();
      w.pulls[6].conflict = true;
      w.pulls[7].changes = true;
      const r = await w.step();
      assert.deepEqual(r.turned, [], "approved: it stays out of draft");
      assert.equal(r.status!.state, "pending");
      assert.equal(r.status!.description, "承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Hub#6（main と衝突している）・4rtofl/Gasho.Hub#7（変更依頼が残っている）・4rtofl/Gasho.Hub#8）");
      assert.match(w.body, /4rtofl\/Gasho\.Hub#5：hub（承認済み。main に入るのを待つ：4rtofl\/Gasho\.Hub#6（main と衝突している））/);
      assert.match(w.body, /4rtofl\/Gasho\.Hub#15：hub（承認済み。main に入るのを待つ：4rtofl\/Gasho\.Hub#7（変更依頼が残っている））/);
      assert.deepEqual(w.free(), [6, 7, 8], "what was let go stays so: a request for changes holds its own sub PR only");
      // Main taken in with nothing else changed: the checks run again, and the approval stands
      w.push(6);
      w.pulls[6].conflict = false;
      const c = await w.step();
      assert.deepEqual(c.turned, []);
      assert.match(c.status!.description, /^承認済み。sub PR を main に入れるのを待つ（残り：4rtofl\/Gasho\.Hub#6（必須のチェックを待っている）・4rtofl\/Gasho\.Hub#7（変更依頼が残っている）/);
      assert.match(w.body, /4rtofl\/Gasho\.Hub#6（必須のチェックを待つ：ci）/);
    });

    it("condition 6: a conflict with the sub PR below in the stack says so", async () => {
      const { w } = await approvedStack();
      w.pulls[7].conflict = true;
      assert.match((await w.step()).status!.description, /4rtofl\/Gasho\.Hub#7（下の sub PR と衝突している）/);
    });

    // Chusai failing on its own side (Gasho.GPUI#792 and #942, 2026-12-28) turned two Epic pull requests back into drafts
    it("condition 1: Chusai's own failure on a sub PR in conflict does not hold the review back (#1962)", async () => {
      const w = draftStack();
      Object.assign(w.pulls[6], { stuck: "failed", conflict: true });
      const r = await w.step();
      assert.deepEqual([r.turned, r.asked4rna, w.draft, w.on], [[READY], true, false, ["review:human"]]);
      assert.match(r.status!.description, /Approve を待つ/);
      assert.doesNotMatch(w.body, /に変更依頼が残っている/);
    });

    it("condition 2: nor turns it back into a draft when it comes after the review was asked for (#1962)", async () => {
      const w = await askedStack();
      Object.assign(w.pulls[6], { stuck: "failed", conflict: true });
      const r = await w.step();
      assert.deepEqual([r.turned, w.draft, w.requested, w.on], [[], false, ["4rna-y"], ["review:human"]]);
    });

    for (const [what, o] of [
      ["condition 3: a person's request for changes", { changes: true }],
      ["condition 4: Chusai asking a person", { stuck: "needs-human" }],
      ["condition 5: a person's request for changes beside Chusai's own failure", { changes: true, stuck: "failed" }],
    ] as const) {
      it(`${what} holds the review back, and turns it back into a draft, as before (#1962)`, async () => {
        const w = draftStack();
        Object.assign(w.pulls[6], o);
        const r = await w.step();
        assert.deepEqual([r.turned, r.asked4rna], [[], false]);
        assert.match(r.status!.description, /変更依頼が残っている：4rtofl\/Gasho\.Hub#6/);
        const asked = await askedStack();
        Object.assign(asked.pulls[6], o);
        assert.deepEqual((await asked.step()).turned, [BACK]);
      });
    }

    it("conditions 6 and 7: once approved, it says that Chusai failed on its side, and calls Chusai on the sub PR that conflicts (#1962)", async () => {
      const w = await askedStack();
      Object.assign(w.pulls[6], { stuck: "failed", conflict: true });
      await w.step();
      assert.deepEqual(w.calls, [], "not before the approval");
      w.approve();
      const r = await w.step();
      assert.match(r.status!.description, /^承認済み。.*Gasho\.Hub#6（main と衝突している、Chusai が衝突を解けなかった（Chusai の側の失敗））/);
      assert.match(w.body, /4rtofl\/Gasho\.Hub#6（main と衝突している、Chusai が衝突を解けなかった（Chusai の側の失敗））/);
      assert.doesNotMatch(r.status!.description, /変更依頼/);
      assert.deepEqual(w.calls, [{ ref: "main", inputs: { repository: "4rtofl/Gasho.Hub", "pull-request": "6" } }]);
    });

    it("an approval given while a sub PR waits for changes and the pull request is a draft lets no sub PR go", async () => {
      const w = draftStack();
      w.pulls[7].changes = true;
      await w.step();
      w.approve();
      const r = await w.step();
      assert.deepEqual([r.turned, w.free()], [[], []]);
      assert.match(r.status!.description, /変更依頼が残っている：4rtofl\/Gasho\.Hub#7/);
    });

    it("a bump:patch parent that waits for no approval reads none of it", async () => {
      const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubOpen([openPull(6, H)])], pull: { draft: true, requested_reviewers: [] }, premerge: { heads: heads([{ number: 6, head: H, changes: true }]) } });
      assert.equal((await run("workflow_run", ciDone, gh.route)).code, 0);
      assert.ok(!gh.queries.some((q) => q.includes("reviewDecision")));
      assert.equal(epicStatus(gh).description, "main に入った sub-issue：0/1");
    });
  });

  it("goes on by itself from the approval to the merge, though the head is built again while the next sub PR's checks run (#1780)", async () => {
    const { w, at } = await approvedStack();
    const letGo = async (left: number[]) => {
      const r = await w.step();
      assert.match(r.status!.description, /^承認済み。/, `left: ${left}`);
      assert.equal(r.asked4rna, false);
      assert.deepEqual(w.free(), left);
    };
    for (const [bottom, next, left] of [[6, 7, [7, 8]], [7, 8, [8]]] as const) {
      w.merge(bottom);
      w.push(next); // main taken in
      await w.step();
      w.moveHub();
      assert.equal((await w.step()).rebuilt, true);
      w.pass();
      await letGo([...left]);
    }
    w.merge(8);
    const done = await w.step();
    assert.equal(done.status!.state, "success");
    assert.match(done.status!.description, /@4rna-y が Approve した/);
    assert.deepEqual(w.reviews.map((r) => r.commit_id), [at], "approved once");
  });

  // ---- Chusai waits for the approval, and is called on the sub PRs that conflict then (#1938) ----

  const call = (number: number) => ({ ref: "main", inputs: { repository: "4rtofl/Gasho.Hub", "pull-request": String(number) } });

  it("condition 1: puts chusai:skip on the sub PRs that wait for the approval, a draft too, and once (#1938)", async () => {
    const w = stack();
    w.pulls[8].draft = true;
    await w.step();
    assert.deepEqual(w.skipped(), [6, 7, 8]);
    const again = await w.step();
    assert.ok(!again.asked.some((a) => /Gasho\.Hub\/(issues\/\d+\/)?labels/.test(a)), "on already");
    assert.deepEqual(w.calls, []);
  });

  it("condition 1: puts none on a sub PR of a bump:patch parent that waits for nothing, and on the one that changes .ael/ (#1938)", async () => {
    const free = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubOpen([openPull(6, H)])], pull: { draft: true }, files: SMALL, premerge: { heads: heads([{ number: 6, head: H }]) } });
    assert.equal((await run("workflow_run", ciDone, free.route, { SUB_PR_TOKEN: "triage" })).code, 0);
    assert.deepEqual(free.posted("/repos/4rtofl/Gasho.Hub/issues/6/labels"), []);
    const ael = patchAel();
    assert.equal((await run("workflow_run", ciDone, ael.route, { SUB_PR_TOKEN: "triage" })).code, 0);
    assert.deepEqual(ael.posted("/repos/4rtofl/Gasho.Hub/issues/6/labels"), [{ labels: ["chusai:skip"] }]);
  });

  it("condition 2: once approved, takes it off every sub PR of the Epic, the stacked ones too (#1938)", async () => {
    const { w } = await approvedStack();
    assert.deepEqual(w.skipped(), []);
  });

  it("condition 2: also off a sub PR whose parent no longer waits for an approval (#1938)", async () => {
    const w = stack();
    await w.step();
    assert.deepEqual(w.skipped(), [6, 7, 8]);
    w.labels = ["bump:patch"];
    w.pulls[7].skipBy = "a-person";
    await w.step();
    assert.deepEqual(w.skipped(), [7]);
    const r = await w.step();
    assert.equal(r.asked.filter((a) => a.includes("/labels/chusai")).length, 0, "nothing of the bot's left");
  });

  it("condition 3: leaves a chusai:skip a person put, and does not call Chusai there (#1938)", async () => {
    const w = stack();
    Object.assign(w.pulls[6], { skipBy: "a-person", conflict: true });
    await w.step();
    w.approve();
    await w.step();
    assert.deepEqual(w.skipped(), [6]);
    assert.deepEqual(w.calls, []);
  });

  it("condition 4: calls Chusai on the sub PR on main that conflicts when it is approved, once (#1938)", async () => {
    const w = stack();
    for (const n of [6, 7]) w.pulls[n].conflict = true; // #7 is stacked on #6: not called
    await w.step();
    assert.deepEqual(w.calls, []);
    w.approve();
    await w.step();
    assert.deepEqual(w.calls, [call(6)]);
    await w.step();
    await w.step();
    assert.equal(w.calls.length, 1, "the same head is not called again");
  });

  it("condition 4: looks again while GitHub has not worked out whether it conflicts (#1938)", async () => {
    const w = stack();
    w.pulls[6].conflictUnknown = true;
    await w.step();
    w.approve();
    await w.step();
    assert.deepEqual(w.calls, []);
    Object.assign(w.pulls[6], { conflict: true, conflictUnknown: false });
    await w.step();
    assert.deepEqual(w.calls, [call(6)]);
  });

  it("condition 5: does not call Chusai when no sub PR conflicts, nor for a conflict that comes after (#1938)", async () => {
    const { w } = await approvedStack();
    w.pulls[6].conflict = true; // main moved: the repository's chusai.yml resolves it
    await w.step();
    assert.deepEqual(w.calls, []);
  });

  it("condition 6: does not call Chusai while the Epic pull request has hold, and does once it is off (#1938)", async () => {
    const w = stack();
    w.pulls[6].conflict = true;
    await w.step();
    w.on.push(HOLD_LABEL);
    w.approve();
    await w.step();
    assert.deepEqual(w.calls, []);
    assert.deepEqual(w.skipped(), [6, 7, 8]);
    w.on = [];
    await w.step();
    assert.deepEqual(w.calls, [call(6)]);
    assert.deepEqual(w.skipped(), []);
  });

  it("condition 7: goes on to the end when the workflow that calls Chusai cannot be started, and tries again the next run (#1938)", async () => {
    const w = stack();
    w.pulls[6].conflict = true;
    await w.step();
    w.approve();
    for (const dispatch of [{ status: 404, body: { message: "Not Found" } }, { status: 422, body: { message: "Workflow does not have 'workflow_dispatch' trigger" } }, { status: 403, body: { message: "API rate limit exceeded" }, headers: { "x-ratelimit-remaining": "0" } }]) {
      w.dispatch = dispatch;
      const r = await w.step();
      assert.match(r.stdout, /::warning::[^\n]*4rtofl\/Gasho\.Hub#6[^\n]*Chusai/);
      assert.match(r.status!.description, /^承認済み。/);
      assert.deepEqual(w.free(), [6, 7, 8]);
    }
    w.dispatch = { status: 204 };
    await w.step();
    assert.equal(w.calls.length, 4);
    await w.step();
    assert.equal(w.calls.length, 4);
  });

  it("keeps chusai:skip off while the approval stands and only checks are waited for, though epic-approved is pending (#1938)", async () => {
    const { w } = await approvedStack();
    w.pulls[7].ci = "PENDING"; // its checks run again
    await w.step();
    assert.deepEqual(w.free(), []);
    assert.deepEqual(w.skipped(), []);
  });

  it("condition 1: keeps chusai:skip off while the checks run on what Chusai pushed, and does not call it again; a person's push puts it on (#1938)", async () => {
    const w = stack();
    w.pulls[6].conflict = true;
    await w.step();
    w.approve();
    await w.step();
    assert.deepEqual(w.calls, [call(6)]);
    w.push(6, "solved by Chusai", "chusai-bot[bot]");
    w.pulls[6].conflict = false;
    for (let i = 0; i < 2; i++) {
      await w.step();
      assert.deepEqual([w.free(), w.skipped()], [[], []], "epic-approved waits for the checks, chusai:skip does not");
    }
    w.pass();
    await w.step();
    assert.deepEqual([w.free(), w.skipped(), w.calls.length], [[6, 7, 8], [], 1]);
    w.push(6, "another line", "a-person");
    await w.step();
    assert.deepEqual(w.skipped(), [6, 7, 8]);
  });

  it("puts chusai:skip back on every sub PR once the approval no longer counts: a push, a request for changes (#1938)", async () => {
    for (const undo of ["push", "changes", "changes while checks run"]) {
      const { w } = await approvedStack();
      if (undo === "push") w.push(8, "another line");
      else w.reviews.push(review("4rna-y", "CHANGES_REQUESTED", w.head));
      if (undo === "changes while checks run") w.pulls[7].ci = "PENDING";
      await w.step();
      assert.deepEqual(w.skipped(), [6, 7, 8], undo);
    }
  });

  it("plan says what it would do with chusai:skip and Chusai, and writes nothing (#1938)", async () => {
    const w = stack();
    assert.match((await w.step(["plan", "73"])).stdout, /would label 4rtofl\/Gasho\.Hub#6 chusai:skip/);
    w.pulls[6].conflict = true;
    await w.step();
    w.approve();
    const { stdout } = await w.step(["plan", "73"]);
    assert.match(stdout, /would take chusai:skip off 4rtofl\/Gasho\.Hub#6/);
    assert.match(stdout, /would call Chusai on 4rtofl\/Gasho\.Hub#6/);
    assert.deepEqual([w.skipped(), w.calls], [[6, 7, 8], []]);
  });

  it("condition 1: the head stays when main moves, and the approval of it counts, then and once it is built again (#1808)", async () => {
    const { w, at, key } = await approvedStack();
    for (let i = 0; i < 2; i++) {
      w.moveMain();
      const r = await w.step();
      assert.equal(r.rebuilt, false);
      assert.match(r.status!.description, /^承認済み。/);
      assert.equal(r.asked4rna, false);
    }
    assert.equal(w.head, at);
    w.moveHub(); // another Epic pull request moved the same submodule first
    const again = await w.step();
    assert.equal(again.rebuilt, true);
    assert.deepEqual(w.commits.get(w.head)!.parents, [w.main]);
    assert.match(again.status!.description, /^承認済み。/);
    assert.equal(w.rows()[w.head], key);
    assert.deepEqual(w.reviews.map((r) => r.commit_id), [at], "approved once");
  });

  it("condition 5: a sub PR under the top one that changed builds the head again, though main moved too (#1808)", async () => {
    const { w } = await approvedStack();
    w.push(6, "another line");
    w.pass();
    w.moveMain();
    const r = await w.step();
    assert.equal(r.rebuilt, true);
    assert.deepEqual(w.commits.get(w.head)!.parents, [w.main]);
    assert.match(r.status!.description, /Approve を待つ/);
    w.moveMain();
    assert.equal((await w.step()).rebuilt, false, "once");
  });

  // ---- Chusai alone pushed since the approval (#1932, #1939) ----

  /** The bot's comments on the Epic pull request. */
  const botComments = (w: ReturnType<typeof stack>) => w.comments.filter((c) => c.user.type === "Bot").map((c) => c.body);
  const commitLink = (sha: string) => `[\`${sha.slice(0, 7)}\`](https://github.com/4rtofl/Gasho.Hub/commit/${sha})`;

  it("conditions 1, 2 and 8: counts the approval when Chusai alone pushed and the diff changed, lets the new heads go, and lists the commits (#1939)", async () => {
    // The top of the stack, or one under it
    for (const n of [8, 6]) {
      const { w, at, key } = await approvedStack();
      const approvedHead = w.pulls[n].head;
      w.push(n, "solved another way", CHUSAI_LOGIN);
      assert.match((await w.step()).status!.description, /^承認済み。/, "while the checks run too");
      w.pass();
      const r = await w.step();
      assert.match(r.status!.description, /^承認済み。/);
      assert.equal(r.asked4rna, false);
      assert.notEqual(w.head, at);
      assert.notEqual(w.rows()[w.head], key, "it holds something else");
      assert.deepEqual(w.free(), [6, 7, 8], "epic-approved on the head Chusai pushed too");
      const first = w.pulls[n].head;
      assert.equal(botComments(w).length, 1);
      assert.ok(botComments(w)[0].includes(`- 4rtofl/Gasho.Hub#${n}：${commitLink(first)}（Approve のときの先頭は ${commitLink(approvedHead)}）`), botComments(w)[0]);

      // The next run goes by the body: it reads the pushes no more, and writes nothing on the comment
      const again = await w.step();
      assert.match(again.status!.description, /^承認済み。/);
      assert.ok(!again.asked.some((a) => a.includes("/activity?")));
      assert.ok(!again.asked.some((a) => /^(POST|PATCH) .*comments/.test(a)));

      // Chusai solves another conflict in it: counted from the approval on, in the same comment
      w.push(n, "solved once more", CHUSAI_LOGIN);
      w.pass();
      assert.match((await w.step()).status!.description, /^承認済み。/);
      assert.deepEqual(w.free(), [6, 7, 8]);
      assert.equal(botComments(w).length, 1);
      assert.ok(botComments(w)[0].includes(`${commitLink(first)}・${commitLink(w.pulls[n].head)}`));
      assert.match(w.comments[0].body, /a person's copy/);
    }
  });

  it("condition 1: while the checks run after Chusai's push it stands too, whatever turns up on another sub PR, and not after a person's (#1936, #1939)", async () => {
    // The top of the stack, or one under it, which leaves the head where it was
    for (const n of [8, 6]) {
      for (const broken of [undefined, "draft", "changes"] as const) {
        for (const by of [CHUSAI_LOGIN, "yu1sh"]) {
          const name = `#${n} ${broken} ${by}`;
          const { w, key } = await approvedStack();
          w.push(n, "solved another way", by);
          if (broken) w.pulls[7][broken] = true;
          const r = await w.step();
          if (by === CHUSAI_LOGIN) {
            assert.match(r.status!.description, /^承認済み。/, name);
            assert.deepEqual([r.turned, w.draft, r.asked4rna], [[], false, false], name);
            assert.ok(botComments(w)[0]?.includes(commitLink(w.pulls[n].head)), name);
            // The next run knows it from the body
            const again = await w.step();
            assert.match(again.status!.description, /^承認済み。/, name);
            assert.ok(!again.asked.some((a) => a.includes("/activity?")), name);
          } else {
            assert.doesNotMatch(r.status!.description, /承認済み/, name);
            assert.equal(w.draft, !!broken, name);
            assert.deepEqual(botComments(w), [], name);
          }
          assert.equal(parseApprovedHeads(w.body)!.key, key, "from the approval on");
        }
      }
    }
  });

  it("condition 1: plan says so and writes nothing (#1939)", async () => {
    const { w } = await approvedStack();
    w.push(8, "solved another way", CHUSAI_LOGIN);
    w.pass();
    const r = await w.step(["plan", "73"]);
    assert.match(r.stdout, /承認済み/);
    assert.match(r.stdout, /would comment on #9/);
    assert.deepEqual(botComments(w), []);
  });

  it("condition 3: does not count it when a person pushed (#1939)", async () => {
    for (const n of [8, 6]) {
      const { w } = await approvedStack();
      w.push(n, "another line");
      w.pass();
      const r = await w.step();
      assert.match(r.status!.description, /Approve を待つ/);
      assert.equal(r.asked4rna, true);
      assert.deepEqual(w.free(), []);
      assert.deepEqual(botComments(w), []);
    }
  });

  it("condition 4: does not count it when both pushed, in either order, though a person's push changed no line (#1939)", async () => {
    for (const who of [["yu1sh", CHUSAI_LOGIN], [CHUSAI_LOGIN, "yu1sh"]]) {
      // Seen in between, or only once both had pushed
      for (const seen of [true, false]) {
        const { w } = await approvedStack();
        for (const by of who) {
          w.push(8, by === CHUSAI_LOGIN ? "solved another way" : undefined, by);
          w.pass();
          if (seen) await w.step();
        }
        const r = await w.step();
        assert.match(r.status!.description, /Approve を待つ/, `${who} ${seen}`);
        assert.deepEqual(w.free(), []);
      }
    }
  });

  it("condition 4: nor when Chusai pushed to one sub PR and a person changed another (#1939)", async () => {
    const { w } = await approvedStack();
    w.push(6, "solved another way", CHUSAI_LOGIN);
    w.push(8, "another line");
    w.pass();
    assert.match((await w.step()).status!.description, /Approve を待つ/);
    assert.deepEqual(w.free(), []);
  });

  it("condition 5: goes by who pushed, never by the commit's author (#1939)", async () => {
    const { w } = await approvedStack();
    w.push(8, "another line");
    w.commits.set(w.pulls[8].head, { message: "x", tree: TREE, parents: [], author: { name: CHUSAI_LOGIN } } as never);
    w.pass();
    const r = await w.step();
    assert.match(r.status!.description, /Approve を待つ/);
    assert.deepEqual(w.free(), []);
    assert.ok(r.asked.some((a) => a.includes("/Gasho.Hub/activity?ref=refs%2Fheads%2Ffeat%2F8&")), "GitHub's list of the pushes");
    assert.ok(!r.asked.some((a) => a.endsWith(`/commits/${w.pulls[8].head}`)), "the commit is not asked for");
  });

  it("condition 6: waits for an approval of what it holds when the push came before the approval was counted, whoever pushed (#1939)", async () => {
    for (const by of [CHUSAI_LOGIN, "yu1sh"]) {
      // Nothing was approved yet
      const w = stack();
      await w.step();
      w.push(8, "another line", by);
      w.pass();
      assert.match((await w.step()).status!.description, /Approve を待つ/, by);
      // 4rna-y approves the head from before the push, which the bot had not seen
      const late = stack();
      await late.step();
      late.push(8, "another line", by);
      late.pass();
      late.approve();
      assert.match((await late.step()).status!.description, /Approve を待つ/, by);
      assert.deepEqual(late.free(), []);
      // Once approved as it is, it counts from there
      late.approve();
      assert.match((await late.step()).status!.description, /^承認済み。/);
      assert.equal(parseApprovedHeads(late.body)!.pulls.find((p) => p.number === 8)!.head, late.pulls[8].head);
      late.push(8, "solved", CHUSAI_LOGIN);
      late.pass();
      assert.match((await late.step()).status!.description, /^承認済み。/);
    }
  });

  it("condition 7: goes on from the approval to the merge when Chusai solves the next sub PR once the one under it is on main (#1939)", async () => {
    const { w, at } = await approvedStack();
    for (const [bottom, next, left] of [[6, 7, [7, 8]], [7, 8, [8]]] as const) {
      w.merge(bottom);
      w.push(next, `line of ${next}, solved`, CHUSAI_LOGIN);
      await w.step();
      w.moveHub();
      await w.step();
      w.pass();
      const r = await w.step();
      assert.match(r.status!.description, /^承認済み。/, `left: ${left}`);
      assert.equal(r.asked4rna, false);
      assert.deepEqual(w.free(), [...left]);
    }
    w.merge(8);
    const done = await w.step();
    assert.equal(done.status!.state, "success");
    assert.match(done.status!.description, /@4rna-y が Approve した/);
    assert.deepEqual(w.reviews.map((r) => r.commit_id), [at], "approved once");
    assert.equal(botComments(w).length, 1);
    for (const n of [7, 8]) assert.ok(botComments(w)[0].includes(`- 4rtofl/Gasho.Hub#${n}：${commitLink(w.pulls[n].head)}`));
  });

  it("condition 7: one Chusai solved that went into main before the bot read it counts too (#1939)", async () => {
    const { w } = await approvedStack();
    w.push(6, "solved another way", CHUSAI_LOGIN);
    w.pass();
    w.merge(6);
    assert.match((await w.step()).status!.description, /^承認済み。/);
    assert.deepEqual(w.free(), [7, 8]);
  });

  it("does not count it when the pushes cannot be read, or do not lead back to the approved head, and does once they do (#1939)", async () => {
    const { w } = await approvedStack();
    w.push(8, "solved another way", CHUSAI_LOGIN);
    w.pass();
    w.activityFails = { status: 403, body: { message: "Resource not accessible by integration" } };
    assert.match((await w.step()).status!.description, /Approve を待つ/);
    assert.deepEqual(w.free(), []);
    w.activityFails = { body: [] };
    assert.match((await w.step()).status!.description, /Approve を待つ/);
    w.activityFails = undefined;
    assert.match((await w.step()).status!.description, /^承認済み。/);
    assert.deepEqual(w.free(), [6, 7, 8]);
  });

  it("a request for changes stands, though Chusai alone pushed (#1939)", async () => {
    const { w } = await approvedStack();
    w.reviews.push(review("4rna-y", "CHANGES_REQUESTED", w.head));
    w.push(8, "solved another way", CHUSAI_LOGIN);
    w.pass();
    assert.match((await w.step()).status!.description, /変更を求めた/);
    assert.deepEqual(w.free(), []);
  });

  // ---- A pull request that moves the same things stays on the commit of main it was built on (#1566, #1567), out of
  // draft too (#1806, #1808) ----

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

  /** The series as the bot raises it for #73 (bump:minor), at OLD_MAIN. */
  const series = (a: string, b: string) => commitMessage(issue(73), [], { from: a, to: b });
  const raises = (message: string, o: Partial<Parameters<typeof fake>[0]> = {}) =>
    half({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("OPEN")], carried: undefined, seriesReleased: true, head: { message, parents: [OLD_MAIN], tree: OLD_MOVED }, ...o });
  const EVENTS: [string, unknown][] = [
    ["workflow_dispatch", { inputs: { issue: "" } }],
    ["workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: NEW } }],
    ["issues", { action: "labeled", issue: { ...issue(73, ["bump:patch"], 2), parent_issue_url: null } }],
  ];

  it("keeps the head of a draft that moves the same things when main moves, whatever starts the run (#1567)", async () => {
    const pushed = half();
    assertKept(pushed, await mainMoved(pushed));
    for (const [name, event] of EVENTS) {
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

  it("condition 1: keeps the head of a pull request out of draft that moves the same things, whatever starts the run (#1808)", async () => {
    const pull = { draft: false };
    // Every sub-issue on main (it only waits for its checks), and one linked since it left the draft
    for (const subs of [[hubSub("CLOSED")], [hubSub("CLOSED"), { ...hubSub("OPEN"), number: 7 }]]) {
      const pushed = half({ subs, pull });
      assertKept(pushed, await mainMoved(pushed));
      for (const [name, event] of EVENTS) {
        const gh = half({ subs, pull });
        assertKept(gh, await run(name, event, gh.route));
      }
    }
    const held = half({ subs: [hubSub("CLOSED")], pull: { draft: false, labels: [{ name: HOLD_LABEL }] } });
    assertKept(held, await mainMoved(held));
    const higher = raises(series("1.5", "1.6"), { pull });
    assertKept(higher, await mainMoved(higher));
  });

  for (const [what, draft] of [["builds a draft", true], ["condition 2: builds a pull request out of draft", false]] as const) {
    it(`${what} again on main when what it moves changed: the submodule's from or to, or the series (#1567, #1808)`, async () => {
      const pull = { draft };
      const from = half({ pull, head: { ...built, message: commitMessage(issue(73), moves("2".repeat(40))) } });
      assertRebuilt(from, await mainMoved(from));
      const to = half({ pull, head: { ...built, message: commitMessage(issue(73), moves(OLD, "2".repeat(40))) } });
      assertRebuilt(to, await mainMoved(to));
      const first = half({ pull, head: empty });
      assertRebuilt(first, await mainMoved(first));
      // main's series went from 1.4 to 1.5 meanwhile: the pull request raises it to 1.6 now
      const raised = raises(series("1.4", "1.5"), { pull });
      assertRebuilt(raised, await mainMoved(raised), series("1.5", "1.6"));
      const same = raises(series("1.5", "1.6"), { pull });
      assertKept(same, await mainMoved(same));
    });
  }

  it("condition 4: builds one that raises the series again when main's versions.json is another than at the commit its head is on (#1808)", async () => {
    const message = series("1.5", "1.6");
    const reads = (r: { asked: string[] }) => r.asked.filter((a) => a === `GET ${EPIC}/contents/versions.json?ref=${OLD_MAIN}`).length;
    for (const draft of [true, false]) {
      const pull = { draft };
      // The same series, set by another parent: the message does not say so
      const other = raises(message, { pull, oldVersions: '{ "series": "1.5", "issue": 2 }' });
      assertRebuilt(other, await mainMoved(other), message);
      const same = raises(message, { pull });
      const r = await mainMoved(same);
      assertKept(same, r);
      assert.equal(reads(r), 1);
      // Read for nothing else: a head on main as it is now, and one that leaves versions.json alone
      const current = raises(message, { pull, head: { message, parents: [MAIN], tree: "0".repeat(40) } });
      const c = await mainMoved(current);
      assertKept(current, c);
      assert.equal(reads(c), 0);
      const patch = half({ pull, oldVersions: '{ "series": "1.4", "issue": 2 }' });
      const p = await mainMoved(patch);
      assertKept(patch, p);
      assert.equal(reads(p), 0);
    }
  });

  it("condition 3: builds a draft again on main before it marks it ready (#1567, #1808)", async () => {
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

  it("condition 5: builds a pull request again when a person pushed to its branch, draft or not (#1567, #1808)", async () => {
    const heads = {
      "a commit on top of the bot's": { message: "by hand", parents: ["2".repeat(40)], tree: "3".repeat(40) },
      "the bot's commit amended with its message": { ...built, tree: "3".repeat(40) },
      "the bot's commit on a commit that is not main's": { ...built, parents: ["2".repeat(40)] },
      "a merge of main with the bot's message": { ...built, parents: [OLD_MAIN, MAIN] },
      "an empty commit amended with its message": undefined,
    };
    for (const [what, head] of Object.entries(heads)) {
      for (const pull of [{ draft: true }, { draft: false }]) {
        const gh = head ? half({ head, pull }) : half({ subs: [hubSub("OPEN")], carried: undefined, head: { ...empty, tree: "3".repeat(40) }, pull });
        assertRebuilt(gh, await mainMoved(gh), head ? built.message : empty.message, what);
      }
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

  it("condition 6: writes the body, the status and the labels of a pull request out of draft whose head it keeps (#1808)", async () => {
    const statuses = (gh: ReturnType<typeof fake>) => (gh.posted(`${EPIC}/statuses/${NEW}`) as { state: string }[]).map((s) => s.state);
    const body = (gh: ReturnType<typeof fake>) => (gh.patched("/pulls/9") as { body: string }[])[0].body;
    const patch = half({ subs: [hubSub("CLOSED")], pull: { draft: false, body: `${MARKER}\n- [ ] 4rtofl/Gasho.Hub#5：hub` } });
    assertKept(patch, await mainMoved(patch));
    assert.match(body(patch), /- \[x\] 4rtofl\/Gasho\.Hub#5：hub/);
    assert.deepEqual(statuses(patch), ["success"]);
    // One that waits for the approval: its label too
    const waits = half({ parents: [issue(73, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false } });
    assertKept(waits, await mainMoved(waits));
    assert.match(body(waits), /- \[x\] 4rtofl\/Gasho\.Hub#5：hub/);
    assert.deepEqual(statuses(waits), ["pending"]);
    assert.deepEqual(waits.posted("/issues/9/labels"), [{ labels: ["review:human"] }]);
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
    // Out of draft and raising the series: the history once, and versions.json at that commit once (#1808)
    const raising = fake({ parents: numbers.map((n) => issue(n, ["bump:minor"], 1)), subs: [hubSub("OPEN")], pull: { draft: false }, seriesReleased: true });
    const v = await run("workflow_dispatch", all, (req, path, body) => {
      const n = numbers.find((n) => path.endsWith(`/epic/${n}`) || path.includes(shaOf(n)));
      if (n && path === `${EPIC}/git/ref/heads/epic/${n}`) return { body: { object: { sha: shaOf(n) } } };
      if (n && path === `${EPIC}/git/commits/${shaOf(n)}`) return { body: { sha: shaOf(n), tree: { sha: OLD_MOVED }, parents: [{ sha: OLD_MAIN }], message: commitMessage(issue(n), [], { from: "1.5", to: "1.6" }) } };
      return raising.route(req, path.replaceAll(n ? shaOf(n) : NEW, NEW), body);
    });
    assertKept(raising, v);
    assert.equal(history(v), 1);
    assert.equal(v.asked.filter((a) => a.includes(`versions.json?ref=${OLD_MAIN}`)).length, 1);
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

  describe("whether the job tells Discord at its end (#1788)", () => {
    const sweeps = [SWEEP(101, 32), SWEEP(102, 22), SWEEP(103, 12)];
    const told = (r: { output: string }) => /^notify=true$/m.test(r.output);
    it("condition 1: it does when it takes on the sweeps dropped one after another", async () => {
      const r = await run("workflow_run", ci(73), withRuns(sweeps, allRoute([70, 73])), RUN_ENV);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.output, /^swept=true$/m);
      assert.ok(told(r));
    });
    it("condition 1: it does when no time was left to work out the parents of the dropped sweep", async () => {
      const r = await run("workflow_run", ci(73), withRuns([...sweeps, dropped(104, "Epic epic/80", 10)], allRoute([70, 73])), { ...RUN_ENV, EPIC_ABSORB_MS: "0" });
      assert.equal(r.code, 0, r.stderr);
      assert.doesNotMatch(r.output, /swept/);
      assert.ok(told(r));
    });
    it("condition 1: it does after a sweep of its own, and when a parent failed in either", async () => {
      const broken: Route = (req, path, body) => (path === `${EPIC}/issues/70` ? { status: 500, body: { message: "boom" } } : allRoute([70, 73])(req, path, body));
      for (const [name, event, runs] of [["workflow_dispatch", RUN_ALL, []], ["workflow_run", ci(73), sweeps]] as const) {
        const well = await run(name, event, withRuns([...runs], allRoute([70, 73])), RUN_ENV);
        assert.equal(well.code, 0, well.stderr);
        assert.ok(told(well), name);
        const failed = await run(name, event, withRuns([...runs], broken), RUN_ENV);
        assert.notEqual(failed.code, 0);
        assert.ok(told(failed), `${name}, failed`);
      }
    });
    it("condition 3: it does not after a run with no sweep, its own or dropped, nor when the last sweep was not long ago", async () => {
      const lately = [SWEEP(98, 28, { conclusion: "success", created_at: ago(29) }), SWEEP(101, 12)];
      for (const [name, event, runs] of [
        ["workflow_run", ci(73), []],
        ["workflow_run", ci(73), [dropped(101, "Epic epic/80", 10)]],
        ["workflow_dispatch", { inputs: { issue: "73" } }, []],
        ["workflow_run", ci(73), lately],
      ] as const) {
        const r = await run(name, event, withRuns([...runs], allRoute([70, 73])), RUN_ENV);
        assert.equal(r.code, 0, r.stderr);
        assert.doesNotMatch(r.output, /notify/, `${name} ${JSON.stringify(runs)}`);
      }
    });
  });

  it("main moved in a dropped run: the parents whose pull request is out of draft are worked out, the drafts left to the next sweep (#1566)", async () => {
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
