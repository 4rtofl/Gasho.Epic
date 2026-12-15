// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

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
  FORMER_PAIR_LABELS,
  NEEDED,
  PAIR_HEADING,
  PAIR_LABEL,
  hasPairLabel,
  type Author,
  type PairReview,
} from "./pair.ts";
import { sameContent } from "./content.ts";
import type { Acceptance } from "./plan.ts";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const people = { logins: ["4rna-y", "totosuki", "yu1sh"] };
const author: Author = { login: "4rna-y", type: "User" };
const bot: Author = { login: "gasho-triage[bot]", type: "Bot" };
const r = (user: string, state = "APPROVED", commit = HEAD, userType = "User"): PairReview => ({ user, userType, state, commit });
const done: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（1/1）" };

describe("the repositories left out of the approvals for now (#677)", () => {
  const GPUI = ["Gasho.GPUI"];
  it("leaves out a parent whose sub-issues are all there", () => {
    assert.equal(isPairExempt(["Gasho.GPUI"], 1, GPUI), true);
    assert.equal(isPairExempt(["Gasho.GPUI", "Gasho.GPUI"], 2, GPUI), true);
  });
  it("keeps the approvals with another repository, no sub-issue, or sub-issues that were not read", () => {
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
    assert.match(pairExemptNote(["Gasho.GPUI", "Gasho.GPUI"]), /`ui-ux` がありますが、sub-issue がすべて Gasho\.GPUI にあるので、`review:ui-ux` の Approve は待たず.*一時的.*#677/);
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

describe("the label and how many (#711)", () => {
  it("waits for one person, under a label with no number in its name", () => {
    assert.equal(NEEDED, 1);
    assert.equal(PAIR_LABEL.name, "review:ui-ux");
    assert.equal(PAIR_LABEL.color, "5319e7");
    assert.match(PAIR_LABEL.description, /起票者以外の Org の人 1 人の Approve で受け入れる（#619・#711）/);
    assert.deepEqual(FORMER_PAIR_LABELS, ["review:two-approvals"]);
    assert.doesNotMatch(PAIR_HEADING, /\d/);
  });

  it("reads the label by its name now and the one before", () => {
    assert.equal(hasPairLabel(["staging", "review:ui-ux"]), true);
    assert.equal(hasPairLabel(["review:two-approvals"]), true);
    assert.equal(hasPairLabel(["review:human", "ui-ux"]), false);
  });
});

describe("pairApprovalOf", () => {
  it("passes on one approval of the head commit by a person but the author, either of them", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, author, HEAD), { kind: "approved", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("yu1sh")], people, author, HEAD), { kind: "approved", by: ["yu1sh"] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("yu1sh")], people, author, HEAD), { kind: "approved", by: ["totosuki", "yu1sh"] });
  });

  it("counts a private member by the list, whatever GitHub says of the association", () => {
    // PairReview has no author_association: the list of people alone decides
    assert.equal(pairApprovalOf([r("totosuki")], { logins: ["totosuki", "yu1sh"] }, author, HEAD).kind, "approved");
  });

  it("waits with none, with the author's alone, with an older commit's, and with one from outside the people", () => {
    assert.deepEqual(pairApprovalOf([], people, author, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("4rna-y")], people, author, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("yu1sh", "APPROVED", OLD)], people, author, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("guest")], people, author, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("someone[bot]", "APPROVED", HEAD, "Bot")], { logins: [...people.logins, "someone[bot]"] }, author, HEAD).kind, "waiting");
    assert.deepEqual(pairApprovalOf([r("totosuki", "COMMENTED")], people, author, HEAD), { kind: "waiting", by: [] });
  });

  it("counts anyone of the organization when a bot opened the parent, the one who would be the author too", () => {
    assert.deepEqual(pairApprovalOf([r("4rna-y")], people, bot, HEAD), { kind: "approved", by: ["4rna-y"] });
    assert.equal(pairApprovalOf([r("totosuki")], people, bot, HEAD).kind, "approved");
  });

  it("holds on a request for changes until that person reviews again; comments do not change the latest", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("4rna-y", "CHANGES_REQUESTED")], people, author, HEAD), { kind: "changes_requested", by: "4rna-y" });
    assert.deepEqual(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh", "COMMENTED"), r("totosuki")], people, author, HEAD), { kind: "changes_requested", by: "yu1sh" });
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh"), r("totosuki")], people, author, HEAD).kind, "approved");
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh", "APPROVED", OLD), r("totosuki")], people, author, HEAD).kind, "approved");
    assert.equal(pairApprovalOf([r("yu1sh"), r("yu1sh", "DISMISSED")], people, author, HEAD).kind, "waiting");
  });
});

