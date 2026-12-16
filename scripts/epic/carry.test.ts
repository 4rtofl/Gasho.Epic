// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What an Epic pull request carries along (#238, #239), against small fixtures shaped like #233: no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alreadyInMain,
  candidatesAfter,
  carriedOf,
  carrySection,
  commitsQuery,
  commitsToLookUp,
  emptyCarry,
  parseCarry,
  parseCommits,
  parseEpicCommit,
  type Carry,
  type CommitInfo,
  type Range,
} from "./carry.ts";
import { prBody, type SubIssue } from "./plan.ts";

const sha = (c: string) => c.repeat(40);
const HEAD = sha("9");

/** A commit merged by a pull request that closed a sub-issue of an Epic parent, as commitsQuery's answer has it. */
const merged = (oid: string, number: number, parent?: { number: number; labels: string[]; state?: string }) => ({
  associatedPullRequests: {
    nodes: [
      {
        number,
        merged: true,
        mergeCommit: { oid },
        baseRepository: { name: "Gasho.Plugins" },
        closingIssuesReferences: {
          nodes: parent
            ? [{ number: number + 1000, repository: { name: "Gasho.Plugins" }, parent: { number: parent.number, state: parent.state ?? "OPEN", repository: { name: "Gasho.Epic", owner: { login: "4rtofl" } }, labels: { nodes: parent.labels.map((name) => ({ name })) } } }]
            : [],
        },
      },
    ],
  },
});

/** The carrier moves Gasho.Plugins from `from` to its own sub PR #280 (commit 8…), past other work merged before it. */
const range: Range = { path: "Gasho.Plugins", repo: "Gasho.Plugins", from: sha("0"), to: sha("8"), commits: [sha("1"), sha("2"), sha("3"), sha("4"), sha("8")], missing: 0 };
const own = [{ repo: "Gasho.Plugins", number: 280, commit: sha("8"), at: "2026-12-09T00:00:00Z" }];

/** commitsQuery's answer for the range: #272 (parent #223), #273 (parent #222), #274 (no Epic) and a commit pushed to main. */
function answer(p223: string[], p222: string[]) {
  return {
    r0: {
      [`c${sha("1")}`]: merged(sha("1"), 272, { number: 223, labels: p223 }),
      [`c${sha("2")}`]: merged(sha("2"), 273, { number: 222, labels: p222 }),
      [`c${sha("3")}`]: merged(sha("3"), 274),
      [`c${sha("4")}`]: { associatedPullRequests: { nodes: [] } },
    },
  };
}

/** Works the carry out as main.ts does, from the fixture: the answer of the commits query. */
function carryFrom(p223: string[], p222: string[], self = 232): Carry {
  const infos = parseCommits(answer(p223, p222), commitsToLookUp([range], own));
  return { ...emptyCarry(HEAD, "k"), ...carriedOf(infos, own, self) };
}

