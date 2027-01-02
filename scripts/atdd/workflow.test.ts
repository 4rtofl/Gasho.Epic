// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The workflow of the job ATDD, which runs a pull request's code, and the rules for people and agents (#2310).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

/** A file's text, "" when it is not there yet. */
function read(path: string): string {
  const url = new URL(`../../${path}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, "utf8") : "";
}
const yaml = () => read(".github/workflows/atdd.yml").replace(/^\s*#.*\n/gm, "").replace(/ +#.*$/gm, "");

describe("atdd.yml", () => {
  it("runs on a pull request only, with reading alone and no secret", () => {
    assert.match(yaml(), /^on:\n  pull_request:\n\n/m);
    assert.match(yaml(), /^permissions:\n  contents: read\n\n/m);
    assert.equal(yaml().match(/permissions:/g)?.length, 1);
    assert.doesNotMatch(yaml(), /secrets|github\.token|GITHUB_TOKEN|GH_TOKEN/);
    assert.match(yaml(), /^          persist-credentials: false$/m);
  });
  it("puts nothing of the pull request into a shell", () => {
    const runs = [...yaml().matchAll(/^ +(?:- )?run: (.*)$/gm)].map((m) => m[1]);
    assert.deepEqual(runs, ["node scripts/atdd/main.ts"]);
  });
  it("stops in 30 minutes, and stops the run before it of the same pull request", () => {
    assert.match(yaml(), /^concurrency:\n  group: atdd-\$\{\{ github\.event\.pull_request\.number \}\}\n  cancel-in-progress: true\n/m);
    const minutes = [...yaml().matchAll(/timeout-minutes: (\d+)/g)].map((m) => Number(m[1]));
    assert.equal(minutes.length, 1);
    assert.ok(minutes[0] <= 30);
  });
  it("has the whole history, which tells the commits apart", () => assert.match(yaml(), /^          fetch-depth: 0$/m));
});

describe("the rules", () => {
  it("condition 1: AGENTS.md has the line the 10 repositories share", () => {
    const line =
      "- 実装前に、AI が完了の条件ごとの試験案（前提・操作・期待結果）を要求と照らし、境界値・異常系・誤った実装でも通る例を検討します。sub-issue の「## 実装前の試験レビュー」に試験案と指摘・修正を記録し、実装後に試験コードと照合した結果を PR の「## 試験レビュー」に書きます（4rtofl/Gasho.Epic#2309）";
    const section = read("AGENTS.md").split("\n## ").find((s) => s.startsWith("ビルドと試験\n"));
    assert.ok(section?.split("\n").includes(line));
  });
  it("condition 1: CONTRIBUTING.md says when to write both reviews, and how to read the results", () => {
    const section = read("CONTRIBUTING.md").split("\n## ").find((s) => s.startsWith("試験の妥当性を確かめる（ATDD）\n")) ?? "";
    for (const word of ["## 実装前の試験レビュー", "## 試験レビュー", "Red–Green", "ミューテーションテスト", "実装前から成功", "途中で試験が変わった", "ビルド失敗", "履歴不足", "生存", "実行不能", "時間切れ"]) {
      assert.ok(section.includes(word), word);
    }
  });
});
