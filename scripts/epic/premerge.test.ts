// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  chusaiAsks,
  checksOf,
  goingIn,
  headsQuery,
  heldUpBy,
  brokenOf,
  mentionedOf,
  mentionedQuery,
  mergedGate,
  openPullsOf,
  parseHeads,
  parseMentioned,
  premergeTargets,
  readiness,
  readinessOf,
  requiredOf,
  stackedOf,
  stacksOf,
  type HeadState,
  type OpenPull,
} from "./premerge.ts";
import { parseGitmodules, type SubIssue } from "./plan.ts";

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

// Gasho.Web is out of the submodules (#1743, condition 2).
describe("premergeTargets with a repository that is no longer a submodule (#1743)", () => {
  const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));
  it("points at the open and the merged sub PRs of the others only", () => {
    const daemon = open(1, [pull(10)]);
    const hub = done(2, 20, "8".repeat(40), "Gasho.Hub");
    for (const web of [done(452, 471, "7".repeat(40), "Gasho.Web"), open(452, [pull(471, "main", { repo: "Gasho.Web" })], "Gasho.Web")]) {
      const subs = [web, daemon, hub];
      assert.deepEqual(
        premergeTargets(subs, real, stacksOf(subs)).map((t) => [t.path, t.commit, t.pr, t.premerge ?? false]),
        [
          ["Gasho.Hub", "8".repeat(40), 20, false],
          ["Gasho.Daemon", pull(10).head, 10, true],
        ],
      );
    }
  });
  it("is ready with that sub-issue on main", () => {
    const subs = [done(452, 471, "7".repeat(40), "Gasho.Web"), open(1, [pull(10)])];
    const states = readinessOf(subs, stacksOf(subs), new Map([["Gasho.Daemon#10", green("test")]]), new Map([["Gasho.Daemon", ["test"]]]));
    assert.equal(readiness(subs, states).state, "success");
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
  const ok = { state: "success" as const, description: "すべての sub-issue が main に入った（1/1）。@4rna-y が Approve した" };

  it("never passes while a sub-issue is not on main, or a submodule points at a sub PR's head", () => {
    assert.match(mergedGate(ok, notYet, true, [pull(10)]).description, /承認済み。sub PR を main に入れるのを待つ（残り：4rtofl\/Gasho\.Daemon#10）/);
    assert.equal(mergedGate(ok, notYet, true, [pull(10)]).state, "pending");
    assert.equal(mergedGate(ok, merged, true, []).state, "pending", "a premerge pointer alone holds it");
    assert.equal(mergedGate(ok, notYet, false, []).state, "pending");
  });

  it("names the sub PRs left that a person holds with the hold label (#1449)", () => {
    const heads = new Map<string, HeadState>([
      ["Gasho.Daemon#10", { ...green("ci"), hold: true }],
      ["Gasho.Daemon#11", green("ci")],
    ]);
    const subs = [open(1, [pull(10), pull(11)])];
    assert.equal(
      mergedGate(ok, notYet, true, [pull(10), pull(11)], heldUpBy(subs, heads, new Map([["Gasho.Daemon", ["ci"]]]))).description,
      "承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Daemon#10（`hold` のラベルがある）・4rtofl/Gasho.Daemon#11）",
    );
  });

  it("passes what the gates made of it once every sub-issue is on main and nothing points at a sub PR's head", () => {
    assert.deepEqual(mergedGate(ok, merged, false, []), ok);
    const waiting = { state: "pending" as const, description: "Approve を待つ" };
    assert.deepEqual(mergedGate(waiting, notYet, true, [pull(10)]), waiting);
    const failed = { state: "failure" as const, description: "スクリーンショットが無い" };
    assert.deepEqual(mergedGate(failed, notYet, true, [pull(10)]), failed);
  });
});

describe("what the sub PRs wait for (#1936)", () => {
  const required = new Map([["Gasho.Daemon", ["ci", "lint"]]]);
  const [a, b] = [pull(10), pull(11, "feat/10")];
  const subs = [open(1, [a]), open(2, [b])];
  const state = (x: Partial<HeadState>, y: Partial<HeadState> = {}) =>
    new Map<string, HeadState>([["Gasho.Daemon#10", { ...green("ci", "lint"), ...x }], ["Gasho.Daemon#11", { ...green("ci", "lint"), ...y }]]);
  const ready = (heads: Map<string, HeadState>, lenient = false) => {
    const r = readinessOf(subs, stacksOf(subs), heads, required, lenient);
    return { r, a: readiness(subs, r) };
  };

  it("a request for changes is not ready, whatever else passed, and shows beside what else is waited for", () => {
    const one = ready(state({ changesRequested: true }));
    assert.deepEqual(one.r.map((x) => x.kind), ["waiting", "ready"]);
    assert.deepEqual(one.a, { state: "pending", description: "そろった sub-issue：1/2（変更依頼が残っている：4rtofl/Gasho.Daemon#10）" });
    const both = ready(state({ checks: [] }, { changesRequested: true }));
    assert.equal(both.a.description, "そろった sub-issue：0/2（変更依頼が残っている：4rtofl/Gasho.Daemon#11。4rtofl/Gasho.Daemon#10：必須のチェックを待つ：ci・lint）");
    const same = ready(state({ changesRequested: true, checks: [] })).r[0];
    assert.equal(same.kind === "waiting" && same.why, "4rtofl/Gasho.Daemon#10 に変更依頼が残っている。4rtofl/Gasho.Daemon#10：必須のチェックを待つ：ci・lint");
  });

  it("leaves the requests for changes out for one approved already (lenient), and never counts a conflict", () => {
    assert.equal(ready(state({ changesRequested: true }), true).a.state, "success");
    assert.equal(ready(state({ conflict: true })).a.state, "success");
  });

  it("brokenOf: a draft or a request for changes, not checks, a conflict or a head not read", () => {
    assert.equal(brokenOf([a, b], state({ changesRequested: true })), true);
    assert.equal(brokenOf([{ ...a, draft: true }, b], state({})), true);
    assert.equal(brokenOf([a, b], state({ checks: [], conflict: true, chusai: true })), false);
    assert.equal(brokenOf([a, b], new Map()), false);
  });

  it("goingIn: too long for a status, it leaves the owner out and names the sub PRs held up first", () => {
    const left = [pull(430), pull(434), pull(821), pull(824)];
    const why = new Map([["Gasho.Daemon#434", ["main と衝突している"]], ["Gasho.Daemon#821", ["変更依頼が残っている"]], ["Gasho.Daemon#824", ["変更依頼が残っている"]]]);
    const { state, description } = goingIn(left, why);
    assert.equal(state, "pending");
    assert.equal(description, "承認済み。sub PR を main に入れるのを待つ（残り：Gasho.Daemon#434（main と衝突している）・Gasho.Daemon#821（変更依頼が残っている）・Gasho.Daemon#824（変更依頼が残っている）・Gasho.Daemon#430）");
    assert.ok(description.length <= 140);
    assert.match(goingIn(left.slice(0, 2), why).description, /残り：4rtofl\/Gasho\.Daemon#430・4rtofl\/Gasho\.Daemon#434（main と衝突している）/);
  });

  it("heldUpBy: every reason of each sub PR, short for the status and with the checks' names for the body", () => {
    const heads = state({ conflict: true, changesRequested: true, checks: [{ name: "ci", state: "success" }] }, { conflict: true, checks: [{ name: "ci", state: "failure" }] });
    assert.deepEqual([...heldUpBy(subs, heads, required)], [
      ["Gasho.Daemon#10", ["main と衝突している", "変更依頼が残っている", "必須のチェックを待っている"]],
      ["Gasho.Daemon#11", ["下の sub PR と衝突している", "必須のチェックが落ちた"]],
    ]);
    assert.deepEqual(heldUpBy(subs, heads, required, true).get("Gasho.Daemon#10")?.at(-1), "必須のチェックを待つ：lint");
    assert.deepEqual([...heldUpBy(subs, state({}), required)], []);
    assert.deepEqual([...heldUpBy([open(1, [{ ...a, draft: true }])], state({ chusai: true }), required)], [["Gasho.Daemon#10", ["Draft", "Chusai が人の判断を求めている"]]]);
  });
});

describe("chusaiAsks", () => {
  const head = "ab".repeat(20);
  const marker = (state: string, at: string) => `### Chusai\n\n<!-- chusai state=${state} head=${at} main=${"c".repeat(40)} -->`;

  it("is true when Chusai's last comment asks a person about this head", () => {
    assert.equal(chusaiAsks([{ login: "chusai-bot", body: marker("needs-human", head) }], head), true);
  });

  it("is false for another head, a resolved one, someone else's comment, or none", () => {
    assert.equal(chusaiAsks([{ login: "chusai-bot", body: marker("needs-human", "cd".repeat(20)) }], head), false);
    // condition 10 (#1939): the App's name, as GraphQL gives it and as REST does; not what it was taken for before, nor another's
    assert.equal(chusaiAsks([{ login: "chusai-bot[bot]", body: marker("needs-human", head) }], head), true);
    for (const login of ["chusai", "chusai[bot]", "yu1sh", "not-chusai-bot"]) assert.equal(chusaiAsks([{ login, body: marker("needs-human", head) }], head), false, login);
    assert.equal(chusaiAsks([{ login: "chusai-bot", body: marker("needs-human", head) }, { login: "chusai-bot", body: marker("settled", head) }], head), false);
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

  it("reads whether a sub PR has the hold label (#1449)", () => {
    const [a, b] = [pull(10), pull(11)];
    assert.match(headsQuery([a]), /labels\(first: 100\) \{ nodes \{ name \} \}/);
    const node = (head: string, labels: string[]) => ({ headRefOid: head, labels: { nodes: labels.map((name) => ({ name })) }, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: null } }] }, comments: { nodes: [] } });
    const heads = parseHeads({ r0: { p10: node(a.head, ["hold"]), p11: node(b.head, ["docs"]) } }, [a, b]);
    assert.equal(heads.get("Gasho.Daemon#10")?.hold, true);
    assert.ok(!heads.get("Gasho.Daemon#11")?.hold);
  });
});

