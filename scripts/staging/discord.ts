// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The message to Discord when a `review:ui-ux` Epic pull request goes up on the stage (#706), with no GitHub or
// Discord in it: main.ts reads, writes the comment and posts.
//
// - When: the pull request has `review:ui-ux` (or its former name `review:two-approvals`, #711), and the bot's comment with the link (#664) does not carry the
//   mark that it was told (DISCORD_MARK). Going up again keeps the mark, so a new commit tells no one. Going down
//   rewrites the comment without it, so the next time up tells again. A comment with the link from before #706 has no
//   mark: the next time up tells once.
// - Who: the reviewers asked now (users, not teams) who have not approved the head commit. The ones in
//   STAGING_DISCORD_MENTIONS are mentioned; the rest are written by their GitHub name.
// - Only those mentioned are notified (allowed_mentions), whatever the title says.
//
// Asked again (#740): a request for changes that stands, then the fix. See rereviewPlan.
//
// Reminded (#875): a reviewer who is still asked, has not approved the head commit, and has sent no review since Discord
// last told them, a day (REMIND_AFTER) after that. See remindPlan.

import { isBot, PAIR_LABEL, hasPairLabel } from "../epic/pair.ts";
import { botComment, DISCORD_MARK, discordMarkOf, type Comment } from "./plan.ts";

export { DISCORD_MARK, PAIR_LABEL };
/** Discord refuses a message longer than this. */
export const DISCORD_LIMIT = 2000;

export const discordTold = (c: Comment | undefined) => discordMarkOf(c).told;

export interface DiscordPlan {
  /** Tell Discord now. */
  due: boolean;
  /** The bot's comment already says Discord was told while up: keep the mark. */
  told: boolean;
  /** The requests for changes (review ids) Discord was asked again of, as the mark says (#740): keep them. */
  rereviewed: number[];
  /** When Discord last told each reviewer, as the mark says (#875): keep them. */
  toldAt: Record<string, string>;
}

/** Whether going up now tells Discord: a `review:ui-ux` pull request, not told while it has been up. */
export function discordPlan(comments: Comment[], labels: string[]): DiscordPlan {
  const { told, rereviewed, toldAt } = discordMarkOf(botComment(comments));
  return { due: hasPairLabel(labels) && !told, told, rereviewed, toldAt };
}

/**
 * GitHub login (any case) → Discord user ID, from `name=id` pairs split by commas, spaces or new lines. A pair with no
 * name or an ID that is not all digits is left out, and only its place (1, 2, …) goes in `invalid`: a pair written wrong
 * may hold an ID anywhere in it, and the log is public.
 */
export function parseMentions(text: string | undefined): { ids: Map<string, string>; invalid: number[] } {
  const ids = new Map<string, string>();
  const invalid: number[] = [];
  (text ?? "").split(/[\s,]+/).filter(Boolean).forEach((pair, i) => {
    const at = pair.indexOf("=");
    const name = (at < 0 ? pair : pair.slice(0, at)).replace(/^@/, "").toLowerCase();
    const id = at < 0 ? "" : pair.slice(at + 1);
    if (name && /^\d+$/.test(id)) ids.set(name, id);
    else invalid.push(i + 1);
  });
  return { ids, invalid };
}

/** Every run of 5 digits or more in the mentions, to mask in the log before anything else: written wrong or not. */
export const digitRuns = (text: string | undefined) => [...new Set((text ?? "").match(/\d{5,}/g) ?? [])];

