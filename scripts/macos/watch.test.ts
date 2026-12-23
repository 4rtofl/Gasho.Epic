// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The watch on main's macOS checks (4rtofl/Gasho.Epic#1550) against a GitHub and a Discord made up in memory: what it
// tells, that it tells once, and what it leaves out.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GitHubError, type GitHub } from "../lib/github.ts";
import type { DiscordMessage } from "../staging/discord.ts";
import { failureMessage, failuresOf, ledgerBody, ledgerOf, LEDGER_ISSUE, sweep, type Job, type Run } from "./watch.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const SHA = "0123456789abcdef0123456789abcdef01234567";

const run = (o: Partial<Run> = {}): Run => ({
  id: 100,
  run_attempt: 1,
  event: "push",
  head_branch: "main",
  head_sha: SHA,
  display_title: "画面を直す（4rtofl/Gasho.Epic#1）",
  status: "completed",
  conclusion: "failure",
  created_at: "2026-12-23T11:00:00Z",
  html_url: `https://github.com/4rtofl/Gasho.Web/actions/runs/${o.id ?? 100}`,
  ...o,
});

// As GitHub answers (2026-12-23): a job no runner took has runner_id 0 (or null, when it never waited for one), no
// steps and the conclusion cancelled, though its run's conclusion may be failure.
const failed: Job = {
  id: 1,
  name: "macOS / update (darwin-arm64)",
  conclusion: "failure",
  labels: ["macos-15"],
  runner_id: 1000117573,
  steps: [
    { name: "Set up job", conclusion: "success" },
    { name: "go test", conclusion: "failure" },
    { name: "after", conclusion: "skipped" },
  ],
};
const noRunner: Job = { ...failed, id: 2, conclusion: "cancelled", runner_id: 0, steps: [] };
const superseded: Job = { ...failed, id: 3, conclusion: "cancelled", runner_id: null, steps: [] };
const stopped: Job = { ...failed, id: 4, conclusion: "cancelled", steps: [{ name: "go test", conclusion: "cancelled" }] };
const linux: Job = { ...failed, id: 5, name: "supersede", labels: ["ubuntu-latest"] };

/** A commit of main as GraphQL gives it, with the status a release leaves its own check of macOS in. */
const commit = (o: { state?: string; context?: string; createdAt?: string; oid?: string; run?: number } = {}) => ({
  oid: o.oid ?? SHA,
  messageHeadline: "画面を直す（4rtofl/Gasho.Epic#1）",
  status: {
    contexts: [
      { context: "epic-approved", state: "FAILURE", targetUrl: null, createdAt: "2026-12-23T11:00:00Z" },
      { context: o.context ?? "macOS (release)", state: o.state ?? "FAILURE", targetUrl: `https://github.com/4rtofl/Gasho.Web/actions/runs/${o.run ?? 900}`, createdAt: o.createdAt ?? "2026-12-23T11:00:00Z" },
    ],
  },
});
type Commit = Omit<ReturnType<typeof commit>, "status"> & { status: ReturnType<typeof commit>["status"] | null };

interface World {
  /** The commits of main by repository, or what reading them throws. */
  commits?: Record<string, Commit[]> | Error;
  /** The runs of macos.yml by repository; one not here has no macos.yml (404), and an Error is thrown. */
  runs: Record<string, Run[] | Error>;
  jobs?: Record<number, Job[] | Error>;
  annotations?: Record<number, string[]>;
  /** The comment of the bot's on LEDGER_ISSUE. */
  comment?: string;
  /** What the webhook answers, in turn; undefined is told. */
  discord?: (string | undefined)[];
}

