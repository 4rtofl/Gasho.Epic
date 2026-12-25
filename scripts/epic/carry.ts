// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What an Epic pull request carries along (#238, #239). The pull request moves each submodule to the merge commit of its
// last sub PR (targets() in plan.ts), and each repository's main is one line of history: everything merged there before
// that commit goes into the gitlink too, and out with the next release (#232). The bot lists it in the body: other Epics'
// sub PRs, and pull requests and commits tied to no Epic. Since #894, main takes an Epic's sub PRs only once that Epic is
// approved (or needs no approval), so what is carried waits for nothing: the waiting for the other Epics' approvals and
// the code owners' label to let one go (#771, #863) are gone (#899). What was merged before #894 and reverted since is guarded in revert.ts.
//
// How they are found, with few API requests (#90, #91): the bot compares main's gitlink (from) with where it moves it
// (to) anyway, and that answer lists the commits in between. One GraphQL request turns them into pull requests, the
// sub-issues those closed and their parents in Gasho.Epic; that is worked out only when the head changes, and kept in
// the body between runs, as the route is (lane.ts).
//
// The other way round, a pull request whose sub PR another Epic carried says which Epic pull request put it in main's
// gitlink first: the commits on main that changed that submodule, and a compare to find the first that took it.
//
// No GitHub here: main.ts reads and writes. Tested in carry.test.ts.

import { EPIC, OWNER } from "./plan.ts";

/** A submodule the pull request moves, with the commits of from...to as compare listed them (newest last). */
export interface Range {
  path: string;
  repo: string;
  from: string;
  to: string;
  commits: string[];
  /** How many commits compare left out of the list (it lists 250 at most). */
  missing: number;
}

/** A sub PR of the parent itself: its merge commit and when it merged. */
export interface OwnPull {
  repo: string;
  number: number;
  /** The merge commit on main, or the head of an open sub PR (open, #897). */
  commit: string;
  at: string;
  /** Not on main yet: a sub PR of a parent that waits for an approval (premerge.ts, #897). */
  open?: boolean;
}

/** A pull request that goes into the gitlink with this one: another Epic's sub PR (parent), or one tied to none. */
export interface CarriedPull {
  repo: string;
  number: number;
  commit: string;
  /** The parent in Gasho.Epic of the sub-issue it closed; undefined when it closed none that has one. */
  parent?: number;
}

/** What the bot keeps in the body between runs (worked out again when the head or the sub PRs change). */
export interface Carry {
  head: string;
  /** The parent's own sub PRs (reviewKey of content.ts): a change of them works it out again. */
  key: string;
  pulls: CarriedPull[];
  /** Commits that came in with no pull request (pushed to main). */
  commits: { repo: string; sha: string }[];
  /** Submodules whose compare left commits out: they could not be looked at. */
  unchecked: { path: string; repo: string; count: number }[];
  /** The parent's own sub PRs that another Epic pull request put in main's gitlink first. */
  earlier: { repo: string; pr: number; by: number }[];
}

export const emptyCarry = (head: string, key: string): Carry => ({ head, key, pulls: [], commits: [], unchecked: [], earlier: [] });

/** The carried pull requests that the route and the automatic review read, as donePulls in main.ts gives the own ones. */
export const carriedForReview = (c: Carry | undefined) => (c?.pulls ?? []).map((p) => ({ repo: p.repo, number: p.number, commit: p.commit }));

// ---- The state in the body ----

const STATE = "gasho-epic-carry";

export function carryComment(c: Carry): string {
  return `<!-- ${STATE} ${JSON.stringify(c).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

export function parseCarry(body: string | null | undefined): Carry | undefined {
  const m = new RegExp(`<!-- ${STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const c = JSON.parse(m[1]);
    if (typeof c?.head !== "string" || typeof c?.key !== "string") return undefined;
    for (const k of ["pulls", "commits", "unchecked", "earlier"]) if (!Array.isArray(c[k])) return undefined;
    // `epics` from before #899 (where the other Epics stood) is read past
    const { head, key, pulls, commits, unchecked, earlier } = c;
    return { head, key, pulls, commits, unchecked, earlier };
  } catch {
    return undefined;
  }
}

// ---- Finding them ----

const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9._-]+$/;

