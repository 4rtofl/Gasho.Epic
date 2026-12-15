// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Stand-ins to try the Worker by hand with wrangler dev, with nothing of Cloudflare's or Discord's (README.md「手元で試す」).
// Never deployed.
//
//   node dev/fake-services.ts [port]   (default 8790)
//
// - Discord (DISCORD_BASE=http://127.0.0.1:8790): the authorize page logs in at once as FAKE_DISCORD_ID (default
//   100000000000000001), and the token and user answers follow.
// - The GraphQL Analytics API (CF_GRAPHQL_URL=http://127.0.0.1:8790/graphql): answers each dataset with made-up usage,
//   and logs what it was asked. FAKE_GRAPHQL_ERROR=<dataset> makes that dataset answer an error.

import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 8790);
const id = process.env.FAKE_DISCORD_ID ?? "100000000000000001";

/** Made-up usage, about what a few days of two slots would be. */
const ROWS: Record<string, unknown[]> = {
  workersInvocationsAdaptive: [{ sum: { requests: 48_000, cpuTimeUs: 95_000_000 } }],
  durableObjectsInvocationsAdaptiveGroups: [{ sum: { requests: 61_000 } }],
  durableObjectsPeriodicGroups: [{ sum: { duration: 172_800 * 0.128, rowsRead: 120_000, rowsWritten: 9_000, inboundWebsocketMsgCount: 40_000 } }],
  containersUsageAdaptiveGroups: [{ sum: { cpuTimeSec: 5_400, allocatedMemory: 36_000 * 256 * 2 ** 20, allocatedDisk: 36_000 * 2e9, txBytes: 3e9 } }],
  r2OperationsAdaptiveGroups: [
    { sum: { requests: 40 }, dimensions: { actionType: "PutObject" } },
    { sum: { requests: 300 }, dimensions: { actionType: "GetObject" } },
    { sum: { requests: 20 }, dimensions: { actionType: "DeleteObject" } },
  ],
  r2StorageAdaptiveGroups: [{ max: { payloadSize: 330e6, metadataSize: 2_000 } }],
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  const body = await new Promise<string>((r) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => r(s));
  });
  const json = (v: unknown, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(v));
  };
  if (url.pathname === "/oauth2/authorize") {
    const back = new URL(url.searchParams.get("redirect_uri") ?? "");
    back.searchParams.set("code", "fake-code");
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    res.writeHead(302, { location: back.toString() });
    return res.end();
  }
  if (url.pathname === "/api/oauth2/token" && req.method === "POST") return json({ access_token: "fake-token" });
  if (url.pathname === "/api/users/@me") return json({ id, username: "fake-user", global_name: "偽の利用者" });
  if (url.pathname === "/graphql" && req.method === "POST") {
    const query = String(JSON.parse(body || "{}").query ?? "");
    const dataset = /accounts\([^)]*\) \{ (\w+)\(/.exec(query)?.[1] ?? "";
    console.log(`graphql (${req.headers.authorization ? "with a token" : "no token"}): ${query}`);
    if (process.env.FAKE_GRAPHQL_ERROR === dataset) return json({ data: null, errors: [{ message: `fake error for ${dataset}` }] });
    return json({ data: { viewer: { accounts: [{ [dataset]: ROWS[dataset] ?? [] }] } }, errors: null });
  }
  json({ error: "not found" }, 404);
}).listen(port, "127.0.0.1", () => console.log(`fake Discord and GraphQL Analytics API on http://127.0.0.1:${port}`));
