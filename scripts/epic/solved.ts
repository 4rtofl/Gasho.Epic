// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The approval of an Epic pull request after Chusai solved a conflict in its sub PRs (4rtofl/Gasho.Epic#1932, #1939).
// Solving one changes the sub PR's diff, and with it the key of the content (content.ts), so the approval would count no
// more. It still counts when nobody but Chusai (and the sub PR bot, below) pushed to that sub PR since:
//
// - When an approval counts by the content's own key, the bot keeps the key in the body (a hidden comment,
//   HEADS_STATE) with the head and the branch of each sub PR then (approvedHeadsOf). They stay until an approval of
//   another content counts, so that everything pushed since the approval is looked at, not only the last push.
// - Later, with another key, the bot reads the pushes to the branch of every sub PR whose diff changed (GitHub's list of
//   the repository's activity) and follows them back from the head now to the head kept (countedPushes). All of them
//   Chusai's: an approval of the key kept counts too. What cannot be followed (another one's push, a force push, a list
//   that cannot be read or does not reach the head kept) does not count, and 4rna-y is asked again, as before.
// - The sub PR bot's pushes count as Chusai's do (#2241): it takes main into an approved sub PR whose checks are old, right
//   before the merge (scripts/sub-pr), and pushes nothing else to a sub PR's branch. That leaves the diff as it was, but for
//   Chusai solving a conflict after it, and for a file GitHub gives no patch of, whose key main may change (diffKey).
// - Who pushed is the `actor` GitHub recorded, never the commit's author or committer, which anyone can write.
//
// Nobody reads what Chusai made of it before it goes into main, so the bot lists those sub PRs and the commits in one
// comment on the Epic pull request (solvedComment). No GitHub here: main.ts does the reading and writing.

import { APP_SLUG } from "../sub-pr/run.ts";
import { OWNER } from "./plan.ts";

/** Chusai's App (4rtofl/Chusai), as GraphQL names it. */
const CHUSAI_APP = "chusai-bot";
/** The same as REST names it, among who pushed: a person's login cannot have brackets. */
export const CHUSAI_LOGIN = `${CHUSAI_APP}[bot]`;
/** The sub PR bot (the Gasho Triage App, scripts/sub-pr), among who pushed: only the App's own login, as for Chusai. */
export const TRIAGE_LOGIN = `${APP_SLUG}[bot]`;
/** Whether a login is Chusai's, from GraphQL or REST. */
export const isChusai = (login: string) => login === CHUSAI_APP || login === CHUSAI_LOGIN;

/** A change to a branch, as GitHub lists it (GET /repos/<owner>/<repo>/activity), newest first. */
export interface Activity {
  before: string;
  after: string;
  /** push, force_push, branch_creation, branch_deletion, pr_merge or merge_queue_merge. */
  activity_type: string;
  actor: { login: string } | null;
}

/** The commits Chusai and the sub PR bot pushed, oldest first (merges: those of the bot, when any), or why they do not count. */
export type Pushes = { commits: string[]; merges?: string[] } | { why: string };

/**
 * The pushes that took a branch from one commit to another (list: of that branch, newest first), when every one of them
 * is Chusai's or the sub PR bot's. What came after `to` is left out: the branch goes once its pull request is on main.
 */
export function countedPushes(list: readonly Activity[], from: string, to: string): Pushes {
  if (from === to) return { why: "push が無いのに差分が変わった" };
  const commits: string[] = [];
  const merges: string[] = [];
  let at = to;
  const start = list.findIndex((a) => a.after === to);
  for (const a of start < 0 ? [] : list.slice(start)) {
    if (a.after !== at) break;
    const bot = a.actor?.login === TRIAGE_LOGIN;
    if (a.activity_type !== "push" || (!bot && a.actor?.login !== CHUSAI_LOGIN)) return { why: `${at.slice(0, 7)} は ${a.actor?.login ?? "だれか"} の ${a.activity_type}` };
    commits.unshift(a.after);
    if (bot) merges.unshift(a.after);
    if (a.before === from) return { commits, ...(merges.length > 0 ? { merges } : {}) };
    at = a.before;
  }
  return { why: `push の一覧で ${at.slice(0, 7)} より前をたどれない` };
}

