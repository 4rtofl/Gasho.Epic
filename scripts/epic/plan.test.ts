// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { sameContent } from "./content.ts";
import { REVERT_WAIT_NOTE } from "./revert.ts";
import {
  MARKER,
  acceptance,
  autoMergeStep,
  bumpOf,
  closedBotPull,
  closedPullStep,
  mergeableNow,
  nextSeries,
  APP_RELEASES,
  parseVersions,
  versionsText,
  classify,
  commitMessage,
  epicIssueOfUrl,
  approvalOf,
  assigneesQuery,
  assigneesToAdd,
  gate,
  isCandidate,
  isHead,
  keptBase,
  markReady,
  needsApproval,
  parentStance,
  parseCodeowners,
  reviewersToRequest,
  issueParents,
  scopeOf,
  parentOfBranch,
  parseAssignees,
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

describe("isCandidate", () => {
  const p = (over: Partial<Parameters<typeof isCandidate>[0]> = {}) => ({ state: "open", title: "t", labels: ["bump:minor"], subIssues: 2, declared: false, ...over });
  it("takes open parents with sub-issues, with or without a bump:* label, and parents that declared their size (#618)", () => {
    assert.equal(isCandidate(p()), true);
    assert.equal(isCandidate(p({ labels: [] })), true);
    assert.equal(isCandidate(p({ subIssues: 0, declared: true })), true);
  });
  it("leaves the rest", () => {
    assert.equal(isCandidate(p({ labels: ["EpicGames"] })), false);
    assert.equal(isCandidate(p({ title: "[EpicGames] x" })), false);
    assert.equal(isCandidate(p({ state: "closed" })), false);
    assert.equal(isCandidate(p({ subIssues: 0 })), false);
    assert.equal(isCandidate(p({ subIssues: 0, labels: ["triage"] })), false);
    assert.equal(isCandidate(p({ subIssues: 0, declared: true, labels: ["EpicGames"] })), false);
  });
});

describe("closedBotPull", () => {
  const pull = (body: string | null, state: string, merged_at: string | null = null) => ({ body, state, merged_at });
  const bot = `${MARKER}\nCloses #68`;
  it("stops a new pull request when the bot's latest was closed without merging", () => {
    const closed = pull(bot, "closed");
    assert.equal(closedBotPull([closed]), closed);
    assert.equal(closedBotPull([pull("by hand", "closed"), closed]), closed);
  });
  it("leaves out a pull request a person opened on epic/<n> and closed (#68, #69)", () => {
    assert.equal(closedBotPull([pull("by hand", "closed")]), undefined);
    assert.equal(closedBotPull([pull(null, "closed")]), undefined);
    assert.equal(closedBotPull([]), undefined);
  });
  it("does not stop one when the bot's latest was merged or is open", () => {
    assert.equal(closedBotPull([pull(bot, "closed", "2026-12-07T00:00:00Z"), pull(bot, "closed")]), undefined);
    assert.equal(closedBotPull([pull(bot, "open"), pull(bot, "closed")]), undefined);
  });
});

describe("parentStance", () => {
  const p = (over: Partial<Parameters<typeof parentStance>[0]> = {}) => ({ state: "open", stateReason: null, title: "t", labels: ["bump:minor"], subRepos: ["Gasho.Hub", "Gasho.Epic"], declared: false, ...over });
  it("handles an open parent with a sub-issue in another repository, and one that declared its size (#618)", () => {
    assert.deepEqual(parentStance(p()), { kind: "handled" });
    assert.deepEqual(parentStance(p({ declared: true, subRepos: [] })), { kind: "handled" });
  });
  it("closes the draft of a parent of Gasho.Epic only, of an [EpicGames] parent and of one closed as not planned", () => {
    assert.equal(parentStance(p({ subRepos: ["Gasho.Epic"] })).kind, "close");
    assert.equal(parentStance(p({ labels: ["EpicGames"] })).kind, "close");
    assert.equal(parentStance(p({ title: "[EpicGames] x", labels: [] })).kind, "close");
    assert.equal(parentStance(p({ state: "closed", stateReason: "not_planned" })).kind, "close");
  });
  it("handles a parent of Gasho.Epic only that has site, so that it waits for the site's pull request (#1761)", () => {
    assert.deepEqual(parentStance(p({ labels: ["bump:patch", "site"], subRepos: ["Gasho.Epic"] })), { kind: "handled" });
    assert.deepEqual(parentStance(p({ labels: ["bump:patch", "site"], subRepos: ["Gasho.Epic", "Gasho"] })), { kind: "handled" });
    assert.equal(parentStance(p({ labels: ["EpicGames", "site"], subRepos: ["Gasho.Epic"] })).kind, "close");
  });
  it("handles a parent with a sub-issue the App may not read: it is in another repository (#1761)", () => {
    assert.deepEqual(parentStance(p({ subRepos: ["Gasho.Epic"], refused: 1 })), { kind: "handled" });
    assert.deepEqual(parentStance(p({ subRepos: [], refused: 1 })), { kind: "handled" });
    assert.equal(parentStance(p({ subRepos: ["Gasho.Epic"], refused: 0 })).kind, "close");
  });
  it("skips a parent closed as completed, and an issue with no sub-issues that declared nothing (a bot's, an old one)", () => {
    assert.equal(parentStance(p({ state: "closed", stateReason: "completed" })).kind, "skip");
    assert.equal(parentStance(p({ subRepos: [] })).kind, "skip");
    assert.equal(parentStance(p({ labels: ["triage"], subRepos: [] })).kind, "skip");
    assert.equal(parentStance(p({ declared: true, labels: ["EpicGames"], subRepos: [] })).kind, "close");
  });
});

describe("closedPullStep", () => {
  const bot = "gasho-epic[bot]";
  const handled = { kind: "handled" } as const;
  it("reopens the draft the bot closed itself, once the parent has a pull request again (#816)", () => {
    assert.deepEqual(closedPullStep({ author: bot, closedBy: bot }, handled), { kind: "reopen" });
    assert.deepEqual(closedPullStep({ author: bot, closedBy: "Gasho-Epic[bot]" }, handled), { kind: "reopen" });
  });
  it("leaves one a person or another bot closed (#68), and one whose closer is not known", () => {
    assert.equal(closedPullStep({ author: bot, closedBy: "4rna-y" }, handled).kind, "leave");
    assert.equal(closedPullStep({ author: bot, closedBy: "other[bot]" }, handled).kind, "leave");
    assert.equal(closedPullStep({ author: bot, closedBy: null }, handled).kind, "leave");
    assert.equal(closedPullStep({ author: bot, closedBy: undefined }, handled).kind, "leave");
    assert.equal(closedPullStep({ author: "", closedBy: "" }, handled).kind, "leave");
  });
  it("leaves the bot's own when the parent gets no pull request (close, skip)", () => {
    const close = parentStance({ state: "open", title: "t", labels: [], subRepos: ["Gasho.Epic"], declared: true });
    assert.equal(close.kind, "close");
    assert.equal(closedPullStep({ author: bot, closedBy: bot }, close).kind, "leave");
    assert.equal(closedPullStep({ author: bot, closedBy: bot }, { kind: "skip", why: "親が閉じている" }).kind, "leave");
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
    assert.equal(classify(sub({ closer: { kind: "commit", oid: "b".repeat(40), pulls: [] } })).kind, "closed_without_merge");
  });
  it("counts a closer that is the merge commit of a pull request merged into the default branch, as that pull request (#234)", () => {
    // Gasho.Daemon#148: closed by #155, with #155's merge commit recorded as the closer
    const oid = "dbd9b74b0a3d2a11683351e72e1dad6495fc5220";
    const pulls = [
      { kind: "pull_request" as const, number: 160, merged: false, baseRefName: "main" },
      { kind: "pull_request" as const, number: 155, merged: true, baseRefName: "main", mergeCommit: oid, mergedAt: "2026-12-08T13:49:54Z" },
    ];
    assert.deepEqual(classify(sub({ closedAt: "2026-12-08T13:49:56Z", closer: { kind: "commit", oid, pulls } })), {
      kind: "done",
      commit: oid,
      at: "2026-12-08T13:49:54Z",
      pr: 155,
    });
  });
  it("does not count a commit whose pull requests did not merge it into the default branch", () => {
    const oid = "b".repeat(40);
    const closer = (p: object) => ({ kind: "commit" as const, oid, pulls: [{ kind: "pull_request" as const, number: 7, merged: true, baseRefName: "main", mergeCommit: oid, ...p }] });
    // the commit is only in the pull request (a later merge commit), into another branch, or the pull request is open
    assert.equal(classify(sub({ closer: closer({ mergeCommit: "c".repeat(40) }) })).kind, "closed_without_merge");
    assert.equal(classify(sub({ closer: closer({ baseRefName: "dev" }) })).kind, "closed_without_merge");
    assert.equal(classify(sub({ closer: closer({ merged: false, mergeCommit: undefined }) })).kind, "closed_without_merge");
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
  it("moves Gasho.Senju by the .gitmodules of this repository (#784)", () => {
    const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));
    const done = sub({ repo: "Gasho.Senju", number: 7, closer: { kind: "pull_request", number: 8, merged: true, baseRefName: "main", mergeCommit: "4".repeat(40), mergedAt: "2026-12-16T00:00:00Z" } });
    assert.deepEqual(targets([done], real), [{ path: "Gasho.Senju", repo: "Gasho.Senju", commit: "4".repeat(40), pr: 8, issues: [7] }]);
  });
  it("moves Gasho.Installer by the .gitmodules of this repository (#1066)", () => {
    const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));
    const done = sub({ repo: "Gasho.Installer", number: 2, closer: { kind: "pull_request", number: 3, merged: true, baseRefName: "main", mergeCommit: "5".repeat(40), mergedAt: "2026-12-19T00:00:00Z" } });
    assert.deepEqual(targets([done], real), [{ path: "Gasho.Installer", repo: "Gasho.Installer", commit: "5".repeat(40), pr: 3, issues: [2] }]);
  });
  it("moves Gasho.iOS by the .gitmodules of this repository (#1170)", () => {
    const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));
    const done = sub({ repo: "Gasho.iOS", number: 3, closer: { kind: "pull_request", number: 4, merged: true, baseRefName: "main", mergeCommit: "6".repeat(40), mergedAt: "2026-12-20T00:00:00Z" } });
    assert.deepEqual(targets([done], real), [{ path: "Gasho.iOS", repo: "Gasho.iOS", commit: "6".repeat(40), pr: 4, issues: [3] }]);
  });
  it("moves Gasho.Android by the .gitmodules of this repository (#1769)", () => {
    const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));
    const done = sub({ repo: "Gasho.Android", number: 1, closer: { kind: "pull_request", number: 3, merged: true, baseRefName: "main", mergeCommit: "7".repeat(40), mergedAt: "2026-12-25T00:00:00Z" } });
    assert.deepEqual(targets([done], real), [{ path: "Gasho.Android", repo: "Gasho.Android", commit: "7".repeat(40), pr: 3, issues: [1] }]);
  });
});

