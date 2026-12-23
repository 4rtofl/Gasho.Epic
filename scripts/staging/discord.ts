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
// - Who: the reviewers asked now (users, not teams), and the one the Epic bot chose to ask (the body's `reviewer`, #887,
//   #1049: GitHub takes back the request of one who approved, and the content may change after), who have not approved
//   what it holds now (withPairReviewer). The ones in STAGING_DISCORD_MENTIONS are mentioned; the rest are written by
//   their GitHub name.
// - Only those mentioned are notified (allowed_mentions), whatever the title says.
//
// Asked after the message (#1049): one of them with no time in the mark is told at once by the next `remind`, once. See
// remindPlan.
//
// Asked again (#740, #1049): a request for changes that stands, then the content changes and the sub PRs' checks pass.
// See rereviewPlan.
//
// Reminded (#875): a reviewer who is still asked, has not approved the head commit, and has sent no review since Discord
// last told them, a day (REMIND_AFTER) after that. See remindPlan.
//
// Stalled (#1049): an Epic pull request approved with what it holds now an hour ago (scripts/epic/approved.ts) and not
// merged. See stalledPlan.

import type { ApprovedState } from "../epic/approved.ts";
import { contentKeyOf, type ContentKeys, type DiffState } from "../epic/content.ts";
import { isBot, PAIR_LABEL, hasPairLabel, type PairState } from "../epic/pair.ts";
import { botComment, COMMENT_AUTHORS, DISCORD_MARK, discordMarkOf, type Comment, type CrSnapshot, type MarkValue } from "./plan.ts";

export { DISCORD_MARK, PAIR_LABEL };
/** Discord refuses a message longer than this. */
export const DISCORD_LIMIT = 2000;

export const discordTold = (c: Comment | undefined) => discordMarkOf(c).told;

export interface DiscordPlan extends MarkValue {
  /** Tell Discord now. */
  due: boolean;
  /** The bot's comment already says Discord was told while up: keep the mark (and what it says). */
  told: boolean;
}