/** A sub PR when the approval was counted. */
export interface ApprovedHead {
  repo: string;
  number: number;
  /** Its branch; empty when it was on main already. */
  ref: string;
  head: string;
  /** The key of its diff (content.ts diffKey). */
  key: string;
  /** Chusai and the sub PR bot alone took it from head to here since, by these commits (Pushes): read once for each head. */
  solved?: { head: string; commits: string[]; merges?: string[] };
}

export interface ApprovedHeads {
  /** The key of the content approved (content.ts contentKeyOf). */
  key: string;
  pulls: ApprovedHead[];
}

/** A sub PR now: its head (the one it went into main at, once merged) and the key of its diff. */
export interface HeadNow {
  repo: string;
  number: number;
  head: string;
  key: string;
}

const same = (a: { repo: string; number: number }, b: { repo: string; number: number }) => a.repo === b.repo && a.number === b.number;

const HEADS_STATE = "gasho-epic-approved-heads";

export function approvedHeadsComment(s: ApprovedHeads): string {
  return `<!-- ${HEADS_STATE} ${JSON.stringify(s).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

/** The heads as the bot last wrote them in the body; undefined when there are none or a part cannot be read. */
export function parseApprovedHeads(body: string | null | undefined): ApprovedHeads | undefined {
  const m = new RegExp(`<!-- ${HEADS_STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  const text = (v: unknown) => typeof v === "string";
  const texts = (v: unknown) => Array.isArray(v) && v.every(text);
  const solved = (v: any) => v === undefined || (text(v?.head) && texts(v?.commits) && (v.merges === undefined || texts(v.merges)));
  try {
    const s = JSON.parse(m[1]);
    if (!text(s?.key) || !Array.isArray(s?.pulls)) return undefined;
    const whole = (s.pulls as any[]).every((p) => text(p?.repo) && Number.isInteger(p?.number) && text(p?.ref) && text(p?.head) && text(p?.key) && solved(p?.solved));
    return whole ? { key: s.key, pulls: s.pulls } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The heads kept, with what Chusai solved since, when an approval of their content counts for the sub PRs as they are
 * now: the same sub PRs, and Chusai and the sub PR bot alone pushed to each whose diff changed (read: the pushes from the head kept to the
 * head now). Undefined when it does not count.
 */
export async function solvedOf(kept: ApprovedHeads, now: readonly HeadNow[], read: (p: ApprovedHead, to: string) => Promise<Pushes>): Promise<ApprovedHeads | undefined> {
  if (kept.pulls.length !== now.length) return undefined;
  const pulls: ApprovedHead[] = [];
  for (const p of kept.pulls) {
    const n = now.find((n) => same(n, p));
    if (!n) return undefined;
    if (n.key === p.key || p.solved?.head === n.head) {
      pulls.push(p);
      continue;
    }
    const got = await read(p, n.head);
    if (!("commits" in got)) return undefined;
    pulls.push({ ...p, solved: { head: n.head, ...got } });
  }
  return { key: kept.key, pulls };
}

/** The first line of the bot's comment on what Chusai solved. */
export const SOLVED_MARKER = "<!-- gasho-epic-chusai -->";

/** The comment that lists the sub PRs whose diff changed since the approval, and the commits that did it; undefined when there is none. */
export function solvedComment(s: ApprovedHeads): string | undefined {
  const lines = s.pulls.flatMap((p) => {
    if (!p.solved) return [];
    const link = (sha: string) => `[\`${sha.slice(0, 7)}\`](https://github.com/${OWNER}/${p.repo}/commit/${sha})`;
    const { commits, merges = [] } = p.solved;
    return [`- ${OWNER}/${p.repo}#${p.number}：${commits.map((c) => `${link(c)}${merges.includes(c) ? "（bot が main を取り込んだ）" : ""}`).join("・")}（Approve のときの先頭は ${link(p.head)}）`];
  });
  if (lines.length === 0) return undefined;
  return [
    SOLVED_MARKER,
    s.pulls.some((p) => p.solved?.merges)
      ? "Approve のあとに、次の sub PR の差分が変わりました。sub PR に push したのは、衝突を解く Chusai と、CI をやり直すために main を取り込む bot だけなので、前の Approve を数えています。Approve した差分との違いは、次のコミットで確かめられます。"
      : "Approve のあとに、Chusai が次の sub PR の衝突を解き、差分が変わりました。sub PR に push したのは Chusai だけなので、前の Approve を数えています。Approve した差分との違いは、解いたコミットで確かめられます。",
    "",
    ...lines,
  ].join("\n");
}
