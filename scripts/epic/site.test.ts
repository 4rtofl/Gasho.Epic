// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Acceptance, SubIssue } from "./plan.ts";
import { checkOf, siteGate, siteSection, splitSite, unreadLine } from "./site.ts";

const sub = (over: Partial<SubIssue> = {}): SubIssue => ({ repo: "Gasho.Hub", number: 5, title: "hub", state: "OPEN", stateReason: null, defaultBranch: "main", ...over });
/** An open sub-issue in 4rtofl/Gasho, with the pull requests that close it. */
const site = (closing: SubIssue["closing"] = [], over: Partial<SubIssue> = {}) => sub({ repo: "Gasho", number: 3, title: "Windows の説明を直す", closing, ...over });
const open = { number: 4, merged: false, draft: false };
const draft = { number: 4, merged: false, draft: true };
const merged = { number: 4, merged: true, draft: false };
const DONE: Acceptance = { state: "success", description: "そろった" };
const check = (...subs: SubIssue[]) => checkOf(splitSite(["site"], subs), 0);
const gate = (...subs: SubIssue[]) => siteGate(DONE, DONE, check(...subs));

describe("splitSite", () => {
  it("takes the sub-issues in 4rtofl/Gasho apart for a parent with site only", () => {
    const subs = [sub(), site(), sub({ repo: "Gasho.Epic", number: 6 })];
    const s = splitSite(["bump:patch", "site"], subs);
    assert.deepEqual(s.subs.map((x) => x.repo), ["Gasho.Hub", "Gasho.Epic"]);
    assert.deepEqual(s.site?.map((x) => x.number), [3]);
    assert.deepEqual(splitSite(["bump:patch"], subs), { subs, site: undefined });
  });
});

describe("siteGate", () => {
  it("condition 4: does not pass with no sub-issue in 4rtofl/Gasho, or none but not planned ones", () => {
    const none = gate(sub());
    assert.equal(none.state, "failure");
    assert.match(none.description, /4rtofl\/Gasho の sub-issue が要る/);
    assert.deepEqual(gate(sub(), site([], { state: "CLOSED", stateReason: "NOT_PLANNED" })), none);
  });
  it("condition 5: does not pass while one has no pull request that closes it, or drafts only, or was closed by hand", () => {
    for (const s of [site(), site([draft]), site([], { state: "CLOSED", stateReason: "COMPLETED" })]) {
      const g = gate(sub(), s);
      assert.equal(g.state, "failure");
      assert.match(g.description, /閉じる PR の無いサイトの sub-issue がある：4rtofl\/Gasho#3/);
    }
    assert.equal(gate(sub(), site([open]), site([], { number: 7 })).state, "failure", "every one of them needs its own");
  });
  it("condition 6: leaves the rest as it is once each has an open pull request that is no draft, or a merged one", () => {
    const closer = { kind: "pull_request", number: 4, merged: true, baseRefName: "main", mergeCommit: "a".repeat(40) } as const;
    for (const s of [site([open]), site([draft, open]), site([merged]), site([], { state: "CLOSED", stateReason: "COMPLETED", closer })]) {
      assert.deepEqual(gate(sub(), s), DONE);
      const waiting: Acceptance = { state: "pending", description: "Approve を待つ" };
      assert.deepEqual(siteGate(DONE, waiting, check(sub(), s)), waiting);
    }
  });
  it("says nothing before the other sub-issues are in, nor over what failed already", () => {
    const pending: Acceptance = { state: "pending", description: "main に入った sub-issue：0/1" };
    const failure: Acceptance = { state: "failure", description: "x" };
    assert.deepEqual(siteGate(pending, pending, check(sub())), pending);
    assert.deepEqual(siteGate(DONE, failure, check(sub())), failure);
  });
  it("condition 7: does nothing for a parent without site", () => {
    assert.deepEqual(siteGate(DONE, DONE, checkOf(splitSite([], [sub(), site()]), 0)), DONE);
  });
  it("does not pass while a sub-issue cannot be read, with site or without, and says what to look at", () => {
    for (const labels of [["site"], []]) {
      const g = siteGate(DONE, DONE, checkOf(splitSite(labels, [sub(), site([open])]), 1));
      assert.equal(g.state, "failure");
      assert.match(g.description, /読めない sub-issue が 1 件ある.*Gasho Epic の App/);
      assert.ok(g.description.length <= 140);
    }
  });
});

describe("the texts", () => {
  it("say what is there and what is still needed", () => {
    const text = siteSection(check(sub(), site([open]), site([draft], { number: 7, title: "料金の表を直す" }), site([], { number: 8, title: "手順を直す" }), site([], { number: 9, title: "x", state: "CLOSED", stateReason: "NOT_PLANNED" })));
    assert.match(text, /^## サイト記載内容の変更\n/);
    assert.match(text, /\n- \[x\] 4rtofl\/Gasho#3：Windows の説明を直す（4rtofl\/Gasho#4 が開いている）\n/);
    assert.match(text, /\n- \[ \] 4rtofl\/Gasho#7：料金の表を直す（\*\*閉じる PR が要ります。\*\* 4rtofl\/Gasho#4 は Draft）\n/);
    assert.match(text, /\n- \[ \] 4rtofl\/Gasho#8：手順を直す（\*\*閉じる PR が要ります。\*\*）\n/);
    assert.match(text, /\n- ~~4rtofl\/Gasho#9：x~~（not planned で閉じたので、数えない）/);
    assert.match(text, /サイトの PR のマージは待ちません/);
    assert.doesNotMatch(text, /sub-issue が要ります/);
  });
  it("say it is merged", () => {
    assert.match(siteSection(check(sub(), site([merged]))), /4rtofl\/Gasho#3：Windows の説明を直す（4rtofl\/Gasho#4 で main に入った）/);
  });
  it("condition 4: ask for the sub-issue, and say what to do when it is linked but not listed, or when the site stays as it is", () => {
    const text = siteSection(check(sub()));
    assert.match(text, /\*\*4rtofl\/Gasho の sub-issue が要ります。\*\*/);
    assert.match(text, /つないであるのにここに出ないときは、Gasho Epic の App が 4rtofl\/Gasho を読めていません/);
    assert.match(text, /「なし」に/);
  });
  it("say it waits for another sub-issue when the site's are the only ones", () => {
    assert.match(siteSection(check(site([open]))), /4rtofl\/Gasho のほかに sub-issue がありません/);
    assert.doesNotMatch(siteSection(check(sub(), site([open]))), /のほかに sub-issue がありません/);
  });
  it("say how many sub-issues cannot be read", () => {
    assert.match(unreadLine(2), /^- \[ \] \*\*bot が読めない sub-issue が 2 件あります。\*\*/);
  });
});
