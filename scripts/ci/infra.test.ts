// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The Workers of infra/ have packages of their own, which the root's `npm test` does not run: checks that the job `scripts`
// of ci.yml, and Chusai, which checks what it pushes with the commands of .github/chusai.json, run each one's tests (#1801).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const workers = readdirSync(new URL("infra/", root)).map((d) => `infra/${d}`).filter((d) => existsSync(new URL(`${d}/package.json`, root)));
const ci = read(".github/workflows/ci.yml");
const steps = ci.slice(ci.indexOf("\n    steps:\n")).split(/^      - /m).slice(1);
const chusai = JSON.parse(read(".github/chusai.json")) as { install: string[]; verify: string[]; lockfile: string };

describe("the Workers of infra/", () => {
  it("are the two there are", () => assert.deepEqual(workers, ["infra/github-events", "infra/release-trigger"]));
  for (const dir of workers) {
    it(`${dir}: ci.yml installs its packages, then runs its tests`, () => {
      const at = (run: string) => steps.findIndex((s) => s.includes(`\n        run: ${run}\n`) && new RegExp(`^        working-directory: ${dir}$`, "m").test(s));
      assert.ok(at("npm ci") >= 0, "npm ci");
      assert.ok(at("npm test") > at("npm ci"), "npm test");
      assert.match(ci, new RegExp(`^            ${dir}/package-lock\\.json$`, "m"));
    });
    it(`${dir}: Chusai does the same`, () => {
      assert.ok(chusai.install.includes(`npm ci --prefix ${dir}`));
      assert.ok(chusai.verify.includes(`npm --prefix ${dir} test`));
      assert.match(chusai.lockfile, new RegExp(` ${dir}[ ;]`));
    });
  }
});
