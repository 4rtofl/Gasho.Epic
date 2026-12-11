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
import { MARKER } from "./plan.ts";

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown };
type Route = (req: IncomingMessage, path: string, body: string) => Reply | undefined;

const EPIC = "/repos/4rtofl/Gasho.Epic";
const LIMIT = { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4321", "x-ratelimit-reset": "1796634000", "x-ratelimit-resource": "core" };
const issue = (number: number, labels: string[] = [], subIssues = 0) => ({
  number,
  title: `parent ${number}`,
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
async function run(name: string, event: unknown, route: Route, extra: Record<string, string> = {}) {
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
    execFile(process.execPath, [join(import.meta.dirname, "main.ts")], { env }, (error, stdout, stderr) => {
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
  carried?: { compare: unknown; commits: unknown; epics: unknown };
  /** Gasho.Hub as a submodule that main points at the sub PR's commit already, put there by #233 (#239). */
  inMain?: boolean;
}) {
  const writes: { method: string; path: string; body: any }[] = [];
  const mutations: string[] = [];
  const queries: string[] = [];
  const pull: Record<string, any> | undefined = o.pull && { number: 9, state: "open", title: "t", body: "", merged_at: null, html_url: `https://github.com/4rtofl/Gasho.Epic/pull/9`, node_id: "PR_9", labels: [], requested_reviewers: [], user: { login: "gasho-epic[bot]", type: "Bot" }, head: { sha: NEW, ref: "epic/x", repo: { full_name: "4rtofl/Gasho.Epic" } }, ...o.pull };
  const route: Route = (req, path, body) => {
    const json = body ? JSON.parse(body) : undefined;
    if (req.method !== "GET" && path !== "/graphql") writes.push({ method: req.method ?? "", path, body: json });
    if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: o.parents };
    const m = /^\/repos\/4rtofl\/Gasho\.Epic\/issues\/(\d+)$/.exec(path);
    if (m) return { body: o.parents.find((p) => p.number === Number(m[1])) };
    if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: pull ? [pull] : [] };
    if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [] };
    if (path === "/graphql") {
      const q: string = json.query;
      queries.push(q);
      if (q.includes("subIssues")) return { body: { data: { repository: { issue: { subIssues: { nodes: o.subs } } } } } };
      if (q.includes("associatedPullRequests")) return { body: { data: o.carried?.commits ?? {} } };
      if (q.includes("headRefName")) return { body: { data: o.carried?.epics ?? {} } };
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
    if (path.startsWith(`${EPIC}/git/trees/`)) return { body: { tree: o.carried || o.inMain ? [{ path: "Gasho.Hub", mode: "160000", sha: o.inMain ? "1".repeat(40) : OLD }] : [] } };
    if (path === `${EPIC}/commits?sha=${MAIN}&path=Gasho.Hub&per_page=100`) {
      const message = "submodule を更新する: Gasho.Hub（#232） (#233)\n\n- Gasho.Hub: aaaaaaa → 1111111（4rtofl/Gasho.Hub#6）\n";
      return { body: [{ sha: "c".repeat(40), commit: { message, committer: { date: "2026-12-09T00:05:00Z" } } }] };
    }
    if (path === `/repos/4rtofl/Gasho.Hub/compare/${"1".repeat(40)}...1111111`) return { body: { status: "identical" } };
    if (path === `${EPIC}/contents/.gitmodules?ref=${MAIN}`) return { body: o.carried || o.inMain ? '[submodule "Gasho.Hub"]\n\tpath = Gasho.Hub\n\turl = https://github.com/4rtofl/Gasho.Hub.git\n' : "" };
    if (path === `${EPIC}/git/trees` && req.method === "POST") return { body: { sha: "0".repeat(40) } };
    if (path === `/repos/4rtofl/Gasho.Hub/compare/${OLD}...${"1".repeat(40)}`) return { body: o.carried?.compare };
    if (/^\/repos\/4rtofl\/Gasho\.Hub\/pulls\/\d+\/files/.test(path) && !path.includes("/pulls/6/")) return { body: [] };
    if (path === `${EPIC}/contents/versions.json?ref=${MAIN}`) return { body: '{ "series": "1.5", "issue": 1 }' };
    if (path === `${EPIC}/contents/.github/CODEOWNERS?ref=${MAIN}`) return { body: "* @4rna-y\n" };
    if (path.includes("/releases/tags/")) return { status: 404, body: { message: "Not Found" } };
    if (path.startsWith("/repos/4rtofl/Gasho.Hub/pulls/6/files")) return { body: o.files ?? [] };
    if (path.startsWith("/repos/4rtofl/Gasho.Hub/releases?")) return { body: [{ draft: false }] };
    if (path.startsWith(`${EPIC}/labels/`)) return { status: 404, body: { message: "Not Found" } };
    if (path === `${EPIC}/labels` || path.startsWith(`${EPIC}/issues/9/labels`)) return { body: [] };
    if (path.startsWith(`${EPIC}/git/ref/heads/epic/`)) return pull ? { body: { object: { sha: NEW } } } : { status: 404, body: { message: "Not Found" } };
    if (path === `${EPIC}/git/commits/${NEW}`) return { body: { sha: NEW, tree: { sha: "0".repeat(40) }, parents: [{ sha: MAIN }], message: "old" } };
    if (path === `${EPIC}/git/commits`) return { body: { sha: NEW } };
    if (path === `${EPIC}/git/refs` || path.startsWith(`${EPIC}/git/refs/heads/`)) return { body: {} };
    if (path === `${EPIC}/pulls` && req.method === "POST") return { body: { ...json, number: 9, state: "open", merged_at: null, html_url: "https://github.com/4rtofl/Gasho.Epic/pull/9", node_id: "PR_9", labels: [], requested_reviewers: [], head: { sha: NEW, ref: json.head, repo: { full_name: "4rtofl/Gasho.Epic" } } } };
    if (path === `${EPIC}/pulls/9`) return { body: pull ?? {} };
    if (path.startsWith(`${EPIC}/pulls/9/reviews`)) return { body: o.reviews ?? [] };
    if (path === `${EPIC}/pulls/9/requested_reviewers`) return { body: {} };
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

  it("opens a draft with an empty commit for a parent that waits for triage (#180)", async () => {
    const gh = fake({ parents: [issue(73, ["triage"], 0)], subs: [] });
    const r = await run("issues", { action: "opened", issue: { ...issue(73, ["triage"], 0), parent_issue_url: null } }, gh.route);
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

  it("opens its own pull request past one a person opened on epic/<n> and closed (#68, #69)", async () => {
    const gh = fake({ parents: [issue(68, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { state: "closed", body: "by hand" } });
    const r = await run("workflow_dispatch", { inputs: { issue: "68" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [pr] = gh.posted("/pulls") as { draft: boolean; head: string }[];
    assert.equal(pr.head, "epic/68");
    assert.equal(pr.draft, true);
    assert.doesNotMatch(r.stdout, /closed without merging/);
  });

  it("does not open another after the bot's own pull request was closed without merging", async () => {
    const gh = fake({ parents: [issue(68, ["bump:minor"], 1)], subs: [hubSub("CLOSED")], pull: { state: "closed", body: `${MARKER}\nCloses #68` } });
    const r = await run("workflow_dispatch", { inputs: { issue: "68" } }, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(gh.posted("/pulls").length, 0);
    assert.equal(gh.posted("/git/commits").length, 0);
    assert.match(r.stdout, /pull\/9 was closed without merging; not opening another for #68/);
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
    assert.match((gh.posted("/statuses/")[0] as { description: string }).description, /^review:human：今のコミットへの CODEOWNERS/);
    assert.equal(r.output, "reviews=[]\n");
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
    assert.equal(a.output, "reviews=[]\n");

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
  // Gasho.Hub#7 (commit 3…), which closed a sub-issue of #80, whose Epic pull request is #81.
  const carriedFrom = (labels: string[], epic: Record<string, unknown>) => ({
    compare: { status: "ahead", total_commits: 2, commits: [{ sha: "3".repeat(40) }, { sha: "1".repeat(40) }] },
    commits: {
      r0: {
        [`c${"3".repeat(40)}`]: {
          associatedPullRequests: {
            nodes: [
              {
                number: 7,
                merged: true,
                mergeCommit: { oid: "3".repeat(40) },
                baseRepository: { name: "Gasho.Hub" },
                closingIssuesReferences: { nodes: [{ number: 8, repository: { name: "Gasho.Hub" }, parent: { number: 80, state: "OPEN", repository: { name: "Gasho.Epic", owner: { login: "4rtofl" } }, labels: { nodes: labels.map((name) => ({ name })) } } }] },
              },
            ],
          },
        },
      },
    },
    epics: { repository: { e80: { nodes: [{ number: 81, state: "OPEN", isDraft: false, headRefOid: "b".repeat(40), body: MARKER, author: { login: "gasho-epic" }, labels: { nodes: [] }, reviews: { nodes: [] }, ...epic }] } } },
  });

  it("bump:patch that carries another Epic's bump:minor work waiting for its approval waits for an approval itself (#239)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [] }, files: SMALL, carried: carriedFrom(["bump:minor"], {}) });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /## submodule[\s\S]*### 一緒に出るほかの変更[\s\S]*\*\*承認前\*\*[\s\S]*- #81（#80 の Epic の PR、`bump:minor`、承認待ち）：4rtofl\/Gasho\.Hub#7/);
    assert.match(body, /## レビューの振り分け/);
    assert.deepEqual(gh.posted("/requested_reviewers"), [{ reviewers: ["4rna-y"] }]);
    const [status] = gh.posted("/statuses/") as { state: string; description: string }[];
    assert.equal(status.state, "pending");
    assert.match(status.description, /Approve を待つ/);
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")), "auto-merge stays on while it waits");
    // The carried sub PR's diff is read for the route, as the own one's is
    assert.ok(r.asked.includes("GET /repos/4rtofl/Gasho.Hub/pulls/7/files?per_page=100&page=1"), r.asked.join("\n"));
    assert.match(r.stdout, /#73: carries 1 pull request\(s\) and 0 bare commit\(s\); waiting for an approval: #80/);

    // Same head next time: nothing is looked up again, and it still waits
    const again = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false, requested_reviewers: [{ login: "4rna-y" }], body }, files: SMALL, carried: carriedFrom(["bump:minor"], {}) });
    const a = await run("workflow_run", ciDone, again.route);
    assert.equal(a.code, 0, a.stderr);
    assert.ok(!again.queries.some((q) => (q.includes("associatedPullRequests") && !q.includes("subIssues")) || q.includes("headRefName")), "worked out only when the head changes");
    assert.ok(!a.asked.some((x) => x.includes("/files")), "the route is kept too");
    assert.equal((again.posted("/statuses/") as { state: string }[])[0].state, "pending");
  });

  it("bump:patch that carries only bump:patch work merges on its own as before (#239)", async () => {
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(["bump:patch"], {}) });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    const [{ body }] = gh.patched("/pulls/9") as { body: string }[];
    assert.match(body, /\*\*承認の要らないもの\*\*[\s\S]*4rtofl\/Gasho\.Hub#7/);
    assert.match(body, /`bump:patch` なので、Draft が外れたあと/);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
    assert.ok(gh.mutations.some((m) => m.includes("enablePullRequestAutoMerge")));
    assert.ok(!r.asked.some((a) => a.includes("/reviews") || a.includes("/files")), r.asked.join("\n"));
  });

  it("bump:patch carrying work of an Epic whose head commit is approved merges on its own (#239)", async () => {
    const approved = { reviews: { nodes: [{ author: { login: "4rna-y", __typename: "User" }, state: "APPROVED", commit: { oid: "b".repeat(40) }, body: "", submittedAt: "2026-12-09T00:00:00Z" }] } };
    const gh = fake({ parents: [issue(73, ["bump:patch"], 1)], subs: [hubSub("CLOSED")], pull: { draft: false }, carried: carriedFrom(["bump:minor"], approved) });
    const r = await run("workflow_run", ciDone, gh.route);
    assert.equal(r.code, 0, r.stderr);
    assert.equal((gh.posted("/statuses/") as { state: string }[])[0].state, "success");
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
    assert.ok(!a.asked.some((x) => x.includes("/commits?sha=") || x.includes("/compare/")), a.asked.join("\n"));
    assert.match((again.patched("/pulls/9") as { body: string }[])[0]?.body ?? body, /#233 で先に main の gitlink に入った/);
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
