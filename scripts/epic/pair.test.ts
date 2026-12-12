import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  counts,
  isPairExempt,
  isUiUx,
  orgPeopleOf,
  orgPeopleOfMembers,
  pairApprovalOf,
  pairComment,
  pairExemptNote,
  pairGate,
  pairReviewersToRequest,
  pairSection,
  parsePairState,
  type Author,
  type PairReview,
} from "./pair.ts";
import type { Acceptance } from "./plan.ts";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const people = { logins: ["4rna-y", "totosuki", "yu1sh"] };
const author: Author = { login: "4rna-y", type: "User" };
const bot: Author = { login: "gasho-triage[bot]", type: "Bot" };
const r = (user: string, state = "APPROVED", commit = HEAD, userType = "User"): PairReview => ({ user, userType, state, commit });
const done: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（1/1）" };

describe("the repositories left out of the two approvals for now (#677)", () => {
  const GPUI = ["Gasho.GPUI"];
  it("leaves out a parent whose sub-issues are all there", () => {
    assert.equal(isPairExempt(["Gasho.GPUI"], 1, GPUI), true);
    assert.equal(isPairExempt(["Gasho.GPUI", "Gasho.GPUI"], 2, GPUI), true);
  });
  it("keeps two approvals with another repository, no sub-issue, or sub-issues that were not read", () => {
    assert.equal(isPairExempt(["Gasho.GPUI", "Gasho.Web"], 2, GPUI), false);
    assert.equal(isPairExempt(["Gasho.Web"], 1, GPUI), false);
    assert.equal(isPairExempt([], 0, GPUI), false);
    assert.equal(isPairExempt([], 1, GPUI), false);
    assert.equal(isPairExempt(["Gasho.GPUI"], 2, GPUI), false);
  });
  it("leaves out no one once the list is empty", () => {
    assert.equal(isPairExempt(["Gasho.GPUI"], 1, []), false);
  });
  it("says why in the body", () => {
    assert.match(pairExemptNote(["Gasho.GPUI", "Gasho.GPUI"]), /`ui-ux` がありますが、sub-issue がすべて Gasho\.GPUI にあるので、2 人の Approve は待たず.*一時的.*#677/);
  });
});

describe("who the people are", () => {
  it("reads ui-ux from the parent's labels", () => {
    assert.equal(isUiUx(["bump:patch", "ui-ux"]), true);
    assert.equal(isUiUx(["bump:minor"]), false);
  });

  it("are the organization's members but bots, private ones too", () => {
    const members = [
      { login: "yu1sh", type: "User" },
      { login: "4rna-y", type: "User" },
      { login: "totosuki", type: "User" },
      { login: "gasho-epic[bot]", type: "Bot" },
      { login: "yu1sh", type: "User" },
    ];
    assert.deepEqual(orgPeopleOfMembers(members), { logins: ["4rna-y", "totosuki", "yu1sh"] });
  });

  it("fall back on the collaborators but the outside ones and bots, and say so", () => {
    const all = [
      { login: "yu1sh", type: "User" },
      { login: "4rna-y", type: "User" },
      { login: "guest", type: "User" },
      { login: "gasho-epic[bot]", type: "Bot" },
    ];
    assert.deepEqual(orgPeopleOf(all, [{ login: "Guest" }]), { logins: ["4rna-y", "yu1sh"], fallback: true });
  });

  it("leaves out the parent's author, unless a bot opened the parent", () => {
    assert.equal(counts("4RNA-Y", author), false);
    assert.equal(counts("totosuki", author), true);
    assert.equal(counts("4rna-y", bot), true);
  });
});

describe("pairApprovalOf", () => {
  it("passes on two people's approvals of the head commit", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("yu1sh")], people, author, HEAD), { kind: "approved", by: ["totosuki", "yu1sh"] });
  });

  it("counts a private member by the list, whatever GitHub says of the association", () => {
    // PairReview has no author_association: the list of people alone decides
    assert.equal(pairApprovalOf([r("totosuki"), r("yu1sh")], { logins: ["totosuki", "yu1sh"] }, author, HEAD).kind, "approved");
  });

  it("waits with one approval, with the author's, with an older commit's, and with one from outside the people", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, author, HEAD), { kind: "waiting", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("4rna-y")], people, author, HEAD), { kind: "waiting", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("yu1sh", "APPROVED", OLD)], people, author, HEAD), { kind: "waiting", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("guest")], people, author, HEAD), { kind: "waiting", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("someone[bot]", "APPROVED", HEAD, "Bot")], { logins: [...people.logins, "someone[bot]"] }, author, HEAD).kind, "waiting");
  });

  it("counts everyone of the organization when a bot opened the parent", () => {
    assert.equal(pairApprovalOf([r("4rna-y"), r("totosuki")], people, bot, HEAD).kind, "approved");
  });

  it("holds on a request for changes until that person reviews again; comments do not change the latest", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("yu1sh"), r("4rna-y", "CHANGES_REQUESTED")], people, author, HEAD), { kind: "changes_requested", by: "4rna-y" });
    assert.deepEqual(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh", "COMMENTED"), r("totosuki")], people, author, HEAD), { kind: "changes_requested", by: "yu1sh" });
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh"), r("totosuki")], people, author, HEAD).kind, "approved");
    assert.equal(pairApprovalOf([r("yu1sh"), r("yu1sh", "DISMISSED"), r("totosuki")], people, author, HEAD).kind, "waiting");
  });
});

