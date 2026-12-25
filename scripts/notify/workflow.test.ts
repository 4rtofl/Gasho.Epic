// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// When .github/workflows/epic.yml tells Discord (#1788), and that the verification stage is gone (#1742).

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const list = (dir: string, ext: RegExp) => readdirSync(new URL(dir, root)).filter((f) => ext.test(f)).map((f) => `${dir}${f}`);

describe("epic.yml tells Discord (#1788)", () => {
  const yaml = () => read(".github/workflows/epic.yml");
  const job = () => /^  epic:\n([\s\S]*)$/m.exec(yaml())?.[1] ?? assert.fail("the job epic");
  /** The steps of the job, each with the comment before the next one. */
  const steps = () => job().split(/^      - /m).slice(1);
  const at = (re: RegExp) => steps().findIndex((s) => re.test(s));
  const tells = () => steps().filter((s) => /node scripts\/notify\/main\.ts/.test(s));
  /** The steps only for the words to Discord: the token, the warning without it, and the two commands. */
  const own = () => steps().slice(at(/^id: discord\n/));
  /** A step's `if`, worked out for what main.ts left in its outputs. */
  const runs = (step: string, outputs: Record<string, string>, over: { cancelled?: boolean; token?: string } = {}) => {
    const text = /^(?: {8})?if: \$\{\{ (.*) \}\}$/m.exec(step)?.[1] ?? assert.fail(`an \`if\`: ${step}`);
    const context = { epic: { outputs }, discord: { outcome: over.token ?? "success" } };
    return Boolean(new Function("steps", "cancelled", `return (${text})`)(context, () => over.cancelled ?? false));
  };
  const minutes = (text: string, indent: number) => Number(new RegExp(`^ {${indent}}timeout-minutes: (\\d+)`, "m").exec(text)?.[1] ?? assert.fail(`timeout-minutes: ${text}`));

  it("condition 1: at the end of the job that swept every parent, whether or not a parent failed, without waiting for a run of its own", () => {
    assert.deepEqual(tells().map((s) => /main\.ts (\w+)$/m.exec(s)?.[1]), ["review", "stalled"]);
    for (const s of tells()) {
      assert.equal(runs(s, { notify: "true" }), true, s);
      assert.equal(runs(s, { notify: "true" }, { token: "failure" }), true, "with GITHUB_TOKEN");
      assert.equal(runs(s, { notify: "true" }, { cancelled: true }), false, s);
    }
    assert.equal(existsSync(new URL(".github/workflows/discord.yml", root)), false);
    for (const f of list(".github/workflows/", /\.yml$/)) assert.doesNotMatch(read(f), /^    workflows: \[Epic\]/m, f);
  });
  it("condition 2: from one job only, which runs one at a time and lets the one that tells go on to the end", () => {
    const all = list(".github/workflows/", /\.yml$/).flatMap((f) => [...read(f).matchAll(/node scripts\/notify\/main\.ts/g)].map(() => f));
    assert.deepEqual(all, [".github/workflows/epic.yml", ".github/workflows/epic.yml"]);
    assert.match(job(), /^    concurrency:\n      group: epic\n      cancel-in-progress: false\n/m);
  });
  it("condition 3: after no other run of the Epic bot, not even for the token", () => {
    assert.equal(own().length, 4);
    for (const s of own()) for (const outputs of [{}, { absorbed: "true" }] as Record<string, string>[]) assert.equal(runs(s, outputs, { token: "failure" }), false, s);
  });
  it("condition 4: last in the job, with nothing that fails it, and within the time of its own", () => {
    assert.ok(at(/^id: discord\n/) > at(/^name: 押し出された見直しを拾った\n/));
    const long = own().filter((s) => !/run: echo /.test(s));
    assert.equal(long.length, 3);
    for (const s of long) assert.match(s, /^        continue-on-error: true$/m);
    // main.ts keeps the 10 minutes it goes by (ABSORB_MS): a job past its time ends as cancelled
    assert.ok(minutes(job(), 4) >= 10 + long.reduce((n, s) => n + minutes(s, 8), 0));
  });
  it("on main's scripts, as the App whose comments it reads back, with the secrets by the names they have in those steps only", () => {
    assert.match(job(), /^          ref: main$/m);
    assert.match(own()[0], /client-id: Iv23liebq2CEJz3AseW8/);
    assert.doesNotMatch(own()[0], /owner:/);
    assert.deepEqual([...own()[0].matchAll(/permission-([a-z-]+: \w+)/g)].map((m) => m[1]), ["contents: read", "pull-requests: write"]);
    for (const s of tells()) {
      assert.match(s, /GH_TOKEN: \$\{\{ steps\.discord\.outputs\.token \|\| github\.token \}\}/);
      assert.match(s, /DISCORD_WEBHOOK_URL: \$\{\{ secrets\.STAGING_DISCORD_WEBHOOK_URL \}\}/);
      assert.match(s, /DISCORD_MENTIONS: \$\{\{ secrets\.STAGING_DISCORD_MENTIONS \}\}/);
    }
    assert.equal([...yaml().matchAll(/secrets\.STAGING_/g)].length, 4);
    assert.match(job(), /^      pull-requests: write/m);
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
