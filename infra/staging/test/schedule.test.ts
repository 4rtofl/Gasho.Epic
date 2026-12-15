// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  awakeMsOf,
  BUSY_MAX_MS,
  deploy,
  emptyState,
  IDLE_MS,
  parseIdle,
  QUEUE_TTL_MS,
  queue,
  remove,
  setN,
  shouldSleep,
  sleep,
  tick,
  visit,
  type State,
} from "../src/schedule.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

/** Three deployments, all asleep, n = 2. */
function three(): State {
  let s = emptyState(2);
  for (const pr of [1, 2, 3]) s = deploy(s, pr, A, 0).state;
  return s;
}

describe("deploy", () => {
  it("starts asleep and runs nothing", () => {
    const r = deploy(emptyState(), 7, A, 100);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.state.deployments, [{ pr: 7, sha: A, deployedAt: 100, phase: "asleep", awakeMs: 0 }]);
  });
  it("starts an awake one again on a new sha, and does nothing on the same sha", () => {
    let s = deploy(emptyState(), 7, A, 0).state;
    s = visit(s, 7, 10).state;
    assert.deepEqual(deploy(s, 7, A, 20).effects, []);
    const r = deploy(s, 7, B, 20);
    assert.deepEqual(r.effects, [{ kind: "stop", pr: 7 }, { kind: "start", pr: 7, sha: B }]);
    assert.equal(r.state.deployments[0].sha, B);
    assert.equal(r.state.deployments[0].phase, "awake");
  });
});

describe("visit", () => {
  it("wakes while a slot is free, then queues and tells the place", () => {
    let s = three();
    let r = visit(s, 1, 0);
    assert.deepEqual(r.view, { kind: "awake", sha: A });
    assert.deepEqual(r.effects, [{ kind: "start", pr: 1, sha: A }]);
    s = visit(r.state, 2, 0).state;
    r = visit(s, 3, 5);
    assert.deepEqual(r.view, { kind: "queued", position: 1, of: 1 });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.state.deployments.filter((d) => d.phase === "awake").map((d) => d.slot), [0, 1]);
  });
  it("says missing for a pull request that is not up", () => {
    assert.deepEqual(visit(three(), 9, 0).view, { kind: "missing" });
  });
  it("wakes the head of the queue when a slot frees", () => {
    let s = three();
    s = visit(s, 1, 0).state;
    s = visit(s, 2, 0).state;
    s = visit(s, 3, 0).state;
    const r = sleep(s, 1, 60_000);
    assert.deepEqual(r.effects, [{ kind: "stop", pr: 1 }, { kind: "start", pr: 3, sha: A }]);
    const three_ = r.state.deployments.find((d) => d.pr === 3)!;
    assert.equal(three_.phase, "awake");
    assert.equal(three_.slot, 0);
    assert.equal(awakeMsOf(r.state.deployments.find((d) => d.pr === 1)!, 99_999), 60_000);
  });
  it("gives up a place nobody asked about for a while", () => {
    let s = three();
    s = visit(s, 1, 0).state;
    s = visit(s, 2, 0).state;
    s = visit(s, 3, 0).state;
    const r = tick(s, QUEUE_TTL_MS);
    assert.equal(queue(r.state).length, 0);
    assert.equal(r.state.deployments.find((d) => d.pr === 3)!.phase, "asleep");
    assert.deepEqual(r.effects, []);
  });
  it("keeps the order of the queue", () => {
    let s = emptyState(1);
    for (const pr of [1, 2, 3]) s = deploy(s, pr, A, 0).state;
    s = visit(s, 1, 0).state;
    s = visit(s, 3, 1).state;
    s = visit(s, 2, 2).state;
    assert.deepEqual(visit(s, 2, 3).view, { kind: "queued", position: 2, of: 2 });
    assert.deepEqual(visit(s, 3, 3).view, { kind: "queued", position: 1, of: 2 });
  });
});

