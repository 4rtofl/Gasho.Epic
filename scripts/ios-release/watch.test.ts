// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The watch on Gasho.iOS's release (4rtofl/Gasho.Epic#1954) against a GitHub and a Discord made up in memory: what it
// tells, that it tells once, and what it leaves out.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { GitHubError, type GitHub } from "../lib/github.ts";
import type { DiscordMessage } from "../notify/discord.ts";
import { failureMessage, ledgerBody, ledgerOf, LEDGER_ISSUE, sweep, type Job, type Run } from "./watch.ts";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const SHA = "0123456789abcdef0123456789abcdef01234567";

const run = (o: Partial<Run> = {}): Run => ({
  id: 100,
  run_attempt: 1,
  event: "workflow_dispatch",
  head_branch: "main",
  head_sha: SHA,
  display_title: "Release",
  status: "completed",
  conclusion: "failure",
  created_at: "2026-12-29T11:00:00Z",
  html_url: `https://github.com/4rtofl/Gasho.iOS/actions/runs/${o.id ?? 100}`,
  ...o,
});

const failed: Job = {
  id: 1,
  name: "web",
  conclusion: "failure",
  steps: [
    { name: "Set up job", conclusion: "success" },
    { name: "cargo test", conclusion: "failure" },
    { name: "after", conclusion: "skipped" },
  ],
};
const passed: Job = { id: 2, name: "plan", conclusion: "success", steps: [{ name: "plan", conclusion: "success" }] };
const skipped: Job = { id: 3, name: "testflight", conclusion: "skipped", steps: [] };

interface World {
  /** The runs of release.yml; undefined when Gasho.iOS has no release.yml (404), and an Error is thrown. */
  runs?: Run[] | Error;
  jobs?: Record<number, Job[] | Error>;
  /** The comment of the bot's on LEDGER_ISSUE. */
  comment?: string;
  /** What the webhook answers, in turn; undefined is told. */
  discord?: (string | undefined)[];
}

function world(w: World) {
  const calls: string[] = [];
  const sent: DiscordMessage[] = [];
  const warnings: string[] = [];
  const logs: string[] = [];
  const gh = {
    async rest(method: string, path: string, body?: { body: string }): Promise<unknown> {
      calls.push(`${method} ${path.split("?")[0]}`);
      let m;
      if ((m = /^\/repos\/4rtofl\/Gasho\.iOS\/actions\/workflows\/release\.yml\/runs\?(.*)$/.exec(path))) {
        if (!w.runs) throw new GitHubError(404, "Not Found");
        if (w.runs instanceof Error) throw w.runs;
        const q = new URLSearchParams(m[1]);
        assert.equal(q.get("branch"), "main");
        const from = Date.parse(q.get("created")!.replace(">=", ""));
        const page = Number(q.get("page"));
        return { workflow_runs: w.runs.filter((r) => Date.parse(r.created_at) >= from).slice((page - 1) * 100, page * 100) };
      }
      if ((m = /^\/repos\/4rtofl\/Gasho\.iOS\/actions\/runs\/(\d+)\/jobs/.exec(path))) {
        const jobs = w.jobs?.[Number(m[1])] ?? [passed, failed, skipped];
        if (jobs instanceof Error) throw jobs;
        return { jobs };
      }
      if (method === "POST" && path === `/repos/4rtofl/Gasho.Epic/issues/${LEDGER_ISSUE}/comments`) return (w.comment = body!.body), { id: 7 };
      if (method === "PATCH" && path === "/repos/4rtofl/Gasho.Epic/issues/comments/7") return void (w.comment = body!.body);
      throw new Error(`unexpected ${method} ${path}`);
    },
    async all(path: string): Promise<unknown[]> {
      calls.push(`GET ${path}`);
      assert.equal(path, `/repos/4rtofl/Gasho.Epic/issues/${LEDGER_ISSUE}/comments`);
      const person = { id: 6, body: w.comment ?? "", user: { login: "someone", type: "User" } };
      return w.comment === undefined ? [] : [person, { id: 7, body: w.comment, user: { login: "github-actions[bot]", type: "Bot" } }];
    },
  } as unknown as GitHub;
  const post = async (m: DiscordMessage) => {
    const error = w.discord?.shift();
    if (!error) sent.push(m);
    return error;
  };
  const go = (now = NOW) => sweep({ gh, repo: "4rtofl/Gasho.Epic", now, post, log: (s) => void logs.push(s), warn: (s) => void warnings.push(s) });
  return { calls, sent, warnings, logs, go, w };
}

