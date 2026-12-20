// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The review of an Epic pull request whose parent changes the UI/UX (#611, #619): the parent has the label `ui-ux`
// (the issue templates put it on, #610), and `epic-acceptance` waits for NEEDED people of the organization (one since
// #711), not those left out (LeftOut, #887), to approve the head commit. Whatever the bump:* (bump:patch too). Such a
// pull request is not routed (`review:auto`, `review:human`; lane.ts): it gets the label `review:ui-ux` instead (it was
// `review:two-approvals` until #711; main.ts renames the label). Pull requests without `ui-ux` go on as before. No
// GitHub here: main.ts does the reading and writing.
//
// A `ui-ux` parent whose sub-issues are all in PAIR_EXEMPT_REPOS (Gasho.GPUI for now, #677; Gasho.Installer and
// Gasho.Senju for good, #1065, #1112) does not wait for the approvals: its pull request goes on by its bump:*, as one without `ui-ux` does.
//
// Who counts: the people of the organization (OrgPeople), but those left out (leftOutOf, #887): the people assigned to
// the parent, or with no one assigned, the one who opened it (no one when a bot did). When that leaves none of the
// people, no one is left out. A request for changes from any of the people stands until they review again, as with
// review:human; an approval of an earlier commit counts only when the pull request holds the same now (content.ts: the
// bot builds the pull request again on top of main, and the sub PRs on main and their merge commits are the same, #745).
//
// Who is asked (reviewerOf, #887): one of those who count, chosen at random and kept in the body, so that the next runs
// and a new head ask the same one. The bot chooses again only when that one is left out now or is no longer one of the
// people. Any of those who count may approve, the one asked or not.
//
// Whether enough approved, and who was chosen, is kept in the pull request's body (pairComment); whether enough
// approved is handed to the steps after the bot's too (GITHUB_OUTPUT `approved`), for the staging stage (#614) to read.

import type { Acceptance } from "./plan.ts";
import { PAIR_EXEMPTIONS, type PairExemption, UI_UX_LABEL } from "../lib/epic-approval.ts";

// Whether a parent is `ui-ux` and whether it is left out of the approvals (#677, #1065) are decided in
// scripts/lib/epic-approval.ts, which the sub PR auto-merge reads too (#896): one place for both.
export { UI_UX_LABEL, isUiUx, PAIR_EXEMPTIONS, PAIR_EXEMPT_REPOS, isPairExempt, type PairExemption } from "../lib/epic-approval.ts";
/** The approvals a `ui-ux` pull request waits for (two until #711). The texts are made from it. */
export const NEEDED = 1;
/**
 * The label the bot puts on a `ui-ux` pull request, next to review:auto and review:human. Its name says no number, so
 * that NEEDED changes without it.
 */
export const PAIR_LABEL = {
  name: "review:ui-ux",
  color: "5319e7",
  description: `Epic の PR：Assign の人（無ければ起票者）以外の Org の人 ${NEEDED} 人の Approve で受け入れる（#619・#711・#887）`,
};
/**
 * The names PAIR_LABEL had before (#711). The bot renames such a label to PAIR_LABEL.name when the repository has no
 * PAIR_LABEL yet, and takes it off a pull request wherever it takes PAIR_LABEL off. Staging reads them as PAIR_LABEL.
 */
export const FORMER_PAIR_LABELS: readonly string[] = ["review:two-approvals"];
/** Whether the labels hold PAIR_LABEL, by its name now or one it had before. */
export const hasPairLabel = (labels: string[]) => labels.some((l) => l === PAIR_LABEL.name || FORMER_PAIR_LABELS.includes(l));

/** Why a repository is left out, in a few words: for now (#677) or for good (#1065). */
const exemptWhy = (e: PairExemption) =>
  e.temporary ? `一時的な扱いです。#${e.issue}` : `ずっとこの扱いです。画面を検証ステージで触れません。#${e.issue}`;

/**
 * Why a `ui-ux` pull request does not wait for the approvals, for its body: by the repositories of its sub-issues, each
 * left out for now (Gasho.GPUI, #677) or for good (Gasho.Installer, #1065; Gasho.Senju, #1112).
 */
