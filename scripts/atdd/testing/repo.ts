// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// A git repository made for a test, with the folders of this one, and scripts/atdd/main.ts run on it as atdd.yml runs
// it (#2310): what the tests look at is the job summary.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("../main.ts", import.meta.url));

/** What a commit writes: a file's text, or the commit a submodule points at. */
export type Files = Record<string, string | { submodule: string }>;

export interface Report {
  /** The commits: the base first, then each of `commits`. */
  shas: string[];
  summary: string;
  redGreen: string;
  mutation: string;
}

/** A file of tests: each a name and what it runs. */
export const tests = (imports: string, cases: Record<string, string>) =>
  [`import assert from "node:assert/strict";`, `import { it } from "node:test";`, imports, ...Object.entries(cases).map(([name, body]) => `it(${JSON.stringify(name)}, () => {\n  ${body}\n});`), ""].join("\n");

/** An implementation that is not there yet, the one that is, and their tests. */
export const BEFORE = "export function adult(age: number): boolean {\n  return false;\n}\n";
export const AFTER = "export function adult(age: number): boolean {\n  return age >= 18;\n}\n";
export const ADULT = { "takes a grown-up": "assert.equal(adult(20), true);", "takes no child": "assert.equal(adult(3), false);" };
export const BOUNDARY = { "takes one of just 18": "assert.equal(adult(18), true);" };
export const adultTests = (cases: Record<string, string>) => tests(`import { adult } from "./age.ts";`, cases);

const BASE: Files = {
  "README.md": "x\n",
  "versions.json": "{}\n",
  ".github/workflows/ci.yml": "name: CI\n",
  "scripts/age.ts": BEFORE,
  "scripts/other.ts": "export const one = 1;\n",
  "scripts/other.test.ts": tests(`import { one } from "./other.ts";`, { "is one": "assert.equal(one, 1);" }),
  "Gasho.Hub": { submodule: "a".repeat(40) },
};

export interface Options {
  /** Files of the base commit, besides BASE. */
  base?: Files;
  commits: Files[];
  /** The pull request's body. */
  body?: string;
  /** Environment of the run. */
  env?: Record<string, string>;
  /** The base the event says, when not the one there is. */
  baseSha?: string;
}

/** Runs the check on a repository with the commits, and gives what it wrote. It must always end well: it only reports. */
export async function atdd(t: TestContext, o: Options): Promise<Report> {
  const root = mkdtempSync(join(tmpdir(), "atdd-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "repo");
  mkdirSync(dir);
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const shas: string[] = [];
  const commit = (files: Files) => {
    for (const [path, what] of Object.entries(files)) {
      if (typeof what === "string") {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), what);
        git("add", path);
      } else git("update-index", "--add", "--cacheinfo", `160000,${what.submodule},${path}`);
    }
    git("commit", "--quiet", "--allow-empty", "-m", "commit");
    shas.push(git("rev-parse", "HEAD"));
  };
  git("init", "--quiet", "-b", "main");
  commit({ ...BASE, ...o.base });
  for (const files of o.commits) commit(files);

  const event = join(root, "event.json");
  const pull = { number: 1, body: o.body ?? null, base: { sha: o.baseSha ?? shas[0] }, head: { sha: shas.at(-1) } };
  writeFileSync(event, JSON.stringify({ pull_request: pull }));
  const out = join(root, "summary.md");
  writeFileSync(out, "");
  const ran = await new Promise<{ status: number | null; log: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN], {
      cwd: dir,
      env: { ...env, GITHUB_EVENT_PATH: event, GITHUB_STEP_SUMMARY: out, ...o.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (d) => (log += d));
    child.stderr.on("data", (d) => (log += d));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, log }));
  });
  assert.equal(ran.status, 0, ran.log);
  const summary = readFileSync(out, "utf8");
  const section = (name: string) => {
    const at = summary.indexOf(`\n## ${name}\n`);
    assert.ok(at >= 0, `${name}: ${summary}\n${ran.log}`);
    const next = summary.indexOf("\n## ", at + 1);
    return summary.slice(at, next < 0 ? undefined : next);
  };
  return { shas, summary, redGreen: section("Red–Green"), mutation: section("ミューテーションテスト") };
}

/** The verdict of a section: the one line that says it. */
export function verdict(section: string): string {
  const all = [...section.matchAll(/^\*\*判定：(.*)\*\*$/gm)].map((m) => m[1]);
  assert.equal(all.length, 1, section);
  return all[0];
}

/** The rows of a section's table, without its head, as cells. */
export const rows = (section: string) =>
  section
    .split("\n")
    .filter((l) => l.startsWith("|"))
    .slice(2)
    .map((l) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()));
