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
//
// A sub PR of an Epic whose pull request waits for an approval (scripts/lib/epic-approval.ts, #894) does not go into main
// before that approval (#896): the bot puts the commit status `epic-approved` on every pull request's head, pending on
// such a sub PR, success at once on any other, and turns auto-merge on only once it is success. Only the Epic bot puts
// success on a sub PR that waits (approveSubPr in run.ts), when its Epic pull request is approved; this bot never writes
// over that. The rulesets of the repositories require `epic-approved` (#894, works 3 to 8), so that it holds a person's
// merge too.
//
// The `hold` label (#1449) stops a pull request whatever else holds: while it is there, the bot neither turns auto-merge on
// nor merges, and it turns off auto-merge that is on, a person's too. `epic-approved` says what it says without it.
//
// A sub PR whose required checks began RECHECK_HOURS ago or more, main having moved since (oldChecks), does not go into
// main on them (#2239, #2241): the bot takes main into its branch first, and it merges once the checks of that new head
// pass. Only right before it goes into main (run.ts), never while it waits for an approval. This is the one exception to
// "a pull request that does not conflict is not checked against main" (#1932).
//
// A sub PR that loosens the forbidden dependencies of `.ael/` (AEL, #1200, #1202), or may (#2057), waits the same way,
// whatever its parent's bump:*: a bump:patch parent's too. Only that sub PR waits; the others of the same parent go on.

import { approvalNeeded, loosensAel, type ChangedPaths, type EpicParent } from "../lib/epic-approval.ts";

export const EPIC_REPO = "4rtofl/Gasho.Epic";

/** The label that holds a pull request back (#1449): a sub PR here, an Epic pull request in scripts/epic/ (#180). */
export const HOLD_LABEL = "hold";
const HOLD_WHY = `\`${HOLD_LABEL}\` のラベルがある`;

export interface PullRequest {
  number: number;
  state: string;
  draft: boolean;
  /** owner/name of the head's repository; null when the fork is gone. */
  headRepo: string | null;
  baseRepo: string;
  baseRef: string;
  defaultBranch: string;
  /** The head branch. */
  headRef: string;
  headSha: string;
  nodeId: string;
  /** Login of whoever turned auto-merge on, if it is on. */
  autoMergeBy?: string;
  autoMerge: boolean;
  /** Whether it has HOLD_LABEL. */
  hold: boolean;
}

export interface ClosingIssue {
  /** owner/name */
  repo: string;
  number: number;
  /** owner/name of the parent's repository; null when the issue has no parent. */
  parentRepo: string | null;
  parentNumber?: number;
  /** The parent's labels, for a parent in Gasho.Epic: whether its Epic waits for an approval (#896). */
  parent?: EpicParent;
}

