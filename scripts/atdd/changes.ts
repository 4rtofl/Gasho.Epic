// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What a pull request changes, and its commit of tests before the implementation (#2310).

import { execFileSync } from "node:child_process";
import { posix } from "node:path";

/** Tests that `npm test` of a package runs, and the code they check. */
export interface Suite {
  /** The package's folder. */
  dir: string;
  /** What its `npm test` gives `node --test`, from the folder. */
  glob: string;
  tests: RegExp;
  sources: RegExp;
}

const worker = (name: string): Suite => ({
  dir: `infra/${name}`,
  glob: "test/*.test.ts",
  tests: new RegExp(`^infra/${name}/test/[^/]+\\.test\\.ts$`),
  sources: new RegExp(`^infra/(${name}/(src/.*|[^/]+)|lib/.*)\\.ts$`),
});
export const SUITES: Suite[] = [{ dir: ".", glob: "scripts/**/*.test.ts", tests: /^scripts\/.*\.test\.ts$/, sources: /^scripts\/.*\.ts$/ }, worker("github-events"), worker("release-trigger")];

/** Files the tests use, which are neither tests nor what is tested. */
const SUPPORT = /(^|\/)(testing|fixtures)\//;
const DOCUMENT = /(\.md|(^|\/)LICENSE)$|^LICENSES\//;
const SUBMODULE = "160000";

/** `other`: what no suite takes, such as workflows and settings. */
export type Kind = "test" | "support" | "source" | "document" | "submodule" | "other";

export interface Change {
  path: string;
  kind: Kind;
  deleted: boolean;
}

export const suitesOf = (c: Pick<Change, "path" | "kind">) => SUITES.filter((s) => (c.kind === "test" ? s.tests : s.sources).test(c.path));

export function kindOf(path: string, modes: string[] = []): Kind {
  if (modes.includes(SUBMODULE) || path === "versions.json") return "submodule";
  if (SUITES.some((s) => s.tests.test(path))) return "test";
  if (SUPPORT.test(path)) return "support";
  if (DOCUMENT.test(path)) return "document";
  return SUITES.some((s) => s.sources.test(path)) ? "source" : "other";
}

export class Repo {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  git(...args: string[]): string {
    return execFileSync("git", ["-C", this.dir, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  }

  /** Where the branch left main; undefined when the history does not have it. */
  mergeBase(base: string, head: string): string | undefined {
    try {
      return this.git("merge-base", base, head).trim() || undefined;
    } catch {
      return undefined;
    }
  }

  /** What `git diff-tree` says changes from one commit to another, or in one. */
  changes(...commits: string[]): Change[] {
    const fields = this.git("diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-commit-id", "--ignore-submodules=none", ...commits).split("\0");
    const out: Change[] = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const [from, to, , , status] = fields[i].slice(1).split(" ");
      out.push({ path: fields[i + 1], kind: kindOf(fields[i + 1], [from, to]), deleted: status === "D" });
    }
    return out;
  }

  /**
   * The last commit that changes tests before the first one that changes anything else, documents aside. The commits of
   * main that were merged into the branch do not count.
   */
  testsFirst(base: string, head: string): string | undefined {
    let found: string | undefined;
    for (const c of this.git("rev-list", "--first-parent", "--no-merges", "--reverse", `${base}..${head}`).split("\n").filter(Boolean)) {
      const kinds = this.changes(c).map((f) => f.kind);
      if (kinds.some((k) => k === "source" || k === "other" || k === "submodule")) break;
      if (kinds.includes("test")) found = c;
    }
    return found;
  }

  /** The object of a file in a commit; undefined when it is not there. */
  blob(commit: string, path: string): string | undefined {
    return /^\d+ blob ([0-9a-f]+)\t/.exec(this.git("ls-tree", commit, "--", `:(literal)${path}`))?.[1];
  }

  text(commit: string, path: string): string {
    return this.git("show", `${commit}:${path}`);
  }

  files(commit: string): string[] {
    return this.git("ls-tree", "-r", "-z", "--name-only", commit).split("\0").filter(Boolean);
  }

  /** The lines (from 1) a file has in `head` and did not have in `base`. */
  addedLines(base: string, head: string, path: string): Set<number> {
    const out = new Set<number>();
    for (const m of this.git("diff", "--no-color", "--no-ext-diff", "--no-renames", "-U0", base, head, "--", `:(literal)${path}`).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
      for (let i = 0; i < Number(m[2] ?? 1); i++) out.add(Number(m[1]) + i);
    }
    return out;
  }
}

/** The files of `commit` a file reads, by the paths written in it ("./x.ts"), and those they read. */
export function reads(repo: Repo, commit: string, path: string, files: Set<string>, seen = new Set<string>()): Set<string> {
  for (const m of repo.text(commit, path).matchAll(/(["'`])(\.{1,2}\/[^"'`\n]+\.ts)\1/g)) {
    const to = posix.join(posix.dirname(path), m[2]);
    if (seen.has(to) || !files.has(to)) continue;
    seen.add(to);
    reads(repo, commit, to, files, seen);
  }
  return seen;
}
