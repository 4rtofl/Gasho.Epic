// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The flow of run.ts against a GitHub made up in memory: what it writes, in which order, and what it does when the
// status cannot be written (#896).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GitHubError, type GitHub } from "../lib/github.ts";
import { approvedDescription, FREE_DESCRIPTION } from "./plan.ts";
import { approveSubPr, review } from "./run.ts";

const HEAD = "a".repeat(40);
const REPO = "4rtofl/Gasho.Hub";

interface World {
  labels: string[];
  baseRef: string;
  autoMergeBy?: string;
  head?: string;
  status?: { state: string; description: string };
  /** The commit statuses cannot be written or read (the App has no permission). */
  noStatuses?: boolean;
  epicPull?: number;
  /** Merged at once when auto-merge is turned on (the required checks passed). */
  clean?: boolean;
  /** The pull request's body: none by default. */
  body?: string;
  /** GitHub links no closing issue, as for a pull request whose base is not the default branch (#954). */
  unlinked?: boolean;
  /** How issueOrPullRequest answers for the numbers the body names: an issue under a parent with these labels, a pull request, or nothing. */
  bodyIssues?: Record<number, { parent: number; labels: string[] } | "pull" | null>;
  /** The files the pull request changes (#1202): one file outside .ael/ by default. */
  files?: string[];
  /** `.ael/hub.k` at the pull request's head, and what the pull request does to it: files has it, and new.go too (#2057). */
  spec?: { patch?: string; text: string };
  /** The pull request has the `hold` label (#1449). */
  hold?: boolean;
  draft?: boolean;
  /** The checks on the head, and how many hours ago GitHub began each (#2241): `ci`, the required one, just now by default. */
  checks?: { name: string; ago: number }[];
  /** How many hours ago main moved last: an hour ago by default. */
  mainMoved?: number;
  /** How GitHub answers when main is taken into the branch: it merges by default (the head is then TAKEN, with no status and new checks). */
  takeIn?: "conflict" | "workflows" | "up to date";
}

const TAKEN = "c".repeat(40);
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const MERGES = `POST /repos/${REPO}/merges`;

const parentNode = (number: number, labels: string[]) => ({
  number,
  repository: { nameWithOwner: "4rtofl/Gasho.Epic" },
  labels: { nodes: labels.map((name) => ({ name })) },
});

