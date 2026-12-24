// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  MARKER,
  UI_LABEL,
  buildPlan,
  bumpLabelChange,
  classify,
  declaresSize,
  humanBump,
  personMoved,
  readDeclaration,
  renderUnreadableComment,
  type IssueInput,
  type LabelEvent,
} from "./plan.ts";
import { judgeBody } from "../beta/plan.ts";

const bot = { type: "Bot" };
const person = { type: "User" };
const on = (name: string, actor = bot): LabelEvent => ({ event: "labeled", label: { name }, actor });
const off = (name: string, actor = bot): LabelEvent => ({ event: "unlabeled", label: { name }, actor });

/** A body as GitHub writes an issue form: `### <label>`, a blank line, the answer. */
function form(fields: Record<string, string>): string {
  return Object.entries(fields).map(([k, v]) => `### ${k}\n\n${v}`).join("\n\n");
}
const SIZE = {
  Feature: "Feature（機能を足す・変える。版の y を上げ、Gasho Canary のビルドにだけ入れる）",
  patch: "patch（直す・整える。版の z を上げる）",
  nitpick: "nitpick（文言・試験・文書など、ふるまいの変わらない小さな直し。版の z を上げる）",
};
const change = (size: string, ui: string) => form({ 背景: "b", やりたいこと: "c", 変更の大きさ: size, "UI/UX の変更": ui, 関わりそうなリポジトリ: "わからない" });
const bug = (size: string, ui: string) => form({ 起きたこと: "a", 期待したこと: "b", 変更の大きさ: size, "UI/UX の変更": ui });
const issue = (over: Partial<IssueInput> = {}): IssueInput => ({ body: change(SIZE.patch, "なし"), labels: [], events: [], judge: false, ...over });

describe("the issue forms", () => {
  // The options must start with the words readDeclaration reads, and both questions must be required
  for (const file of ["change.yml", "bug.yml"]) {
    const text = readFileSync(new URL(`../../.github/ISSUE_TEMPLATE/${file}`, import.meta.url), "utf8");
    it(`${file} asks both questions, required, with options the bot reads`, () => {
      for (const [id, label, words] of [
        ["size", "変更の大きさ", ["Feature", "patch", "nitpick"]],
        ["ui", "UI/UX の変更", ["あり", "なし"]],
      ] as const) {
        const block = text.slice(text.indexOf(`    id: ${id}\n`)).split(/\n  - type:/)[0];
        assert.match(block, new RegExp(`label: ${label.replace("/", "\\/")}\\n`), id);
        assert.match(block, /required: true/, id);
        assert.doesNotMatch(block, /default:/, id);
        const options = [...block.matchAll(/^        - (.+)$/gm)].map((m) => m[1]);
        assert.equal(options.length, words.length, id);
        options.forEach((o, i) => assert.ok(o.startsWith(words[i]), o));
        for (const o of options) {
          const d = readDeclaration(form({ [label]: o }));
          assert.notEqual(id === "size" ? d.size : d.ui, "unreadable", o);
        }
      }
      assert.doesNotMatch(text, /^labels:/m);
      assert.doesNotMatch(text, /わからない\n\s+- 大型/);
    });
  }
});

describe("the repositories of change.yml", () => {
  const text = readFileSync(new URL("../../.github/ISSUE_TEMPLATE/change.yml", import.meta.url), "utf8");
  const block = text.slice(text.indexOf("    id: repos\n")).split(/\n  - type:/)[0];
  const options = [...block.matchAll(/^        - (.+)$/gm)].map((m) => m[1]);
  it("has no plugin-sdk (#1703)", () => {
    assert.ok(options.includes("Gasho.Web（画面・gasho-web・E2E）"), options.join("\n"));
    assert.doesNotMatch(text, /plugin-sdk/);
  });
  it("triages an issue written with the option of before as one written with today's", () => {
    // As GitHub writes the answer to a dropdown with several options picked: with commas between them.
    const body = (web: string) =>
      form({ 背景: "b", やりたいこと: "c", 変更の大きさ: SIZE.Feature, "UI/UX の変更": "なし", 関わりそうなリポジトリ: `Gasho.Hub（gasho-hub・protocol）, ${web}`, "守ること・対象外": "_No response_" });
    const before = buildPlan(issue({ body: body("Gasho.Web（画面・gasho-web・plugin-sdk・E2E）") }), { kind: "opened" });
    assert.deepEqual(before.labels, ["bump:minor", "beta"]);
    assert.deepEqual(before.unreadable, []);
    assert.deepEqual(before, buildPlan(issue({ body: body("Gasho.Web（画面・gasho-web・E2E）") }), { kind: "opened" }));
  });
});