// Gasho.Web is out of the submodules, and the parents that have a sub-issue there go on (#1743, condition 2).
describe("a parent with a sub-issue in a repository that is no longer a submodule (#1743)", () => {
  const real = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8"));
  const web = sub({ repo: "Gasho.Web", number: 452, title: "README を記録用にする", closer: { kind: "pull_request", number: 471, merged: true, baseRefName: "main", mergeCommit: "7".repeat(40), mergedAt: "2027-01-01T00:00:00Z" } });
  const hub = sub({ number: 421, closer: { kind: "pull_request", number: 430, merged: true, baseRefName: "main", mergeCommit: "8".repeat(40), mergedAt: "2027-01-01T00:00:00Z" } });

  it("is handled, and moves the gitlinks of the others only", () => {
    assert.deepEqual(parentStance({ state: "open", stateReason: null, title: "t", labels: ["bump:patch"], subRepos: ["Gasho.Web", "Gasho.Hub"], declared: false }), { kind: "handled" });
    assert.deepEqual(targets([web, hub], real), [{ path: "Gasho.Hub", repo: "Gasho.Hub", commit: "8".repeat(40), pr: 430, issues: [421] }]);
    assert.deepEqual(targets([web], real), []);
  });
  it("counts that sub-issue as on main, and waits for it while it is open", () => {
    assert.equal(acceptance([web, hub]).state, "success");
    assert.deepEqual(acceptance([{ ...web, state: "OPEN", stateReason: null, closer: undefined }, hub]), { state: "pending", description: "main に入った sub-issue：1/2" });
  });
  it("lists it in the pull request as done, with no row for its submodule", () => {
    const body = prBody({ number: 1021, title: "t" }, [web, hub], [{ path: "Gasho.Hub", repo: "Gasho.Hub", from: "0".repeat(40), to: "8".repeat(40), pr: 430 }], [], undefined, "patch");
    assert.match(body, /- \[x\] 4rtofl\/Gasho\.Web#452：README を記録用にする（4rtofl\/Gasho\.Web#471 で main に入った）/);
    assert.match(body, /\| Gasho\.Hub \| /);
    assert.doesNotMatch(body, /\| Gasho\.Web \|/);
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
  it("waits for triage while there is no sub-issue", () => {
    assert.equal(acceptance([]).state, "pending");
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
    assert.equal(prTitle(parent), "画面に版を出す（#18）");
    assert.equal(prTitle({ number: 165, title: "ホームに出す通知の種類を、設定で選べるようにする" }), "ホームに出す通知の種類を、設定で選べるようにする（#165）");
    const long = prTitle({ number: 1, title: "あ".repeat(300) });
    assert.equal(long.length, 200);
    assert.ok(long.endsWith("…（#1）"));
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
    assert.match(body, /`hold` のラベル/);
  });
  it("says how it merges: patch on its own, minor and major after an approval", () => {
    assert.match(prBody(parent, [sub()], [], [], undefined, "patch"), /`bump:patch` なので、Draft が外れたあと/);
    // #1741: the bump:* alone says so
    for (const bump of ["minor", "major"]) {
      const body = prBody(parent, [sub()], [], [], undefined, bump);
      assert.match(body, new RegExp(`\`bump:${bump}\` なので、sub-issue がすべて main に入ると、bot が CODEOWNERS にレビューを依頼します。\`epic-acceptance\` は、今の中身に CODEOWNERS の Approve が付くまで通りません。`));
      assert.doesNotMatch(body, /review:|ui-ux|自動レビュー|振り分け|Org の人/);
    }
    assert.match(prBody(parent, [sub()], [], []), /`bump:\*` がまだ無いので、sub-issue がすべて main に入ると、bot が CODEOWNERS にレビューを依頼します/);
    assert.doesNotMatch(prBody(parent, [sub()], [], [], undefined, "patch"), /CODEOWNERS|review:/);
    // #1741: the screenshots do not hold it back
    const shots = prBody(parent, [sub()], [], [], undefined, "patch", { shots: { section: "## スクリーンショット\n\nS" } });
    assert.match(shots, /## スクリーンショット\n\nS[\s\S]*## マージ/);
    assert.doesNotMatch(shots, /スクリーンショットも/);
    assert.match(prBody(parent, [], [], []), /sub-issue はまだありません/);
  });
  it("says it waits for the reverts, whatever the bump:*, without asking bump:patch for an approval (#899)", () => {
    const carry = { section: "### 一緒に出るほかの変更", wait: REVERT_WAIT_NOTE, earlier: [] };
    const wait = /revert した sub PR を、その revert なしで運ぶので（上の「一緒に出るほかの変更」）、マージしません。この PR の承認があっても、`bump:patch` でも、`epic-acceptance` は通りません。/;
    const patch = prBody(parent, [sub()], [], [], undefined, "patch", { carry });
    assert.match(patch, /## マージ[\s\S]*`bump:patch` なので、Draft が外れたあと[\s\S]*revert した sub PR を/);
    assert.match(patch, wait);
    assert.doesNotMatch(patch, /CODEOWNERS にレビューを依頼|自動レビュー|carry:ok/);
    assert.match(prBody(parent, [sub()], [], [], undefined, "minor", { carry }), wait);
    assert.doesNotMatch(prBody(parent, [sub()], [], [], undefined, "patch", { carry: { ...carry, wait: undefined } }), /revert なしで運ぶ/);
  });

  it("condition 9: says that an approval still counts when Chusai alone pushed since, and not when anyone else did (#1939)", () => {
    const body = prBody(parent, [sub()], [], [], undefined, "minor", { premerge: { readiness: [], diverged: [] } });
    const merge = body.slice(body.indexOf("## マージ"));
    assert.match(merge, /Approve のあとに sub PR へ push したのが Chusai だけなら、衝突を解いて差分が変わっても、前の Approve を数えます/);
    assert.match(merge, /解いたコミットは、この PR のコメントに並べます/);
    assert.match(merge, /Chusai のほかの人や bot が push して差分が変わったら、Approve し直します/);
    assert.doesNotMatch(merge, /衝突を解いて差分が変わったら、Approve し直します/);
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
  it("tells a series came out by gasho-daemon and gasho-hub only, never by Gasho.Senju (#822), nor by gasho-web, which is retired (#1743)", () => {
    // Gasho.Senju puts out <series>.0 at its first release, whatever the others did: were it counted,
    // a bump:minor after it would raise the series before gasho-daemon put out <series>.0, and that version would be
    // skipped.
    assert.deepEqual(APP_RELEASES.map((a) => a.repo), ["Gasho.Daemon", "Gasho.Hub"]);
  });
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
  it("leaves a draft: the bot marks it ready once every sub-issue is on main", () => {
    assert.equal(autoMergeStep(pr({ draft: true }), head).kind, "leave");
  });
  it("holds back with the hold label: no auto-merge, and auto-merge on already goes off", () => {
    assert.equal(autoMergeStep(pr({ hold: true }), head).kind, "leave");
    assert.equal(autoMergeStep(pr({ hold: true, autoMerge: true, autoMergeBy: "gasho-epic" }), head).kind, "disable");
  });
  it("leaves a head the bot did not put there", () => {
    assert.equal(autoMergeStep(pr({ headSha: "d".repeat(40) }), head).kind, "leave");
  });
});

describe("keptBase", () => {
  const parent = { number: 73, title: "parent" };
  const change = { path: "Gasho.Hub", repo: "Gasho.Hub", from: "a".repeat(40), to: "b".repeat(40), pr: 6 };
  const message = commitMessage(parent, [change]);
  const head = { sha: "9".repeat(40), tree: "8".repeat(40), parents: ["7".repeat(40)], message };
  const stays = { leavesDraft: false };

  it("a pull request that moves the same things may stay on the commit its head is on, draft or not (#1567, #1808)", () => {
    assert.equal(keptBase(stays, head, message), "7".repeat(40));
  });

  it("not once what it moves changed: the submodule's from or to, or the series", () => {
    assert.equal(keptBase(stays, head, commitMessage(parent, [{ ...change, from: "c".repeat(40) }])), undefined);
    assert.equal(keptBase(stays, head, commitMessage(parent, [{ ...change, to: "c".repeat(40) }])), undefined);
    assert.equal(keptBase(stays, head, commitMessage(parent, [change], { from: "1.4", to: "1.5" })), undefined);
    const series = commitMessage(parent, [], { from: "1.4", to: "1.5" });
    assert.equal(keptBase(stays, { ...head, message: series }, commitMessage(parent, [], { from: "1.5", to: "1.6" })), undefined);
  });

  it("not in the run that marks it ready, nor with no pull request or branch yet", () => {
    assert.equal(keptBase({ leavesDraft: true }, head, message), undefined);
    assert.equal(keptBase(undefined, head, message), undefined);
    assert.equal(keptBase(stays, undefined, message), undefined);
  });

  it("not a head a person pushed: another message, or a merge", () => {
    assert.equal(keptBase(stays, { ...head, message: "by hand" }, message), undefined);
    assert.equal(keptBase(stays, { ...head, parents: ["7".repeat(40), "6".repeat(40)] }, message), undefined);
  });
});

describe("isHead", () => {
  const want = { base: "7".repeat(40), tree: "8".repeat(40), message: "m" };
  const head = { sha: "9".repeat(40), tree: want.tree, parents: [want.base], message: "m" };

  it("the commit the bot would write: the base, the tree and the message, all three (#1567)", () => {
    assert.equal(isHead(head, want), true);
    assert.equal(isHead(undefined, want), false);
    assert.equal(isHead({ ...head, tree: "1".repeat(40) }, want), false, "amended with its message");
    assert.equal(isHead({ ...head, parents: ["1".repeat(40)] }, want), false);
    assert.equal(isHead({ ...head, parents: [want.base, "1".repeat(40)] }, want), false);
    assert.equal(isHead({ ...head, message: "n" }, want), false);
  });
});

describe("markReady", () => {
  const done = { state: "success" as const, description: "" };
  it("marks the draft ready once every sub-issue is on main, unless held", () => {
    assert.equal(markReady({ draft: true, hold: false }, done), true);
    assert.equal(markReady({ draft: true, hold: true }, done), false);
    assert.equal(markReady({ draft: true, hold: false }, { state: "pending", description: "" }), false);
    assert.equal(markReady({ draft: false, hold: false }, done), false);
  });
});

describe("approval", () => {
  const head = "c".repeat(40);
  const old = "d".repeat(40);
  const done = { state: "success" as const, description: "すべての sub-issue が main に入った（2/2）" };
  it("needs an approval for all but bump:patch", () => {
    assert.equal(needsApproval("patch"), false);
    assert.equal(needsApproval("minor"), true);
    assert.equal(needsApproval("major"), true);
    assert.equal(needsApproval(undefined), true);
  });
  it("reads the users of the last rule for every file in CODEOWNERS", () => {
    assert.deepEqual(parseCodeowners("# owners\n* @someone\n\n* @4rna-y @4rtofl/team # comment\ndocs/ @x\n"), ["4rna-y"]);
    assert.deepEqual(parseCodeowners(""), []);
  });
  it("skips the lines with no owner for what the Epic pull request changes (#301)", () => {
    const owners = "# 既定のレビュアー\n* @4rna-y\n";
    const cleared = `${owners}\n# owner を置かない（#301）\n/Gasho.Daemon\n/Gasho.Hub\n/versions.json\n`;
    assert.deepEqual(parseCodeowners(cleared), parseCodeowners(owners));
    assert.deepEqual(parseCodeowners(cleared), ["4rna-y"]);
  });
  it("reads the code owners of the CODEOWNERS in this repository, with no owner for what the Epic pull request changes", () => {
    const text = readFileSync(new URL("../../.github/CODEOWNERS", import.meta.url), "utf8");
    assert.deepEqual(parseCodeowners(text), ["4rna-y"]);
    const rules = text.split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
    const last = rules.findLastIndex((l) => l.split(/\s+/)[0] === "*");
    // Every submodule of .gitmodules (Gasho.Senju since #784, Gasho.Installer since #1066, Gasho.iOS since #1170, Gasho.Android since #1769), so that a new one cannot be left out.
    const submodules = parseGitmodules(readFileSync(new URL("../../.gitmodules", import.meta.url), "utf8")).map((m) => `/${m.path}`);
    assert.ok(submodules.includes("/Gasho.Senju"));
    assert.ok(submodules.includes("/Gasho.Installer"));
    assert.ok(submodules.includes("/Gasho.iOS"));
    assert.ok(submodules.includes("/Gasho.Android"));
    for (const path of [...submodules, "/versions.json"]) {
      assert.ok(rules.indexOf(path) > last, `${path} has a line with no owner after the \`*\` line`);
    }
  });
  it("counts a code owner's approval of the head commit only", () => {
    assert.deepEqual(approvalOf([{ user: "4rna-y", state: "APPROVED", commit: head }], ["4rna-y"], head), { kind: "approved", by: "4rna-y" });
    assert.deepEqual(approvalOf([{ user: "4rna-y", state: "APPROVED", commit: old }], ["4rna-y"], head), { kind: "waiting" });
    assert.deepEqual(approvalOf([{ user: "someone", state: "APPROVED", commit: head }], ["4rna-y"], head), { kind: "waiting" });
  });
  it("counts a code owner's approval of an earlier commit with the same content after the bot built it again (#745)", () => {
    const key = "1".repeat(16);
    const same = sameContent(head, key, [{ commit: old, key }]);
    const changed = sameContent(head, key, [{ commit: old, key: "2".repeat(16) }]);
    const approved = [{ user: "4rna-y", state: "APPROVED", commit: old }];
    assert.deepEqual(approvalOf(approved, ["4rna-y"], head, same), { kind: "approved", by: "4rna-y" });
    assert.deepEqual(approvalOf(approved, ["4rna-y"], head, changed), { kind: "waiting" });
    assert.deepEqual(approvalOf([...approved, { user: "yu1sh", state: "CHANGES_REQUESTED", commit: old }], ["4rna-y", "yu1sh"], head, same), { kind: "changes_requested", by: "yu1sh" });
    assert.deepEqual(reviewersToRequest(["4rna-y"], [], approved, head, same), []);
    assert.deepEqual(reviewersToRequest(["4rna-y"], [], approved, head, changed), ["4rna-y"]);
  });
  it("lets the latest review count, a comment aside, and a request for changes stand", () => {
    const reviews = [
      { user: "4rna-y", state: "APPROVED", commit: head },
      { user: "4rna-y", state: "COMMENTED", commit: head },
    ];
    assert.equal(approvalOf(reviews, ["4rna-y"], head).kind, "approved");
    assert.equal(approvalOf([...reviews, { user: "4rna-y", state: "CHANGES_REQUESTED", commit: head }], ["4rna-y"], head).kind, "changes_requested");
    assert.equal(approvalOf([{ user: "4rna-y", state: "CHANGES_REQUESTED", commit: old }, { user: "4rna-y", state: "APPROVED", commit: head }], ["4rna-y"], head).kind, "approved");
    assert.equal(approvalOf([{ user: "4rna-y", state: "APPROVED", commit: head }, { user: "4rna-y", state: "DISMISSED", commit: head }], ["4rna-y"], head).kind, "waiting");
  });
  it("holds epic-acceptance until the approval", () => {
    assert.equal(gate(done, true, { kind: "waiting" }, ["4rna-y"]).state, "pending");
    assert.match(gate(done, true, { kind: "waiting" }, ["4rna-y"]).description, /@4rna-y/);
    assert.equal(gate(done, true, { kind: "changes_requested", by: "4rna-y" }, ["4rna-y"]).state, "pending");
    assert.equal(gate(done, true, { kind: "approved", by: "4rna-y" }, ["4rna-y"]).state, "success");
    assert.deepEqual(gate(done, false, { kind: "waiting" }, ["4rna-y"]), done);
    assert.equal(gate({ state: "pending", description: "1/2" }, true, { kind: "approved", by: "4rna-y" }, ["4rna-y"]).state, "pending");
  });
  it("asks the code owners who were not asked and did not review the head commit", () => {
    assert.deepEqual(reviewersToRequest(["4rna-y"], [], [], head), ["4rna-y"]);
    assert.deepEqual(reviewersToRequest(["4rna-y"], ["4rna-y"], [], head), []);
    assert.deepEqual(reviewersToRequest(["4rna-y"], [], [{ user: "4rna-y", state: "COMMENTED", commit: head }], head), []);
    assert.deepEqual(reviewersToRequest(["4rna-y"], [], [{ user: "4rna-y", state: "APPROVED", commit: old }], head), ["4rna-y"]);
  });
});

describe("assignees (#1029)", () => {
  const pulls = [
    { repo: "Gasho.Hub", number: 6 },
    { repo: "Gasho.Web", number: 7 },
    { repo: "Gasho.Hub", number: 8 },
  ];
  it("reads the assignees of every sub PR in one query, in the order of the sub PRs", () => {
    const q = assigneesQuery(pulls);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Hub"\) \{\s*p6: pullRequest\(number: 6\) \{ assignees\(first: 10\) \{ nodes \{ login \} \} \}\s*p8: pullRequest\(number: 8\)/);
    assert.match(q, /r1: repository\(owner: "4rtofl", name: "Gasho\.Web"\) \{\s*p7: pullRequest\(number: 7\)/);
    const data = { r0: { p6: { assignees: { nodes: [{ login: "4rna-y" }] } }, p8: null }, r1: { p7: { assignees: { nodes: [{ login: "totosuki" }, { login: "4rna-y" }] } } } };
    assert.deepEqual(parseAssignees(data, pulls), ["4rna-y", "totosuki", "4rna-y"]);
    assert.deepEqual(parseAssignees({}, pulls), []);
  });
  it("adds the ones the pull request has not got, each once, whatever the case of the login", () => {
    assert.deepEqual(assigneesToAdd([], ["4rna-y", "totosuki", "4rna-y"]), ["4rna-y", "totosuki"]);
    assert.deepEqual(assigneesToAdd(["yu1sh", "4RNA-Y"], ["4rna-y", "totosuki"]), ["totosuki"]);
    assert.deepEqual(assigneesToAdd(["yu1sh"], []), []);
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

describe("scopeOf", () => {
  it("an issue in Gasho.Epic: that issue, with the parent from the event", () => {
    const event = { action: "reopened", issue: { number: 73, parent_issue_url: null } };
    assert.deepEqual(scopeOf("issues", event), { kind: "issue", repo: "Gasho.Epic", number: 73, parentUrl: null, why: "#73 reopened" });
  });
  it("an issue event with no parent_issue_url leaves the parent to look up", () => {
    const s = scopeOf("issues", { action: "opened", issue: { number: 5 } });
    assert.equal(s.kind === "issue" && s.parentUrl, undefined);
  });
  it("a sub-issue's notice: the issue in its repository", () => {
    assert.deepEqual(scopeOf("repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: 5 } }), { kind: "issue", repo: "Gasho.Hub", number: 5, why: "from Gasho.Hub#5" });
  });
  it("a notice it cannot read: nothing", () => {
    assert.equal(scopeOf("repository_dispatch", { client_payload: { repo: "../x", number: 5 } }).kind, "none");
    assert.equal(scopeOf("repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: "5" } }).kind, "none");
    assert.equal(scopeOf("repository_dispatch", {}).kind, "none");
  });
  it("CI on epic/<n>: parent n; on any other branch: nothing", () => {
    assert.deepEqual(scopeOf("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: "abcdef0123" } }), { kind: "parents", parents: [73], why: "epic/73 at abcdef0" });
    assert.equal(scopeOf("workflow_run", { workflow_run: { head_branch: "feat/91" } }).kind, "none");
  });
  it("a review or the hold label on epic/<n>: parent n; on any other pull request: nothing", () => {
    const pr = (ref: string, repo = "4rtofl/Gasho.Epic") => ({ number: 9, head: { ref, repo: { full_name: repo } } });
    assert.deepEqual(scopeOf("pull_request_review", { action: "submitted", pull_request: pr("epic/73") }), {
      kind: "parents",
      parents: [73],
      why: "pull_request_review submitted on #9 (epic/73)",
    });
    assert.equal(scopeOf("pull_request", { action: "labeled", pull_request: pr("epic/73") }).kind, "parents");
    assert.equal(scopeOf("pull_request_review", { action: "submitted", pull_request: pr("feat/1") }).kind, "none");
    assert.equal(scopeOf("pull_request_review", { action: "submitted", pull_request: pr("epic/73", "someone/Gasho.Epic") }).kind, "none");
  });
  it("main moving: the parents with an open pull request", () => {
    assert.equal(scopeOf("push", { after: "abc" }).kind, "open-pulls");
  });
  it("workflow_dispatch: every parent, or the one given", () => {
    assert.equal(scopeOf("workflow_dispatch", { inputs: { issue: "" } }).kind, "all");
    assert.equal(scopeOf("workflow_dispatch", {}).kind, "all");
    assert.deepEqual(scopeOf("workflow_dispatch", { inputs: { issue: "#73" } }), { kind: "parents", parents: [73], why: "workflow_dispatch for #73" });
    assert.equal(scopeOf("workflow_dispatch", { inputs: { issue: "x" } }).kind, "none");
  });
});

describe("epicIssueOfUrl", () => {
  it("reads issues of Gasho.Epic and nothing else", () => {
    assert.equal(epicIssueOfUrl("https://api.github.com/repos/4rtofl/Gasho.Epic/issues/90"), 90);
    assert.equal(epicIssueOfUrl("https://api.github.com/repos/4rtofl/Gasho.Hub/issues/90"), undefined);
    assert.equal(epicIssueOfUrl(null), undefined);
  });
});

describe("issueParents", () => {
  it("the issue itself only in Gasho.Epic, then its parent, once", () => {
    assert.deepEqual(issueParents({ repo: "Gasho.Epic", number: 91 }, 90), [91, 90]);
    assert.deepEqual(issueParents({ repo: "Gasho.Hub", number: 5 }, 73), [73]);
    assert.deepEqual(issueParents({ repo: "Gasho.Hub", number: 5 }, undefined), []);
  });
});

describe("Epic の説明", () => {
  const parent = { number: 18, title: "変更" };
  it("親の記入済みの欄だけを目的から順に並べる", () => {
    const body = "### 背景\n探しにくい\n### やりたいこと\nまとめる\n### 終わりの条件\n1. 一覧になる\n### 仮説\n_No response_\n### 守ること・対象外\n履歴は残す\n### 確かめ方\n開く";
    const text = prBody({ ...parent, body }, [], [], []);
    assert.match(text, /## 概要\n\nまとめる.*## 背景\n\n探しにくい.*## 変更内容\n\n1. 一覧になる.*守ること・対象外.*履歴は残す.*確かめ方.*開く.*<details>/s);
    assert.doesNotMatch(text, /期待する効果|No response|関連する変更/);
    const bug = prBody({ ...parent, body: "### 起きたこと\n停止\n### 期待したこと\n再開\n### ログ\n秘密" }, [], [], []);
    assert.match(bug, /再開.*停止/s);
    assert.doesNotMatch(bug, /秘密/);
  });
  it("画像と関連 PR を先に示し運用情報を折りたたむ", () => {
    const text = prBody({ ...parent, body: "### 確かめ方\n開く" }, [sub()], [], [], undefined, "patch", {
      shots: { section: "## スクリーンショット\n\n画像" }, tests: { section: "試験一覧" },
    });
    const visible = text.split("<details>")[0];
    assert.match(visible, /画像.*確かめ方.*関連する変更.*4rtofl\/Gasho.Hub#2/s);
    assert.doesNotMatch(visible, /試験一覧|## submodule|受け入れの条件/);
    assert.equal(text.match(/<details>/g)?.length, 3);
    assert.equal(text.match(/<\/details>/g)?.length, 3);
  });
  it("親の記述から bot の目印や閉じる指示を持ち込まない", () => {
    const body = "### 背景\n説明\n<!-- gasho-epic-approved -->\n</details>\nFixes: org/repo#1\nCloses #42";
    const text = prBody({ ...parent, body }, [], [], []);
    assert.match(text, /説明/);
    assert.doesNotMatch(text, /<!-- gasho-epic-approved|Fixes: org|Closes #42/);
    assert.match(text, /Closes #18/);
  });
});
