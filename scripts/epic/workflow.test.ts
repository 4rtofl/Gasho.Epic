// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What .github/workflows/epic.yml and dropped.ts have to agree on (#1695): the names of the runs, worked out here for
// made-up events, and the names of the steps.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { ABSORBED_STEP, MAIN_STEP, SWEPT_STEP, knownRepos, parseRunName, type Target } from "./dropped.ts";
import { CHUSAI_WORKFLOW } from "./chusai.ts";
import { scopeOf } from "./plan.ts";

const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const yaml = file(".github/workflows/epic.yml");
const repos = knownRepos();

/** The run's name for a github context. The expression uses only what GitHub's and JavaScript share, format and startsWith. */
function runName(github: unknown): string {
  const m = /^run-name: >-\n((?:  .*\n)+)/m.exec(yaml);
  assert.ok(m, "epic.yml has a `run-name: >-`");
  const text = m[1].trim().split(/\s*\n\s*/).join(" ");
  const e = /^Epic \$\{\{ (.*) \}\}$/.exec(text);
  assert.ok(e, text);
  const js = e[1].replace(/'[^']*'|\./g, (s) => (s === "." ? "?." : s));
  const format = (f: string, ...args: unknown[]) => f.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? ""));
  const startsWith = (a: unknown, b: string) => String(a ?? "").toLowerCase().startsWith(b.toLowerCase());
  return `Epic ${new Function("github", "format", "startsWith", `return ${js}`)(github, format, startsWith)}`;
}
const context = (event_name: string, event: object) => ({ event_name, repository: "4rtofl/Gasho.Epic", event });
const ours = { full_name: "4rtofl/Gasho.Epic" };
const fork = { full_name: "someone/Gasho.Epic" };