describe("readDeclaration", () => {
  it("reads the options of the forms", () => {
    assert.deepEqual(readDeclaration(change(SIZE.Feature, "あり（画面の見た目や操作が変わる）")), { size: "Feature", ui: true });
    assert.deepEqual(readDeclaration(change(SIZE.patch, "なし")), { size: "patch", ui: false });
    assert.deepEqual(readDeclaration(bug(SIZE.nitpick, "なし")), { size: "nitpick", ui: false });
  });
  it("reads a word a person wrote by hand, as in a judge issue", () => {
    assert.deepEqual(readDeclaration(form({ 変更の大きさ: "feature", "UI/UX の変更": "あり" })), { size: "Feature", ui: true });
    assert.deepEqual(readDeclaration(form({ 変更の大きさ: "`Patch`", "UI/UX の変更": "なし。画面は同じ" })), { size: "patch", ui: false });
    assert.deepEqual(readDeclaration(form({ 変更の大きさ: "NITPICK\n\n文言だけ", "UI/UX の変更": "**あり**" })), { size: "nitpick", ui: true });
  });
  it("tells an unreadable answer from a missing one", () => {
    assert.deepEqual(readDeclaration(form({ 変更の大きさ: "わからない", "UI/UX の変更": "たぶん" })), { size: "unreadable", ui: "unreadable" });
    assert.deepEqual(readDeclaration(form({ 変更の大きさ: "patches", "UI/UX の変更": "_No response_" })), { size: "unreadable", ui: undefined });
    assert.deepEqual(readDeclaration("本文だけ"), { size: undefined, ui: undefined });
    assert.deepEqual(readDeclaration(null), { size: undefined, ui: undefined });
  });
  it("does not count the old form's question (変更の大きさの見立て)", () => {
    const old = form({ 背景: "b", 変更の大きさの見立て: "機能の追加（y を上げる）" });
    assert.deepEqual(readDeclaration(old), { size: undefined, ui: undefined });
    assert.equal(declaresSize(old), false);
    assert.equal(declaresSize(change(SIZE.patch, "なし")), true);
    assert.equal(declaresSize(form({ 変更の大きさ: "わからない" })), false);
  });
});

describe("classify (#610)", () => {
  it("maps the sizes to bump:*, the issue type and beta", () => {
    assert.deepEqual(classify("Feature", false), { bump: "minor", issueType: "Feature", beta: true });
    assert.deepEqual(classify("Feature", true), { bump: "minor", issueType: "Feature", beta: true });
    assert.deepEqual(classify("patch", false), { bump: "patch", issueType: "Task", beta: false });
    assert.deepEqual(classify("patch", true), { bump: "patch", issueType: "Bug", beta: false });
    assert.deepEqual(classify("nitpick", true), { bump: "patch", issueType: "Task", beta: false });
  });
});

