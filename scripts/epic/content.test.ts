// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTENT_KEEP, changedSince, contentComment, contentKeyOf, diffComment, diffKey, diffsToRead, headsSeen, knownKey, lastDiffs, parseContentKeys, parseDiffState, sameContent, withHead, type DiffFile, type DiffState, type HeldPull } from "./content.ts";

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
  it("counts an approval with any of the keys now: the diffs' key and, while no sub PR is open, the one from before #897", () => {
    const current = sameContent(A, [K, L], [{ commit: B, key: L }, { commit: "c", key: "x" }]);
    assert.equal(current(B), true);
    assert.equal(current("c"), false);
  });
});

describe("diffKey", () => {
  const file = (patch: string, o: Partial<DiffFile> = {}): DiffFile => ({ filename: "src/a.ts", status: "modified", additions: 1, deletions: 1, patch, ...o });

  it("is the same for the same lines added and removed, whatever the context and the line numbers (main taken in, or merged)", () => {
    const before = file("@@ -10,3 +10,3 @@ fn a\n ctx1\n-old\n+new\n ctx2");
    const after = file("@@ -42,4 +42,4 @@ fn b\n other\n ctx changed\n-old\n+new");
    assert.equal(diffKey([before]), diffKey([after]));
    // the order of the files and of the hunks does not count either
    const two = [file("@@ -1 +1 @@\n-x\n+y", { filename: "b.ts" }), file("@@ -1 +1 @@\n-old\n+new")];
    assert.equal(diffKey(two), diffKey([...two].reverse()));
  });

  it("changes when a line added or removed changes (a conflict resolved another way), or a file comes in", () => {
    const k = diffKey([file("@@ -1 +1 @@\n-old\n+new")]);
    assert.notEqual(diffKey([file("@@ -1 +1 @@\n-old\n+newer")]), k);
    assert.notEqual(diffKey([file("@@ -1 +1 @@\n-old\n+new"), file("@@ -0,0 +1 @@\n+z", { filename: "c.ts", status: "added" })]), k);
    assert.notEqual(diffKey([file("@@ -1 +1 @@\n-old\n+new", { status: "renamed", previous_filename: "src/z.ts" })]), k);
  });

  it("counts a file without a patch (too large, binary) by its name, status and numbers", () => {
    const big = { filename: "img.png", status: "added", additions: 0, deletions: 0 };
    assert.equal(diffKey([big]), diffKey([{ ...big }]));
    assert.notEqual(diffKey([big]), diffKey([{ ...big, additions: 1 }]));
  });

  it("counts one by its blob when GitHub gives it, whatever the numbers: 0 in a large pull request, not in its merge commit (#1781)", () => {
    const big = { filename: "samples.json", status: "added", additions: 0, deletions: 0, sha: "b1" };
    assert.equal(diffKey([big]), diffKey([{ ...big, additions: 330 }]));
    assert.notEqual(diffKey([big]), diffKey([{ ...big, sha: "b2" }]));
    // With a patch, the lines alone count: main changing the file elsewhere gives it another blob
    assert.equal(diffKey([{ ...big, patch: "@@ -1 +1 @@\n+x" }]), diffKey([{ ...big, sha: "b2", patch: "@@ -1 +1 @@\n+x" }]));
  });
});