describe("chusai:skip and conflicts, in headsQuery and parseHeads (#1938)", () => {
  const a = pull(10);
  const read = (o: object) =>
    parseHeads({ r0: { p10: { headRefOid: a.head, commits: { nodes: [{ commit: { oid: a.head, statusCheckRollup: null } }] }, comments: { nodes: [] }, ...o } } }, [a]).get("Gasho.Daemon#10");
  const on = { labels: { nodes: [{ name: "chusai:skip" }] } };
  const by = (login: string, name = "chusai:skip", __typename = "Bot") => ({ actor: { __typename, login }, label: { name } });
  const labeled = (...nodes: unknown[]) => ({ labeled: { nodes } });

  it("condition 4: tells a conflict GitHub has not worked out yet from none", () => {
    assert.deepEqual(["CONFLICTING", "UNKNOWN", "MERGEABLE"].map((mergeable) => [read({ mergeable })?.conflict, read({ mergeable })?.conflictUnknown]), [[true, undefined], [undefined, true], [undefined, undefined]]);
  });
  it("condition 3: tells the bot's chusai:skip from a person's by who put it on last", () => {
    assert.match(headsQuery([a]), /labeled: timelineItems\(itemTypes: \[LABELED_EVENT\], last: \d+\)/);
    assert.equal(read({ ...on, ...labeled(by("someone", "chusai:skip", "User"), by("gasho-triage"), by("someone", "docs", "User")) })?.skip, "bot");
    assert.equal(read({ ...on, ...labeled(by("gasho-triage"), by("someone", "chusai:skip", "User")) })?.skip, "other");
    assert.equal(read({ ...on, ...labeled(by("gasho-triage", "chusai:skip", "User")) })?.skip, "other", "a person of that name");
    assert.equal(read({ ...on, ...labeled(by("gasho-triage", "docs")) })?.skip, "other", "not known who: left alone");
    assert.equal(read({ labels: { nodes: [] }, ...labeled(by("gasho-triage")) })?.skip, undefined, "taken off since");
  });
});