function world(w: World) {
  const calls: string[] = [];
  const sent: DiscordMessage[] = [];
  const warnings: string[] = [];
  const gh = {
    async rest(method: string, path: string, body?: { body: string }): Promise<unknown> {
      calls.push(`${method} ${path.split("?")[0]}`);
      let m;
      if ((m = /^\/repos\/4rtofl\/(Gasho\.\w+)\/actions\/workflows\/macos\.yml\/runs\?(.*)$/.exec(path))) {
        const runs = w.runs[m[1]];
        if (!runs) throw new GitHubError(404, "Not Found");
        if (runs instanceof Error) throw runs;
        const q = new URLSearchParams(m[2]);
        assert.equal(q.get("branch"), "main");
        const from = Date.parse(q.get("created")!.replace(">=", ""));
        const page = Number(q.get("page"));
        return { workflow_runs: runs.filter((r) => Date.parse(r.created_at) >= from).slice((page - 1) * 100, page * 100) };
      }
      if ((m = /\/actions\/runs\/(\d+)\/jobs/.exec(path))) {
        const jobs = w.jobs?.[Number(m[1])] ?? [failed];
        if (jobs instanceof Error) throw jobs;
        return { jobs };
      }
      if (method === "POST" && path === `/repos/4rtofl/Gasho.Epic/issues/${LEDGER_ISSUE}/comments`) return (w.comment = body!.body), { id: 7 };
      if (method === "PATCH" && path === "/repos/4rtofl/Gasho.Epic/issues/comments/7") return void (w.comment = body!.body);
      throw new Error(`unexpected ${method} ${path}`);
    },
    async graphql(query: string): Promise<unknown> {
      calls.push("GET graphql");
      if (w.commits instanceof Error) throw w.commits;
      const commits = w.commits ?? {};
      const names = [...query.matchAll(/(\w+): repository\(owner: "4rtofl", name: "(Gasho\.\w+)"\)/g)];
      assert.equal(names.length, 3);
      return Object.fromEntries(names.map(([, alias, name]) => [alias, { defaultBranchRef: { target: { history: { nodes: commits[name] ?? [] } } } }]));
    },
    async all(path: string): Promise<unknown[]> {
      calls.push(`GET ${path}`);
      const m = /check-runs\/(\d+)\/annotations/.exec(path);
      if (m) return (w.annotations?.[Number(m[1])] ?? []).map((message) => ({ message }));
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
  const go = (now = NOW) => sweep({ gh, repo: "4rtofl/Gasho.Epic", now, post, log: () => {}, warn: (s) => void warnings.push(s) });
  return { calls, sent, warnings, go, w };
}

const writes = (calls: string[]) => calls.filter((c) => !c.startsWith("GET"));

describe("a failure of main's macOS checks (#1550, 1)", () => {
  for (const name of ["Gasho.GPUI", "Gasho.Hub", "Gasho.Web"]) {
    it(`tells Discord of ${name}, with the repository, the commit and the link to the run`, async () => {
      const t = world({ runs: { [name]: [run({ html_url: `https://github.com/4rtofl/${name}/actions/runs/100` })] } });
      assert.equal(await t.go(), true);
      assert.equal(t.sent.length, 1);
      const { content, allowed_mentions } = t.sent[0];
      assert.match(content, new RegExp(`${name.replace(".", "\\.")}(?!/)`));
      assert.match(content, /0123456/);
      assert.ok(content.includes(`<https://github.com/4rtofl/${name}/commit/${SHA}>`));
      assert.ok(content.includes(`<https://github.com/4rtofl/${name}/actions/runs/100>`));
      assert.match(content, /macOS \/ update \(darwin-arm64\).*go test/);
      assert.deepEqual(allowed_mentions, { parse: [], users: [] });
    });
  }
  it("tells of each run, the oldest first", async () => {
    const t = world({ runs: { "Gasho.Web": [run({ id: 102, created_at: "2026-12-23T11:30:00Z" }), run({ id: 101 })], "Gasho.Hub": [run({ id: 50, created_at: "2026-12-23T11:10:00Z" })] } });
    await t.go();
    assert.deepEqual(t.sent.map((m) => /runs\/(\d+)/.exec(m.content)![1]), ["101", "50", "102"]);
  });
  it("tells of a run by hand on main, and of none on another branch or of a pull request", async () => {
    const t = world({
      runs: { "Gasho.Web": [run({ id: 1, event: "workflow_dispatch" }), run({ id: 2, event: "workflow_dispatch", head_branch: "feat/1-x" }), run({ id: 3, event: "pull_request" })] },
    });
    await t.go();
    assert.equal(t.sent.length, 1);
    assert.match(t.sent[0].content, /runs\/1>/);
  });
  it("tells of a job past its time limit as such, not as failed", async () => {
    const t = world({ runs: { "Gasho.Hub": [run({ conclusion: "cancelled" })] }, jobs: { 100: [stopped] }, annotations: { 4: ["The job has exceeded the maximum execution time of 30m0s"] } });
    await t.go();
    assert.equal(t.sent.length, 1);
    assert.match(t.sent[0].content, /時間切れ/);
  });
  it("reads every page of the runs", async () => {
    const runs = Array.from({ length: 101 }, (_, i) => run({ id: 1000 + i, conclusion: i === 100 ? "failure" : "success" }));
    const t = world({ runs: { "Gasho.GPUI": runs } });
    await t.go();
    assert.equal(t.sent.length, 1);
  });
});

describe("the same run looked at twice (#1550, 2)", () => {
  it("is told once, and nothing is written the second time", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] } });
    await t.go();
    const before = t.calls.length;
    assert.equal(await t.go(NOW + 600_000), true);
    assert.equal(t.sent.length, 1);
    assert.deepEqual(writes(t.calls.slice(before)), []);
    // Nor are the run's jobs read again.
    assert.ok(!t.calls.slice(before).some((c) => c.includes("/jobs")));
  });
  it("is told once when it is run again and fails again", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] } });
    await t.go();
    t.w.runs["Gasho.Web"] = [run({ run_attempt: 2 })];
    await t.go();
    assert.equal(t.sent.length, 1);
  });
  it("is told once whatever the reading of the runs misses in between", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] } });
    await t.go();
    t.w.runs["Gasho.Web"] = [];
    await t.go();
    t.w.runs["Gasho.Web"] = [run()];
    await t.go();
    assert.equal(t.sent.length, 1);
  });
  it("is kept before Discord is told, so that a run cut short does not tell twice", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] } });
    let kept = false;
    const push = t.sent.push.bind(t.sent);
    t.sent.push = (...m) => ((kept = ledgerOf(t.w.comment).runs["Gasho.Web/100"]?.told !== undefined), push(...m));
    await t.go();
    assert.equal(kept, true);
  });
  it("is told again only when Discord did not take it", async () => {
    const t = world({ runs: { "Gasho.Web": [run()], "Gasho.Hub": [run({ id: 200, created_at: "2026-12-23T11:01:00Z" })] }, discord: ["HTTP 429"] });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 1);
    assert.equal(t.warnings.filter((s) => !s.includes("が無い")).length, 1);
    assert.equal(await t.go(), true);
    assert.deepEqual(t.sent.map((m) => /runs\/(\d+)/.exec(m.content)![1]), ["200", "100"]);
    await t.go();
    assert.equal(t.sent.length, 2);
  });
  it("does not tell when what was told cannot be read", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] }, comment: "<!-- gasho-macos-main {oops} -->" });
    await assert.rejects(t.go());
    assert.equal(t.sent.length, 0);
  });
});

