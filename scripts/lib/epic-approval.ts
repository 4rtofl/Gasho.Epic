// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Whether an Epic's pull request waits for an approval (4rtofl/Gasho.Epic#894), in one place for the Epic bot
// (scripts/epic/, which re-exports these) and the sub PR auto-merge (scripts/sub-pr/, #896), which keeps the sub PRs of
// such an Epic out of main until its Epic pull request is approved (the status `epic-approved`). It is here, under
// scripts/lib/, and imports nothing from scripts/epic/: a pull request that changes scripts/lib/ is merged by a person
// (#866), so the rule that holds the sub PRs back does not change with no one looking. Tested in epic-approval.test.ts.
//
// - The parent's bump:* alone decides (#1741): bump:minor and bump:major wait for a code owner's approval, and bump:patch
//   does not. A parent with no bump:* waits too
// - A sub PR that loosens the forbidden dependencies of `.ael/` (AEL, #1200, #1202), or may (#2057), waits for its Epic
//   pull request's approval whatever the parent's bump:*: the sub PR bot holds it (scripts/sub-pr/plan.ts gateOf), and the
//   Epic bot handles a bump:patch parent with such an open sub PR as one that waits (scripts/epic/main.ts). loosensAel says
//   which sub PR does, for both, by what ael.ts judged of the change. Any other change of `.ael/` goes by the bump:*

import type { AelVerdict } from "./ael.ts";

/** The largest bump of the labels: major over minor over patch. */
export function bumpOf(labels: string[]): "major" | "minor" | "patch" | undefined {
  return (["major", "minor", "patch"] as const).find((b) => labels.includes(`bump:${b}`));
}

/** Whether the bump:* waits for a code owner's approval: all but bump:patch, no bump:* too. */
export const needsApproval = (bump: string | undefined) => bump !== "patch";

export interface EpicParent {
  /** The parent issue's labels. */
  labels: string[];
}

/** Whether the Epic pull request of the parent waits for a code owner's approval. */
export const approvalNeeded = (p: EpicParent) => needsApproval(bumpOf(p.labels));

/**
 * The folder AEL (Agentic Engineering Language, #1200) keeps a repository's intent, design and decisions in, at the root
 * of the repository. A person accepts what loosens it, on the Epic pull request (#1202, #2057), never the machine.
 */
export const AEL_DIR = ".ael/";

/** Whether a path of a repository is under `.ael/`. */
export const inAel = (path: string) => path.startsWith(AEL_DIR);

/** The files a pull request changes, by path (both sides of a rename), and whether all of them were read. */
export interface ChangedPaths {
  paths: string[];
  complete: boolean;
  /** What ael.ts judged of the change of `.ael/`, when it changes something there. */
  ael?: AelVerdict;
}

/** At most this many files of a pull request are read to see whether it loosens `.ael/`; past that, it is taken to. */
export const AEL_MAX_FILES = 1000;

/**
 * Whether a sub PR loosens the forbidden dependencies of `.ael/`, or may (#1202, #2057): it changes a file there and was
 * not judged to keep them, or not all of its files were read. None read at all (Gasho.Epic's own pull requests, closed
 * ones) is no.
 */
export const loosensAel = (files: ChangedPaths | undefined) => !!files && (!files.complete || (files.paths.some(inAel) && files.ael?.kept !== true));
