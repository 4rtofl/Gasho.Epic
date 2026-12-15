// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTENT_KEEP, contentComment, parseContentKeys, sameContent, withHead } from "./content.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const K = "1".repeat(16);
const L = "2".repeat(16);

describe("the table of the heads and their content (#745)", () => {
  it("round-trips in the body, and reads nothing from what is not the bot's", () => {
    const keys = [{ commit: A, key: K }, { commit: B, key: L }];
    assert.deepEqual(parseContentKeys(`text\n${contentComment(keys)}\nmore`), keys);
    assert.deepEqual(parseContentKeys(undefined), []);
    assert.deepEqual(parseContentKeys("no table"), []);
    assert.deepEqual(parseContentKeys("<!-- gasho-epic-content [not json] -->"), []);
    assert.deepEqual(parseContentKeys(`<!-- gasho-epic-content [["${A}","${K}"],["${B}"],[1,2]] -->`), [{ commit: A, key: K }]);
  });

  it("escapes what could close the comment", () => {
    const text = contentComment([{ commit: "-->", key: "<x>" }]);
    assert.doesNotMatch(text.slice(4, -4), /-->|</);
    assert.deepEqual(parseContentKeys(text), [{ commit: "-->", key: "<x>" }]);
  });

  it("puts the head last, once, and keeps only the newest", () => {
    assert.deepEqual(withHead([], A, K), [{ commit: A, key: K }]);
    assert.deepEqual(withHead([{ commit: A, key: L }, { commit: B, key: K }], A, K), [{ commit: B, key: K }, { commit: A, key: K }]);
    const many = Array.from({ length: CONTENT_KEEP + 5 }, (_, i) => ({ commit: String(i), key: K }));
    const kept = withHead(many, A, L);
    assert.equal(kept.length, CONTENT_KEEP);
    assert.deepEqual(kept.at(-1), { commit: A, key: L });
    assert.equal(kept[0].commit, "6");
  });

  it("says a commit holds the same as the head when it is the head or the table gives it the key now", () => {
    const current = sameContent(A, K, [{ commit: B, key: K }, { commit: "c", key: L }]);
    assert.equal(current(A), true);
    assert.equal(current(B), true);
    assert.equal(current("c"), false);
    assert.equal(current("d"), false);
  });
});
