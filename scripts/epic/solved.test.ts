// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHUSAI_LOGIN, TRIAGE_LOGIN, approvedHeadsComment, countedPushes, parseApprovedHeads, solvedComment, solvedOf, type Activity, type ApprovedHeads } from "./solved.ts";

const [A, B, C, D] = ["a", "b", "c", "d"].map((x) => x.repeat(40));
const NONE = "0".repeat(40);
const by = (login: string, before: string, after: string, activity_type = "push"): Activity => ({ before, after, activity_type, actor: { login } });
const chusai = (before: string, after: string, type?: string) => by(CHUSAI_LOGIN, before, after, type);

describe("countedPushes: who pushed to a sub PR's branch since the approval (#1939)", () => {
  // As GitHub lists it: the newest first
  const before = [by("yu1sh", B, A), by("yu1sh", NONE, B, "branch_creation")];

  it("condition 1: gives the commits, oldest first, when Chusai alone pushed", () => {
    assert.deepEqual(countedPushes([chusai(A, C), ...before], A, C), { commits: [C] });
    assert.deepEqual(countedPushes([chusai(C, D), chusai(A, C), ...before], A, D), { commits: [C, D] });
  });

  it("condition 7: reads past what came after the head that went into main, the branch's deletion say", () => {
    assert.deepEqual(countedPushes([by("gasho-triage[bot]", C, NONE, "branch_deletion"), chusai(A, C), ...before], A, C), { commits: [C] });
  });

  it("conditions 3 and 4: gives none when anyone else pushed, before Chusai or after", () => {
    for (const list of [[by("yu1sh", A, C)], [chusai(D, C), by("yu1sh", A, D)], [by("yu1sh", D, C), chusai(A, D)], [by("gasho-triage", A, C)], [by("gasho-epic[bot]", A, C)], [by("chusai", A, C)]]) {
      const r = countedPushes([...list, ...before], A, C);
      assert.ok("why" in r, JSON.stringify(list));
    }
    assert.ok("why" in countedPushes([{ ...chusai(A, C), actor: null }, ...before], A, C), "nobody known");
  });

  it("condition 6: counts the sub PR bot's pushes too, which take main in, alone or with Chusai's, and says which they are (#2241)", () => {
    const bot = (from: string, to: string, type?: string) => by(TRIAGE_LOGIN, from, to, type);
    assert.equal(TRIAGE_LOGIN, "gasho-triage[bot]");
    assert.deepEqual(countedPushes([bot(A, C), ...before], A, C), { commits: [C], merges: [C] });
    assert.deepEqual(countedPushes([chusai(C, D), bot(A, C), ...before], A, D), { commits: [C, D], merges: [C] });
    assert.ok("why" in countedPushes([by("yu1sh", C, D), bot(A, C), ...before], A, D), "a person's push in between still does not");
    assert.ok("why" in countedPushes([bot(A, C, "force_push"), ...before], A, C));
  });

  it("gives none for what is not a push onto the approved commit: a force push, a merge of a pull request, a branch made again", () => {
    for (const type of ["force_push", "pr_merge", "branch_creation"]) assert.ok("why" in countedPushes([chusai(A, C, type), ...before], A, C), type);
  });

  it("gives none when the pushes do not join the two commits: too far back, not listed yet, or nothing pushed", () => {
    assert.ok("why" in countedPushes([chusai(D, C)], A, C), "the approved commit is not reached");
    assert.ok("why" in countedPushes([chusai(D, C), chusai(A, B), ...before], A, C), "a push is missing in between");
    assert.ok("why" in countedPushes(before, A, C), "the head is not there");
    assert.ok("why" in countedPushes([], A, C));
    assert.ok("why" in countedPushes(before, A, A), "no push since: something else changed the diff");
  });
});

const heads: ApprovedHeads = {
  key: "k",
  pulls: [
    { repo: "Gasho.Hub", number: 6, ref: "feat/<6>", head: A, key: "k6" },
    { repo: "Gasho.Hub", number: 7, ref: "", head: B, key: "k7" },
  ],
};