describe("humanBump and personMoved", () => {
  it("ignores a bump the bot put on, and keeps a person's", () => {
    assert.equal(humanBump(["bump:minor"], [on("bump:minor")]), undefined);
    assert.equal(humanBump(["bump:minor", "bump:patch"], [on("bump:minor"), on("bump:patch", person)]), "patch");
    assert.equal(humanBump(["bump:patch"], []), "patch");
  });
  it("tells by the actor of the last move of a label", () => {
    assert.equal(personMoved(UI_LABEL, [], []), false);
    assert.equal(personMoved(UI_LABEL, [UI_LABEL], []), true);
    assert.equal(personMoved(UI_LABEL, [UI_LABEL], [on(UI_LABEL)]), false);
    assert.equal(personMoved(UI_LABEL, [], [on(UI_LABEL), off(UI_LABEL, person)]), true);
    assert.equal(personMoved(UI_LABEL, [UI_LABEL], [off(UI_LABEL, person), on(UI_LABEL)]), false);
  });
  it("swaps bump labels", () => {
    assert.deepEqual(bumpLabelChange(["bump:minor", "x"], "patch"), { remove: ["bump:minor"], add: "bump:patch" });
    assert.deepEqual(bumpLabelChange(["bump:patch"], "patch"), { remove: [], add: undefined });
  });
});

describe("buildPlan on a new issue", () => {
  it("labels a Feature with bump:minor, beta and ui-ux", () => {
    const p = buildPlan(issue({ body: change(SIZE.Feature, "あり（画面の見た目や操作が変わる）") }), { kind: "opened" });
    assert.deepEqual(p.labels, ["bump:minor", "beta", UI_LABEL]);
    assert.equal(p.issueType, "Feature");
    assert.equal(p.subBump, "minor");
    assert.deepEqual(p.unreadable, []);
  });
  it("labels a patch of a change as a Task, and of a bug as a Bug", () => {
    assert.deepEqual(buildPlan(issue(), { kind: "opened" }), {
      labels: ["bump:patch"],
      issueType: "Task",
      subBump: "patch",
      unreadable: [],
      notes: ["変更の大きさ：patch → bump:patch・Task"],
    });
    const b = buildPlan(issue({ body: bug(SIZE.patch, "なし") }), { kind: "opened" });
    assert.deepEqual(b.labels, ["bump:patch"]);
    assert.equal(b.issueType, "Bug");
  });
  it("labels a nitpick as a patch Task", () => {
    const p = buildPlan(issue({ body: bug(SIZE.nitpick, "なし") }), { kind: "opened" });
    assert.deepEqual(p.labels, ["bump:patch"]);
    assert.equal(p.issueType, "Task");
  });
  it("does nothing on an issue that declares nothing (a sub-issue, a bot's)", () => {
    assert.deepEqual(buildPlan(issue({ body: "## やること\n\n- x" }), { kind: "opened" }), { unreadable: [], notes: [] });
  });
  it("puts no label for an answer it cannot read, and says so", () => {
    const p = buildPlan(issue({ body: change("わからない", "なし") }), { kind: "opened" });
    assert.equal(p.labels, undefined);
    assert.equal(p.issueType, undefined);
    assert.deepEqual(p.unreadable, ["変更の大きさ"]);
  });
});

describe("buildPlan on an edit", () => {
  it("follows a new size: swaps the bot's bump, sets the type, takes the bot's beta off", () => {
    const before = change(SIZE.Feature, "なし");
    const p = buildPlan(
      issue({ body: change(SIZE.patch, "なし"), labels: ["bump:minor", "beta"], events: [on("bump:minor"), on("beta")] }),
      { kind: "edited", before },
    );
    assert.deepEqual(p.labels, ["bump:patch"]);
    assert.equal(p.issueType, "Task");
  });
  it("puts ui-ux on for あり and takes it off for なし, leaving the size alone", () => {
    const labels = ["bump:minor", "beta"];
    const events = [on("bump:minor", person), on("beta", person)];
    const p = buildPlan(issue({ body: change(SIZE.Feature, "あり"), labels, events }), { kind: "edited", before: change(SIZE.Feature, "なし") });
    assert.deepEqual(p.labels, [...labels, UI_LABEL]);
    assert.equal(p.issueType, undefined);
    assert.equal(p.subBump, undefined);
    const q = buildPlan(issue({ body: change(SIZE.Feature, "なし"), labels: [...labels, UI_LABEL], events: [...events, on(UI_LABEL)] }), {
      kind: "edited",
      before: change(SIZE.Feature, "あり"),
    });
    assert.deepEqual(q.labels, labels);
  });
  it("leaves everything when the answers did not change (a title, other text)", () => {
    const body = change(SIZE.patch, "なし");
    assert.deepEqual(buildPlan(issue({ body: `${body}\n\n追記`, labels: [] }), { kind: "edited", before: body }), { unreadable: [], notes: [] });
  });
  it("does not override a person: their bump, their beta, their ui-ux", () => {
    const p = buildPlan(
      issue({
        body: change(SIZE.Feature, "なし"),
        labels: ["bump:major", UI_LABEL],
        events: [on("bump:major", person), on("beta"), off("beta", person), on(UI_LABEL, person)],
      }),
      { kind: "edited", before: change(SIZE.nitpick, "あり") },
    );
    assert.equal(p.labels, undefined);
    assert.equal(p.subBump, "major");
    assert.equal(p.issueType, "Feature");
  });
  it("comments only on an answer that changed into something unreadable", () => {
    const p = buildPlan(issue({ body: change(SIZE.patch, "多分") }), { kind: "edited", before: change(SIZE.patch, "なし") });
    assert.deepEqual(p.unreadable, ["UI/UX の変更"]);
    assert.equal(p.labels, undefined);
  });
});

