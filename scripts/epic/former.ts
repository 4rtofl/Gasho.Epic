// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the rules before #1741 left on the open Epic pull requests, for the bot to clear the next time it looks at one.
// Until then a parent with the label `ui-ux` asked one person of the organization, chosen at random, for a review
// (`review:ui-ux`, earlier `review:two-approvals`), and bump:minor and bump:major could go to an automatic review
// (`review:auto`). Now the bump:* alone decides (scripts/lib/epic-approval.ts). Nothing here says how a pull request is
// reviewed: once no open one has any of these, this file can go. Tested in former.test.ts.

/** The labels the bot put on an Epic pull request and no longer does: it takes them off. */
export const FORMER_LABELS: readonly string[] = ["review:ui-ux", "review:two-approvals", "review:auto"];

/** Whether the parent has the label that made it wait for an approval whatever its bump:*: its sub PRs may still wait. */
export const hadUiUx = (labels: readonly string[]) => labels.includes("ui-ux");

/** The person the bot had chosen and asked, from the hidden comment it kept in the pull request's body. */
export function formerReviewer(body: string | null | undefined): string | undefined {
  const m = /<!-- gasho-epic-two-approvals (\{.*?\}) -->/.exec(body ?? "");
  if (!m) return undefined;
  try {
    const reviewer = JSON.parse(m[1])?.reviewer;
    return typeof reviewer === "string" && reviewer !== "" ? reviewer : undefined;
  } catch {
    return undefined;
  }
}
