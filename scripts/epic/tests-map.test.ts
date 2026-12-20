// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Acceptance, SubIssue } from "./plan.ts";
import {
  MAX_SECTION,
  TESTS_FILE,
  TESTS_HEADING,
  conditionsOf,
  issuesOf,
  mapOfBody,
  merged,
  missingOf,
  parseTests,
  parseTestsState,
  problemsOf,
  testsComment,
  testsGate,
  testsQuery,
  testsSection,
  toRead,
  type TestsPull,
  type TestsState,
} from "./tests-map.ts";

const RULE = "2026-12-20T00:00:00Z";
const AFTER = "2026-12-21T00:00:00Z";
const BEFORE = "2026-12-19T00:00:00Z";

const ISSUE = "## やること\n\n- a\n\n## 完了の条件\n\n1. 〜すると、〜になる\n2. 〜すると、〜が見える\n\n## 対象外\n\n- b\n";
const MAPPED = [
  "直した。",
  "",
  TESTS_HEADING,
  "",
  "1. 〜すると、〜になる",
  "   試験：`scripts/epic/x.test.ts` の `does it`",
  "2. 〜すると、〜が見える",
  "   試験にしない：見た目の変化のため。確かめ方：スクリーンショット",
  "",
  "🤖 Generated",
].join("\n");

const data = (_repo: string, pulls: Record<number, { body: string | null; createdAt?: string; title?: string } | null>, issues: Record<number, string | null | undefined>) => ({
  r0: {
    ...Object.fromEntries(Object.entries(pulls).map(([n, p]) => [`p${n}`, p && { number: Number(n), title: p.title ?? `sub ${n}`, createdAt: p.createdAt ?? AFTER, body: p.body }])),
    ...Object.fromEntries(Object.entries(issues).map(([n, b]) => [`i${n}`, b === undefined ? null : { number: Number(n), body: b }])),
  },
});

const read = (body: string | null, issue: string | null | undefined = ISSUE, createdAt = AFTER) =>
  parseTests(data("Gasho.Hub", { 6: { body, createdAt } }, { 5: issue }), [{ repo: "Gasho.Hub", number: 6, issues: [5] }], RULE)[0]!;

const state = (pulls: TestsPull[], head = "h".repeat(40), key = "k1"): TestsState => ({ head, key, pulls });
const ok: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（1 件）" };
const pending: Acceptance = { state: "pending", description: "review:ui-ux：Approve を待つ" };

describe("conditionsOf", () => {
  it("counts the conditions of a sub-issue, numbered or with -", () => {
    assert.equal(conditionsOf(ISSUE), 2);
    assert.equal(conditionsOf("## 完了の条件\n\n- a\n- b\n- c\n"), 3);
    assert.equal(conditionsOf("## 完了の条件\n\n* a\n+ b\n- [ ] c\n1) d\n"), 4);
  });

  it("counts the items at the top only, and not those in code or comments", () => {
    assert.equal(conditionsOf("## 完了の条件\n\n1. a\n   - 細かいこと\n   1. もっと細かい\n2. b\n"), 2);
    assert.equal(conditionsOf("## 完了の条件\n\n1. a\n\n```\n2. コードの中\n```\n<!--\n3. コメントの中\n-->\n"), 1);
  });

  it("ends the section at the next heading of its level or above, and has none without the heading", () => {
    assert.equal(conditionsOf("## 完了の条件\n\n- a\n\n### 画面\n\n- b\n\n## 対象外\n\n- c\n"), 2);
    assert.equal(conditionsOf("## やること\n\n- a\n"), undefined);
    assert.equal(conditionsOf("```\n## 完了の条件\n- a\n```\n"), undefined);
    assert.equal(conditionsOf(null), undefined);
  });
});