/** A GitHub with one pull request (Gasho.Hub#7, closing Gasho.Hub#92 under Gasho.Epic#175), and what was asked of it. */
function fake(w: World) {
  const calls: string[] = [];
  const api: GitHub = {
    async rest<T>(method: string, path: string, body?: any): Promise<T> {
      calls.push(`${method} ${path}${body?.state ? ` ${body.state}` : ""}${body?.event_type ? ` ${body.event_type}` : ""}`);
      if (path.startsWith(`/repos/${REPO}/commits/`) && path.endsWith("/status")) {
        if (w.noStatuses) throw new GitHubError(403, "Resource not accessible by integration");
        return { statuses: w.status ? [{ context: "epic-approved", ...w.status }] : [] } as T;
      }
      if (path.startsWith(`/repos/${REPO}/statuses/`)) {
        if (w.noStatuses) throw new GitHubError(403, "Resource not accessible by integration");
        w.status = { state: body.state, description: body.description };
        return {} as T;
      }
      if (path === `/repos/${REPO}/git/trees/${w.head ?? HEAD}?recursive=1`) {
        if (!w.spec) throw new GitHubError(404, "Not Found");
        return { truncated: false, tree: [".ael/hub.k", "old.go", "new.go"].map((p) => ({ path: p, type: "blob", mode: "100644" })) } as T;
      }
      if (path.startsWith("/repos/4rtofl/Gasho.Epic/pulls?")) return (w.epicPull ? [{ number: w.epicPull, html_url: `https://github.com/4rtofl/Gasho.Epic/pull/${w.epicPull}` }] : []) as T;
      if (path.startsWith("/repos/4rtofl/Gasho.Epic/dispatches")) return undefined as T;
      if (path === `/repos/${REPO}/merges`) {
        assert.deepEqual([method, body.base, body.head], ["POST", "feat/92-x", "main"]);
        if (w.takeIn === "conflict") throw new GitHubError(409, `POST ${path}: 409 {"message":"Merge conflict","status":"409"}`);
        if (w.takeIn === "workflows") throw new GitHubError(403, `POST ${path}: 403 {"message":"refusing to allow a GitHub App to create or update workflow \`.github/workflows/ci.yml\` without \`workflows\` permission","status":"403"}`);
        if (w.takeIn === "up to date") return undefined as T;
        Object.assign(w, { head: TAKEN, status: undefined, checks: [{ name: "ci", ago: 0 }] });
        return { sha: TAKEN } as T;
      }
      if (path.endsWith("/merge")) return {} as T;
      throw new Error(`unexpected ${method} ${path}`);
    },
    async all<T>(path: string): Promise<T[]> {
      calls.push(`GET ${path}`);
      if (path.includes("/rules/branches/")) return [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci" }] } }] as T[];
      if (path === `/repos/${REPO}/pulls/7/files` && w.spec) return [{ filename: ".ael/hub.k", status: "modified", patch: w.spec.patch }, { filename: "new.go", status: "added", patch: "@@ -0,0 +1 @@\n+x" }] as T[];
      if (path === `/repos/${REPO}/pulls/7/files`) return (w.files ?? ["go/internal/x/x.go"]).map((filename) => ({ filename })) as T[];
      throw new Error(`unexpected ${path}`);
    },
    async text(path: string) {
      return path === `/repos/${REPO}/contents/.ael/hub.k?ref=${w.head ?? HEAD}` ? w.spec?.text : undefined;
    },
    async graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
      if (query.includes("enablePullRequestAutoMerge")) {
        calls.push("enable");
        if (w.clean) throw new Error("GraphQL: Pull request Pull request is in clean status");
        w.autoMergeBy = "gasho-triage";
        return {} as T;
      }
      if (query.includes("disablePullRequestAutoMerge")) {
        calls.push("disable");
        w.autoMergeBy = undefined;
        return {} as T;
      }
      if (query.includes("issueOrPullRequest")) {
        calls.push("issues");
        const repository: Record<string, unknown> = {};
        for (const [, n] of query.matchAll(/i(\d+): issueOrPullRequest/g)) {
          const b = w.bodyIssues?.[Number(n)];
          repository[`i${n}`] = b === "pull" ? { __typename: "PullRequest" } : b ? { __typename: "Issue", number: Number(n), repository: { nameWithOwner: REPO }, parent: parentNode(b.parent, b.labels) } : null;
        }
        return { repository } as T;
      }
      if (query.includes("CheckAges")) {
        calls.push("ages");
        const nodes = (w.checks ?? [{ name: "ci", ago: 0 }]).map((c) =>
          c.name === "epic-approved" ? { __typename: "StatusContext", context: c.name, createdAt: ago(c.ago) } : { __typename: "CheckRun", name: c.name, checkSuite: { createdAt: ago(c.ago) } },
        );
        // Two to a page, as GitHub gives a hundred
        const from = Number(variables?.after ?? 0);
        const contexts = { pageInfo: { hasNextPage: from + 2 < nodes.length, endCursor: String(from + 2) }, nodes: nodes.slice(from, from + 2) };
        assert.equal(variables?.oid, w.head ?? HEAD);
        return { repository: { defaultBranchRef: { target: { committedDate: ago(w.mainMoved ?? 1) } }, object: { statusCheckRollup: nodes.length ? { contexts } : null } } } as T;
      }
      calls.push("pull");
      return {
        repository: {
          nameWithOwner: REPO,
          defaultBranchRef: { name: "main" },
          pullRequest: {
            id: "PR_x",
            number: 7,
            state: "OPEN",
            isDraft: w.draft ?? false,
            baseRefName: w.baseRef,
            headRefName: "feat/92-x",
            headRefOid: w.head ?? HEAD,
            changedFiles: (w.files ?? ["go/internal/x/x.go"]).length,
            body: w.body ?? null,
            headRepository: { nameWithOwner: REPO },
            labels: { nodes: w.hold ? [{ name: "docs" }, { name: "hold" }] : [{ name: "docs" }] },
            autoMergeRequest: w.autoMergeBy ? { enabledBy: { login: w.autoMergeBy } } : null,
            closingIssuesReferences: w.unlinked
              ? { totalCount: 0, nodes: [] }
              : { totalCount: 1, nodes: [{ number: 92, repository: { nameWithOwner: REPO }, parent: parentNode(175, w.labels) }] },
          },
        },
      } as T;
    },
    usage: () => ({ calls: 0, limits: {} }),
  };
  return { api, calls };
}

