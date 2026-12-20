// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BETA,
  CHECKLIST,
  VERDICTS,
  decide,
  existingJudge,
  formField,
  judgeBody,
  judgeTitle,
  judgedMarker,
  parseJudgeMarker,
  verdictOf,
  type ClosedIssue,
} from "./plan.ts";

const epicPull = { number: 300, merged: true, repo: "4rtofl/Gasho.Epic", baseRefName: "main", headRefName: "epic/280" };
const closed = (over: Partial<ClosedIssue> = {}): ClosedIssue => ({
  number: 280,
  title: "セッションの一覧に色を付ける",
  state: "CLOSED",
  stateReason: "COMPLETED",
  labels: ["beta", "bump:minor"],
  body: "",
  closer: { kind: "pull_request", pulls: [epicPull] },
  ...over,
});

describe("decide", () => {
  it("opens a judge issue for a beta issue closed by its Epic pull request", () => {
    assert.deepEqual(decide(closed()), { kind: "open", epicPull: 300 });
  });
  it("finds the Epic pull request when GitHub recorded its merge commit as the closer", () => {
    const other = { ...epicPull, number: 10, headRefName: "feat/1-x", merged: true };
    assert.deepEqual(decide(closed({ closer: { kind: "commit", pulls: [other, epicPull] } })), { kind: "open", epicPull: 300 });
  });
  it("does not open one for an issue without beta", () => {
    assert.equal(decide(closed({ labels: ["bump:minor"] })).kind, "skip");
  });
  it("does not open one for an issue closed as not planned", () => {
    const d = decide(closed({ stateReason: "NOT_PLANNED" }));
    assert.deepEqual(d, { kind: "skip", why: "NOT_PLANNED で閉じた" });
  });
  it("does not open one for an issue closed by hand, or by a pull request that is not an Epic one", () => {
    assert.equal(decide(closed({ closer: { kind: "none", pulls: [] } })).kind, "skip");
    const sub = { ...epicPull, headRefName: "feat/264-beta-flow" };
    assert.equal(decide(closed({ closer: { kind: "pull_request", pulls: [sub] } })).kind, "skip");
    const unmerged = { ...epicPull, merged: false };
    assert.equal(decide(closed({ closer: { kind: "pull_request", pulls: [unmerged] } })).kind, "skip");
    const elsewhere = { ...epicPull, repo: "4rtofl/Gasho.Hub" };
    assert.equal(decide(closed({ closer: { kind: "pull_request", pulls: [elsewhere] } })).kind, "skip");
  });
  it("does not open one for an open issue", () => {
    assert.equal(decide(closed({ state: "OPEN", stateReason: null })).kind, "skip");
  });
});

describe("existingJudge", () => {
  it("finds the judge issue opened for the closed issue among those that refer to it", () => {
    const refs = [
      { number: 290, repo: "4rtofl/Gasho.Epic", body: "#280 に関係" },
      { number: 301, repo: "4rtofl/Gasho.Epic", body: `${judgedMarker(280)}\n…` },
    ];
    assert.equal(existingJudge(280, refs), 301);
  });
  it("does not take one opened for another issue, or one in another repository", () => {
    const refs = [
      { number: 301, repo: "4rtofl/Gasho.Epic", body: judgedMarker(281) },
      { number: 5, repo: "4rtofl/Gasho.Hub", body: judgedMarker(280) },
    ];
    assert.equal(existingJudge(280, refs), undefined);
  });
});