const writes = (calls: string[]) => calls.filter((c) => !c.startsWith("GET"));
const told = (sent: DiscordMessage[]) => sent.map((m) => /runs\/(\d+)/.exec(m.content)![1]);

describe("a run of Gasho.iOS's release.yml that failed (#1954, 3)", () => {
  it("tells Discord once, with the repository, the commit, what failed and the link to the run", async () => {
    const t = world({ runs: [run()] });
    assert.equal(await t.go(), true);
    assert.equal(t.sent.length, 1);
    const { content, allowed_mentions } = t.sent[0];
    assert.match(content, /Gasho\.iOS/);
    assert.match(content, /TestFlight/);
    assert.ok(content.includes(`<https://github.com/4rtofl/Gasho.iOS/commit/${SHA}>`));
    assert.ok(content.includes("<https://github.com/4rtofl/Gasho.iOS/actions/runs/100>"));
    assert.match(content, /web（cargo test）/);
    assert.doesNotMatch(content, /plan|testflight（/);
    assert.deepEqual(allowed_mentions, { parse: [], users: [] });
  });
  it("tells of one past its time limit", async () => {
    const t = world({ runs: [run({ conclusion: "timed_out" })], jobs: { 100: [{ ...failed, conclusion: "timed_out", steps: [] }] } });
    await t.go();
    assert.equal(t.sent.length, 1);
    assert.match(t.sent[0].content, /web（時間切れ）/);
  });
  it("is not told again when it is looked at again, and nothing is written the second time", async () => {
    const t = world({ runs: [run()] });
    await t.go();
    const before = t.calls.length;
    assert.equal(await t.go(NOW + 600_000), true);
    assert.equal(t.sent.length, 1);
    assert.deepEqual(writes(t.calls.slice(before)), []);
    assert.ok(!t.calls.slice(before).some((c) => c.includes("/jobs")));
  });
  it("is not told again when it is run again and fails again", async () => {
    const t = world({ runs: [run()] });
    await t.go();
    t.w.runs = [run({ run_attempt: 2 })];
    await t.go();
    assert.equal(t.sent.length, 1);
  });
  it("is not told again whatever the reading of the runs misses in between", async () => {
    const t = world({ runs: [run()] });
    await t.go();
    t.w.runs = [];
    await t.go();
    t.w.runs = [run()];
    await t.go();
    assert.equal(t.sent.length, 1);
  });
  it("is kept before Discord is told, so that a sweep cut short does not tell twice", async () => {
    const t = world({ runs: [run()] });
    let kept = false;
    const push = t.sent.push.bind(t.sent);
    t.sent.push = (...m) => ((kept = ledgerOf(t.w.comment).runs["100"]?.told !== undefined), push(...m));
    await t.go();
    assert.equal(kept, true);
  });
  it("is told again only when Discord did not take it", async () => {
    const t = world({ runs: [run()], discord: ["HTTP 429"] });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 0);
    assert.equal(t.warnings.length, 1);
    assert.equal(await t.go(), true);
    await t.go();
    assert.deepEqual(told(t.sent), ["100"]);
  });
  it("does not tell when what was told cannot be read", async () => {
    const t = world({ runs: [run()], comment: "<!-- gasho-ios-release {oops} -->" });
    await assert.rejects(t.go());
    assert.equal(t.sent.length, 0);
  });
  it("is looked at again when its jobs cannot be read", async () => {
    const t = world({ runs: [run()], jobs: { 100: new GitHubError(502, "bad") } });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 0);
    t.w.jobs = {};
    assert.equal(await t.go(), true);
    assert.deepEqual(told(t.sent), ["100"]);
  });
  it("is not told when it is not main's", async () => {
    const t = world({ runs: [run({ head_branch: "feat/26-follow-gpui-release" })] });
    await t.go();
    assert.equal(t.sent.length, 0);
  });
});

