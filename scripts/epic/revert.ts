// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The guard for the sub PRs reverted out of main (#894's move, #899). Before #894, an Epic's sub PRs went into each
// repository's main before that Epic was approved; those not released yet were reverted (#894's 11th to 16th sub-issues)
// and come back the #897 way. An Epic pull request that moves a submodule to a commit after such a sub PR and before its
// revert would still take it out with the next release, unapproved. So: when the range the pull request moves a
// submodule over (main's gitlink, from, to where it moves it, to: the compare reconcile makes anyway) has the merge
// commit of a reverted sub PR and not the merge commit of the pull request that reverted it, `epic-acceptance` stays
// pending, and says which sub PRs' reverts it waits for. With the revert in the range too, nothing waits.
//
// The reverts are #894's sub-issues outside Gasho.Epic, the 11th to 16th (REVERT_SUB_ISSUES): each is closed by the
// pull request that reverts, whose body has a line `Reverts 4rtofl/<repository>#<number>` for each pull request it
// reverts, in its own repository. A revert may be after the range (from to to the head of the repository's main), so
// they are not looked for in the ranges: one GraphQL request a run, for every parent, reads #894's sub-issues and the
// pull requests that closed them (no search: its index lags, and it may leave results out without a word), and one
// more reads the merge commits of the pull requests they revert. A range is matched against them with the commits its
// compare listed; only a range whose compare left commits out (250 at most) needs a compare per commit, once per pair a
// run (main.ts).
//
// It fails closed: an answer that lacks one of the sub-issues, a sub-issue closed with no merged revert into main, or a
// reverted pull request it could not read throws (RevertReadError), as a failed request does; the run then writes no
// status for the parent (the one written before stays) and fails. A sub-issue still open has no revert on main yet:
// nothing is waited for it.
//
// Once Gasho.Epic's main's gitlink moves past the reverts (#895), no range has a reverted sub PR left, and the guard does
// nothing; it goes in another issue.
//
// No GitHub here: main.ts reads and writes. Tested in revert.test.ts.

import { CONTEXT, EPIC, OWNER, clip, type Acceptance } from "./plan.ts";
import type { Range } from "./carry.ts";

/** The parent whose sub-issues revert the sub PRs merged before it unapproved (#894's move). */
export const REVERT_PARENT = 894;

/** #894's 11th to 16th sub-issues: each closed by the pull request that reverts, in its repository. */
export const REVERT_SUB_ISSUES: readonly { repo: string; number: number }[] = [
  { repo: "Gasho.Daemon", number: 285 },
  { repo: "Gasho.Hub", number: 281 },
  { repo: "Gasho.Web", number: 307 },
  { repo: "Gasho.GPUI", number: 478 },
  { repo: "Gasho.Mobile", number: 76 },
  { repo: "Gasho.Plugins", number: 361 },
];

/** Thrown when what was read cannot tell the reverts for sure: the guard does not let anything through then. */
export class RevertReadError extends Error {}

const CLOSER = "number merged baseRefName body mergeCommit { oid } repository { name }";

/** The GraphQL query for the reverts: #894's sub-issues and the pull requests that closed them (as main.ts SUB_ISSUES). */
export const REVERTS_QUERY = `query {
  repository(owner: "${OWNER}", name: "${EPIC}") {
    issue(number: ${REVERT_PARENT}) {
      subIssues(first: 100) {
        nodes {
          number state stateReason repository { name }
          timelineItems(itemTypes: [CLOSED_EVENT], last: 10) {
            nodes { ... on ClosedEvent { closer {
              __typename
              ... on PullRequest { ${CLOSER} }
              ... on Commit { associatedPullRequests(first: 10) { nodes { ${CLOSER} } } }
            } } }
          }
        }
      }
    }
  }
}`;

/** A pull request that reverted others, in its own repository: its merge commit on main and the numbers it reverts. */
export interface Revert {
  repo: string;
  number: number;
  commit: string;
  reverts: number[];
}

const SHA = /^[0-9a-f]{40}$/;