/** The commits of the ranges to look up: those that are not the merge commit of one of the parent's own sub PRs. */
export function commitsToLookUp(ranges: Range[], own: { commit: string }[]): { repo: string; sha: string }[] {
  const mine = new Set(own.map((o) => o.commit));
  const out: { repo: string; sha: string }[] = [];
  for (const r of ranges) for (const sha of r.commits) if (!mine.has(sha) && SHA.test(sha) && NAME.test(r.repo)) out.push({ repo: r.repo, sha });
  return out;
}

/** One GraphQL query for the commits: the pull request that merged each, the issues it closed and their parents. */
export function commitsQuery(commits: { repo: string; sha: string }[]): string {
  const repos = [...new Set(commits.map((c) => c.repo))];
  const parts = repos.map((repo, i) => {
    const objects = commits
      .filter((c) => c.repo === repo)
      .map(
        (c) => `c${c.sha}: object(oid: "${c.sha}") { ... on Commit {
        associatedPullRequests(first: 3) { nodes {
          number merged mergeCommit { oid } baseRepository { name }
          closingIssuesReferences(first: 10) { nodes {
            number repository { name }
            parent { number repository { name owner { login } } }
          } }
        } }
      } }`,
      );
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${objects.join("\n      ")}\n    }`;
  });
  return `query {\n    ${parts.join("\n    ")}\n  }`;
}

/** What a commit is: merged by a pull request (with the parent in Gasho.Epic of an issue it closed), or pushed with none. */
export interface CommitInfo {
  repo: string;
  sha: string;
  pull?: { number: number; commit: string; parent?: number };
  /** With no merged pull request: the open (not merged) ones it is on, in its repository (#897). */
  open?: number[];
}

/** Reads the answer to commitsQuery. */
export function parseCommits(data: any, commits: { repo: string; sha: string }[]): CommitInfo[] {
  const repos = [...new Set(commits.map((c) => c.repo))];
  return commits.map((c) => {
    const node = data?.[`r${repos.indexOf(c.repo)}`]?.[`c${c.sha}`];
    const pulls: any[] = node?.associatedPullRequests?.nodes ?? [];
    const pr = pulls.find((p) => p?.merged && p?.baseRepository?.name === c.repo && p?.mergeCommit?.oid === c.sha) ?? pulls.find((p) => p?.merged && p?.baseRepository?.name === c.repo);
    if (!pr) {
      const open = pulls.filter((p) => p && !p.merged && p.baseRepository?.name === c.repo).map((p) => p.number as number);
      return open.length ? { repo: c.repo, sha: c.sha, open } : { repo: c.repo, sha: c.sha };
    }
    const parents = ((pr.closingIssuesReferences?.nodes ?? []) as any[])
      .map((i) => i?.parent)
      .filter((p) => p && p.repository?.name === EPIC && p.repository?.owner?.login === OWNER);
    return { repo: c.repo, sha: c.sha, pull: { number: pr.number, commit: pr.mergeCommit?.oid ?? c.sha, parent: parents[0]?.number } };
  });
}

/**
 * The pull requests and bare commits that come in with this one: every one in the ranges, but the parent's own sub PRs
 * (and anything else that closed one of the parent's sub-issues). A commit of an own sub PR that is open (#897: its
 * commits, and the merges of main into it) is the parent's own too.
 */
export function carriedOf(infos: CommitInfo[], own: { repo: string; number: number }[], self: number): { pulls: CarriedPull[]; commits: { repo: string; sha: string }[] } {
  const pulls: CarriedPull[] = [];
  const commits: { repo: string; sha: string }[] = [];
  for (const i of infos) {
    if (!i.pull) {
      if (!i.open?.some((n) => own.some((o) => o.repo === i.repo && o.number === n))) commits.push({ repo: i.repo, sha: i.sha });
      continue;
    }
    const p = i.pull;
    if (own.some((o) => o.repo === i.repo && o.number === p.number) || p.parent === self) continue;
    if (pulls.some((x) => x.repo === i.repo && x.number === p.number)) continue;
    pulls.push({ repo: i.repo, number: p.number, commit: p.commit, parent: p.parent });
  }
  return { pulls, commits };
}

// ---- The other way round: which Epic pull request put the parent's own sub PR in main's gitlink first ----

/**
 * The parent's own sub PRs that main's gitlink has already. A submodule main points at the last one of (or past it:
 * status behind or identical) has them all; one the pull request moves (status ahead) has those that are not in
 * from...to. Nothing is said for a submodule that diverged, or whose compare left commits out.
 */
export function alreadyInMain(own: OwnPull[], status: { repo: string; status: string; range?: Range }[]): OwnPull[] {
  const out: OwnPull[] = [];
  for (const s of status) {
    const mine = own.filter((o) => o.repo === s.repo);
    if (s.status === "behind" || s.status === "identical") out.push(...mine);
    else if (s.status === "ahead" && s.range && s.range.missing === 0) out.push(...mine.filter((o) => !s.range!.commits.includes(o.commit)));
  }
  return out;
}

/**
 * A commit on Gasho.Epic's main that the bot made (commitMessage in plan.ts, squashed): the Epic pull request in its
 * subject, `…（#163） (#193)`, and where it moved the submodule, `- <path>: <from> → <to>`.
 */
export function parseEpicCommit(message: string, path: string): { pr: number; to: string } | undefined {
  const subject = message.split("\n", 1)[0];
  const pr = /\(#([1-9][0-9]*)\)\s*$/.exec(subject);
  if (!pr) return undefined;
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const line = new RegExp(`^- ${esc}: [0-9a-f]+ → ([0-9a-f]{7,40})`, "m").exec(message);
  return line ? { pr: Number(pr[1]), to: line[1] } : undefined;
}

/** The commits on main that moved a submodule (newest first, as GitHub lists them), oldest first and from after `at`. */
export function candidatesAfter(commits: { sha: string; date: string; message: string }[], path: string, at: string): { pr: number; to: string }[] {
  const t = Date.parse(at) || 0;
  return commits
    .filter((c) => (Date.parse(c.date) || 0) >= t)
    .map((c) => parseEpicCommit(c.message, path))
    .filter((c) => c !== undefined)
    .reverse();
}

// ---- The body ----

const repoRef = (repo: string, n: number) => (repo === EPIC ? `#${n}` : `${OWNER}/${repo}#${n}`);

/**
 * The section 「一緒に出るほかの変更」 under 「## submodule」: what goes into the gitlink with this pull request, in two
 * groups (other Epics' sub PRs, by parent; pull requests and commits tied to no Epic). `guard` is what revert.ts says
 * the pull request waits for (revertSection), put first.
 */
export function carrySection(c: Carry, guard?: string): string {
  const lines = ["### 一緒に出るほかの変更", ""];
  if (guard) lines.push(guard, "");
  const parents = [...new Set(c.pulls.flatMap((p) => (p.parent === undefined ? [] : [p.parent])))];
  const loose = c.pulls.filter((p) => p.parent === undefined);
  const nothing = c.pulls.length === 0 && c.commits.length === 0 && c.unchecked.length === 0;
  if (nothing) lines.push("submodule を進めても、ほかの Epic の sub PR や、Epic につながらない PR は一緒に入りません。");
  else {
    lines.push(
      `submodule を進めると、各リポジトリの main で更新後のコミットより前に入った、次の変更も gitlink に入り、次のリリースで一緒に出ます（どの PR が入るかは、コミット \`${c.head.slice(0, 7)}\` のときに調べました。head が変わると調べ直します）。承認の要る Epic の sub PR は、その Epic の PR の承認まで main に入らないので（#894）、これらを運んでも待ちません。`,
    );
    if (parents.length > 0) {
      lines.push("", "**ほかの Epic の sub PR**", "");
      for (const n of parents) lines.push(`- #${n}：${c.pulls.filter((p) => p.parent === n).map((p) => repoRef(p.repo, p.number)).join("・")}`);
    }
    if (loose.length > 0 || c.commits.length > 0) {
      lines.push("", "**Epic につながらない PR**（Epic の sub-issue を閉じていない）", "");
      for (const p of loose) lines.push(`- ${repoRef(p.repo, p.number)}`);
      for (const k of c.commits) lines.push(`- ${OWNER}/${k.repo}@${k.sha.slice(0, 7)}（PR を通らずに main に入ったコミット）`);
    }
    for (const u of c.unchecked) lines.push("", `${u.path} は、コミットが多く、${u.count} 個を確かめられませんでした。`);
  }
  lines.push("", carryComment(c));
  return lines.join("\n");
}