describe("the names of the runs (#1695)", () => {
  const cases: [string, object, Target][] = [
    ["issues", { action: "opened", issue: { number: 73, title: "Epic epic/1", parent_issue_url: null } }, { kind: "issue", repo: "Gasho.Epic", number: 73 }],
    ["repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: 5 } }, { kind: "issue", repo: "Gasho.Hub", number: 5 }],
    ["workflow_run", { workflow_run: { event: "pull_request", head_branch: "epic/73", head_repository: ours } }, { kind: "parent", parent: 73 }],
    ["pull_request_review", { action: "submitted", pull_request: { title: "Epic all", head: { ref: "epic/73", repo: ours } } }, { kind: "parent", parent: 73 }],
    ["pull_request", { action: "labeled", pull_request: { head: { ref: "epic/73", repo: ours } } }, { kind: "parent", parent: 73 }],
    ["push", { after: "abc" }, { kind: "main" }],
    ["workflow_dispatch", { inputs: { issue: "" } }, { kind: "all" }],
    ["workflow_dispatch", { inputs: null }, { kind: "all" }],
    ["workflow_dispatch", { inputs: { issue: "73" } }, { kind: "parent", parent: 73 }],
    ["workflow_dispatch", { inputs: { issue: "#73" } }, { kind: "parent", parent: 73 }],
  ];
  it("say what the run is for, as scopeOf reads it from the event", () => {
    for (const [name, event, target] of cases) {
      assert.deepEqual(parseRunName(runName(context(name, event)), repos), target, `${name} ${JSON.stringify(event)}`);
      const scope = scopeOf(name, event);
      if (target.kind === "parent") assert.deepEqual(scope.kind === "parents" && scope.parents, [target.parent]);
      else assert.equal(scope.kind, { all: "all", main: "open-pulls", issue: "issue", other: "none" }[target.kind]);
    }
  });
  it("are `Epic other` for the runs that are for no parent, whatever the branch of a fork is called", () => {
    const others: [string, object][] = [
      ["workflow_run", { workflow_run: { event: "pull_request", head_branch: "feat/1", head_repository: ours } }],
      ["workflow_run", { workflow_run: { event: "pull_request", head_branch: "epic/73", head_repository: fork } }],
      ["workflow_run", { workflow_run: { event: "push", head_branch: "main", head_repository: ours } }],
      ["pull_request", { action: "labeled", pull_request: { head: { ref: "epic/73", repo: fork } } }],
      ["pull_request", { action: "labeled", pull_request: { head: { ref: "Epic all", repo: null } } }],
    ];
    for (const [name, event] of others) assert.equal(runName(context(name, event)), "Epic other", `${name} ${JSON.stringify(event)}`);
  });
  it("hold no title, body or login: strings anyone can write", () => {
    const text = /^run-name: >-\n((?:  .*\n)+)/m.exec(yaml)?.[1] ?? "";
    assert.notEqual(text, "");
    assert.doesNotMatch(text, /title|body|login|message|label|sender|actor/);
  });
});

describe("what dropped.ts reads of a run (#1695)", () => {
  const job = /^  epic:\n([\s\S]*)$/m.exec(yaml)![1];
  it("the job epic has the steps by the names it looks for", () => {
    for (const name of [MAIN_STEP, ABSORBED_STEP, SWEPT_STEP]) assert.ok(job.includes(`- name: ${name}\n`), name);
    assert.match(job, new RegExp(`- name: ${MAIN_STEP}\\n        id: epic\\n        run: node scripts/epic/main.ts\\n`));
  });
  it("the markers come after a failure too", () => {
    for (const [name, output] of [[ABSORBED_STEP, "absorbed"], [SWEPT_STEP, "swept"]]) {
      assert.ok(job.includes(`- name: ${name}\n        if: \${{ !cancelled() && steps.epic.outputs.${output} == 'true' }}\n`), name);
    }
  });
  it("the job may read the runs, with a token of its own, and still runs one at a time", () => {
    assert.match(job, /^      actions: write/m); // write reads too; it starts chusai-approved.yml (#1938)
    assert.match(job, /^          RUNS_TOKEN: \$\{\{ github\.token \}\}/m);
    assert.match(job, /concurrency:\n      group: epic\n      cancel-in-progress: false\n/);
  });
  it("knows Gasho.Epic and the repositories of the submodules", () => {
    for (const r of ["Gasho.Epic", "Gasho.Daemon", "Gasho.iOS"]) assert.ok(repos.includes(r), r);
  });
  it("no workflow tells this one by workflow_run.name, which the run-name changes: by event.workflow.name instead", () => {
    const files = readdirSync(new URL("../../.github/workflows/", import.meta.url));
    assert.deepEqual(files.filter((f) => /workflow_run\.name == 'Epic'/.test(file(`.github/workflows/${f}`))), []);
  });
});

describe("no automatic review (#1741)", () => {
  it("no job but epic works on the Epic pull requests, and it hands no review on", () => {
    const jobs = yaml.slice(yaml.indexOf("\njobs:\n"));
    assert.deepEqual([...jobs.matchAll(/^  ([a-z-]+):$/gm)].map((m) => m[1]), ["other-pull-request", "epic"]);
    assert.doesNotMatch(jobs, /auto-review|EPIC_AUTO_REVIEW|EPIC_REVIEW|ANTHROPIC|MEMBERS_TOKEN|outputs:/);
  });
  it("review.ts, the lanes and the pairs are gone, with the SDK only they used", () => {
    const files = readdirSync(new URL("./", import.meta.url));
    for (const f of ["review.ts", "review-plan.ts", "lane.ts", "route.ts", "rules.ts", "pair.ts"]) assert.ok(!files.includes(f), f);
    assert.doesNotMatch(file("package.json"), /@anthropic-ai/);
  });
  it("no longer runs on the labels a person moved to change the lane, but still on hold", () => {
    const epic = yaml.slice(yaml.indexOf("\n  epic:\n"));
    const on = /^    if: ([\s\S]*?)^    runs-on:/m.exec(epic)![1];
    assert.match(on, /'hold'/);
    assert.doesNotMatch(on, /review:|ui-ux/);
  });
});

describe("the labels of an issue that start the job epic", () => {
  const job = /^  epic:\n([\s\S]*)$/m.exec(yaml)![1];
  it("are bump:* and site (#1761)", () => {
    const first = /    if: >-\n      \(([\s\S]*?)\) &&\n/.exec(job)![1];
    const starts = (action: string, name: string) =>
      new Function("github", "startsWith", `return ${first.replace(/'[^']*'|\./g, (s) => (s === "." ? "?." : s))}`)(
        { event_name: "issues", event: { action, label: { name } } },
        (a: string, b: string) => a.startsWith(b),
      );
    for (const action of ["labeled", "unlabeled"]) {
      for (const name of ["bump:patch", "site"]) assert.equal(starts(action, name), true, `${action} ${name}`);
      for (const name of ["beta", "board"]) assert.equal(starts(action, name), false, `${action} ${name}`);
    }
  });
});

describe("the workflow that calls Chusai (#1965)", () => {
  const own = file(".github/workflows/chusai.yml");

  it("condition 1: also runs when a label is put on, with the event GitHub sends while the pull request conflicts, and as before on a push to main and a pull request's own events", () => {
    const on = /^on:\n([\s\S]*?)^permissions:/m.exec(own)![1];
    assert.match(on, /^  pull_request_target:\n    types: \[labeled\]$/m);
    assert.match(on, /^  push:\n    branches: \[main\]$/m);
    assert.match(on, /^  pull_request:\n    types: \[opened, reopened, synchronize, ready_for_review, edited\]$/m);
  });
  it("condition 1: leaves the bot's epic/ branches alone, whichever event it is", () => {
    assert.match(own, /^    if: \$\{\{ !startsWith\(github\.head_ref, 'epic\/'\) \}\}$/m);
  });
  it("condition 2: calls Chusai with claude-sonnet-5-6, before and after the approval", () => {
    for (const path of ["chusai.yml", CHUSAI_WORKFLOW]) assert.match(file(`.github/workflows/${path}`), /^      model: claude-sonnet-5-6$/m, path);
  });
  it("condition 3: CONTRIBUTING.md says what the label does, and that chusai:skip comes first", () => {
    assert.match(file("CONTRIBUTING.md"), /^  - main への push を待たずに解きたいとき[^\n]*ラベル `chusai:run`[^\n]*`chusai:skip` のある PR では、付けても衝突を解きません$/m);
  });
});

describe("the workflow that calls Chusai after the approval (#1938)", () => {
  const path = `.github/workflows/${CHUSAI_WORKFLOW}`;
  const own = file(".github/workflows/chusai.yml");
  const setting = (text: string, name: string) => new RegExp(`^ +${name}: (.+)$`, "m").exec(text)?.[1];

  it("condition 4: hands the repository and the number to Chusai, with the model and the gateway of chusai.yml", () => {
    const text = file(path);
    assert.match(text, /^on:\n  workflow_dispatch:\n    inputs:\n/m);
    for (const input of ["repository", "pull-request"]) assert.match(text, new RegExp(`^      ${input}:\\n        description: .+\\n        required: true\\n`, "m"));
    assert.match(text, /^      repository: \$\{\{ inputs\.repository \}\}$/m);
    assert.match(text, /^      pull-request: \$\{\{ fromJSON\(inputs\.pull-request\) \}\}$/m);
    for (const name of ["uses", "model", "anthropic-base-url", "anthropic-api-key", "app-id", "app-private-key"]) {
      assert.ok(setting(own, name), name);
      assert.equal(setting(text, name), setting(own, name), name);
    }
  });
  it("condition 7: is a file of its own: epic.yml does not name Chusai's workflow, and hands main.ts the token to start this one", () => {
    assert.doesNotMatch(yaml, /uses: 4rtofl\/Chusai/);
    assert.match(yaml, /^          CHUSAI_TOKEN: \$\{\{ github\.token \}\}/m);
  });
  it("does not run two at a time for one pull request, nor stop the one that runs", () => {
    assert.match(file(path), /concurrency:\n  group: chusai-approved-\$\{\{ inputs\.repository \}\}-\$\{\{ inputs\.pull-request \}\}\n  cancel-in-progress: false\n/);
  });
});
