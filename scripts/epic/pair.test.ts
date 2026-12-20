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
  leftOutOf,
  pairRequestsToDrop,
  reviewerOf,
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
const user = (login: string) => ({ login, type: "User" });
/** No one assigned: the parent's author is left out, or no one when a bot opened it. */
const byAuthor = leftOutOf(author, [], people);
const byBot = leftOutOf(bot, [], people);
const r = (user: string, state = "APPROVED", commit = HEAD, userType = "User"): PairReview => ({ user, userType, state, commit });
const done: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（1/1）" };

describe("the repositories left out of the approvals (#677, #1065)", () => {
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
    assert.match(pairExemptNote(["Gasho.GPUI", "Gasho.GPUI"]), /`ui-ux` がありますが、sub-issue がすべて Gasho\.GPUI にあるので、`review:ui-ux` の Approve は待たず.*（一時的な扱いです。#677）。$/);
  });
  it("says Gasho.Installer is left out for good (#1065), and why each one is when both are", () => {
    const installer = pairExemptNote(["Gasho.Installer"]);
    assert.match(installer, /sub-issue がすべて Gasho\.Installer にあるので、`review:ui-ux` の Approve は待たず、`bump:\*` の流れで進めます（ずっとこの扱いです。画面を検証ステージで触れません。#1065）。$/);
    assert.doesNotMatch(installer, /一時的|#677/);
    assert.match(
      pairExemptNote(["Gasho.Installer", "Gasho.GPUI", "Gasho.Installer"]),
      /sub-issue がすべて Gasho\.GPUI・Gasho\.Installer にあるので.*（Gasho\.GPUI は一時的な扱いです。#677。Gasho\.Installer はずっとこの扱いです。画面を検証ステージで触れません。#1065）。$/,
    );
  });
  it("says Gasho.Senju is left out for good (#1112), and why each one is with the others", () => {
    const senju = pairExemptNote(["Gasho.Senju"]);
    assert.match(senju, /sub-issue がすべて Gasho\.Senju にあるので、`review:ui-ux` の Approve は待たず、`bump:\*` の流れで進めます（ずっとこの扱いです。画面を検証ステージで触れません。#1112）。$/);
    assert.doesNotMatch(senju, /一時的|#677|#1065/);
    assert.match(
      pairExemptNote(["Gasho.Senju", "Gasho.Installer", "Gasho.GPUI"]),
      /sub-issue がすべて Gasho\.GPUI・Gasho\.Installer・Gasho\.Senju にあるので.*（Gasho\.GPUI は一時的な扱いです。#677。Gasho\.Installer はずっとこの扱いです。画面を検証ステージで触れません。#1065。Gasho\.Senju はずっとこの扱いです。画面を検証ステージで触れません。#1112）。$/,
    );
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

  it("leaves out the parent's author when no one is assigned, unless a bot opened the parent", () => {
    assert.deepEqual(byAuthor, { by: "author", logins: ["4rna-y"] });
    assert.equal(counts("4RNA-Y", byAuthor), false);
    assert.equal(counts("totosuki", byAuthor), true);
    assert.deepEqual(byBot, { by: "author", logins: [] });
    assert.equal(counts("4rna-y", byBot), true);
  });

  it("leaves out the parent's assignees instead of its author, but bots (#887)", () => {
    const left = leftOutOf(author, [user("yu1sh"), user("totosuki"), { login: "Copilot", type: "Bot" }], people);
    assert.deepEqual(left, { by: "assignees", logins: ["totosuki", "yu1sh"] });
    assert.equal(counts("4rna-y", left), true, "the author counts once someone is assigned");
    assert.equal(counts("YU1SH", left), false);
    assert.deepEqual(leftOutOf(bot, [user("totosuki")], people), { by: "assignees", logins: ["totosuki"] });
    assert.deepEqual(leftOutOf(author, [{ login: "Copilot", type: "Bot" }], people), byAuthor, "a bot alone is no one assigned");
  });

  it("leaves out no one when leaving them out would leave none of the people (#887)", () => {
    const all = leftOutOf(author, people.logins.map(user), people);
    assert.deepEqual(all, { by: "assignees", logins: [], everyone: true });
    for (const p of people.logins) assert.equal(counts(p, all), true);
    assert.deepEqual(leftOutOf(author, [], { logins: ["4rna-y"] }), { by: "author", logins: [], everyone: true });
  });
});

describe("the label and how many (#711)", () => {
  it("waits for one person, under a label with no number in its name", () => {
    assert.equal(NEEDED, 1);
    assert.equal(PAIR_LABEL.name, "review:ui-ux");
    assert.equal(PAIR_LABEL.color, "5319e7");
    assert.match(PAIR_LABEL.description, /Assign の人（無ければ起票者）以外の Org の人 1 人の Approve で受け入れる（#619・#711・#887）/);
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
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, byAuthor, HEAD), { kind: "approved", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("yu1sh")], people, byAuthor, HEAD), { kind: "approved", by: ["yu1sh"] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("yu1sh")], people, byAuthor, HEAD), { kind: "approved", by: ["totosuki", "yu1sh"] });
  });

  it("counts a private member by the list, whatever GitHub says of the association", () => {
    // PairReview has no author_association: the list of people alone decides
    assert.equal(pairApprovalOf([r("totosuki")], { logins: ["totosuki", "yu1sh"] }, byAuthor, HEAD).kind, "approved");
  });

  it("waits with none, with the author's alone, with an older commit's, and with one from outside the people", () => {
    assert.deepEqual(pairApprovalOf([], people, byAuthor, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("4rna-y")], people, byAuthor, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("yu1sh", "APPROVED", OLD)], people, byAuthor, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("guest")], people, byAuthor, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("someone[bot]", "APPROVED", HEAD, "Bot")], { logins: [...people.logins, "someone[bot]"] }, byAuthor, HEAD).kind, "waiting");
    assert.deepEqual(pairApprovalOf([r("totosuki", "COMMENTED")], people, byAuthor, HEAD), { kind: "waiting", by: [] });
  });

  it("counts the author's approval and not an assignee's once someone is assigned (#887)", () => {
    const left = leftOutOf(author, [user("totosuki")], people);
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, left, HEAD), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("4rna-y")], people, left, HEAD), { kind: "approved", by: ["4rna-y"] });
    const all = leftOutOf(author, people.logins.map(user), people);
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, all, HEAD), { kind: "approved", by: ["totosuki"] }, "everyone assigned: anyone counts");
  });

  it("counts anyone of the organization when a bot opened the parent, the one who would be the author too", () => {
    assert.deepEqual(pairApprovalOf([r("4rna-y")], people, byBot, HEAD), { kind: "approved", by: ["4rna-y"] });
    assert.equal(pairApprovalOf([r("totosuki")], people, byBot, HEAD).kind, "approved");
  });

  it("holds on a request for changes until that person reviews again; comments do not change the latest", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki"), r("4rna-y", "CHANGES_REQUESTED")], people, byAuthor, HEAD), { kind: "changes_requested", by: "4rna-y" });
    assert.deepEqual(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh", "COMMENTED"), r("totosuki")], people, byAuthor, HEAD), { kind: "changes_requested", by: "yu1sh" });
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh"), r("totosuki")], people, byAuthor, HEAD).kind, "approved");
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED"), r("yu1sh", "APPROVED", OLD), r("totosuki")], people, byAuthor, HEAD).kind, "approved");
    assert.equal(pairApprovalOf([r("yu1sh"), r("yu1sh", "DISMISSED")], people, byAuthor, HEAD).kind, "waiting");
  });
});

