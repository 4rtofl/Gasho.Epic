// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Which token main.ts asks GitHub with (#2285): run as the workflow runs it, against a server that stands for GitHub,
// for one pull request (Gasho.Hub#7) whose required check is too old to merge on (#2241).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { describe, it } from "node:test";

const REPO = "4rtofl/Gasho.Hub";
const HEAD = "a".repeat(40);
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function answer(path: string, body: string): unknown {
  if (path.startsWith(`/repos/${REPO}/rules/branches/main`)) return [{ type: "required_status_checks", parameters: { required_status_checks: [{ context: "ci" }] } }];
  if (path.startsWith(`/repos/${REPO}/pulls/7/files`)) return [{ filename: "x.go" }];
  if (path === `/repos/${REPO}/commits/${HEAD}/status`) return { statuses: [{ context: "epic-approved", state: "success", description: "Epic の PR の承認は要らない" }] };
  if (path === `/repos/${REPO}/merges`) return { sha: "c".repeat(40) };
  if (path !== "/graphql") return undefined;
  if (JSON.parse(body).query.includes("CheckAges")) {
    const contexts = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ __typename: "CheckRun", name: "ci", checkSuite: { createdAt: ago(7) } }] };
    return { data: { repository: { defaultBranchRef: { target: { committedDate: ago(1) } }, object: { statusCheckRollup: { contexts } } } } };
  }
  const parent = { number: 175, repository: { nameWithOwner: "4rtofl/Gasho.Epic" }, labels: { nodes: [{ name: "bump:patch" }] } };
  const pullRequest = {
    id: "PR_x", number: 7, state: "OPEN", isDraft: false, baseRefName: "main", headRefName: "feat/92-x", headRefOid: HEAD, changedFiles: 1, body: null,
    headRepository: { nameWithOwner: REPO }, labels: { nodes: [] }, autoMergeRequest: null,
    closingIssuesReferences: { totalCount: 1, nodes: [{ number: 92, repository: { nameWithOwner: REPO }, parent }] },
  };
  return { data: { repository: { nameWithOwner: REPO, defaultBranchRef: { name: "main" }, pullRequest } } };
}

/** Runs main.ts with these tokens: what it printed, and the token and the path of each request. */
async function run(tokens: Record<string, string>) {
  const asked: { token: string; path: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const path = req.url ?? "";
      asked.push({ token: (req.headers.authorization ?? "").replace("Bearer ", ""), path });
      const a = answer(path, body);
      res.writeHead(a === undefined ? 500 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(a ?? { message: `the test has no answer for ${path}` }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, GITHUB_REPOSITORY: REPO, SUB_PR: "7", ...tokens };
  const r = await new Promise<{ error: Error | null; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [join(import.meta.dirname, "main.ts")], { env }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  });
  server.close();
  assert.equal(r.error, null, r.stderr);
  assert.match(r.stdout, /main を取り込んだ/);
  const by = (token: string) => asked.filter((a) => a.token === token).map((a) => a.path);
  return { asked, by };
}

describe("the tokens (#2285)", () => {
  it("conditions 1 and 2: asks with TAKE_IN_TOKEN to take main in, and for nothing else", async () => {
    const { asked, by } = await run({ GH_TOKEN: "app", STATUS_TOKEN: "status", TAKE_IN_TOKEN: "take-in" });
    assert.deepEqual(by("take-in"), [`/repos/${REPO}/merges`]);
    assert.equal(asked.filter((a) => a.path.endsWith("/merges")).length, 1);
  });
  it("condition 3: goes on with GH_TOKEN when TAKE_IN_TOKEN is empty, as the step that could not make it leaves it", async () => {
    const { by } = await run({ GH_TOKEN: "app", STATUS_TOKEN: "status", TAKE_IN_TOKEN: "" });
    assert.ok(by("app").includes(`/repos/${REPO}/merges`));
  });
});
