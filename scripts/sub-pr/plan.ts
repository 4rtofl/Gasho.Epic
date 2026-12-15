// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The parts of the sub PR auto-merge (4rtofl/Gasho.Epic#180) that decide things without touching GitHub: which pull
// requests get auto-merge, and what the bot does about it. main.ts does the rest. Tested in plan.test.ts.
//
// Review happens once, on the Epic pull request (epic/<parent>) that moves the submodules (#175). So a pull request in a
// repository that only closes sub-issues of a parent in Gasho.Epic merges with no one looking, once the required checks
// pass, whatever its bump.
//
// Gasho.Epic's own pull requests go the same way (#866), except those that change who approves (CODEOWNERS) or the
// auto-merge itself (scripts/sub-pr/, the scripts/lib/ and the npm packages it runs on, and the workflows that run it): a
// person merges those. The bot runs on the main
// branch's scripts/, never on the pull request's code, so a pull request that rewrites this rule is still judged by the
// old one.

export const EPIC_REPO = "4rtofl/Gasho.Epic";

export interface PullRequest {
  number: number;
  state: string;
  draft: boolean;
  /** owner/name of the head's repository; null when the fork is gone. */
  headRepo: string | null;
  baseRepo: string;
  baseRef: string;
  defaultBranch: string;
  headSha: string;
  nodeId: string;
  /** Login of whoever turned auto-merge on, if it is on. */
  autoMergeBy?: string;
  autoMerge: boolean;
}

export interface ClosingIssue {
  /** owner/name */
  repo: string;
  number: number;
  /** owner/name of the parent's repository; null when the issue has no parent. */
  parentRepo: string | null;
  parentNumber?: number;
}

/** The files a pull request changes, by path (both sides of a rename). */
export interface ChangedFiles {
  paths: string[];
  /** False when there were too many to read them all. */
  complete: boolean;
}

/**
 * Paths of Gasho.Epic that a pull request must not change to merge with no one looking (#866): who approves (CODEOWNERS,
 * in any of the places GitHub reads it from) and the auto-merge itself (this folder, the shared scripts/lib/ and the root's
 * package.json and package-lock.json it runs on, and the workflows that run it, the reusable one and Gasho.Epic's own caller
 * alike).
 */
export function guarded(path: string): boolean {
  return (
    ["CODEOWNERS", ".github/CODEOWNERS", "docs/CODEOWNERS", "package.json", "package-lock.json"].includes(path) ||
    path.startsWith("scripts/sub-pr/") ||
    path.startsWith("scripts/lib/") ||
    /^\.github\/workflows\/sub-pr-auto-merge[^/]*\.ya?ml$/.test(path)
  );
}

export type Eligibility = { ok: true } | { ok: false; why: string };

const ref = (i: ClosingIssue) => `${i.repo}#${i.number}`;

/**
 * Whether the pull request gets auto-merge: open, not a draft, from a branch of the same repository into the default
 * branch, which the rulesets give required checks (without them, GitHub would call it mergeable at once and the bot
 * would merge it before CI ends, as in #33), closing at least one issue, every one of them in the same repository and a
 * sub-issue of a parent in Gasho.Epic. Issues of other repositories are left out: the Epic bot moves a submodule to the
 * merge commit of the pull request that closed its sub-issue, which must be in that submodule's repository.
 *
 * In Gasho.Epic alone, the pull request must also change none of the guarded files, and all of them must have been read
 * (files); other repositories may have files of the same names, which mean nothing there.
 */
export function eligibility(pr: PullRequest, closing: ClosingIssue[], requiredChecks: number, files?: ChangedFiles): Eligibility {
  if (pr.state !== "open") return { ok: false, why: "閉じている" };
  if (pr.draft) return { ok: false, why: "Draft である" };
  if (pr.headRepo !== pr.baseRepo) return { ok: false, why: "fork からの PR である" };
  if (pr.baseRef !== pr.defaultBranch) return { ok: false, why: `${pr.defaultBranch} 以外のブランチへの PR である` };
  if (requiredChecks === 0) return { ok: false, why: `${pr.defaultBranch} のルールセットに必須のチェックが無い` };
  if (closing.length === 0) return { ok: false, why: "閉じる Issue が無い（本文に `Closes #N` が無い）" };
  const other = closing.filter((i) => i.repo !== pr.baseRepo);
  if (other.length > 0) return { ok: false, why: `ほかのリポジトリの Issue を閉じる：${other.map(ref).join("・")}` };
  const loose = closing.filter((i) => i.parentRepo !== EPIC_REPO);
  if (loose.length > 0) return { ok: false, why: `Gasho.Epic の親につながっていない Issue を閉じる：${loose.map(ref).join("・")}` };
  if (pr.baseRepo === EPIC_REPO) {
    if (!files?.complete) return { ok: false, why: "変えたファイルを読み切れないので、人がマージする" };
    const hit = [...new Set(files.paths.filter(guarded))].sort();
    if (hit.length > 0) return { ok: false, why: `${hit.map((f) => `\`${f}\``).join("・")} を変えるので、人がマージする` };
  }
  return { ok: true };
}

/** What the bot does about the pull request's auto-merge. */
export type Step = { kind: "enable" } | { kind: "disable"; why: string } | { kind: "leave"; why: string };

/**
 * Turns auto-merge on when the pull request qualifies and it is off. When it no longer qualifies (the body now closes
 * something else, say), turns off the auto-merge the bot itself turned on. Auto-merge a person turned on stays theirs.
 */
export function step(pr: PullRequest, verdict: Eligibility, isBot: (login: string | undefined) => boolean): Step {
  if (verdict.ok) return pr.autoMerge ? { kind: "leave", why: `自動マージは、もう有効（${pr.autoMergeBy ?? "だれか"}）` } : { kind: "enable" };
  if (pr.autoMerge && isBot(pr.autoMergeBy)) return { kind: "disable", why: verdict.why };
  return { kind: "leave", why: `対象外：${verdict.why}` };
}

/** Whether GitHub refused auto-merge because the pull request can be merged already (the required checks passed). */
export const mergeableNow = (error: unknown) => /\b(clean|unstable|has_hooks) status\b/i.test(String(error));
