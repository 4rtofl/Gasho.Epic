// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pick } from "../deploy/ids.ts";

const R = "1".repeat(32);
const S = "2".repeat(32);
const OTHER = "3".repeat(32);

describe("pick", () => {
  const namespaces = [
    { id: OTHER, script: "another-worker", class: "Slot" },
    { id: S, script: "gasho-epic-staging", class: "Slot" },
    { id: R, script: "gasho-epic-staging", class: "Reception" },
  ];
  it("takes only the stage's own namespaces, Reception first, and Slot's application", () => {
    const apps = [
      { id: "app-other", name: "another-worker-slot", durable_objects: { namespace_id: OTHER } },
      { id: "app-stage", name: "renamed", durable_objects: { namespace_id: S } },
    ];
    assert.deepEqual(pick(namespaces, apps), { doIds: [R, S], appId: "app-stage" });
  });
  it("falls back on the application's name", () => {
    assert.deepEqual(pick(namespaces, [{ id: "app-stage", name: "gasho-epic-staging-slot" }]), { doIds: [R, S], appId: "app-stage" });
  });
  it("gives nothing before the first deploy", () => {
    assert.deepEqual(pick([{ id: OTHER, script: "another-worker", class: "Reception" }], []), { doIds: [], appId: undefined });
  });
});
