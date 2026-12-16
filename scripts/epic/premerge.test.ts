// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chusaiAsks, checksOf, headsQuery, mergedGate, openPullsOf, parseHeads, premergeTargets, readiness, readinessOf, requiredOf, stacksOf, type HeadState, type OpenPull } from "./premerge.ts";
import type { SubIssue } from "./plan.ts";

const pull = (number: number, base = "main", o: Partial<OpenPull> = {}): OpenPull => ({
  repo: "Gasho.Daemon",
  number,
  draft: false,
  head: String(number).repeat(40).slice(0, 40),
  headRef: `feat/${number}`,
  base,
  ...o,
});
const open = (number: number, pulls: OpenPull[], repo = "Gasho.Daemon"): SubIssue => ({ repo, number, title: `s${number}`, state: "OPEN", stateReason: null, defaultBranch: "main", pulls });
const done = (number: number, pr: number, commit: string, repo = "Gasho.Daemon"): SubIssue => ({
  repo,
  number,
  title: `s${number}`,
  state: "CLOSED",
  stateReason: "COMPLETED",
  defaultBranch: "main",
  closedAt: "2026-12-16T00:00:00Z",
  closer: { kind: "pull_request", number: pr, merged: true, baseRefName: "main", mergeCommit: commit, mergedAt: "2026-12-16T00:00:00Z" },
});
const SUBMODULES = [
  { path: "Gasho.Daemon", repo: "Gasho.Daemon" },
  { path: "Gasho.Web", repo: "Gasho.Web" },
];
const green = (...names: string[]): HeadState => ({ checks: names.map((name) => ({ name, state: "success" as const })), chusai: false });