describe("review (#896)", () => {
  it("puts success on a sub PR of a bump:patch Epic and turns auto-merge on, as before", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main" };
    const { api, calls } = fake(w);
    const { lines } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(w.status, { state: "success", description: FREE_DESCRIPTION });
    assert.equal(w.autoMergeBy, "gasho-triage");
    assert.ok(calls.indexOf(`POST /repos/${REPO}/statuses/${HEAD} success`) < calls.indexOf("enable"));
    assert.match(lines[1], /自動マージを有効にした/);
  });
  it("puts success on a sub PR of a bump:patch Epic with ui-ux that waited before #1741, and turns auto-merge on", async () => {
    const w: World = { labels: ["bump:patch", "ui-ux"], baseRef: "main", status: { state: "pending", description: "Epic の PR #180 の承認を待つ" }, epicPull: 180 };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(w.status, { state: "success", description: FREE_DESCRIPTION });
    assert.ok(calls.includes("enable"));
  });
  it("puts pending on a sub PR of a bump:minor Epic, keeps auto-merge off and tells the Epic bot", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", epicPull: 180 };
    const { api, calls } = fake(w);
    const { lines } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(w.status, { state: "pending", description: "Epic の PR #180 の承認を待つ" });
    assert.equal(w.autoMergeBy, undefined);
    assert.ok(!calls.includes("enable"));
    assert.ok(calls.includes("POST /repos/4rtofl/Gasho.Epic/dispatches sub-issue-changed"));
    assert.match(lines[1], /そのまま：対象外：`epic-approved` が pending/);
  });
  it("takes off the bot's own auto-merge of a sub PR that waits", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", autoMergeBy: "gasho-triage", status: { state: "pending", description: "Epic の PR epic/175 の承認を待つ" } };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(calls.includes("disable"));
    assert.ok(!calls.some((c) => c.includes("/statuses/")), "the same pending is not written again");
    assert.ok(!calls.some((c) => c.includes("dispatches")));
  });
  it("turns auto-merge on once the Epic bot's success is there", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", status: { state: "success", description: approvedDescription({ parent: 175, number: 180 }) } };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(calls.includes("enable"));
    assert.ok(!calls.some((c) => c.includes("/statuses/")));
  });
  it("without the permission: goes on as before for one that waits for nothing, and holds one that waits", async () => {
    const free: World = { labels: ["bump:patch"], baseRef: "main", noStatuses: true };
    const a = fake(free);
    const r = await review({ api: a.api, statuses: a.api }, REPO, 7);
    assert.equal(free.autoMergeBy, "gasho-triage");
    assert.match(r.lines[0], /付けられなかった.*success として扱う/);

    const minor: World = { labels: ["bump:minor"], baseRef: "main", noStatuses: true };
    const b = fake(minor);
    await review({ api: b.api, statuses: b.api }, REPO, 7);
    assert.ok(!b.calls.includes("enable"));
  });
  it("without the token for statuses: the same, writing nothing", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main" };
    const { api, calls } = fake(w);
    const { lines } = await review({ api }, REPO, 7);
    assert.ok(!calls.includes("enable"));
    assert.ok(!calls.some((c) => c.includes("/status")));
    assert.match(lines[0], /トークンが無い/);
  });
});