describe("mapOfBody", () => {
  it("reads each numbered item with its 試験： or 試験にしない： line", () => {
    const m = mapOfBody(MAPPED);
    assert.equal(m.found, true);
    assert.deepEqual(m.items, [
      { cond: "〜すると、〜になる", test: "`scripts/epic/x.test.ts` の `does it`" },
      { cond: "〜すると、〜が見える", skip: "見た目の変化のため。確かめ方：スクリーンショット" },
    ]);
  });

  it("lets through list marks, emphasis and a half-width colon on the line", () => {
    const m = mapOfBody(`${TESTS_HEADING}\n\n1. a\n   - **試験**: \`t\`\n2. b\n   > 試験にしない: わけ\n`);
    assert.deepEqual(m.items.map((i) => [i.test, i.skip]), [["`t`", undefined], [undefined, "わけ"]]);
  });

  it("finds no section in code or comments, and no line in code", () => {
    assert.equal(mapOfBody(`\`\`\`\n${TESTS_HEADING}\n1. a\n   試験：t\n\`\`\``).found, false);
    assert.equal(mapOfBody(`<!-- ${TESTS_HEADING}\n1. a\n   試験：t -->`).found, false);
    assert.equal(mapOfBody("本文だけ").found, false);
    assert.equal(mapOfBody(null).found, false);
    const m = mapOfBody(`${TESTS_HEADING}\n\n1. a\n   \`試験：t\`\n2. b\n   \`\`\`\n   試験：u\n   \`\`\`\n3. c\n   試験：\n`);
    assert.deepEqual(m.items.map((i) => [i.test, i.skip]), [[undefined, undefined], [undefined, undefined], [undefined, undefined]], "an empty line is none either");
  });
});

