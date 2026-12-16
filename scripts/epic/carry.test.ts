// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What an Epic pull request carries along (#238, #239), against small fixtures shaped like #233: no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alreadyInMain,
  candidatesAfter,
  carriedOf,
  carriedParents,
  carriesPending,
  carryGate,
  carrySection,
  commitsQuery,
  commitsToLookUp,
  emptyCarry,
  epicVerdict,
  epicsQuery,
  parseCarry,
  parseCommits,
  parseEpicCommit,
  parseEpics,
  parseParents,
  type Carry,
  type CommitInfo,
  type EpicPull,
  type Range,
} from "./carry.ts";
import { stateComment } from "./lane.ts";
import { MARKER, approvalOf, gate, needsApproval, prBody, type Acceptance, type SubIssue } from "./plan.ts";
import { pairComment } from "./pair.ts";
import { contentComment } from "./content.ts";

const sha = (c: string) => c.repeat(40);
const OWNERS = ["4rna-y"];
const HEAD = sha("9");

/** A commit merged by a pull request that closed a sub-issue of an Epic parent, as commitsQuery's answer has it. */
const merged = (oid: string, number: number, parent?: { number: number; labels: string[]; state?: string }) => ({
  associatedPullRequests: {
    nodes: [
      {
        number,
        merged: true,
        mergeCommit: { oid },
        baseRepository: { name: "Gasho.Plugins" },
        closingIssuesReferences: {
          nodes: parent
            ? [{ number: number + 1000, repository: { name: "Gasho.Plugins" }, parent: { number: parent.number, state: parent.state ?? "OPEN", repository: { name: "Gasho.Epic", owner: { login: "4rtofl" } }, labels: { nodes: parent.labels.map((name) => ({ name })) } } }]
            : [],
        },
      },
    ],
  },
});

/** An Epic pull request as epicsQuery's answer has it, read back by parseEpics. */
function epicPull(o: Partial<EpicPull> & { number: number }): EpicPull {
  return { state: "OPEN", draft: false, head: sha("a"), body: `${MARKER}\nCloses #1`, author: "gasho-epic", labels: [], reviews: [], ...o };
}

/** The carrier moves Gasho.Plugins from `from` to its own sub PR #280 (commit 8…), past other work merged before it. */
const range: Range = { path: "Gasho.Plugins", repo: "Gasho.Plugins", from: sha("0"), to: sha("8"), commits: [sha("1"), sha("2"), sha("3"), sha("4"), sha("8")], missing: 0 };
const own = [{ repo: "Gasho.Plugins", number: 280, commit: sha("8"), at: "2026-12-09T00:00:00Z" }];

/** commitsQuery's answer for the range: #272 (parent #223), #273 (parent #222), #274 (no Epic) and a commit pushed to main. */
function answer(p223: string[], p222: string[]) {
  return {
    r0: {
      [`c${sha("1")}`]: merged(sha("1"), 272, { number: 223, labels: p223 }),
      [`c${sha("2")}`]: merged(sha("2"), 273, { number: 222, labels: p222 }),
      [`c${sha("3")}`]: merged(sha("3"), 274),
      [`c${sha("4")}`]: { associatedPullRequests: { nodes: [] } },
    },
  };
}

/** Works the carry out as main.ts does, from the fixtures: the answers of the two GraphQL queries. */
function carryFrom(p223: string[], p222: string[], epics: Record<number, EpicPull[]>, self = 232, active = false): Carry {
  const look = commitsToLookUp([range], own);
  const infos = parseCommits(answer(p223, p222), look);
  const { pulls, commits } = carriedOf(infos, own, self);
  const parents = carriedParents(infos, pulls);
  const byParent = parseEpics({ repository: Object.fromEntries(Object.entries(epics).map(([n, ps]) => [`e${n}`, { nodes: ps.map(toNode) }])) }, parents.map((p) => p.number));
  return { ...emptyCarry(HEAD, "k"), pulls, commits, epics: parents.map((p) => epicVerdict(p, byParent.get(p.number) ?? [], { owners: OWNERS, active })) };
}

/** EpicPull back to the shape of epicsQuery's answer. */
const toNode = (p: EpicPull) => ({
  number: p.number,
  state: p.state,
  isDraft: p.draft,
  headRefOid: p.head,
  body: p.body,
  author: { login: p.author },
  labels: { nodes: p.labels.map((name) => ({ name })) },
  reviews: { nodes: p.reviews.map((r) => ({ author: { login: r.user, __typename: r.userType }, state: r.state, commit: { oid: r.commit }, body: r.body, submittedAt: r.submittedAt, url: r.url })) },
  labeledEvents: { nodes: p.carryOkBy ? [{ label: { name: "carry:ok" }, actor: { login: p.carryOkBy } }] : [] },
});