describe("a sub PR that changes .ael/ (#1202, #2057)", () => {
  const FORBIDS = `    forbids = [ael.Forbid(ref.component("web")) {reason = "r"}]`;
  const OWNS = `impl.Bind(ref.component("hub")) {owns = [impl.glob("old.go")]}`;
  const spec = (forbids: string[], ...rest: string[]) => ["import ael", `ael.Component("web") {}`, `ael.Component("hub") {`, `    title = "hub"`, ...forbids, "}", ...rest].join("\n") + "\n";
  const files = [".ael/hub.k", "new.go"];
  it("condition 1: puts success at once on a sub PR of a bump:patch Epic that only adds a file to owns, and turns auto-merge on", async () => {
    const added = `impl.Bind(ref.component("hub")) {owns = [impl.glob("new.go")]}`;
    const w: World = { labels: ["bump:patch"], baseRef: "main", files, spec: { text: spec([FORBIDS], OWNS, added), patch: `@@ -5,3 +5,4 @@\n ${FORBIDS}\n }\n ${OWNS}\n+${added}` } };
    const { api, calls } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.files?.ael, { kept: true });
    assert.deepEqual(w.status, { state: "success", description: FREE_DESCRIPTION });
    assert.ok(calls.includes("enable"));
    const minor: World = { ...w, labels: ["bump:minor"], status: undefined, autoMergeBy: undefined };
    const b = fake(minor);
    await review({ api: b.api, statuses: b.api }, REPO, 7);
    assert.equal(minor.status!.state, "pending", "condition 5: a bump:minor parent waits as before");
    assert.ok(!b.calls.includes("enable"));
  });
  it("condition 2: puts pending on one that takes a forbids item out, and keeps auto-merge off", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", epicPull: 180, files, spec: { text: spec([], OWNS), patch: `@@ -3,4 +3,3 @@\n ael.Component("hub") {\n     title = "hub"\n-${FORBIDS}\n }` } };
    const { api, calls } = fake(w);
    const { decision, lines } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.gate, { kind: "wait", parents: [175] });
    assert.deepEqual(w.status, { state: "pending", description: "Epic の PR #180 の承認を待つ" });
    assert.ok(!calls.includes("enable"));
    assert.match(lines.join("\n"), /`\.ael\/`.*`hub`.*`web`/, "it says why");
  });
  it("condition 4: puts pending on one whose patch of .ael/ GitHub does not give", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", files, spec: { text: spec([FORBIDS], OWNS) } };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.equal(w.status!.state, "pending");
    assert.ok(!calls.includes("enable"));
  });
  it("condition 4: puts pending on a sub PR of a bump:patch Epic whose .ael/ cannot be read, keeps auto-merge off and tells the Epic bot", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", epicPull: 180, files: ["go/internal/x/x.go", ".ael/hub.k"] };
    const { api, calls } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.gate, { kind: "wait", parents: [175] });
    assert.deepEqual(w.status, { state: "pending", description: "Epic の PR #180 の承認を待つ" });
    assert.equal(w.autoMergeBy, undefined);
    assert.ok(!calls.includes("enable"));
    assert.ok(calls.includes("POST /repos/4rtofl/Gasho.Epic/dispatches sub-issue-changed"));
  });
  it("takes back its own success once a new head of a bump:patch sub PR may loosen .ael/", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", autoMergeBy: "gasho-triage", status: { state: "success", description: FREE_DESCRIPTION }, files: [".ael/hub.k"] };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.equal(w.status?.state, "pending");
    assert.ok(calls.includes("disable"));
  });
  it("puts success at once on a sub PR of a bump:patch Epic that changes nothing under .ael/, as before", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", files: ["go/internal/ael/x.go", "README.md"] };
    const { api, calls } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.gate, { kind: "free" });
    assert.deepEqual(w.status, { state: "success", description: FREE_DESCRIPTION });
    assert.ok(calls.includes("enable"));
  });
  it("lets the Epic bot put success on it once its Epic pull request is approved, and turns auto-merge on", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", status: { state: "pending", description: "Epic の PR #180 の承認を待つ" }, epicPull: 180, files: [".ael/hub.k"] };
    const { api, calls } = fake(w);
    const { line } = await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180, url: "https://github.com/4rtofl/Gasho.Epic/pull/180" });
    assert.deepEqual(w.status, { state: "success", description: "Epic の PR #180 が承認された" });
    assert.ok(calls.includes("enable"));
    assert.match(line, /success にした/);
  });
});

describe("approveSubPr (#896, for #897)", () => {
  it("puts success on the head and turns auto-merge on", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", status: { state: "pending", description: "Epic の PR #180 の承認を待つ" }, epicPull: 180 };
    const { api, calls } = fake(w);
    const { line } = await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180, url: "https://github.com/4rtofl/Gasho.Epic/pull/180" });
    assert.deepEqual(w.status, { state: "success", description: "Epic の PR #180 が承認された" });
    assert.ok(calls.indexOf(`POST /repos/${REPO}/statuses/${HEAD} success`) < calls.indexOf("enable"));
    assert.match(line, /success にした/);
  });
  it("merges at once when the required checks passed already", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", clean: true };
    const { api, calls } = fake(w);
    await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180 });
    assert.ok(calls.includes(`PUT /repos/${REPO}/pulls/7/merge`));
  });
  it("puts success on a stacked sub PR but leaves its auto-merge for the move of its base", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "feat/91-first" };
    const { api, calls } = fake(w);
    await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180 });
    assert.equal(w.status?.state, "success");
    assert.ok(!calls.includes("enable"));
    // GitHub moves its base to main once the one below is merged: the bot, run by `edited`, turns auto-merge on.
    w.baseRef = "main";
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(calls.includes("enable"));
  });
  it("writes nothing when the head moved since the Epic bot checked it", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", head: "b".repeat(40) };
    const { api, calls } = fake(w);
    const { line } = await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180 });
    assert.match(line, /head が aaaaaaa から bbbbbbb に変わった/);
    assert.ok(!calls.some((c) => c.includes("/statuses/") || c === "enable"));
  });
  it("leaves a pull request that waits for nothing", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main" };
    const { api, calls } = fake(w);
    assert.match((await approveSubPr(api, REPO, 7, HEAD, { parent: 175 })).line, /承認を待たない/);
    assert.ok(!calls.some((c) => c.includes("/statuses/")));
  });
});