/** The files a pull request changes, by path (both sides of a rename); complete is false when there were too many to read them all. */
export type ChangedFiles = ChangedPaths;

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
 * Whether the pull request gets auto-merge: open, without `hold` (#1449), not a draft, from a branch of the same repository into the default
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
  if (pr.hold) return { ok: false, why: HOLD_WHY };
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
 * something else, say), turns off the auto-merge the bot itself turned on. Auto-merge a person turned on stays theirs,
 * but for `hold` (#1449): that turns it off whoever turned it on, and whatever else is said of the pull request.
 */
export function step(pr: PullRequest, verdict: Eligibility, isBot: (login: string | undefined) => boolean): Step {
  if (pr.hold && pr.autoMerge && pr.state === "open") return { kind: "disable", why: HOLD_WHY };
  if (verdict.ok) return pr.autoMerge ? { kind: "leave", why: `自動マージは、もう有効（${pr.autoMergeBy ?? "だれか"}）` } : { kind: "enable" };
  if (pr.autoMerge && isBot(pr.autoMergeBy)) return { kind: "disable", why: verdict.why };
  return { kind: "leave", why: `対象外：${verdict.why}` };
}

/** Whether GitHub refused auto-merge because the pull request can be merged already (the required checks passed). */
export const mergeableNow = (error: unknown) => /\b(clean|unstable|has_hooks) status\b/i.test(String(error));

// ---- The age of the checks (#2239, #2241) ----

/** Required checks that began this many hours ago or more are not merged on once main has moved. */
export const RECHECK_HOURS = 6;

/** A check on the head, and when GitHub began it (ISO). */
export interface CheckAt {
  name: string;
  at: string;
}

/**
 * Whether the required checks (but `epic-approved`) on a head are too old to merge on: the oldest of them, by the newest
 * run of each, began RECHECK_HOURS ago or more, and main moved since (mainAt). Undefined when they are not, or when none
 * is there: GitHub waits for those. A time that cannot be read counts as old.
 */
export function oldChecks(required: readonly string[], checks: readonly CheckAt[], mainAt: string, now: number): { at: string } | undefined {
  const newest = new Map<string, string>();
  for (const { name, at } of checks) {
    if (name === EPIC_APPROVED || !required.includes(name)) continue;
    const had = newest.get(name);
    if (had === undefined || Date.parse(at) > Date.parse(had)) newest.set(name, at);
  }
  const [oldest] = [...newest.values()].sort((a, b) => Date.parse(a) - Date.parse(b));
  if (oldest === undefined) return undefined;
  const began = Date.parse(oldest);
  return now - began < RECHECK_HOURS * 3_600_000 || Date.parse(mainAt) < began ? undefined : { at: oldest };
}

// ---- The status `epic-approved` (#896) ----

/** The commit status that keeps a sub PR out of main until its Epic pull request is approved. */
export const EPIC_APPROVED = "epic-approved";
/** The description of the success the bot puts at once on a pull request that waits for nothing. */
export const FREE_DESCRIPTION = "Epic の PR の承認は要らない";

/** The Epic pull request of a parent, once the Epic bot opened it. */
export interface EpicPull {
  parent: number;
  number?: number;
  url?: string;
}

const epicName = (p: EpicPull) => (p.number ? `#${p.number}` : `epic/${p.parent}`);

/** The description of the pending status of a sub PR that waits (140 characters at most, GitHub's limit). */
export const waitDescription = (pulls: EpicPull[]) => clip(`Epic の PR ${pulls.map(epicName).join("・")} の承認を待つ`);
/** The description of the success the Epic bot puts on a sub PR once its Epic pull request is approved. */
export const approvedDescription = (pull: EpicPull) => clip(`Epic の PR ${epicName(pull)} が承認された`);
const clip = (s: string) => (s.length > 140 ? `${s.slice(0, 139)}…` : s);

/**
 * What the pull request's `epic-approved` is to say:
 * - none: Gasho.Epic's own pull requests (its main holds nothing that is released but the gitlinks, #866) and closed ones
 * - free: no closing issue is a sub-issue of a parent in Gasho.Epic whose Epic waits for an approval
 * - wait: the parents (in Gasho.Epic) of the closing issues whose Epic waits for one; every one of them when the pull
 *   request loosens `.ael/`, or may (files, #1202, #2057)
 *
 * The base branch does not count: a sub PR stacked on another one's branch (#894) gets the status too, so that it holds
 * already when GitHub moves its base to main.
 */
export type Gate = { kind: "none"; why: string } | { kind: "free" } | { kind: "wait"; parents: number[] };

export function gateOf(pr: PullRequest, closing: ClosingIssue[], files?: ChangedFiles): Gate {
  if (pr.baseRepo === EPIC_REPO) return { kind: "none", why: "Gasho.Epic の PR には付けない" };
  if (pr.state !== "open") return { kind: "none", why: "閉じている" };
  const ael = loosensAel(files);
  const parents = closing.filter((i) => i.parentRepo === EPIC_REPO && i.parentNumber !== undefined && (ael || !i.parent || approvalNeeded(i.parent)));
  if (parents.length === 0) return { kind: "free" };
  return { kind: "wait", parents: [...new Set(parents.map((i) => i.parentNumber!))].sort((a, b) => a - b) };
}

/** The `epic-approved` the head has now, if any. */
export interface Status {
  state: string;
  description: string | null;
}

/** What the bot writes (if anything) and what the status then is: success, pending, or none for no status at all. */
export interface StatusStep {
  write?: { state: "success" | "pending"; description: string };
  state: "success" | "pending" | "none";
}

/**
 * The bot's own success (FREE_DESCRIPTION) on a sub PR that now waits (its parent got bump:minor, say) goes back to
 * pending. Any other success on a sub PR that waits is the Epic bot's (approveSubPr) and stays.
 */
export function statusStep(gate: Gate, now: Status | undefined, pulls: EpicPull[] = []): StatusStep {
  if (gate.kind === "none") return { state: "none" };
  if (gate.kind === "free") return now?.state === "success" ? { state: "success" } : { write: { state: "success", description: FREE_DESCRIPTION }, state: "success" };
  if (now?.state === "success" && now.description !== FREE_DESCRIPTION) return { state: "success" };
  const description = waitDescription(pulls.length ? pulls : gate.parents.map((parent) => ({ parent })));
  if (now?.state === "pending" && now.description === description) return { state: "pending" };
  return { write: { state: "pending", description }, state: "pending" };
}

/**
 * Holds a pull request that qualifies until its `epic-approved` is success: while it waits for its Epic pull request's
 * approval, auto-merge stays off (and the bot takes off what it turned on).
 */
export function held(verdict: Eligibility, state: StatusStep["state"], pulls: EpicPull[]): Eligibility {
  if (!verdict.ok || state !== "pending") return verdict;
  return { ok: false, why: `\`${EPIC_APPROVED}\` が pending：${waitDescription(pulls)}` };
}