describe("finding what is carried", () => {
  it("looks up the commits of the range but the parent's own sub PRs, in one query with each commit once", () => {
    const look = commitsToLookUp([range], own);
    assert.deepEqual(look.map((c) => c.sha), [sha("1"), sha("2"), sha("3"), sha("4")]);
    const q = commitsQuery(look);
    assert.equal(q.match(/object\(oid:/g)?.length, 4);
    assert.match(q, /r0: repository\(owner: "4rtofl", name: "Gasho\.Plugins"\)/);
    assert.match(q, /closingIssuesReferences[\s\S]*parent \{ number state/);
  });

  it("leaves out names and commits that are not plain, so nothing odd goes into the query", () => {
    assert.deepEqual(commitsToLookUp([{ ...range, repo: 'x") { evil }', commits: [sha("1")] }], []), []);
    assert.deepEqual(commitsToLookUp([{ ...range, commits: ["HEAD", sha("1")] }], []).map((c) => c.sha), [sha("1")]);
  });

  it("sorts each commit into another Epic's sub PR, a pull request tied to no Epic, or a commit with no pull request", () => {
    const infos = parseCommits(answer(["bump:minor"], ["bump:patch"]), commitsToLookUp([range], own));
    const { pulls, commits } = carriedOf(infos, own, 232);
    assert.deepEqual(pulls, [
      { repo: "Gasho.Plugins", number: 272, commit: sha("1"), parent: 223 },
      { repo: "Gasho.Plugins", number: 273, commit: sha("2"), parent: 222 },
      { repo: "Gasho.Plugins", number: 274, commit: sha("3"), parent: undefined },
    ]);
    assert.deepEqual(commits, [{ repo: "Gasho.Plugins", sha: sha("4") }]);
    assert.deepEqual(carriedParents(infos, pulls), [
      { number: 223, state: "OPEN", labels: ["bump:minor"] },
      { number: 222, state: "OPEN", labels: ["bump:patch"] },
    ]);
  });

  it("does not carry the commits of the parent's own open sub PRs (#897), and keeps a bare commit of another open one", () => {
    const data = {
      r0: {
        [`c${sha("5")}`]: { associatedPullRequests: { nodes: [{ number: 280, merged: false, mergeCommit: null, baseRepository: { name: "Gasho.Plugins" } }] } },
        [`c${sha("6")}`]: { associatedPullRequests: { nodes: [{ number: 281, merged: false, mergeCommit: null, baseRepository: { name: "Gasho.Plugins" } }] } },
      },
    };
    const look = [
      { repo: "Gasho.Plugins", sha: sha("5") },
      { repo: "Gasho.Plugins", sha: sha("6") },
    ];
    const infos = parseCommits(data, look);
    assert.deepEqual(infos[0], { repo: "Gasho.Plugins", sha: sha("5"), open: [280] });
    const mine = [...own, { repo: "Gasho.Plugins", number: 280, commit: sha("7"), at: "", open: true }];
    assert.deepEqual(carriedOf(infos, mine, 232), { pulls: [], commits: [{ repo: "Gasho.Plugins", sha: sha("6") }] });
  });

  it("does not count a pull request that closed a sub-issue of the parent itself", () => {
    const infos: CommitInfo[] = [{ repo: "Gasho.Plugins", sha: sha("1"), pull: { number: 272, commit: sha("1"), parent: { number: 232, state: "OPEN", labels: [] } } }];
    assert.deepEqual(carriedOf(infos, own, 232).pulls, []);
  });

  it("asks for each parent's Epic pull requests on epic/<n>, with their reviews", () => {
    const q = epicsQuery([224, 226]);
    assert.match(q, /e224: pullRequests\(headRefName: "epic\/224"/);
    assert.match(q, /e226: pullRequests\(headRefName: "epic\/226"/);
    assert.match(q, /reviews\(last: 100\)/);
    // The parents now, and who put labels on (#863)
    assert.match(q, /i224: issue\(number: 224\) \{ number state labels/);
    assert.match(q, /timelineItems\(itemTypes: \[LABELED_EVENT\], last: 100\) \{ nodes \{ \.\.\. on LabeledEvent \{ label \{ name \} actor \{ login \} \} \} \}/);
  });

  it("reads who put carry:ok on last, and the parents now (#863)", () => {
    const events = [
      { label: { name: "carry:ok" }, actor: { login: "guest" } },
      { label: { name: "hold" }, actor: { login: "yu1sh" } },
      { label: { name: "carry:ok" }, actor: { login: "4rna-y" } },
      { label: { name: "review:human" }, actor: { login: "gasho-epic" } },
    ];
    const data = {
      repository: {
        i224: { number: 224, state: "CLOSED", labels: { nodes: [{ name: "bump:minor" }] } },
        e224: { nodes: [{ ...toNode(epicPull({ number: 225 })), labeledEvents: { nodes: events } }] },
        e226: { nodes: [toNode(epicPull({ number: 227 }))] },
      },
    };
    const epics = parseEpics(data, [224, 226]);
    assert.equal(epics.get(224)![0].carryOkBy, "4rna-y");
    assert.equal(epics.get(226)![0].carryOkBy, undefined, "none put on");
    assert.equal(parseEpics({ repository: { e224: { nodes: [{ ...toNode(epicPull({ number: 225 })), labeledEvents: undefined }] } } }, [224]).get(224)![0].carryOkBy, undefined);
    const parents = parseParents(data, [224, 226]);
    assert.deepEqual(parents.get(224), { number: 224, state: "CLOSED", labels: ["bump:minor"] });
    assert.equal(parents.has(226), false, "one not read is left out");
  });
});

describe("epicVerdict", () => {
  const parent = (labels: string[], state = "OPEN") => ({ number: 223, state, labels });
  const o = { owners: OWNERS, active: false };

  it("needs no approval for bump:patch that is out of draft, with no hold and no review:ui-ux, and for one merged already", () => {
    const v = epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, labels: ["review:human"] })], o);
    assert.deepEqual([v.kind, v.why], ["free", "`bump:patch`"]);
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, state: "MERGED" })], o).kind, "free");
    assert.equal(epicVerdict(parent(["bump:patch", "ui-ux"]), [epicPull({ number: 224, state: "MERGED", draft: true, labels: ["review:ui-ux"] })], o).kind, "free");
  });

  it("counts bump:patch as waiting too while it would not merge on its own: a draft, hold, closed or missing (#770)", () => {
    const draft = epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, draft: true })], o);
    assert.deepEqual([draft.kind, draft.why], ["pending", "Draft"]);
    const held = epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, labels: ["hold"] })], o);
    assert.deepEqual([held.kind, held.why, held.hold], ["pending", "`hold` が付いている", true]);
    assert.equal(epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, state: "CLOSED" })], o).kind, "pending");
    assert.equal(epicVerdict(parent(["bump:patch"], "CLOSED"), [epicPull({ number: 224 })], o).kind, "pending");
    assert.equal(epicVerdict(parent(["bump:patch"]), [], o).kind, "pending");
  });

  it("goes by the approvals the bot wrote down for the head with review:ui-ux, bump:patch too (#770, as #751)", () => {
    const pull = (approved: boolean, head = sha("a")) =>
      epicPull({ number: 224, labels: ["review:ui-ux"], body: `${MARKER}\n${pairComment({ head, approved, by: approved ? ["yu1sh"] : [] })}` });
    const waiting = epicVerdict(parent(["bump:patch", "ui-ux"]), [pull(false)], o);
    assert.deepEqual([waiting.kind, waiting.why], ["pending", "承認待ち"]);
    assert.equal(epicVerdict(parent(["bump:patch", "ui-ux"]), [pull(true, sha("b"))], o).kind, "pending", "written down for an older head");
    assert.equal(epicVerdict(parent(["bump:patch", "ui-ux"]), [epicPull({ number: 224, labels: ["review:ui-ux"] })], o).kind, "pending", "nothing written down yet");
    const ok = epicVerdict(parent(["bump:patch", "ui-ux"]), [pull(true)], o);
    assert.deepEqual([ok.kind, ok.why], ["free", "今の中身を @yu1sh が Approve 済み"]);
    // A parent only in Gasho.GPUI gets no review:ui-ux on its Epic pull request (#677): bump:patch then goes as before
    assert.equal(epicVerdict(parent(["bump:patch", "ui-ux"]), [epicPull({ number: 224, labels: ["review:human"] })], o).kind, "free");
  });

  it("waits for bump:minor, bump:major and no bump:* until the head commit is approved", () => {
    for (const labels of [["bump:minor"], ["bump:major"], []]) {
      const v = epicVerdict(parent(labels), [epicPull({ number: 224 })], o);
      assert.deepEqual([v.kind, v.why, v.pr], ["pending", "承認待ち", 224]);
    }
    const old = epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, reviews: [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: sha("b"), body: "", submittedAt: "" }] })], o);
    assert.equal(old.kind, "pending", "an approval of an earlier commit does not count");
  });

  it("takes out one whose head commit a code owner approved, or the automatic review approved with the automatic side on", () => {
    const approved = epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, reviews: [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: sha("a"), body: "", submittedAt: "" }] })], o);
    assert.deepEqual([approved.kind, approved.why], ["free", "今の中身を @4rna-y が Approve 済み"]);

    const body = `${MARKER}\n${stateComment({ head: sha("a"), key: "abc", routing: { route: "auto", hard: [], score: [], total: 0, threshold: 5 } })}`;
    const review = { user: "gasho-epic", userType: "Bot", state: "COMMENTED", commit: sha("a"), body: '<!-- gasho-epic-auto-review {"kind":"approve","key":"abc","head":"x"} -->', submittedAt: "2026-12-09T00:00:00Z" };
    const auto = epicPull({ number: 224, body, labels: ["review:auto"], reviews: [review] });
    assert.equal(epicVerdict(parent(["bump:minor"]), [auto], { owners: OWNERS, active: true }).kind, "free");
    assert.equal(epicVerdict(parent(["bump:minor"]), [auto], { owners: OWNERS, active: false }).kind, "pending", "side by side only, the answer does not count");
    const forged = { ...auto, reviews: [{ ...review, user: "someone", userType: "User" }] };
    assert.equal(epicVerdict(parent(["bump:minor"]), [forged], { owners: OWNERS, active: true }).kind, "pending", "only the bot's own answer counts");
  });

  it("counts an approval of an earlier commit with the same content, as that pull request does (#745)", () => {
    const ok = [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: sha("b"), body: "", submittedAt: "" }];
    const same = `${MARKER}\n${contentComment([{ commit: sha("b"), key: "k1" }, { commit: sha("a"), key: "k1" }])}`;
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, body: same, reviews: ok })], o).kind, "free");
    const changed = `${MARKER}\n${contentComment([{ commit: sha("b"), key: "k1" }, { commit: sha("a"), key: "k2" }])}`;
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, body: changed, reviews: ok })], o).kind, "pending", "the content changed");
  });

  it("goes by the approvals the bot wrote down for the head with review:ui-ux, not by the code owners (#711)", () => {
    const owner = [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: sha("a"), body: "", submittedAt: "" }];
    const pull = (approved: boolean, head = sha("a")) =>
      epicPull({ number: 224, labels: ["review:ui-ux"], reviews: owner, body: `${MARKER}\n${pairComment({ head, approved, by: approved ? ["yu1sh"] : [] })}` });
    const v = epicVerdict(parent(["bump:minor", "ui-ux"]), [pull(true)], o);
    assert.deepEqual([v.kind, v.why], ["free", "今の中身を @yu1sh が Approve 済み"]);
    assert.equal(epicVerdict(parent(["bump:minor", "ui-ux"]), [pull(false)], o).kind, "pending", "a code owner's Approve alone does not do");
    assert.equal(epicVerdict(parent(["bump:minor", "ui-ux"]), [pull(true, sha("b"))], o).kind, "pending", "written down for an older head");
  });

  it("counts a draft, one with hold, a closed one and a missing one as waiting, approved or not", () => {
    const ok = [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: sha("a"), body: "", submittedAt: "" }];
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, draft: true, reviews: ok })], o).why, "Draft");
    const held = epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, labels: ["hold"], reviews: ok })], o);
    assert.deepEqual([held.kind, held.hold], ["pending", true]);
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, state: "CLOSED" })], o).kind, "pending");
    assert.equal(epicVerdict(parent(["bump:minor"], "CLOSED"), [epicPull({ number: 224, reviews: ok })], o).kind, "pending");
    const none = epicVerdict(parent(["bump:minor"]), [], o);
    assert.deepEqual([none.kind, none.pr], ["pending", undefined]);
  });

  it("lets an open Epic pull request with a code owner's carry:ok go, a draft and review:ui-ux too (#863)", () => {
    const pull = (o: Partial<EpicPull>) => epicPull({ number: 224, labels: ["carry:ok", "review:ui-ux"], draft: true, ...o });
    const ok = epicVerdict(parent(["bump:minor", "ui-ux"]), [pull({ carryOkBy: "4rna-y" })], o);
    assert.deepEqual([ok.kind, ok.why], ["free", "`carry:ok`（@4rna-y が先に出してよいとした）"]);
    assert.equal(epicVerdict(parent(["bump:minor", "ui-ux"]), [pull({ carryOkBy: "4RNA-Y" })], o).kind, "free", "a login in any case");
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, labels: ["carry:ok"], carryOkBy: "4rna-y" })], o).kind, "free");

    const other = epicVerdict(parent(["bump:minor", "ui-ux"]), [pull({ carryOkBy: "yu1sh" })], o);
    assert.deepEqual([other.kind, other.why], ["pending", "Draft、`carry:ok` は code owner が付けたものでない"]);
    const unknown = epicVerdict(parent(["bump:minor", "ui-ux"]), [pull({})], o);
    assert.deepEqual([unknown.kind, unknown.why], ["pending", "Draft、`carry:ok` を付けた人を確かめられない"]);
    const notOut = epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, labels: ["carry:ok"], carryOkBy: "yu1sh" })], o);
    assert.deepEqual([notOut.kind, notOut.why], ["pending", "承認待ち、`carry:ok` は code owner が付けたものでない"]);
    // Free on its own: said as before, with nothing about carry:ok
    const patch = epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, labels: ["carry:ok"], carryOkBy: "yu1sh" })], o);
    assert.deepEqual([patch.kind, patch.why], ["free", "`bump:patch`"]);
  });

  it("does not let a held, closed or missing Epic go on carry:ok, nor one whose parent is closed (#863)", () => {
    const by = { carryOkBy: "4rna-y" };
    const held = epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, labels: ["carry:ok", "hold"], ...by })], o);
    assert.deepEqual([held.kind, held.why, held.hold], ["pending", "`hold` が付いている", true]);
    assert.equal(epicVerdict(parent(["bump:patch"]), [epicPull({ number: 224, state: "CLOSED", labels: ["carry:ok"], ...by })], o).kind, "pending");
    assert.equal(epicVerdict(parent(["bump:patch"], "CLOSED"), [epicPull({ number: 224, labels: ["carry:ok"], ...by })], o).kind, "pending");
    assert.equal(epicVerdict(parent(["bump:minor"]), [epicPull({ number: 224, state: "MERGED", labels: ["carry:ok"], ...by })], o).why, "Epic の PR はマージ済み");
  });

  it("takes the bot's pull request over one a person opened on the same branch", () => {
    const v = epicVerdict(parent(["bump:minor"]), [epicPull({ number: 300, body: "by hand", state: "CLOSED" }), epicPull({ number: 224 })], o);
    assert.equal(v.pr, 224);
  });
});

