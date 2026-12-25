// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { FORMER_LABELS, formerReviewer } from "./former.ts";

describe("what the former rules left on a pull request (#1741)", () => {
  it("names the labels to take off", () => {
    assert.deepEqual([...FORMER_LABELS], ["review:ui-ux", "review:two-approvals", "review:auto"]);
  });
  it("reads whom the bot had asked from the body, and nothing from another", () => {
    const state = (o: object) => `本文\n<!-- gasho-epic-two-approvals ${JSON.stringify(o)} -->\n`;
    assert.equal(formerReviewer(state({ head: "a", approved: false, by: [], reviewer: "yu1sh" })), "yu1sh");
    assert.equal(formerReviewer(state({ head: "a", approved: false, by: [] })), undefined);
    assert.equal(formerReviewer(state({ reviewer: 1 })), undefined);
    assert.equal(formerReviewer("<!-- gasho-epic-two-approvals {broken} -->"), undefined);
    assert.equal(formerReviewer("本文"), undefined);
    assert.equal(formerReviewer(null), undefined);
  });
});

// Condition 8 of #1741: what people read says nothing of the former rules as if they stood. A line that says since when
// they do not (`#1741`) may name them. The stage (scripts/staging, staging*.yml, docs/staging.md) still goes by `ui-ux`
// until #1742 takes it away.
describe("the documents and the comments (#1741)", () => {
  const root = new URL("../../", import.meta.url);
  const list = (dir: string, ext: RegExp) => readdirSync(new URL(dir, root)).filter((f) => ext.test(f) && !f.startsWith("staging")).map((f) => `${dir}${f}`);
  const FORMER = /ui-ux|UI\/UX の変更|review:auto|review:two-approvals|自動レビュー|レビューの振り分け|two-approvals|EPIC_AUTO_REVIEW/;
  const lines = (path: string) => readFileSync(new URL(path, root), "utf8").split("\n").flatMap((text, i) => (FORMER.test(text) && !text.includes("#1741") ? [`${path}:${i + 1}: ${text.trim()}`] : []));

  it("the documents, the issue forms and the workflows do not name them", () => {
    const files = ["AGENTS.md", "CONTRIBUTING.md", "README.md", ".github/CODEOWNERS", ".github/chusai.json", ...list("docs/", /\.md$/), ...list(".github/ISSUE_TEMPLATE/", /\.yml$/), ...list(".github/workflows/", /\.yml$/)];
    assert.deepEqual(files.flatMap(lines), []);
  });
  it("nor does the code, but former.ts", () => {
    const dirs = ["scripts/epic/", "scripts/lib/", "scripts/sub-pr/", "scripts/triage/", "scripts/beta/"];
    const files = dirs.flatMap((d) => list(d, /\.ts$/)).filter((f) => !f.endsWith(".test.ts") && f !== "scripts/epic/former.ts");
    assert.deepEqual(files.flatMap(lines), []);
  });
});