describe("a run with no failed test (#1550, 3)", () => {
  const quiet = async (r: Partial<Run>, jobs: Job[]) => {
    const t = world({ runs: { "Gasho.GPUI": [run(r)] }, jobs: { 100: jobs } });
    assert.equal(await t.go(), true);
    assert.equal(t.sent.length, 0);
    return t;
  };
  it("is not told when no runner took the job, though the run's conclusion is failure", async () => {
    await quiet({ conclusion: "failure" }, [noRunner]);
  });
  it("is not told when it gave way to the next push", async () => {
    await quiet({ conclusion: "cancelled" }, [superseded]);
    await quiet({ conclusion: "cancelled" }, []);
  });
  it("is not told when a person stopped it", async () => {
    await quiet({ conclusion: "cancelled" }, [stopped]);
  });
  it("is not told when only a job that is not on macOS failed", async () => {
    await quiet({}, [linux, { ...failed, conclusion: "skipped", runner_id: null, steps: [] }]);
    await quiet({}, [linux, { ...failed, conclusion: "success" }]);
  });
  it("is not told, nor its jobs read, while it goes on or when it passed", async () => {
    for (const r of [{ status: "in_progress", conclusion: null }, { status: "queued", conclusion: null }, { conclusion: "success" }]) {
      const t = await quiet(r, [failed]);
      assert.ok(!t.calls.some((c) => c.includes("/jobs")));
    }
  });
  it("is not looked at again, until it is run again and a test fails", async () => {
    const t = await quiet({}, [noRunner]);
    const before = t.calls.length;
    await t.go();
    assert.ok(!t.calls.slice(before).some((c) => c.includes("/jobs")));
    t.w.runs["Gasho.GPUI"] = [run({ run_attempt: 2 })];
    t.w.jobs = { 100: [failed] };
    await t.go();
    assert.equal(t.sent.length, 1);
  });
});