/** `epic-acceptance` with every sub-issue on main, and nothing else to wait for. */
const DONE: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（1/1）" };

describe("carryGate (#863)", () => {
  const c = carryFrom(["bump:minor"], ["bump:patch"], { 223: [epicPull({ number: 224 })], 222: [epicPull({ number: 226 })] });

  it("keeps a pull request that carries work waiting for an approval pending, approved itself or not", () => {
    const approved = { state: "success" as const, description: `${DONE.description}。@4rna-y が Approve した` };
    assert.deepEqual(carryGate(DONE, approved, c), { state: "pending", description: "#224 の承認を待つ（承認前の sub PR を運ぶ）" });
    const waiting = { state: "pending" as const, description: "今の中身への CODEOWNERS（@4rna-y）の Approve を待つ" };
    assert.deepEqual(carryGate(DONE, waiting, c), { state: "pending", description: "今の中身への CODEOWNERS（@4rna-y）の Approve を待つ。#224 の承認を待つ（承認前の sub PR を運ぶ）" });
  });

  it("names the parent when the Epic has no pull request, and the submodules not looked at", () => {
    const none = carryFrom(["bump:minor"], ["bump:minor"], { 223: [], 222: [epicPull({ number: 226 })] });
    const both = { ...none, unchecked: [{ path: "Gasho.Web", repo: "Gasho.Web", count: 3 }] };
    assert.equal(carryGate(DONE, DONE, both).description, "#223・#226 の承認を待つ（承認前の sub PR を運ぶ）。Gasho.Web のコミットを確かめられない（承認前として扱う）");
  });

  it("leaves a failure, a pull request whose sub-issues are not all on main, and one that carries nothing waiting as they are", () => {
    const failure = { state: "failure" as const, description: "スクリーンショットが無い" };
    assert.deepEqual(carryGate(DONE, failure, c), failure);
    const open = { state: "pending" as const, description: "main に入っていない sub-issue がある" };
    assert.deepEqual(carryGate(open, open, c), open);
    assert.deepEqual(carryGate(DONE, DONE, emptyCarry(HEAD, "k")), DONE);
    assert.deepEqual(carryGate(DONE, DONE, undefined), DONE);
  });

  it("two Epics whose sub PRs went into main in turn (X1, Y1, X2) both pass once both are approved", () => {
    // X (#300, Epic pull request #301) moves Gasho.Plugins to X2, past Y1; Y (#310, #311) moves it to Y1, past X1.
    const approve = (head: string) => [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: head, body: "", submittedAt: "" }];
    const X = { parent: 300, pr: 301, head: sha("b") };
    const Y = { parent: 310, pr: 311, head: sha("c") };
    const accept = (self: typeof X, other: typeof X, approved: Set<number>): Acceptance => {
      const otherPull = epicPull({ number: other.pr, head: other.head, reviews: approved.has(other.pr) ? approve(other.head) : [] });
      const carry: Carry = {
        ...emptyCarry(self.head, "k"),
        pulls: [{ repo: "Gasho.Plugins", number: other.parent + 1000, commit: sha("1"), parent: other.parent }],
        epics: [epicVerdict({ number: other.parent, state: "OPEN", labels: ["bump:minor"] }, [otherPull], { owners: OWNERS, active: false })],
      };
      const own = approvalOf(approved.has(self.pr) ? approve(self.head).map(({ user, state, commit }) => ({ user, state, commit })) : [], OWNERS, self.head);
      return carryGate(DONE, gate(DONE, needsApproval("minor"), own, OWNERS), carry);
    };
    const none = new Set<number>();
    assert.deepEqual([accept(X, Y, none).state, accept(Y, X, none).state], ["pending", "pending"]);
    const onlyX = new Set([301]);
    assert.deepEqual(accept(X, Y, onlyX), { state: "pending", description: "#311 の承認を待つ（承認前の sub PR を運ぶ）" });
    assert.equal(accept(Y, X, onlyX).state, "pending", "Y waits for its own approval");
    assert.match(accept(Y, X, onlyX).description, /Approve を待つ$/);
    const both = new Set([301, 311]);
    assert.deepEqual([accept(X, Y, both).state, accept(Y, X, both).state], ["success", "success"], "neither waits for the other's merge");
  });
});

