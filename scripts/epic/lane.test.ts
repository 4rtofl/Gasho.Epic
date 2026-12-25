// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  asksOwners,
  autoReviewActive,
  decideLane,
  historyOf,
  laneGate,
  laneOf,
  laneSection,
  needsAutoReview,
  parseState,
  stateComment,
  verdictComment,
  verdictOf,
  type LaneState,
  type PullReview,
} from "./lane.ts";
import { reviewKey } from "./content.ts";
import type { Acceptance } from "./plan.ts";
import type { Routing } from "./route.ts";

const autoRoute: Routing = { route: "auto", hard: [], score: [{ id: "S7", label: "セッションの中核", detail: ["Daemon:daemon/src/launch.rs"], points: 1 }], total: 1, threshold: 5 };
const humanRoute: Routing = { route: "human", hard: [{ id: "H8", label: "遠隔からマシンのファイル・シェルに届く経路", detail: ["Daemon:daemon/src/shells.rs"] }], score: [], total: 0, threshold: 5 };
const state = (over: Partial<LaneState> = {}): LaneState => ({ head: "a".repeat(40), routing: autoRoute, key: "k1", label: "auto", ...over });
const T0 = "2026-12-08T10:00:00Z";
const T1 = "2026-12-08T11:00:00Z";
const T2 = "2026-12-08T12:00:00Z";

describe("labels and the switch", () => {
  it("reads the lane from the labels: review:human wins", () => {
    assert.equal(laneOf(["review:auto"]), "auto");
    assert.equal(laneOf(["review:auto", "review:human"]), "human");
    assert.equal(laneOf(["hold"]), undefined);
  });

  it("turns the automatic side on only with `on`; unset, it runs side by side", () => {
    assert.equal(autoReviewActive("on"), true);
    assert.equal(autoReviewActive(" ON "), true);
    assert.equal(autoReviewActive(undefined), false);
    assert.equal(autoReviewActive(""), false);
    assert.equal(autoReviewActive("off"), false);
  });
});

describe("the state in the body", () => {
  it("reads back what it wrote, and nothing from a body without it", () => {
    const s = state({ routing: { ...autoRoute, score: [{ id: "S17", label: "x", detail: ["a --> <b>"], points: 1 }] } });
    const body = `text\n${stateComment(s)}\nmore`;
    assert.doesNotMatch(stateComment(s), /-->.*-->/s);
    assert.deepEqual(parseState(body), s);
    assert.equal(parseState("no state"), undefined);
    assert.equal(parseState("<!-- gasho-epic-review {broken -->"), undefined);
  });

  it("keys the sub PRs by what they merged as, in any order", () => {
    const a = { repo: "Gasho.Hub", number: 1, commit: "c1" };
    const b = { repo: "Gasho.Web", number: 2, commit: "c2" };
    assert.equal(reviewKey([a, b]), reviewKey([b, a]));
    assert.notEqual(reviewKey([a, b]), reviewKey([a, { ...b, commit: "c3" }]));
  });
});

describe("verdictOf", () => {
  const review = (over: Partial<PullReview>): PullReview => ({
    id: 1,
    user: "gasho-epic[bot]",
    userType: "Bot",
    body: verdictComment({ kind: "approve", key: "k1", head: "h" }),
    submittedAt: T1,
    ...over,
  });

  it("reads the bot's latest answer about these sub PRs", () => {
    const reviews = [review({ id: 1, submittedAt: T0, body: verdictComment({ kind: "human", key: "k1", head: "h" }) }), review({ id: 2, submittedAt: T1 })];
    assert.equal(verdictOf(reviews, "gasho-epic[bot]", "k1")?.kind, "approve");
    assert.equal(verdictOf(reviews, "gasho-epic[bot]", "k2"), undefined);
  });

  it("does not believe an answer written by anyone but the bot", () => {
    assert.equal(verdictOf([review({ user: "someone", userType: "User" })], "gasho-epic[bot]", "k1"), undefined);
    assert.equal(verdictOf([review({ userType: "User" })], "gasho-epic[bot]", "k1"), undefined);
  });
});