describe("pairApprovalOf, built again on a newer main (#745)", () => {
  const KEY = "1".repeat(16);
  const same = sameContent(HEAD, KEY, [{ commit: OLD, key: KEY }]);
  const changed = sameContent(HEAD, KEY, [{ commit: OLD, key: "2".repeat(16) }]);
  const unknown = sameContent(HEAD, KEY, []);

  it("counts an approval of an earlier commit when its key is the key now", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD)], people, author, HEAD, same), { kind: "approved", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, author, HEAD, same), { kind: "approved", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("4rna-y", "APPROVED", OLD)], people, author, HEAD, same), { kind: "waiting", by: [] });
  });

  it("does not count it when the key changed, or when the table does not hold the commit", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD)], people, author, HEAD, changed), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD)], people, author, HEAD, unknown), { kind: "waiting", by: [] });
  });

  it("keeps a request for changes of an earlier commit until that person reviews again, whatever the key", () => {
    for (const current of [same, changed]) {
      assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD), r("yu1sh", "CHANGES_REQUESTED", OLD)], people, author, HEAD, current), { kind: "changes_requested", by: "yu1sh" });
    }
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED", OLD), r("yu1sh")], people, author, HEAD, same).kind, "approved");
  });

  it("asks no one who reviewed the same content already", () => {
    assert.deepEqual(pairReviewersToRequest(people, author, [], [r("yu1sh", "COMMENTED", OLD)], HEAD, same), ["totosuki"]);
    assert.deepEqual(pairReviewersToRequest(people, author, [], [r("yu1sh", "COMMENTED", OLD)], HEAD, changed), ["totosuki", "yu1sh"]);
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
    assert.deepEqual(pairGate(done, { kind: "approved", by: ["yu1sh"] }, author), { state: "success", description: "review:ui-ux：@yu1sh が Approve した" });
    assert.equal(pairGate(done, { kind: "changes_requested", by: "yu1sh" }, author).state, "pending");
    assert.deepEqual(pairGate(done, { kind: "waiting", by: [] }, author), {
      state: "pending",
      description: "review:ui-ux：起票者（@4rna-y）以外の Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）",
    });
    assert.equal(pairGate(done, { kind: "waiting", by: [] }, bot).description, "review:ui-ux：Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）");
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
    const text = pairSection({ author, approval: { kind: "waiting", by: [] }, state: { head: HEAD, approved: false, by: [] } });
    assert.match(text, /^## レビュー（UI\/UX の変更）\n/);
    assert.match(text, /`review:ui-ux` にしました（#619）。`bump:\*` によらず、親の Issue を立てた @4rna-y 以外の Org の人のうち 1 人が今の中身に Approve すると、`epic-acceptance` が通ります。/);
    assert.match(text, /@4rna-y の Approve は数えません/);
    assert.match(text, /今の中身への Approve：0\/1。/);
    assert.doesNotMatch(text, /2 人/);
    assert.deepEqual(parsePairState(text), { head: HEAD, approved: false, by: [] });
    assert.match(pairSection({ author, approval: { kind: "approved", by: ["yu1sh"] } }), /今の中身に @yu1sh が Approve しました。/);
    assert.doesNotMatch(pairSection({ author: bot }), /数えません/);
  });
});
