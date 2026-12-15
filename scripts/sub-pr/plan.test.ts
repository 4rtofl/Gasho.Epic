// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eligibility, mergeableNow, step, type ClosingIssue, type PullRequest } from "./plan.ts";

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7,
  state: "open",
  draft: false,
  headRepo: "4rtofl/Gasho.Hub",
  baseRepo: "4rtofl/Gasho.Hub",
  baseRef: "main",
  defaultBranch: "main",
  headSha: "a".repeat(40),
  nodeId: "PR_x",
  autoMerge: false,
  ...over,
});
const issue = (over: Partial<ClosingIssue> = {}): ClosingIssue => ({ repo: "4rtofl/Gasho.Hub", number: 92, parentRepo: "4rtofl/Gasho.Epic", parentNumber: 175, ...over });
const elig = (p: PullRequest, c: ClosingIssue[]) => eligibility(p, c, 2);
const isBot = (login: string | undefined) => login === "gasho-triage";

describe("eligibility", () => {
  it("takes a pull request into main that closes sub-issues of parents in Gasho.Epic, whatever their bump", () => {
    assert.deepEqual(elig(pr(), [issue(), issue({ number: 93, parentNumber: 176 })]), { ok: true });
  });
  it("leaves out drafts, closed ones, forks and other base branches", () => {
    assert.equal(elig(pr({ draft: true }), [issue()]).ok, false);
    assert.equal(elig(pr({ state: "merged" }), [issue()]).ok, false);
    assert.equal(elig(pr({ headRepo: "someone/Gasho.Hub" }), [issue()]).ok, false);
    assert.equal(elig(pr({ headRepo: null }), [issue()]).ok, false);
    assert.equal(elig(pr({ baseRef: "release" }), [issue()]).ok, false);
  });
  it("needs required checks on the branch (#33)", () => {
    assert.deepEqual(eligibility(pr(), [issue()], 0), { ok: false, why: "main のルールセットに必須のチェックが無い" });
  });
  it("needs closing issues, every one in the same repository and under a parent in Gasho.Epic", () => {
    assert.equal(elig(pr(), []).ok, false);
    assert.match((elig(pr(), [issue(), issue({ number: 5, parentRepo: null })]) as { why: string }).why, /Gasho\.Epic の親につながっていない Issue を閉じる：4rtofl\/Gasho\.Hub#5/);
    assert.equal(elig(pr(), [issue({ parentRepo: "4rtofl/Gasho.Hub", parentNumber: 1 })]).ok, false);
    assert.match((elig(pr(), [issue({ repo: "4rtofl/Gasho.Web" })]) as { why: string }).why, /ほかのリポジトリ/);
  });
});

describe("step", () => {
  it("turns auto-merge on when it qualifies and it is off", () => {
    assert.deepEqual(step(pr(), { ok: true }, isBot), { kind: "enable" });
    assert.equal(step(pr({ autoMerge: true, autoMergeBy: "4rna-y" }), { ok: true }, isBot).kind, "leave");
  });
  it("turns off only the bot's own auto-merge when it no longer qualifies", () => {
    assert.deepEqual(step(pr({ autoMerge: true, autoMergeBy: "gasho-triage" }), { ok: false, why: "x" }, isBot), { kind: "disable", why: "x" });
    assert.equal(step(pr({ autoMerge: true, autoMergeBy: "4rna-y" }), { ok: false, why: "x" }, isBot).kind, "leave");
    assert.equal(step(pr(), { ok: false, why: "x" }, isBot).kind, "leave");
  });
});

describe("mergeableNow", () => {
  it("knows GitHub's refusal for a pull request that can be merged already", () => {
    assert.equal(mergeableNow(new Error("GraphQL: Pull request Pull request is in clean status")), true);
    assert.equal(mergeableNow(new Error("GraphQL: Auto merge is not allowed for this repository")), false);
  });
});