describe("headsQuery and parseHeads: the reviews and the conflicts (#1936)", () => {
  it("reads whether changes are requested on a sub PR, and whether it conflicts with its base", () => {
    const [a, b, c] = [pull(10), pull(11), pull(12)];
    assert.match(headsQuery([a]), /\breviewDecision\b[\s\S]*\bmergeable\b/);
    const node = (head: string, reviewDecision: string | null, mergeable: string) => ({ headRefOid: head, reviewDecision, mergeable, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: null } }] }, comments: { nodes: [] } });
    const heads = parseHeads({ r0: { p10: node(a.head, "CHANGES_REQUESTED", "CONFLICTING"), p11: node(b.head, "APPROVED", "MERGEABLE"), p12: node(c.head, null, "UNKNOWN") } }, [a, b, c]);
    assert.deepEqual(heads.get("Gasho.Daemon#10"), { checks: [], approved: undefined, chusai: false, changesRequested: true, conflict: true });
    assert.deepEqual(heads.get("Gasho.Daemon#11"), { checks: [], approved: undefined, chusai: false });
    assert.deepEqual(heads.get("Gasho.Daemon#12"), { checks: [], approved: undefined, chusai: false, conflictUnknown: true });
  });
});

describe("parseHeads: whose request for changes is left (#1962)", () => {
  const a = pull(10);
  const failed = `<!-- chusai review state=failed head=${a.head} main=${"c".repeat(40)} -->\n### Chusai: 実行が途中で落ちたので、衝突を解いていません`;
  const asks = failed.replace("state=failed", "state=needs-human");
  const by = (login: string, body = "", state = "CHANGES_REQUESTED") => ({ state, author: { login }, body });
  const read = (nodes: unknown[], reviewDecision = "CHANGES_REQUESTED") => {
    const node = { headRefOid: a.head, reviewDecision, mergeable: "MERGEABLE", latestOpinionatedReviews: { nodes }, commits: { nodes: [{ commit: { oid: a.head, statusCheckRollup: null } }] }, comments: { nodes: [] } };
    const h = parseHeads({ r0: { p10: node } }, [a]).get("Gasho.Daemon#10")!;
    return { changes: !!h.changesRequested, failed: !!h.chusaiFailed };
  };

  it("reads the latest reviews that decide, with who gave them and what they say", () => {
    assert.match(headsQuery([a]), /latestOpinionatedReviews\(first: 100, writersOnly: true\) \{ nodes \{ state author \{ login \} body \} \}/);
  });
  it("condition 1: Chusai's own failure alone is no request for changes", () => {
    assert.deepEqual(read([by("chusai-bot", failed)]), { changes: false, failed: true });
    assert.deepEqual(read([by("yu1sh", "", "APPROVED"), by("chusai-bot", failed)]), { changes: false, failed: true });
  });
  it("conditions 3 to 5: a person's, Chusai asking a person, and a person's beside Chusai's failure are", () => {
    assert.deepEqual(read([by("yu1sh")]), { changes: true, failed: false });
    assert.deepEqual(read([by("chusai-bot", asks)]), { changes: true, failed: false });
    assert.deepEqual(read([by("yu1sh"), by("chusai-bot", failed)]), { changes: true, failed: true });
  });
  it("counts one it cannot tell: a person who writes Chusai's marker, Chusai without it, or no reviews read", () => {
    assert.deepEqual(read([by("yu1sh", failed)]), { changes: true, failed: false });
    assert.deepEqual(read([by("chusai-bot", "### Chusai")]), { changes: true, failed: false });
    assert.deepEqual(read([]), { changes: true, failed: false });
  });
  it("is none once Chusai took it back", () => {
    assert.deepEqual(read([by("chusai-bot", failed, "DISMISSED")], ""), { changes: false, failed: false });
  });
});

