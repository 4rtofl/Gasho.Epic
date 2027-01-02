// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callStep, chusaiComment, parseChusaiState, skipSteps } from "./chusai.ts";
import type { HeadState, OpenPull } from "./premerge.ts";

const pull = (number: number, o: Partial<OpenPull> = {}): OpenPull => ({ repo: "Gasho.Hub", number, draft: false, head: `head${number}`, headRef: `feat/${number}`, base: "main", ...o });
const head = (o: Partial<HeadState> = {}): HeadState => ({ checks: [], chusai: false, ...o });
const heads = (o: Record<number, HeadState>) => new Map(Object.entries(o).map(([n, h]) => [`Gasho.Hub#${n}`, h]));
const [a, b] = [pull(6), pull(7)];

describe("skipSteps (#1938)", () => {
  const all = heads({ 6: head(), 7: head({ skip: "bot" }), 8: head({ skip: "other" }) });
  const pulls = [a, b, pull(8), pull(9)];
  const steps = (waits: boolean) => skipSteps(pulls, all, () => waits).map((s) => [s.p.number, s.to]);
  it("condition 1: puts it on those that wait and have none", () => assert.deepEqual(steps(true), [[6, "on"]]));
  it("conditions 2 and 3: takes the bot's off those that do not, and leaves a person's; a head not read waits", () => assert.deepEqual(steps(false), [[7, "off"]]));
});

describe("callStep (#1938)", () => {
  const conflict = head({ conflict: true });
  it("condition 4: calls for a conflict of a sub PR on main", () => assert.equal(callStep(a, conflict, "main"), "call"));
  it("condition 5: is done with one that does not conflict, or is stacked", () => {
    assert.equal(callStep(a, head(), "main"), "done");
    assert.equal(callStep(pull(7, { base: "feat/6" }), conflict, "main"), "done");
  });
  it("is done with one looked at since the approval, and where Chusai asked a person about the head", () => {
    assert.equal(callStep(a, conflict, "main", { repo: "Gasho.Hub", number: 6, looked: true }), "done");
    assert.equal(callStep(a, { ...conflict, chusai: true }, "main"), "done");
  });
  it("looks again later while it is not known, has chusai:skip on, or is a draft", () => {
    assert.equal(callStep(a, head({ conflictUnknown: true }), "main"), "later");
    assert.equal(callStep(a, undefined, "main"), "later");
    assert.equal(callStep(a, { ...conflict, skip: "other" }, "main"), "later");
    assert.equal(callStep(pull(6, { draft: true }), conflict, "main"), "later");
  });
});

describe("the hidden line (#1938)", () => {
  it("is read as it was written, and is none for nothing", () => {
    const state = { skip: [{ repo: "Gasho.Hub", number: 6 }], released: [{ repo: "Gasho.Hub", number: 7, looked: true }] };
    assert.deepEqual(parseChusaiState(`x\n${chusaiComment(state)}\ny`), state);
    assert.equal(chusaiComment({ skip: [], released: [] }), undefined);
  });
  it("is nothing when there is none, or it is broken", () => {
    for (const body of [null, "", "<!-- gasho-epic-chusai-skip {broken} -->", '<!-- gasho-epic-chusai-skip {"skip":[1],"released":[{"repo":"x"}]} -->']) assert.deepEqual(parseChusaiState(body), { skip: [], released: [] }, String(body));
  });
});
