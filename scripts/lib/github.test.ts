// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rateLimitedResponse, usageLines } from "./github.ts";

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

describe("usageLines", () => {
  it("the requests and what was left of each limit", () => {
    const lines = usageLines([
      { name: "App", usage: { calls: 12, limits: { graphql: { limit: 5000, remaining: 4990, reset: 0 }, core: { limit: 5000, remaining: 4321, reset: 3600 } } } },
      { name: "Statuses", usage: { calls: 0, limits: {} } },
    ]);
    assert.deepEqual(lines, ["App: 12 API request(s); core 4321/5000 left until 01:00 UTC, graphql 4990/5000 left until 00:00 UTC", "Statuses: 0 API request(s)"]);
  });
});
