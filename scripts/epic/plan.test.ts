import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MARKER,
  acceptance,
  autoMergeStep,
  bumpOf,
  mergeableNow,
  nextSeries,
  parseVersions,
  versionsText,
  classify,
  commitMessage,
  isHandled,
  parentOfBranch,
  parseGitmodules,
  prBody,
  prTitle,
  targets,
  type SubIssue,
} from "./plan.ts";

const sub = (over: Partial<SubIssue> = {}): SubIssue => ({
  repo: "Gasho.Hub",
  number: 1,
  title: "t",
  state: "CLOSED",
  stateReason: "COMPLETED",
  defaultBranch: "main",
  closedAt: "2026-12-06T00:00:00Z",
  closer: { kind: "pull_request", number: 2, merged: true, baseRefName: "main", mergeCommit: "a".repeat(40), mergedAt: "2026-12-06T00:00:00Z" },
  ...over,
});

const submodules = [
  { path: "Gasho.Hub", repo: "Gasho.Hub" },
  { path: "Gasho.Web", repo: "Gasho.Web" },
];

describe("isHandled", () => {
  it("takes open parents with sub-issues and a bump:* label", () => {
    assert.equal(isHandled({ state: "open", labels: ["bump:minor"], subIssues: 2 }), true);
  });
  it("leaves the rest", () => {
    assert.equal(isHandled({ state: "open", labels: ["EpicGames"], subIssues: 2 }), false);
    assert.equal(isHandled({ state: "closed", labels: ["bump:minor"], subIssues: 2 }), false);
    assert.equal(isHandled({ state: "open", labels: ["bump:minor"], subIssues: 0 }), false);
  });
});

describe("parentOfBranch", () => {
  it("reads epic/<n> and nothing else", () => {
    assert.equal(parentOfBranch("epic/18"), 18);
    assert.equal(parentOfBranch("epic/0"), undefined);
    assert.equal(parentOfBranch("epic/18x"), undefined);
    assert.equal(parentOfBranch("triage-bot"), undefined);
  });
});

describe("parseGitmodules", () => {
  it("reads paths and repositories", () => {
    const text = `[submodule "Gasho.Hub"]\n\tpath = Gasho.Hub\n\turl = https://github.com/4rtofl/Gasho.Hub.git\n[submodule "x"]\n\tpath = libs/x\n\turl = git@github.com:4rtofl/X\n`;
    assert.deepEqual(parseGitmodules(text), [
      { path: "Gasho.Hub", repo: "Gasho.Hub" },
      { path: "libs/x", repo: "X" },
    ]);
  });
});

describe("classify", () => {
  it("counts a pull request merged into the default branch as done", () => {
    assert.deepEqual(classify(sub()), { kind: "done", commit: "a".repeat(40), at: "2026-12-06T00:00:00Z", pr: 2 });
  });
  it("does not count a pull request into another branch, or one not merged", () => {
    assert.equal(classify(sub({ closer: { kind: "pull_request", number: 2, merged: true, baseRefName: "dev", mergeCommit: "a" } })).kind, "closed_without_merge");
    assert.equal(classify(sub({ closer: { kind: "pull_request", number: 2, merged: false, baseRefName: "main" } })).kind, "closed_without_merge");
  });
  it("does not count an issue closed by a commit pushed to main: only a merged pull request counts", () => {
    assert.equal(classify(sub({ closer: { kind: "commit", oid: "b".repeat(40) } })).kind, "closed_without_merge");
  });
  it("leaves only not planned out: a duplicate still counts, and has no merged pull request", () => {
    assert.equal(classify(sub({ stateReason: "NOT_PLANNED", closer: undefined })).kind, "excluded");
    assert.equal(classify(sub({ stateReason: "DUPLICATE", closer: undefined })).kind, "closed_without_merge");
  });
  it("knows open and hand-closed ones", () => {
    assert.equal(classify(sub({ state: "OPEN", stateReason: null, closer: undefined })).kind, "open");
    assert.equal(classify(sub({ closer: undefined })).kind, "closed_without_merge");
  });
});

