// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// This billing period's cost of the staging stage, for the dashboard (#615, #631), with no Cloudflare in it, so
// node --test can test it with a fake of the GraphQL Analytics API.
//
// - It reads only the stage's own usage: the Worker and its Durable Objects' requests by the script name, the rest of
//   the Durable Objects' usage by their namespace IDs, the container by its application ID, and the R2 bucket by name.
//   Never the account's other Workers.
// - The included amounts of the Workers Paid plan are shared with the account's other Workers, whose usage it does not
//   read, so it does not take them off: the amount is the price of all the usage, before the included amounts. An upper
//   bound of what the stage adds to the bill. The page says so.
// - It reads no billing information (payments, invoices): only usage, times PRICES.
// - Each dataset is asked on its own, so one that fails (or a missing ID) leaves the others shown.

/**
 * The Workers Paid prices, in USD, per `per` units. The one place to change them.
 *
 * Checked on 2026-12-11 against:
 * - Workers: https://developers.cloudflare.com/workers/platform/pricing/
 * - Durable Objects: https://developers.cloudflare.com/durable-objects/platform/pricing/
 *   (duration is billed for 128 MB per object, whatever it uses. The analytics API's `duration` is already in GB-s:
 *   activeTime (µs) / 1e6 × 0.128, checked on the account on 2026-12-11)
 * - Containers: https://developers.cloudflare.com/containers/pricing/
 *   (memory and disk by the instance type's size, CPU by active use; egress by region: $0.025 to $0.05 per GB, the
 *   highest is taken)
 * - R2: https://developers.cloudflare.com/r2/pricing/
 *   (Standard storage is $0.015 per GB-month for the accounts that have it now; the page says it becomes $0.0185 on
 *   2027-03-15)
 */
export const PRICES = {
  workerRequests: { usd: 0.3, per: 1e6, unit: "リクエスト" },
  workerCpuMs: { usd: 0.02, per: 1e6, unit: "CPU ms" },
  doRequests: { usd: 0.15, per: 1e6, unit: "リクエスト" },
  doDurationGbS: { usd: 12.5, per: 1e6, unit: "GB-s" },
  doRowsRead: { usd: 0.001, per: 1e6, unit: "行" },
  doRowsWritten: { usd: 1.0, per: 1e6, unit: "行" },
  containerMemoryGibS: { usd: 0.0000025, per: 1, unit: "GiB-s" },
  containerCpuS: { usd: 0.00002, per: 1, unit: "vCPU-s" },
  containerDiskGbS: { usd: 0.00000007, per: 1, unit: "GB-s" },
  containerEgressGb: { usd: 0.05, per: 1, unit: "GB" },
  r2ClassA: { usd: 4.5, per: 1e6, unit: "回" },
  r2ClassB: { usd: 0.36, per: 1e6, unit: "回" },
  r2StorageGbMonth: { usd: 0.015, per: 1, unit: "GB-月" },
} as const;

export type PriceKey = keyof typeof PRICES;

/** The date the prices above were checked. */
export const PRICES_CHECKED = "2026-12-11";

/** Incoming WebSocket messages are billed as DO requests at 20:1 (DO pricing, footnote 2). */
export const WS_MESSAGES_PER_REQUEST = 20;

/** R2 operations that are Class A (R2 pricing). Deletes and aborts are free; the rest is Class B. */
const R2_CLASS_A = /^(ListBuckets|PutBucket|ListObjects|PutObject|CopyObject|CompleteMultipartUpload|CreateMultipartUpload|LifecycleStorageTierTransition|ListMultipartUploads|UploadPart|UploadPartCopy|ListParts|PutBucketEncryption|PutBucketCors|PutBucketLifecycleConfiguration)$/;
const R2_FREE = /^(DeleteObject|DeleteObjects|DeleteBucket|AbortMultipartUpload)$/;

export const GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";

// ---- The billing period ----

export interface Period {
  start: Date;
  end: Date;
}

/** The billing day (1 to 28) of the setting BILLING_DAY; 1 when unset or not one. */
export function billingDay(raw: string | undefined): number {
  const d = Number(raw);
  return Number.isInteger(d) && d >= 1 && d <= 28 ? d : 1;
}

/** The billing period now is in: from the billing day of this month (or the last, before it) to that of the next, UTC. */
export function period(now: Date, day: number): Period {
  let y = now.getUTCFullYear();
  let m = now.getUTCMonth();
  if (now.getUTCDate() < day) m -= 1;
  const start = new Date(Date.UTC(y, m, day));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, day));
  return { start, end };
}

// ---- What to ask, and of what ----

/** The stage's own names and IDs: what the usage is narrowed to. An ID that is not known is undefined. */
export interface Target {
  accountId: string;
  scriptName: string;
  bucketName: string;
  /** The Durable Object namespaces of the stage's classes (Reception, Slot). */
  doNamespaceIds?: string[];
  /** The Containers application of Slot. */
  containerAppId?: string;
}