describe("pairApprovalOf, built again on a newer main (#745)", () => {
  const KEY = "1".repeat(16);
  const same = sameContent(HEAD, KEY, [{ commit: OLD, key: KEY }]);
  const changed = sameContent(HEAD, KEY, [{ commit: OLD, key: "2".repeat(16) }]);
  const unknown = sameContent(HEAD, KEY, []);

  it("counts an approval of an earlier commit when its key is the key now", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD)], people, byAuthor, HEAD, same), { kind: "approved", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("totosuki")], people, byAuthor, HEAD, same), { kind: "approved", by: ["totosuki"] });
    assert.deepEqual(pairApprovalOf([r("4rna-y", "APPROVED", OLD)], people, byAuthor, HEAD, same), { kind: "waiting", by: [] });
  });

  it("does not count it when the key changed, or when the table does not hold the commit", () => {
    assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD)], people, byAuthor, HEAD, changed), { kind: "waiting", by: [] });
    assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD)], people, byAuthor, HEAD, unknown), { kind: "waiting", by: [] });
  });

  it("keeps a request for changes of an earlier commit until that person reviews again, whatever the key", () => {
    for (const current of [same, changed]) {
      assert.deepEqual(pairApprovalOf([r("totosuki", "APPROVED", OLD), r("yu1sh", "CHANGES_REQUESTED", OLD)], people, byAuthor, HEAD, current), { kind: "changes_requested", by: "yu1sh" });
    }
    assert.equal(pairApprovalOf([r("yu1sh", "CHANGES_REQUESTED", OLD), r("yu1sh")], people, byAuthor, HEAD, same).kind, "approved");
  });

  it("does not ask again the one who reviewed the same content already", () => {
    assert.deepEqual(pairReviewersToRequest("yu1sh", [], [r("yu1sh", "COMMENTED", OLD)], HEAD, same), []);
    assert.deepEqual(pairReviewersToRequest("yu1sh", [], [r("yu1sh", "COMMENTED", OLD)], HEAD, changed), ["yu1sh"]);
  });
});

