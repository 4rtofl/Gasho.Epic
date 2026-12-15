// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appId, billingDay, costs, type Fetcher, graphql, namespaceIds, period, PRICES, queries, type Target } from "../src/costs.ts";

const ACCOUNT = "0".repeat(32);
const NS = ["1".repeat(32), "2".repeat(32)];
const APP = "a1b2c3d4-0000-4000-8000-000000000001";
const full: Target = { accountId: ACCOUNT, scriptName: "gasho-epic-staging", bucketName: "gasho-epic-staging", doNamespaceIds: NS, containerAppId: APP };

/** A stand-in for the GraphQL Analytics API: answers each dataset with the rows given, and keeps what it was asked. */
function fake(rows: Record<string, unknown[]>, o: { errors?: Record<string, string>; status?: number } = {}) {
  const asked: { url: string; auth: string | null; query: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    const query = String(JSON.parse(String(init.body)).query);
    asked.push({ url, auth: new Headers(init.headers).get("authorization"), query });
    const dataset = /accounts\([^)]*\) \{ (\w+)\(/.exec(query)?.[1] ?? "";
    if (o.errors?.[dataset]) return Response.json({ data: null, errors: [{ message: o.errors[dataset] }] });
    return Response.json({ data: { viewer: { accounts: [{ [dataset]: rows[dataset] ?? [] }] } }, errors: null }, { status: o.status ?? 200 });
  };
  return { fetcher, asked };
}

describe("period", () => {
  it("runs from the billing day to the next, in UTC", () => {
    const p = period(new Date("2026-12-11T05:00:00Z"), 1);
    assert.equal(p.start.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(p.end.toISOString(), "2027-01-01T00:00:00.000Z");
    const q = period(new Date("2026-12-11T05:00:00Z"), 15);
    assert.equal(q.start.toISOString(), "2026-11-15T00:00:00.000Z");
    assert.equal(q.end.toISOString(), "2026-12-15T00:00:00.000Z");
    const r = period(new Date("2027-01-03T00:00:00Z"), 20);
    assert.equal(r.start.toISOString(), "2026-12-20T00:00:00.000Z");
  });
  it("reads the billing day, 1 when it is not one", () => {
    assert.equal(billingDay("15"), 15);
    for (const v of [undefined, "", "0", "29", "x", "1.5"]) assert.equal(billingDay(v), 1, String(v));
  });
});

describe("queries", () => {
  const p = period(new Date("2026-12-11T00:00:00Z"), 1);
  it("narrows every dataset to the stage's own script, namespaces, application and bucket", () => {
    const { queries: qs, unset } = queries(full, p);
    assert.deepEqual(unset, {});
    const text = qs.map((q) => graphql(ACCOUNT, q));
    assert.equal(text.length, 6);
    assert.match(text.find((t) => t.includes("durableObjectsInvocationsAdaptiveGroups")) ?? "", /scriptName: "gasho-epic-staging"/);
    assert.match(text.find((t) => t.includes("durableObjectsPeriodicGroups")) ?? "", /namespaceId_in/);
    for (const t of text) {
      assert.match(t, new RegExp(`accountTag: "${ACCOUNT}"`));
      assert.match(t, /datetime_geq: "2026-12-01T00:00:00.000Z", datetime_lt: "2027-01-01T00:00:00.000Z"/);
      assert.match(t, /scriptName: "gasho-epic-staging"|namespaceId_in: \["1{32}", "2{32}"\]|applicationId: "a1b2c3d4-|bucketName: "gasho-epic-staging"/, t);
    }
  });
  it("leaves out a part whose IDs are not known, and says so", () => {
    const { queries: qs, unset } = queries({ ...full, doNamespaceIds: [], containerAppId: undefined }, p);
    assert.deepEqual(qs.map((q) => q.dataset), ["workersInvocationsAdaptive", "durableObjectsInvocationsAdaptiveGroups", "r2OperationsAdaptiveGroups", "r2StorageAdaptiveGroups"]);
    assert.ok(unset.durableObjects);
    assert.ok(unset.containers);
  });
  it("never writes a value of the wrong shape into a query", () => {
    const { queries: qs } = queries({ ...full, scriptName: 'x" } evil', doNamespaceIds: ['1" }'], containerAppId: '") {' }, p);
    assert.deepEqual(qs.map((q) => q.dataset), ["r2OperationsAdaptiveGroups", "r2StorageAdaptiveGroups"]);
  });
  it("reads the IDs of the settings", () => {
    assert.deepEqual(namespaceIds(` ${NS[0]},${NS[1]} nope`), NS);
    assert.equal(appId(` ${APP} `), APP);
    assert.equal(appId("no spaces allowed here"), undefined);
  });
});

describe("costs", () => {
  const now = new Date("2026-12-16T00:00:00Z"); // 15 of the period's 31 days gone (billing day 1, December)
  const rows = {
    workersInvocationsAdaptive: [{ sum: { requests: 2_000_000, cpuTimeUs: 3_000_000_000 } }],
    durableObjectsInvocationsAdaptiveGroups: [{ sum: { requests: 500_000 } }, { sum: { requests: 500_000 } }],
    durableObjectsPeriodicGroups: [{ sum: { duration: 3600 * 0.128, rowsRead: 1e6, rowsWritten: 2e6, inboundWebsocketMsgCount: 200 } }],
    containersUsageAdaptiveGroups: [{ sum: { cpuTimeSec: 1000, allocatedMemory: 3600 * 2 ** 30, allocatedDisk: 3600e9, txBytes: 2e9 } }],
    r2OperationsAdaptiveGroups: [
      { sum: { requests: 1_000_000 }, dimensions: { actionType: "PutObject" } },
      { sum: { requests: 2_000_000 }, dimensions: { actionType: "GetObject" } },
      { sum: { requests: 9_000_000 }, dimensions: { actionType: "DeleteObject" } },
    ],
    r2StorageAdaptiveGroups: [{ max: { payloadSize: 10e9, metadataSize: 0 } }, { max: { payloadSize: 31e9, metadataSize: 0 } }],
  };

  it("prices the usage, before the included amounts", async () => {
    const f = fake(rows);
    const c = await costs({ target: full, token: "tok", now, billingDay: 1, fetcher: f.fetcher });
    assert.equal(f.asked.length, 6);
    for (const a of f.asked) {
      assert.equal(a.url, "https://api.cloudflare.com/client/v4/graphql");
      assert.equal(a.auth, "Bearer tok");
    }
    const line = (key: string) => c.sections.flatMap((s) => s.lines).filter((l) => l.key === key);
    const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
    near(line("workerRequests")[0].usd, 0.6);
    near(line("workerCpuMs")[0].quantity, 3_000_000);
    near(line("workerCpuMs")[0].usd, 0.06);
    // 1M requests + 200 WebSocket messages / 20
    near(line("doRequests").reduce((a, l) => a + l.quantity, 0), 1_000_010);
    near(line("doDurationGbS")[0].quantity, 3600 * 0.128);
    near(line("doRowsWritten")[0].usd, 2);
    near(line("containerMemoryGibS")[0].usd, 3600 * PRICES.containerMemoryGibS.usd);
    near(line("containerCpuS")[0].usd, 1000 * 0.00002);
    near(line("containerDiskGbS")[0].quantity, 3600);
    near(line("containerEgressGb")[0].usd, 2 * 0.05);
    near(line("r2ClassA")[0].usd, 4.5);
    near(line("r2ClassB")[0].usd, 0.72);
    // 31 GB, for 15 of the period's 31 days
    near(line("r2StorageGbMonth")[0].quantity, (31 * 15) / 31);
    const total = c.sections.flatMap((s) => s.lines).reduce((a, l) => a + l.usd, 0);
    near(c.usd, total);
    near(c.projectedUsd, (total * 31) / 15);
    assert.ok(c.sections.every((s) => s.problems.length === 0));
  });

  it("shows the Durable Objects' requests before their namespace IDs are known", async () => {
    const f = fake(rows);
    const c = await costs({ target: { ...full, doNamespaceIds: undefined }, token: "tok", now, billingDay: 1, fetcher: f.fetcher });
    const d = c.sections.find((s) => s.section === "durableObjects");
    assert.deepEqual(d?.lines.map((l) => l.key), ["doRequests"]);
    assert.match(d?.problems[0] ?? "", /稼働時間と SQLite の行は出せません/);
  });

  it("shows the rest when a dataset fails or an ID is not set", async () => {
    const f = fake(rows, { errors: { r2StorageAdaptiveGroups: "does not have access to the path" } });
    const c = await costs({ target: { ...full, containerAppId: undefined }, token: "tok", now, billingDay: 1, fetcher: f.fetcher });
    const by = Object.fromEntries(c.sections.map((s) => [s.section, s]));
    assert.equal(by.containers.lines.length, 0);
    assert.match(by.containers.problems[0], /コンテナのアプリの ID/);
    assert.match(by.r2.problems[0], /r2StorageAdaptiveGroups.*does not have access/);
    assert.deepEqual(by.r2.lines.map((l) => l.key), ["r2ClassA", "r2ClassB"]);
    assert.equal(by.workers.lines.length, 2);
    assert.equal(by.durableObjects.lines.length, 5);
  });

  it("says when the API cannot be reached or answers no account", async () => {
    const down: Fetcher = async () => {
      throw new Error("connection refused");
    };
    const c = await costs({ target: full, token: "tok", now, billingDay: 1, fetcher: down });
    assert.equal(c.usd, 0);
    assert.ok(c.sections.every((s) => s.problems.some((p) => /届きません/.test(p))));
    const none: Fetcher = async () => Response.json({ data: { viewer: { accounts: [] } }, errors: null });
    const d = await costs({ target: full, token: "tok", now, billingDay: 1, fetcher: none });
    assert.ok(d.sections[0].problems.some((p) => /アカウントが返りません/.test(p)));
  });
});
