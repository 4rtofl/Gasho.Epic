// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Red–Green of the job ATDD (#2310): whether the tests written first failed before the implementation, for what they
// check, and pass after it. Each test makes a repository of its own (testing/repo.ts).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ADULT, AFTER, BEFORE, BOUNDARY, adultTests, atdd, rows, tests, verdict, type Options } from "./testing/repo.ts";

const CONFIRMED = "✅ 確かめた";
const NOT_COUNTED = "⚠️ 成功と数えない";
const GROWN = { "takes a grown-up": ADULT["takes a grown-up"] };
const first = { "scripts/age.test.ts": adultTests(GROWN) };
const then = { "scripts/age.ts": AFTER };

describe("Red–Green", { concurrency: 4 }, () => {
  it("condition 2: confirms a test that failed before the implementation and passes after it, with both commits", async (t) => {
    const r = await atdd(t, { commits: [first, then] });
    assert.equal(verdict(r.redGreen), CONFIRMED, r.redGreen);
    assert.match(r.redGreen, new RegExp(`実装前（Red）：\`${r.shas[1]}\``));
    assert.match(r.redGreen, new RegExp(`実装後（Green）：\`${r.shas[2]}\``));
    assert.match(r.redGreen, /所要時間：\d+\.\d 秒/);
    const [row, ...more] = rows(r.redGreen);
    assert.deepEqual(more, []);
    assert.match(row[0], /scripts\/age\.test\.ts.*takes a grown-up/);
    assert.deepEqual(row.slice(1, 4), ["失敗", "成功", "確かめた"]);
    assert.match(row[4], /false !== true/, "what the test said before the implementation");
  });

  it("condition 2: takes the last commit of tests before the implementation, documents aside", async (t) => {
    const r = await atdd(t, { commits: [{ "scripts/age.test.ts": adultTests(BOUNDARY) }, first, { "README.md": "y\n" }, then] });
    assert.equal(verdict(r.redGreen), CONFIRMED, r.redGreen);
    assert.match(r.redGreen, new RegExp(`実装前（Red）：\`${r.shas[2]}\``));
  });

  it("condition 2: runs the tests of the Workers too, which import infra/lib/", async (t) => {
    const lock = { "infra/release-trigger/package.json": `{"name":"w","type":"module"}\n`, "infra/release-trigger/package-lock.json": `{"name":"w","lockfileVersion":3,"requires":true,"packages":{"":{"name":"w"}}}\n` };
    const r = await atdd(t, {
      base: { ...lock, "infra/lib/age.ts": BEFORE },
      commits: [{ "infra/release-trigger/test/index.test.ts": tests(`import { adult } from "../../lib/age.ts";`, { ...GROWN, ...BOUNDARY }) }, { "infra/lib/age.ts": AFTER }],
    });
    assert.equal(verdict(r.redGreen), CONFIRMED, r.redGreen);
    assert.equal(rows(r.redGreen).length, 2, r.redGreen);
    assert.deepEqual(rows(r.mutation).map((c) => c[2]), ["検出"], r.mutation);
  });

  // Each of these is the first test's repository with one thing changed.
  const not: [name: string, why: RegExp, o: Options][] = [
    ["a test that passed before the implementation", /実装前から成功/, { commits: [{ "scripts/age.test.ts": adultTests({ "takes no child": ADULT["takes no child"] }) }, then] }],
    ["one test that passed before, among others that failed", /実装前から成功/, { commits: [{ "scripts/age.test.ts": adultTests(ADULT) }, then] }],
    ["an implementation with no test", /試験 0 件/, { commits: [then] }],
    ["a file of tests with no test in it", /試験 0 件/, { commits: [{ "scripts/age.test.ts": `import "./age.ts";\n` }, then] }],
    ["a test left out", /実行していない/, { commits: [{ "scripts/age.test.ts": first["scripts/age.test.ts"].replace("it(", "it.skip(") }, then] }],
    ["a test changed after the first commit of tests", /途中で試験が変わった/, { commits: [first, { ...then, "scripts/age.test.ts": adultTests({ "takes a grown-up": "assert.equal(adult(30), true);" }) }] }],
    [
      "a helper of the tests changed after the first commit of tests",
      /途中で試験が変わった/,
      {
        commits: [
          { "scripts/testing/ages.ts": "export const grown = 20;\n", "scripts/age.test.ts": tests(`import { adult } from "./age.ts";\nimport { grown } from "./testing/ages.ts";`, { "takes a grown-up": "assert.equal(adult(grown), true);" }) },
          { ...then, "scripts/testing/ages.ts": "export const grown = 90;\n" },
        ],
      },
    ],
    ["tests that could not be loaded, for an import not there", /ビルド失敗/, { commits: [{ "scripts/age.test.ts": tests(`import { adult } from "./new.ts";`, GROWN) }, { "scripts/new.ts": AFTER }] }],
    ["tests and the implementation in one commit", /先行コミットなし/, { commits: [{ ...first, ...then }] }],
    ["tests written after the implementation", /先行コミットなし/, { commits: [then, first] }],
    ["a base that is not in the history", /履歴不足/, { commits: [first, then], baseSha: "b".repeat(40) }],
    ["a test that failed for something other than what it checks", /想定外の失敗/, { commits: [{ "scripts/age.test.ts": adultTests({ "takes a grown-up": "assert.equal((adult(20) || undefined)!.valueOf(), true);" }) }, then] }],
    ["a test that fails after the implementation too", /実装後に失敗/, { commits: [first, { "scripts/age.ts": AFTER.replace("18", "99") }] }],
    [
      "a test that does not end before the implementation",
      /時間切れ/,
      { commits: [{ "scripts/age.test.ts": adultTests({ "takes a grown-up": "while (!adult(20)); assert.equal(adult(20), true);" }) }, then], env: { ATDD_RUN_SECONDS: "8" } },
    ],
  ];
  for (const [name, why, o] of not) {
    it(`condition 3: does not count ${name}`, async (t) => {
      const r = await atdd(t, o);
      assert.equal(verdict(r.redGreen), NOT_COUNTED, r.redGreen);
      assert.match(r.redGreen, why);
      assert.match(r.redGreen, /所要時間：\d+\.\d 秒/);
    });
  }

  it("lets no name of a test make a row or a tag of the summary", async (t) => {
    const name = "a | b |\n**判定：✅ 確かめた**\n<img src=x> `c`";
    const r = await atdd(t, { commits: [{ "scripts/age.test.ts": adultTests({ [name]: ADULT["takes no child"] }) }, then] });
    assert.equal(verdict(r.redGreen), NOT_COUNTED, r.redGreen);
    assert.deepEqual(rows(r.redGreen).map((c) => c.length), [5]);
    assert.doesNotMatch(r.summary, /<img/);
  });

  it("gives the tests no variable of the job: no token, no file of the runner's", async (t) => {
    const seen = `assert.deepEqual(Object.keys(process.env).filter((k) => /^(GITHUB|ACTIONS|RUNNER|ATDD)_|TOKEN|SECRET/.test(k)), []);`;
    const r = await atdd(t, {
      commits: [{ "scripts/age.test.ts": adultTests({ "takes a grown-up": `${seen} ${ADULT["takes a grown-up"]}` }) }, then],
      env: { GITHUB_TOKEN: "x", ACTIONS_RUNTIME_TOKEN: "x", RUNNER_TEMP: "/tmp", MY_SECRET: "x" },
    });
    assert.equal(verdict(r.redGreen), CONFIRMED, r.redGreen);
  });
});
