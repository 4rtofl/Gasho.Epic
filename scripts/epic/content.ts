// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What an Epic pull request holds, apart from its commit (#743, #745). The bot builds the pull request again on top of
// main when main has moved on in what it moves (main.ts; it stays otherwise, #1566, #1806), so the head changes even when the
// parent's work in it is the same: an approval of
// the earlier commit would no longer count. The key of the content is the sub PRs that are on main and the commits they
// merged as (reviewKey): building it again on a newer main, raising the series in versions.json too, keeps it;
// a new sub PR on main changes it. The bot keeps the key of each head it puts there in the pull request's body (a hidden
// comment, CONTENT_STATE), and an approval of a commit whose key is the key now counts as one of the head (approvalOf
// in plan.ts). A commit the table does not hold (from before #745, or pushed by a person)
// counts only when it is the head. No GitHub here: main.ts does the reading and writing.

import { createHash } from "node:crypto";

/** The sub PRs (with the commits they merged as) as a key: the same sub PRs at the same commits give the same key. */
export function reviewKey(pulls: { repo: string; number: number; commit: string }[]): string {
  const text = pulls
    .map((p) => `${p.repo}#${p.number}@${p.commit}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** The commits the bot put on the branch, newest last, each with the key of its content. */
export type ContentKeys = readonly { commit: string; key: string }[];

/** How many commits the table keeps: the newest. */
export const CONTENT_KEEP = 20;

const CONTENT_STATE = "gasho-epic-content";

/** The table as a hidden comment. `<` and `>` are escaped, so that no text in it can close the comment. */
export function contentComment(keys: ContentKeys): string {
  return `<!-- ${CONTENT_STATE} ${JSON.stringify(keys.map((k) => [k.commit, k.key])).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

/** The table, as the bot last wrote it in the body; empty when there is none or it cannot be read. */
export function parseContentKeys(body: string | null | undefined): ContentKeys {
  const m = new RegExp(`<!-- ${CONTENT_STATE} (\\[.*?\\]) -->`).exec(body ?? "");
  if (!m) return [];
  try {
    const rows: unknown = JSON.parse(m[1]);
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) => (Array.isArray(r) && typeof r[0] === "string" && typeof r[1] === "string" ? [{ commit: r[0], key: r[1] }] : []));
  } catch {
    return [];
  }
}

/** The table with the head and its key now: last, once, and only the newest CONTENT_KEEP. */
export function withHead(keys: ContentKeys, head: string, key: string, keep = CONTENT_KEEP): ContentKeys {
  return [...keys.filter((k) => k.commit !== head), { commit: head, key }].slice(-keep);
}

/**
 * Whether a review of the commit is a review of what the pull request holds now: the commit is the head, or the table
 * gives it the key now.
 */
export function sameContent(head: string, key: string | readonly string[], keys: ContentKeys): (commit: string) => boolean {
  const now = typeof key === "string" ? [key] : key;
  return (commit) => commit === head || keys.some((k) => k.commit === commit && now.includes(k.key));
}

// ---- The key of a sub PR's diff, for a parent that waits for an approval (#894, #897) ----
//
// Its Epic pull request points at the heads of the open sub PRs (premerge.ts), which change whenever Chusai takes main
// into one: a key of the commits would lose every approval then (#743). The key of a sub PR is its diff instead: for each
// file, its name and status, and the lines it adds and removes, sorted (no context lines, no line numbers). Before the
// merge it is read from the pull request's files; one that merges at the head it was read at keeps it, and another is read
// from the squash merge commit's diff against main (knownOf, #1781). Taking main in without a conflict, or merging, keeps
// it; resolving a conflict that changes the lines changes it (the approval still counts when Chusai alone did: solved.ts).
//
// The diffs are read only once every sub PR is ready. Until then the head keeps the key it was seen with (lastDiffs), so
// that the commit approved does not lose it (#1781). The other way round, the head points at the top of a stack only, and
// stays when a sub PR under it changes: main.ts then builds the commit again, so that no commit holds two contents, and
// the approval of the one before counts no more.

/** A file of a diff, as GitHub lists it (pulls/<n>/files, or commits/<sha> `files`). */
export interface DiffFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  /** The blob after the change. */
  sha?: string | null;
  patch?: string;
  previous_filename?: string;
}

/**
 * The key of a diff. A file without a patch (binary, or left out of a large diff) counts by its name, status and blob
 * (#1781), or by the numbers of lines added and removed when GitHub gives no blob. The numbers do not tell a change: of a
 * binary file they are 0, and of one left out of a large pull request too, though its merge commit has them. With the
 * blob, main taking the same file elsewhere changes the key as well.
 */
export function diffKey(files: DiffFile[]): string {
  const parts = files
    .map((f) => {
      const head = `${f.status} ${f.previous_filename ? `${f.previous_filename} -> ` : ""}${f.filename}`;
      if (f.patch === undefined) return f.sha ? `${head} ${f.sha}` : `${head} +${f.additions} -${f.deletions}`;
      const lines = f.patch.split("\n").filter((l) => (l.startsWith("+") || l.startsWith("-")) && !l.startsWith("+++") && !l.startsWith("---"));
      return [head, ...lines.sort()].join("\n");
    })
    .sort();
  return createHash("sha256").update(parts.join("\n\0\n")).digest("hex").slice(0, 16);
}