describe("remove", () => {
  it("stops an awake one and hands its slot on", () => {
    let s = three();
    s = visit(s, 1, 0).state;
    s = visit(s, 2, 0).state;
    s = visit(s, 3, 0).state;
    const r = remove(s, 2, 10);
    assert.deepEqual(r.effects, [{ kind: "stop", pr: 2 }, { kind: "start", pr: 3, sha: A }]);
    assert.deepEqual(r.state.deployments.map((d) => d.pr), [1, 3]);
  });
  it("does nothing for one that is not there", () => {
    assert.deepEqual(remove(three(), 9, 0).effects, []);
  });
});

describe("setN", () => {
  it("wakes the queue when it grows", () => {
    let s = three();
    s = visit(s, 1, 0).state;
    s = visit(s, 2, 0).state;
    s = visit(s, 3, 0).state;
    const r = setN(s, 3, 3, 1);
    assert.equal(r.error, undefined);
    assert.equal(r.state.n, 3);
    assert.deepEqual(r.effects, [{ kind: "start", pr: 3, sha: A }]);
  });
  it("refuses n over max_instances, under 1, or not an integer, and changes nothing", () => {
    let s = three();
    s = visit(s, 1, 0).state;
    s = visit(s, 2, 0).state;
    s = visit(s, 3, 0).state;
    for (const n of [4, 0, -1, 1.5, Number.NaN]) {
      const r = setN(s, n, 3, 1);
      assert.ok(r.error, String(n));
      assert.deepEqual(r.state, s, String(n));
      assert.deepEqual(r.effects, [], String(n));
    }
    assert.match(setN(s, 4, 3, 1).error ?? "", /max_instances（3）/);
  });
  it("does not stop awake ones when it shrinks", () => {
    let s = three();
    s = visit(s, 1, 0).state;
    s = visit(s, 2, 0).state;
    const r = setN(s, 1, 3, 1);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(visit(r.state, 3, 2).view, { kind: "queued", position: 1, of: 1 });
  });
});

describe("shouldSleep", () => {
  const awakeAt = (t: number) => visit(deploy(emptyState(), 1, A, 0).state, 1, t).state.deployments[0];
  it("sleeps after IDLE_MS with no input and no session at work", () => {
    const d = awakeAt(0);
    assert.equal(shouldSleep(d, { lastUserInputAt: null, busySessions: 0 }, IDLE_MS - 1), false);
    assert.equal(shouldSleep(d, { lastUserInputAt: null, busySessions: 0 }, IDLE_MS), true);
  });
  it("counts from the last input", () => {
    const d = awakeAt(0);
    const last = new Date(10 * 60_000).toISOString();
    assert.equal(shouldSleep(d, { lastUserInputAt: last, busySessions: 0 }, IDLE_MS + 60_000), false);
    assert.equal(shouldSleep(d, { lastUserInputAt: last, busySessions: 0 }, 10 * 60_000 + IDLE_MS), true);
  });
  it("keeps one with a session at work awake, up to BUSY_MAX_MS", () => {
    const d = awakeAt(0);
    assert.equal(shouldSleep(d, { lastUserInputAt: null, busySessions: 1 }, IDLE_MS * 2), false);
    assert.equal(shouldSleep(d, { lastUserInputAt: null, busySessions: 1 }, BUSY_MAX_MS), true);
  });
  it("counts from the wake when the hub does not answer", () => {
    const d = awakeAt(1000);
    assert.equal(shouldSleep(d, undefined, IDLE_MS), false);
    assert.equal(shouldSleep(d, undefined, IDLE_MS + 1000), true);
  });
});

describe("parseIdle", () => {
  it("takes the hub's answer and nothing else", () => {
    assert.deepEqual(parseIdle({ lastUserInputAt: null, busySessions: 0 }), { lastUserInputAt: null, busySessions: 0 });
    assert.deepEqual(parseIdle({ lastUserInputAt: "2026-12-11T00:00:00Z", busySessions: 2 }), { lastUserInputAt: "2026-12-11T00:00:00Z", busySessions: 2 });
    assert.equal(parseIdle({ lastUserInputAt: "yesterday", busySessions: 0 }), undefined);
    assert.equal(parseIdle({ lastUserInputAt: null }), undefined);
    assert.equal(parseIdle(null), undefined);
  });
});
