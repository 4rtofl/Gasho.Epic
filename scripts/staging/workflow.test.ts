// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// When the staging stage's workflows use a runner (#1694): the `if` of the job `plan` of staging-build.yml with its
// `concurrency`, and of the job `pull-request` of staging.yml, worked out here for made-up events.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { plan, type PullRequest } from "./plan.ts";

const workflow = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
const build = workflow("staging-build.yml");
const staging = workflow("staging.yml");

const lower = (v: unknown) => String(v ?? "").toLowerCase();
/** GitHub's functions the expressions here use. */
const functions = {
  startsWith: (s: unknown, p: unknown) => lower(s).startsWith(lower(p)),
  contains: (a: unknown, v: unknown) => (Array.isArray(a) ? a.some((x) => lower(x) === lower(v)) : lower(a).includes(lower(v))),
  format: (f: string, ...args: unknown[]) => f.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? "")),
};

/** A GitHub expression, as a function of the github context. A property of nothing is null, so every dot is `?.`. */
function expression(text: string): (github: unknown) => unknown {
  const strings: string[] = [];
  const js = text
    .replace(/'[^']*'/g, (s) => `\u0001${strings.push(s) - 1}\u0001`)
    .replace(/([\w.]+)\.\*\.(\w+)/g, "($1 ?? []).map((x) => x.$2)")
    .replace(/(?<=\w|\])\.(?=[a-z])/g, "?.")
    .replace(/\u0001(\d+)\u0001/g, (_, i) => strings[Number(i)]);
  for (const f of js.matchAll(/(?<![\w.])(\w+)\(/g)) assert.ok(f[1] in functions, `a function this test does not know: ${f[1]}`);
  return new Function("github", ...Object.keys(functions), `return (${js})`).bind(undefined) as never as (github: unknown) => unknown;
}
const evaluate = (text: string, github: unknown) => (expression(text) as (...a: unknown[]) => unknown)(github, ...Object.values(functions));

/** The folded `if: >-` of a job. */
function jobIf(yaml: string, job: string): string {
  const m = new RegExp(`^  ${job}:\\n(?:    (?:#.*)\\n)*    if: >-\\n((?:      .*\\n)+)`, "m").exec(yaml);
  assert.ok(m, `the job ${job} has an \`if: >-\``);
  return m[1];
}

interface Event {
  action: string;
  draft?: boolean;
  labels?: string[];
  label?: string;
  sender?: "Bot" | "User";
  headRef?: string;
  run?: number;
}
const github = (e: Event) => ({
  event_name: "pull_request",
  head_ref: e.headRef ?? "epic/614",
  run_id: e.run ?? 1,
  event: {
    action: e.action,
    ...(e.label ? { label: { name: e.label } } : {}),
    sender: { type: e.sender ?? "User" },
    pull_request: { number: 700, draft: e.draft ?? false, labels: (e.labels ?? []).map((name) => ({ name })) },
  },
});
const runs = (e: Event) => Boolean(evaluate(jobIf(build, "plan"), github(e)));

/** Every event the workflow asks for, with every mix of the labels, the draft and the sender. */
const everyEvent: Event[] = ["opened", "reopened", "ready_for_review", "synchronize", "labeled", "unlabeled", "closed"].flatMap((action) =>
  [true, false].flatMap((draft) =>
    [[], ["staging"], ["staging:skip"], ["staging", "staging:skip"], ["bump:minor"]].flatMap((labels) =>
      (action.endsWith("labeled") ? ["staging", "staging:skip", "hold"] : [undefined]).flatMap((label) =>
        (["Bot", "User"] as const).flatMap((sender) => ["epic/614", "feat/1-x"].map((headRef) => ({ action, draft, labels, label, sender, headRef }))),
      ),
    ),
  ),
);

describe("the job plan of Staging build", () => {
  it("does not run for a draft without `staging` that is opened, reopened or pushed to", () => {
    for (const action of ["opened", "reopened", "synchronize"]) {
      for (const labels of [[], ["bump:minor", "review:auto"], ["staging:skip"]]) assert.equal(runs({ action, draft: true, labels }), false, `${action} ${labels}`);
    }
  });
  it("runs for a draft with `staging`, and for a pull request out of draft, as before", () => {
    for (const action of ["opened", "reopened", "synchronize"]) {
      assert.equal(runs({ action, draft: true, labels: ["bump:minor", "staging"] }), true, action);
      assert.equal(runs({ action, draft: false }), true, action);
    }
  });
  it("runs when the draft comes off and when the pull request closes, with `staging` or without", () => {
    for (const labels of [[], ["staging"]]) {
      assert.equal(runs({ action: "ready_for_review", labels }), true);
      for (const draft of [true, false]) assert.equal(runs({ action: "closed", draft, labels }), true);
    }
  });
  it("runs when a person puts `staging` or `staging:skip` on or takes it off, in draft too", () => {
    for (const action of ["labeled", "unlabeled"]) {
      for (const draft of [true, false]) {
        assert.equal(runs({ action, draft, label: "staging" }), true);
        assert.equal(runs({ action, draft, label: "staging:skip" }), true);
        assert.equal(runs({ action, draft, label: "staging:skip", sender: "Bot" }), true);
        assert.equal(runs({ action, draft, label: "staging", sender: "Bot" }), false);
        assert.equal(runs({ action, draft, label: "hold" }), false);
      }
    }
  });
  it("runs for the branches of Epic pull requests only", () => {
    for (const e of everyEvent) if (e.headRef !== "epic/614") assert.equal(runs(e), false);
  });
  it("leaves out no event that puts a stage up or takes one down: what is up has `staging`", () => {
    // staging.yml puts `staging` on before it puts a build up, so a draft without it has nothing up. For the rest, what
    // plan.ts makes of an open draft without `staging` is to put nothing up.
    const pr: PullRequest = { number: 700, state: "open", draft: true, headRef: "epic/614", sameRepo: true, headSha: "a".repeat(40), labels: [], body: null };
    for (const parent of [{ labels: ["ui-ux"], subIssueRepos: ["Gasho.Web"] }, { labels: [], subIssueRepos: ["Gasho.Web"] }, undefined]) {
      assert.notEqual(plan(pr, parent).action, "deploy");
    }
    // The label comes with the first build once the draft is off.
    assert.deepEqual([plan({ ...pr, draft: false }, { labels: ["ui-ux"], subIssueRepos: ["Gasho.Web"] })].map((p) => [p.action, p.addLabel]), [["deploy", true]]);
  });
});

