// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approvedComment, approvedStateOf, parseApprovedState } from "./approved.ts";

describe("the approved line (#1049)", () => {
  const s = { key: "0123456789abcdef", at: "2026-12-18T03:49:00Z", why: "承認済み。sub PR を main に入れるのを待つ（残り：4rtofl/Gasho.Mobile#80）" };
  it("reads back what it writes, as a hidden comment no text can close", () => {
    assert.match(approvedComment(s), /^<!-- gasho-epic-approved \{"key":"0123456789abcdef","at":"2026-12-18T03:49:00Z","why":".+"\} -->$/);
    assert.deepEqual(parseApprovedState(`前\n${approvedComment(s)}\n後`), s);
    const sly = { ...s, why: "--> <script>" };
    assert.doesNotMatch(approvedComment(sly), /--> </);
    assert.deepEqual(parseApprovedState(approvedComment(sly)), sly);
  });
  it("reads nothing from no line, or one that does not read", () => {
    assert.equal(parseApprovedState(undefined), undefined);
    assert.equal(parseApprovedState("<!-- gasho-epic-approved {oops} -->"), undefined);
    assert.equal(parseApprovedState('<!-- gasho-epic-approved {"key":"k","at":"x","why":""} -->'), undefined);
    assert.equal(parseApprovedState('<!-- gasho-epic-approved {"key":"k","at":"2026-12-18T03:49:00Z"} -->'), undefined);
  });
  it("keeps the time while the key stays, starts it anew with another, and goes when not approved", () => {
    const now = Date.parse("2026-12-18T05:00:00.123Z");
    assert.deepEqual(approvedStateOf(s, true, s.key, "新しい説明", now), { ...s, why: "新しい説明" });
    assert.deepEqual(approvedStateOf(s, true, "other", s.why, now), { key: "other", at: "2026-12-18T05:00:00Z", why: s.why });
    assert.deepEqual(approvedStateOf(undefined, true, s.key, s.why, now), { ...s, at: "2026-12-18T05:00:00Z" });
    assert.equal(approvedStateOf(s, false, s.key, s.why, now), undefined);
  });
});
