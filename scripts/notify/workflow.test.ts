// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// When .github/workflows/discord.yml tells Discord, and that the verification stage is gone (#1742).

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const list = (dir: string, ext: RegExp) => readdirSync(new URL(dir, root)).filter((f) => ext.test(f)).map((f) => `${dir}${f}`);

describe("discord.yml", () => {
  const yaml = () => read(".github/workflows/discord.yml");
  /** The job's `if`, worked out for a run of a workflow that ended. */
  const runs = (event: string, conclusion: string) => {
    const text = /^    if: >-\n((?:      .*\n)+)/m.exec(yaml())?.[1] ?? assert.fail("the `if: >-` of the job");
    const github = { event: { workflow_run: { event, conclusion } } };
    return Boolean(new Function("github", `return (${text})`)(github));
  };

  it("runs after the Epic bot's look at every parent, when it went through, and after nothing else", () => {
    assert.match(yaml(), /^on:\n  workflow_run:\n    workflows: \[Epic\][^\n]*\n    types: \[completed\]\n/m);
    assert.match(read(".github/workflows/epic.yml"), /^name: Epic$/m);
    assert.equal(runs("workflow_dispatch", "success"), true);
    for (const c of ["failure", "cancelled", "skipped", "timed_out"]) assert.equal(runs("workflow_dispatch", c), false, c);
    for (const e of ["issues", "pull_request_review", "workflow_run", "push"]) assert.equal(runs(e, "success"), false, e);
  });
  it("runs one at a time, and lets one that tells go on to the end", () => {
    assert.match(yaml(), /^      group: discord\n      cancel-in-progress: false$/m);
  });
  it("tells of the reviews and of what stalled, on main's scripts, with the secrets by the names they have", () => {
    assert.match(yaml(), /^          ref: main$/m);
    for (const cmd of ["review", "stalled"]) assert.match(yaml(), new RegExp(`run: node scripts/notify/main\\.ts ${cmd}$`, "m"));
    assert.equal([...yaml().matchAll(/\$\{\{ secrets\.STAGING_DISCORD_WEBHOOK_URL \}\}/g)].length, 2);
    assert.equal([...yaml().matchAll(/\$\{\{ secrets\.STAGING_DISCORD_MENTIONS \}\}/g)].length, 2);
    assert.doesNotMatch(yaml(), /statuses: write|STAGING_R2|STAGING_NOTIFY|STAGING_URL/);
  });
  it("main's macOS checks still tell with the same webhook (#1550)", () => {
    const macos = read(".github/workflows/macos-main.yml");
    assert.match(macos, /DISCORD_WEBHOOK_URL: \$\{\{ secrets\.STAGING_DISCORD_WEBHOOK_URL \}\}/);
    assert.match(macos, /run: node scripts\/macos\/main\.ts watch/);
  });
});

describe("the verification stage (#1742)", () => {
  it("has no workflow, no code and no document", () => {
    for (const path of ["infra/staging", "scripts/staging", "docs/staging.md"]) assert.equal(existsSync(new URL(path, root)), false, path);
    assert.deepEqual(list(".github/workflows/", /^staging/), []);
  });
  // The names left: the two secrets, whose names stay (STAGING_DISCORD_*), and the mark in the stage's comments (mark.ts)
  const lines = (path: string, re: RegExp) => read(path).split("\n").flatMap((text, i) => (re.test(text.replace(/STAGING_DISCORD_(WEBHOOK_URL|MENTIONS)/g, "")) && !text.includes("#1742") ? [`${path}:${i + 1}: ${text.trim()}`] : []));
  it("is named by no code or workflow: nothing puts the label or the status on, or reads them", () => {
    const code = ["epic", "sub-pr", "lib", "notify", "macos", "triage", "beta", "ci", "stable"].flatMap((d) => list(`scripts/${d}/`, /\.ts$/)).filter((f) => !f.endsWith(".test.ts") && f !== "scripts/notify/mark.ts");
    const files = [...code, ...list(".github/workflows/", /\.yml$/), ".github/chusai.json", "package.json"];
    assert.deepEqual(files.flatMap((f) => lines(f, /staging|検証ステージ/i)), []);
    assert.doesNotMatch(read("scripts/notify/mark.ts"), /labels|statuses/);
  });
  it("is not written of as there now", () => {
    const files = ["AGENTS.md", "CONTRIBUTING.md", "README.md", "infra/release-trigger/README.md", ...list("docs/", /\.md$/), ...list(".github/ISSUE_TEMPLATE/", /\.yml$/)];
    assert.deepEqual(files.flatMap((f) => lines(f, /staging|ステージ/i)), []);
  });
});