describe("the hold label (#1449)", () => {
  const PULL = { parent: 175, number: 180 };
  const merged = (calls: string[]) => calls.some((c) => c === "enable" || c.endsWith("/merge"));
  const success = `POST /repos/${REPO}/statuses/${HEAD} success`;

  it("does not turn auto-merge on, and says why", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", hold: true };
    const { api, calls } = fake(w);
    const { lines } = await review({ api, statuses: api }, REPO, 7);
    assert.ok(!merged(calls));
    assert.ok(!calls.includes("disable"));
    assert.deepEqual(w.status, { state: "success", description: FREE_DESCRIPTION }, "epic-approved means what it did");
    assert.equal(lines[1], "そのまま：対象外：`hold` のラベルがある");
  });
  it("turns off auto-merge that is on, the bot's and a person's, and names who turned it on", async () => {
    for (const [by, text] of [["gasho-triage", "bot が有効にした自動マージを外した：`hold` のラベルがある"], ["4rna-y", "4rna-y が有効にした自動マージを外した：`hold` のラベルがある"]]) {
      const w: World = { labels: ["bump:patch"], baseRef: "main", hold: true, autoMergeBy: by };
      const { api, calls } = fake(w);
      const { lines } = await review({ api, statuses: api }, REPO, 7);
      assert.equal(w.autoMergeBy, undefined, by);
      assert.ok(!merged(calls));
      assert.equal(lines[1], text);
      // A success of epic-approved may be the last check it waited for: auto-merge goes off first
      assert.ok(calls.indexOf("disable") < calls.indexOf(success), calls.join(", "));
    }
  });
  it("does not merge at once when the required checks passed already", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", hold: true, clean: true };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(!merged(calls));
  });
  it("is not merged once its Epic pull request is approved: epic-approved is success, auto-merge stays off", async () => {
    for (const clean of [false, true]) {
      const w: World = { labels: ["bump:minor"], baseRef: "main", hold: true, clean };
      const { api, calls } = fake(w);
      const { line } = await approveSubPr(api, REPO, 7, HEAD, PULL);
      assert.deepEqual(w.status, { state: "success", description: approvedDescription(PULL) });
      assert.ok(!merged(calls));
      assert.match(line, /`hold` のラベルがある/);
    }
  });
  it("turns off a person's auto-merge before the approval puts epic-approved success", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", hold: true, autoMergeBy: "4rna-y", status: { state: "pending", description: "Epic の PR #180 の承認を待つ" } };
    const { api, calls } = fake(w);
    const { line } = await approveSubPr(api, REPO, 7, HEAD, PULL);
    assert.equal(w.autoMergeBy, undefined);
    assert.equal(w.status?.state, "success");
    assert.ok(calls.includes("disable") && calls.indexOf("disable") < calls.indexOf(success), calls.join(", "));
    assert.equal(calls.filter((c) => c === "disable").length, 1);
    assert.ok(!merged(calls));
    assert.match(line, /4rna-y が有効にした自動マージを外した/);
  });
  it("goes on once hold is taken off: turns auto-merge on, or merges when the checks passed, but still waits for the approval", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", hold: true, autoMergeBy: "gasho-triage" };
    const a = fake(w);
    await review({ api: a.api, statuses: a.api }, REPO, 7);
    assert.equal(w.autoMergeBy, undefined);
    w.hold = false;
    await review({ api: a.api, statuses: a.api }, REPO, 7);
    assert.equal(w.autoMergeBy, "gasho-triage");

    const approved: World = { labels: ["bump:minor"], baseRef: "main", clean: true, status: { state: "success", description: approvedDescription(PULL) } };
    const b = fake(approved);
    await review({ api: b.api, statuses: b.api }, REPO, 7);
    assert.ok(b.calls.includes(`PUT /repos/${REPO}/pulls/7/merge`));

    const waits: World = { labels: ["bump:minor"], baseRef: "main", status: { state: "pending", description: "x" } };
    const c = fake(waits);
    await review({ api: c.api, statuses: c.api }, REPO, 7);
    assert.ok(!merged(c.calls));
  });
});

