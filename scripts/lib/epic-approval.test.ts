// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AEL_DIR, PAIR_EXEMPTIONS, PAIR_EXEMPT_REPOS, approvalNeeded, bumpOf, changesAel, inAel, isPairExempt, needsApproval, needsPair } from "./epic-approval.ts";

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
  it("goes by the bump:* for a ui-ux parent whose sub-issues are all in Gasho.Installer, or in it and Gasho.GPUI (#1065)", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Installer"])), false);
    assert.equal(needsPair(parent(["bump:patch", "ui-ux"], ["Gasho.Installer", "Gasho.Installer"])), false);
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Installer", "Gasho.GPUI"])), false);
    assert.equal(approvalNeeded(parent(["bump:minor", "ui-ux"], ["Gasho.Installer"])), true);
    assert.equal(needsPair(parent(["bump:minor", "ui-ux"], ["Gasho.Installer", "Gasho.GPUI"])), false);
  });
  it("waits for a ui-ux parent of Gasho.Installer with a sub-issue in Gasho.Web (#1065)", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Installer", "Gasho.Web"])), true);
    assert.equal(needsPair(parent(["bump:patch", "ui-ux"], ["Gasho.Installer", "Gasho.Web"])), true);
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Installer"], 2)), true);
  });
  it("goes by the bump:* for a ui-ux parent whose sub-issues are all in Gasho.Senju, or in it and the others left out (#1112)", () => {
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Senju"])), false);
    assert.equal(needsPair(parent(["bump:patch", "ui-ux"], ["Gasho.Senju", "Gasho.Senju"])), false);
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Senju", "Gasho.Installer", "Gasho.GPUI"])), false);
    assert.equal(approvalNeeded(parent(["bump:minor", "ui-ux"], ["Gasho.Senju"])), true);
    assert.equal(needsPair(parent(["bump:minor", "ui-ux"], ["Gasho.Senju"])), false);
  });
  it("waits for a ui-ux parent of Gasho.Senju with a sub-issue in a repository not left out (#1112)", () => {
    for (const other of ["Gasho.Daemon", "Gasho.Hub", "Gasho.Web", "Gasho.Mobile", "Gasho.Plugins", "Gasho.Epic"]) {
      assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Senju", other])), true, other);
      assert.equal(needsPair(parent(["bump:patch", "ui-ux"], ["Gasho.Senju", other])), true, other);
    }
    assert.equal(approvalNeeded(parent(["bump:patch", "ui-ux"], ["Gasho.Senju"], 2)), true);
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
  it("leaves out Gasho.GPUI for now, and Gasho.Installer and Gasho.Senju for good", () => {
    assert.deepEqual(PAIR_EXEMPT_REPOS, PAIR_EXEMPTIONS.map((e) => e.repo));
    assert.deepEqual(PAIR_EXEMPTIONS.map((e) => [e.repo, e.temporary, e.issue]), [
      ["Gasho.GPUI", true, 677],
      ["Gasho.Installer", false, 1065],
      ["Gasho.Senju", false, 1112],
    ]);
  });
  it("isPairExempt needs every sub-issue read and exempt", () => {
    assert.equal(isPairExempt(["Gasho.GPUI"], 1), true);
    assert.equal(isPairExempt([], 0), false);
    assert.equal(isPairExempt(["Gasho.Web"], 1, ["Gasho.Web"]), true);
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