export function pairExemptNote(subRepos: string[], exemptions: readonly PairExemption[] = PAIR_EXEMPTIONS): string {
  const repos = [...new Set(subRepos)].sort();
  const known = repos.map((repo) => exemptions.find((e) => e.repo === repo)).filter((e) => e !== undefined);
  const why = known.length === 1 ? exemptWhy(known[0]) : known.map((e) => `${e.repo} は${exemptWhy(e)}`).join("。");
  return `親の Issue に \`${UI_UX_LABEL}\` がありますが、sub-issue がすべて ${repos.join("・")} にあるので、\`${PAIR_LABEL.name}\` の Approve は待たず、\`bump:*\` の流れで進めます${why ? `（${why}）` : ""}。`;
}

/** Who opened the parent issue. */
export interface Author {
  login: string;
  /** "Bot" for a bot: then no one is left out. */
  type: string;
}

const lower = (s: string) => s.toLowerCase();
const same = (a: string, b: string) => lower(a) === lower(b);

/**
 * The people of the organization: its members (orgs/4rtofl/members, every page) but bots (#644). With the Members
 * permission (Read-only), the Gasho Epic App reads the private members too. Until the App has it, the bot falls back on
 * Gasho.Epic's collaborators (affiliation=all) but the outside collaborators (affiliation=outside) and bots, where a
 * private member may not show (#630), and says so (`fallback`). A private member's review may not show author_association
 * MEMBER either, so the bot asks and counts by this one list only. Bots are never people.
 */
export interface OrgPeople {
  logins: string[];
  /** Set when the members could not be read and the list came from the collaborators. */
  fallback?: true;
}

const peopleOf = (users: { login: string; type?: string }[]) =>
  [...new Set(users.filter((u) => !isBot(u.login, u.type)).map((u) => u.login))].sort((a, b) => a.localeCompare(b));

/** OrgPeople from the organization's members: all but bots, sorted. */
export function orgPeopleOfMembers(members: { login: string; type?: string }[]): OrgPeople {
  return { logins: peopleOf(members) };
}

/** OrgPeople from the collaborators of every affiliation and the outside ones, when the members cannot be read. */
export function orgPeopleOf(all: { login: string; type?: string }[], outside: { login: string }[]): OrgPeople {
  return { logins: peopleOf(all.filter((c) => !outside.some((o) => same(o.login, c.login)))), fallback: true };
}

/** The notice for the log and the workflow when the members could not be read (#644). */
export const MEMBERS_FALLBACK_NOTICE =
  "Gasho Epic の App に Org の Members の読み取りが無いので、公開していないメンバーを Org の人に数えられない。collaborators から決めた（App に Organization permissions の Members を Read-only で足し、Org のインストールで承認する。#644）";

export interface PairReview {
  user: string;
  userType: string;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING */
  state: string;
  commit: string;
}

export const isBot = (login: string, type?: string) => type === "Bot" || /\[bot\]$/i.test(login);

/** Whether the review is by one of the people of the organization (not author_association: see OrgPeople). */
export function byPerson(r: PairReview, people: OrgPeople): boolean {
  if (!r.user || isBot(r.user, r.userType)) return false;
  return people.logins.some((p) => same(p, r.user));
}

/**
 * Who the review leaves out (#887): their approvals do not count, and the bot does not ask them. The people assigned to
 * the parent (bots are not), or with no one assigned, the one who opened it (no one when a bot did). When leaving them
 * out would leave none of the people, no one is left out (`everyone`): then any approval counts.
 */
export interface LeftOut {
  /** Whom it is about: the parent's assignees, or with none, its author. */
  by: "assignees" | "author";
  logins: string[];
  /** Leaving out those of `by` would have left none of the people, so no one is left out. */
  everyone?: true;
}

export function leftOutOf(author: Author, assignees: { login: string; type?: string }[], people: OrgPeople): LeftOut {
  const assigned = [...new Set(assignees.filter((a) => a.login && !isBot(a.login, a.type)).map((a) => a.login))].sort((a, b) => a.localeCompare(b));
  const out: LeftOut = assigned.length
    ? { by: "assignees", logins: assigned }
    : { by: "author", logins: author.login && !isBot(author.login, author.type) ? [author.login] : [] };
  return people.logins.some((p) => counts(p, out)) ? out : { by: out.by, logins: [], everyone: true };
}