describe("decideLane", () => {
  const now = T2;
  it("follows the rules the first time", () => {
    assert.deepEqual(decideLane({ routing: autoRoute, labels: [], now, active: true }), { lane: "auto", by: "rules", person: undefined, personAt: undefined, verdict: undefined });
    assert.equal(decideLane({ routing: humanRoute, labels: [], now, active: true }).lane, "human");
  });

  it("moves auto to human when the rules say so after the head changed, but never human to auto by itself", () => {
    assert.equal(decideLane({ routing: humanRoute, labels: ["review:auto"], prev: state(), now, active: true }).lane, "human");
    const kept = decideLane({ routing: autoRoute, labels: ["review:human"], prev: state({ label: "human" }), now, active: true });
    assert.equal(kept.lane, "human");
    assert.equal(kept.by, "kept");
  });

  it("follows a person's change of the label, and keeps following it", () => {
    const toAuto = decideLane({ routing: humanRoute, labels: ["review:auto"], prev: state({ routing: humanRoute, label: "human" }), now, active: true });
    assert.deepEqual([toAuto.lane, toAuto.by, toAuto.person, toAuto.personAt], ["auto", "person", "auto", now]);
    // The next run: the label is what the bot left, the person's choice stands even when the rules say human.
    const next = decideLane({ routing: humanRoute, labels: ["review:auto"], prev: state({ routing: humanRoute, label: "auto", person: "auto", personAt: now }), now: T2, active: true });
    assert.equal(next.lane, "auto");
    const toHuman = decideLane({ routing: autoRoute, labels: ["review:human"], prev: state(), now, active: true });
    assert.deepEqual([toHuman.lane, toHuman.by], ["human", "person"]);
  });

  it("takes review:human put on before the bot routed as a person's, but not review:auto", () => {
    assert.equal(decideLane({ routing: autoRoute, labels: ["review:human"], now, active: true }).by, "person");
    assert.equal(decideLane({ routing: humanRoute, labels: ["review:auto"], now, active: true }).lane, "human");
  });

  it("sends it to a person when the automatic review says so or fails (H13), with the automatic side on only", () => {
    for (const kind of ["human", "skipped"] as const) {
      const v = { kind, key: "k1", at: T1 };
      const d = decideLane({ routing: autoRoute, labels: ["review:auto"], prev: state(), verdict: v, now, active: true });
      assert.deepEqual([d.lane, d.by], ["human", "review"]);
      assert.equal(decideLane({ routing: autoRoute, labels: ["review:auto"], prev: state(), verdict: v, now, active: false }).lane, "auto");
    }
  });

  it("lets a person put review:auto back after the automatic review said no: that answer no longer counts, and a new review runs", () => {
    const v = { kind: "human" as const, key: "k1", at: T0 };
    const d = decideLane({ routing: autoRoute, labels: ["review:auto"], prev: state({ label: "human" }), verdict: v, now: T1, active: true });
    assert.deepEqual([d.lane, d.by, d.verdict], ["auto", "person", undefined]);
    assert.equal(needsAutoReview(d, false), true);
    assert.equal(needsAutoReview(d, true), false);
    // A newer answer counts again.
    const later = decideLane({ routing: autoRoute, labels: ["review:auto"], prev: state({ person: "auto", personAt: T1 }), verdict: { ...v, at: T2 }, now: T2, active: true });
    assert.equal(later.lane, "human");
  });
});

