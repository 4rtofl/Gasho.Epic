import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verdictOf } from "./lane.ts";
import { DIFF_BUDGET, buildUserMessage, followupIssue, quiet, reviewBody, skippedBody, validateResult, type ReviewInput } from "./review-plan.ts";

const checks = (result = "ok") => ["completion", "scope", "tests", "protocol"].map((criterion) => ({ criterion, result, notes: "n" }));
const meta = { key: "k1", head: "h".repeat(40), active: true };

describe("validateResult", () => {
  it("keeps an approval that answered all four with no problem", () => {
    const r = validateResult({ verdict: "approve", summary: "s", checks: checks(), followups: [{ title: "x", body: "y" }] });
    assert.equal(r.verdict, "approve");
    assert.deepEqual(r.followups, []);
  });

  it("turns an approval with a problem, or with a criterion unanswered, into a person", () => {
    assert.equal(validateResult({ verdict: "approve", summary: "s", checks: [...checks().slice(1), { criterion: "completion", result: "problem", notes: "" }], followups: [] }).verdict, "human");
    assert.equal(validateResult({ verdict: "approve", summary: "s", checks: checks().slice(1), followups: [] }).verdict, "human");
  });

  it("keeps at most three follow-ups, and makes approve_with_followups with none an approve", () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ title: `t${i}`, body: "b" }));
    assert.equal(validateResult({ verdict: "approve_with_followups", summary: "s", checks: checks(), followups: many }).followups.length, 3);
    assert.equal(validateResult({ verdict: "approve_with_followups", summary: "s", checks: checks(), followups: [] }).verdict, "approve");
  });

  it("refuses an answer it cannot read", () => {
    assert.throws(() => validateResult({ verdict: "merge" }));
    assert.throws(() => validateResult(null));
  });
});

describe("buildUserMessage", () => {
  const input = (patch: string): ReviewInput => ({
    parent: { number: 9, title: "親", body: "## 終わりの条件\n- x" },
    subIssues: [{ repo: "Gasho.Hub", number: 1, title: "sub", body: "完了の条件", pr: 2, stateReason: "COMPLETED" }],
    pulls: [{ repo: "Gasho.Hub", number: 2, title: "pr", body: "", files: [{ filename: "a.go", additions: 1, deletions: 0, patch }, { filename: "b.png", additions: 0, deletions: 0 }] }],
  });

  it("marks everything it reads as data", () => {
    const { text, omitted } = buildUserMessage(input("@@ -1 +1 @@\n+x"));
    assert.match(text, /<data kind="parent-issue" number="9">/);
    assert.match(text, /<data kind="sub-issue" ref="4rtofl\/Gasho\.Hub#1">/);
    assert.match(text, /```diff\n@@ -1 \+1 @@\n\+x\n```/);
    assert.match(text, /差分は GitHub が出さなかった/);
    assert.deepEqual(omitted, []);
  });

  it("leaves out diffs past the budget, says so, and asks for a person when it matters", () => {
    const big = "+" + "x".repeat(39_000);
    const many: ReviewInput = { ...input(""), pulls: [{ repo: "Gasho.Hub", number: 2, title: "pr", body: "", files: Array.from({ length: 12 }, (_, i) => ({ filename: `f${i}.go`, additions: 1, deletions: 0, patch: big })) }] };
    const { text, omitted } = buildUserMessage(many);
    assert.ok(omitted.length > 0);
    assert.ok(text.length < DIFF_BUDGET + 20_000);
    assert.match(text, /判断に要る差分が省かれていれば、human にしてください/);
  });
});

describe("the review the bot writes", () => {
  it("writes the answer and a hidden line the Epic bot reads back", () => {
    const body = reviewBody(validateResult({ verdict: "approve", summary: "よい @someone", checks: checks(), followups: [] }), meta);
    assert.match(body, /## 自動レビュー：approve/);
    assert.doesNotMatch(body, /@someone/);
    assert.equal(verdictOf([{ id: 1, user: "gasho-epic[bot]", userType: "Bot", body, submittedAt: "2026-12-08T10:00:00Z" }], "gasho-epic[bot]", "k1")?.kind, "approve");
  });

  it("lists the follow-ups, and opens none while it runs side by side", () => {
    const r = validateResult({ verdict: "approve_with_followups", summary: "s", checks: checks(), followups: [{ title: "試験を足す", body: "b" }] });
    assert.match(reviewBody(r, { ...meta, opened: [{ number: 300, title: "試験を足す" }] }), /- #300：試験を足す/);
    assert.match(reviewBody(r, { ...meta, active: false }), /Issue を立てません/);
  });

  it("sends the pull request to a person when the review could not be done", () => {
    const body = skippedBody("変数が無い", meta);
    assert.equal(verdictOf([{ id: 1, user: "gasho-epic[bot]", userType: "Bot", body, submittedAt: "2026-12-08T10:00:00Z" }], "gasho-epic[bot]", "k1")?.kind, "skipped");
    assert.match(body, /review:human/);
    assert.match(skippedBody("x", { ...meta, active: false }), /ラベルは変えず/);
  });

  it("does not let Claude's text ping people or hide a marker", () => {
    assert.equal(quiet("@a <!-- x -->"), "@​a &lt;!-- x -->");
    assert.doesNotMatch(followupIssue({ title: "t", body: "@a で" }, 5, 4, ["4rna-y"]).body, /@a /);
  });

  it("opens a follow-up without triage, and mentions the code owners so that a person reads it first (#257)", () => {
    const issue = followupIssue({ title: "試験を足す", body: "b" }, 5, 4, ["4rna-y", "someone"]);
    assert.deepEqual(issue.labels, []);
    assert.equal(issue.title, "試験を足す");
    assert.match(issue.body, /^@4rna-y @someone bot が立てたので、`triage` を付けていません。/m);
    assert.match(issue.body, /#4 の Epic の PR（#5）/);
  });

  it("says so when CODEOWNERS has nobody for every file", () => {
    const issue = followupIssue({ title: "t", body: "b" }, 5, 4, []);
    assert.deepEqual(issue.labels, []);
    assert.doesNotMatch(issue.body, /@/);
    assert.match(issue.body, /`\*` の行に人がいない/);
  });
});
