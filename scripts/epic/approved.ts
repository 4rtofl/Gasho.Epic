// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// When an Epic pull request that waits for an approval got it (#1049), for the staging stage to read: it tells Discord
// of one that is still open an hour later (scripts/staging/discord.ts stalledPlan). No GitHub here: main.ts writes it.
//
// - The bot keeps a hidden line in the body (APPROVED_STATE) while the pull request of a parent that waits for an
//   approval (scripts/lib/epic-approval.ts approvalNeeded, premerge.ts) is approved with what it holds now: the approval
//   gates and the screenshots pass, it is out of draft, and has no `hold` (a person held it: no one is told). The line
//   holds the key of the content (content.ts), when the bot first saw it approved with that key, and the description of
//   `epic-acceptance` the run made (why it has not merged yet).
// - The time stays while the key does: the bot building the pull request again on a newer main, or the sub PRs going
//   into main, keep it. Not approved any more (the content changed, a request for changes, `hold`), the line goes, and
//   with it the clock.

const APPROVED_STATE = "gasho-epic-approved";

export interface ApprovedState {
  /** The key of what the pull request holds (content.ts), approved. */
  key: string;
  /** When the bot first saw it approved with this key (ISO, to the second). */
  at: string;
  /** The description of `epic-acceptance` this run made. */
  why: string;
}

const escape = (s: string) => s.replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

export function approvedComment(s: ApprovedState): string {
  return `<!-- ${APPROVED_STATE} ${escape(JSON.stringify({ key: s.key, at: s.at, why: s.why }))} -->`;
}

/** The line as the bot last wrote it in the body; undefined when there is none or it cannot be read. */
export function parseApprovedState(body: string | null | undefined): ApprovedState | undefined {
  const m = new RegExp(`<!-- ${APPROVED_STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]);
    if (typeof s?.key !== "string" || typeof s?.at !== "string" || Number.isNaN(Date.parse(s.at)) || typeof s?.why !== "string") return undefined;
    return { key: s.key, at: s.at, why: s.why };
  } catch {
    return undefined;
  }
}

/** The time, to the second. */
const isoSecond = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * What the body keeps from now on: nothing while not approved; approved, the time before when the key is the same, or
 * now; and the description now.
 */
export function approvedStateOf(prev: ApprovedState | undefined, approved: boolean, key: string, why: string, now: number): ApprovedState | undefined {
  if (!approved) return undefined;
  return { key, at: prev && prev.key === key ? prev.at : isoSecond(now), why };
}