describe("runs of the same pair, a release of Gasho.GPUI and a commit of Gasho.iOS, that fail (#1954, 3)", () => {
  const at = (minutes: number) => new Date(Date.parse("2026-12-29T09:00:00Z") + minutes * 60_000).toISOString();
  /** The jobs of a run that built the pair: the jobs after plan are named after it (4rtofl/Gasho.iOS#26). */
  const of = (tag: string, sha = SHA): Job[] => [passed, { ...failed, name: `release ${tag} @ ${sha.slice(0, 7)} / web` }, { ...skipped, name: "${{ format('release {0}', needs.plan.outputs.tag) }}" }];
  it("are told once, with the release", async () => {
    const t = world({ runs: [run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0"), 2: of("gpui-v1.143.0"), 3: of("gpui-v1.143.0") } });
    await t.go();
    for (const i of [1, 2]) {
      (t.w.runs as Run[]).unshift(run({ id: 1 + i, created_at: at(15 * i) }));
      assert.equal(await t.go(), true);
    }
    assert.deepEqual(told(t.sent), ["1"]);
    assert.match(t.sent[0].content, /gpui-v1\.143\.0/);
    // Seen in one sweep, they are told once as well: the oldest.
    const once = world({ runs: [run({ id: 3, created_at: at(30) }), run({ id: 2, created_at: at(15) }), run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0"), 2: of("gpui-v1.143.0"), 3: of("gpui-v1.143.0") } });
    await once.go();
    assert.deepEqual(told(once.sent), ["1"]);
  });
  it("are told once though runs that passed, gave way or go on come in between", async () => {
    const t = world({
      runs: [
        run({ id: 5, created_at: at(60) }),
        run({ id: 4, created_at: at(45), conclusion: "success" }),
        run({ id: 3, created_at: at(30), status: "in_progress", conclusion: null }),
        run({ id: 2, created_at: at(15), conclusion: "cancelled" }),
        run({ id: 1, created_at: at(0) }),
      ],
      jobs: { 1: of("gpui-v1.143.0"), 5: of("gpui-v1.143.0") },
    });
    await t.go();
    assert.deepEqual(told(t.sent), ["1"]);
  });
  it("reads the release from the run's title as well", async () => {
    const t = world({ runs: [run({ id: 2, created_at: at(15), display_title: "release gpui-v1.143.0" }), run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0") } });
    await t.go();
    assert.deepEqual(told(t.sent), ["1"]);
  });
  it("are told again when the release is another", async () => {
    const t = world({ runs: [run({ id: 2, created_at: at(15) }), run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0"), 2: of("gpui-v1.143.1") } });
    await t.go();
    assert.deepEqual(told(t.sent), ["1", "2"]);
    assert.match(t.sent[1].content, /gpui-v1\.143\.1/);
  });
  it("are told again when Gasho.iOS's commit is another", async () => {
    const t = world({ runs: [run({ id: 2, created_at: at(15), head_sha: "a".repeat(40) }), run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0"), 2: of("gpui-v1.143.0", "a".repeat(40)) } });
    await t.go();
    assert.deepEqual(told(t.sent), ["1", "2"]);
  });
  it("are told each when the release cannot be read", async () => {
    const t = world({ runs: [run({ id: 2, created_at: at(15) }), run({ id: 1, created_at: at(0) })] });
    await t.go();
    assert.deepEqual(told(t.sent), ["1", "2"]);
  });
  it("are told by the next when the first was not taken by Discord", async () => {
    const t = world({ runs: [run({ id: 2, created_at: at(15) }), run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0"), 2: of("gpui-v1.143.0") }, discord: ["HTTP 500"] });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 0);
    await t.go();
    await t.go();
    assert.equal(t.sent.length, 1);
  });
  it("are not told again once the first is too old to be listed, while they still fail", async () => {
    const t = world({ runs: [run({ id: 1, created_at: at(0) })], jobs: { 1: of("gpui-v1.143.0"), 2: of("gpui-v1.143.0") } });
    await t.go();
    const later = Date.parse("2027-01-02T09:00:00Z");
    t.w.runs = [run({ id: 2, created_at: "2027-01-02T08:45:00Z" })];
    await t.go(later);
    assert.deepEqual(told(t.sent), ["1"]);
  });
});

describe("a run of Gasho.iOS's release.yml that did not fail (#1954, 4)", () => {
  for (const [what, r] of [
    ["passed", { conclusion: "success" }],
    ["gave way to another", { conclusion: "cancelled" }],
    ["was skipped", { conclusion: "skipped" }],
    ["goes on", { status: "in_progress", conclusion: null }],
    ["waits", { status: "queued", conclusion: null }],
  ] as [string, Partial<Run>][]) {
    it(`is not told when it ${what}, and nothing is written`, async () => {
      const t = world({ runs: [run(r)] });
      assert.equal(await t.go(), true);
      assert.equal(t.sent.length, 0);
      assert.deepEqual(writes(t.calls), []);
      assert.ok(!t.calls.some((c) => c.includes("/jobs")));
    });
  }
});

describe("sweep", () => {
  it("says so and tells nothing when the runs cannot be read", async () => {
    const t = world({ runs: new GitHubError(502, "bad") });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 0);
    assert.equal(t.warnings.length, 1);
  });
  it("goes on quietly while Gasho.iOS has no release.yml", async () => {
    const t = world({});
    assert.equal(await t.go(), true);
    assert.deepEqual(t.warnings, []);
    assert.ok(t.logs.some((l) => l.includes("release.yml")));
    assert.deepEqual(writes(t.calls), []);
  });
  it("reads every page of the runs", async () => {
    const runs = Array.from({ length: 101 }, (_, i) => run({ id: 1000 + i, conclusion: i === 100 ? "failure" : "success", created_at: new Date(NOW - i * 60_000).toISOString() }));
    const t = world({ runs });
    await t.go();
    assert.deepEqual(told(t.sent), ["1100"]);
  });
  it("forgets the runs too old to be listed", async () => {
    const t = world({ runs: [run()] });
    await t.go();
    t.w.runs = [run({ id: 300, created_at: "2027-01-05T11:00:00Z" })];
    await t.go(Date.parse("2027-01-05T12:00:00Z"));
    assert.deepEqual(Object.keys(ledgerOf(t.w.comment).runs), ["300"]);
  });
  it("without a way to tell (plan), writes and tells nothing", async () => {
    const lines: string[] = [];
    const gh = { rest: async (m: string, p: string) => (assert.equal(m, "GET"), p.includes("/jobs") ? { jobs: [failed] } : { workflow_runs: [run()] }), all: async () => [] } as unknown as GitHub;
    assert.equal(await sweep({ gh, repo: "4rtofl/Gasho.Epic", now: NOW, log: (s) => void lines.push(s), warn: () => {} }), true);
    assert.ok(lines.some((l) => l.includes("runs/100")));
  });
});

describe("failureMessage", () => {
  it("fits Discord and mentions no one, whatever the jobs are called", () => {
    const m = failureMessage({ run: run(), jobs: [{ ...failed, name: `@everyone <@123> ${"長".repeat(3000)}\nx` }] });
    assert.ok(m.content.length <= 2000);
    assert.ok(!m.content.includes("@everyone"));
    assert.ok(!m.content.includes("<@123>"));
    assert.ok(m.content.includes("/actions/runs/100>"));
    assert.deepEqual(m.allowed_mentions, { parse: [], users: [] });
  });
});

describe("ledgerBody", () => {
  it("reads back as written, and lists what was told", () => {
    const ledger = { runs: { "100": { at: "2026-12-29T11:00:00Z", pair: "gpui-v1.143.0@0123456", told: true }, "101": { at: "2026-12-29T11:15:00Z", pair: "gpui-v1.143.0@0123456" }, "102": { at: "2026-12-29T11:30:00Z", told: true } } };
    const body = ledgerBody(ledger);
    assert.deepEqual(ledgerOf(body), ledger);
    assert.match(body, /^- `gpui-v1\.143\.0@0123456`：https:\/\/github\.com\/4rtofl\/Gasho\.iOS\/actions\/runs\/100$/m);
    assert.match(body, /^- https:\/\/github\.com\/4rtofl\/Gasho\.iOS\/actions\/runs\/102$/m);
    assert.doesNotMatch(body, /runs\/101/);
  });
  it("is empty with no comment", () => {
    assert.deepEqual(ledgerOf(undefined), { runs: {} });
  });
});

describe("the workflow that runs the watch", () => {
  const yml = readFileSync(new URL("../../.github/workflows/macos-main.yml", import.meta.url), "utf8");
  it("runs it in the job of the watch on main's macOS checks, whether that step failed or not, with the webhook and a token that may write the comment", () => {
    const step = /\n {6}- (?:name: .*\n {8})?run: node scripts\/ios-release\/main\.ts watch\n([\s\S]*?)(?=\n {6}- |\n*$)/.exec(yml);
    assert.ok(step, "a step runs scripts/ios-release/main.ts watch");
    const before = yml.slice(0, step.index);
    assert.match(before, /run: node scripts\/macos\/main\.ts watch/);
    assert.match(yml.slice(step.index).split("\n      - ")[1], /if: \$\{\{ !cancelled\(\) \}\}/);
    assert.match(step[1], /DISCORD_WEBHOOK_URL: \$\{\{ secrets\.STAGING_DISCORD_WEBHOOK_URL \}\}/);
    assert.match(step[1], /GH_TOKEN: \$\{\{ github\.token \}\}/);
    assert.match(yml, /issues: write/);
  });
});