describe("the concurrency of Staging build", () => {
  const text = /^  group: >-\n    staging-build-\$\{\{ ((?:.*\n)+?.*) \}\}$/m.exec(build)?.[1];
  const group = (e: Event) => evaluate(text ?? assert.fail("the group"), github(e));

  it("cancels the run before it of the same pull request, for the runs that do something", () => {
    assert.match(build, /^  cancel-in-progress: true$/m);
    for (const e of everyEvent) if (runs(e)) assert.equal(group({ ...e, run: 1 }), 700, JSON.stringify(e));
  });
  it("has every event asked for by the workflow", () => {
    const types = /^    types: \[(.*)\]$/m.exec(build)?.[1].split(", ");
    assert.deepEqual([...new Set(everyEvent.map((e) => e.action))].sort(), types?.sort());
  });
  it("asks the same as the job's `if`, word for word", () => {
    const words = (s: string) => s.trim().split(/\s+/).join(" ");
    assert.equal(words(text ?? ""), `( ${words(jobIf(build, "plan"))} ) && github.event.pull_request.number || format('skipped-{0}', github.run_id)`);
  });
  it("lets a run whose job is left out cancel nothing, and be cancelled by nothing", () => {
    // A left-out run that cancelled the build of ready_for_review would leave the pull request with no stage, and one
    // cancelled itself ends `cancelled`, not `skipped`, for which staging.yml runs.
    for (const e of everyEvent) {
      if (!runs(e)) assert.equal(group({ ...e, run: 41 }), "skipped-41", JSON.stringify(e));
    }
  });
});

describe("a draft again while its build runs", () => {
  it("does not go up when the build ends: staging.yml judges the pull request as it is then", () => {
    const pr: PullRequest = { number: 700, state: "open", draft: true, headRef: "epic/614", sameRepo: true, headSha: "a".repeat(40), labels: [], body: null };
    for (const labels of [[], ["staging"]]) assert.equal(plan({ ...pr, labels }, { labels: ["ui-ux"], subIssueRepos: ["Gasho.Web"] }).action, "none");
  });
});

describe("the job pull-request of Staging", () => {
  const after = (conclusion: string, over: object = {}) => ({
    event_name: "workflow_run",
    event: { workflow: { name: "Staging build" }, workflow_run: { event: "pull_request", conclusion, pull_requests: [{ number: 700 }] }, ...over },
  });
  const runsAfter = (g: unknown) => Boolean(evaluate(jobIf(staging, "pull-request").replaceAll("pull_requests[0]", "pull_requests?.[0]"), g));

  it("does not run after a Staging build that was left out", () => {
    assert.equal(runsAfter(after("skipped")), false);
  });
  it("runs after every other end, as before: a cancelled one may have been to take a stage down", () => {
    for (const c of ["success", "failure", "cancelled", "timed_out", "startup_failure"]) assert.equal(runsAfter(after(c)), true, c);
  });
  it("runs by hand, and not after Epic or for a run with no pull request, as before", () => {
    assert.equal(runsAfter({ event_name: "workflow_dispatch", event: { inputs: { pr: "7" } } }), true);
    assert.equal(runsAfter(after("success", { workflow: { name: "Epic" } })), false);
    assert.equal(runsAfter(after("success", { workflow_run: { event: "pull_request", conclusion: "success", pull_requests: [] } })), false);
  });
});

describe("which workflow Staging runs after", () => {
  it("goes by the workflow's own name, never by the run's: a run-name changes that one (#1695)", () => {
    assert.doesNotMatch(staging.replace(/^\s*#.*$/gm, ""), /workflow_run\.name/);
    // The jobs after Epic (approved, remind), with the run named otherwise.
    const epic = (event: string, conclusion: string) => ({
      event_name: "workflow_run",
      event: { workflow: { name: "Epic" }, workflow_run: { name: "Epic #1695", event, conclusion } },
    });
    const runsJob = (job: string, g: unknown) => Boolean(evaluate(jobIf(staging, job), g));
    assert.equal(runsJob("approved", epic("issues", "success")), true);
    assert.equal(runsJob("approved", epic("issues", "cancelled")), false);
    assert.equal(runsJob("remind", epic("workflow_dispatch", "success")), true);
    assert.equal(runsJob("remind", epic("issues", "success")), false);
    const build = { event_name: "workflow_run", event: { workflow: { name: "Staging build" }, workflow_run: { name: "Epic", event: "workflow_dispatch", conclusion: "success" } } };
    for (const job of ["approved", "remind"]) assert.equal(runsJob(job, build), false, job);
  });
});
