import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MARKER,
  acceptance,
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