describe("the closing keywords of the body (#954)", () => {
  it("holds a stacked sub PR that GitHub links to nothing, from Closes in its body (Mobile#80)", async () => {
    const w: World = { labels: [], baseRef: "feat/63-reapply", unlinked: true, body: "出し直しです。\n\nCloses #69\n", bodyIssues: { 69: { parent: 851, labels: ["bump:minor"] } }, epicPull: 852 };
    const { api, calls } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.gate, { kind: "wait", parents: [851] });
    assert.deepEqual(w.status, { state: "pending", description: "Epic の PR #852 の承認を待つ" });
    assert.deepEqual(decision.closing.map((i) => i.number), [69]);
    assert.ok(!calls.includes("enable"));
  });
  it("puts a pending back over the bot's own success on such a sub PR", async () => {
    const w: World = { labels: [], baseRef: "feat/63-reapply", unlinked: true, body: "Closes 4rtofl/Gasho.Hub#69", bodyIssues: { 69: { parent: 851, labels: ["bump:minor"] } }, status: { state: "success", description: FREE_DESCRIPTION } };
    const { api } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.equal(w.status?.state, "pending");
  });
  it("gives success to a stacked sub PR of an Epic that waits for nothing", async () => {
    const w: World = { labels: [], baseRef: "feat/1-first", unlinked: true, body: "Fixes #69", bodyIssues: { 69: { parent: 851, labels: ["bump:patch"] } } };
    const { api } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.gate, { kind: "free" });
    assert.deepEqual(w.status, { state: "success", description: FREE_DESCRIPTION });
  });
  it("takes what GitHub linked and what the body closes together: either one waiting makes it wait", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", body: "Closes #92\nCloses #69", bodyIssues: { 69: { parent: 851, labels: ["bump:minor"] } } };
    const { api } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(decision.closing.map((i) => i.number), [92, 69]);
    assert.deepEqual(decision.gate, { kind: "wait", parents: [851] });
  });
  it("asks nothing more of a pull request into main whose body closes only what GitHub linked", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", body: "Closes #92\n\n`Closes #5` と書く" };
    const { api, calls } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.ok(!calls.includes("issues"));
    assert.deepEqual(decision.closing.map((i) => i.number), [92]);
    assert.equal(w.autoMergeBy, "gasho-triage");
  });
  it("leaves out a number that is a pull request or no issue, as GitHub closes neither", async () => {
    const w: World = { labels: [], baseRef: "feat/1-first", unlinked: true, body: "Closes #79\nCloses #1000", bodyIssues: { 79: "pull", 1000: null } };
    const { api, calls } = fake(w);
    const { decision } = await review({ api, statuses: api }, REPO, 7);
    assert.equal(calls.filter((c) => c === "issues").length, 1);
    assert.deepEqual(decision.closing, []);
    assert.deepEqual(decision.gate, { kind: "free" });
  });
});

