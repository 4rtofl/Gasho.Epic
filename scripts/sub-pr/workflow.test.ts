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
      assert.equal(runs(event(action, { label: { name: "review:human" } })), false, action);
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

describe("the token that takes main in (#2285)", () => {
  // The steps of a workflow's text, each from its `- ` on, with the comments out
  const steps = (yaml: string) => yaml.replace(/^ *#.*\n/gm, "").split(/^      - /m).slice(1);
  const cases = [
    { name: "sub-pr-auto-merge.yml", key: "${{ secrets.app-private-key }}", repositories: ["${{ github.event.repository.name }}"], main: "node scripts/sub-pr/main.ts" },
    // The sub PRs of an Epic are in any of the repositories
    { name: "epic.yml", key: "${{ secrets.TRIAGE_APP_PRIVATE_KEY }}", repositories: [], main: "node scripts/epic/main.ts" },
  ];
  for (const c of cases) {
    const all = steps(workflow(c.name));
    const at = all.findIndex((s) => s.startsWith("id: take-in\n"));
    const field = (step: string, key: string) => [...step.matchAll(new RegExp(`^ *${key}: (.*?)(?: #.*)?$`, "gm"))].map((m) => m[1]);

    it(`conditions 1 and 2: ${c.name} makes it from the sub PR bot's App, to write contents and workflows only, and hands it to main.ts alone`, () => {
      assert.notEqual(at, -1, "a step with the id take-in");
      const step = all[at];
      assert.match(step, /^ *uses: actions\/create-github-app-token@v3$/m);
      assert.deepEqual(field(step, "client-id"), ["Iv23liebq2CEJz3AseW8"]);
      assert.deepEqual(field(step, "private-key"), [c.key]);
      assert.deepEqual(field(step, "owner"), ["4rtofl"]);
      assert.deepEqual(field(step, "repositories"), c.repositories);
      assert.deepEqual([...step.matchAll(/^ *(permission-[\w-]+: \w+)/gm)].map((m) => m[1]).sort(), ["permission-contents: write", "permission-workflows: write"]);
      const used = all.filter((s) => s.includes("steps.take-in.outputs"));
      assert.equal(used.length, 1);
      assert.ok(used[0].includes(`run: ${c.main}\n`) && used[0].includes("TAKE_IN_TOKEN: ${{ steps.take-in.outputs.token }}\n"));
      assert.equal(used[0].split("steps.take-in").length, 2, "under no other name");
      assert.ok(all.indexOf(used[0]) > at);
      assert.equal(all.filter((s) => s.includes("permission-workflows")).length, 1, "the other tokens do not ask for it: they could not be made without it");
    });
    it(`condition 3: ${c.name} goes on when it cannot be made, with a warning`, () => {
      assert.match(all[at] ?? "", /^ *continue-on-error: true$/m);
      const warning = all[at + 1] ?? "";
      assert.match(warning, /^if: steps\.take-in\.outcome != 'success'\n/);
      assert.match(warning, /run: echo "::warning title=トークン::.*Workflows/);
    });
  }
});