describe("a commit whose macOS check failed in a release (#1550, 5)", () => {
  for (const [name, context] of [["Gasho.GPUI", "macOS (release)"], ["Gasho.Hub", "macos (release)"], ["Gasho.Web", "macOS (release)"]]) {
    it(`tells Discord of ${name}, in the same form, once`, async () => {
      const t = world({ runs: {}, commits: { [name]: [commit({ context })] } });
      assert.equal(await t.go(), true);
      assert.equal(await t.go(NOW + 600_000), true);
      assert.equal(t.sent.length, 1);
      const { content, allowed_mentions } = t.sent[0];
      assert.match(content, new RegExp(`${name.replace(".", "\\.")}(?!/)`));
      assert.match(content, /リリース/);
      assert.ok(content.includes(`<https://github.com/4rtofl/${name}/commit/${SHA}>`));
      assert.ok(content.includes("/actions/runs/900>"));
      assert.deepEqual(allowed_mentions, { parse: [], users: [] });
    });
  }
  it("is not told when it passed, goes on, or no release checked it", async () => {
    const t = world({ runs: {}, commits: { "Gasho.Web": [commit({ state: "SUCCESS" }), commit({ state: "PENDING" }), { ...commit(), status: null }, commit({ context: "macOS" })] } });
    assert.equal(await t.go(), true);
    assert.equal(t.sent.length, 0);
    assert.deepEqual(writes(t.calls), []);
  });
  it("is told once when it is checked again and fails again, however long after", async () => {
    const t = world({ runs: {}, commits: { "Gasho.Web": [commit()] } });
    await t.go();
    const day = 86_400_000;
    // Checked again two days later, then other commits fail, past the time the first was kept for.
    t.w.commits = { "Gasho.Web": [commit({ createdAt: "2026-12-25T11:00:00Z", run: 901 })] };
    await t.go(NOW + 2 * day);
    for (const d of [4.5, 4.9]) {
      t.w.commits = { "Gasho.Web": [commit({ createdAt: "2026-12-25T11:00:00Z", run: 901 }), commit({ oid: `${d === 4.5 ? "a" : "b"}`.repeat(40), createdAt: "2026-12-27T11:00:00Z" })] };
      await t.go(NOW + d * day);
    }
    assert.equal(t.sent.length, 3);
    assert.equal(t.sent.filter((m) => m.content.includes(SHA)).length, 1);
  });
  it("is not told of an old failure", async () => {
    const t = world({ runs: {}, commits: { "Gasho.Web": [commit({ createdAt: "2026-12-18T11:00:00Z" })] } });
    await t.go();
    assert.equal(t.sent.length, 0);
  });
  it("is told again only when Discord did not take it", async () => {
    const t = world({ runs: {}, commits: { "Gasho.Web": [commit()] }, discord: ["HTTP 500"] });
    assert.equal(await t.go(), false);
    assert.equal(await t.go(), true);
    await t.go();
    assert.equal(t.sent.length, 1);
  });
  it("does not stop main's from being told when it cannot be read", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] }, commits: new GitHubError(502, "bad") });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 1);
  });
});