describe("checks that began 6 hours ago or more (#2241)", () => {
  const PULL = { parent: 175, number: 180 };
  const FREE = { state: "success", description: FREE_DESCRIPTION };
  const WAITS = { state: "pending", description: "Epic の PR #180 の承認を待つ" };
  const went = (calls: string[]) => calls.some((c) => c === "enable" || c.endsWith("/merge"));
  const wrote = (calls: string[], state: string) => calls.some((c) => c.includes("/statuses/") && c.endsWith(` ${state}`));
  const old = [{ name: "ci", ago: 7 }];

  it("condition 1: takes main into the sub PR, neither merging it nor turning auto-merge on, and goes on at the new head", async () => {
    // Out of draft, or with hold taken off, long after its checks: they passed, so GitHub would merge it at once
    const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: old, clean: true };
    const { api, calls } = fake(w);
    const { lines } = await review({ api, statuses: api }, REPO, 7);
    assert.equal(calls.filter((c) => c === MERGES).length, 1);
    assert.ok(!went(calls), calls.join(", "));
    assert.match(lines.join("\n"), /6 時間以上前.*main を取り込んだ.*新しい head/);
    // The push runs the bot again, at a head whose checks are new: auto-merge waits for them
    w.clean = false;
    const next = await review({ api, statuses: api }, REPO, 7);
    assert.deepEqual(w.status, FREE);
    assert.match(next.lines.join("\n"), /自動マージを有効にした（必須のチェックが通ったらマージされる）/);
    assert.equal(calls.filter((c) => c === MERGES).length, 1, "once");
  });
  it("condition 1: before epic-approved goes to success, which may be the last check a person's auto-merge waits for", async () => {
    // It waited for an approval, and its parent is bump:patch now
    const w: World = { labels: ["bump:patch"], baseRef: "main", status: WAITS, autoMergeBy: "4rna-y", checks: old };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(calls.includes(MERGES));
    assert.ok(!wrote(calls, "success"), calls.join(", "));
  });
  it("condition 1: goes by the oldest of the required checks, past the first page, and by no other check", async () => {
    const late = [{ name: "lint", ago: 1 }, { name: "epic-approved", ago: 1 }, { name: "ci", ago: 7 }];
    for (const [checks, takes] of [[late, true], [[{ name: "lint", ago: 9 }, { name: "epic-approved", ago: 9 }, { name: "ci", ago: 1 }], false], [[], false]] as const) {
      const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: [...checks] };
      const { api, calls } = fake(w);
      await review({ api, statuses: api }, REPO, 7);
      assert.equal(calls.includes(MERGES), takes, JSON.stringify(checks));
      assert.equal(went(calls), !takes);
    }
  });
  it("condition 2: merges as before when the checks are newer, though main moved", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: [{ name: "ci", ago: 5.9 }], clean: true };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(!calls.includes(MERGES));
    assert.ok(calls.includes(`PUT /repos/${REPO}/pulls/7/merge`));
  });
  it("condition 3: merges as before when main has not moved since the checks, or is all in the branch", async () => {
    for (const o of [{ mainMoved: 8 }, { takeIn: "up to date" }] as const) {
      const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: old, clean: true, ...o };
      const { api, calls } = fake(w);
      await review({ api, statuses: api }, REPO, 7);
      assert.equal(calls.includes(MERGES), "takeIn" in o);
      assert.ok(calls.includes(`PUT /repos/${REPO}/pulls/7/merge`), calls.join(", "));
    }
    const waited: World = { labels: ["bump:minor"], baseRef: "main", status: WAITS, checks: old, takeIn: "up to date" };
    const b = fake(waited);
    await approveSubPr(b.api, REPO, 7, HEAD, PULL);
    assert.equal(waited.status?.state, "success");
    assert.ok(b.calls.includes("enable"));
  });
  it("condition 4: takes nothing in while the sub PR waits for the approval, and does once it is approved, without the success", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", status: WAITS, epicPull: 180, checks: old, clean: true };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(!calls.includes(MERGES) && !calls.includes("ages"), calls.join(", "));
    const r = await approveSubPr(api, REPO, 7, HEAD, PULL);
    assert.ok(calls.includes(MERGES));
    assert.ok(!wrote(calls, "success") && !went(calls), "the old head stays held");
    assert.match(r.line, /main を取り込んだ/);
    assert.equal(r.blocked, undefined);
    // The new head waits again, the Epic bot hears of it, and lets it go once its checks passed
    await review({ api, statuses: api }, REPO, 7);
    assert.equal((w.status as World["status"])?.state, "pending");
    assert.ok(calls.includes("POST /repos/4rtofl/Gasho.Epic/dispatches sub-issue-changed"));
    await approveSubPr(api, REPO, 7, TAKEN, PULL);
    assert.deepEqual(w.status, { state: "success", description: approvedDescription(PULL) });
    assert.ok(went(calls));
    assert.equal(calls.filter((c) => c === MERGES).length, 1, "once");
  });
  it("condition 4: also one approved long ago, when the bot turns its auto-merge on at last", async () => {
    // hold was taken off, or the sub PR under it went into main and GitHub moved its base
    const w: World = { labels: ["bump:minor"], baseRef: "main", status: { state: "success", description: approvedDescription(PULL) }, checks: old, clean: true };
    const { api, calls } = fake(w);
    await review({ api, statuses: api }, REPO, 7);
    assert.ok(calls.includes(MERGES) && !went(calls), calls.join(", "));
  });
  it("condition 7: takes main in once: when the new checks fail, the sub PR waits for them", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: old };
    const { api, calls } = fake(w);
    const { lines } = await review({ api, statuses: api }, REPO, 7);
    assert.match(lines.join("\n"), /通るまで main に入らない/, "the summary says what it waits for");
    for (let i = 0; i < 3; i++) await review({ api, statuses: api }, REPO, 7);
    assert.equal(calls.filter((c) => c === MERGES).length, 1);
    assert.ok(!calls.some((c) => c.endsWith("/merge")), "GitHub merges it once they pass, not the bot");
  });
  it("condition 8: does not merge on the old checks when main cannot be taken in, and says why", async () => {
    for (const [takeIn, why] of [["conflict", /main を取り込めなかった（main と衝突している）/], ["workflows", /main を取り込めなかった（.*`workflows` permission/]] as const) {
      const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: old, clean: true, takeIn };
      const a = fake(w);
      const { lines } = await review({ api: a.api, statuses: a.api }, REPO, 7);
      assert.ok(!went(a.calls), a.calls.join(", "));
      assert.match(lines.join("\n"), why);

      const waited: World = { labels: ["bump:minor"], baseRef: "main", status: WAITS, autoMergeBy: "4rna-y", checks: old, takeIn };
      const b = fake(waited);
      const r = await approveSubPr(b.api, REPO, 7, HEAD, PULL);
      assert.ok(!wrote(b.calls, "success") && !went(b.calls), b.calls.join(", "));
      assert.match(r.blocked ?? "", why, "for the Epic pull request");
    }
  });
  it("condition 8: a limit used up, or GitHub failing, is not taken for an answer: the run stops before it merges", async () => {
    for (const e of [new GitHubError(403, "rate limit", true), new GitHubError(502, "Bad Gateway")]) {
      const w: World = { labels: ["bump:patch"], baseRef: "main", status: FREE, checks: old, clean: true };
      const { api, calls } = fake(w);
      const rest: GitHub["rest"] = (method, path, body) => (path.endsWith("/merges") ? Promise.reject(e) : api.rest(method, path, body));
      await assert.rejects(review({ api: { ...api, rest }, statuses: api }, REPO, 7), e);
      assert.ok(!went(calls));
    }
  });
  it("condition 9: takes nothing into one with hold, a draft, or one stacked on another's branch", async () => {
    for (const o of [{ hold: true }, { draft: true }, { baseRef: "feat/91-first" }]) {
      for (const labels of [["bump:patch"], ["bump:minor"]]) {
        const w: World = { labels, baseRef: "main", checks: old, clean: true, ...o };
        const { api, calls } = fake(w);
        await review({ api, statuses: api }, REPO, 7);
        if (labels[0] === "bump:minor") await approveSubPr(api, REPO, 7, HEAD, PULL);
        assert.ok(!calls.includes(MERGES) && !went(calls), `${JSON.stringify(o)} ${labels}: ${calls.join(", ")}`);
      }
    }
  });
});