describe("pairReviewersToRequest", () => {
  it("asks the people but the author, not asked yet and with no review of the head", () => {
    assert.deepEqual(pairReviewersToRequest(people, author, [], [], HEAD), ["totosuki", "yu1sh"]);
    assert.deepEqual(pairReviewersToRequest(people, author, ["TotoSuki"], [], HEAD), ["yu1sh"]);
    assert.deepEqual(pairReviewersToRequest(people, author, [], [r("yu1sh", "COMMENTED")], HEAD), ["totosuki"]);
    assert.deepEqual(pairReviewersToRequest(people, author, [], [r("yu1sh", "APPROVED", OLD)], HEAD), ["totosuki", "yu1sh"]);
    assert.deepEqual(pairReviewersToRequest(people, bot, [], [], HEAD), ["4rna-y", "totosuki", "yu1sh"]);
  });
});

describe("pairGate", () => {
  it("keeps what the sub-issues say until they are all on main", () => {
    const sub: Acceptance = { state: "pending", description: "main に入った sub-issue：0/1" };
    assert.deepEqual(pairGate(sub, { kind: "approved", by: ["a", "b"] }, author), sub);
  });

  it("says who approved, who asked for changes, and how many it waits for", () => {
    assert.deepEqual(pairGate(done, { kind: "approved", by: ["totosuki", "yu1sh"] }, author), { state: "success", description: "review:two-approvals：@totosuki・@yu1sh が Approve した" });
    assert.equal(pairGate(done, { kind: "changes_requested", by: "yu1sh" }, author).state, "pending");
    assert.deepEqual(pairGate(done, { kind: "waiting", by: ["yu1sh"] }, author), {
      state: "pending",
      description: "review:two-approvals：今のコミットへの起票者（@4rna-y）以外の Org の人 2 人の Approve を待つ（1/2：@yu1sh）",
    });
    assert.match(pairGate(done, { kind: "waiting", by: [] }, bot).description, /今のコミットへのOrg の人 2 人/);
  });
});

describe("the state in the body", () => {
  it("round-trips, and ignores what is not the bot's", () => {
    const s = { head: HEAD, approved: true, by: ["totosuki", "yu1sh"] };
    assert.deepEqual(parsePairState(`x\n${pairComment(s)}\ny`), s);
    assert.equal(parsePairState("<!-- gasho-epic-two-approvals {\"head\":1} -->"), undefined);
    assert.equal(parsePairState("<!-- gasho-epic-two-approvals {not json} -->"), undefined);
    assert.equal(parsePairState(null), undefined);
  });

  it("the section says who counts and carries the state", () => {
    const text = pairSection({ author, approval: { kind: "waiting", by: ["yu1sh"] }, state: { head: HEAD, approved: false, by: ["yu1sh"] } });
    assert.match(text, /^## レビュー（2 人の Approve）/);
    assert.match(text, /@4rna-y の Approve は数えません/);
    assert.match(text, /1\/2（@yu1sh）/);
    assert.deepEqual(parsePairState(text), { head: HEAD, approved: false, by: ["yu1sh"] });
    assert.doesNotMatch(pairSection({ author: bot }), /数えません/);
  });
});