describe("sweep", () => {
  it("goes on with the other repositories when one cannot be read, and says so", async () => {
    const t = world({ runs: { "Gasho.GPUI": new GitHubError(502, "bad"), "Gasho.Web": [run()] } });
    assert.equal(await t.go(), false);
    assert.equal(t.sent.length, 1);
    assert.equal(t.warnings.filter((s) => !s.includes("が無い")).length, 1);
  });
  it("looks again at a run whose jobs could not be read", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] }, jobs: { 100: new GitHubError(502, "bad") } });
    assert.equal(await t.go(), false);
    t.w.jobs = {};
    assert.equal(await t.go(), true);
    assert.equal(t.sent.length, 1);
  });
  it("warns of a repository without macos.yml, and goes on", async () => {
    const t = world({ runs: {} });
    assert.equal(await t.go(), true);
    assert.equal(t.warnings.length, 3);
    assert.deepEqual(writes(t.calls), []);
  });
  it("forgets the runs too old to be listed", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] } });
    await t.go();
    t.w.runs["Gasho.Web"] = [run({ id: 300, created_at: "2026-12-30T11:00:00Z" })];
    await t.go(Date.parse("2026-12-30T12:00:00Z"));
    assert.deepEqual(Object.keys(ledgerOf(t.w.comment).runs), ["Gasho.Web/300"]);
  });
  it("without a way to tell (plan), writes and tells nothing", async () => {
    const t = world({ runs: { "Gasho.Web": [run()] } });
    const lines: string[] = [];
    const gh = { rest: async (m: string, p: string) => (assert.equal(m, "GET"), p.includes("/jobs") ? { jobs: [failed] } : { workflow_runs: p.includes("Gasho.Web") ? [run()] : [] }), all: async () => [], graphql: async () => ({}) } as unknown as GitHub;
    assert.equal(await sweep({ gh, repo: "4rtofl/Gasho.Epic", now: NOW, log: (s) => void lines.push(s), warn: () => {} }), true);
    assert.ok(lines.some((l) => l.includes("Gasho.Web") && l.includes("runs/100")));
    assert.equal(t.sent.length, 0);
  });
});

describe("failuresOf", () => {
  it("names the steps that failed", () => {
    assert.deepEqual(failuresOf([failed, noRunner, linux], () => false), [{ job: failed.name, steps: ["go test"], timedOut: false }]);
  });
});

describe("failureMessage", () => {
  it("fits Discord and mentions no one, whatever the title says", () => {
    const m = failureMessage({ repo: "Gasho.Web", run: run({ display_title: `@everyone <@123> ${"長".repeat(3000)}\nx` }), failures: [{ job: "j", steps: [], timedOut: false }] });
    assert.ok(m.content.length <= 2000);
    assert.ok(!m.content.includes("@everyone"));
    assert.ok(!m.content.includes("<@123>"));
    assert.ok(m.content.includes("/actions/runs/100>"));
  });
});

describe("ledgerBody", () => {
  it("reads back as written, and lists what was told", () => {
    const ledger = { runs: { "Gasho.Web/100": { attempt: 1, at: "2026-12-23T11:00:00Z", told: "0123456" }, "Gasho.Hub/200": { attempt: 2, at: "2026-12-23T11:00:00Z" }, [`Gasho.GPUI/${SHA}`]: { attempt: 1, at: "2026-12-23T10:00:00Z", told: "0123456" } } };
    const body = ledgerBody(ledger);
    assert.deepEqual(ledgerOf(body), ledger);
    assert.match(body, /^- Gasho\.Web .*0123456.*https:\/\/github\.com\/4rtofl\/Gasho\.Web\/actions\/runs\/100$/m);
    assert.match(body, new RegExp(`^- Gasho\\.GPUI .*リリース.*https://github\\.com/4rtofl/Gasho\\.GPUI/commit/${SHA}$`, "m"));
    assert.doesNotMatch(body, /^- Gasho\.Hub/m);
  });
  it("is empty with no comment", () => {
    assert.deepEqual(ledgerOf(undefined), { runs: {} });
  });
});
