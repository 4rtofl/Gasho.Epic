// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The mutation tests of the job ATDD (#2310): whether the tests notice the changed lines going wrong. Each test makes a
// repository of its own (testing/repo.ts).

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ADULT, AFTER, BOUNDARY, adultTests, atdd, rows, tests, verdict } from "./testing/repo.ts";

describe("the mutation tests", { concurrency: 4 }, () => {
  it("condition 5: notices a moved boundary with the test of the boundary, and not without it", async (t) => {
    const [without, with_] = await Promise.all([ADULT, { ...ADULT, ...BOUNDARY }].map((cases) => atdd(t, { commits: [{ "scripts/age.test.ts": adultTests(cases) }, { "scripts/age.ts": AFTER }] })));
    assert.equal(verdict(without.mutation), "検出 0・生存 1・実行不能 0・時間切れ 0", without.mutation);
    assert.equal(verdict(with_.mutation), "検出 1・生存 0・実行不能 0・時間切れ 0", with_.mutation);
    for (const [r, result] of [[without, "生存"], [with_, "検出"]] as const) {
      const [row, ...more] = rows(r.mutation);
      assert.deepEqual(more, []);
      assert.deepEqual(row.slice(0, 3), ["`scripts/age.ts:2`", "`>=` → `>`", result]);
      assert.match(row[4], /^\d+\.\d 秒$/);
    }
    assert.match(rows(with_.mutation)[0][3], /takes one of just 18/, "the test that noticed");
  });

  it("condition 5: changes only comparisons, and only on the lines the pull request changed", async (t) => {
    const old = "export const old = (a: number) => a >= 1;\n";
    const added = [
      "// a < b",
      `export const text = "a < b" + 'a < b' + \`a < b\`;`,
      "export const tag = /a < b/;",
      "export const ages = new Map<string, number>();",
      "export const few = (a: number): boolean => a < 3;",
      "",
    ].join("\n");
    const r = await atdd(t, {
      base: { "scripts/few.ts": old },
      commits: [{ "scripts/few.test.ts": tests(`import { few } from "./few.ts";`, { "3 is not few": "assert.equal(few(3), false);" }) }, { "scripts/few.ts": old + added }],
    });
    assert.deepEqual(rows(r.mutation).map((c) => c.slice(0, 3)), [["`scripts/few.ts:6`", "`<` → `<=`", "検出"]], r.mutation);
  });

  it("condition 5: tries 5 changes at most, and says how many it left", async (t) => {
    const seven = Array.from({ length: 7 }, (_, i) => `export const f${i} = (a: number) => a > ${i};\n`).join("");
    const r = await atdd(t, { commits: [{ "scripts/seven.test.ts": tests(`import { f0 } from "./seven.ts";`, { "1 is over 0": "assert.equal(f0(1), true);" }) }, { "scripts/seven.ts": seven }] });
    assert.equal(rows(r.mutation).length, 5, r.mutation);
    assert.match(r.mutation, /7 件のうち 5 件/);
  });

  it("condition 5: tells a change that cannot be loaded from one the tests noticed", async (t) => {
    const code = `const LIMIT = 1;\nif (LIMIT > 1) throw new Error("limit");\nexport const limit = LIMIT;\n`;
    const r = await atdd(t, { commits: [{ "scripts/limit.test.ts": tests(`import { limit } from "./limit.ts";`, { "is one": "assert.equal(limit, 1);" }) }, { "scripts/limit.ts": code }] });
    assert.equal(verdict(r.mutation), "検出 0・生存 0・実行不能 1・時間切れ 0", r.mutation);
  });

  it("condition 5: tries nothing on code no test reads, and says so", async (t) => {
    const r = await atdd(t, { commits: [{ "scripts/age.ts": AFTER }] });
    assert.equal(verdict(r.mutation), "検出 0・生存 0・実行不能 1・時間切れ 0", r.mutation);
    assert.match(rows(r.mutation)[0][3], /読む試験がない/);
  });

  it("condition 4: tries no change when a test of the usual run fails, one of another file too", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "atdd-seen-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const seen = join(dir, "seen.txt");
    const read = `appendFileSync(${JSON.stringify(seen)}, readFileSync(new URL("./age.ts", import.meta.url), "utf8"));`;
    const r = await atdd(t, {
      commits: [
        { "scripts/age.test.ts": tests(`import { appendFileSync, readFileSync } from "node:fs";\nimport { adult } from "./age.ts";`, { "takes one of just 18": `${read} ${BOUNDARY["takes one of just 18"]}` }) },
        { "scripts/age.ts": AFTER, "scripts/other.ts": "export const one = 2;\n" },
      ],
    });
    assert.equal(verdict(r.mutation), "⚠️ 試していない", r.mutation);
    assert.match(r.mutation, /通常の試験が落ちた/);
    assert.match(r.mutation, /is one/, "the test that failed");
    assert.deepEqual(rows(r.mutation), []);
    assert.match(readFileSync(seen, "utf8"), /age >= 18/, "the tests ran");
    assert.doesNotMatch(readFileSync(seen, "utf8"), /age > 18/, "on no changed code");
  });
});
