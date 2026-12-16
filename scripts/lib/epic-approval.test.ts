// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approvalNeeded, bumpOf, isPairExempt, needsApproval, needsPair } from "./epic-approval.ts";

const parent = (labels: string[], subRepos = ["Gasho.Hub"], total = subRepos.length) => ({ labels, subRepos, total });

describe("approvalNeeded", () => {
  it("waits for bump:minor and bump:major, and for a parent with no bump:*", () => {
    assert.equal(approvalNeeded(parent(["bump:minor"])), true);
    assert.equal(approvalNeeded(parent(["bump:major"])), true);
    assert.equal(approvalNeeded(parent([])), true);
  });
  it("does not wait for bump:patch without ui-ux", () => {
    assert.equal(approvalNeeded(parent(["bump:patch"])), false);
  });
  it("waits for a ui-ux parent whatever its bump:*", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"])), true);
    assert.equal(needsPair(parent(["bump:patch", "ui-ux"])), true);
  });
  it("goes by the bump:* for a ui-ux parent whose sub-issues are all in Gasho.GPUI (#677)", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.GPUI", "Gasho.GPUI"])), false);
    assert.equal(approvalNeeded(parent(["bump:minor", "ui-ux"], ["Gasho.GPUI"])), true);
    assert.equal(needsPair(parent(["bump:minor", "ui-ux"], ["Gasho.GPUI"])), false);
  });
  it("does not leave out a ui-ux parent with a sub-issue elsewhere or not all of them read", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.GPUI", "Gasho.Web"])), true);
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.GPUI"], 2)), true);
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], [], 0)), true);
  });
});

describe("the parts", () => {
  it("bumpOf takes the largest bump", () => {
    assert.equal(bumpOf(["bump:patch", "bump:minor"]), "minor");
    assert.equal(bumpOf(["bump:major", "bump:minor"]), "major");
    assert.equal(bumpOf(["ui-ux"]), undefined);
  });
  it("needsApproval is all but patch", () => {
    assert.equal(needsApproval("patch"), false);
    assert.equal(needsApproval(undefined), true);
  });
  it("isPairExempt needs every sub-issue read and exempt", () => {
    assert.equal(isPairExempt(["Gasho.GPUI"], 1), true);
    assert.equal(isPairExempt([], 0), false);
    assert.equal(isPairExempt(["Gasho.Web"], 1, ["Gasho.Web"]), true);
  });
});
