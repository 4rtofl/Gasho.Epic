// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Whether a pull request changes nothing but where submodules point and the series (versions.json), so that the required
// check `scripts` (.github/workflows/ci.yml) can leave out what main's CI has checked already (#1694): the pull requests
// of the Epic bot. It goes by the files, not by the branch: people can push to epic/ too.
//
// ci.yml runs it on a pull request, at the merge commit actions/checkout leaves, with the merge commit's parents there
// (fetch-depth: 2). It compares the merge commit with its first parent, main's side, which is what the merge changes
// (the head of an Epic pull request stays on an earlier main, #1566, #1806). It writes `light=true` to GITHUB_OUTPUT only when it is
// sure; anything else, a failure too, leaves the output empty, and every step runs.
//
// ci.yml runs main's copy of this file (`git show HEAD^1:scripts/ci/light.ts`), so that a pull request that rewrites it
// is judged by the one before. So it stays in one file, and imports nothing but Node's own modules.
//
// Environment: HEAD_SHA (the pull request's head, the merge commit's second parent), GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const GITLINK = "160000";
const FILE = "100644";
const VERSIONS = "versions.json";

export interface Judgement {
  light: boolean;
  /** Why, in a line for the log. */
  reason: string;
  /** What changed, when light. */
  paths: string[];
}

/**
 * `raw`: what `git diff-tree -r -z --raw --no-renames` says of the two commits. `sameTree`: whether their trees are the
 * same, which is what tells no change (the empty commit an Epic pull request opens with) from no answer.
 */
export function judge({ raw, sameTree }: { raw: string; sameTree: boolean }): Judgement {
  const full = (reason: string): Judgement => ({ light: false, reason, paths: [] });
  if (raw === "") return sameTree ? { light: true, reason: "main と中身が同じ", paths: [] } : full("変えたファイルを読めない");
  if (!raw.endsWith("\0")) return full("変えたファイルの一覧が途中で切れている");
  const fields = raw.slice(0, -1).split("\0");
  if (fields.length % 2) return full("変えたファイルの一覧を読めない");
  const paths: string[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1];
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]{40,64} [0-9a-f]{40,64} ([A-Z])\d*$/.exec(fields[i]);
    if (!m || !path) return full("変えたファイルの一覧を読めない");
    const [, from, to, status] = m;
    const moved = status === "M" && from === GITLINK && to === GITLINK;
    const series = status === "M" && from === FILE && to === FILE && path === VERSIONS;
    if (!moved && !series) return full(`submodule の更新と ${VERSIONS} のほかも変えている：${JSON.stringify(path)}`);
    paths.push(path);
  }
  return { light: true, reason: `変えたのは submodule の更新と ${VERSIONS} だけ`, paths };
}

function main() {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const [, ...parents] = git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ");
  let j: Judgement;
  if (parents.length !== 2 || parents[1] !== process.env.HEAD_SHA) j = { light: false, reason: "main と PR の head のマージのコミットではない", paths: [] };
  else {
    const tree = (commit: string) => git("rev-parse", "--verify", `${commit}^{tree}`).trim();
    j = judge({
      raw: git("diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", "--ignore-submodules=none", parents[0], "HEAD"),
      sameTree: tree(parents[0]) === tree("HEAD"),
    });
  }
  if (!j.light) return console.log(`すべての手順を流す：${j.reason}`);
  const text = `重い手順（REUSE・型・試験・\`stable.json\`）を省いた：${j.reason}（#1694）。ほかのファイルは main の CI が確かめている`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n${j.paths.length ? `\n${j.paths.map((p) => `- \`${p}\``).join("\n")}\n` : ""}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "light=true\n");
}

if (import.meta.main) main();