describe("the stacked sub PRs GitHub does not link (#954)", () => {
  const bottom = pull(79, "main", { headRef: "feat/63-reapply" });
  const top = pull(80, "feat/63-reapply", { headRef: "feat/69-reapply" });
  const mentioned = (s: SubIssue, ps: OpenPull[]): SubIssue => ({ ...s, mentioned: ps });

  it("takes a mentioned pull request whose body closes the sub-issue, by #N or owner/name#N", () => {
    const s = mentioned(open(69, []), [top]);
    assert.deepEqual(stackedOf(s, new Map([["Gasho.Daemon#80", "Closes #69"]])).map((p) => p.number), [80]);
    assert.deepEqual(stackedOf(s, new Map([["Gasho.Daemon#80", "fixes: 4rtofl/Gasho.Daemon#69"]])).map((p) => p.number), [80]);
  });

  it("leaves one whose body does not close it, closes another sub-issue or another repository's, or was not read", () => {
    const s = mentioned(open(69, []), [top]);
    for (const body of ["#69 の続き", "Closes #70", "Closes 4rtofl/Gasho.Web#69", "`Closes #69`"]) assert.deepEqual(stackedOf(s, new Map([["Gasho.Daemon#80", body]])), [], body);
    assert.deepEqual(stackedOf(s, new Map()), []);
  });

  it("keeps what GitHub linked, whatever the body says", () => {
    const s = mentioned(open(63, [bottom]), [top]);
    assert.deepEqual(stackedOf(s, new Map([["Gasho.Daemon#80", ""]])).map((p) => p.number), [79]);
  });

  it("stacks the found one on the one below (Mobile#79 and #80)", () => {
    const subs = [open(63, [bottom]), mentioned(open(69, []), [top])];
    const bodies = new Map([["Gasho.Daemon#80", "Closes #69"]]);
    for (const s of subs) if (s.mentioned) s.pulls = stackedOf(s, bodies);
    const [st] = stacksOf(subs);
    assert.deepEqual(st.pulls.map((p) => p.number), [79, 80]);
    assert.equal(premergeTargets(subs, SUBMODULES, [st])[0].commit, top.head);
  });

  it("asks for the bodies of the open sub-issues that count only, each once", () => {
    const gone: SubIssue = { ...mentioned(open(2, []), [pull(12, "feat/x")]), state: "CLOSED", stateReason: "COMPLETED" };
    const subs = [mentioned(open(69, []), [top]), mentioned(open(70, []), [top]), gone];
    const ps = mentionedOf(subs);
    assert.deepEqual(ps.map((p) => p.number), [80]);
    const q = mentionedQuery(ps);
    assert.match(q, /^query StackedBodies/);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Daemon"\) \{ p80: pullRequest\(number: 80\) \{ number body \} \}/);
    assert.deepEqual([...parseMentioned({ r0: { p80: { number: 80, body: "Closes #69" } } }, ps)], [["Gasho.Daemon#80", "Closes #69"]]);
    assert.deepEqual([...parseMentioned({ r0: { p80: null } }, ps)], []);
  });

  it("a sub-issue mentioned more often than was read waits", () => {
    const s: SubIssue = { ...open(69, [pull(80)]), mentionsCut: true };
    const [r] = readinessOf([s], stacksOf([s]), new Map([["Gasho.Daemon#80", green("ci")]]), new Map([["Gasho.Daemon", ["ci"]]]));
    assert.equal(r.kind, "waiting");
    assert.match((r as { why: string }).why, /読み切れない/);
  });
});

