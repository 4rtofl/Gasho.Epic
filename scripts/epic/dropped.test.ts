// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ABSORBED_STEP, MAIN_STEP, MAX_JOB_READS, SWEPT_STEP, parseRunName, readDropped, rotate, targetOf, type Run } from "./dropped.ts";

const REPOS = ["Gasho.Epic", "Gasho.Hub", "Gasho.Web"];
const at = (time: string) => `2026-12-24T${time}Z`;
const NOW = Date.parse(at("15:00:00"));
const SELF = 900;

/** A run of epic.yml that waited and was cancelled by a newer one at `until`, but for what the test says. */
const run = (id: number, title: string, created: string, until: string, over: Partial<Run> = {}): Run => ({
  id,
  run_number: id,
  event: "repository_dispatch",
  status: "completed",
  conclusion: "cancelled",
  created_at: at(created),
  updated_at: at(until),
  display_title: title,
  head_branch: "main",
  head_repository: { full_name: "4rtofl/Gasho.Epic" },
  ...over,
});
/** One that went through the job `epic`. */
const ran = (id: number, title: string, created: string, until: string, over: Partial<Run> = {}) => run(id, title, created, until, { conclusion: "success", ...over });

type Step = { name: string; conclusion: string | null; started_at: string | null; completed_at?: string | null };
const mainStep = (time: string, conclusion: string | null = "success"): Step => ({ name: MAIN_STEP, conclusion, started_at: at(time), completed_at: at(time) });
/** The steps of a run that read the list at the time and tried all it took from it. */
const through = (time: string): Step[] => [mainStep(time), marker(ABSORBED_STEP, time)];
const marker = (name: string, time: string): Step => ({ name, conclusion: "success", started_at: at(time), completed_at: at(time) });

/** GitHub with these runs (newest first, as the API lists them) and the steps of the job `epic` by run. */
function api(runs: Run[], steps: Record<number, Step[]> = {}) {
  const asked: string[] = [];
  const sorted = [...runs].sort((a, b) => b.run_number - a.run_number);
  return {
    asked,
    jobReads: () => asked.filter((p) => p.includes("/jobs")).length,
    async rest<T>(_method: string, path: string): Promise<T> {
      asked.push(path);
      const jobs = /\/actions\/runs\/(\d+)\/jobs/.exec(path);
      if (jobs) return { jobs: [{ name: "other-pull-request", steps: [] }, { name: "epic", steps: steps[Number(jobs[1])] ?? [] }] } as T;
      const page = Number(/[?&]page=(\d+)/.exec(path)![1]);
      return { workflow_runs: sorted.slice((page - 1) * 100, page * 100) } as T;
    },
  };
}
const read = (a: ReturnType<typeof api>) => readDropped(a, { run: SELF, repos: REPOS, now: NOW });
const issue = (number: number, repo = "Gasho.Hub") => ({ kind: "issue", repo, number }) as const;

describe("parseRunName", () => {
  it("reads the names epic.yml gives its runs", () => {
    assert.deepEqual(parseRunName("Epic all", REPOS), { kind: "all" });
    assert.deepEqual(parseRunName("Epic main", REPOS), { kind: "main" });
    assert.deepEqual(parseRunName("Epic other", REPOS), { kind: "other" });
    assert.deepEqual(parseRunName("Epic epic/73", REPOS), { kind: "parent", parent: 73 });
    assert.deepEqual(parseRunName("Epic parent 73", REPOS), { kind: "parent", parent: 73 });
    assert.deepEqual(parseRunName("Epic parent #73", REPOS), { kind: "parent", parent: 73 });
    assert.deepEqual(parseRunName("Epic issue Gasho.Hub#5", REPOS), issue(5));
  });
  it("reads nothing else: no other form, no repository the bot does not know, nothing around the number", () => {
    const names = [
      "", "Epic", "sub-issue-changed", "submodule を更新する", "epic all", "Epic all ", "x Epic all", "Epic all\nEpic main",
      "Epic epic/", "Epic epic/0", "Epic epic/73x", "Epic epic/73/x", "Epic epic/-1", "Epic parent x", "Epic parent 1.5", "Epic parent 99999999999",
      "Epic issue Gasho.Hub#0", "Epic issue Gasho.Hub#", "Epic issue Gasho.Hub#5 #6", "Epic issue ../x#5", "Epic issue Chusai#5", "Epic issue gasho.hub#5", "Epic issue 4rtofl/Gasho.Hub#5",
    ];
    for (const n of names) assert.equal(parseRunName(n, REPOS), undefined, JSON.stringify(n));
  });
});

