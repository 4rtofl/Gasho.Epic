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
}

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
      if (path.startsWith("/repos/4rtofl/Gasho.Epic/pulls?")) return (w.epicPull ? [{ number: w.epicPull, html_url: `https://github.com/4rtofl/Gasho.Epic/pull/${w.epicPull}` }] : []) as T;
      if (path.startsWith("/repos/4rtofl/Gasho.Epic/dispatches")) return undefined as T;
      if (path.includes("/merge")) return {} as T;
      throw new Error(`unexpected ${method} ${path}`);
    },
    async all<T>(path: string): Promise<T[]> {
      calls.push(`GET ${path}`);
      if (path.includes("/rules/branches/")) return [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci" }] } }] as T[];
      throw new Error(`unexpected ${path}`);
    },
    async text() {
      return undefined;
    },
    async graphql<T>(query: string): Promise<T> {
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
      return {
        repository: {
          nameWithOwner: REPO,
          defaultBranchRef: { name: "main" },
          pullRequest: {
            id: "PR_x",
            number: 7,
            state: "OPEN",
            isDraft: false,
            baseRefName: w.baseRef,
            headRefOid: w.head ?? HEAD,
            changedFiles: 1,
            headRepository: { nameWithOwner: REPO },
            autoMergeRequest: w.autoMergeBy ? { enabledBy: { login: w.autoMergeBy } } : null,
            closingIssuesReferences: {
              totalCount: 1,
              nodes: [
                {
                  number: 92,
                  repository: { nameWithOwner: REPO },
                  parent: { number: 175, repository: { nameWithOwner: "4rtofl/Gasho.Epic" }, labels: { nodes: w.labels.map((name) => ({ name })) }, subIssues: { totalCount: 1, nodes: [{ repository: { name: "Gasho.Hub" } }] } },
                },
              ],
            },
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
    const w: World = { labels: ["ui-ux", "bump:patch"], baseRef: "main" };
    const { api, calls } = fake(w);
    const { lines } = await review({ api }, REPO, 7);
    assert.ok(!calls.includes("enable"));
    assert.ok(!calls.some((c) => c.includes("/status")));
    assert.match(lines[0], /トークンが無い/);
  });
});

describe("approveSubPr (#896, for #897)", () => {
  it("puts success on the head and turns auto-merge on", async () => {
    const w: World = { labels: ["bump:minor"], baseRef: "main", status: { state: "pending", description: "Epic の PR #180 の承認を待つ" }, epicPull: 180 };
    const { api, calls } = fake(w);
    const line = await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180, url: "https://github.com/4rtofl/Gasho.Epic/pull/180" });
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
    const line = await approveSubPr(api, REPO, 7, HEAD, { parent: 175, number: 180 });
    assert.match(line, /head が aaaaaaa から bbbbbbb に変わった/);
    assert.ok(!calls.some((c) => c.includes("/statuses/") || c === "enable"));
  });
  it("leaves a pull request that waits for nothing", async () => {
    const w: World = { labels: ["bump:patch"], baseRef: "main" };
    const { api, calls } = fake(w);
    assert.match(await approveSubPr(api, REPO, 7, HEAD, { parent: 175 }), /承認を待たない/);
    assert.ok(!calls.some((c) => c.includes("/statuses/")));
  });
});
