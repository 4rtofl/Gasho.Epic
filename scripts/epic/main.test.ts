// Runs main.ts against a fake GitHub API (#91): which parents each event reads, and how a run ends when the rate limit
// runs out.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown };
type Route = (req: IncomingMessage, path: string, body: string) => Reply | undefined;

const EPIC = "/repos/4rtofl/Gasho.Epic";
const LIMIT = { "x-ratelimit-limit": "5000", "x-ratelimit-remaining": "4321", "x-ratelimit-reset": "1796634000", "x-ratelimit-resource": "core" };
const issue = (number: number, labels: string[] = [], subIssues = 0) => ({
  number,
  title: `parent ${number}`,
  state: "open",
  html_url: `https://github.com/4rtofl/Gasho.Epic/issues/${number}`,
  labels: labels.map((name) => ({ name })),
  sub_issues_summary: { total: subIssues },
});
const rateLimited: Reply = {
  status: 403,
  headers: { ...LIMIT, "x-ratelimit-remaining": "0" },
  body: { message: "API rate limit exceeded for installation ID 1." },
};

/** Runs main.ts for the event against a server that answers with the route; returns what it asked and printed. */
async function run(name: string, event: unknown, route: Route) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const path = req.url ?? "";
      asked.push(`${req.method} ${path}`);
      const r = route(req, path, body) ?? { status: 500, body: { message: `the test has no answer for ${req.method} ${path}` } };
      res.writeHead(r.status ?? 200, { "content-type": "application/json", ...LIMIT, ...r.headers });
      res.end(r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = mkdtempSync(join(tmpdir(), "epic-main-test-"));
  writeFileSync(join(dir, "event.json"), JSON.stringify(event));
  writeFileSync(join(dir, "summary.md"), "");
  const env = {
    PATH: process.env.PATH,
    GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    GH_TOKEN: "app",
    STATUS_TOKEN: "status",
    GITHUB_EVENT_NAME: name,
    GITHUB_EVENT_PATH: join(dir, "event.json"),
    GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
  };
  const result = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [join(import.meta.dirname, "main.ts")], { env }, (error, stdout, stderr) => {
      resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
  server.close();
  return { ...result, asked, summary: readFileSync(join(dir, "summary.md"), "utf8") };
}

/** A parent the bot does not handle (no bump:* label) and with no pull request: two requests, and it stops. */
const unhandled: Route = (_req, path) => {
  const m = /^\/repos\/4rtofl\/Gasho\.Epic\/issues\/(\d+)$/.exec(path);
  if (m) return { body: issue(Number(m[1])) };
  if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: [] };
};