describe("whom the bot asks (#887)", () => {
  const first = () => 0;
  const last = () => 0.999;

  it("chooses one of those who count at random, of those asked already when there are any", () => {
    assert.equal(reviewerOf(people, byAuthor, undefined, [], first), "totosuki");
    assert.equal(reviewerOf(people, byAuthor, undefined, [], last), "yu1sh");
    assert.equal(reviewerOf(people, byAuthor, undefined, ["YU1SH", "4rna-y", "guest"], first), "yu1sh", "the author and outsiders asked do not count");
    assert.equal(reviewerOf(people, byBot, undefined, [], last), "yu1sh");
    assert.equal(reviewerOf(people, byBot, undefined, [], first), "4rna-y");
    assert.equal(reviewerOf({ logins: [] }, byBot, undefined, [], first), undefined);
  });

  it("keeps the one chosen before while they count and are one of the people", () => {
    for (const random of [first, last]) {
      assert.equal(reviewerOf(people, byAuthor, "yu1sh", [], random), "yu1sh");
      assert.equal(reviewerOf(people, byAuthor, "YU1SH", ["totosuki"], random), "yu1sh");
    }
  });

  it("chooses again when the one chosen is assigned now, or is no longer one of the people", () => {
    const assigned = leftOutOf(author, [user("yu1sh")], people);
    assert.equal(reviewerOf(people, assigned, "yu1sh", ["yu1sh"], last), "totosuki");
    assert.equal(reviewerOf({ logins: ["4rna-y", "totosuki"] }, byAuthor, "yu1sh", [], last), "totosuki");
  });

  it("chooses any of the people, and keeps them, when everyone is assigned", () => {
    const all = leftOutOf(author, people.logins.map(user), people);
    assert.equal(reviewerOf(people, all, undefined, [], last), "yu1sh");
    assert.equal(reviewerOf(people, all, "4rna-y", [], last), "4rna-y");
  });

  it("asks the one chosen alone, not when asked already or with a review of the head", () => {
    assert.deepEqual(pairReviewersToRequest("yu1sh", [], [], HEAD), ["yu1sh"]);
    assert.deepEqual(pairReviewersToRequest("yu1sh", ["YU1SH"], [], HEAD), []);
    assert.deepEqual(pairReviewersToRequest("yu1sh", ["totosuki"], [r("totosuki", "COMMENTED")], HEAD), ["yu1sh"]);
    assert.deepEqual(pairReviewersToRequest("yu1sh", [], [r("yu1sh", "COMMENTED")], HEAD), []);
    assert.deepEqual(pairReviewersToRequest("yu1sh", [], [r("yu1sh", "APPROVED", OLD)], HEAD), ["yu1sh"]);
    assert.deepEqual(pairReviewersToRequest("yu1sh", [], [r("yu1sh", "PENDING")], HEAD), ["yu1sh"]);
    assert.deepEqual(pairReviewersToRequest(undefined, [], [], HEAD), []);
  });

  it("takes back the other people's requests, not the one chosen's nor those of anyone else", () => {
    assert.deepEqual(pairRequestsToDrop(people, "yu1sh", ["totosuki", "YU1SH", "guest", "4rna-y"]), ["totosuki", "4rna-y"]);
    assert.deepEqual(pairRequestsToDrop(people, "yu1sh", ["yu1sh"]), []);
  });
});

