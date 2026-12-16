// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approvedHead, autoTarget, buildPrefix, commentBody, commentWrite, parentOf, parsePairState, plan, stageUrl, type Comment, type CommentState, type Parent, type PullRequest } from "./plan.ts";

const HEAD = "a".repeat(40);
const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 700,
  state: "open",
  draft: false,
  headRef: "epic/614",
  sameRepo: true,
  headSha: HEAD,
  labels: [],
  body: "Closes #614",
  ...over,
});
const parent = (over: Partial<Parent> = {}): Parent => ({ labels: ["bump:minor", "ui-ux"], subIssueRepos: ["Gasho.Web", "Gasho.Epic"], ...over });
const pair = (o: { head?: string; approved?: boolean; by?: string[] }) =>
  `<!-- gasho-epic-two-approvals ${JSON.stringify({ head: o.head ?? HEAD, approved: o.approved ?? true, by: o.by ?? ["a", "b"] })} -->`;

describe("parentOf", () => {
  it("reads epic/<n> of this repository only", () => {
    assert.equal(parentOf({ headRef: "epic/614", sameRepo: true }), 614);
    assert.equal(parentOf({ headRef: "epic/614", sameRepo: false }), undefined);
    assert.equal(parentOf({ headRef: "feat/623-staging", sameRepo: true }), undefined);
    assert.equal(parentOf({ headRef: "epic/614x", sameRepo: true }), undefined);
  });
});

describe("autoTarget", () => {
  it("needs ui-ux and a sub-issue in a repository with a screen", () => {
    assert.equal(autoTarget(parent()), true);
    for (const r of ["Gasho.Hub", "Gasho.Daemon"]) assert.equal(autoTarget(parent({ subIssueRepos: [r] })), true);
    // The stage carries the plugins of the pull request's Gasho.Plugins (#760).
    assert.equal(autoTarget(parent({ subIssueRepos: ["Gasho.Plugins"] })), true);
    assert.equal(autoTarget(parent({ labels: ["bump:patch"], subIssueRepos: ["Gasho.Plugins"] })), false);
    assert.equal(autoTarget(parent({ labels: ["bump:minor"] })), false);
    assert.equal(autoTarget(parent({ subIssueRepos: ["Gasho.Epic", "Gasho.GPUI", "Gasho.Mobile"] })), false);
  });
});

describe("parsePairState", () => {
  it("reads the hidden comment #611 writes", () => {
    assert.deepEqual(parsePairState(`本文\n\n${pair({ by: ["x", "y"] })}\n`), { head: HEAD, approved: true, by: ["x", "y"] });
    assert.equal(parsePairState("no comment"), undefined);
    assert.equal(parsePairState(null), undefined);
    assert.equal(parsePairState("<!-- gasho-epic-two-approvals {broken} -->"), undefined);
    assert.equal(parsePairState('<!-- gasho-epic-two-approvals {"head":1,"approved":true,"by":[]} -->'), undefined);
  });
  it("counts an approval of the head commit only", () => {
    assert.equal(approvedHead({ headSha: HEAD, body: pair({}) }), true);
    assert.equal(approvedHead({ headSha: HEAD, body: pair({ head: "b".repeat(40) }) }), false);
    assert.equal(approvedHead({ headSha: HEAD, body: pair({ approved: false }) }), false);
  });
});

describe("plan", () => {
  it("deploys a target that is not a draft, and puts the label on", () => {
    assert.deepEqual(plan(pr(), parent()), { action: "deploy", reason: "`ui-ux` の親で、ステージのリポジトリに sub-issue がある", addLabel: true });
    assert.equal(plan(pr({ labels: ["staging"] }), parent()).addLabel, false);
  });
  it("deploys a ui-ux parent whose only sub-issue is in Gasho.Plugins (#760)", () => {
    assert.deepEqual(plan(pr(), parent({ subIssueRepos: ["Gasho.Plugins"] })), { action: "deploy", reason: "`ui-ux` の親で、ステージのリポジトリに sub-issue がある", addLabel: true });
  });
  it("waits while it is a draft", () => {
    assert.deepEqual(plan(pr({ draft: true }), parent()), { action: "none", reason: "Draft のあいだは上げない", addLabel: true });
  });
  it("takes a pull request a person labeled staging, whatever the parent", () => {
    assert.equal(plan(pr({ labels: ["staging"] }), parent({ labels: [] })).action, "deploy");
    assert.equal(plan(pr({ labels: ["staging"] }), undefined).action, "deploy");
  });
  it("tears down on staging:skip, and never puts the label on", () => {
    assert.deepEqual(plan(pr({ labels: ["staging", "staging:skip"] }), parent()), { action: "teardown", reason: "`staging:skip` が付いている", addLabel: false });
    assert.equal(plan(pr({ labels: ["staging:skip"] }), parent()).addLabel, false);
  });
  it("tears down when the head got its approvals (one person since #711), or the pull request closed", () => {
    assert.deepEqual(plan(pr({ labels: ["staging"], body: pair({ by: ["yu1sh"] }) }), parent()), { action: "teardown", reason: "今のコミットに Approve がそろった", addLabel: false });
    assert.equal(plan(pr({ labels: ["staging"], body: pair({ head: "c".repeat(40) }) }), parent()).action, "deploy");
    assert.equal(plan(pr({ state: "closed", labels: ["staging"] }), parent()).action, "teardown");
    assert.equal(plan(pr({ state: "closed", draft: true }), parent()).action, "teardown");
  });
  it("tears down what is no longer a target (a person took staging off)", () => {
    assert.equal(plan(pr(), parent({ labels: [] })).action, "teardown");
  });
  it("leaves alone pull requests that are not Epic's", () => {
    assert.equal(plan(pr({ headRef: "feat/1-x", labels: ["staging"] }), parent()).action, "none");
    assert.equal(plan(pr({ sameRepo: false, labels: ["staging"] }), parent()).action, "none");
  });
});

