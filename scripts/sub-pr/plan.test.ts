// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eligibility, guarded, mergeableNow, step, type ClosingIssue, type PullRequest } from "./plan.ts";

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7,
  state: "open",
  draft: false,
  headRepo: "4rtofl/Gasho.Hub",
  baseRepo: "4rtofl/Gasho.Hub",
  baseRef: "main",
  defaultBranch: "main",
  headSha: "a".repeat(40),
  nodeId: "PR_x",
  autoMerge: false,
  ...over,
});
const issue = (over: Partial<ClosingIssue> = {}): ClosingIssue => ({ repo: "4rtofl/Gasho.Hub", number: 92, parentRepo: "4rtofl/Gasho.Epic", parentNumber: 175, ...over });
const elig = (p: PullRequest, c: ClosingIssue[]) => eligibility(p, c, 2);
const isBot = (login: string | undefined) => login === "gasho-triage";

describe("eligibility", () => {
  it("takes a pull request into main that closes sub-issues of parents in Gasho.Epic, whatever their bump", () => {
    assert.deepEqual(elig(pr(), [issue(), issue({ number: 93, parentNumber: 176 })]), { ok: true });
  });
  it("leaves out drafts, closed ones, forks and other base branches", () => {
    assert.equal(elig(pr({ draft: true }), [issue()]).ok, false);
    assert.equal(elig(pr({ state: "merged" }), [issue()]).ok, false);
    assert.equal(elig(pr({ headRepo: "someone/Gasho.Hub" }), [issue()]).ok, false);
    assert.equal(elig(pr({ headRepo: null }), [issue()]).ok, false);
    assert.equal(elig(pr({ baseRef: "release" }), [issue()]).ok, false);
  });
  it("needs required checks on the branch (#33)", () => {
    assert.deepEqual(eligibility(pr(), [issue()], 0), { ok: false, why: "main のルールセットに必須のチェックが無い" });
  });
  it("needs closing issues, every one in the same repository and under a parent in Gasho.Epic", () => {
    assert.equal(elig(pr(), []).ok, false);
    assert.match((elig(pr(), [issue(), issue({ number: 5, parentRepo: null })]) as { why: string }).why, /Gasho\.Epic の親につながっていない Issue を閉じる：4rtofl\/Gasho\.Hub#5/);
    assert.equal(elig(pr(), [issue({ parentRepo: "4rtofl/Gasho.Hub", parentNumber: 1 })]).ok, false);
    assert.match((elig(pr(), [issue({ repo: "4rtofl/Gasho.Web" })]) as { why: string }).why, /ほかのリポジトリ/);
  });
});

describe("eligibility in Gasho.Epic (#866)", () => {
  const epic = pr({ headRepo: "4rtofl/Gasho.Epic", baseRepo: "4rtofl/Gasho.Epic" });
  const sub = issue({ repo: "4rtofl/Gasho.Epic", number: 867, parentNumber: 866 });
  const files = (...paths: string[]) => ({ paths, complete: true });
  const why = (paths: string[]) => (eligibility(epic, [sub], 2, files(...paths)) as { why: string }).why;

  it("takes a sub PR of Gasho.Epic that changes none of the guarded files", () => {
    assert.deepEqual(eligibility(epic, [sub], 2, files("scripts/epic/plan.ts", ".github/workflows/epic.yml", "CONTRIBUTING.md", "README.md")), { ok: true });
  });
  it("leaves to a person a change of CODEOWNERS, of scripts/sub-pr/ or of the auto-merge workflows", () => {
    assert.equal(why([".github/CODEOWNERS"]), "`.github/CODEOWNERS` を変えるので、人がマージする");
    assert.equal(why(["CODEOWNERS"]), "`CODEOWNERS` を変えるので、人がマージする");
    assert.equal(why(["docs/CODEOWNERS"]), "`docs/CODEOWNERS` を変えるので、人がマージする");
    assert.equal(why(["scripts/sub-pr/plan.ts"]), "`scripts/sub-pr/plan.ts` を変えるので、人がマージする");
    assert.equal(why(["scripts/lib/github.ts"]), "`scripts/lib/github.ts` を変えるので、人がマージする");
    assert.equal(why(["package.json"]), "`package.json` を変えるので、人がマージする");
    assert.equal(why(["package-lock.json"]), "`package-lock.json` を変えるので、人がマージする");
    assert.equal(why([".github/workflows/sub-pr-auto-merge.yml"]), "`.github/workflows/sub-pr-auto-merge.yml` を変えるので、人がマージする");
    assert.equal(why([".github/workflows/sub-pr-auto-merge-epic.yml"]), "`.github/workflows/sub-pr-auto-merge-epic.yml` を変えるので、人がマージする");
  });
  it("names every guarded file once, after the others are left aside", () => {
    assert.equal(
      why(["README.md", "scripts/sub-pr/plan.ts", ".github/CODEOWNERS", "scripts/sub-pr/plan.ts"]),
      "`.github/CODEOWNERS`・`scripts/sub-pr/plan.ts` を変えるので、人がマージする",
    );
  });
  it("leaves to a person a pull request whose files could not all be read", () => {
    const unread = { ok: false, why: "変えたファイルを読み切れないので、人がマージする" };
    assert.deepEqual(eligibility(epic, [sub], 2, { paths: ["README.md"], complete: false }), unread);
    assert.deepEqual(eligibility(epic, [sub], 2), unread);
  });
  it("still asks the rest first", () => {
    assert.equal((eligibility({ ...epic, draft: true }, [sub], 2, files(".github/CODEOWNERS")) as { why: string }).why, "Draft である");
  });
  it("keeps files of the same names in other repositories", () => {
    const hub = files(".github/CODEOWNERS", "scripts/sub-pr/plan.ts", "scripts/lib/github.ts", "package.json", "package-lock.json", ".github/workflows/sub-pr-auto-merge.yml");
    assert.deepEqual(eligibility(pr(), [issue()], 2, hub), { ok: true });
    assert.deepEqual(eligibility(pr(), [issue()], 2, { paths: [], complete: false }), { ok: true });
    assert.deepEqual(eligibility(pr(), [issue()], 2), { ok: true });
  });
  it("turns off the auto-merge the bot turned on, once a guarded file is touched", () => {
    const on = { ...epic, autoMerge: true, autoMergeBy: "gasho-triage" };
    assert.deepEqual(step(on, eligibility(on, [sub], 2, files("scripts/sub-pr/main.ts")), isBot), {
      kind: "disable",
      why: "`scripts/sub-pr/main.ts` を変えるので、人がマージする",
    });
  });
});

describe("guarded", () => {
  it("knows the guarded paths and nothing next to them", () => {
    for (const p of [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS", "scripts/sub-pr/main.ts", "scripts/lib/github.ts", "package.json", "package-lock.json", ".github/workflows/sub-pr-auto-merge.yml", ".github/workflows/sub-pr-auto-merge-epic.yaml"]) {
      assert.equal(guarded(p), true, p);
    }
    for (const p of ["scripts/sub-prs/x.ts", "scripts/epic/plan.ts", "scripts/libs/x.ts", "infra/staging/package.json", "infra/release-trigger/package-lock.json", "x/.github/CODEOWNERS", ".github/workflows/sub-pr.yml", ".github/workflows/old/sub-pr-auto-merge.yml", ".github/workflows/sub-pr-auto-merge.yml.bak"]) {
      assert.equal(guarded(p), false, p);
    }
  });
});

describe("step", () => {
  it("turns auto-merge on when it qualifies and it is off", () => {
    assert.deepEqual(step(pr(), { ok: true }, isBot), { kind: "enable" });
    assert.equal(step(pr({ autoMerge: true, autoMergeBy: "4rna-y" }), { ok: true }, isBot).kind, "leave");
  });
  it("turns off only the bot's own auto-merge when it no longer qualifies", () => {
    assert.deepEqual(step(pr({ autoMerge: true, autoMergeBy: "gasho-triage" }), { ok: false, why: "x" }, isBot), { kind: "disable", why: "x" });
    assert.equal(step(pr({ autoMerge: true, autoMergeBy: "4rna-y" }), { ok: false, why: "x" }, isBot).kind, "leave");
    assert.equal(step(pr(), { ok: false, why: "x" }, isBot).kind, "leave");
  });
});

describe("mergeableNow", () => {
  it("knows GitHub's refusal for a pull request that can be merged already", () => {
    assert.equal(mergeableNow(new Error("GraphQL: Pull request Pull request is in clean status")), true);
    assert.equal(mergeableNow(new Error("GraphQL: Auto merge is not allowed for this repository")), false);
  });
});