describe("targets", () => {
  it("moves each submodule to its last merged commit, and skips repositories that are not submodules", () => {
    const subs = [
      sub({ number: 1, closer: { kind: "pull_request", number: 10, merged: true, baseRefName: "main", mergeCommit: "1".repeat(40), mergedAt: "2026-12-01T00:00:00Z" } }),
      sub({ number: 2, closer: { kind: "pull_request", number: 11, merged: true, baseRefName: "main", mergeCommit: "2".repeat(40), mergedAt: "2026-12-03T00:00:00Z" } }),
      sub({ number: 3, closer: { kind: "pull_request", number: 12, merged: true, baseRefName: "main", mergeCommit: "3".repeat(40), mergedAt: "2026-12-02T00:00:00Z" } }),
      sub({ repo: "Gasho.Epic", number: 4 }),
      sub({ repo: "Gasho.Web", number: 5, state: "OPEN", stateReason: null, closer: undefined }),
    ];
    assert.deepEqual(targets(subs, submodules), [{ path: "Gasho.Hub", repo: "Gasho.Hub", commit: "2".repeat(40), pr: 11, issues: [1, 2, 3] }]);
  });
});

describe("acceptance", () => {
  it("passes when every counted sub-issue is done", () => {
    assert.equal(acceptance([sub(), sub({ number: 2, stateReason: "NOT_PLANNED", closer: undefined })]).state, "success");
  });
  it("waits while one is open", () => {
    assert.deepEqual(acceptance([sub(), sub({ number: 2, state: "OPEN", stateReason: null, closer: undefined })]), {
      state: "pending",
      description: "main に入った sub-issue：1/2",
    });
  });
  it("fails when one was closed without a merged pull request, or when nothing counts", () => {
    assert.equal(acceptance([sub({ closer: undefined })]).state, "failure");
    assert.equal(acceptance([sub(), sub({ number: 2, closer: { kind: "commit", oid: "b".repeat(40) } })]).state, "failure");
    assert.equal(acceptance([sub(), sub({ number: 2, stateReason: "DUPLICATE", closer: undefined })]).state, "failure");
    assert.equal(acceptance([sub({ stateReason: "NOT_PLANNED", closer: undefined })]).state, "failure");
  });
  it("keeps the description within GitHub's 140 characters", () => {
    const many = Array.from({ length: 30 }, (_, i) => sub({ number: 1000 + i, closer: undefined }));
    assert.ok(acceptance(many).description.length <= 140);
  });
});