describe("targetOf", () => {
  it("reads a pull request's run by the branch GitHub says, not by the name: the pull request's own epic.yml gives that", () => {
    const pr = { event: "pull_request_review", head_branch: "epic/998" };
    assert.deepEqual(targetOf(run(1, "Epic issue Gasho.Hub#5", "14:00:00", "14:01:00", pr), REPOS), { kind: "parent", parent: 998 });
    assert.equal(targetOf(run(1, "Epic epic/73", "14:00:00", "14:01:00", { ...pr, head_branch: "feat/1" }), REPOS), undefined);
  });
  it("does not read the runs of a fork, nor those of another branch's epic.yml", () => {
    const fork = { full_name: "someone/Gasho.Epic" };
    assert.equal(targetOf(run(1, "Epic epic/73", "14:00:00", "14:01:00", { event: "pull_request", head_branch: "epic/73", head_repository: fork }), REPOS), undefined);
    assert.equal(targetOf(run(1, "Epic epic/73", "14:00:00", "14:01:00", { event: "pull_request", head_branch: "epic/73", head_repository: null }), REPOS), undefined);
    assert.equal(targetOf(run(1, "Epic epic/73", "14:00:00", "14:01:00", { event: "workflow_dispatch", head_branch: "feat/1" }), REPOS), undefined);
  });
});