describe("judge issue", () => {
  const body = [
    "### 背景",
    "",
    "困っている",
    "",
    "### 仮説",
    "",
    "一覧で探す時間が減るはず",
    "二行め",
    "",
    "### 確かめ方",
    "",
    "_No response_",
    "",
    "### 変更の大きさの見立て",
    "",
    "わからない",
  ].join("\n");

  it("reads an answer of the issue form, and none for _No response_ or a missing question", () => {
    assert.equal(formField(body, "仮説"), "一覧で探す時間が減るはず\n二行め");
    assert.equal(formField(body, "確かめ方"), undefined);
    assert.equal(formField("本文だけ", "仮説"), undefined);
    assert.equal(formField(body.replace(/\n/g, "\r\n"), "仮説"), "一覧で探す時間が減るはず\n二行め");
  });

  it("names the original title, and the round from the second on", () => {
    assert.equal(judgeTitle("色を付ける", 1), "Beta の判定：色を付ける");
    assert.equal(judgeTitle("色を付ける", 2), "Beta の判定：色を付ける（2 周め）");
    assert.ok(judgeTitle("あ".repeat(400), 1).length <= 256);
  });

  it("links the original, quotes its hypothesis and how to try it, and lists the questions of #218", () => {
    const text = judgeBody({ original: { number: 280, title: "色を付ける", body }, closed: 280, epicPull: 300, round: 1 });
    assert.deepEqual(parseJudgeMarker(text), { original: 280, round: 1 });
    assert.ok(text.includes(judgedMarker(280)));
    assert.match(text, /#280「色を付ける」が、Epic の PR #300 のマージで Gasho Canary に出ました/);
    assert.match(text, /### 仮説\n\n> 一覧で探す時間が減るはず\n> 二行め\n/);
    assert.match(text, /### 確かめ方\n\n（元の Issue に書かれていません/);
    for (const q of CHECKLIST) assert.ok(text.includes(`- [ ] ${q}\n`), q);
    for (const l of ["beta:ga", "beta:plugin", "beta:iterate", "beta:drop"]) assert.ok(text.includes(`\`${l}\``), l);
    assert.doesNotMatch(text, /前の判定/);
  });

  it("says the feature is in the Gasho Canary build only, with no channel, switch or feature list (#1173)", () => {
    const text = judgeBody({ original: { number: 280, title: "色を付ける", body }, closed: 280, epicPull: 300, round: 1 });
    assert.match(text, /Gasho Canary で使ってみて/);
    assert.doesNotMatch(text, /チャネル|features\.json|Beta 機能の一覧|フラグ|On\/Off|On・Off/);
    assert.match(text, /4rtofl\/Gasho\.Plugins の作業も要ります/);
  });

  it("asks for the work of each verdict on the Canary implementation (#1173)", () => {
    assert.match(VERDICTS.ga.work, /Canary の実装を Stable の側に移し、古いほうを消す PR にする/);
    assert.match(VERDICTS.plugin.work, /Gasho\.Plugins に移し、Canary から外す/);
    assert.match(VERDICTS.iterate.work, /Canary の実装のまま直す/);
    assert.match(VERDICTS.drop.work, /Canary の実装を消す/);
    assert.match(VERDICTS.iterate.description, /Canary のまま直して/);
    for (const v of Object.values(VERDICTS)) assert.doesNotMatch(v.work + v.description, /フラグ|features\.json|Beta 機能の一覧|concluded/, v.label);
    assert.match(BETA.description, /Gasho Canary のビルドにだけ入れる Feature/);
  });

  it("leaves the sub-issues to the person who takes the work on (#461)", () => {
    const text = judgeBody({ original: { number: 280, title: "色を付ける", body }, closed: 280, epicPull: 300, round: 1 });
    assert.match(text, /作業の sub-issue は、取りかかる人が、変更が要るリポジトリに立てて、この Issue につなぎます/);
    assert.doesNotMatch(text, /bot が、作業の sub-issue を立て/);
  });

  it("keeps the six questions of #263 word for word", () => {
    assert.deepEqual(CHECKLIST, [
      "外部サービスや CLI に頼るか",
      "有効にしただけで、LLM や API の費用を全員に課すか",
      "利用者が押さずに状態を変える、または入れる人に信頼の判断を求める能力を持つか",
      "1 つしか入らない枠の選択肢の 1 つか",
      "誰にでも要るか",
      "Beta のあいだに仕様が落ち着いたか",
    ]);
  });

  it("in the next round, points at the previous judge issue and is keyed on it", () => {
    const text = judgeBody({ original: { number: 280, title: "色を付ける", body }, closed: 301, epicPull: 320, round: 2, previous: 301 });
    assert.deepEqual(parseJudgeMarker(text), { original: 280, round: 2 });
    assert.ok(text.includes(judgedMarker(301)));
    assert.ok(!text.includes(judgedMarker(280)));
    assert.match(text, /前の判定 #301 で「改善」と決め/);
  });
});

describe("verdictOf", () => {
  it("takes the one verdict label", () => {
    assert.deepEqual(verdictOf(["beta:plugin", "triage"]), { kind: "one", verdict: "plugin" });
  });
  it("tells none from several", () => {
    assert.deepEqual(verdictOf(["triage"]), { kind: "none" });
    assert.deepEqual(verdictOf(["beta:ga", "beta:drop"]), { kind: "several", labels: ["beta:ga", "beta:drop"] });
  });
  it("does not take `beta` itself for a verdict", () => {
    assert.deepEqual(verdictOf(["beta"]), { kind: "none" });
  });
});

