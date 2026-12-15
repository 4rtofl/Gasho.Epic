// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rateLimitedResponse } from "./github.ts";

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