describe("contentKeyOf and the diff state", () => {
  it("keys the sub PRs by their diffs, not their commits", () => {
    const a = contentKeyOf([{ repo: "Gasho.Web", number: 1, key: "k1" }, { repo: "Gasho.Hub", number: 2, key: "k2" }]);
    assert.equal(a, contentKeyOf([{ repo: "Gasho.Hub", number: 2, key: "k2" }, { repo: "Gasho.Web", number: 1, key: "k1" }]));
    assert.notEqual(a, contentKeyOf([{ repo: "Gasho.Web", number: 1, key: "k1" }, { repo: "Gasho.Hub", number: 2, key: "k3" }]));
  });

  it("keeps the diffs in the body, and reads again only the sub PRs whose commit changed", () => {
    const s = { head: A, pulls: [{ repo: "Gasho.Hub", number: 2, sha: "h1", open: true, key: "k" }] };
    const body = `x\n${diffComment(s)}\ny`;
    assert.deepEqual(parseDiffState(body), s);
    assert.equal(parseDiffState("none"), undefined);
    const { read, kept } = diffsToRead(parseDiffState(body), [
      { repo: "Gasho.Hub", number: 2, sha: "h1", open: true },
      { repo: "Gasho.Web", number: 3, sha: "h3", open: true },
    ]);
    assert.deepEqual(read.map((p) => p.number), [3]);
    assert.deepEqual(kept.map((p) => p.key), ["k"]);
    assert.deepEqual(diffsToRead(parseDiffState(body), [{ repo: "Gasho.Hub", number: 2, sha: "h2", open: true }]).read.length, 1, "Chusai moved the head: read again");
  });

  it("keeps the diffs read last while the sub PRs are not ready, under a name that does not say they are (#1781)", () => {
    const s = { head: A, pulls: [{ repo: "Gasho.Hub", number: 2, sha: "h1", open: true, key: "k" }] };
    const waiting = `x\n${diffComment(s, false)}\ny`;
    assert.deepEqual(lastDiffs(waiting), s);
    assert.equal(parseDiffState(waiting), undefined, "scripts/notify/ asks for a review again only once they are ready");
    assert.deepEqual(lastDiffs(diffComment(s)), s);
    assert.equal(lastDiffs("none"), undefined);
  });

  it("keeps the commits of the sub PRs for a head put there before they are ready, and tells by them what it has not read (#1781)", () => {
    const pull = (number: number, sha: string) => ({ repo: "Gasho.Hub", number, sha, open: true });
    const last = { head: A, pulls: [{ ...pull(1, "h1"), key: "k1" }, { ...pull(2, "h2"), key: "k2" }] };
    const now = [pull(1, "h1"), pull(2, "h2b")];
    const seen = headsSeen(last, B, now);
    assert.deepEqual(seen, { head: B, pulls: [{ ...pull(1, "h1"), key: "k1" }, { ...pull(2, "h2b"), key: "" }] });
    assert.equal(knownKey(seen), undefined);
    assert.equal(knownKey(headsSeen(last, B, [pull(1, "h1"), pull(2, "h2")])), contentKeyOf(last.pulls), "nothing was pushed: known");
    assert.deepEqual(lastDiffs(diffComment(seen, false)), seen);
    assert.deepEqual(diffsToRead(seen, now).read.map((p) => p.number), [2], "one without a key is read");
    const is = (sha1: string, key1: string, sha2: string, key2: string) => [{ ...pull(1, sha1), key: key1 }, { ...pull(2, sha2), key: key2 }];
    assert.equal(changedSince(seen, is("h1", "k1", "h2b", "x")), false);
    assert.equal(changedSince(seen, is("h1b", "k1", "h2b", "x")), false, "read then: by its key");
    assert.equal(changedSince(seen, is("h1b", "other", "h2b", "x")), true);
    assert.equal(changedSince(seen, is("h1", "k1", "h2c", "x")), true, "not read then: by its commit");
    assert.equal(changedSince(seen, is("h1", "k1", "h2b", "x").slice(0, 1)), true, "one went");
    assert.equal(changedSince(seen, [...is("h1", "k1", "h2b", "x"), { ...pull(3, "h3"), key: "y" }]), true, "one came");
  });

  it("keeps the key of a sub PR that went into main at the head it was read at, and then knows it by its merge commit (#1781)", () => {
    const last = { head: A, pulls: [{ repo: "Gasho.Hub", number: 2, sha: "h1", open: true, key: "k" }] };
    const merged = { repo: "Gasho.Hub", number: 2, sha: "m1", open: false, head: "h1" };
    const known = { repo: "Gasho.Hub", number: 2, sha: "m1", open: false, key: "k" };
    assert.deepEqual(diffsToRead(last, [merged]), { read: [], kept: [known] });
    assert.deepEqual(headsSeen(last, B, [merged]).pulls, [known]);
    assert.deepEqual(diffsToRead({ head: A, pulls: [known] }, [merged]), { read: [], kept: [known] });
    const others: [DiffState | undefined, HeldPull][] = [[last, { ...merged, head: "h2" }], [last, { ...merged, head: undefined }], [undefined, merged], [{ ...last, pulls: [{ ...last.pulls[0], key: "" }] }, merged]];
    for (const [l, p] of others) assert.deepEqual(diffsToRead(l, [p]).kept, [], "another head, none told, nothing kept, or not read");
  });
});
