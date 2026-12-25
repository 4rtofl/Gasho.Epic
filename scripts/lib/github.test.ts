// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GitHubError, GraphQLError, rateLimitedResponse, readableSubIssues, usageLines } from "./github.ts";

describe("rateLimitedResponse", () => {
  it("429, and 403 with no requests left or a body about the rate limit", () => {
    assert.equal(rateLimitedResponse(429, null, ""), true);
    assert.equal(rateLimitedResponse(403, "0", "{}"), true);
    assert.equal(rateLimitedResponse(403, "12", '{"message":"You have exceeded a secondary rate limit."}'), true);
  });
  it("not other refusals", () => {
    assert.equal(rateLimitedResponse(403, "4000", '{"message":"Resource not accessible by integration"}'), false);
    assert.equal(rateLimitedResponse(404, "0", ""), false);
  });
});

describe("readableSubIssues (#1761)", () => {
  const data = { repository: { issue: { subIssues: { nodes: [{ number: 5 }, null] } } } };
  const refused = (over: { type?: string; path?: (string | number)[] } = {}) => ({ type: "FORBIDDEN", message: "Resource not accessible by integration", path: ["repository", "issue", "subIssues", "nodes", 1], ...over });
  it("gives what was read when GraphQL refused only sub-issues, those of a parent under a closing issue too", () => {
    const deep = refused({ type: "NOT_FOUND", path: ["repository", "pullRequest", "closingIssuesReferences", "nodes", 0, "parent", "subIssues", "nodes", 1, "repository"] });
    assert.deepEqual(readableSubIssues(new GraphQLError([refused(), deep], data)), data);
  });
  it("leaves out a sub-issue it read in part only", () => {
    const partial = { repository: { issue: { subIssues: { nodes: [{ number: 5 }, { number: 3, closedByPullRequestsReferences: null }] } } } };
    const error = refused({ path: ["repository", "issue", "subIssues", "nodes", 1, "closedByPullRequestsReferences"] });
    assert.deepEqual(readableSubIssues(new GraphQLError([error], partial)), data);
  });
  it("throws every other error again: another place, another kind, no data, the rate limit", () => {
    for (const e of [
      new GraphQLError([refused(), refused({ path: ["repository", "issue"] })], data),
      new GraphQLError([refused({ path: undefined })], data),
      new GraphQLError([refused({ type: "INTERNAL" })], data),
      new GraphQLError([refused()], undefined),
      new GitHubError(403, "GraphQL: API rate limit exceeded", true),
      new TypeError("x"),
    ]) {
      assert.throws(() => readableSubIssues(e), (thrown) => thrown === e);
    }
  });
});

describe("usageLines", () => {
  it("the requests and what was left of each limit", () => {
    const lines = usageLines([
      { name: "App", usage: { calls: 12, limits: { graphql: { limit: 5000, remaining: 4990, reset: 0 }, core: { limit: 5000, remaining: 4321, reset: 3600 } } } },
      { name: "Statuses", usage: { calls: 0, limits: {} } },
    ]);
    assert.deepEqual(lines, ["App: 12 API request(s); core 4321/5000 left until 01:00 UTC, graphql 4990/5000 left until 00:00 UTC", "Statuses: 0 API request(s)"]);
  });
});