const HEX32 = /^[0-9a-f]{32}$/;
const APP_ID = /^[0-9a-zA-Z-]{8,64}$/;
const NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/** The IDs of a setting: split by commas or spaces; only ones of the shape kept. */
export function namespaceIds(raw: string | undefined): string[] {
  return (raw ?? "").split(/[\s,]+/).filter((s) => HEX32.test(s));
}

export function appId(raw: string | undefined): string | undefined {
  const s = (raw ?? "").trim();
  return APP_ID.test(s) ? s : undefined;
}

export type Section = "workers" | "durableObjects" | "containers" | "r2";

interface Query {
  section: Section;
  dataset: string;
  filter: Record<string, unknown>;
  selection: string;
}

/** The queries to send, one per dataset. The values are checked, then written into the query as literals. */
export function queries(t: Target, p: Period): { queries: Query[]; unset: Partial<Record<Section, string>> } {
  const time = { datetime_geq: p.start.toISOString(), datetime_lt: p.end.toISOString() };
  const out: Query[] = [];
  const unset: Partial<Record<Section, string>> = {};
  if (NAME.test(t.scriptName)) {
    out.push({ section: "workers", dataset: "workersInvocationsAdaptive", filter: { scriptName: t.scriptName, ...time }, selection: "sum { requests cpuTimeUs }" });
    out.push({ section: "durableObjects", dataset: "durableObjectsInvocationsAdaptiveGroups", filter: { scriptName: t.scriptName, ...time }, selection: "sum { requests }" });
  }
  const ns = (t.doNamespaceIds ?? []).filter((s) => HEX32.test(s));
  if (ns.length) {
    out.push({
      section: "durableObjects",
      dataset: "durableObjectsPeriodicGroups",
      filter: { namespaceId_in: ns, ...time },
      selection: "sum { duration rowsRead rowsWritten inboundWebsocketMsgCount }",
    });
  } else unset.durableObjects = "DO の名前空間の ID が無いので、稼働時間と SQLite の行は出せません（README「費用の見込み」）";
  const app = appId(t.containerAppId);
  if (app) {
    out.push({
      section: "containers",
      dataset: "containersUsageAdaptiveGroups",
      filter: { applicationId: app, ...time },
      selection: "sum { cpuTimeSec allocatedMemory allocatedDisk txBytes }",
    });
  } else unset.containers = "コンテナのアプリの ID がありません（README「費用の見込み」）";
  if (NAME.test(t.bucketName)) {
    out.push({ section: "r2", dataset: "r2OperationsAdaptiveGroups", filter: { bucketName: t.bucketName, ...time }, selection: "sum { requests } dimensions { actionType }" });
    out.push({ section: "r2", dataset: "r2StorageAdaptiveGroups", filter: { bucketName: t.bucketName, ...time }, selection: "max { payloadSize metadataSize }" });
  }
  return { queries: out, unset };
}