/** A sub PR of the content: open (its head) or merged (its merge commit), with the key of its diff. */
export interface DiffPull {
  repo: string;
  number: number;
  /** The head of an open sub PR, or the merge commit of a merged one: the key is read again when it changes. */
  sha: string;
  open: boolean;
  /** Empty while the bot has not read the diff at this commit (headsSeen). */
  key: string;
}

/** A sub PR of the content now, before its key is known. */
export interface HeldPull extends Omit<DiffPull, "key"> {
  /** The head a merged one went into main at, when GitHub told. */
  head?: string;
}

/** The key of what a parent's sub PRs hold: each sub PR and the key of its diff, whatever commit it is at. */
export function contentKeyOf(pulls: readonly { repo: string; number: number; key: string }[]): string {
  const text = pulls
    .map((p) => `${p.repo}#${p.number}:${p.key}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

const DIFF_STATE = "gasho-epic-diffs";

/** The same while the sub PRs are not ready, and the bot reads no diffs (#1781). */
const LAST_DIFF_STATE = "gasho-epic-diffs-last";

/** What the bot last read of the sub PRs, for the head: kept in the body (a hidden comment) so that it reads a diff once. */
export interface DiffState {
  head: string;
  pulls: DiffPull[];
}

/**
 * The hidden comment. Of the head with the sub PRs ready, or (ready false) as the bot saw them last while they are not
 * (headsSeen): under another name, since scripts/notify/ takes the first as the sub PRs being ready.
 */
export function diffComment(s: DiffState, ready = true): string {
  return `<!-- ${ready ? DIFF_STATE : LAST_DIFF_STATE} ${JSON.stringify(s).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

/** The diffs of the head as it is now, once the sub PRs are ready. */
export function parseDiffState(body: string | null | undefined): DiffState | undefined {
  return parseState(body, DIFF_STATE);
}

/**
 * The diffs as the bot read them last, whether the sub PRs are ready or not (#1781). They tell what the head was seen
 * with, when they are of the head (the table does not: its key for the head may be of the merge commits, reviewKey). And a
 * sub PR whose commit is the same is not read again: once the one under it is on main, GitHub lists the lines of both for
 * it until it takes main in.
 */
export function lastDiffs(body: string | null | undefined): DiffState | undefined {
  return parseState(body, DIFF_STATE) ?? parseState(body, LAST_DIFF_STATE);
}

function parseState(body: string | null | undefined, name: string): DiffState | undefined {
  const m = new RegExp(`<!-- ${name} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]);
    if (typeof s?.head !== "string" || !Array.isArray(s?.pulls)) return undefined;
    const pulls = (s.pulls as any[]).filter(
      (p) => typeof p?.repo === "string" && Number.isInteger(p?.number) && typeof p?.sha === "string" && typeof p?.key === "string" && typeof p?.open === "boolean",
    );
    return { head: s.head, pulls };
  } catch {
    return undefined;
  }
}

/**
 * What the bot knows of a sub PR from before, at the commit it is at now: its diff was read at that commit, or it went into
 * main at the head it was read at (#1781). That is what was approved, and the merge commit may list it otherwise (diffKey).
 */
function knownOf(last: DiffState | undefined, p: HeldPull): DiffPull | undefined {
  const q = last?.pulls.find((q) => q.repo === p.repo && q.number === p.number && q.key !== "" && (q.sha === p.sha || (q.open && !p.open && q.sha === p.head)));
  return q && { repo: p.repo, number: p.number, sha: p.sha, open: p.open, key: q.key };
}

/**
 * What the body keeps of a head put there before the sub PRs were ready (#1781): the commit of each sub PR then, with the
 * key of its diff when the bot had read it at that commit, or none. It reads nothing.
 */
export function headsSeen(last: DiffState | undefined, head: string, pulls: readonly HeldPull[]): DiffState {
  return { head, pulls: pulls.map((p) => knownOf(last, p) ?? { repo: p.repo, number: p.number, sha: p.sha, open: p.open, key: "" }) };
}

/** The key of what the sub PRs held, when the bot had read the diff of every one of them. */
export const knownKey = (s: DiffState | undefined): string | undefined => (s && s.pulls.every((p) => p.key !== "") ? contentKeyOf(s.pulls) : undefined);

/**
 * Whether the sub PRs may hold something else than when the head was seen (#1781): one came or went, or its diff has
 * another key. One whose diff was not read then counts as changed when its commit is another: main taken in alone too,
 * which cannot be told apart then.
 */
export function changedSince(seen: DiffState, now: readonly DiffPull[]): boolean {
  if (seen.pulls.length !== now.length) return true;
  return now.some((p) => {
    const then = seen.pulls.find((q) => q.repo === p.repo && q.number === p.number);
    return !then || (then.key !== "" ? then.key !== p.key : then.sha !== p.sha);
  });
}

/** The sub PRs whose diff is to be read, and what is known of the others (knownOf). */
export function diffsToRead(last: DiffState | undefined, pulls: HeldPull[]): { read: HeldPull[]; kept: DiffPull[] } {
  return { read: pulls.filter((p) => !knownOf(last, p)), kept: pulls.flatMap((p) => knownOf(last, p) ?? []) };
}