/** Whether a person's approval counts, and whether the bot may ask them: anyone not left out. */
export const counts = (login: string, left: LeftOut) => !left.logins.some((l) => same(l, login));

export type PairApproval =
  | { kind: "approved"; by: string[] }
  | { kind: "changes_requested"; by: string }
  | { kind: "waiting"; by: string[] };

/**
 * The approvals of what the pull request holds now that count: the latest review (in order, as GitHub lists them) of
 * each person that is not a comment. A request for changes from any person stands until they review again; an approval
 * of an earlier commit counts only when current says it holds the same (content.ts sameContent; by default, only the head
 * counts), and those of the people left out do not.
 */
export function pairApprovalOf(reviews: PairReview[], people: OrgPeople, left: LeftOut, head: string, current: (commit: string) => boolean = (c) => c === head): PairApproval {
  const latest = new Map<string, PairReview>();
  for (const r of reviews) {
    if (!byPerson(r, people) || r.state === "COMMENTED" || r.state === "PENDING") continue;
    latest.set(lower(r.user), r);
  }
  const all = [...latest.values()];
  const changes = all.find((r) => r.state === "CHANGES_REQUESTED");
  if (changes) return { kind: "changes_requested", by: changes.user };
  const by = all.filter((r) => r.state === "APPROVED" && current(r.commit) && counts(r.user, left)).map((r) => r.user);
  return by.length >= NEEDED ? { kind: "approved", by } : { kind: "waiting", by };
}

/**
 * The one person the bot asks for the review (#887): the one chosen before (kept in the body) while they still count and
 * are one of the people. Otherwise one of those who count at random: of those asked already when there are any (the bot
 * asked them all before #887), of all of them when not. Undefined when no one counts.
 */
export function reviewerOf(people: OrgPeople, left: LeftOut, before: string | undefined, requested: string[], random: () => number = Math.random): string | undefined {
  const can = people.logins.filter((p) => counts(p, left));
  const kept = before === undefined ? undefined : can.find((p) => same(p, before));
  if (kept) return kept;
  const asked = can.filter((p) => requested.some((r) => same(r, p)));
  const from = asked.length ? asked : can;
  return from.length ? from[Math.min(from.length - 1, Math.floor(random() * from.length))] : undefined;
}

/**
 * The requests the bot takes back once it chose the reviewer anew (#887): those of the other people. Anyone asked who is
 * not one of the people keeps theirs, and so does anyone asked after the choice: the bot takes them back only then.
 */
export function pairRequestsToDrop(people: OrgPeople, reviewer: string, requested: string[]): string[] {
  return requested.filter((r) => !same(r, reviewer) && people.logins.some((p) => same(p, r)));
}

/** Whom the bot asks now: the reviewer, unless asked already or with a review of what it holds now (current). */
export function pairReviewersToRequest(
  reviewer: string | undefined,
  requested: string[],
  reviews: PairReview[],
  head: string,
  current: (commit: string) => boolean = (c) => c === head,
): string[] {
  if (!reviewer || requested.some((r) => same(r, reviewer))) return [];
  return reviews.some((r) => same(r.user, reviewer) && current(r.commit) && r.state !== "PENDING") ? [] : [reviewer];
}

function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const at = (users: string[]) => users.map((u) => `@${u}`).join("・");

/** Who counts, for the commit status: those left out are named by what they are. */
function whoCounts(left: LeftOut): string {
  if (!left.logins.length) return "Org の人";
  return `${left.by === "assignees" ? "Assign の人" : "起票者"}（${at(left.logins)}）以外の Org の人`;
}

/** `epic-acceptance` once every sub-issue is on main (sub is success): NEEDED approvals of what it holds now that count. */
export function pairGate(sub: Acceptance, a: PairApproval, left: LeftOut): Acceptance {
  if (sub.state !== "success") return sub;
  const tag = PAIR_LABEL.name;
  if (a.kind === "approved") return { state: "success", description: clip(`${tag}：${at(a.by)} が Approve した`) };
  if (a.kind === "changes_requested") return { state: "pending", description: clip(`${tag}：@${a.by} が変更を求めた。その人が Approve し直すまで通らない`) };
  return { state: "pending", description: clip(`${tag}：${whoCounts(left)}のうち ${NEEDED} 人の、今の中身への Approve を待つ（${a.by.length}/${NEEDED}${a.by.length ? `：${at(a.by)}` : ""}）`) };
}