export interface Review {
  user: string;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING */
  state: string;
  commit: string;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The reviewers asked now who have not approved the head commit (their latest review that is not a comment). */
export function reviewersToTell(requested: string[], reviews: Review[], head: string): string[] {
  const latest = new Map<string, Review>();
  for (const r of reviews) if (r.user && r.state !== "COMMENTED" && r.state !== "PENDING") latest.set(r.user.toLowerCase(), r);
  const approved = (u: string) => {
    const r = latest.get(u.toLowerCase());
    return !!r && r.state === "APPROVED" && r.commit === head;
  };
  const seen = new Set<string>();
  return requested.filter((u) => {
    const k = u.toLowerCase();
    if (seen.has(k) || approved(u)) return false;
    seen.add(k);
    return true;
  });
}

// ---- Asked again once fixed (#740) ----

/** A review as GitHub lists it, for rereviewPlan. */
export interface FullReview {
  id: number;
  user: string;
  userType: string;
  /** author_association: OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, … */
  association: string;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING */
  state: string;
  submittedAt: string | null;
}

/** A sub-issue of the parent, any repository's. */
export interface SubIssue {
  /** Gasho.Web#229 */
  name: string;
  url: string;
  state: string;
  closedAt: string | null;
}

/**
 * Whether a reviewer is one of the people of the organization, as far as staging.yml's token (the Gasho Triage App's,
 * #965, or GITHUB_TOKEN) can tell. It cannot read the private members (orgs/…/members), and a private member's review
 * shows author_association NONE (#648). So: not a bot,
 * and one of: author_association OWNER, MEMBER or COLLABORATOR; asked for a review now (only those with write access
 * and the Epic bot ask, and the bot asks only the people of the organization, again with every new commit); in
 * STAGING_DISCORD_MENTIONS (which the maintainers keep).
 */
export function trustedReviewer(r: Pick<FullReview, "user" | "userType" | "association">, requested: string[], mentions: Map<string, string>): boolean {
  if (!r.user || isBot(r.user, r.userType)) return false;
  if (["OWNER", "MEMBER", "COLLABORATOR"].includes(r.association)) return true;
  return requested.some((u) => same(u, r.user)) || mentions.has(r.user.toLowerCase());
}

export interface RereviewPlan {
  /** The requests for changes to ask again of now: each one once. */
  due: FullReview[];
  /** The sub-issues closed after them: the fix. */
  fixes: SubIssue[];
  /** What the mark says from now on, once the message is out. */
  rereviewed: number[];
}

const time = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/**
 * Whom to ask again, going up (#740). A request for changes stands when it is the latest review of its person that is
 * not a comment (as pairApprovalOf counts), by one of the people (trustedReviewer). It is asked again of once (its id
 * goes in the mark) when every sub-issue of the parent is closed, one of them closed after it was sent, and the commit
 * going up was made (its committer's date) after the last of those closed: the Epic bot makes a commit from each
 * repository's main, so a commit made after then has the fix. Not "when the commit changes": it changes with no fix too.
 */
export function rereviewPlan(o: {
  reviews: FullReview[];
  trusted: (r: FullReview) => boolean;
  subIssues: SubIssue[];
  /** The committer's date of the commit going up. */
  headDate: string | null;
  /** What the mark says now. */
  rereviewed: number[];
}): RereviewPlan {
  const latest = new Map<string, FullReview>();
  for (const r of o.reviews) {
    if (!o.trusted(r) || r.state === "COMMENTED" || r.state === "PENDING") continue;
    latest.set(r.user.toLowerCase(), r);
  }
  const standing = [...latest.values()].filter((r) => r.state === "CHANGES_REQUESTED");
  const kept = o.rereviewed.filter((id) => standing.some((r) => r.id === id));
  const none: RereviewPlan = { due: [], fixes: [], rereviewed: kept };
  const allClosed = o.subIssues.length > 0 && o.subIssues.every((s) => s.state === "closed" && !Number.isNaN(time(s.closedAt)));
  const head = time(o.headDate);
  if (!allClosed || Number.isNaN(head)) return none;
  const due: FullReview[] = [];
  const fixes = new Set<SubIssue>();
  for (const r of standing) {
    if (o.rereviewed.includes(r.id)) continue;
    const sent = time(r.submittedAt);
    if (Number.isNaN(sent)) continue;
    const after = o.subIssues.filter((s) => time(s.closedAt) > sent);
    if (!after.length || !after.every((s) => head > time(s.closedAt))) continue;
    due.push(r);
    for (const s of after) fixes.add(s);
  }
  if (!due.length) return none;
  return { due, fixes: o.subIssues.filter((s) => fixes.has(s)), rereviewed: [...kept, ...due.map((r) => r.id)].sort((a, b) => a - b) };
}

// ---- Reminded a day later (#875) ----

/** How long after Discord last told a reviewer it tells them again, if they have sent no review since. */
export const REMIND_AFTER = 24 * 60 * 60 * 1000;

/** A review with its time, for remindPlan. */
export interface TimedReview extends Review {
  submittedAt: string | null;
}

export interface RemindPlan {
  /** The reviewers to remind now (as GitHub names them). */
  due: string[];
  /** The reviewers asked now with no time in the mark: their clocks start now, with no message. */
  start: string[];
}

/** The time, to the second, as the mark keeps it. */
export const markTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** `toldAt` with each of `names` told at `now`. */
export function stamp(toldAt: Record<string, string>, names: string[], now: number): Record<string, string> {
  const next = { ...toldAt };
  for (const n of names) next[n.toLowerCase()] = markTime(now);
  return next;
}

/**
 * Whom to remind (#875): the reviewers asked now who have not approved the head commit (reviewersToTell) and have sent
 * no review (an approval, a request for changes or a comment; not one still pending) since Discord last told them, once
 * REMIND_AFTER has gone by since then. One with no time in the mark (a comment from before #875, or asked after the
 * message) starts the clock and is not reminded yet.
 */
export function remindPlan(o: { requested: string[]; reviews: TimedReview[]; head: string; toldAt: Record<string, string>; now: number }): RemindPlan {
  const due: string[] = [];
  const start: string[] = [];
  for (const u of reviewersToTell(o.requested, o.reviews, o.head)) {
    const at = time(o.toldAt[u.toLowerCase()]);
    if (Number.isNaN(at)) {
      start.push(u);
      continue;
    }
    const reviewed = o.reviews.some((r) => same(r.user, u) && r.state !== "PENDING" && time(r.submittedAt) > at);
    if (!reviewed && o.now - at >= REMIND_AFTER) due.push(u);
  }
  return { due, start };
}

export interface DiscordMessage {
  content: string;
  allowed_mentions: { parse: []; users: string[] };
}

/** Takes the punch out of a mention in text from a person (`@everyone`, `<@…>`): it stays readable but is no mention. */
const defuse = (s: string) => s.replace(/@/g, "@​").replace(/[\r\n]+/g, " ");

/**
 * The message. With `again` (#740), it asks those who requested changes to review again, with the fix; when the first
 * message is due as well, it is the one message, and asks the others (`reviewers`, but those in `again`) on a line of
 * its own.
 */
export function discordMessage(o: {
  number: number;
  title: string;
  prUrl: string;
  stageUrl: string;
  reviewers: string[];
  ids: Map<string, string>;
  again?: { reviewers: string[]; fixes: Pick<SubIssue, "name" | "url">[] };
}): DiscordMessage {
  const { mention, users } = mentioner(o.ids);
  const lines: string[] = [];
  if (o.again) {
    const who = mention(o.again.reviewers);
    lines.push(`直しが入りました。もう一度レビューをお願いします${who.length ? `：${who.join(" ")}` : ""}`);
    const others = o.reviewers.filter((r) => !o.again?.reviewers.some((a) => same(a, r)));
    if (others.length) lines.push(`レビューをお願いします：${mention(others).join(" ")}`);
  } else {
    const who = mention(o.reviewers);
    lines.push(who.length ? `レビューをお願いします：${who.join(" ")}` : "レビューをお願いします");
  }
  const rest = [
    ...(o.again?.fixes.length ? [`直した sub-issue：${o.again.fixes.map((f) => `${f.name} <${f.url}>`).join(" ")}`] : []),
    `ステージ：<${o.stageUrl}>`,
    `PR：<${o.prUrl}>`,
  ];
  return { content: fit(lines.join("\n"), o.number, o.title, rest), allowed_mentions: { parse: [], users } };
}

/** The reminder a day later (#875): mentions those in `reviewers` only. */
export function remindMessage(o: { number: number; title: string; prUrl: string; stageUrl: string; reviewers: string[]; ids: Map<string, string> }): DiscordMessage {
  const { mention, users } = mentioner(o.ids);
  const who = mention(o.reviewers);
  const head = `まだレビューされていません。レビューをお願いします${who.length ? `：${who.join(" ")}` : ""}`;
  return { content: fit(head, o.number, o.title, [`ステージ：<${o.stageUrl}>`, `PR：<${o.prUrl}>`]), allowed_mentions: { parse: [], users } };
}

/** Writes each name as a mention when it has a Discord ID, and gathers those IDs (each once) for allowed_mentions. */
function mentioner(ids: Map<string, string>) {
  const users: string[] = [];
  const mention = (names: string[]) =>
    names.map((r) => {
      const id = ids.get(r.toLowerCase());
      if (!id) return r;
      if (!users.includes(id)) users.push(id);
      return `<@${id}>`;
    });
  return { mention, users };
}

/** The head lines, `#<number> <title>`, then the rest: the title is cut to fit Discord. */
function fit(head: string, number: number, title: string, rest: string[]): string {
  const fixed = `${head}\n#${number} \n${rest.join("\n")}`.length;
  const t = defuse(title);
  const room = Math.max(0, DISCORD_LIMIT - fixed);
  const cut = t.length <= room ? t : `${t.slice(0, Math.max(0, room - 1))}…`;
  return `${head}\n#${number} ${cut}\n${rest.join("\n")}`.slice(0, DISCORD_LIMIT);
}