describe("finding what is carried", () => {
  it("looks up the commits of the range but the parent's own sub PRs, in one query with each commit once", () => {
    const look = commitsToLookUp([range], own);
    assert.deepEqual(look.map((c) => c.sha), [sha("1"), sha("2"), sha("3"), sha("4")]);
    const q = commitsQuery(look);
    assert.equal(q.match(/object\(oid:/g)?.length, 4);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Plugins"\)/);
    assert.match(q, /closingIssuesReferences[\s\S]*parent \{ number repository/);
    assert.doesNotMatch(q, /labels/, "where the other Epics stand is not read any more (#899)");
  });

  it("leaves out names and commits that are not plain, so nothing odd goes into the query", () => {
    assert.deepEqual(commitsToLookUp([{ ...range, repo: 'x") { evil }', commits: [sha("1")] }], []), []);
    assert.deepEqual(commitsToLookUp([{ ...range, commits: ["HEAD", sha("1")] }], []).map((c) => c.sha), [sha("1")]);
  });

  it("sorts each commit into another Epic's sub PR, a pull request tied to no Epic, or a commit with no pull request", () => {
    const infos = parseCommits(answer(["bump:minor"], ["bump:patch"]), commitsToLookUp([range], own));
    const { pulls, commits } = carriedOf(infos, own, 232);
    assert.deepEqual(pulls, [
      { repo: "Gasho.Plugins", number: 272, commit: sha("1"), parent: 223 },
      { repo: "Gasho.Plugins", number: 273, commit: sha("2"), parent: 222 },
      { repo: "Gasho.Plugins", number: 274, commit: sha("3"), parent: undefined },
    ]);
    assert.deepEqual(commits, [{ repo: "Gasho.Plugins", sha: sha("4") }]);
  });

  it("does not carry the commits of the parent's own open sub PRs (#897), and keeps a bare commit of another open one", () => {
    const data = {
      r0: {
        [`c${sha("5")}`]: { associatedPullRequests: { nodes: [{ number: 280, merged: false, mergeCommit: null, baseRepository: { name: "Gasho.Plugins" } }] } },
        [`c${sha("6")}`]: { associatedPullRequests: { nodes: [{ number: 281, merged: false, mergeCommit: null, baseRepository: { name: "Gasho.Plugins" } }] } },
      },
    };
    const look = [
      { repo: "Gasho.Plugins", sha: sha("5") },
      { repo: "Gasho.Plugins", sha: sha("6") },
    ];
    const infos = parseCommits(data, look);
    assert.deepEqual(infos[0], { repo: "Gasho.Plugins", sha: sha("5"), open: [280] });
    const mine = [...own, { repo: "Gasho.Plugins", number: 280, commit: sha("7"), at: "", open: true }];
    assert.deepEqual(carriedOf(infos, mine, 232), { pulls: [], commits: [{ repo: "Gasho.Plugins", sha: sha("6") }] });
  });

  it("does not count a pull request that closed a sub-issue of the parent itself", () => {
    const infos: CommitInfo[] = [{ repo: "Gasho.Plugins", sha: sha("1"), pull: { number: 272, commit: sha("1"), parent: 232 } }];
    assert.deepEqual(carriedOf(infos, own, 232).pulls, []);
  });
});

describe("the section 「一緒に出るほかの変更」", () => {
  it("lists other Epics' sub PRs by parent, and what is tied to no Epic, and waits for none of it (#899)", () => {
    const text = carrySection(carryFrom(["bump:minor"], ["bump:patch", "ui-ux"]));
    assert.match(text, /\*\*ほかの Epic の sub PR\*\*\n\n- #223：4rtofl\/Gasho\.Plugins#272\n- #222：4rtofl\/Gasho\.Plugins#273/);
    assert.match(text, /\*\*Epic につながらない PR\*\*（Epic の sub-issue を閉じていない）\n\n- 4rtofl\/Gasho\.Plugins#274\n- 4rtofl\/Gasho\.Plugins@4444444（PR を通らずに main に入ったコミット）/);
    assert.match(text, /これらを運んでも待ちません/);
    assert.doesNotMatch(text, /承認前|carry:ok|承認の要らないもの/);
  });

  it("puts what the revert guard says first (revert.ts)", () => {
    assert.match(carrySection(carryFrom([], []), "**revert を待つもの**"), /### 一緒に出るほかの変更\n\n\*\*revert を待つもの\*\*\n\nsubmodule を進めると/);
  });

  it("says when compare left commits out, and does not wait for them", () => {
    const c: Carry = { ...emptyCarry(HEAD, "k"), unchecked: [{ path: "Gasho.Web", repo: "Gasho.Web", count: 12 }] };
    assert.match(carrySection(c), /Gasho\.Web は、コミットが多く、12 個を確かめられませんでした。/);
  });

  it("says so when nothing else goes in", () => {
    assert.match(carrySection(emptyCarry(HEAD, "k")), /ほかの Epic の sub PR や、Epic につながらない PR は一緒に入りません/);
  });
});

describe("the state in the body", () => {
  it("reads back what it wrote, and nothing else", () => {
    const c = carryFrom(["bump:minor"], ["bump:patch"]);
    const body = `x\n${carrySection(c)}\ny`;
    assert.deepEqual(parseCarry(body), JSON.parse(JSON.stringify(c)));
    assert.equal(parseCarry("<!-- gasho-epic-carry {\"head\":1} -->"), undefined);
    assert.equal(parseCarry(""), undefined);
  });

  it("reads a state from before #899 past its epics (where the other Epics stood)", () => {
    const old = `<!-- gasho-epic-carry {"head":"h","key":"k","pulls":[],"commits":[],"epics":[{"parent":853,"kind":"pending"}],"unchecked":[],"earlier":[]} -->`;
    assert.deepEqual(parseCarry(old), { head: "h", key: "k", pulls: [], commits: [], unchecked: [], earlier: [] });
  });

  it("goes under 「## submodule」 and before the review's section", () => {
    const sub: SubIssue = { repo: "Gasho.Plugins", number: 5, title: "x", state: "CLOSED", stateReason: "COMPLETED", defaultBranch: "main", closer: { kind: "pull_request", number: 280, merged: true, baseRefName: "main", mergeCommit: sha("8") } };
    const change = { path: "Gasho.Plugins", repo: "Gasho.Plugins", from: sha("0"), to: sha("8"), pr: 280 };
    const body = prBody({ number: 232, title: "t" }, [sub], [change], [], undefined, "minor", { section: "## レビューの振り分け", lane: "human", active: false }, undefined, undefined, undefined, { section: "### 一緒に出るほかの変更", earlier: [] });
    assert.match(body, /## submodule[\s\S]*\| Gasho\.Plugins \|[\s\S]*### 一緒に出るほかの変更[\s\S]*## レビューの振り分け[\s\S]*## マージ/);
  });

  it("puts the revert guard's paragraph in the merge section, and nothing about carried work otherwise (#899)", () => {
    const body = prBody({ number: 232, title: "t" }, [], [], [], undefined, "patch", undefined, undefined, undefined, undefined, { section: "", wait: "WAIT FOR THE REVERTS", earlier: [] });
    assert.match(body, /## マージ[\s\S]*`bump:patch` なので、Draft が外れたあと[\s\S]*WAIT FOR THE REVERTS/);
    const none = prBody({ number: 232, title: "t" }, [], [], [], undefined, "patch", undefined, undefined, undefined, undefined, { section: "", earlier: [] });
    assert.doesNotMatch(none, /それらが承認されるまで|carry:ok|revert/);
  });
});

describe("in main first (the carried side)", () => {
  const subs: SubIssue[] = [
    { repo: "Gasho.Plugins", number: 270, title: "plugins", state: "CLOSED", stateReason: "COMPLETED", defaultBranch: "main", closer: { kind: "pull_request", number: 272, merged: true, baseRefName: "main", mergeCommit: sha("1") } },
  ];

  it("says which Epic pull request put a sub PR in main's gitlink first", () => {
    const body = prBody({ number: 223, title: "t" }, subs, [], [], undefined, "minor", undefined, undefined, undefined, undefined, { section: "", earlier: [{ repo: "Gasho.Plugins", pr: 272, by: 233 }] });
    assert.match(body, /- \[x\] 4rtofl\/Gasho\.Plugins#270：plugins（4rtofl\/Gasho\.Plugins#272 で main に入った。#233 で先に main の gitlink に入った）/);
  });

  it("knows which own sub PRs main has already: all of a submodule main points at or past, those not in from...to of one it moves", () => {
    const a = { repo: "Gasho.Plugins", number: 272, commit: sha("1"), at: "2026-12-08T00:00:00Z" };
    const b = { repo: "Gasho.Plugins", number: 275, commit: sha("5"), at: "2026-12-09T00:00:00Z" };
    const d = { repo: "Gasho.Daemon", number: 151, commit: sha("6"), at: "2026-12-08T00:00:00Z" };
    const moving: Range = { path: "Gasho.Plugins", repo: "Gasho.Plugins", from: sha("1"), to: sha("5"), commits: [sha("5")], missing: 0 };
    const got = alreadyInMain([a, b, d], [
      { repo: "Gasho.Plugins", status: "ahead", range: moving },
      { repo: "Gasho.Daemon", status: "identical" },
    ]);
    assert.deepEqual(got, [a, d]);
    assert.deepEqual(alreadyInMain([a, b], [{ repo: "Gasho.Plugins", status: "ahead", range: { ...moving, missing: 3 } }]), [], "nothing is said when compare left commits out");
    assert.deepEqual(alreadyInMain([a], [{ repo: "Gasho.Plugins", status: "diverged" }]), []);
  });

  it("reads the Epic pull request and where it moved the submodule from the commit the bot made on main", () => {
    const message = "submodule を更新する: Gasho.Daemon・Gasho.Plugins（#163） (#193)\n\n#163 の sub-issue の作業が main に入ったので、submodule をそのコミットに進める。\n\n- Gasho.Daemon: ee51b79 → 424cbf3（4rtofl/Gasho.Daemon#136）\n- Gasho.Plugins: 4b82977 → f91a051（4rtofl/Gasho.Plugins#257）\n";
    assert.deepEqual(parseEpicCommit(message, "Gasho.Plugins"), { pr: 193, to: "f91a051" });
    assert.equal(parseEpicCommit(message, "Gasho.Hub"), undefined);
    assert.equal(parseEpicCommit("Update Gasho.Plugins by hand\n\n- Gasho.Plugins: 1 → 2", "Gasho.Plugins"), undefined);
  });

  it("looks at the commits on main after the sub PR merged, oldest first", () => {
    const line = (pr: number, to: string) => `x（#1） (#${pr})\n\n- Gasho.Plugins: 0000000 → ${to}`;
    const commits = [
      { sha: "c", date: "2026-12-09T03:00:00Z", message: line(240, "ccccccc") },
      { sha: "b", date: "2026-12-09T00:05:00Z", message: line(233, "bbbbbbb") },
      { sha: "a", date: "2026-12-07T00:00:00Z", message: line(200, "aaaaaaa") },
    ];
    assert.deepEqual(candidatesAfter(commits, "Gasho.Plugins", "2026-12-08T00:00:00Z"), [
      { pr: 233, to: "bbbbbbb" },
      { pr: 240, to: "ccccccc" },
    ]);
  });
});