describe("the token that takes main in (#2285)", () => {
  const PULL = { parent: 175, number: 180 };
  const WAITS = { state: "pending", description: "Epic の PR #180 の承認を待つ" };
  const old = [{ name: "ci", ago: 7 }];
  /** The same GitHub by two tokens: the one that takes main in, whose calls are kept apart, and the one for the rest. */
  function two(w: World) {
    const { api, calls } = fake(w);
    const taking: string[] = [];
    const kept = <A extends unknown[], R>(f: (...args: A) => R) => (...args: A) => (taking.push(args.slice(0, 2).join(" ")), f(...args));
    const takeIn = { ...api, rest: kept(api.rest), all: kept(api.all), text: kept(api.text), graphql: kept(api.graphql) } as GitHub;
    return { api, calls, takeIn, taking };
  }

  it("conditions 1 and 2: takes main in with it, and reads, writes the status and turns auto-merge on with the others", async () => {
    const free: World = { labels: ["bump:patch"], baseRef: "main", checks: old };
    const a = two(free);
    for (let i = 0; i < 2; i++) await review({ api: a.api, statuses: a.api, takeIn: a.takeIn }, REPO, 7);
    assert.deepEqual(a.taking, [MERGES]);
    assert.equal(free.status?.state, "success");
    assert.ok(a.calls.includes("enable"));

    const waited: World = { labels: ["bump:minor"], baseRef: "main", status: WAITS, checks: old };
    const b = two(waited);
    await approveSubPr(b.api, REPO, 7, HEAD, PULL, b.takeIn);
    assert.deepEqual(b.taking, [MERGES]);
    await approveSubPr(b.api, REPO, 7, TAKEN, PULL, b.takeIn);
    assert.deepEqual(waited.status, { state: "success", description: approvedDescription(PULL) });
    assert.ok(b.calls.includes("enable"));
    assert.deepEqual(b.taking, [MERGES]);
  });
  it("condition 2: does not merge with it, nor turn auto-merge off", async () => {
    const clean: World = { labels: ["bump:patch"], baseRef: "main", clean: true };
    const a = two(clean);
    await review({ api: a.api, statuses: a.api, takeIn: a.takeIn }, REPO, 7);
    assert.ok(a.calls.includes(`PUT /repos/${REPO}/pulls/7/merge`));
    const held: World = { labels: ["bump:patch"], baseRef: "main", hold: true, autoMergeBy: "gasho-triage" };
    const b = two(held);
    await review({ api: b.api, statuses: b.api, takeIn: b.takeIn }, REPO, 7);
    assert.ok(b.calls.includes("disable"));
    assert.deepEqual([...a.taking, ...b.taking], []);
  });
  it("condition 3: without it, takes main in with the one for the rest", async () => {
    const free = fake({ labels: ["bump:patch"], baseRef: "main", checks: old });
    await review({ api: free.api, statuses: free.api, takeIn: undefined }, REPO, 7);
    const waited = fake({ labels: ["bump:minor"], baseRef: "main", status: WAITS, checks: old });
    await approveSubPr(waited.api, REPO, 7, HEAD, PULL, undefined);
    for (const { calls } of [free, waited]) assert.equal(calls.filter((c) => c === MERGES).length, 1);
  });
});
