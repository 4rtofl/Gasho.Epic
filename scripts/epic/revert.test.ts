// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The guard for the sub PRs reverted out of main (#899), against small fixtures shaped like #640: no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Range } from "./carry.ts";
import { REVERTS_QUERY, RevertReadError, parseReverted, parseReverts, revertGate, revertLines, revertSection, revertWaitText, revertWaits, revertedQuery, type Contains, type Reverted, type RevertWait } from "./revert.ts";

const sha = (c: string) => c.repeat(40);
const DONE = { state: "success" as const, description: "sub-issue がすべてそろった" };

/** A pull request that closed a sub-issue, as REVERTS_QUERY's answer has it. */
const closer = (o: { number: number; repo?: string; body: string; merged?: boolean; base?: string; commit?: string }) => ({
  __typename: "PullRequest",
  number: o.number,
  body: o.body,
  merged: o.merged ?? true,
  baseRefName: o.base ?? "main",
  mergeCommit: o.commit === undefined ? { oid: sha("e") } : { oid: o.commit },
  repository: { name: o.repo ?? "Gasho.Daemon" },
});

/** A sub-issue of #894 as REVERTS_QUERY's answer has it: open, or closed by the closers (oldest first). */
const subIssue = (repo: string, number: number, closers?: unknown[]) => ({
  number,
  state: closers ? "CLOSED" : "OPEN",
  stateReason: closers ? "COMPLETED" : null,
  repository: { name: repo },
  timelineItems: { nodes: (closers ?? []).map((c) => ({ closer: c })) },
});

/** #894's sub-issues: the six reverts open, but those given. */
function answerOf(closed: Record<string, unknown[]> = {}, drop?: string) {
  const six = [
    ["Gasho.Daemon", 285],
    ["Gasho.Hub", 281],
    ["Gasho.Web", 307],
    ["Gasho.GPUI", 478],
    ["Gasho.Mobile", 76],
    ["Gasho.Plugins", 361],
  ] as const;
  const nodes = [
    subIssue("Gasho.Epic", 896, [closer({ number: 900, repo: "Gasho.Epic", body: "x" })]),
    subIssue("Gasho.Daemon", 275, [closer({ number: 276, body: "epic-approved を必須に" })]),
    ...six.filter(([r, n]) => `${r}#${n}` !== drop).map(([r, n]) => subIssue(r, n, closed[`${r}#${n}`])),
  ];
  return { repository: { issue: { subIssues: { nodes } } } };
}

/** #640's Gasho.Daemon: from e7b5c4d to Gasho.Daemon#272 (8…), past #270 (2…) and #269 (1…), before the revert #286 (9…). */
const daemon: Range = { path: "Gasho.Daemon", repo: "Gasho.Daemon", from: sha("0"), to: sha("8"), commits: [sha("3"), sha("2"), sha("1"), sha("8")], missing: 0 };
const reverted: Reverted[] = [
  { repo: "Gasho.Daemon", number: 269, commit: sha("1"), by: 286, byCommit: sha("9") },
  { repo: "Gasho.Daemon", number: 270, commit: sha("2"), by: 286, byCommit: sha("9") },
];
const none: Contains = async () => assert.fail("no compare for a range listed whole");