describe("stacksOf", () => {
  it("one sub PR on main is a stack of one", () => {
    const st = stacksOf([open(1, [pull(10)])]);
    assert.deepEqual(st.map((s) => [s.repo, s.pulls.map((p) => p.number), s.problem]), [["Gasho.Daemon", [10], undefined]]);
  });

  it("orders a stack from the bottom, whatever order the sub-issues come in", () => {
    const a = pull(10);
    const b = pull(11, a.headRef);
    const c = pull(12, b.headRef);
    const st = stacksOf([open(3, [c]), open(1, [a]), open(2, [b])]);
    assert.deepEqual(st[0].pulls.map((p) => p.number), [10, 11, 12]);
    assert.equal(st[0].problem, undefined);
  });

  it("two on main are not stacked, and say what to do", () => {
    const [st] = stacksOf([open(1, [pull(10)]), open(2, [pull(11)])]);
    assert.match(st.problem ?? "", /#10・#11 の base がどれも main。積んでください/);
  });

  it("a fork in the stack, a base off the stack, and no base on main are problems too", () => {
    const a = pull(10);
    assert.match(stacksOf([open(1, [a]), open(2, [pull(11, a.headRef)]), open(3, [pull(12, a.headRef)])])[0].problem ?? "", /1 列に積んで/);
    assert.match(stacksOf([open(1, [a]), open(2, [pull(11, "feat/other")])])[0].problem ?? "", /#11 の base が、この Epic の sub PR の積み（#10）につながらない/);
    assert.match(stacksOf([open(1, [pull(11, "feat/other")])])[0].problem ?? "", /#11 の base が main でも/);
  });

  it("one sub PR closing two sub-issues counts once, and each repository has its own stack", () => {
    const p = pull(10);
    const st = stacksOf([open(1, [p]), open(2, [p]), open(3, [pull(20, "main", { repo: "Gasho.Web" })], "Gasho.Web")]);
    assert.deepEqual(st.map((s) => [s.repo, s.pulls.map((x) => x.number), s.problem]), [
      ["Gasho.Daemon", [10], undefined],
      ["Gasho.Web", [20], undefined],
    ]);
  });

  it("leaves out the pull requests of closed and not planned sub-issues", () => {
    const gone: SubIssue = { ...open(2, [pull(11)]), state: "CLOSED", stateReason: "NOT_PLANNED" };
    assert.deepEqual(openPullsOf([open(1, [pull(10)]), gone]).map((p) => p.number), [10]);
  });
});

describe("premergeTargets", () => {
  it("points at the top of each stack, and keeps the merge commits of the repositories with none open", () => {
    const a = pull(10);
    const b = pull(11, a.headRef);
    const subs = [open(1, [a]), open(2, [b]), done(3, 30, "c".repeat(40), "Gasho.Web")];
    const t = premergeTargets(subs, SUBMODULES, stacksOf(subs));
    assert.deepEqual(
      t.map((x) => [x.path, x.commit, x.pr, x.premerge ?? false]),
      [
        ["Gasho.Web", "c".repeat(40), 30, false],
        ["Gasho.Daemon", b.head, 11, true],
      ],
    );
  });

  it("an open stack goes past a sub PR of the same repository on main already", () => {
    const subs = [done(1, 9, "9".repeat(40)), open(2, [pull(10)])];
    const [t] = premergeTargets(subs, SUBMODULES, stacksOf(subs));
    assert.deepEqual([t.commit, t.pr, t.premerge, t.issues], [pull(10).head, 10, true, [1, 2]]);
  });

  it("does not point at a stack with a problem or a draft in it", () => {
    const subs = [open(1, [pull(10)]), open(2, [pull(11)])];
    assert.deepEqual(premergeTargets(subs, SUBMODULES, stacksOf(subs)), []);
    const drafts = [open(1, [pull(10, "main", { draft: true })])];
    assert.deepEqual(premergeTargets(drafts, SUBMODULES, stacksOf(drafts)), []);
  });
});

describe("checksOf", () => {
  it("passes when every required check passed, leaving epic-approved out", () => {
    const h: HeadState = { checks: [{ name: "ci", state: "success" }, { name: "epic-approved", state: "pending" }], chusai: false };
    assert.deepEqual(checksOf(["ci"], h), { state: "success" });
  });

  it("waits for a required check that is not there yet or still running, and fails on one that failed", () => {
    assert.deepEqual(checksOf(["ci", "lint"], green("ci")), { state: "pending", why: "必須のチェックを待つ：lint" });
    assert.equal(checksOf(["ci"], { checks: [{ name: "ci", state: "failure" }], chusai: false }).state, "failure");
    // the last of a name counts: a run again that passed
    assert.equal(checksOf(["ci"], { checks: [{ name: "ci", state: "failure" }, { name: "ci", state: "success" }], chusai: false }).state, "success");
  });

  it("with no rules read, every check but epic-approved counts, and at least one must be there", () => {
    assert.equal(checksOf(undefined, green("a", "b")).state, "success");
    assert.equal(checksOf(undefined, { checks: [{ name: "epic-approved", state: "success" }], chusai: false }).state, "pending");
    assert.equal(checksOf([], { checks: [{ name: "a", state: "pending" }], chusai: false }).state, "pending");
  });
});

describe("requiredOf", () => {
  it("reads the contexts of required_status_checks, epic-approved left out", () => {
    const rules = [
      { type: "pull_request", parameters: {} },
      { type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci" }, { context: "epic-approved" }, { context: "reuse" }] } },
    ];
    assert.deepEqual(requiredOf(rules), ["ci", "reuse"]);
    assert.deepEqual(requiredOf(undefined), []);
  });
});

describe("readiness", () => {
  const required = new Map([["Gasho.Daemon", ["ci"]]]);

  it("is success once every sub-issue is on main or has a ready sub PR, and says how many are not on main", () => {
    const a = pull(10);
    const subs = [open(1, [a]), done(2, 9, "9".repeat(40))];
    const r = readinessOf(subs, stacksOf(subs), new Map([["Gasho.Daemon#10", green("ci")]]), required);
    assert.deepEqual(r.map((x) => x.kind), ["ready", "done"]);
    assert.deepEqual(readiness(subs, r), { state: "success", description: "すべての sub-issue に sub PR がそろった（2/2。マージ前 1）" });
  });

  it("waits, with why, for a missing sub PR, a draft, a check, Chusai, and a stack with a problem", () => {
    const heads = new Map([
      ["Gasho.Daemon#10", green("ci")],
      ["Gasho.Daemon#11", { checks: [], chusai: false }],
      ["Gasho.Daemon#12", { ...green("ci"), chusai: true }],
    ]);
    const why = (subs: SubIssue[]) => {
      const r = readinessOf(subs, stacksOf(subs), heads, required)[0];
      return r.kind === "waiting" ? r.why : r.kind;
    };
    assert.equal(why([open(1, [])]), "sub PR がまだ無い");
    assert.match(why([open(1, [pull(10, "main", { draft: true })])]), /Gasho\.Daemon#10 が Draft/);
    assert.match(why([open(1, [pull(11)])]), /#11：必須のチェックを待つ：ci/);
    assert.match(why([open(1, [pull(12)])]), /#12 で Chusai が main の取り込みに人の判断を求めている/);
    assert.match(why([open(1, [pull(13)])]), /#13 のチェックを読めていない/);
    assert.match(why([open(1, [pull(10)]), open(2, [pull(11)])]), /積んでください/);
    const subs = [open(1, [pull(10)]), open(2, [])];
    assert.deepEqual(readiness(subs, readinessOf(subs, stacksOf(subs), heads, required)), { state: "pending", description: "そろった sub-issue：1/2（sub PR がまだ無い）" });
  });

  it("fails on a sub-issue closed without a merged pull request, as acceptance does", () => {
    const closed: SubIssue = { ...open(1, []), state: "CLOSED", stateReason: "COMPLETED", pulls: undefined };
    assert.equal(readiness([closed], readinessOf([closed], [], new Map(), required)).state, "failure");
  });
});

describe("mergedGate", () => {
  const merged = { state: "success" as const, description: "すべての sub-issue が main に入った（1/1）" };
  const notYet = { state: "pending" as const, description: "main に入った sub-issue：0/1" };
  const ok = { state: "success" as const, description: "review:ui-ux：@yu1sh が Approve した" };

  it("never passes while a sub-issue is not on main, or a submodule points at a sub PR's head", () => {
    assert.match(mergedGate(ok, notYet, true, [pull(10)]).description, /承認済み。sub PR を main に入れるのを待つ（残り：4rtofl\/Gasho\.Daemon#10）/);
    assert.equal(mergedGate(ok, notYet, true, [pull(10)]).state, "pending");
    assert.equal(mergedGate(ok, merged, true, []).state, "pending", "a premerge pointer alone holds it");
    assert.equal(mergedGate(ok, notYet, false, []).state, "pending");
  });

  it("passes what the gates made of it once every sub-issue is on main and nothing points at a sub PR's head", () => {
    assert.deepEqual(mergedGate(ok, merged, false, []), ok);
    const waiting = { state: "pending" as const, description: "Approve を待つ" };
    assert.deepEqual(mergedGate(waiting, notYet, true, [pull(10)]), waiting);
    const failed = { state: "failure" as const, description: "スクリーンショットが無い" };
    assert.deepEqual(mergedGate(failed, notYet, true, [pull(10)]), failed);
  });
});

describe("chusaiAsks", () => {
  const head = "ab".repeat(20);
  const marker = (state: string, at: string) => `### Chusai\n\n<!-- chusai state=${state} head=${at} main=${"c".repeat(40)} -->`;

  it("is true when Chusai's last comment asks a person about this head", () => {
    assert.equal(chusaiAsks([{ login: "chusai[bot]", body: marker("needs-human", head) }], head), true);
  });

  it("is false for another head, a resolved one, someone else's comment, or none", () => {
    assert.equal(chusaiAsks([{ login: "chusai[bot]", body: marker("needs-human", "cd".repeat(20)) }], head), false);
    assert.equal(chusaiAsks([{ login: "chusai[bot]", body: marker("needs-human", head) }, { login: "chusai[bot]", body: marker("settled", head) }], head), false);
    assert.equal(chusaiAsks([{ login: "someone", body: marker("needs-human", head) }], head), false);
    assert.equal(chusaiAsks([], head), false);
  });
});

describe("headsQuery and parseHeads", () => {
  it("reads the checks, epic-approved and Chusai's comment of each head, and leaves out a head that moved", () => {
    const a = pull(10);
    const b = pull(11, a.headRef);
    const q = headsQuery([a, b]);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Daemon"\)[\s\S]*p10: pullRequest\(number: 10\)[\s\S]*p11: pullRequest\(number: 11\)/);
    const node = (head: string, contexts: unknown[]) => ({ headRefOid: head, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: { nodes: contexts } } } }] }, comments: { nodes: [] } });
    const data = {
      r0: {
        p10: node(a.head, [
          { __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" },
          { __typename: "CheckRun", name: "lint", status: "IN_PROGRESS", conclusion: null },
          { __typename: "StatusContext", context: "epic-approved", state: "PENDING", description: "Epic の PR #9 の承認を待つ" },
        ]),
        p11: node("f".repeat(40), []),
      },
    };
    const heads = parseHeads(data, [a, b]);
    assert.deepEqual(heads.get("Gasho.Daemon#10"), {
      checks: [
        { name: "ci", state: "success" },
        { name: "lint", state: "pending" },
        { name: "epic-approved", state: "pending" },
      ],
      approved: { state: "pending", description: "Epic の PR #9 の承認を待つ" },
      chusai: false,
    });
    assert.equal(heads.has("Gasho.Daemon#11"), false);
  });
});