/** A GraphQL literal of a filter value: strings and lists of strings, as JSON writes them (they are checked above). */
function literal(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(literal).join(", ")}]`;
  return JSON.stringify(String(v));
}

export function graphql(accountId: string, q: Query): string {
  const filter = Object.entries(q.filter)
    .map(([k, v]) => `${k}: ${literal(v)}`)
    .join(", ");
  return `query { viewer { accounts(filter: { accountTag: ${literal(accountId)} }) { ${q.dataset}(limit: 10000, filter: { ${filter} }) { ${q.selection} } } } }`;
}

// ---- The answer ----

export interface Line {
  key: PriceKey;
  label: string;
  /** The usage, in PRICES[key].unit. */
  quantity: number;
  usd: number;
}

export interface SectionResult {
  section: Section;
  lines: Line[];
  /** Why (part of) it is not shown: an ID that is not set, or the API's error. */
  problems: string[];
}

export interface Costs {
  period: Period;
  /** Up to now (the period's start to now). */
  asOf: Date;
  sections: SectionResult[];
  /** The sum of the lines: before the included amounts. */
  usd: number;
  /** usd stretched over the whole period at the same pace. */
  projectedUsd: number;
}

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const SECTION_ORDER: Section[] = ["workers", "durableObjects", "containers", "r2"];

export const SECTION_LABEL: Record<Section, string> = {
  workers: "Workers",
  durableObjects: "Durable Objects",
  containers: "コンテナ",
  r2: "R2",
};

const line = (key: PriceKey, label: string, quantity: number): Line => ({
  key,
  label,
  quantity,
  usd: (quantity / PRICES[key].per) * PRICES[key].usd,
});

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

type Row = { sum?: Record<string, unknown>; max?: Record<string, unknown>; dimensions?: Record<string, unknown> };

/** Sends one query; the rows, or an error. */
async function ask(fetcher: Fetcher, url: string, token: string, body: string): Promise<{ rows: Row[] } | { error: string }> {
  let res: Response;
  try {
    res = await fetcher(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body,
    });
  } catch (err) {
    return { error: `分析 API に届きません：${err instanceof Error ? err.message : err}` };
  }
  const v = (await res.json().catch(() => undefined)) as
    | { data?: { viewer?: { accounts?: Record<string, Row[] | undefined>[] } } | null; errors?: { message?: string }[] | null }
    | undefined;
  if (v?.errors?.length) return { error: `分析 API：${v.errors.map((e) => e.message ?? "?").join("; ")}` };
  if (!res.ok) return { error: `分析 API：HTTP ${res.status}` };
  const account = v?.data?.viewer?.accounts?.[0];
  if (!account) return { error: "分析 API：アカウントが返りません（CF_ACCOUNT_ID と鍵の権限を確かめてください）" };
  const rows = Object.values(account)[0];
  return { rows: Array.isArray(rows) ? rows : [] };
}

/** Turns each dataset's rows into priced lines. */
export function price(answers: { dataset: string; rows: Row[] }[], p: Period, asOf: Date): Record<Section, Line[]> {
  const out: Record<Section, Line[]> = { workers: [], durableObjects: [], containers: [], r2: [] };
  // Storage is billed per GB-month: the largest size in the period, for the part of the period gone so far.
  const months = Math.max(0, Math.min(asOf.getTime(), p.end.getTime()) - p.start.getTime()) / (p.end.getTime() - p.start.getTime());
  for (const { dataset, rows } of answers) {
    const sum = (f: string) => rows.reduce((a, r) => a + num(r.sum?.[f]), 0);
    const max = (f: string) => rows.reduce((a, r) => Math.max(a, num(r.max?.[f])), 0);
    if (dataset === "workersInvocationsAdaptive") {
      out.workers.push(line("workerRequests", "リクエスト", sum("requests")), line("workerCpuMs", "CPU 時間", sum("cpuTimeUs") / 1000));
    } else if (dataset === "durableObjectsInvocationsAdaptiveGroups") {
      out.durableObjects.push(line("doRequests", "リクエスト", sum("requests")));
    } else if (dataset === "durableObjectsPeriodicGroups") {
      const ws = sum("inboundWebsocketMsgCount");
      if (ws > 0) out.durableObjects.push(line("doRequests", "WebSocket の受信（20 通で 1 リクエスト）", ws / WS_MESSAGES_PER_REQUEST));
      out.durableObjects.push(
        line("doDurationGbS", "稼働時間（128 MB として）", sum("duration")),
        line("doRowsRead", "SQLite の読んだ行", sum("rowsRead")),
        line("doRowsWritten", "SQLite の書いた行", sum("rowsWritten")),
      );
    } else if (dataset === "containersUsageAdaptiveGroups") {
      out.containers.push(
        line("containerMemoryGibS", "メモリー", sum("allocatedMemory") / 2 ** 30),
        line("containerCpuS", "CPU（使った分）", sum("cpuTimeSec")),
        line("containerDiskGbS", "ディスク", sum("allocatedDisk") / 1e9),
        line("containerEgressGb", "外への転送（いちばん高い地域の値段で）", sum("txBytes") / 1e9),
      );
    } else if (dataset === "r2OperationsAdaptiveGroups") {
      let a = 0;
      let b = 0;
      for (const r of rows) {
        const action = String(r.dimensions?.actionType ?? "");
        if (R2_FREE.test(action)) continue;
        if (R2_CLASS_A.test(action)) a += num(r.sum?.requests);
        else b += num(r.sum?.requests);
      }
      out.r2.push(line("r2ClassA", "Class A の操作（書く・一覧）", a), line("r2ClassB", "Class B の操作（読む）", b));
    } else if (dataset === "r2StorageAdaptiveGroups") {
      out.r2.push(line("r2StorageGbMonth", "保存量（期間でいちばん大きいとき）", ((max("payloadSize") + max("metadataSize")) / 1e9) * months));
    }
  }
  return out;
}

/**
 * The period's cost so far. Without a token or the account ID it asks nothing (the caller shows that the key is
 * missing); fetcher is the stand-in for the API in tests.
 */
export async function costs(o: { target: Target; token: string; now: Date; billingDay: number; fetcher?: Fetcher; url?: string }): Promise<Costs> {
  const p = period(o.now, o.billingDay);
  const { queries: qs, unset } = queries(o.target, p);
  const fetcher = o.fetcher ?? ((i, init) => fetch(i, init));
  const answers = await Promise.all(
    qs.map(async (q) => ({ q, a: await ask(fetcher, o.url || GRAPHQL, o.token, JSON.stringify({ query: graphql(o.target.accountId, q) })) })),
  );
  const ok = answers.flatMap(({ q, a }) => ("rows" in a ? [{ dataset: q.dataset, rows: a.rows }] : []));
  const priced = price(ok, p, o.now);
  const sections: SectionResult[] = SECTION_ORDER.map((section) => {
    const problems = [
      ...(unset[section] ? [unset[section]] : []),
      ...answers.filter(({ q, a }) => q.section === section && "error" in a).map(({ q, a }) => `${q.dataset}：${(a as { error: string }).error}`),
    ];
    return { section, lines: priced[section], problems };
  });
  const usd = sections.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.usd, 0), 0);
  const gone = Math.max(1, o.now.getTime() - p.start.getTime());
  const projectedUsd = (usd * (p.end.getTime() - p.start.getTime())) / gone;
  return { period: p, asOf: o.now, sections, usd, projectedUsd };
}