describe("Gasho.Senju's stack before the approval (#822)", () => {
  // Gasho.Senju#6 ← #8 ← #9 ← #11 ← #12, closing Gasho.Senju#1 to #5, as for #782. The required checks are those of
  // Gasho.Senju's ruleset (29536654) on 2026-12-17.
  const senju = (number: number, base: string, headRef: string) => pull(number, base, { repo: "Gasho.Senju", headRef });
  const stack = [
    senju(6, "main", "feat/1-core-x11"),
    senju(8, "feat/1-core-x11", "feat/2-windows"),
    senju(9, "feat/2-windows", "feat/3-macos"),
    senju(11, "feat/3-macos", "feat/4-wayland"),
    senju(12, "feat/4-wayland", "feat/5-release"),
  ];
  const subs = stack.map((p, i) => open(i + 1, [p], "Gasho.Senju"));
  const required = new Map([["Gasho.Senju", ["fmt", "clippy (linux-x64)", "test (linux-x64)"]]]);
  const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));

  it("points the submodule Gasho.Senju of this repository's .gitmodules at the top of the stack", () => {
    const stacks = stacksOf(subs);
    assert.deepEqual(stacks.map((s) => [s.repo, s.problem, s.pulls.map((p) => p.number)]), [["Gasho.Senju", undefined, [6, 8, 9, 11, 12]]]);
    assert.deepEqual(premergeTargets(subs, real, stacks), [
      { path: "Gasho.Senju", repo: "Gasho.Senju", commit: stack[4].head, pr: 12, issues: [1, 2, 3, 4, 5], premerge: true },
    ]);
  });

  it("is ready once the required checks of each sub PR passed, while epic-approved still waits", () => {
    const head = (): HeadState => ({ checks: [...green(...required.get("Gasho.Senju")!).checks, { name: "epic-approved", state: "pending" }], chusai: false });
    const heads = new Map(stack.map((p) => [`Gasho.Senju#${p.number}`, head()]));
    const r = readinessOf(subs, stacksOf(subs), heads, required);
    assert.deepEqual(r.map((x) => x.kind), ["ready", "ready", "ready", "ready", "ready"]);
    assert.equal(readiness(subs, r).state, "success");
    heads.set("Gasho.Senju#9", { checks: green("fmt", "clippy (linux-x64)").checks, chusai: false });
    assert.match((readinessOf(subs, stacksOf(subs), heads, required)[2] as { why: string }).why, /Gasho\.Senju#9：必須のチェックを待つ：test \(linux-x64\)/);
  });
});