/** The pull requests a body reverts, in `repo`: one line `Reverts 4rtofl/<repo>#<number>` each. Others' lines are left out. */
export function revertLines(body: string | null | undefined, repo: string): number[] {
  const out: number[] = [];
  for (const line of (body ?? "").split(/\r?\n/)) {
    const m = /^\s*Reverts\s+([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#([1-9][0-9]*)\s*$/.exec(line);
    if (m && m[1].toLowerCase() === OWNER.toLowerCase() && m[2] === repo && !out.includes(Number(m[3]))) out.push(Number(m[3]));
  }
  return out;
}

/**
 * Reads the answer to REVERTS_QUERY: for each of REVERT_SUB_ISSUES that is closed, the merged pull requests into main
 * that closed it and revert any. Throws RevertReadError when the answer cannot tell (see the top).
 */
export function parseReverts(data: any): Revert[] {
  const nodes = data?.repository?.issue?.subIssues?.nodes;
  if (!Array.isArray(nodes)) throw new RevertReadError(`#${REVERT_PARENT} の sub-issue を読めなかった`);
  const out: Revert[] = [];
  for (const want of REVERT_SUB_ISSUES) {
    const ref = `${OWNER}/${want.repo}#${want.number}`;
    const n = nodes.find((x: any) => x?.number === want.number && x?.repository?.name === want.repo);
    if (!n) throw new RevertReadError(`#${REVERT_PARENT} の sub-issue に ${ref} が無い`);
    if (n.state !== "CLOSED") continue;
    const closers: any[] = ((n.timelineItems?.nodes ?? []) as any[]).flatMap((e) => {
      const c = e?.closer;
      if (c?.__typename === "PullRequest") return [c];
      if (c?.__typename === "Commit") return (c.associatedPullRequests?.nodes ?? []) as any[];
      return [];
    });
    let found = false;
    for (const c of closers) {
      const commit = c?.mergeCommit?.oid;
      if (!c?.merged || c.baseRefName !== "main" || c.repository?.name !== want.repo || !SHA.test(commit ?? "")) continue;
      const reverts = revertLines(c.body, want.repo);
      if (reverts.length === 0 || out.some((o) => o.repo === want.repo && o.number === c.number)) continue;
      out.push({ repo: want.repo, number: c.number, commit, reverts });
      found = true;
    }
    if (!found) throw new RevertReadError(`${ref} は閉じているが、main に入った revert の PR（本文に Reverts の行）が無い`);
  }
  return out;
}

/** One GraphQL query for the merge commits of the pull requests the reverts revert. */
export function revertedQuery(reverts: Revert[]): string {
  const repos = [...new Set(reverts.map((r) => r.repo))];
  const parts = repos.map((repo, i) => {
    const numbers = [...new Set(reverts.filter((r) => r.repo === repo).flatMap((r) => r.reverts))];
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { merged mergeCommit { oid } }`).join("\n      ")}\n    }`;
  });
  return `query {\n    ${parts.join("\n    ")}\n  }`;
}

/** A sub PR reverted out of main: its merge commit, and the pull request that reverted it with its merge commit. */
export interface Reverted {
  repo: string;
  number: number;
  commit: string;
  by: number;
  byCommit: string;
}

/**
 * Reads the answer to revertedQuery: one entry per revert (a pull request reverted twice has two). A pull request not
 * read, or not merged (then the revert reverts nothing on main: something is off), throws RevertReadError.
 */
export function parseReverted(data: any, reverts: Revert[]): Reverted[] {
  const repos = [...new Set(reverts.map((r) => r.repo))];
  const out: Reverted[] = [];
  for (const r of reverts) {
    for (const n of r.reverts) {
      const p = data?.[`r${repos.indexOf(r.repo)}`]?.[`p${n}`];
      const commit = p?.mergeCommit?.oid;
      if (!p?.merged || !SHA.test(commit ?? "")) throw new RevertReadError(`${OWNER}/${r.repo}#${r.number} が revert する #${n} のマージのコミットを読めなかった`);
      if (out.some((o) => o.repo === r.repo && o.number === n && o.by === r.number)) continue;
      out.push({ repo: r.repo, number: n, commit, by: r.number, byCommit: r.commit });
    }
  }
  return out;
}

/** A reverted sub PR that the pull request carries without its revert. */
export interface RevertWait {
  path: string;
  repo: string;
  number: number;
  by: number;
  /** Where the pull request moves the submodule. */
  to: string;
}

/** Whether `commit` is `ancestor` or before it in `repo` (a compare, in main.ts). */
export type Contains = (repo: string, ancestor: string, commit: string) => Promise<boolean>;

/**
 * The reverted sub PRs the ranges carry without their reverts: the merge commit is in from...to, and no revert's is.
 * A range whose compare listed every commit is matched with that list; one that left commits out, with `contains`.
 */
export async function revertWaits(ranges: Range[], reverted: Reverted[], contains: Contains): Promise<RevertWait[]> {
  const out: RevertWait[] = [];
  for (const r of ranges) {
    const has = async (commit: string) =>
      r.missing === 0 ? r.commits.includes(commit) : r.commits.includes(commit) || ((await contains(r.repo, r.to, commit)) && !(await contains(r.repo, r.from, commit)));
    const mine = reverted.filter((v) => v.repo === r.repo);
    for (const number of new Set(mine.map((v) => v.number))) {
      const all = mine.filter((v) => v.number === number);
      if (!(await has(all[0].commit))) continue;
      let undone = false;
      for (const v of all) if (await has(v.byCommit)) undone = true;
      if (!undone) out.push({ path: r.path, repo: r.repo, number, by: all[0].by, to: r.to });
    }
  }
  return out;
}

/** The sub PRs waited for, `4rtofl/<repo>#<n>・#<m>`, a repository named once. */
function refs(waits: RevertWait[]): string {
  const repos = [...new Set(waits.map((w) => w.repo))];
  return repos.map((repo) => `${OWNER}/${repo}${waits.filter((w) => w.repo === repo).map((w) => `#${w.number}`).join("・")}`).join("・");
}

/** What `epic-acceptance` says the pull request waits for. */
export const revertWaitText = (waits: RevertWait[]) => `${refs(waits)} の revert を待つ（revert 前の中身を運ぶ）`;

/**
 * `epic-acceptance` with the guard: while the pull request carries a reverted sub PR without its revert, it stays
 * pending, whatever its approvals and bump:*. Every sub-issue not done yet (subs), or a failure, stays as it is.
 */
export function revertGate(subs: Acceptance, a: Acceptance, waits: RevertWait[]): Acceptance {
  if (waits.length === 0 || subs.state !== "success" || a.state === "failure") return a;
  const wait = revertWaitText(waits);
  return { state: "pending", description: clip(a.state === "pending" ? `${a.description}。${wait}` : wait) };
}

/** The lines at the head of 「一緒に出るほかの変更」: each sub PR carried without its revert. */
export function revertSection(waits: RevertWait[]): string | undefined {
  if (waits.length === 0) return undefined;
  const lines = ["**revert を待つもの**（承認前のまま main に入り、revert した sub PR。#894）", ""];
  for (const w of waits) {
    lines.push(`- ${OWNER}/${w.repo}#${w.number}：${OWNER}/${w.repo}#${w.by} で revert した。${w.path} の行き先 \`${w.to.slice(0, 7)}\` はその revert より前なので、revert した中身を、revert なしで運びます`);
  }
  return lines.join("\n");
}

/** The paragraph in 「マージ」 for a pull request that waits for reverts. */
export const REVERT_WAIT_NOTE =
  `revert した sub PR を、その revert なしで運ぶので（上の「一緒に出るほかの変更」）、マージしません。この PR の承認があっても、\`bump:patch\` でも、\`${CONTEXT}\` は通りません。Gasho.Epic の main の gitlink が revert の後に進むか、submodule の行き先が revert を含むと、bot が次に動いたとき（10 分ごとの見直しでも）に待つのをやめます。`;
