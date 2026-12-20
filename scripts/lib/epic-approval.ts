// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Whether an Epic's pull request waits for an approval (4rtofl/Gasho.Epic#894), in one place for the Epic bot
// (scripts/epic/, which re-exports these) and the sub PR auto-merge (scripts/sub-pr/, #896), which keeps the sub PRs of
// such an Epic out of main until its Epic pull request is approved (the status `epic-approved`). It is here, under
// scripts/lib/, and imports nothing from scripts/epic/: a pull request that changes scripts/lib/ is merged by a person
// (#866), so the rule that holds the sub PRs back does not change with no one looking. Tested in epic-approval.test.ts.
//
// - A `ui-ux` parent (#610, #619) waits for the approvals of the people of the organization (review:ui-ux), whatever its
//   bump:*, unless its sub-issues are all in repositories left out of it (PAIR_EXEMPTIONS: Gasho.GPUI for now, #677,
//   and Gasho.Installer and Gasho.Senju for good, #1065, #1112): then it goes by its bump:*, as one without `ui-ux` does
// - Otherwise bump:minor and bump:major wait for a code owner's approval (or the automatic review's, review:auto), and
//   bump:patch does not. A parent with no bump:* waits too

/** The label of a parent that changes the UI/UX (#610). */
export const UI_UX_LABEL = "ui-ux";

export const isUiUx = (parentLabels: string[]) => parentLabels.includes(UI_UX_LABEL);

/** A repository left out of the approvals of the `ui-ux` review, and why (for the pull request's body, pairExemptNote). */
export interface PairExemption {
  repo: string;
  /** For now, until the reviewers can try it out (Gasho.GPUI, #677), or for good (Gasho.Installer, #1065; Gasho.Senju, #1112). */
  temporary: boolean;
  /** The issue that left it out. */
  issue: number;
}

/**
 * The repositories left out of the approvals of the `ui-ux` review: the staging stage (#614) does not show their
 * changes, so the reviewers have nowhere to try them out. To go back to them for a repository, delete its line: nothing
 * else in the code changes with it.
 */
export const PAIR_EXEMPTIONS: readonly PairExemption[] = [
  // For now (#677): GPUI's app is not on the staging stage yet.
  { repo: "Gasho.GPUI", temporary: true, issue: 677 },
  // For good (#1065): an installer's screens run on the machine it installs on, never in the stage's browser.
  { repo: "Gasho.Installer", temporary: false, issue: 1065 },
  // For good (#1112): Senju's screens (the tray, the menu bar) run on the machine it is installed on, never on the stage.
  { repo: "Gasho.Senju", temporary: false, issue: 1112 },
];

/** The names of PAIR_EXEMPTIONS. */
export const PAIR_EXEMPT_REPOS: readonly string[] = PAIR_EXEMPTIONS.map((e) => e.repo);

/**
 * Whether a `ui-ux` parent is left out of the approvals: every sub-issue is in an exempt repository. Every one counts,
 * open or closed, as not planned too. Not when it has none, or when fewer were read than the parent has (total).
 */
export function isPairExempt(subRepos: string[], total: number, exempt: readonly string[] = PAIR_EXEMPT_REPOS): boolean {
  return subRepos.length > 0 && subRepos.length === total && subRepos.every((r) => exempt.includes(r));
}

/** The largest bump of the labels: major over minor over patch. */
export function bumpOf(labels: string[]): "major" | "minor" | "patch" | undefined {
  return (["major", "minor", "patch"] as const).find((b) => labels.includes(`bump:${b}`));
}

/** Whether the bump:* waits for a code owner's approval: all but bump:patch, no bump:* too. */
export const needsApproval = (bump: string | undefined) => bump !== "patch";

export interface EpicParent {
  /** The parent issue's labels. */
  labels: string[];
  /** The repository (name, without the owner) of every sub-issue that was read, open or closed. */
  subRepos: string[];
  /** How many sub-issues the parent has; more than subRepos.length when not all were read. */
  total: number;
}

/** Whether a `ui-ux` parent waits for the approvals of the people of the organization (review:ui-ux). */
export const needsPair = (p: EpicParent) => isUiUx(p.labels) && !isPairExempt(p.subRepos, p.total);

/** Whether the Epic pull request of the parent waits for an approval, of whatever kind. */
export const approvalNeeded = (p: EpicParent) => needsPair(p) || needsApproval(bumpOf(p.labels));