describe("finding the reverts", () => {
  it("reads #894's sub-issues and the pull requests that closed them in one query, with no search (#899)", () => {
    assert.match(REVERTS_QUERY, /repository\(owner: "4rtofl", name: "Gasho\.Epic"\) \{\s*issue\(number: 894\) \{\s*subIssues\(first: 100\)/);
    assert.match(REVERTS_QUERY, /closer \{[\s\S]*\.\.\. on PullRequest \{ number merged baseRefName body mergeCommit \{ oid \} repository \{ name \} \}/);
    assert.doesNotMatch(REVERTS_QUERY, /search\(/);
  });

  it("reads one line a pull request, in its own repository only, each once", () => {
    const body = "Closes #285\n\n承認前のまま…\n\nReverts 4rtofl/Gasho.Daemon#269\r\nReverts 4rtofl/Gasho.Daemon#270\n\n| #269 | `a8447eb` |\nReverts 4rtofl/Gasho.Hub#264\nReverts other/Gasho.Daemon#1\nReverts 4rtofl/Gasho.Daemon#269\nsee Reverts 4rtofl/Gasho.Daemon#2 in a sentence";
    assert.deepEqual(revertLines(body, "Gasho.Daemon"), [269, 270]);
    assert.deepEqual(revertLines(null, "Gasho.Daemon"), []);
  });

  it("takes the merged pull requests into main that closed the six sub-issues and revert any; an open one has none yet", () => {
    const data = answerOf({
      "Gasho.Daemon#285": [
        closer({ number: 1, body: "Reverts 4rtofl/Gasho.Daemon#2", merged: false }),
        closer({ number: 3, body: "Reverts 4rtofl/Gasho.Daemon#2", base: "dev" }),
        closer({ number: 286, body: "Reverts 4rtofl/Gasho.Daemon#269\nReverts 4rtofl/Gasho.Daemon#270", commit: sha("9") }),
      ],
      "Gasho.Mobile#76": [{ __typename: "Commit", associatedPullRequests: { nodes: [closer({ number: 77, repo: "Gasho.Mobile", body: "Reverts 4rtofl/Gasho.Mobile#70\nReverts 4rtofl/Gasho.Mobile#65", commit: sha("7") })] } }],
    });
    assert.deepEqual(parseReverts(data), [
      { repo: "Gasho.Daemon", number: 286, commit: sha("9"), reverts: [269, 270] },
      { repo: "Gasho.Mobile", number: 77, commit: sha("7"), reverts: [70, 65] },
    ]);
    assert.deepEqual(parseReverts(answerOf()), [], "none closed yet: nothing is reverted on main");
  });

  it("fails closed when the answer cannot tell (#899)", () => {
    assert.throws(() => parseReverts(undefined), RevertReadError);
    assert.throws(() => parseReverts({ repository: { issue: null } }), RevertReadError);
    assert.throws(() => parseReverts(answerOf({}, "Gasho.Hub#281")), /4rtofl\/Gasho\.Hub#281 が無い/);
    // closed, with no merged revert into main of its own repository
    for (const c of [closer({ number: 283, repo: "Gasho.Hub", body: "no line" }), closer({ number: 283, repo: "Gasho.Hub", body: "Reverts 4rtofl/Gasho.Hub#264", merged: false }), closer({ number: 283, repo: "Gasho.Web", body: "Reverts 4rtofl/Gasho.Web#1" })]) {
      assert.throws(() => parseReverts(answerOf({ "Gasho.Hub#281": [c] })), /4rtofl\/Gasho\.Hub#281 は閉じているが/);
    }
    assert.throws(() => parseReverts(answerOf({ "Gasho.Hub#281": [] })), RevertReadError, "closed by hand");
  });

  it("reads the merge commits of what they revert in one query, a repository and a pull request once", () => {
    const reverts = [
      { repo: "Gasho.Daemon", number: 286, commit: sha("9"), reverts: [269, 270] },
      { repo: "Gasho.Mobile", number: 77, commit: sha("7"), reverts: [70] },
      { repo: "Gasho.Daemon", number: 290, commit: sha("a"), reverts: [270] },
    ];
    const q = revertedQuery(reverts);
    assert.equal(q.match(/repository\(/g)?.length, 2);
    assert.equal(q.match(/p270: pullRequest/g)?.length, 1);
    assert.match(q, /r1: repository\(owner: "4rtofl", name: "Gasho\.Mobile"\) \{\s*p70: pullRequest\(number: 70\) \{ merged mergeCommit \{ oid \} \}/);
    const data = { r0: { p269: { merged: true, mergeCommit: { oid: sha("1") } }, p270: { merged: true, mergeCommit: { oid: sha("2") } } }, r1: { p70: { merged: true, mergeCommit: { oid: sha("3") } } } };
    assert.deepEqual(parseReverted(data, reverts), [reverted[0], reverted[1], { repo: "Gasho.Mobile", number: 70, commit: sha("3"), by: 77, byCommit: sha("7") }, { ...reverted[1], by: 290, byCommit: sha("a") }], "each revert of a pull request");
    // a reverted pull request not read, or not merged, fails closed
    assert.throws(() => parseReverted({ ...data, r1: { p70: null } }, reverts), /4rtofl\/Gasho\.Mobile#77 が revert する #70/);
    assert.throws(() => parseReverted({ ...data, r1: { p70: { merged: false, mergeCommit: null } } }, reverts), RevertReadError);
    assert.throws(() => parseReverted(undefined, reverts), RevertReadError);
  });
});

describe("revertWaits", () => {
  it("waits for a reverted sub PR in the range whose revert is after it (#640)", async () => {
    const waits = await revertWaits([daemon], reverted, none);
    assert.deepEqual(waits, [
      { path: "Gasho.Daemon", repo: "Gasho.Daemon", number: 269, by: 286, to: sha("8") },
      { path: "Gasho.Daemon", repo: "Gasho.Daemon", number: 270, by: 286, to: sha("8") },
    ]);
  });

  it("does not wait when the revert is in the range too, nor for a sub PR main's gitlink has already, nor another repository's", async () => {
    assert.deepEqual(await revertWaits([{ ...daemon, commits: [...daemon.commits, sha("9")] }], reverted, none), []);
    assert.deepEqual(await revertWaits([{ ...daemon, commits: [sha("8")] }], reverted, none), []);
    assert.deepEqual(await revertWaits([{ ...daemon, repo: "Gasho.Hub", path: "Gasho.Hub" }], reverted, none), []);
  });

  it("does not wait for a sub PR reverted twice when either revert is in the range", async () => {
    const twice = [...reverted, { ...reverted[1], by: 290, byCommit: sha("a") }];
    assert.deepEqual((await revertWaits([{ ...daemon, commits: [...daemon.commits, sha("a")] }], twice, none)).map((w) => w.number), [269]);
  });

  it("asks compare for a range whose compare left commits out", async () => {
    const asked: string[] = [];
    // to has #269 and #270 but not the revert; from has #269 already
    const has: Record<string, string[]> = { [sha("8")]: [sha("1"), sha("2")], [sha("0")]: [sha("1")] };
    const contains: Contains = async (repo, ancestor, commit) => {
      asked.push(`${repo} ${ancestor.slice(0, 1)} ${commit.slice(0, 1)}`);
      return (has[ancestor] ?? []).includes(commit);
    };
    const waits = await revertWaits([{ ...daemon, commits: [sha("8")], missing: 300 }], reverted, contains);
    assert.deepEqual(waits.map((w) => w.number), [270]);
    assert.ok(asked.includes("Gasho.Daemon 8 9"), asked.join("\n"));
  });
});

describe("what it says", () => {
  const waits: RevertWait[] = [
    { path: "Gasho.Daemon", repo: "Gasho.Daemon", number: 270, by: 286, to: sha("8") },
    { path: "Gasho.Daemon", repo: "Gasho.Daemon", number: 269, by: 286, to: sha("8") },
    { path: "Gasho.Hub", repo: "Gasho.Hub", number: 264, by: 281, to: sha("7") },
  ];

  it("names the sub PRs whose reverts it waits for, a repository once", () => {
    assert.equal(revertWaitText(waits), "4rtofl/Gasho.Daemon#270・#269・4rtofl/Gasho.Hub#264 の revert を待つ（revert 前の中身を運ぶ）");
  });

  it("keeps the pull request pending, approved or not, and adds to a pending one", () => {
    const text = revertWaitText(waits.slice(0, 1));
    assert.deepEqual(revertGate(DONE, { state: "success", description: "承認済み" }, waits.slice(0, 1)), { state: "pending", description: text });
    assert.deepEqual(revertGate(DONE, { state: "pending", description: "承認待ち" }, waits.slice(0, 1)), { state: "pending", description: `承認待ち。${text}` });
  });

  it("leaves a failure, a pull request whose sub-issues are not all done, and one that waits for nothing as they are", () => {
    const failure = { state: "failure" as const, description: "x" };
    const open = { state: "pending" as const, description: "1 つの sub-issue が残っている" };
    assert.deepEqual(revertGate(DONE, failure, waits), failure);
    assert.deepEqual(revertGate(open, open, waits), open);
    assert.deepEqual(revertGate(DONE, DONE, []), DONE);
  });

  it("lists each sub PR at the head of 「一緒に出るほかの変更」, and nothing when it waits for none", () => {
    const text = revertSection(waits.slice(0, 1))!;
    assert.match(text, /^\*\*revert を待つもの\*\*（承認前のまま main に入り、revert した sub PR。#894）\n\n- 4rtofl\/Gasho\.Daemon#270：4rtofl\/Gasho\.Daemon#286 で revert した。Gasho\.Daemon の行き先 `8888888` はその revert より前なので、revert した中身を、revert なしで運びます$/);
    assert.equal(revertSection([]), undefined);
  });
});