describe("the cases of #239", () => {
  it("patch carries another Epic's bump:minor work waiting for its approval: it waits for that Epic, and needs no approval of its own (#863)", () => {
    const c = carryFrom(["bump:minor"], ["bump:patch"], { 223: [epicPull({ number: 224 })], 222: [epicPull({ number: 226 })] });
    assert.equal(carriesPending(c), true);
    assert.equal(needsApproval("patch"), false);
    assert.deepEqual(carryGate(DONE, DONE, c), { state: "pending", description: "#224 の承認を待つ（承認前の sub PR を運ぶ）" });
    const s = carrySection(c);
    assert.match(s, /\*\*承認前\*\*[\s\S]*- #224（#223 の Epic の PR、`bump:minor`、承認待ち）：4rtofl\/Gasho\.Plugins#272/);
    assert.match(s, /承認前のものを運ぶので、それらが承認されるまでマージしません（下の「マージ」）。その Epic の PR に承認が付くか、マージされるか、code owner が `carry:ok` を付けると、「承認の要らないもの」に移ります。/);
    assert.match(s, /\*\*承認の要らないもの\*\*[\s\S]*- #226（#222 の Epic の PR、`bump:patch`）：4rtofl\/Gasho\.Plugins#273/);
    assert.doesNotMatch(s, /`bump:patch`、`bump:patch`/);
    assert.match(s, /\*\*Epic につながらない PR\*\*[\s\S]*- 4rtofl\/Gasho\.Plugins#274\n- 4rtofl\/Gasho\.Plugins@4444444（PR を通らずに main に入ったコミット）/);
  });

  it("minor carries the sub PRs of Epics still in draft or held (#233): listed as waiting, hold stands out", () => {
    const c = carryFrom(["bump:minor"], ["bump:minor"], { 223: [epicPull({ number: 225, draft: true })], 222: [epicPull({ number: 226, labels: ["hold", "review:human"] })] });
    assert.deepEqual(
      c.epics.map((e) => [e.parent, e.kind, e.why]),
      [
        [223, "pending", "Draft"],
        [222, "pending", "`hold` が付いている"],
      ],
    );
    const s = carrySection(c);
    assert.match(s, /- #225（#223 の Epic の PR、`bump:minor`、Draft）：4rtofl\/Gasho\.Plugins#272/);
    assert.match(s, /- \*\*⚠️ `hold`\*\* #226（#222 の Epic の PR、`bump:minor`、`hold` が付いている）：4rtofl\/Gasho\.Plugins#273/);
    assert.match(s, /承認前のものを運ぶので、それらが承認されるまでマージしません/);
    assert.equal(needsApproval("minor"), true);
    assert.equal(carryGate(DONE, DONE, c).description, "#225・#226 の承認を待つ（承認前の sub PR を運ぶ）");
  });

  it("the carried Epic was approved already: nothing waits, and bump:patch merges on its own as before", () => {
    const ok = [{ user: "4rna-y", userType: "User", state: "APPROVED", commit: sha("a"), body: "", submittedAt: "" }];
    const c = carryFrom(["bump:minor"], ["bump:major"], { 223: [epicPull({ number: 224, reviews: ok })], 222: [epicPull({ number: 226, reviews: ok })] });
    assert.equal(carriesPending(c), false);
    assert.deepEqual(carryGate(DONE, DONE, c), DONE);
    const s = carrySection(c);
    assert.doesNotMatch(s, /承認前/);
    assert.match(s, /\*\*承認の要らないもの\*\*[\s\S]*#224（#223 の Epic の PR、`bump:minor`、今の中身を @4rna-y が Approve 済み）/);
    assert.match(prBody({ number: 232, title: "t" }, [], [], [], undefined, "patch", undefined, undefined, undefined, undefined, { section: s, pending: false, earlier: [] }), /`bump:patch` なので、Draft が外れたあと/);
  });

  it("carries only bump:patch work (and pull requests tied to no Epic): bump:patch merges on its own as before", () => {
    const c = carryFrom(["bump:patch"], ["bump:patch"], { 223: [epicPull({ number: 224 })], 222: [epicPull({ number: 226 })] });
    assert.equal(carriesPending(c), false);
    assert.doesNotMatch(carrySection(c), /承認前|`bump:patch`、`bump:patch`/);
    assert.deepEqual(carryGate(DONE, DONE, c), DONE);
    assert.equal(needsApproval("patch"), false);
    assert.equal(needsApproval("minor"), true);
    assert.equal(needsApproval(undefined), true);
  });

  it("patch carries the sub PR of a bump:patch,ui-ux Epic waiting for its Approve (#770, as #186 carried #751's): it waits for it", () => {
    const body = `${MARKER}\n${pairComment({ head: sha("a"), approved: false, by: [] })}`;
    const c = carryFrom(["bump:patch", "ui-ux"], ["bump:patch"], { 223: [epicPull({ number: 751, labels: ["review:ui-ux"], body })], 222: [epicPull({ number: 226 })] });
    assert.deepEqual(
      c.epics.map((e) => [e.parent, e.kind]),
      [
        [223, "pending"],
        [222, "free"],
      ],
    );
    assert.equal(carryGate(DONE, DONE, c).description, "#751 の承認を待つ（承認前の sub PR を運ぶ）");
    const s = carrySection(c);
    assert.match(s, /\*\*承認前\*\*[\s\S]*- #751（#223 の Epic の PR、`bump:patch`、承認待ち）：4rtofl\/Gasho\.Plugins#272[\s\S]*\*\*承認の要らないもの\*\*/);
    assert.match(prBody({ number: 232, title: "t" }, [], [], [], undefined, "patch", undefined, undefined, undefined, undefined, { section: s, pending: carriesPending(c), earlier: [] }), /ほかの Epic の承認前のものを運ぶので（上の「一緒に出るほかの変更」）、それらが承認されるまでマージしません/);
  });

  it("patch carries the sub PRs of bump:patch Epics in draft or held (#770): it waits for them", () => {
    const c = carryFrom(["bump:patch"], ["bump:patch"], { 223: [epicPull({ number: 225, draft: true })], 222: [epicPull({ number: 226, labels: ["hold"] })] });
    assert.deepEqual(c.epics.map((e) => e.kind), ["pending", "pending"]);
    assert.equal(carryGate(DONE, DONE, c).state, "pending");
    const s = carrySection(c);
    assert.match(s, /- #225（#223 の Epic の PR、`bump:patch`、Draft）：4rtofl\/Gasho\.Plugins#272/);
    assert.match(s, /- \*\*⚠️ `hold`\*\* #226（#222 の Epic の PR、`bump:patch`、`hold` が付いている）：4rtofl\/Gasho\.Plugins#273/);
  });

  it("patch carries the sub PR of a bump:patch,ui-ux Epic approved for its head: it merges on its own", () => {
    const body = `${MARKER}\n${pairComment({ head: sha("a"), approved: true, by: ["yu1sh"] })}`;
    const c = carryFrom(["bump:patch", "ui-ux"], ["bump:patch"], { 223: [epicPull({ number: 751, labels: ["review:ui-ux"], body })], 222: [epicPull({ number: 226 })] });
    assert.equal(carriesPending(c), false);
    assert.deepEqual(carryGate(DONE, DONE, c), DONE);
    assert.match(carrySection(c), /- #751（#223 の Epic の PR、`bump:patch`、今の中身を @yu1sh が Approve 済み）：4rtofl\/Gasho\.Plugins#272/);
  });

  it("counts commits compare left out as waiting: they could not be looked at", () => {
    const c: Carry = { ...emptyCarry(HEAD, "k"), unchecked: [{ path: "Gasho.Web", repo: "Gasho.Web", count: 12 }] };
    assert.equal(carriesPending(c), true);
    assert.match(carrySection(c), /- Gasho\.Web：コミットが多く、12 個を確かめられなかった（承認前として扱う）/);
    assert.deepEqual(carryGate(DONE, DONE, c), { state: "pending", description: "Gasho.Web のコミットを確かめられない（承認前として扱う）" });
  });

  it("says so when nothing else goes in", () => {
    assert.match(carrySection(emptyCarry(HEAD, "k")), /ほかの Epic の sub PR や、Epic につながらない PR は一緒に入りません/);
  });
});

describe("the state in the body", () => {
  it("reads back what it wrote, and nothing else", () => {
    const c = carryFrom(["bump:minor"], ["bump:patch"], { 223: [epicPull({ number: 224 })], 222: [] });
    const body = `x\n${carrySection(c)}\ny`;
    assert.deepEqual(parseCarry(body), JSON.parse(JSON.stringify(c)));
    assert.equal(parseCarry("<!-- gasho-epic-carry {\"head\":1} -->"), undefined);
    assert.equal(parseCarry(""), undefined);
  });

  it("goes under 「## submodule」 and before the review's section", () => {
    const sub: SubIssue = { repo: "Gasho.Plugins", number: 5, title: "x", state: "CLOSED", stateReason: "COMPLETED", defaultBranch: "main", closer: { kind: "pull_request", number: 280, merged: true, baseRefName: "main", mergeCommit: sha("8") } };
    const change = { path: "Gasho.Plugins", repo: "Gasho.Plugins", from: sha("0"), to: sha("8"), pr: 280 };
    const body = prBody({ number: 232, title: "t" }, [sub], [change], [], undefined, "minor", { section: "## レビューの振り分け", lane: "human", active: false }, undefined, undefined, undefined, { section: "### 一緒に出るほかの変更", pending: true, earlier: [] });
    assert.match(body, /## submodule[\s\S]*\| Gasho\.Plugins \|[\s\S]*### 一緒に出るほかの変更[\s\S]*## レビューの振り分け[\s\S]*## マージ/);
  });

  it("says in the merge section that it waits for the work it carries, bump:patch or not, and asks for no approval of bump:patch (#863)", () => {
    const body = prBody({ number: 232, title: "t" }, [], [], [], undefined, "patch", undefined, undefined, undefined, undefined, { section: "", pending: true, earlier: [] });
    assert.match(body, /`bump:patch` なので、Draft が外れたあと/);
    assert.match(body, /それらが承認されるまでマージしません。この PR の承認があっても、`bump:patch` でも、`epic-acceptance` は通りません。その Epic の PR に承認が付くか、マージされるか、code owner が `carry:ok` を付けると/);
    assert.doesNotMatch(body, /レビューの振り分け|承認前のほかの Epic の変更を運ぶ（/);
    const minor = prBody({ number: 232, title: "t" }, [], [], [], undefined, "minor", undefined, undefined, undefined, undefined, { section: "", pending: true, earlier: [] });
    assert.match(minor, /`bump:minor`ので、sub-issue がすべて main に入ると[\s\S]*それらが承認されるまでマージしません/);
    assert.doesNotMatch(prBody({ number: 232, title: "t" }, [], [], [], undefined, "patch", undefined, undefined, undefined, undefined, { section: "", pending: false, earlier: [] }), /それらが承認されるまで/);
  });
});

describe("in main first (the carried side)", () => {
  const subs: SubIssue[] = [
    { repo: "Gasho.Plugins", number: 270, title: "plugins", state: "CLOSED", stateReason: "COMPLETED", defaultBranch: "main", closer: { kind: "pull_request", number: 272, merged: true, baseRefName: "main", mergeCommit: sha("1") } },
  ];

  it("says which Epic pull request put a sub PR in main's gitlink first", () => {
    const body = prBody({ number: 223, title: "t" }, subs, [], [], undefined, "minor", undefined, undefined, undefined, undefined, { section: "", pending: false, earlier: [{ repo: "Gasho.Plugins", pr: 272, by: 233 }] });
    assert.match(body, /- \[x\] 4rtofl\/Gasho\.Plugins#270：plugins（4rtofl\/Gasho\.Plugins#272 で main に入った。#233 で先に main の gitlink に入った）/);
  });

  it("knows which own sub PRs main has already: all of a submodule main points at or past, those not in from...to of one it moves", () => {
    const a = { repo: "Gasho.Plugins", number: 272, commit: sha("1"), at: "2026-12-08T00:00:00Z" };
    const b = { repo: "Gasho.Plugins", number: 275, commit: sha("5"), at: "2026-12-09T00:00:00Z" };
    const d = { repo: "Gasho.Daemon", number: 151, commit: sha("6"), at: "2026-12-08T00:00:00Z" };
    const moving: Range = { path: "Gasho.Plugins", repo: "Gasho.Plugins", from: sha("1"), to: sha("5"), commits: [sha("5")], missing: 0 };
    const got = alreadyInMain([a, b, d], [
      { repo: "Gasho.Plugins", status: "ahead", range: moving },
      { repo: "Gasho.Daemon", status: "identical" },
    ]);
    assert.deepEqual(got, [a, d]);
    assert.deepEqual(alreadyInMain([a, b], [{ repo: "Gasho.Plugins", status: "ahead", range: { ...moving, missing: 3 } }]), [], "nothing is said when compare left commits out");
    assert.deepEqual(alreadyInMain([a], [{ repo: "Gasho.Plugins", status: "diverged" }]), []);
  });

  it("reads the Epic pull request and where it moved the submodule from the commit the bot made on main", () => {
    const message = "submodule を更新する: Gasho.Daemon・Gasho.Plugins（#163） (#193)\n\n#163 の sub-issue の作業が main に入ったので、submodule をそのコミットに進める。\n\n- Gasho.Daemon: ee51b79 → 424cbf3（4rtofl/Gasho.Daemon#136）\n- Gasho.Plugins: 4b82977 → f91a051（4rtofl/Gasho.Plugins#257）\n";
    assert.deepEqual(parseEpicCommit(message, "Gasho.Plugins"), { pr: 193, to: "f91a051" });
    assert.equal(parseEpicCommit(message, "Gasho.Hub"), undefined);
    assert.equal(parseEpicCommit("Update Gasho.Plugins by hand\n\n- Gasho.Plugins: 1 → 2", "Gasho.Plugins"), undefined);
  });

  it("looks at the commits on main after the sub PR merged, oldest first", () => {
    const line = (pr: number, to: string) => `x（#1） (#${pr})\n\n- Gasho.Plugins: 0000000 → ${to}`;
    const commits = [
      { sha: "c", date: "2026-12-09T03:00:00Z", message: line(240, "ccccccc") },
      { sha: "b", date: "2026-12-09T00:05:00Z", message: line(233, "bbbbbbb") },
      { sha: "a", date: "2026-12-07T00:00:00Z", message: line(200, "aaaaaaa") },
    ];
    assert.deepEqual(candidatesAfter(commits, "Gasho.Plugins", "2026-12-08T00:00:00Z"), [
      { pr: 233, to: "bbbbbbb" },
      { pr: 240, to: "ccccccc" },
    ]);
  });
});
