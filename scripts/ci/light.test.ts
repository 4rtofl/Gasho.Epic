// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the required check `scripts` leaves out for a pull request that moves only submodules and the series (#1694):
// the judgement (light.ts), the step of ci.yml that runs it, on git repositories made here, and the steps it turns off.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { judge } from "./light.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const Z = "0".repeat(40);
/** One entry of `git diff-tree -r -z --raw`. */
const entry = (path: string, o: { from?: string; to?: string; status?: string } = {}) =>
  `:${o.from ?? "160000"} ${o.to ?? "160000"} ${A} ${B} ${o.status ?? "M"}\0${path}\0`;
const versions = entry("versions.json", { from: "100644", to: "100644" });
const light = (raw: string) => judge({ raw, sameTree: false }).light;

describe("judge", () => {
  it("takes moved submodules, with the series or without", () => {
    assert.equal(light(entry("Gasho.Hub")), true);
    assert.equal(light(entry("Gasho.Hub") + entry("Gasho.Web") + versions), true);
    assert.equal(light(versions), true);
  });
  it("takes nothing with any other file in it", () => {
    for (const path of [".gitmodules", "stable.json", "scripts/ci/light.ts", ".github/workflows/ci.yml", "sub/versions.json", "versions.json.bak"]) {
      const file = entry(path, { from: "100644", to: "100644" });
      assert.equal(light(file), false, path);
      assert.equal(light(entry("Gasho.Hub") + versions + file), false, path);
    }
  });
  it("takes no submodule put in, taken out or turned into a file", () => {
    assert.equal(light(`:000000 160000 ${Z} ${B} A\0Gasho.New\0`), false);
    assert.equal(light(`:160000 000000 ${A} ${Z} D\0Gasho.Hub\0`), false);
    assert.equal(light(entry("Gasho.Hub", { to: "100644", status: "T" })), false);
    assert.equal(light(entry("Gasho.Hub", { from: "040000" })), false);
  });
  it("takes no versions.json taken out, or turned into a link or a program", () => {
    assert.equal(light(`:100644 000000 ${A} ${Z} D\0versions.json\0`), false);
    assert.equal(light(entry("versions.json", { from: "100644", to: "120000", status: "T" })), false);
    assert.equal(light(entry("versions.json", { from: "100644", to: "100755" })), false);
  });
  it("takes nothing it cannot read", () => {
    for (const raw of ["x", "\0", entry("Gasho.Hub").slice(0, -1), `${entry("Gasho.Hub")}x`, entry(""), "fatal: bad object HEAD^1\n"]) {
      assert.equal(light(raw), false, JSON.stringify(raw));
    }
  });
  it("takes no change at all only when the trees are the same", () => {
    assert.equal(judge({ raw: "", sameTree: true }).light, true);
    assert.equal(judge({ raw: "", sameTree: false }).light, false);
  });
});

// ---- ci.yml ----

const yaml = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");

interface Step {
  text: string;
  id?: string;
  if?: string;
  run?: string;
}

