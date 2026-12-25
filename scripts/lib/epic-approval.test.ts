// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AEL_DIR, approvalNeeded, bumpOf, changesAel, inAel, needsApproval } from "./epic-approval.ts";

const parent = (labels: string[], subRepos = ["Gasho.Hub"], total = subRepos.length) => ({ labels, subRepos, total });

describe("approvalNeeded", () => {
  it("waits for bump:minor and bump:major, and for a parent with no bump:*", () => {
    assert.equal(approvalNeeded(parent(["bump:minor"])), true);
    assert.equal(approvalNeeded(parent(["bump:major"])), true);
    assert.equal(approvalNeeded(parent([])), true);
  });
  it("does not wait for bump:patch", () => {
    assert.equal(approvalNeeded(parent(["bump:patch"])), false);
  });
  it("goes by the bump:* alone: ui-ux changes nothing, wherever the sub-issues are (#1741)", () => {
    for (const repos of [["Gasho.Web"], ["Gasho.GPUI"], ["Gasho.Installer", "Gasho.Web"], []]) {
      for (const total of [repos.length, repos.length + 1]) {
        assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], repos, total)), false, `patch ${repos}`);
        for (const labels of [["bump:minor", "ui-ux"], ["bump:major", "ui-ux"], ["ui-ux"]]) assert.equal(approvalNeeded(parent(labels, repos, total)), true, `${labels} ${repos}`);
      }
    }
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
});

describe("changesAel (#1202)", () => {
  it("knows a file under .ael/ at the root of the repository, and nothing next to it", () => {
    assert.equal(AEL_DIR, ".ael/");
    for (const p of [".ael/main.k", ".ael/decisions/0001.k", ".ael/README.md", ".ael/ael.pins"]) assert.equal(inAel(p), true, p);
    for (const p of ["ael/main.k", "src/.ael/main.k", ".aelx/main.k", ".ael", "docs/.ael.md"]) assert.equal(inAel(p), false, p);
  });
  it("says a sub PR changes .ael/ when one of its files is under it, or when not all of them were read", () => {
    assert.equal(changesAel({ paths: ["src/lib.rs", ".ael/main.k"], complete: true }), true);
    assert.equal(changesAel({ paths: ["src/lib.rs", "README.md"], complete: true }), false);
    assert.equal(changesAel({ paths: [], complete: false }), true, "files not all read: it may change .ael/");
    assert.equal(changesAel(undefined), false, "no files read at all (Gasho.Epic's own, a closed one)");
  });
});