describe("stageUrl and buildPrefix", () => {
  it("makes the link and the R2 keys", () => {
    assert.equal(stageUrl("https://stage.example/", 7), "https://stage.example/7/");
    assert.equal(buildPrefix(7, HEAD), `pr/7/${HEAD}/`);
    assert.equal(buildPrefix(7), "pr/7/");
  });
});

describe("the comment with the link", () => {
  const up: CommentState = { state: "up", sha: HEAD, url: "https://stage.example/700/" };
  const down: CommentState = { state: "down", reason: "PR が閉じた" };
  const bot = { login: "github-actions[bot]", type: "Bot" };
  const by = (user: Comment["user"], body: string, id = 1): Comment => ({ id, body, user });

  it("shows the link and the short commit while up, and only the reason when down", () => {
    const body = commentBody(up);
    assert.match(body, / https:\/\/stage\.example\/700\//);
    assert.match(body, /`a{7}`\n/);
    assert.match(body, /入力欄で「\/」を打つと、モックのシナリオ（待つあいだ・質問など）を選べます。/);
    assert.doesNotMatch(commentBody(down), /シナリオ/);
    assert.match(commentBody(down), /破棄しました：PR が閉じた$/);
    assert.doesNotMatch(commentBody(down), /https?:/);
  });
  it("writes one comment, and rewrites it from then on", () => {
    assert.deepEqual(commentWrite([], up), { body: commentBody(up) });
    const next: CommentState = { ...up, sha: "b".repeat(40) };
    assert.deepEqual(commentWrite([by(bot, commentBody(up), 5)], next), { id: 5, body: commentBody(next) });
    assert.equal(commentWrite([by(bot, commentBody(up))], up), undefined);
    assert.deepEqual(commentWrite([by(bot, commentBody(down), 5)], up), { id: 5, body: commentBody(up) });
  });
  it("goes down only over a comment that shows the link", () => {
    assert.deepEqual(commentWrite([by(bot, commentBody(up), 5)], down), { id: 5, body: commentBody(down) });
    assert.equal(commentWrite([by(bot, commentBody(down))], { state: "down", reason: "ほかの理由" }), undefined);
    assert.equal(commentWrite([], down), undefined);
  });
  it("never takes another's comment for its own", () => {
    const others = [
      by({ login: "4rna-y", type: "User" }, commentBody(up)),
      by({ login: "gasho-epic[bot]", type: "Bot" }, commentBody(up)),
      by(null, commentBody(up)),
      by(bot, `> ${commentBody(up)}`),
      by(bot, "ほかのコメント"),
    ];
    assert.equal(commentWrite(others, down), undefined);
    assert.deepEqual(commentWrite(others, up), { body: commentBody(up) });
  });
  it("takes the Gasho Triage App's comment for its own, and keeps rewriting one from before #965", () => {
    const app = { login: "gasho-triage[bot]", type: "Bot" };
    assert.deepEqual(commentWrite([by(app, commentBody(up), 5)], down), { id: 5, body: commentBody(down) });
    assert.equal(commentWrite([by(app, commentBody(up))], up), undefined);
    const next: CommentState = { ...up, sha: "b".repeat(40) };
    assert.deepEqual(commentWrite([by(bot, commentBody(up), 3), by(app, commentBody(up), 5)], next), { id: 3, body: commentBody(next) });
  });
});