describe("laneGate", () => {
  const sub: Acceptance = { state: "success", description: "すべての sub-issue が main に入った（1/1）" };
  const waiting: Acceptance = { state: "pending", description: "今の中身への CODEOWNERS（@4rna-y）の Approve を待つ" };
  const auto = decideLane({ routing: autoRoute, labels: [], now: T2, active: true });
  const approved = { ...auto, verdict: { kind: "approve" as const, key: "k1", at: T1 } };

  it("passes review:auto on the automatic review's approval when the automatic side is on", () => {
    const a = laneGate(sub, waiting, approved, { active: true, approval: { kind: "waiting" } });
    assert.equal(a.state, "success");
    assert.match(a.description, /review:auto：自動レビューが approve した/);
    const w = laneGate(sub, waiting, auto, { active: true, approval: { kind: "waiting" } });
    assert.deepEqual([w.state, w.description], ["pending", "review:auto：自動レビューを待つ"]);
    assert.equal(laneGate(sub, waiting, { ...approved, verdict: { kind: "approve_with_followups", key: "k1", at: T1 } }, { active: true, approval: { kind: "waiting" } }).state, "success");
  });

  it("waits for the code owners while it runs side by side, even with an approval of the automatic review", () => {
    const a = laneGate(sub, waiting, approved, { active: false, approval: { kind: "waiting" } });
    assert.equal(a.state, "pending");
    assert.match(a.description, /^review:auto（試し）：今の中身への CODEOWNERS/);
  });

  it("waits for the code owners on review:human, and lets a request for changes stand on review:auto", () => {
    const human = decideLane({ routing: humanRoute, labels: [], now: T2, active: true });
    assert.equal(laneGate(sub, waiting, human, { active: true, approval: { kind: "waiting" } }).state, "pending");
    const changes: Acceptance = { state: "pending", description: "@4rna-y が変更を求めた" };
    assert.equal(laneGate(sub, changes, approved, { active: true, approval: { kind: "changes_requested", by: "4rna-y" } }).state, "pending");
  });

  it("leaves epic-acceptance alone until every sub-issue is on main, and asks the code owners unless review:auto is on", () => {
    const open: Acceptance = { state: "pending", description: "main に入った sub-issue：0/1" };
    assert.deepEqual(laneGate(open, open, approved, { active: true, approval: { kind: "waiting" } }), open);
    assert.equal(asksOwners("auto", true), false);
    assert.equal(asksOwners("auto", false), true);
    assert.equal(asksOwners("human", true), true);
  });
});

describe("laneSection", () => {
  it("shows what hit, the points, the threshold, the lane and what it waits for", () => {
    const d = decideLane({ routing: humanRoute, labels: [], now: T2, active: false });
    const text = laneSection(state({ routing: humanRoute, label: "human" }), d, { active: false, owners: ["4rna-y"] });
    assert.match(text, /^## レビューの振り分け/);
    assert.match(text, /- H8 遠隔からマシンのファイル・シェルに届く経路（`Daemon:daemon\/src\/shells\.rs`）/);
    assert.match(text, /合計 \*\*0 点\*\*（5 点以上で人）/);
    assert.match(text, /今は `review:human` です/);
    assert.match(text, /@4rna-y）の Approve/);
    assert.ok(parseState(text));
  });

  it("says that review:auto still waits for an approval while it runs side by side", () => {
    const d = decideLane({ routing: autoRoute, labels: [], now: T2, active: false });
    assert.match(laneSection(state(), d, { active: false, owners: [] }), /試しに並べて走らせている間は、`review:auto` でも Approve を待ち/);
    assert.match(laneSection(state(), d, { active: true, owners: [] }), /bot の自動レビューの approve/);
  });
});

describe("historyOf", () => {
  it("finds hold, pushes by someone but the bot, and comments by people", () => {
    const pull = {
      labels: { nodes: [{ label: { name: "bump:minor" } }, { label: { name: "hold" } }] },
      pushes: {
        nodes: [
          { __typename: "HeadRefForcePushedEvent", actor: { login: "gasho-epic", __typename: "Bot" } },
          { __typename: "HeadRefForcePushedEvent", actor: { login: "someone", __typename: "User" } },
          { __typename: "PullRequestCommit", commit: { author: { name: "gasho-epic[bot]", user: { login: "gasho-epic[bot]" } } } },
          { __typename: "PullRequestCommit", commit: { author: { name: "Other", user: null } } },
        ],
      },
      talk: {
        nodes: [
          { __typename: "IssueComment", author: { login: "gasho-epic", __typename: "Bot" } },
          // the link of the staging stage (#664), written with GITHUB_TOKEN
          { __typename: "IssueComment", author: { login: "github-actions", __typename: "Bot" } },
          { __typename: "IssueComment", author: { login: "reader", __typename: "User" } },
          { __typename: "PullRequestReview", state: "APPROVED", author: { login: "owner", __typename: "User" } },
          { __typename: "PullRequestReview", state: "CHANGES_REQUESTED", author: { login: "owner2", __typename: "User" } },
        ],
      },
    };
    assert.deepEqual(historyOf(pull), { hold: true, pushers: ["Other", "someone"], commenters: ["owner2", "reader"] });
    assert.deepEqual(historyOf({}), { hold: false, pushers: [], commenters: [] });
  });
});