describe("the heads of the sub PRs when the approval was counted (#1939)", () => {
  it("round-trips in the body, and reads nothing from what is not the bot's", () => {
    const text = approvedHeadsComment(heads);
    assert.doesNotMatch(text.slice(4, -3), /[<>]/);
    assert.deepEqual(parseApprovedHeads(`x\n${text}\ny`), heads);
    const solved = { ...heads, pulls: [{ ...heads.pulls[0], solved: { head: C, commits: [D, C] } }, heads.pulls[1]] };
    assert.deepEqual(parseApprovedHeads(approvedHeadsComment(solved)), solved);
    const taken = { ...heads, pulls: [{ ...heads.pulls[0], solved: { head: C, commits: [D, C], merges: [D] } }, heads.pulls[1]] };
    assert.deepEqual(parseApprovedHeads(approvedHeadsComment(taken)), taken);
    for (const body of [null, "", "<!-- gasho-epic-approved-heads {bad} -->", '<!-- gasho-epic-approved-heads {"key":1,"pulls":[]} -->', '<!-- gasho-epic-approved-heads {"key":"k","pulls":[{"repo":"x"}]} -->']) {
      assert.equal(parseApprovedHeads(body), undefined, String(body));
    }
  });
});

describe("solvedOf: the sub PRs whose diffs differ from the approved ones (#1939)", () => {
  const now = (o: Partial<{ head: string; key: string }> = {}) => [
    { repo: "Gasho.Hub", number: 6, head: C, key: "other", ...o },
    { repo: "Gasho.Hub", number: 7, head: B, key: "k7" },
  ];

  it("reads the pushes of the changed ones only, and keeps the commits", async () => {
    const read: string[] = [];
    const r = await solvedOf(heads, now(), async (p, to) => (read.push(`${p.number} ${p.ref} ${p.head} ${to}`), { commits: [C] }));
    assert.deepEqual(read, [`6 feat/<6> ${A} ${C}`]);
    assert.deepEqual(r, { ...heads, pulls: [{ ...heads.pulls[0], solved: { head: C, commits: [C] } }, heads.pulls[1]] });
    // The same head again: known from the body
    const never = async (): Promise<never> => assert.fail("read again");
    assert.deepEqual(await solvedOf(r!, now(), never), r);
  });

  it("gives none when the pushes are not Chusai's, or the sub PRs are not the same ones", async () => {
    assert.equal(await solvedOf(heads, now(), async () => ({ why: "yu1sh" })), undefined);
    const yes = async () => ({ commits: [C] });
    assert.equal(await solvedOf(heads, now().slice(0, 1), yes), undefined, "one went");
    assert.equal(await solvedOf(heads, [...now(), { repo: "Gasho.Web", number: 1, head: D, key: "x" }], yes), undefined, "one came");
    assert.equal(await solvedOf(heads, [now()[0], { repo: "Gasho.Web", number: 7, head: B, key: "k7" }], yes), undefined, "another one");
  });
});

describe("solvedComment (#1939)", () => {
  it("condition 8: lists the sub PRs Chusai solved and the commits, with links, and none when there is none", () => {
    assert.equal(solvedComment(heads), undefined);
    const text = solvedComment({ ...heads, pulls: [{ ...heads.pulls[0], solved: { head: D, commits: [C, D] } }, heads.pulls[1]] })!;
    assert.match(text, /^<!-- gasho-epic-chusai -->\n/);
    const link = (sha: string) => `[\`${sha.slice(0, 7)}\`](https://github.com/4rtofl/Gasho.Hub/commit/${sha})`;
    assert.ok(text.includes(`- 4rtofl/Gasho.Hub#6：${link(C)}・${link(D)}（Approve のときの先頭は ${link(A)}）`), text);
    assert.doesNotMatch(text, /Gasho\.Hub#7/);
  });
  it("condition 6: says which of the commits are the sub PR bot taking main in (#2241)", () => {
    const text = solvedComment({ ...heads, pulls: [{ ...heads.pulls[0], solved: { head: D, commits: [C, D], merges: [C] } }, heads.pulls[1]] })!;
    assert.match(text, /^<!-- gasho-epic-chusai -->\n/);
    assert.match(text, /commit\/c{40}\)（bot が main を取り込んだ）・\[`d{7}`\]/);
    assert.match(text, /Chusai と、.*bot だけ/);
  });
});
