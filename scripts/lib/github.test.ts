import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GitHubError, RateLimitError, github, rateLimitWait } from "./github.ts";

const headers = (h: Record<string, string>) => ({ get: (name: string) => h[name.toLowerCase()] ?? null });
const NOW = Date.parse("2026-12-07T00:00:00Z");

describe("rateLimitWait", () => {
  it("waits for x-ratelimit-reset when the primary limit is used up", () => {
    const reset = NOW / 1000 + 1200;
    const w = rateLimitWait(403, headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }), "API rate limit exceeded for installation ID 1", NOW);
    assert.equal(w?.waitMs, 1_201_000);
    assert.equal(w?.resetAt.toISOString(), "2026-12-07T00:20:01.000Z");
  });
  it("waits for retry-after on a secondary limit", () => {
    assert.equal(rateLimitWait(429, headers({ "retry-after": "30" }), "", NOW)?.waitMs, 30_000);
    assert.equal(rateLimitWait(403, headers({ "retry-after": "5", "x-ratelimit-remaining": "10" }), "secondary rate limit", NOW)?.waitMs, 5_000);
  });
  it("waits a minute when only the body says rate limit", () => {
    assert.equal(rateLimitWait(403, headers({ "x-ratelimit-remaining": "4000" }), "You have exceeded a secondary rate limit", NOW)?.waitMs, 60_000);
  });
  it("takes GraphQL's RATE_LIMITED (status 200)", () => {
    const reset = NOW / 1000 + 30;
    assert.equal(rateLimitWait(200, headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }), "", NOW, true)?.waitMs, 31_000);
    assert.equal(rateLimitWait(200, headers({}), "", NOW, true)?.waitMs, 60_000);
  });
  it("leaves any other refusal", () => {
    assert.equal(rateLimitWait(403, headers({ "x-ratelimit-remaining": "4000" }), "Resource not accessible by integration", NOW), undefined);
    assert.equal(rateLimitWait(404, headers({ "x-ratelimit-remaining": "0" }), "Not Found", NOW), undefined);
    assert.equal(rateLimitWait(200, headers({ "x-ratelimit-remaining": "0" }), "", NOW), undefined);
    assert.equal(rateLimitWait(422, headers({}), "rate limit", NOW), undefined);
  });
  it("never waits less than nothing", () => {
    const w = rateLimitWait(403, headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NOW / 1000 - 100) }), "", NOW);
    assert.equal(w?.waitMs, 0);
  });
});

describe("github", () => {
  /** Answers each call with the next response, and counts the calls. */
  function fake(responses: (() => Response)[]) {
    const real = globalThis.fetch;
    let i = 0;
    globalThis.fetch = (async () => responses[Math.min(i++, responses.length - 1)]()) as typeof fetch;
    return { restore: () => (globalThis.fetch = real), count: () => i };
  }
  const limited = (retryAfter: string) => () =>
    new Response("secondary rate limit", { status: 403, headers: { "retry-after": retryAfter, "x-ratelimit-resource": "core", "x-ratelimit-remaining": "10", "x-ratelimit-limit": "5000", "x-ratelimit-reset": "1796634962" } });
  const ok = () => new Response('{"a":1}', { status: 200, headers: { "x-ratelimit-resource": "core", "x-ratelimit-remaining": "4990", "x-ratelimit-limit": "5000", "x-ratelimit-reset": "1796634962" } });

  it("throws a rate-limit refusal at once by default, still as a GitHubError with its status", async () => {
    const f = fake([limited("0"), ok]);
    try {
      const e = await github("t").rest("GET", "/x").catch((e) => e);
      assert.ok(e instanceof RateLimitError && e instanceof GitHubError);
      assert.equal(e.status, 403);
      assert.equal(f.count(), 1);
    } finally {
      f.restore();
    }
  });
  it("waits a short refusal out and tries again once, counting both calls", async () => {
    const f = fake([limited("0"), ok]);
    try {
      const gh = github("t", { maxWaitMs: 1000 });
      assert.deepEqual(await gh.rest("GET", "/x"), { a: 1 });
      assert.deepEqual(gh.calls, { rest: 2, graphql: 0 });
      assert.equal(gh.limits.get("core")?.remaining, 4990);
    } finally {
      f.restore();
    }
  });
  it("throws a refusal longer than it waits", async () => {
    const f = fake([limited("3600"), ok]);
    try {
      const e = await github("t", { maxWaitMs: 1000 }).rest("GET", "/x").catch((e) => e);
      assert.ok(e instanceof RateLimitError);
      assert.equal(f.count(), 1);
    } finally {
      f.restore();
    }
  });
  it("takes GraphQL's RATE_LIMITED as a refusal, and counts GraphQL calls apart", async () => {
    const f = fake([() => new Response('{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}', { status: 200, headers: { "retry-after": "3600" } })]);
    try {
      const gh = github("t", { maxWaitMs: 1000 });
      assert.ok((await gh.graphql("query { a }").catch((e) => e)) instanceof RateLimitError);
      assert.deepEqual(gh.calls, { rest: 0, graphql: 1 });
    } finally {
      f.restore();
    }
  });
  it("leaves other refusals as they were", async () => {
    const f = fake([() => new Response("Not Found", { status: 404 })]);
    try {
      const gh = github("t", { maxWaitMs: 1000 });
      assert.equal(await gh.text("/x"), undefined);
      const e = await gh.rest("GET", "/x").catch((e) => e);
      assert.ok(e instanceof GitHubError && !(e instanceof RateLimitError));
    } finally {
      f.restore();
    }
  });
});
