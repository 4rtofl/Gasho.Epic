// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  approvedDescription,
  eligibility,
  EPIC_APPROVED,
  FREE_DESCRIPTION,
  gateOf,
  guarded,
  held,
  mergeableNow,
  oldChecks,
  RECHECK_HOURS,
  statusStep,
  step,
  waitDescription,
  type ChangedFiles,
  type ClosingIssue,
  type Gate,
  type PullRequest,
} from "./plan.ts";

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7,
  state: "open",
  draft: false,
  headRepo: "4rtofl/Gasho.Hub",
  baseRepo: "4rtofl/Gasho.Hub",
  baseRef: "main",
  defaultBranch: "main",
  headRef: "feat/92-x",
  headSha: "a".repeat(40),
  nodeId: "PR_x",
  autoMerge: false,
  hold: false,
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
    for (const p of ["scripts/sub-prs/x.ts", "scripts/epic/plan.ts", "scripts/libs/x.ts", "infra/release-trigger/package-lock.json", "x/.github/CODEOWNERS", ".github/workflows/sub-pr.yml", ".github/workflows/old/sub-pr-auto-merge.yml", ".github/workflows/sub-pr-auto-merge.yml.bak"]) {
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

describe("hold (#1449)", () => {
  const why = "`hold` のラベルがある";
  const on = (by: string, over: Partial<PullRequest> = {}) => pr({ hold: true, autoMerge: true, autoMergeBy: by, ...over });
  it("leaves out a pull request with the hold label, first of the reasons", () => {
    assert.deepEqual(elig(pr({ hold: true }), [issue()]), { ok: false, why });
    assert.deepEqual(elig(pr({ hold: true, draft: true }), []), { ok: false, why });
  });
  it("does not turn auto-merge on, and turns it off whoever turned it on", () => {
    const go = (p: PullRequest) => step(p, elig(p, [issue()]), isBot);
    assert.deepEqual(go(pr({ hold: true })), { kind: "leave", why: `対象外：${why}` });
    assert.deepEqual(go(on("gasho-triage")), { kind: "disable", why });
    assert.deepEqual(go(on("4rna-y")), { kind: "disable", why });
  });
  it("turns off a person's auto-merge with hold when there is another reason too, and never without hold", () => {
    const p = on("4rna-y", { baseRef: "feat/91-first" });
    assert.deepEqual(step(p, elig(p, [issue()]), isBot), { kind: "disable", why });
    assert.deepEqual(step(p, { ok: false, why: "閉じる Issue が 50 より多い" }, isBot), { kind: "disable", why });
    const free = { ...p, hold: false };
    assert.equal(step(free, elig(free, [issue()]), isBot).kind, "leave");
  });
  it("leaves a closed one alone", () => {
    const p = on("4rna-y", { state: "merged" });
    assert.equal(step(p, elig(p, [issue()]), isBot).kind, "leave");
  });
  it("turns auto-merge on again once hold is taken off", () => {
    const p = pr({ hold: false });
    assert.deepEqual(step(p, elig(p, [issue()]), isBot), { kind: "enable" });
  });
});

describe("mergeableNow", () => {
  it("knows GitHub's refusal for a pull request that can be merged already", () => {
    assert.equal(mergeableNow(new Error("GraphQL: Pull request Pull request is in clean status")), true);
    assert.equal(mergeableNow(new Error("GraphQL: Auto merge is not allowed for this repository")), false);
  });
});

describe("gateOf (#896)", () => {
  const under = (labels: string[], over: Partial<ClosingIssue> = {}) => issue({ parent: { labels }, ...over });
  it("waits on a sub PR of an Epic that waits for an approval", () => {
    assert.deepEqual(gateOf(pr(), [under(["bump:minor"])]), { kind: "wait", parents: [175] });
    assert.deepEqual(gateOf(pr(), [under(["bump:major", "ui-ux"])]), { kind: "wait", parents: [175] });
    assert.deepEqual(gateOf(pr(), [under(["ui-ux"])]), { kind: "wait", parents: [175] }, "no bump:* yet");
  });
  it("names every parent that waits, once, in order", () => {
    const g = gateOf(pr(), [under(["bump:minor"], { parentNumber: 900 }), under(["bump:major"]), under(["bump:minor"], { number: 94 }), under(["bump:patch"], { parentNumber: 10 })]);
    assert.deepEqual(g, { kind: "wait", parents: [175, 900] });
  });
  it("is free for a sub PR of a bump:patch Epic, with ui-ux too (#1741), and a pull request that is no sub PR", () => {
    assert.deepEqual(gateOf(pr(), [under(["bump:patch"])]), { kind: "free" });
    assert.deepEqual(gateOf(pr(), [under(["bump:patch", "ui-ux"])]), { kind: "free" });
    assert.deepEqual(gateOf(pr(), []), { kind: "free" });
    assert.deepEqual(gateOf(pr(), [issue({ parentRepo: null, parentNumber: undefined })]), { kind: "free" });
    assert.deepEqual(gateOf(pr(), [issue({ parentRepo: "4rtofl/Gasho.Hub", parentNumber: 1, parent: { labels: ["bump:minor"] } })]), { kind: "free" });
  });
  it("waits when the parent could not be read", () => {
    assert.deepEqual(gateOf(pr(), [issue()]), { kind: "wait", parents: [175] });
  });
  it("gates a stacked sub PR, a draft and a fork too, whatever the base", () => {
    assert.equal(gateOf(pr({ baseRef: "feat/91-first" }), [under(["bump:minor"])]).kind, "wait");
    assert.equal(gateOf(pr({ draft: true }), [under(["bump:minor"])]).kind, "wait");
    assert.equal(gateOf(pr({ baseRef: "feat/91-first" }), [under(["bump:patch"])]).kind, "free");
  });
  // #1202, #2057: a sub PR that loosens .ael/ waits for its Epic pull request's approval, whatever the parent's bump:*
  const ael = { paths: ["src/lib.rs", ".ael/main.k"], complete: true, ael: { kept: false, why: "`core` の forbids から `gpui` を外す" } } satisfies ChangedFiles;
  it("waits on a sub PR of a bump:patch Epic that loosens .ael/ (#1202)", () => {
    assert.deepEqual(gateOf(pr(), [under(["bump:patch"])], ael), { kind: "wait", parents: [175] });
    assert.deepEqual(gateOf(pr(), [under(["bump:patch", "ui-ux"])], ael), { kind: "wait", parents: [175] });
    assert.deepEqual(gateOf(pr(), [under(["bump:patch"])], { paths: [], complete: false }), { kind: "wait", parents: [175] }, "files not all read");
    assert.deepEqual(gateOf(pr(), [under(["bump:minor"])], ael), { kind: "wait", parents: [175] });
  });
  it("goes by the parent's bump:* for a sub PR that changes .ael/ and loosens nothing (#2057)", () => {
    const keeps = { ...ael, ael: { kept: true } } satisfies ChangedFiles;
    assert.deepEqual(gateOf(pr(), [under(["bump:patch"])], keeps), { kind: "free" });
    assert.deepEqual(gateOf(pr(), [under(["bump:minor"])], keeps), { kind: "wait", parents: [175] });
  });
  it("stays free for a sub PR of a bump:patch Epic that changes nothing under .ael/ (#1202)", () => {
    assert.deepEqual(gateOf(pr(), [under(["bump:patch"])], { paths: ["src/ael/x.rs", "docs/.ael.md"], complete: true }), { kind: "free" });
    assert.deepEqual(gateOf(pr(), [issue({ parentRepo: null, parentNumber: undefined })], ael), { kind: "free" }, "no Epic to wait for");
    assert.equal(gateOf(pr({ headRepo: "4rtofl/Gasho.Epic", baseRepo: "4rtofl/Gasho.Epic" }), [under(["bump:patch"], { repo: "4rtofl/Gasho.Epic" })], ael).kind, "none");
  });
  it("puts nothing on Gasho.Epic's pull requests and closed ones", () => {
    const epic = pr({ headRepo: "4rtofl/Gasho.Epic", baseRepo: "4rtofl/Gasho.Epic" });
    assert.equal(gateOf(epic, [under(["bump:minor"], { repo: "4rtofl/Gasho.Epic" })]).kind, "none");
    assert.equal(gateOf(pr({ state: "merged" }), [under(["bump:minor"])]).kind, "none");
  });
});

describe("statusStep (#896)", () => {
  const wait: Gate = { kind: "wait", parents: [175] };
  const pulls = [{ parent: 175, number: 180 }];
  it("puts success at once on a pull request that waits for nothing, unless it has it", () => {
    assert.deepEqual(statusStep({ kind: "free" }, undefined), { write: { state: "success", description: FREE_DESCRIPTION }, state: "success" });
    assert.deepEqual(statusStep({ kind: "free" }, { state: "pending", description: "x" }), { write: { state: "success", description: FREE_DESCRIPTION }, state: "success" });
    assert.deepEqual(statusStep({ kind: "free" }, { state: "success", description: "whatever" }), { state: "success" });
  });
  it("puts pending on a sub PR that waits, naming its Epic pull request", () => {
    assert.deepEqual(statusStep(wait, undefined, pulls), { write: { state: "pending", description: "Epic の PR #180 の承認を待つ" }, state: "pending" });
    assert.deepEqual(statusStep(wait, undefined), { write: { state: "pending", description: "Epic の PR epic/175 の承認を待つ" }, state: "pending" });
    assert.deepEqual(statusStep(wait, { state: "pending", description: "Epic の PR #180 の承認を待つ" }, pulls), { state: "pending" });
  });
  it("keeps the Epic bot's success, and takes back its own", () => {
    assert.deepEqual(statusStep(wait, { state: "success", description: approvedDescription(pulls[0]) }, pulls), { state: "success" });
    assert.equal(statusStep(wait, { state: "success", description: FREE_DESCRIPTION }, pulls).write?.state, "pending");
  });
  it("writes over a failure or an error with pending", () => {
    assert.equal(statusStep(wait, { state: "failure", description: "x" }, pulls).write?.state, "pending");
  });
  it("writes nothing for none", () => {
    assert.deepEqual(statusStep({ kind: "none", why: "x" }, undefined), { state: "none" });
  });
});

describe("held (#896)", () => {
  const pulls = [{ parent: 175, number: 180 }];
  it("holds a pull request that qualifies while its epic-approved is pending", () => {
    assert.deepEqual(held({ ok: true }, "pending", pulls), { ok: false, why: "`epic-approved` が pending：Epic の PR #180 の承認を待つ" });
  });
  it("lets it go once success, and with no status", () => {
    assert.deepEqual(held({ ok: true }, "success", pulls), { ok: true });
    assert.deepEqual(held({ ok: true }, "none", pulls), { ok: true });
  });
  it("keeps the first reason of one that does not qualify", () => {
    assert.deepEqual(held({ ok: false, why: "Draft である" }, "pending", pulls), { ok: false, why: "Draft である" });
  });
  it("makes the bot take off its own auto-merge while pending", () => {
    const on = pr({ autoMerge: true, autoMergeBy: "gasho-triage" });
    assert.equal(step(on, held({ ok: true }, "pending", pulls), isBot).kind, "disable");
  });
});

describe("descriptions (#896)", () => {
  it("names several Epic pull requests and stays within 140 characters", () => {
    assert.equal(waitDescription([{ parent: 1, number: 2 }, { parent: 3, number: 4 }]), "Epic の PR #2・#4 の承認を待つ");
    assert.equal(approvedDescription({ parent: 1, number: 2 }), "Epic の PR #2 が承認された");
    const many = waitDescription(Array.from({ length: 40 }, (_, i) => ({ parent: i, number: 1000 + i })));
    assert.equal(many.length, 140);
  });
});

describe("oldChecks (#2241)", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const of = (checks: [string, number][], mainMoved: number, required = ["fmt", "test", EPIC_APPROVED]) => oldChecks(required, checks.map(([name, h]) => ({ name, at: at(h) })), at(mainMoved), now);

  it("conditions 1 and 2: tells required checks that began 6 hours ago or more, main having moved since", () => {
    assert.equal(RECHECK_HOURS, 6);
    assert.deepEqual(of([["fmt", 6], ["test", 6]], 1), { at: at(6) });
    assert.equal(of([["fmt", 5.99], ["test", 5.99]], 1), undefined);
  });
  it("condition 3: none when main has not moved since the oldest of them", () => {
    assert.equal(of([["fmt", 9], ["test", 7]], 10), undefined);
    assert.deepEqual(of([["fmt", 9], ["test", 7]], 8), { at: at(9) }, "after the one and before the other");
    assert.deepEqual(of([["fmt", 9], ["test", 9]], 9), { at: at(9) }, "in the same second: not known which came first");
  });
  it("condition 1: takes the newest run of each check, and the oldest of those", () => {
    assert.equal(of([["fmt", 20], ["fmt", 1], ["test", 2]], 0), undefined);
    assert.deepEqual(of([["fmt", 1], ["test", 7]], 0), { at: at(7) });
  });
  it("leaves out epic-approved, the checks that are not required, and those not there yet", () => {
    assert.equal(of([[EPIC_APPROVED, 20], ["lint", 20], ["test", 1]], 0), undefined);
    assert.equal(of([], 0), undefined);
    assert.equal(of([["lint", 20]], 0, [EPIC_APPROVED]), undefined, "a repository that requires no other check");
  });
});