describe("texts", () => {
  const parent = { number: 18, title: "[EpicGames] 画面に版を出す" };
  const changes = [{ path: "Gasho.Hub", repo: "Gasho.Hub", from: "0".repeat(40), to: "2".repeat(40), pr: 11 }];
  it("titles the pull request after the parent", () => {
    assert.equal(prTitle(parent), "submodule を更新する（#18）：画面に版を出す");
  });
  it("writes the same commit message for the same changes", () => {
    assert.equal(commitMessage(parent, changes), commitMessage(parent, [...changes]));
    assert.match(commitMessage(parent, changes), /^submodule を更新する: Gasho\.Hub（#18）\n/);
  });
  it("says so when nothing moves", () => {
    assert.match(commitMessage(parent, []), /^submodule を更新する: 進めるものは無い（#18）\n\n/);
  });
  it("closes the parent and checks off what is done", () => {
    const subs = [sub(), sub({ repo: "Gasho.Web", number: 5, title: "画面", state: "OPEN", stateReason: null, closer: undefined }), sub({ number: 6, title: "やめた", stateReason: "NOT_PLANNED", closer: undefined })];
    const body = prBody(parent, subs, changes, []);
    assert.ok(body.startsWith(MARKER));
    assert.match(body, /\nCloses #18\n/);
    assert.match(body, /- \[x\] 4rtofl\/Gasho\.Hub#1：t（4rtofl\/Gasho\.Hub#2 で main に入った）/);
    assert.match(body, /- \[ \] 4rtofl\/Gasho\.Web#5：画面\n/);
    assert.match(body, /- ~~4rtofl\/Gasho\.Hub#6：やめた~~/);
    assert.match(body, /\| Gasho\.Hub \| `0000000` \| \[`2222222`\]/);
  });
});

describe("versions.json", () => {
  it("reads the series and the issue, and writes them back the same", () => {
    const text = '{\n  "series": "1.3",\n  "issue": 6\n}\n';
    assert.deepEqual(parseVersions(text), { series: "1.3", issue: 6 });
    assert.equal(versionsText(parseVersions(text)), text);
  });
  it("refuses a series that is not x.y and a missing issue", () => {
    assert.throws(() => parseVersions('{"series": "1.3.0", "issue": 6}'));
    assert.throws(() => parseVersions('{"series": "1.3"}'));
  });
  it("matches the file on main", async () => {
    const { readFileSync } = await import("node:fs");
    const v = parseVersions(readFileSync(new URL("../../versions.json", import.meta.url), "utf8"));
    assert.match(v.series, /^\d+\.\d+$/);
  });
});

describe("bumpOf", () => {
  it("takes the largest bump", () => {
    assert.equal(bumpOf(["bump:patch", "bump:minor"]), "minor");
    assert.equal(bumpOf(["bump:major", "bump:minor"]), "major");
    assert.equal(bumpOf(["EpicGames"]), undefined);
  });
});

describe("nextSeries", () => {
  const now = { series: "1.3", issue: 6 };
  it("raises y for minor and x for major once the series came out", () => {
    assert.deepEqual(nextSeries(now, "minor", 20, true), { series: "1.4", issue: 20 });
    assert.deepEqual(nextSeries(now, "major", 20, true), { series: "2.0", issue: 20 });
    assert.deepEqual(nextSeries({ series: "2.0", issue: 20 }, "major", 21, true), { series: "3.0", issue: 21 });
  });
  it("keeps a series that has not come out for minor, and an x.0 for major", () => {
    assert.equal(nextSeries(now, "minor", 20, false), undefined);
    assert.equal(nextSeries({ series: "2.0", issue: 20 }, "major", 21, false), undefined);
    assert.equal(nextSeries({ series: "2.0", issue: 20 }, "minor", 21, false), undefined);
  });
  it("raises x for major even when an x.y has not come out", () => {
    assert.deepEqual(nextSeries({ series: "1.4", issue: 20 }, "major", 21, false), { series: "2.0", issue: 21 });
  });
  it("keeps it for patch and when this parent set it already", () => {
    assert.equal(nextSeries(now, "patch", 20, true), undefined);
    assert.equal(nextSeries(now, undefined, 20, true), undefined);
    assert.equal(nextSeries({ series: "1.4", issue: 20 }, "minor", 20, true), undefined);
  });
  it("puts the series in the commit and the body", () => {
    const parent = { number: 20, title: "t" };
    const series = { from: "1.3", to: "1.4" };
    assert.match(commitMessage(parent, [], series), /^submodule を更新し、系列を 1\.4 にする（#20）\n[\s\S]*versions\.json: 1\.3 → 1\.4/);
    assert.match(prBody(parent, [], [], [], series), /## 版の系列/);
    assert.doesNotMatch(prBody(parent, [], [], []), /## 版の系列/);
  });
});

describe("autoMergeStep", () => {
  const head = "c".repeat(40);
  const pr = (over: Partial<Parameters<typeof autoMergeStep>[0]> = {}) => ({ draft: false, headSha: head, autoMerge: false, ...over });

  it("turns auto-merge on when it is off and the head is the bot's commit", () => {
    assert.deepEqual(autoMergeStep(pr(), head), { kind: "enable" });
  });
  it("leaves auto-merge someone turned on already, whoever it was", () => {
    assert.equal(autoMergeStep(pr({ autoMerge: true, autoMergeBy: "4rna-y" }), head).kind, "leave");
    assert.equal(autoMergeStep(pr({ autoMerge: true, autoMergeBy: "gasho-triage" }), head).kind, "leave");
    assert.equal(autoMergeStep(pr({ autoMerge: true, autoMergeBy: "gasho-epic" }), head).kind, "leave");
  });
  it("leaves a draft: that is how a person holds the pull request back", () => {
    assert.equal(autoMergeStep(pr({ draft: true }), head).kind, "leave");
  });
  it("leaves a head the bot did not put there", () => {
    assert.equal(autoMergeStep(pr({ headSha: "d".repeat(40) }), head).kind, "leave");
  });
});

describe("mergeableNow", () => {
  it("knows GitHub's refusal of auto-merge for a pull request that can be merged already", () => {
    assert.equal(mergeableNow(new Error('GraphQL: Pull request Pull request is in clean status')), true);
    assert.equal(mergeableNow(new Error("GraphQL: Pull request is in unstable status")), true);
  });
  it("does not take other errors for it", () => {
    assert.equal(mergeableNow(new Error("GraphQL: Auto merge is not allowed for this repository")), false);
    assert.equal(mergeableNow(new Error("GraphQL: Pull request is in blocked status")), false);
  });
});
