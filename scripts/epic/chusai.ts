// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// When Chusai (4rtofl/Chusai) works on the sub PRs of a parent that waits for an approval (4rtofl/Gasho.Epic#1938): not
// before the approval, and then on those that conflict with main.
//
// - While the approval does not count for what the sub PRs hold (stands), the bot keeps the label chusai:skip on each of
//   them, which Chusai leaves alone. It goes by the approval, not by `epic-approved`: that goes back to pending also when
//   one sub PR's checks run again, and a label put back then would drop the runs of Chusai that wait for the others.
// - Once the approval counts, the bot takes off the labels it put. A person's stays: the bot tells them apart by who
//   labeled the pull request last (premerge.ts parseHeads, HeadState.skip), which a person cannot make up, and which needs
//   no second label in every repository.
// - Then it starts CHUSAI_WORKFLOW for each sub PR on main that conflicts (callStep), once an approval: later conflicts,
//   and those of a sub PR that was stacked, are for the repository's own chusai.yml, which the label no longer stops.
//   GitHub works out whether a pull request conflicts after it is asked; until it has, the next run looks again.
//
// What it did stays in a hidden line of the Epic pull request's body (ChusaiState). No GitHub here: main.ts does the
// reading and writing. Tested in chusai.test.ts.

import type { HeadState, OpenPull } from "./premerge.ts";

/** The workflow of Gasho.Epic that calls Chusai on one pull request. Apart from epic.yml, which would not load if it no longer fitted Chusai's. */
export const CHUSAI_WORKFLOW = "chusai-approved.yml";

interface Ref {
  repo: string;
  number: number;
}
/** A sub PR the approval counts for, at the head it had then. */
export interface Released extends Ref {
  head: string;
  /** Looked at for a conflict since the approval, and Chusai called if there was one. */
  looked?: boolean;
}
export interface ChusaiState {
  /** The sub PRs with the bot's chusai:skip on, to take it off also when the parent stops waiting for an approval. */
  skip: Ref[];
  /** The sub PRs the approval counts for, none when it does not. */
  released: Released[];
}

export const same = (a: Ref, b: Ref) => a.repo === b.repo && a.number === b.number;

/**
 * Whether the approval counts for what the sub PRs hold: approved, or approved before (was) with nothing but the readiness
 * of a sub PR (its checks, say) missing since. The diffs are not read while one is not ready, so a sub PR with another
 * head, or a new one, ends it until all are ready.
 */
export function stands(o: { approved: boolean; ready: boolean; hold: boolean; draft: boolean; changes: boolean; pulls: OpenPull[]; was: Released[] }): boolean {
  if (o.approved) return true;
  if (o.ready || o.hold || o.draft || o.changes || o.was.length === 0) return false;
  return o.pulls.every((p) => o.was.some((w) => same(w, p) && w.head === p.head));
}

/** What to do with chusai:skip on each sub PR: on those that wait and have none, the bot's off those that do not. */
export function skipSteps(pulls: OpenPull[], heads: Map<string, HeadState>, waits: (p: OpenPull) => boolean): { p: OpenPull; to: "on" | "off" }[] {
  return pulls.flatMap((p): { p: OpenPull; to: "on" | "off" }[] => {
    const h = heads.get(`${p.repo}#${p.number}`);
    if (!h) return []; // moved since it was read: the next run
    if (waits(p)) return h.skip ? [] : [{ p, to: "on" }];
    return h.skip === "bot" ? [{ p, to: "off" }] : [];
  });
}

/**
 * Whether to call Chusai on a sub PR the approval counts for: call; done, nothing to do until the next approval; or
 * later, look again the next run. main: its repository's default branch. was: what the bot did since the approval.
 */
export function callStep(p: OpenPull, h: HeadState | undefined, main: string, was?: Released): "call" | "done" | "later" {
  if (was?.looked || p.base !== main || h?.chusai) return "done";
  if (!h || h.skip || p.draft) return "later";
  if (h.mergeable === "CONFLICTING") return "call";
  return h.mergeable === "MERGEABLE" ? "done" : "later";
}

const STATE = "gasho-epic-chusai";

/** The hidden line, or undefined when there is nothing to keep. */
export function chusaiComment(s: ChusaiState): string | undefined {
  if (s.skip.length === 0 && s.released.length === 0) return undefined;
  const ref = ({ repo, number }: Ref) => ({ repo, number });
  return `<!-- ${STATE} ${JSON.stringify({ skip: s.skip.map(ref), released: s.released.map((r) => ({ ...ref(r), head: r.head, ...(r.looked ? { looked: true } : {}) })) })} -->`;
}

/** The line as the bot last wrote it in the body; nothing when there is none or it cannot be read. */
export function parseChusaiState(body: string | null | undefined): ChusaiState {
  const isRef = (r: any): r is Ref => typeof r?.repo === "string" && Number.isInteger(r?.number);
  try {
    const s = JSON.parse(new RegExp(`<!-- ${STATE} (\\{.*?\\}) -->`).exec(body ?? "")?.[1] ?? "{}");
    return {
      skip: (Array.isArray(s.skip) ? s.skip : []).filter(isRef),
      released: (Array.isArray(s.released) ? s.released : []).filter((r: any) => isRef(r) && typeof (r as Released).head === "string"),
    };
  } catch {
    return { skip: [], released: [] };
  }
}