describe("pairGate", () => {
  it("keeps what the sub-issues say until they are all on main", () => {
    const sub: Acceptance = { state: "pending", description: "main に入った sub-issue：0/1" };
    assert.deepEqual(pairGate(sub, { kind: "approved", by: ["a", "b"] }, byAuthor), sub);
  });

  it("says who approved, who asked for changes, and how many it waits for", () => {
    assert.deepEqual(pairGate(done, { kind: "approved", by: ["yu1sh"] }, byAuthor), { state: "success", description: "review:ui-ux：@yu1sh が Approve した" });
    assert.equal(pairGate(done, { kind: "changes_requested", by: "yu1sh" }, byAuthor).state, "pending");
    assert.deepEqual(pairGate(done, { kind: "waiting", by: [] }, byAuthor), {
      state: "pending",
      description: "review:ui-ux：起票者（@4rna-y）以外の Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）",
    });
    assert.equal(pairGate(done, { kind: "waiting", by: [] }, byBot).description, "review:ui-ux：Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）");
    const assigned = leftOutOf(author, [user("yu1sh"), user("totosuki")], people);
    assert.equal(pairGate(done, { kind: "waiting", by: [] }, assigned).description, "review:ui-ux：Assign の人（@totosuki・@yu1sh）以外の Org の人のうち 1 人の、今の中身への Approve を待つ（0/1）");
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

  it("keeps whom the bot chose, and reads a state from before #887 without it", () => {
    const s = { head: HEAD, approved: false, by: [], reviewer: "yu1sh" };
    assert.deepEqual(parsePairState(pairComment(s)), s);
    assert.match(pairComment(s), /"reviewer":"yu1sh"/);
    assert.deepEqual(parsePairState(`<!-- gasho-epic-two-approvals {"head":"${HEAD}","approved":false,"by":[]} -->`), { head: HEAD, approved: false, by: [] });
    assert.deepEqual(parsePairState(`<!-- gasho-epic-two-approvals {"head":"${HEAD}","approved":false,"by":[],"reviewer":1} -->`), { head: HEAD, approved: false, by: [] });
  });

  it("the section says who counts and carries the state", () => {
    const text = pairSection({ left: byAuthor, approval: { kind: "waiting", by: [] }, state: { head: HEAD, approved: false, by: [] } });
    assert.match(text, /^## レビュー（UI\/UX の変更）\n/);
    assert.match(text, /`review:ui-ux` にしました（#619）。`bump:\*` によらず、親の Issue を立てた @4rna-y 以外の Org の人のうち 1 人が今の中身に Approve すると、`epic-acceptance` が通ります。/);
    assert.match(text, /@4rna-y の Approve は数えません/);
    assert.match(text, /今の中身への Approve：0\/1。/);
    assert.doesNotMatch(text, /2 人/);
    assert.deepEqual(parsePairState(text), { head: HEAD, approved: false, by: [] });
    assert.match(pairSection({ left: byAuthor, approval: { kind: "approved", by: ["yu1sh"] } }), /今の中身に @yu1sh が Approve しました。/);
    assert.doesNotMatch(pairSection({ left: byBot }), /数えません/);
  });

  it("the section names the assignees left out and whom the bot asked (#887)", () => {
    const text = pairSection({ left: leftOutOf(author, [user("totosuki")], people), reviewer: "yu1sh" });
    assert.match(text, /`bump:\*` によらず、親の Issue に Assign された @totosuki 以外の Org の人のうち 1 人が今の中身に Approve すると/);
    assert.match(text, /@totosuki の Approve は数えません。/);
    assert.match(text, /bot がレビューを依頼するのは、その中からランダムに選んだ @yu1sh です（#887）。その人が Assign されるか Org の人でなくなるまで、選び直しません。依頼していない人の Approve でも通ります。/);
    const all = pairSection({ left: leftOutOf(author, people.logins.map(user), people), reviewer: "yu1sh" });
    assert.match(all, /親の Issue に Assign された人を除くと Org の人が残らないので、誰の Approve も数えます。/);
    assert.match(all, /`bump:\*` によらず、Org の人のうち 1 人が/);
  });
});
