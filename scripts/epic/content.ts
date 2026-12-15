// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What an Epic pull request holds, apart from its commit (#743, #745). The bot builds the pull request again on top of
// main whenever main moves (main.ts), so the head changes even when the parent's work in it is the same: an approval of
// the earlier commit would no longer count. The key of the content is the sub PRs that are on main and the commits they
// merged as (lane.ts reviewKey): building it again on a newer main, raising the series in versions.json too, keeps it;
// a new sub PR on main changes it. The bot keeps the key of each head it puts there in the pull request's body (a hidden
// comment, CONTENT_STATE), and an approval of a commit whose key is the key now counts as one of the head (`review:ui-ux`
// in pair.ts and `review:human` in plan.ts). A commit the table does not hold (from before #745, or pushed by a person)
// counts only when it is the head. No GitHub here: main.ts does the reading and writing.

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
export function sameContent(head: string, key: string, keys: ContentKeys): (commit: string) => boolean {
  return (commit) => commit === head || keys.some((k) => k.commit === commit && k.key === key);
}