describe("a judge issue (#263)", () => {
  const original = { number: 280, title: "色を付ける", body: "### 仮説\n\nx" };
  const opened = judgeBody({ original, closed: 280, epicPull: 300, round: 1 });
  const decided = opened
    .replace("（判定のあとに、この行を Feature・patch・nitpick のどれかに書き換える）", "patch")
    .replace("（判定のあとに、この行を あり・なし のどちらかに書き換える）", "あり");

  it("is opened with the two questions unanswered: nothing to label, nothing to complain about", () => {
    assert.deepEqual(readDeclaration(opened), { size: "unreadable", ui: "unreadable" });
    assert.equal(declaresSize(opened), false);
  });
  it("gets bump:*, the type and ui-ux when a person writes the answers in, and beta only for beta:iterate", () => {
    const ga = buildPlan(issue({ body: decided, labels: ["beta:ga"], judge: true }), { kind: "edited", before: opened });
    assert.deepEqual(ga.labels, ["beta:ga", "bump:patch", UI_LABEL]);
    assert.equal(ga.issueType, "Task");
    assert.deepEqual(ga.unreadable, []);
    const iterate = buildPlan(issue({ body: decided, labels: ["beta:iterate"], judge: true }), { kind: "edited", before: opened });
    assert.deepEqual(iterate.labels, ["beta:iterate", "bump:patch", "beta", UI_LABEL]);
    const feature = buildPlan(issue({ body: decided.replace(/\npatch\n/, "\nFeature\n"), labels: ["beta:drop"], judge: true }), { kind: "edited", before: opened });
    assert.deepEqual(feature.labels, ["beta:drop", "bump:minor", UI_LABEL]);
  });
  it("moves only beta when the verdict label moves", () => {
    const p = buildPlan(issue({ body: decided, labels: ["beta:iterate", "bump:patch"], events: [on("bump:patch")], judge: true }), { kind: "verdict" });
    assert.deepEqual(p.labels, ["beta:iterate", "bump:patch", "beta"]);
    assert.equal(p.issueType, undefined);
    const q = buildPlan(issue({ body: decided, labels: ["beta:ga", "bump:patch", "beta"], events: [on("beta")], judge: true }), { kind: "verdict" });
    assert.deepEqual(q.labels, ["beta:ga", "bump:patch"]);
    assert.equal(buildPlan(issue({ body: opened, labels: ["beta:iterate"], judge: true }), { kind: "verdict" }).labels, undefined);
  });
});

describe("renderUnreadableComment", () => {
  it("names the questions and the words to write", () => {
    const c = renderUnreadableComment(["変更の大きさ", "UI/UX の変更"]);
    assert.ok(c.startsWith(MARKER));
    assert.match(c, /「変更の大きさ」・「UI\/UX の変更」が読めなかった/);
    assert.match(c, /`Feature`・`patch`・`nitpick`/);
    assert.match(c, /`あり`・`なし`/);
  });
});
