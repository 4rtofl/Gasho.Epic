// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { adminPage, duration, rate, when } from "../src/admin.ts";
import { costs, type Fetcher } from "../src/costs.ts";
import { deploy, emptyState, type Listing, queue, visit, awakeMsOf } from "../src/schedule.ts";

const A = "a".repeat(40);

/** Three deployments: two awake, one queued, n = 2. */
function listing(now: number): Listing {
  let s = emptyState(2);
  for (const pr of [11, 12, 13]) s = deploy(s, pr, A, 0).state;
  s = visit(s, 11, 60_000).state;
  s = visit(s, 12, 120_000).state;
  s = visit(s, 13, 180_000).state;
  return { n: s.n, max: 4, deployments: s.deployments.map((d) => ({ ...d, awakeTotalMs: awakeMsOf(d, now) })), queue: queue(s).map((d) => d.pr) };
}

describe("adminPage", () => {
  const now = 3_600_000;
  it("shows the slots, the queue, the deployments and the forms", async () => {
    const res = adminPage({ user: "rg", listing: listing(now), costs: { kind: "missing", message: "分析 API の鍵が無い" }, repo: "4rtofl/Gasho.Epic", now });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const html = await res.text();
    assert.match(html, /枠（n = 2）/);
    assert.match(html, /<td class="num">1<\/td><td><a href="\/11\/">#11<\/a>.*?<td class="num">59 分<\/td>/);
    assert.match(html, /<h2>待ち行列<\/h2>\n<div class="scroll"><table>.*?<tbody><tr><td class="num">1<\/td><td><a href="\/13\/">#13<\/a>.*?<td class="num">57 分前から<\/td>/);
    assert.match(html, /<header class="bar"><h1>検証ステージ 管理<\/h1>\n<nav>rg さん でログイン中 ｜ <a href="\/_staging\/">一覧<\/a> ｜ <a href="\/auth\/logout">ログアウト<\/a><\/nav><\/header>/);
    assert.match(html, /<footer>表示した時刻：1970\/01\/01 10:00:00（日本時間）<\/footer>/);
    assert.match(html, /<td>1970\/01\/01 09:00<\/td>/);
    assert.match(html, /<p class="notice">分析 API の鍵が無い<\/p>/);
    assert.doesNotMatch(html, /<font|<center|border-radius:[1-9]|box-shadow|gradient|@import|url\(|<link|<img/);
    assert.match(html, /name="n" min="1" max="4" value="2"/);
    assert.match(html, /action="\/admin\/deployments\/11\/sleep"/);
    assert.match(html, /action="\/admin\/deployments\/13\/remove"/);
    assert.match(html, /分析 API の鍵が無い/);
    assert.match(html, /込みの量を引く前の額（上限の見込み）/);
  });
  it("shows the cost and what could not be shown", async () => {
    const fetcher: Fetcher = async (_u, init) => {
      const q = String(JSON.parse(String(init.body)).query);
      const dataset = /accounts\([^)]*\) \{ (\w+)\(/.exec(q)?.[1] ?? "";
      return Response.json({ data: { viewer: { accounts: [{ [dataset]: [{ sum: { requests: 1e6, cpuTimeUs: 0 } }] }] } } });
    };
    const c = await costs({ target: { accountId: "0".repeat(32), scriptName: "gasho-epic-staging", bucketName: "gasho-epic-staging" }, token: "t", now: new Date("2026-12-11T00:00:00Z"), billingDay: 1, fetcher });
    const html = await adminPage({ user: "rg", listing: listing(now), costs: { kind: "costs", costs: c }, repo: "r/r", now, notice: { ok: false, text: "<b>n</b>" }, status: 400 }).text();
    assert.match(html, /期間 2026\/12\/01 09:00 〜 2027\/01\/01 09:00（日本時間）/);
    assert.match(html, /<td>リクエスト<\/td><td class="num">1,000,000 リクエスト<\/td>/);
    assert.match(html, /出せません：DO の名前空間の ID/);
    assert.match(html, /<p class="notice">&#60;b&#62;n&#60;\/b&#62;<\/p>/);
  });
  it("shows nothing up when nothing is up", async () => {
    const html = await adminPage({ user: "rg", listing: { n: 2, max: 4, deployments: [], queue: [] }, costs: { kind: "missing", message: "x" }, repo: "r/r", now }).text();
    assert.match(html, /待っている PR はありません/);
    assert.match(html, /上がっている PR はありません/);
    assert.equal((html.match(/>空き</g) ?? []).length, 2);
  });
  it("shows no free slot while more are awake than n", async () => {
    const l = listing(now);
    const html = await adminPage({ user: "rg", listing: { ...l, n: 1 }, costs: { kind: "missing", message: "x" }, repo: "r/r", now }).text();
    assert.equal((html.match(/>空き</g) ?? []).length, 0);
    assert.match(html, /起きている枠（2）が n を超えています/);
  });
});

describe("duration and when", () => {
  it("reads as Japanese", () => {
    assert.equal(duration(40_000), "40 秒");
    assert.equal(duration(3 * 60_000), "3 分");
    assert.equal(duration(65 * 60_000), "1 時間 5 分");
    assert.equal(duration(26 * 3600_000), "1 日 2 時間");
    assert.equal(when(Date.parse("2026-12-11T00:05:00Z")), "2026/12/11 09:05");
    assert.equal(when(Date.parse("2026-12-11T16:23:45Z"), true), "2026/12/12 01:23:45");
    assert.equal(rate(0.3), "$0.30");
    assert.equal(rate(0.0000025), "$0.0000025");
    assert.equal(rate(0.00000007), "$0.00000007");
    assert.equal(rate(0.001), "$0.001");
    assert.equal(rate(0.015), "$0.015");
    assert.equal(rate(12.5), "$12.50");
    assert.equal(rate(1), "$1.00");
  });
});