describe("parseTests", () => {
  it("compares the items with the sub-issue's conditions", () => {
    const p = read(MAPPED);
    assert.deepEqual([p.found, p.count, p.conditions, p.lacking, p.before], [true, 2, 2, [], false]);
    assert.deepEqual(problemsOf(p), []);
  });

  it("adds up the conditions of every sub-issue the sub PR closes", () => {
    const [p] = parseTests(data("Gasho.Hub", { 6: { body: MAPPED } }, { 5: "## 完了の条件\n\n- a\n", 7: "## 完了の条件\n\n- b\n" }), [{ repo: "Gasho.Hub", number: 6, issues: [5, 7] }], RULE);
    assert.equal(p!.conditions, 2);
    assert.deepEqual(problemsOf(p!), []);
  });

  // #1107 condition 9
  it("does not count a sub PR opened before the rule came into main, with no section", () => {
    const p = read("本文だけ", ISSUE, BEFORE);
    assert.equal(p.before, true);
    assert.deepEqual(missingOf(state([p])), []);
    assert.deepEqual(testsGate(ok, ok, state([p])), ok);
    assert.equal(read("本文だけ", ISSUE, RULE).before, false, "one opened just when it came in counts");
  });

  it("one it could not find has no section; a sub-issue it could not read is a problem", () => {
    const [p] = parseTests({ r0: {} }, [{ repo: "Gasho.Hub", number: 6, issues: [5] }], RULE);
    assert.equal(p!.found, false);
    assert.equal(p!.before, false);
    const [q] = parseTests(data("Gasho.Hub", { 6: { body: MAPPED } }, { 5: undefined }), [{ repo: "Gasho.Hub", number: 6, issues: [5] }], RULE) as [TestsPull];
    assert.equal(q.conditions, null);
    assert.match(problemsOf(q).join("\n"), /sub-issue（4rtofl\/Gasho\.Hub#5）を読めなかった/);
  });
});

describe("testsQuery", () => {
  it("asks for each sub PR's title, opening time and body, and each sub-issue's body, in one request", () => {
    const q = testsQuery([{ repo: "Gasho.Hub", number: 6, issues: [5] }, { repo: "Gasho.Web", number: 8, issues: [7, 9] }]);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Hub"\) \{\s+p6: pullRequest\(number: 6\) \{ number title createdAt body \}\s+i5: issue\(number: 5\) \{ number body \}/);
    assert.match(q, /r1: repository\(owner: "4rtofl", name: "Gasho\.Web"\) \{\s+p8: pullRequest\(number: 8\) \{ number title createdAt body \}\s+i7: issue\(number: 7\) \{ number body \}\s+i9: issue/);
    // not the screenshots' query (main.test.ts tells them apart)
    assert.doesNotMatch(q, /number title body/);
  });
});

describe("issuesOf", () => {
  const sub = (number: number, extra: Partial<SubIssue>): SubIssue => ({ repo: "Gasho.Hub", number, title: "t", state: "CLOSED", stateReason: "COMPLETED", defaultBranch: "main", ...extra }) as SubIssue;
  it("finds the sub-issues a sub PR closed on main, or closes as an open sub PR", () => {
    const done = sub(5, { closer: { kind: "pull_request", number: 6, merged: true, baseRefName: "main", mergeCommit: "1".repeat(40), mergedAt: AFTER } });
    const open = sub(7, { state: "OPEN", stateReason: null, pulls: [{ repo: "Gasho.Hub", number: 8, draft: false, head: "2".repeat(40), headRef: "feat/7", base: "main" }] });
    const other = sub(9, { repo: "Gasho.Web", closer: { kind: "pull_request", number: 6, merged: true, baseRefName: "main", mergeCommit: "3".repeat(40), mergedAt: AFTER } });
    assert.deepEqual(issuesOf([done, open, other], { repo: "Gasho.Hub", number: 6 }), [5]);
    assert.deepEqual(issuesOf([done, open, other], { repo: "Gasho.Hub", number: 8 }), [7]);
    assert.deepEqual(issuesOf([done, open, other], { repo: "Gasho.Web", number: 6 }), [9]);
  });
});

describe("testsGate and testsSection", () => {
  // #1107 condition 4
  it("stops epic-acceptance for a sub PR with no section, and says so in the body", () => {
    const s = state([read("本文だけ")]);
    assert.deepEqual(testsGate(ok, ok, s), { state: "failure", description: "完了の条件と試験の足りない sub PR がある：Gasho.Hub#6" });
    const text = testsSection(s);
    assert.match(text, /^## 完了の条件と試験\n/);
    assert.match(text, /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n\*\*`## 完了の条件と試験` の節がありません。\*\*/);
  });

  // #1107 condition 5
  it("stops epic-acceptance for a sub PR whose items do not match the sub-issue's conditions, and shows both numbers", () => {
    const one = `${TESTS_HEADING}\n\n1. 〜すると、〜になる\n   試験：\`t\`\n`;
    const p = read(one);
    assert.deepEqual([p.count, p.conditions], [1, 2]);
    assert.equal(testsGate(ok, ok, state([p])).state, "failure");
    assert.match(testsSection(state([p])), /\*\*項目の数が合いません。\*\* この sub PR の項目：1、閉じる sub-issue（4rtofl\/Gasho\.Hub#5）の完了の条件：2/);
  });

  // #1107 condition 6
  it("stops epic-acceptance for a sub PR with an item with neither line, and names the item", () => {
    const body = `${TESTS_HEADING}\n\n1. a\n   試験：\`t\`\n2. b\n3. c\n   メモだけ\n`;
    const p = read(body, "## 完了の条件\n\n1. a\n2. b\n3. c\n");
    assert.deepEqual(p.lacking, [2, 3]);
    assert.equal(testsGate(ok, ok, state([p])).state, "failure");
    assert.match(testsSection(state([p])), /\*\*`試験：` も `試験にしない：` も無い項目があります：2・3\*\*/);
  });

  // #1107 condition 7
  it("lets go once the sub PR's body is fixed, and leaves the other conditions as they were", () => {
    const before = state([read("本文だけ")]);
    const head = before.head;
    const { read: again } = toRead(parseTestsState(testsSection(before)), head, before.key, [{ repo: "Gasho.Hub", number: 6, issues: [5] }]);
    assert.deepEqual(again.map((p) => p.number), [6], "read again with the same head while it lacks");
    const fixed = state([read(MAPPED)]);
    for (const a of [ok, pending, { state: "failure", description: "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.Hub#6" } as Acceptance]) assert.deepEqual(testsGate(ok, a, fixed), a);
    // and the failure of the others stays as it is while it lacks
    const shots: Acceptance = { state: "failure", description: "スクリーンショットも「画面の変更：なし」も無い sub PR がある：Gasho.Hub#6" };
    assert.deepEqual(testsGate(ok, shots, before), shots);
    // not before every sub-issue is in
    const notYet: Acceptance = { state: "pending", description: "main に入っていない sub-issue がある" };
    assert.deepEqual(testsGate(notYet, notYet, before), notYet);
  });

  // #1107 condition 8
  it("lists each sub PR's conditions and tests once all have them", () => {
    const s = state([read(MAPPED)]);
    const text = testsSection(s);
    assert.match(
      text,
      /### 4rtofl\/Gasho\.Hub#6：sub 6\n\n1\. 〜すると、〜になる\n   試験：`scripts\/epic\/x\.test\.ts` の `does it`\n2\. 〜すると、〜が見える\n   試験にしない：見た目の変化のため。確かめ方：スクリーンショット\n/,
    );
    assert.deepEqual(parseTestsState(text), s, "what it shows is kept in the body");
  });

  // #1107 condition 9
  it("names the sub PRs opened before the rule, and has a line when there is none to count", () => {
    const text = testsSection(state([read("本文だけ", ISSUE, BEFORE)]));
    assert.match(text, /数える sub PR は、まだありません。/);
    assert.match(text, /この決まりが main に入る前に開いたので、数えない sub PR：4rtofl\/Gasho\.Hub#6/);
  });

  it("makes the text from the sub PRs safe: no HTML, no comment that ends the state, no mentions", () => {
    const body = `${TESTS_HEADING}\n\n1. <b>a</b> -->@someone\n   試験：<!-- x --> \`<T>\`\n2. b\n   試験：t\n`;
    const text = testsSection(state([read(body)]));
    assert.doesNotMatch(text.split("<!-- gasho-epic-tests")[0]!, /<b>|-->|<!--|@someone/);
    assert.ok(parseTestsState(text));
  });

  it("keeps the section short: past MAX_SECTION, the items are left in the sub PRs' bodies", () => {
    const many = (n: number) => `${TESTS_HEADING}\n\n${Array.from({ length: n }, (_, i) => `${i + 1}. ${"条件".repeat(60)}\n   試験：${"t".repeat(150)}`).join("\n")}\n`;
    const issue = (n: number) => `## 完了の条件\n\n${Array.from({ length: n }, (_, i) => `${i + 1}. c`).join("\n")}\n`;
    const pulls = Array.from({ length: 9 }, (_, k) => ({ ...read(many(30), issue(30)), number: 10 + k }));
    const text = testsSection(state(pulls));
    assert.ok(text.length < 2.5 * MAX_SECTION, `${text.length}`);
    assert.match(text, /項目が多いので、ここには出しません。4rtofl\/Gasho\.Hub#18 の本文で見てください。/);
    assert.deepEqual(missingOf(parseTestsState(text)!), [], "what was cut still passes");
  });
});

describe("toRead and merged", () => {
  const pulls = [{ repo: "Gasho.Hub", number: 6, issues: [5] }, { repo: "Gasho.Hub", number: 8, issues: [7] }];
  const good = { ...read(MAPPED), number: 6 };
  const bad = { ...read("本文だけ"), number: 8 };
  const prev = state([good, bad]);

  it("reads every sub PR when the head or the sub PRs change", () => {
    assert.deepEqual(toRead(undefined, prev.head, prev.key, pulls).read, pulls);
    assert.deepEqual(toRead(prev, "x".repeat(40), prev.key, pulls).read, pulls);
    assert.deepEqual(toRead(prev, prev.head, "k2", pulls).read, pulls);
  });

  it("with the same head, reads again only those that lack something, and keeps the rest", () => {
    const { read: again, kept } = toRead(prev, prev.head, prev.key, pulls);
    assert.deepEqual(again.map((p) => p.number), [8]);
    assert.deepEqual(kept.map((p) => p.number), [6]);
    assert.deepEqual(merged(pulls, [{ ...bad, found: true }], kept).map((p) => [p.number, p.found]), [[6, true], [8, true]]);
  });

  it("does not read again one opened before the rule", () => {
    const old = { ...read("本文だけ", ISSUE, BEFORE), number: 8 };
    assert.deepEqual(toRead(state([good, old]), prev.head, prev.key, pulls).read, []);
  });

  it("reads back what it wrote, and nothing from a broken comment", () => {
    assert.deepEqual(parseTestsState(testsComment(prev)), prev);
    assert.equal(parseTestsState("<!-- gasho-epic-tests {nope} -->"), undefined);
    assert.equal(parseTestsState(null), undefined);
  });
});

it("the rule's file is this one", () => {
  assert.equal(TESTS_FILE, "scripts/epic/tests-map.ts");
});
