// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { closesIn, withoutCode } from "./closing.ts";

const REPO = "4rtofl/Gasho.Mobile";

describe("closesIn", () => {
  it("reads every keyword GitHub reads, in any case, with a colon or not", () => {
    const words = ["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved"];
    words.forEach((w, i) => assert.deepEqual(closesIn(`${w} #${i + 1}`, REPO), [i + 1], w));
    assert.deepEqual(closesIn("CLOSES #7", REPO), [7]);
    assert.deepEqual(closesIn("Fixes: #8", REPO), [8]);
    assert.deepEqual(closesIn("ReSoLvEd #9", REPO), [9]);
  });

  it("reads #N and owner/name#N of the same repository, in any case, each once", () => {
    assert.deepEqual(closesIn("Closes #69", REPO), [69]);
    assert.deepEqual(closesIn("Closes 4rtofl/Gasho.Mobile#69", REPO), [69]);
    assert.deepEqual(closesIn("closes 4RTOFL/gasho.mobile#69\nFixes #69\nresolves #70", REPO), [69, 70]);
  });

  it("does not read another repository's issues", () => {
    assert.deepEqual(closesIn("Closes 4rtofl/Gasho.Epic#954", REPO), []);
    assert.deepEqual(closesIn("Closes 4rtofl/Gasho.Mobile.old#1", REPO), []);
    assert.deepEqual(closesIn("Closes other/Gasho.Mobile#1", REPO), []);
  });

  it("reads one reference per keyword, as GitHub does", () => {
    assert.deepEqual(closesIn("Closes #1, #2", REPO), [1]);
    assert.deepEqual(closesIn("Closes #1, closes #2", REPO), [1, 2]);
  });

  it("does not read a keyword inside a word, nor a reference that goes on", () => {
    assert.deepEqual(closesIn("encloses #1", REPO), []);
    assert.deepEqual(closesIn("prefix #1", REPO), []);
    assert.deepEqual(closesIn("closes #12abc", REPO), []);
    assert.deepEqual(closesIn("closes#1", REPO), []);
    assert.deepEqual(closesIn("closes #0", REPO), []);
  });

  it("reads none in code blocks and inline code", () => {
    assert.deepEqual(closesIn("本文に `Closes #N` と `Closes #5` を書く", REPO), []);
    assert.deepEqual(closesIn("```\nCloses #5\n```\nCloses #6", REPO), [6]);
    assert.deepEqual(closesIn("~~~md\nCloses #5\n~~~~\n\n``Closes #7``", REPO), []);
    assert.deepEqual(closesIn("```\nCloses #5", REPO), []);
  });

  it("reads Mobile#80's body", () => {
    const body = "4rtofl/Gasho.Mobile#70 の出し直しです。承認前に main に入ったので、#77 で main から抜きました（4rtofl/Gasho.Epic#894）。\n\n画面の変更：なし\n\nCloses #69\n";
    assert.deepEqual(closesIn(body, REPO), [69]);
  });

  it("reads nothing from no body", () => {
    assert.deepEqual(closesIn(null, REPO), []);
    assert.deepEqual(closesIn(undefined, REPO), []);
    assert.deepEqual(closesIn("", REPO), []);
  });
});

describe("withoutCode", () => {
  it("keeps the text around the code", () => {
    assert.equal(withoutCode("a `b` c"), "a   c");
    assert.equal(withoutCode("a\n```js\nb\n```\nc"), "a\nc");
    assert.equal(withoutCode("a ``` b ``` c"), "a   c");
  });
});
