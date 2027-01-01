// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AEL_DIR, approvalNeeded, bumpOf, inAel, loosensAel, needsApproval } from "./epic-approval.ts";

const parent = (labels: string[]) => ({ labels });

describe("approvalNeeded", () => {
  it("waits for bump:minor and bump:major, and for a parent with no bump:*", () => {
    assert.equal(approvalNeeded(parent(["bump:minor"])), true);
    assert.equal(approvalNeeded(parent(["bump:major"])), true);
    assert.equal(approvalNeeded(parent([])), true);
  });
  it("does not wait for bump:patch", () => {
    assert.equal(approvalNeeded(parent(["bump:patch"])), false);
  });
  it("goes by the bump:* alone: ui-ux changes nothing (#1741)", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"])), false);
    for (const labels of [["bump:minor", "ui-ux"], ["bump:major", "ui-ux"], ["ui-ux"]]) assert.equal(approvalNeeded(parent(labels)), true, String(labels));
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

describe("loosensAel (#1202, #2057)", () => {
  it("knows a file under .ael/ at the root of the repository, and nothing next to it", () => {
    assert.equal(AEL_DIR, ".ael/");
    for (const p of [".ael/main.k", ".ael/decisions/0001.k", ".ael/README.md", ".ael/ael.pins"]) assert.equal(inAel(p), true, p);
    for (const p of ["ael/main.k", "src/.ael/main.k", ".aelx/main.k", ".ael", "docs/.ael.md"]) assert.equal(inAel(p), false, p);
  });
  it("holds a sub PR that loosens .ael/, may loosen it, or whose files were not all read", () => {
    const paths = ["src/lib.rs", ".ael/main.k"];
    assert.equal(loosensAel({ paths, complete: true, ael: { kept: false, why: "x" } }), true);
    assert.equal(loosensAel({ paths, complete: true }), true, "nobody judged the change");
    assert.equal(loosensAel({ paths: [], complete: false }), true, "files not all read: it may change .ael/");
    assert.equal(loosensAel({ paths, complete: false, ael: { kept: true } }), true);
  });
  it("lets go one that keeps the forbidden dependencies, or changes nothing under .ael/", () => {
    assert.equal(loosensAel({ paths: ["src/lib.rs", ".ael/main.k"], complete: true, ael: { kept: true } }), false);
    assert.equal(loosensAel({ paths: ["src/lib.rs", "README.md"], complete: true }), false);
    assert.equal(loosensAel(undefined), false, "no files read at all (Gasho.Epic's own, a closed one)");
  });
});
