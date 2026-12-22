// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// When the sub PR auto-merge runs (#1449): the `if` of the job in .github/workflows/sub-pr-auto-merge.yml, worked out
// here for made-up events, and the events its caller in Gasho.Epic asks for.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const workflow = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");

/**
 * The job's `if`, as a function of the github context. It uses only what GitHub's expressions and JavaScript share
 * (==, !=, &&, ||, strings, null); a property of nothing is null in GitHub's, so every dot is read as `?.`.
 */
function jobIf(yaml: string): (github: unknown) => boolean {
  const m = /^    if: >-\n((?:      .*\n)+)/m.exec(yaml);
  assert.ok(m, "the job has an `if: >-`");
  assert.doesNotMatch(m[1], /\w\(/, "no function calls: they cannot be worked out here");
  return new Function("github", `return Boolean(${m[1].replaceAll(".", "?.")})`) as (github: unknown) => boolean;
}

const event = (action: string, over: object = {}) => ({
  event_name: "pull_request",
  repository: "4rtofl/Gasho.Hub",
  event: { action, pull_request: { head: { repo: { full_name: "4rtofl/Gasho.Hub" } } }, ...over },
});

describe("when the job runs (#1449)", () => {
  const runs = jobIf(workflow("sub-pr-auto-merge.yml"));

  it("runs on hold put on or taken off, and on no other label", () => {
    for (const action of ["labeled", "unlabeled"]) {
      assert.equal(runs(event(action, { label: { name: "hold" } })), true, action);
      assert.equal(runs(event(action, { label: { name: "review:ui-ux" } })), false, action);
      assert.equal(runs(event(action, { label: { name: "on-hold" } })), false, action);
    }
  });
  it("runs on the other events as before", () => {
    for (const action of ["opened", "reopened", "synchronize", "ready_for_review"]) assert.equal(runs(event(action)), true, action);
    assert.equal(runs(event("edited", { changes: { body: { from: "x" } } })), true);
    assert.equal(runs(event("edited", { changes: { base: { ref: { from: "x" } } } })), true);
    assert.equal(runs(event("edited", { changes: { title: { from: "x" } } })), false);
    assert.equal(runs({ event_name: "workflow_dispatch", repository: "4rtofl/Gasho.Hub", event: { inputs: { pr: "7" } } }), true);
  });
  it("never runs for a fork, hold or not", () => {
    const fork = { pull_request: { head: { repo: { full_name: "someone/Gasho.Hub" } } }, label: { name: "hold" } };
    assert.equal(runs(event("labeled", fork)), false);
    assert.equal(runs(event("opened", fork)), false);
  });
  it("is asked for labeled and unlabeled by its caller in Gasho.Epic", () => {
    const types = /^    types: \[(.*)\]$/m.exec(workflow("sub-pr-auto-merge-epic.yml"))?.[1].split(", ");
    assert.deepEqual(types, ["opened", "reopened", "synchronize", "ready_for_review", "edited", "labeled", "unlabeled"]);
  });
});