/** The steps of the job `scripts`, as far as this test reads them. */
const steps: Step[] = yaml
  .slice(yaml.indexOf("\n    steps:\n") + "\n    steps:\n".length)
  .split("\n")
  .filter((l) => !/^\s*#/.test(l))
  .join("\n")
  .split(/^      - /m)
  .slice(1)
  .map((s) => {
    const text = `        ${s}`;
    const key = (k: string) => new RegExp(`^        ${k}: (.*)$`, "m").exec(text)?.[1];
    const block = /^        run: \|\n((?:          .*\n?|\n)+)/m.exec(text)?.[1].replace(/^          /gm, "");
    return { text, id: key("id"), if: key("if"), run: block ?? key("run") };
  });
const judging = steps.findIndex((s) => s.id === "light");
const FULL = "steps.light.outputs.light != 'true'";

describe("the job scripts of ci.yml", () => {
  it("keeps its name, and is never left out itself: a required check left out counts as passed", () => {
    const job = yaml.slice(yaml.indexOf("\njobs:\n"), yaml.indexOf("\n    steps:\n"));
    assert.match(job, /^  scripts:$/m);
    assert.doesNotMatch(job, /^    (if|name|needs):/m);
    assert.doesNotMatch(yaml, /^\s+paths(-ignore)?:/m);
  });
  it("judges on a pull request only: on a push to main the step gives nothing, and every step runs", () => {
    assert.equal(steps[judging].if, "github.event_name == 'pull_request'");
    assert.match(steps[judging].text, /^        continue-on-error: true$/m);
    assert.match(yaml, /^  push:\n    branches: \[main\]$/m);
  });
  it("runs every check unless the judgement says light", () => {
    const full = steps.slice(judging + 1).filter((s) => s.if !== "steps.light.outputs.light == 'true'");
    for (const s of full) assert.ok(s.if === FULL || s.if?.startsWith(`${FULL} && `), s.text);
    const runs = full.map((s) => s.run).filter((r) => r && !r.startsWith("echo "));
    assert.deepEqual(runs, [
      "pipx run reuse==6.3.0 lint",
      "npm ci",
      "npm run typecheck",
      "npm test",
      "npm ci",
      "npm run typecheck",
      "npm test",
      "npm ci",
      "npm test",
      "node scripts/stable/main.ts",
    ]);
  });
  it("still reads versions.json when light, with the test that reads the file", () => {
    const only = steps.filter((s) => s.if === "steps.light.outputs.light == 'true'");
    assert.deepEqual(only.map((s) => s.run), ["node --test scripts/epic/plan.test.ts"]);
    assert.match(readFileSync(new URL("../epic/plan.test.ts", import.meta.url), "utf8"), /parseVersions\(readFileSync\(new URL\("\.\.\/\.\.\/versions\.json"/);
  });
  it("does nothing heavy before the judgement", () => {
    assert.deepEqual(steps.slice(0, judging).map((s) => s.run), [undefined, undefined]);
    assert.doesNotMatch(steps.slice(0, judging).map((s) => s.text).join(""), /cache/);
    assert.match(steps[0].text, /^          fetch-depth: 2\b/m);
  });
});

describe("the step that judges, on a repository", () => {
  const root = mkdtempSync(join(tmpdir(), "light-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  const gitEnv = {
    PATH: process.env.PATH,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const script = readFileSync(new URL("./light.ts", import.meta.url), "utf8");
  let n = 0;

  /** The repository as actions/checkout leaves it on a pull request, at the merge commit, and what the step gives. */
  function step(change: (dir: string, git: (...args: string[]) => string) => void, o: { base?: Record<string, string>; merge?: boolean; head?: string; mainMoves?: typeof moveHub } = {}) {
    const dir = join(root, String(++n));
    mkdirSync(dir);
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    git("init", "--quiet", "-b", "main");
    for (const [path, text] of Object.entries({ "versions.json": "{}\n", "README.md": "x\n", ".gitmodules": "", "scripts/ci/light.ts": script, ...o.base })) {
      write(dir, path, text);
      git("add", path);
    }
    git("update-index", "--add", "--cacheinfo", `160000,${A},Gasho.Hub`);
    git("commit", "--quiet", "-m", "base");
    git("checkout", "--quiet", "-b", "epic/1");
    change(dir, git);
    git("commit", "--quiet", "--allow-empty", "-m", "change");
    const head = git("rev-parse", "HEAD");
    git("checkout", "--quiet", "main");
    if (o.mainMoves) {
      o.mainMoves(dir, git);
      git("commit", "--quiet", "-m", "main moves");
    }
    if (o.merge !== false) git("merge", "--quiet", "--no-ff", "-m", "merge", "epic/1");
    const output = join(root, `${n}.out`);
    writeFileSync(output, "");
    const summary = join(root, `${n}.md`);
    writeFileSync(summary, "");
    const temp = join(root, `${n}.tmp`);
    mkdirSync(temp);
    const run = steps[judging].run;
    assert.ok(run);
    const r = spawnSync("bash", ["-e", "-c", run], {
      cwd: dir,
      env: { ...gitEnv, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: temp, HEAD_SHA: o.head ?? head },
      encoding: "utf8",
    });
    return { light: /^light=true$/m.test(readFileSync(output, "utf8")), summary: readFileSync(summary, "utf8"), log: r.stdout + r.stderr };
  }
  function write(dir: string, path: string, text: string) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const moveHub = (_: string, git: (...args: string[]) => string): void => void git("update-index", "--cacheinfo", `160000,${B},Gasho.Hub`);
  const put = (path: string, text: string) => (dir: string, git: (...args: string[]) => string) => {
    write(dir, path, text);
    git("add", path);
  };

  it("is light for moved submodules and the series, and for an empty commit", () => {
    const both = step((dir, git) => (moveHub(dir, git), put("versions.json", "{ }\n")(dir, git)));
    assert.equal(both.light, true, both.log);
    const empty = step(() => {});
    assert.equal(empty.light, true, empty.log);
  });
  it("says in the job summary what was left out, and why", () => {
    assert.match(step(moveHub).summary, /省いた.*\n[\s\S]*Gasho\.Hub/);
    assert.equal(step(put("README.md", "changed\n")).summary, "");
  });
  it("compares the merge commit with main's side of it, not with where the branch began", () => {
    // The head of an Epic draft stays on an earlier commit of main (#1566): what main got since is not the pull request's.
    const r = step(moveHub, { mainMoves: put("scripts/new.ts", "export {};\n") });
    assert.equal(r.light, true, r.log);
  });
  it("is full with any other file, on a branch epic/ too", () => {
    for (const path of ["README.md", ".gitmodules", "new.txt"]) {
      const r = step((dir, git) => (moveHub(dir, git), put(path, "changed\n")(dir, git)));
      assert.equal(r.light, false, `${path}: ${r.log}`);
    }
  });
  it("is full when the pull request rewrites the judgement itself: main's judges", () => {
    const yes = 'import { appendFileSync } from "node:fs";\nappendFileSync(process.env.GITHUB_OUTPUT!, "light=true\\n");\n';
    const r = step((dir, git) => (moveHub(dir, git), put("scripts/ci/light.ts", yes)(dir, git)));
    assert.equal(r.light, false, r.log);
  });
  it("is full when it cannot tell what changed", () => {
    assert.equal(step(moveHub, { merge: false }).light, false, "not a merge commit");
    assert.equal(step(moveHub, { head: B }).light, false, "the merge of another head");
    assert.equal(step(moveHub, { head: "" }).light, false, "no head");
    assert.equal(step(moveHub, { base: { "scripts/ci/light.ts": "throw new Error();\n" } }).light, false, "main's judgement fails");
  });
});