describe("readDropped", () => {
  it("gives what was cancelled since the last run read the list, once each, the pull requests' first and then the oldest", async () => {
    const a = api(
      [
        ran(100, "Epic issue Gasho.Web#1", "14:00:00", "14:12:00"),
        run(101, "Epic issue Gasho.Hub#5", "14:11:00", "14:12:00"),
        run(102, "Epic issue Gasho.Hub#6", "14:12:00", "14:13:00"),
        run(103, "Epic issue Gasho.Hub#5", "14:13:00", "14:14:00"),
        run(104, "the title of the pull request", "14:14:00", "14:15:00", { event: "pull_request_review", head_branch: "epic/998" }),
      ],
      { 100: through("14:10:00") },
    );
    const d = await read(a);
    assert.deepEqual(d.targets, [{ kind: "parent", parent: 998 }, issue(5), issue(6)]);
    assert.equal(d.runs, 4);
    assert.equal(a.asked.length, 2, a.asked.join("\n"));
  });

  it("does not give again what the last run could read, nor lose what was cancelled while it read (the boundary)", async () => {
    const a = api(
      [
        run(90, "Epic issue Gasho.Hub#1", "14:00:00", "14:05:00"), // read by 100
        run(98, "Epic issue Gasho.Hub#2", "14:06:00", "14:09:59"), // just before it read: GitHub may not have listed it as cancelled yet
        run(99, "Epic issue Gasho.Hub#3", "14:06:59", "14:10:20"), // made before 100, cancelled after it read
        ran(100, "Epic issue Gasho.Web#1", "14:07:00", "14:12:00"),
        run(101, "Epic issue Gasho.Hub#4", "14:07:30", "14:08:30"), // made after 100, but cancelled while it waited for a runner: read by it
      ],
      { 100: through("14:10:00") },
    );
    assert.deepEqual((await read(a)).targets, [issue(2), issue(3)]);
  });

  it("leaves no gap over a chain of runs: each cancelled run is given to one of them at least", async () => {
    // A run every 7 s; each takes the slot of the one before. Those that read do so at these times.
    const reads = [300, 611, 1000, 1290];
    const clock = (s: number) => new Date(Date.parse(at("13:00:00")) + s * 1000).toISOString();
    const readers = reads.map((r, i) => ({ id: 1000 + i * 1000 + 999, r }));
    const dropped: Run[] = [];
    for (let s = 0; s < 1290; s += 7) {
      const id = 1000 + readers.filter((x) => x.r <= s).length * 1000 + ((s / 7) % 900);
      dropped.push(run(id, `Epic issue Gasho.Hub#${s + 1}`, "13:00:00", "13:00:00", { created_at: clock(s), updated_at: clock(s + 7) }));
    }
    const given = new Set<number>();
    for (const [i, me] of readers.entries()) {
      const before = readers.slice(0, i).map((x) => ({ ...ran(x.id, "Epic epic/1", "13:00:00", "13:00:00"), created_at: clock(x.r - 60), updated_at: clock(x.r + 30) }));
      // What GitHub lists at that time: what was cancelled in the last 3 s is not cancelled yet
      const listed = dropped.filter((d) => Date.parse(d.created_at) < Date.parse(clock(me.r))).map((d) => (Date.parse(d.updated_at) <= Date.parse(clock(me.r - 3)) ? d : { ...d, status: "pending", conclusion: null }));
      const steps = Object.fromEntries(readers.slice(0, i).map((x) => [x.id, [MAIN_STEP, ABSORBED_STEP].map((name) => ({ name, conclusion: "success", started_at: clock(x.r - 1) }))]));
      const got = await readDropped(api([...before, ...listed], steps), { run: me.id, repos: REPOS, now: Date.parse(clock(me.r)) });
      for (const t of got.targets) if (t.kind === "issue") given.add(t.number);
    }
    const missing = dropped.filter((d) => Date.parse(d.updated_at) <= Date.parse(clock(1290 - 3)) && !given.has(Number(d.display_title.split("#")[1])));
    assert.deepEqual(missing.map((d) => d.display_title), []);
  });

  it("goes further back past a run cancelled before it got a runner, one that fell over before main.ts, and one main.ts did not finish", async () => {
    const a = api(
      [
        ran(100, "Epic epic/1", "13:00:00", "13:12:00"),
        run(101, "Epic issue Gasho.Hub#1", "13:11:00", "13:20:00"),
        ran(102, "Epic epic/2", "13:20:00", "13:30:00", { conclusion: "failure" }), // main.ts failed before it was through
        run(103, "Epic issue Gasho.Hub#3", "13:25:00", "13:40:00"),
        ran(104, "Epic epic/4", "13:40:00", "13:50:00", { conclusion: "failure" }), // npm ci failed: its own parent is not done either
        run(105, "Epic issue Gasho.Hub#5", "13:50:00", "13:55:00"),
      ],
      { 100: through("13:10:00"), 102: [mainStep("13:21:00", "failure")], 104: [mainStep("13:41:00", "skipped")] },
    );
    assert.deepEqual((await read(a)).targets, [issue(1), issue(3), { kind: "parent", parent: 4 }, issue(5)]);
  });

  it("stops at a run that failed for a parent but went through all it had to: a parent that keeps failing is not given again and again", async () => {
    const a = api([run(99, "Epic epic/9", "13:00:00", "13:05:00"), ran(100, "Epic epic/1", "13:05:00", "13:12:00", { conclusion: "failure" }), run(101, "Epic epic/2", "13:12:00", "13:20:00")], {
      100: [mainStep("13:10:00", "failure"), marker(ABSORBED_STEP, "13:11:00")],
    });
    assert.deepEqual((await read(a)).targets, [{ kind: "parent", parent: 2 }]);
  });

  it("goes further back past a run that ended well without having read the list, or stopped at the API's limit", async () => {
    const a = api([ran(100, "Epic epic/1", "13:00:00", "13:12:00"), run(101, "Epic epic/7", "13:12:00", "13:20:00"), ran(102, "Epic epic/2", "13:20:00", "13:31:00")], { 100: through("13:10:00"), 102: [mainStep("13:30:00")] });
    assert.deepEqual((await read(a)).targets, [{ kind: "parent", parent: 7 }]);
  });

  it("gives a run that ran out of time (GitHub calls it cancelled too) or that a person cancelled as the others, and goes back past it", async () => {
    const a = api([ran(100, "Epic epic/1", "13:00:00", "13:12:00"), run(101, "Epic epic/7", "13:12:00", "13:30:00"), run(102, "Epic epic/8", "13:30:00", "13:41:00", { conclusion: "timed_out" })], {
      100: through("13:10:00"),
      101: [mainStep("13:15:00", "cancelled")],
    });
    assert.deepEqual((await read(a)).targets, [{ kind: "parent", parent: 7 }, { kind: "parent", parent: 8 }]);
  });

  it("takes for the last run one still going on: its automatic review runs after the job epic", async () => {
    const a = api([run(99, "Epic epic/9", "13:00:00", "13:05:00"), ran(100, "Epic epic/1", "13:05:00", "13:12:00", { status: "in_progress", conclusion: null }), run(101, "Epic epic/2", "13:12:00", "13:20:00")], { 100: through("13:10:00") });
    assert.deepEqual((await read(a)).targets, [{ kind: "parent", parent: 2 }]);
  });

  it("gives nothing for skipped runs, runs still waiting, itself, runs for other pull requests and names it cannot read", async () => {
    const a = api([
      run(101, "Epic epic/1", "14:00:00", "14:01:00", { conclusion: "skipped" }),
      run(102, "Epic epic/2", "14:00:00", "14:01:00", { status: "pending", conclusion: null }),
      run(SELF, "Epic epic/3", "14:00:00", "14:01:00"),
      run(104, "Epic other", "14:00:00", "14:01:00"),
      run(105, "Epic epic/5; rm -rf", "14:00:00", "14:01:00"),
      ran(106, "Epic other", "14:02:00", "14:03:00"),
    ]);
    const d = await read(a);
    assert.deepEqual(d.targets, []);
    assert.equal(d.runs, 0);
    assert.equal(a.jobReads(), 0, "a run for another pull request is not the last run");
  });

  it("reads the next page while the last run is not on the first, and a bounded number of runs' jobs", async () => {
    const many = Array.from({ length: 150 }, (_, i) => run(200 + i, `Epic issue Gasho.Hub#${i + 1}`, "14:00:00", "14:30:00"));
    const a = api([ran(100, "Epic epic/1", "13:00:00", "13:12:00"), ...many], { 100: through("13:10:00") });
    assert.equal((await read(a)).targets.length, 150);
    assert.equal(a.asked.length, 3);

    // None of the last runs got to main.ts: it stops looking, and gives all that was cancelled since the next one was made
    const failed = Array.from({ length: 8 }, (_, i) => ran(300 + 10 * i, `Epic epic/${i + 1}`, `13:${10 + i}:00`, `13:${10 + i}:30`, { conclusion: "failure" }));
    const b = api([...failed, run(301, "Epic issue Gasho.Hub#9", "13:10:10", "13:10:20"), run(331, "Epic issue Gasho.Hub#5", "13:13:05", "13:13:50")]);
    const d = await read(b);
    assert.equal(b.jobReads(), MAX_JOB_READS);
    assert.deepEqual(d.targets.filter((t) => t.kind === "issue"), [issue(5)]);
  });

  it("says that main moved", async () => {
    const a = api([ran(100, "Epic epic/1", "14:00:00", "14:12:00"), run(101, "Epic main", "14:12:00", "14:13:00", { event: "push" })], { 100: through("14:10:00") });
    const d = await read(a);
    assert.deepEqual([d.main, d.sweep, d.targets], [true, "none", []]);
  });

  describe("a dropped sweep of every parent", () => {
    const sweep = run(150, "Epic all", "14:50:00", "14:51:00", { event: "workflow_dispatch" });
    it("is taken on when the last sweep is 30 minutes ago or more", async () => {
      const a = api([ran(90, "Epic all", "14:20:00", "14:29:00", { event: "workflow_dispatch" }), ran(100, "Epic epic/1", "14:40:00", "14:46:00"), sweep], { 100: through("14:45:00") });
      assert.equal((await read(a)).sweep, "due");
    });
    it("is left when a sweep ended in the last 30 minutes", async () => {
      const a = api([ran(90, "Epic all", "14:30:00", "14:39:00", { event: "workflow_dispatch" }), ran(100, "Epic epic/1", "14:40:00", "14:46:00"), sweep], { 100: through("14:45:00") });
      assert.equal((await read(a)).sweep, "recent");
    });
    it("is left when another run took one on in the last 30 minutes, which only its steps tell", async () => {
      const runs = [ran(90, "Epic epic/2", "14:30:00", "14:39:00"), ran(100, "Epic epic/1", "14:40:00", "14:46:00"), sweep];
      const swept = { 90: [...through("14:33:00"), marker(SWEPT_STEP, "14:39:00")], 100: through("14:45:00") };
      assert.equal((await read(api(runs, swept))).sweep, "recent");
      assert.equal((await read(api(runs, { ...swept, 90: through("14:33:00") }))).sweep, "due");
    });
    it("is nothing to do when none was dropped, and then no more jobs are read", async () => {
      const a = api([ran(90, "Epic epic/2", "14:30:00", "14:39:00"), ran(100, "Epic epic/1", "14:40:00", "14:46:00")], { 100: through("14:45:00") });
      assert.equal((await read(a)).sweep, "none");
      assert.equal(a.jobReads(), 1);
    });
  });
});

describe("rotate", () => {
  it("starts at another parent by the run's number, so that a sweep cut short does not leave the same ones each time", () => {
    assert.deepEqual(rotate([1, 2, 3], 0), [1, 2, 3]);
    assert.deepEqual(rotate([1, 2, 3], 4), [2, 3, 1]);
    assert.deepEqual(rotate([], 4), []);
  });
});