describe("main.ts", () => {
  it("reopening one parent works out that parent only", async () => {
    const r = await run("issues", { action: "reopened", issue: { ...issue(73), parent_issue_url: null } }, unhandled);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.asked, [`GET ${EPIC}/issues/73`, `GET ${EPIC}/pulls?head=4rtofl%3Aepic%2F73&state=all&sort=created&direction=desc&per_page=10`]);
    assert.match(r.stdout, /parents: #73\n/);
    assert.match(r.stdout, /Gasho Epic App: 2 API request\(s\); core 4321\/5000 left/);
    assert.match(r.summary, /Gasho Epic App: 2 API request\(s\)/);
  });

  it("an issue under a parent works out the issue and its parent", async () => {
    const event = { action: "closed", issue: { ...issue(91, ["bump:patch"]), parent_issue_url: "https://api.github.com/repos/4rtofl/Gasho.Epic/issues/90" } };
    const r = await run("issues", event, unhandled);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #91 #90\n/);
    assert.deepEqual(r.asked.filter((a) => /\/issues\/\d+$/.test(a)), [`GET ${EPIC}/issues/91`, `GET ${EPIC}/issues/90`]);
  });

  it("a sub-issue's notice works out its parent only, looked up on GitHub", async () => {
    const r = await run("repository_dispatch", { action: "sub-issue-changed", client_payload: { repo: "Gasho.Hub", number: 5 } }, (req, path, body) => {
      if (path === "/repos/4rtofl/Gasho.Hub/issues/5/parent") return { body: { number: 73, repository_url: "https://api.github.com/repos/4rtofl/Gasho.Epic" } };
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73\n/);
    assert.deepEqual(r.asked.slice(0, 2), ["GET /repos/4rtofl/Gasho.Hub/issues/5/parent", `GET ${EPIC}/issues/73`]);
    assert.equal(r.asked.length, 3);
  });

  it("a notice for an issue with no parent works out nothing", async () => {
    const r = await run("repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: 6 } }, (_req, path) => {
      if (path === "/repos/4rtofl/Gasho.Hub/issues/6/parent") return { status: 404, body: { message: "Not Found" } };
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: none\n/);
    assert.equal(r.asked.length, 1);
  });

  it("main moving works out the parents with an open pull request", async () => {
    const r = await run("push", { after: "b".repeat(40) }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) {
        return {
          body: [
            { head: { ref: "epic/73", repo: { full_name: "4rtofl/Gasho.Epic" } } },
            { head: { ref: "feat/91", repo: { full_name: "4rtofl/Gasho.Epic" } } },
          ],
        };
      }
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73\n/);
    assert.ok(!r.asked.some((a) => a.includes("/issues?state=open")), r.asked.join("\n"));
  });

  it("a workflow_dispatch with no issue works out every parent", async () => {
    const r = await run("workflow_dispatch", { inputs: { issue: "" } }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: [issue(73, ["bump:patch"], 1), issue(74), issue(75, ["bump:minor"], 2)] };
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [{ head: { ref: "epic/74", repo: { full_name: "4rtofl/Gasho.Epic" } } }] };
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /parents: #73 #74 #75 \(all\)\n/);
  });

  it("reads main, .gitmodules and versions.json once a run, whatever the number of parents", async () => {
    const sha = "d".repeat(40);
    const r = await run("workflow_dispatch", { inputs: {} }, (_req, path) => {
      if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: [issue(73, ["bump:patch"], 1), issue(74, ["bump:patch"], 1)] };
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [] };
      if (/^\/repos\/4rtofl\/Gasho\.Epic\/issues\/7[34]$/.test(path)) return { body: issue(Number(path.slice(-2)), ["bump:patch"], 1) };
      if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: [] };
      if (path === "/graphql") return { body: { data: { repository: { issue: { subIssues: { nodes: [] } } } } } };
      if (path === `${EPIC}/git/ref/heads/main`) return { body: { object: { sha } } };
      if (path === `${EPIC}/git/commits/${sha}`) return { body: { tree: { sha: "e".repeat(40) } } };
      if (path.startsWith(`${EPIC}/git/trees/`)) return { body: { tree: [] } };
      if (path === `${EPIC}/contents/.gitmodules?ref=${sha}`) return { body: "" };
      if (path === `${EPIC}/contents/versions.json?ref=${sha}`) return { body: '{ "series": "1.5", "issue": 73 }' };
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /#74: nothing to move and no pull request/);
    for (const part of ["/git/ref/heads/main", "/contents/.gitmodules", "/contents/versions.json", "/git/trees/"]) {
      assert.equal(r.asked.filter((a) => a.includes(part)).length, 1, part);
    }
  });

  it("stops at the rate limit without failing, and logs the parents it did not get to", async () => {
    const r = await run("workflow_dispatch", { inputs: {} }, (req, path, body) => {
      if (path.startsWith(`${EPIC}/issues?state=open`)) return { body: [issue(73, ["bump:patch"], 1), issue(74, ["bump:patch"], 1)] };
      if (path.startsWith(`${EPIC}/pulls?state=open&base=main`)) return { body: [] };
      if (path === `${EPIC}/issues/73`) return rateLimited;
      return unhandled(req, path, body);
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /::warning::API の上限に当たったので、作り直しを止めた。終えなかった親：#73 #74。/);
    assert.match(r.summary, /終えなかった親：#73 #74。/);
    assert.match(r.stdout, /Gasho Epic App: 3 API request\(s\); core 0\/5000 left/);
    assert.ok(!r.asked.includes(`GET ${EPIC}/issues/74`));
  });

  it("stops at the rate limit of GraphQL too", async () => {
    const r = await run("workflow_run", { workflow_run: { head_branch: "epic/73", head_sha: "c".repeat(40) } }, (_req, path) => {
      if (path === `${EPIC}/issues/73`) return { body: issue(73, ["bump:patch"], 1) };
      if (path.startsWith(`${EPIC}/pulls?head=`)) return { body: [] };
      if (path === "/graphql") return { body: { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] } };
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /終えなかった親：#73。/);
  });

  it("stops at the rate limit while working out which parents", async () => {
    const r = await run("repository_dispatch", { client_payload: { repo: "Gasho.Hub", number: 5 } }, () => ({ status: 429, body: { message: "slow down" } }));
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /終えなかった親：作り直す親を決められなかった（from Gasho\.Hub#5）/);
  });

  it("still fails on any other error", async () => {
    const r = await run("issues", { action: "reopened", issue: { ...issue(73), parent_issue_url: null } }, () => ({ status: 403, body: { message: "Resource not accessible by integration" } }));
    assert.notEqual(r.code, 0);
    assert.match(r.stdout, /Gasho Epic App: 1 API request\(s\)/);
  });
});
