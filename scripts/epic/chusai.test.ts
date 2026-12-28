// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callStep, chusaiComment, parseChusaiState, skipSteps, stands, type Released } from "./chusai.ts";
import type { HeadState, OpenPull } from "./premerge.ts";

const pull = (number: number, o: Partial<OpenPull> = {}): OpenPull => ({ repo: "Gasho.Hub", number, draft: false, head: `head${number}`, headRef: `feat/${number}`, base: "main", ...o });
const head = (o: Partial<HeadState> = {}): HeadState => ({ checks: [], chusai: false, mergeable: "MERGEABLE", ...o });
const heads = (o: Record<number, HeadState>) => new Map(Object.entries(o).map(([n, h]) => [`Gasho.Hub#${n}`, h]));
const [a, b] = [pull(6), pull(7)];

describe("stands: whether the approval counts for what the sub PRs hold (#1938)", () => {
  const was: Released[] = [6, 7].map((number) => ({ repo: "Gasho.Hub", number, head: `head${number}` }));
  const base = { approved: false, ready: false, hold: false, draft: false, changes: false, pulls: [a, b], was };
  it("approved, it does", () => assert.equal(stands({ ...base, approved: true, ready: true, was: [] }), true));
  it("goes on while only a sub PR's checks are waited for, also with one gone into main", () => {
    assert.equal(stands(base), true);
    assert.equal(stands({ ...base, pulls: [b] }), true);
  });
  it("stops with hold, a draft, a request for changes, or once all are ready and it does not count", () => {
    for (const o of [{ hold: true }, { draft: true }, { changes: true }, { ready: true }]) assert.equal(stands({ ...base, ...o }), false, JSON.stringify(o));
  });
  it("stops once a sub PR has another head, or is new: what it holds was not approved", () => {
    assert.equal(stands({ ...base, pulls: [a, pull(7, { head: "pushed" })] }), false);
    assert.equal(stands({ ...base, pulls: [a, b, pull(8)] }), false);
  });
  it("was not approved before: it does not", () => assert.equal(stands({ ...base, was: [] }), false));
});

describe("skipSteps (#1938)", () => {
  const all = heads({ 6: head(), 7: head({ skip: "bot" }), 8: head({ skip: "other" }) });
  const pulls = [a, b, pull(8), pull(9)];
  const steps = (waits: boolean) => skipSteps(pulls, all, () => waits).map((s) => [s.p.number, s.to]);
  it("condition 1: puts it on those that wait and have none", () => assert.deepEqual(steps(true), [[6, "on"]]));
  it("conditions 2 and 3: takes the bot's off those that do not, and leaves a person's; a head not read waits", () => assert.deepEqual(steps(false), [[7, "off"]]));
});

describe("callStep (#1938)", () => {
  const conflict = head({ mergeable: "CONFLICTING" });
  it("condition 4: calls for a conflict of a sub PR on main", () => assert.equal(callStep(a, conflict, "main"), "call"));
  it("condition 5: is done with one that does not conflict, or is stacked", () => {
    assert.equal(callStep(a, head(), "main"), "done");
    assert.equal(callStep(pull(7, { base: "feat/6" }), conflict, "main"), "done");
  });
  it("is done with one looked at since the approval, and where Chusai asked a person about the head", () => {
    assert.equal(callStep(a, conflict, "main", { repo: "Gasho.Hub", number: 6, head: "x", looked: true }), "done");
    assert.equal(callStep(a, { ...conflict, chusai: true }, "main"), "done");
  });
  it("looks again later while it is not known, has chusai:skip on, or is a draft", () => {
    assert.equal(callStep(a, head({ mergeable: "UNKNOWN" }), "main"), "later");
    assert.equal(callStep(a, undefined, "main"), "later");
    assert.equal(callStep(a, { ...conflict, skip: "other" }, "main"), "later");
    assert.equal(callStep(pull(6, { draft: true }), conflict, "main"), "later");
  });
});

describe("the hidden line (#1938)", () => {
  it("is read as it was written, and is none for nothing", () => {
    const state = { skip: [{ repo: "Gasho.Hub", number: 6 }], released: [{ repo: "Gasho.Hub", number: 7, head: "a".repeat(40), looked: true }] };
    assert.deepEqual(parseChusaiState(`x\n${chusaiComment(state)}\ny`), state);
    assert.equal(chusaiComment({ skip: [], released: [] }), undefined);
  });
  it("is nothing when there is none, or it is broken", () => {
    for (const body of [null, "", "<!-- gasho-epic-chusai {broken} -->", '<!-- gasho-epic-chusai {"skip":[1],"released":[{"repo":"x"}]} -->']) assert.deepEqual(parseChusaiState(body), { skip: [], released: [] }, String(body));
  });
});
