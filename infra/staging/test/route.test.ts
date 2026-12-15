// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isNavigation, prOf, route } from "../src/route.ts";

describe("route", () => {
  it("knows the Worker's own paths", () => {
    assert.deepEqual(route("/auth/login"), { kind: "login" });
    assert.deepEqual(route("/auth/callback"), { kind: "callback" });
    assert.deepEqual(route("/auth/logout"), { kind: "logout" });
    assert.deepEqual(route("/_staging/"), { kind: "list" });
    assert.deepEqual(route("/_staging/status/12"), { kind: "status", pr: 12 });
    assert.deepEqual(route("/_staging/api/deployments"), { kind: "api" });
    assert.deepEqual(route("/_staging/api/deployments/12"), { kind: "api", pr: 12 });
    assert.deepEqual(route("/_staging/api/deployments/12/sleep"), { kind: "api", pr: 12, action: "sleep" });
  });
  it("knows the dashboard's paths", () => {
    assert.deepEqual(route("/admin"), { kind: "admin" });
    assert.deepEqual(route("/admin/"), { kind: "admin" });
    assert.deepEqual(route("/admin/n"), { kind: "adminAction", action: "setN" });
    assert.deepEqual(route("/admin/deployments/12/sleep"), { kind: "adminAction", action: "sleep", pr: 12 });
    assert.deepEqual(route("/admin/deployments/12/remove"), { kind: "adminAction", action: "remove", pr: 12 });
  });
  it("opens a stage on /<number>/", () => {
    assert.deepEqual(route("/614/"), { kind: "open", pr: 614 });
    assert.deepEqual(route("/614"), { kind: "open", pr: 614 });
    assert.deepEqual(route("/0614/"), { kind: "app" });
  });
  it("never lets gasho-hub's paths for the front desk through, nor the dashboard's other paths", () => {
    for (const p of ["/staging/idle", "/staging", "//staging/idle", "/STAGING/idle", "/a%2fstaging/idle", "/admin/x", "/admin/deployments/0/sleep", "/admin/deployments/1/x", "/_staging/x", "/auth/x"]) {
      assert.deepEqual(route(p), { kind: "blocked" }, p);
    }
  });
  it("sends the screen's paths to the container", () => {
    for (const p of ["/", "/api/health", "/ws/client", "/web/config.json", "/assets/a.js", "/sessions/x/y"]) assert.deepEqual(route(p), { kind: "app" }, p);
  });
});

describe("prOf", () => {
  it("reads a number", () => {
    assert.equal(prOf("614"), 614);
    assert.equal(prOf("x"), undefined);
    assert.equal(prOf(undefined), undefined);
  });
});

describe("isNavigation", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("tells a page load from the screen's own requests", () => {
    assert.equal(isNavigation("GET", h({ "sec-fetch-mode": "navigate" })), true);
    assert.equal(isNavigation("GET", h({ "sec-fetch-mode": "cors", accept: "text/html" })), false);
    assert.equal(isNavigation("GET", h({ accept: "text/html,application/xhtml+xml" })), true);
    assert.equal(isNavigation("GET", h({ accept: "application/json" })), false);
    assert.equal(isNavigation("POST", h({ "sec-fetch-mode": "navigate" })), false);
  });
});
