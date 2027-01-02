// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the job ATDD does not look at, and when it stops (#2310): each is told from the others, and none is a success.
// Each test makes a repository of its own (testing/repo.ts).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ADULT, AFTER, adultTests, atdd, rows, tests, verdict, type Options } from "./testing/repo.ts";

const OUT = "➖ 対象外";
const SKIPPED = "## 完了の条件と試験\n\n1. 見た目が変わる\n   試験にしない：見た目の変化のため。確かめ方：スクリーンショット\n";

describe("what ATDD leaves out", { concurrency: 4 }, () => {
  const out: [name: string, why: RegExp, o: Options][] = [
    ["documents only", /文書だけ/, { commits: [{ "README.md": "y\n", "docs/a.md": "a < b\n" }] }],
    ["submodules and the series only", /submodule の更新だけ/, { commits: [{ "Gasho.Hub": { submodule: "b".repeat(40) }, "versions.json": "{ }\n" }] }],
    ["files it has no tests for", /未対応.*\.github\/workflows\/ci\.yml/, { commits: [{ ".github/workflows/ci.yml": "name: CI2\n" }] }],
  ];
  for (const [name, why, o] of out) {
    it(`condition 6: says that it changes ${name}`, async (t) => {
      const r = await atdd(t, o);
      for (const s of [r.redGreen, r.mutation]) {
        assert.equal(verdict(s), OUT, s);
        assert.match(s, why);
        assert.match(s, /所要時間：\d+\.\d 秒/);
      }
    });
  }

  it("condition 6: gives the reason the body says for no test, and still tries the changed lines", async (t) => {
    const r = await atdd(t, { commits: [{ "scripts/other.ts": "export const one = 1;\nexport const over = (a: number) => a > 1;\n" }], body: SKIPPED });
    assert.equal(verdict(r.redGreen), OUT, r.redGreen);
    assert.match(r.redGreen, /試験にしない/);
    assert.match(r.redGreen, /見た目の変化のため/);
    assert.deepEqual(rows(r.mutation).map((c) => c[2]), ["生存"], r.mutation);
  });

  it("condition 6: does not take the body's word when only some of the conditions have no test", async (t) => {
    const r = await atdd(t, { commits: [{ "scripts/age.ts": AFTER }], body: `${SKIPPED}2. 18 歳から\n   試験：\`scripts/age.test.ts\`\n` });
    assert.equal(verdict(r.redGreen), "⚠️ 成功と数えない", r.redGreen);
    assert.match(r.redGreen, /試験 0 件/);
  });

  it("condition 6: stops a change that does not end, and does not count it as noticed", async (t) => {
    const code = "export function none(): number {\n  const i = 0;\n  while (i < 0);\n  return i;\n}\n";
    const r = await atdd(t, { commits: [{ "scripts/none.test.ts": tests(`import { none } from "./none.ts";`, { "ends": "assert.equal(none(), 0);" }) }, { "scripts/none.ts": code }], env: { ATDD_RUN_SECONDS: "8" } });
    assert.equal(verdict(r.mutation), "検出 0・生存 0・実行不能 0・時間切れ 1", r.mutation);
  });

  it("condition 6: says so when no time is left", async (t) => {
    const r = await atdd(t, { commits: [{ "scripts/age.test.ts": adultTests(ADULT) }, { "scripts/age.ts": AFTER }], env: { ATDD_TOTAL_SECONDS: "0" } });
    assert.equal(verdict(r.redGreen), "⚠️ 成功と数えない", r.redGreen);
    assert.match(r.redGreen, /時間切れ/);
    assert.equal(verdict(r.mutation), "⚠️ 試していない", r.mutation);
    assert.match(r.mutation, /時間切れ/);
  });
});