// ---- What other steps read (#614) ----

/** What the bot keeps in the body: whether NEEDED people approved the head commit, and who; and whom it asks (#887). */
export interface PairState {
  head: string;
  approved: boolean;
  by: string[];
  /** The one person the bot chose to ask (reviewerOf): kept until they are left out or no longer one of the people. */
  reviewer?: string;
}

/** The name of the hidden comment: kept from when NEEDED was two, as the staging stage reads it (#614, #711). */
const STATE = "gasho-epic-two-approvals";

export function pairComment(s: PairState): string {
  const o = { head: s.head, approved: s.approved, by: s.by, ...(s.reviewer ? { reviewer: s.reviewer } : {}) };
  return `<!-- ${STATE} ${JSON.stringify(o).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

/**
 * Whether NEEDED people approved, as the bot last wrote it in the pull request's body. Compare `head` with the pull
 * request's head: an older one says nothing about the head commit.
 */
export function parsePairState(body: string | null | undefined): PairState | undefined {
  const m = new RegExp(`<!-- ${STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]);
    if (typeof s?.head !== "string" || typeof s?.approved !== "boolean" || !Array.isArray(s?.by)) return undefined;
    const reviewer = typeof s.reviewer === "string" && s.reviewer ? { reviewer: s.reviewer } : {};
    return { head: s.head, approved: s.approved, by: s.by.filter((u: unknown) => typeof u === "string"), ...reviewer };
  } catch {
    return undefined;
  }
}

// ---- The section of the pull request's body ----

/** The heading of the section in the body. No number in it, as in PAIR_LABEL. */
export const PAIR_HEADING = "## レビュー（UI/UX の変更）";

/** The section PAIR_HEADING: who counts, whom the bot asked, who approved, and what it waits for. */
export function pairSection(o: { left: LeftOut; reviewer?: string; approval?: PairApproval; state?: PairState }): string {
  const { left } = o;
  const named = left.by === "assignees" ? `親の Issue に Assign された ${at(left.logins)}` : `親の Issue を立てた ${at(left.logins)}`;
  const who = left.logins.length ? `${named} 以外の Org の人` : "Org の人";
  const lines = [
    PAIR_HEADING,
    "",
    `親の Issue に \`${UI_UX_LABEL}\`（UI/UX の変更がある）が付いているので、レビューの振り分け（\`review:auto\`・\`review:human\`）はせず、\`${PAIR_LABEL.name}\` にしました（#619）。\`bump:*\` によらず、${who}のうち ${NEEDED} 人が今の中身に Approve すると、\`epic-acceptance\` が通ります。`,
    "",
  ];
  if (left.logins.length) lines.push(`${at(left.logins)} の Approve は数えません。`);
  else if (left.everyone) lines.push(`親の Issue ${left.by === "assignees" ? "に Assign された人" : "を立てた人"}を除くと Org の人が残らないので、誰の Approve も数えます。`);
  if (o.reviewer) lines.push(`bot がレビューを依頼するのは、その中からランダムに選んだ @${o.reviewer} です（#887）。その人が Assign されるか Org の人でなくなるまで、選び直しません。依頼していない人の Approve でも通ります。`);
  lines.push(
    "中身は、main に入った sub PR と、それぞれのマージのコミットの組です。main が進んで bot が PR を作り直しても、中身が同じなら、前のコミットへの Approve を数えます。新しい sub PR が main に入るなどして中身が変わったら、Approve し直します。Changes requested を付けた人がいると、その人が Approve し直すまで通りません。",
  );
  const a = o.approval;
  if (a) {
    lines.push("");
    if (a.kind === "approved") lines.push(`今の中身に ${at(a.by)} が Approve しました。`);
    else if (a.kind === "changes_requested") lines.push(`@${a.by} が変更を求めています。`);
    else lines.push(`今の中身への Approve：${a.by.length}/${NEEDED}${a.by.length ? `（${at(a.by)}）` : ""}。`);
  }
  if (o.state) lines.push("", pairComment(o.state));
  return lines.join("\n");
}