/** Whether going up now tells Discord: a `review:ui-ux` pull request, not told while it has been up. */
export function discordPlan(comments: Comment[], labels: string[]): DiscordPlan {
  const { told, ...mark } = discordMarkOf(botComment(comments));
  return { due: hasPairLabel(labels) && !told, told, ...mark };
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

/** The latest review of each person that is not a comment. */
function latestOf(reviews: Review[]): Map<string, Review> {
  const latest = new Map<string, Review>();
  for (const r of reviews) if (r.user && r.state !== "COMMENTED" && r.state !== "PENDING") latest.set(r.user.toLowerCase(), r);
  return latest;
}

/**
 * Those asked now, and the one the Epic bot chose to ask (the body's `reviewer`, #887) when they are not (#1049): unless
 * they approved what it holds now (the body's state for this head names them), or their request for changes stands
 * (rereviewPlan asks them again once fixed).
 */
export function withPairReviewer(requested: string[], state: PairState | undefined, reviews: Review[], head: string): string[] {
  const r = state?.reviewer;
  if (!r || requested.some((u) => same(u, r))) return requested;
  if (state.head === head && state.by.some((u) => same(u, r))) return requested;
  if (latestOf(reviews).get(r.toLowerCase())?.state === "CHANGES_REQUESTED") return requested;
  return [...requested, r];
}

/** The reviewers asked now who have not approved the head commit (their latest review that is not a comment). */
export function reviewersToTell(requested: string[], reviews: Review[], head: string): string[] {
  const latest = latestOf(reviews);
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

// ---- Asked again once fixed (#740, #1049) ----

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
  /** The commit it was of. */
  commit: string;
}

/** A sub PR of the parent, as the Epic bot read it (scripts/epic/content.ts DiffPull): `Gasho.Web#229`. */
export interface SubPull {
  name: string;
  url: string;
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
  /** The sub PRs that changed after them (`Gasho.Web#229`): the fix. */
  fixes: string[];
  /** What the mark says from now on, once the message is out. */
  rereviewed: number[];
  /** What the requests for changes that still stand stood against, from now on, once the message is out. */
  cr: Record<string, CrSnapshot>;
  /** The same with those of `due` too: what the mark says when the message could not go out. */
  seen: Record<string, CrSnapshot>;
}

/** The name of a sub PR as the mark keeps it. */
export const subPullName = (p: { repo: string; number: number }) => `${p.repo}#${p.number}`;

/**
 * Whom to ask again (#740, #1049). A request for changes stands when it is the latest review of its person that is not
 * a comment (as pairApprovalOf counts), by one of the people (trustedReviewer). What it stood against is kept in the mark
 * the first time it is seen (`cr`): the key of its commit's content in the body's table (scripts/epic/content.ts), and
 * the sub PRs' diff keys when the bot read them for that content; when the table has its commit no more, the content
 * now. It is asked again of once (its id goes in the mark) when the Epic bot has read the sub PRs for the head
 * (`diffs`: only once their required checks pass, allReady), the key of that content is not the one it stood against,
 * and the commit up on the stage (`up`, 7 characters or more) holds it. The fix is the sub PRs whose diff changed, came
 * or went; every sub PR now when the diffs it stood against were not read.
 */
export function rereviewPlan(o: {
  reviews: FullReview[];
  trusted: (r: FullReview) => boolean;
  /** The body's table of the heads and their content's keys. */
  content: ContentKeys;
  /** The body's diffs, when they are for the head. */
  diffs: DiffState | undefined;
  /** The head, and the commit up on the stage. */
  head: string;
  up: string;
  /** What the mark says now. */
  rereviewed: number[];
  cr: Record<string, CrSnapshot>;
}): RereviewPlan {
  const latest = new Map<string, FullReview>();
  for (const r of o.reviews) {
    if (!o.trusted(r) || r.state === "COMMENTED" || r.state === "PENDING") continue;
    latest.set(r.user.toLowerCase(), r);
  }
  const standing = [...latest.values()].filter((r) => r.state === "CHANGES_REQUESTED");
  const kept = o.rereviewed.filter((id) => standing.some((r) => r.id === id));
  const diffs = o.diffs && o.diffs.head === o.head ? o.diffs : undefined;
  const nowKey = diffs ? contentKeyOf(diffs.pulls) : undefined;
  const nowPulls = diffs ? Object.fromEntries(diffs.pulls.map((p) => [subPullName(p), p.key])) : undefined;
  const keyOf = (commit: string) => o.content.find((k) => k.commit === commit)?.key;
  const upKey = o.up.length >= 7 ? (o.head.startsWith(o.up) ? nowKey : o.content.find((k) => k.commit.startsWith(o.up))?.key) : undefined;
  const cr: Record<string, CrSnapshot> = {};
  const seen: Record<string, CrSnapshot> = {};
  const due: FullReview[] = [];
  const fixes = new Set<string>();
  for (const r of standing) {
    if (o.rereviewed.includes(r.id)) continue;
    let snap = o.cr[String(r.id)];
    if (!snap) {
      const then = keyOf(r.commit);
      if (then !== undefined) snap = { key: then, ...(then === nowKey && nowPulls ? { pulls: nowPulls } : {}) };
      else if (nowKey !== undefined && nowPulls) snap = { key: nowKey, pulls: nowPulls };
      else continue;
    }
    seen[String(r.id)] = snap;
    if (nowKey === undefined || nowPulls === undefined || nowKey === snap.key || upKey !== nowKey) {
      cr[String(r.id)] = snap;
      continue;
    }
    due.push(r);
    const before = snap.pulls;
    const names = before ? [...new Set([...Object.keys(nowPulls), ...Object.keys(before)])].filter((n) => nowPulls[n] !== before[n]) : Object.keys(nowPulls);
    for (const n of names) fixes.add(n);
  }
  return {
    due,
    fixes: [...fixes].sort(),
    rereviewed: due.length ? [...kept, ...due.map((r) => r.id)].sort((a, b) => a - b) : kept,
    cr,
    seen,
  };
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
  /** The reviewers asked now with no time in the mark, to tell now (#1049): asked after the message. */
  fresh: string[];
  /** The same over a mark from before #875 (no time in it for anyone, and no `since`): their clocks start, with no message. */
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

const time = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/**
 * Whom to remind (#875): the reviewers asked now (with the Epic bot's choice, withPairReviewer) who have not approved the
 * head commit (reviewersToTell) and have sent no review (an approval, a request for changes or a comment; not one still
 * pending) since Discord last told them, once REMIND_AFTER has gone by since then. One with no time in the mark was asked
 * after the message: told now (#1049), unless the mark is from before #875 (no time for anyone, no `since`): then the
 * clock starts and they are not reminded yet.
 */
export function remindPlan(o: { requested: string[]; reviews: TimedReview[]; head: string; toldAt: Record<string, string>; since?: string; now: number }): RemindPlan {
  const due: string[] = [];
  const fresh: string[] = [];
  const start: string[] = [];
  const knows = !!o.since || Object.keys(o.toldAt).length > 0;
  for (const u of reviewersToTell(o.requested, o.reviews, o.head)) {
    const at = time(o.toldAt[u.toLowerCase()]);
    if (Number.isNaN(at)) {
      (knows ? fresh : start).push(u);
      continue;
    }
    const reviewed = o.reviews.some((r) => same(r.user, u) && r.state !== "PENDING" && time(r.submittedAt) > at);
    if (!reviewed && o.now - at >= REMIND_AFTER) due.push(u);
  }
  return { due, fresh, start };
}

export interface DiscordMessage {
  content: string;
  allowed_mentions: { parse: []; users: string[] };
}

/** Takes the punch out of a mention in text from a person (`@everyone`, `<@…>`): it stays readable but is no mention. */
export const defuse = (s: string) => s.replace(/@/g, "@​").replace(/[\r\n]+/g, " ");

/**
 * The message, one line for each kind. With `again` (#740), it asks those who requested changes to review again, with
 * the sub PRs that changed; `reviewers` (but those in `again`) are asked on a line of their own, as is the first message
 * (with no one, when nothing else is said); `remind` (#875; but those above) are told they have not reviewed yet.
 */
export function discordMessage(o: {
  number: number;
  title: string;
  prUrl: string;
  stageUrl: string;
  reviewers: string[];
  ids: Map<string, string>;
  again?: { reviewers: string[]; fixes: SubPull[] };
  remind?: string[];
}): DiscordMessage {
  const { mention, users } = mentioner(o.ids);
  const lines: string[] = [];
  const again = o.again?.reviewers ?? [];
  if (o.again) {
    const who = mention(again);
    lines.push(`直しが入りました。もう一度レビューをお願いします${who.length ? `：${who.join(" ")}` : ""}`);
  }
  const others = o.reviewers.filter((r) => !again.some((a) => same(a, r)));
  const remind = (o.remind ?? []).filter((r) => ![...again, ...others].some((a) => same(a, r)));
  if (others.length) lines.push(`レビューをお願いします：${mention(others).join(" ")}`);
  else if (!o.again && !remind.length) lines.push("レビューをお願いします");
  if (remind.length) lines.push(`まだレビューされていません。レビューをお願いします：${mention(remind).join(" ")}`);
  const rest = [
    ...(o.again?.fixes.length ? [`Request changes のあとに変わった sub PR：${o.again.fixes.map((f) => `${f.name} <${f.url}>`).join(" ")}`] : []),
    `ステージ：<${o.stageUrl}>`,
    `PR：<${o.prUrl}>`,
  ];
  return { content: fit(lines.join("\n"), o.number, o.title, rest), allowed_mentions: { parse: [], users } };
}

/** The reminder a day later (#875): mentions those in `reviewers` only. */
export function remindMessage(o: { number: number; title: string; prUrl: string; stageUrl: string; reviewers: string[]; ids: Map<string, string> }): DiscordMessage {
  return discordMessage({ ...o, reviewers: [], remind: o.reviewers });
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

// ---- Stalled after the approval (#1049) ----

/** Whom Discord tells of a pull request stalled after its approval: the GitHub login, its ID from STAGING_DISCORD_MENTIONS. */
export const STALLED_MENTION = "4rna-y";
/** How long after the approval (scripts/epic/approved.ts `at`) an Epic pull request not merged is stalled. */
export const STALL_AFTER = 60 * 60 * 1000;
/** How long after Discord told of it it tells again while it stays stalled. */
export const STALL_AGAIN = 24 * 60 * 60 * 1000;

/**
 * The bot's comment that keeps when Discord last told of the pull request stalled (`told`), with a line to say so. Its
 * own marker, not the stage's: a pull request that waits for an approval need not be up on the stage.
 */
const STALLED = "gasho-epic-stalled";

export function stalledBody(told: string): string {
  return `<!-- ${STALLED} ${JSON.stringify({ told: /^[0-9TZ:.-]+$/.test(told) ? told : "" })} -->
Approve のあと 1 時間たってもマージされていないので、Discord で知らせました（${told.replace("T", " ").replace("Z", " UTC")}）。止まったままなら、24 時間ごとに知らせ直します。`;
}

/** The bot's comment that keeps the time, and the time (undefined when it does not read). */
export function stalledComment(comments: Comment[]): { comment: Comment; told?: string } | undefined {
  const re = new RegExp(`^<!-- ${STALLED} (\\{[^\n]*?\\}) -->`);
  for (const c of comments) {
    if (c.user?.type !== "Bot" || !COMMENT_AUTHORS.includes(c.user.login)) continue;
    const m = re.exec(c.body ?? "");
    if (!m) continue;
    try {
      const v = JSON.parse(m[1]);
      return { comment: c, ...(typeof v?.told === "string" && !Number.isNaN(Date.parse(v.told)) ? { told: v.told } : {}) };
    } catch {
      return { comment: c };
    }
  }
  return undefined;
}

/**
 * Whether Discord tells now of an open Epic pull request (#1049): approved with what it holds now (the Epic bot's line,
 * scripts/epic/approved.ts) STALL_AFTER ago or more, and not told since it was (a time before `at` was of an earlier
 * approval), or told STALL_AGAIN ago or more. With no line (not approved now, or it needs none), never.
 */
export function stalledPlan(o: { approved: ApprovedState | undefined; told: string | undefined; now: number }): boolean {
  if (!o.approved) return false;
  const at = time(o.approved.at);
  if (Number.isNaN(at) || o.now - at < STALL_AFTER) return false;
  const told = time(o.told);
  if (Number.isNaN(told) || told < at) return true;
  return o.now - told >= STALL_AGAIN;
}

/** The message of a stalled pull request: mentions STALLED_MENTION only, with why it has not merged. */
export function stalledMessage(o: { number: number; title: string; prUrl: string; why: string; ids: Map<string, string> }): DiscordMessage {
  const { mention, users } = mentioner(o.ids);
  const head = `Approve のあと止まっています：${mention([STALLED_MENTION]).join(" ")}`;
  const why = defuse(o.why).slice(0, 300);
  return { content: fit(head, o.number, o.title, [`止まっている訳（epic-acceptance）：${why || "（説明なし）"}`, `PR：<${o.prUrl}>`]), allowed_mentions: { parse: [], users } };
}
