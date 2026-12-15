// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The review of an Epic pull request whose parent changes the UI/UX (#611, #619): the parent has the label `ui-ux`
// (the issue templates put it on, #610), and `epic-acceptance` waits for NEEDED people of the organization (one since
// #711), not the one who opened the parent, to approve the head commit. Whatever the bump:* (bump:patch too). Such a
// pull request is not routed (`review:auto`, `review:human`; lane.ts): it gets the label `review:ui-ux` instead (it was
// `review:two-approvals` until #711; main.ts renames the label). Pull requests without `ui-ux` go on as before. No
// GitHub here: main.ts does the reading and writing.
//
// For now (#677), a `ui-ux` parent whose sub-issues are all in PAIR_EXEMPT_REPOS does not wait for the approvals: its
// pull request goes on by its bump:*, as one without `ui-ux` does.
//
// Who counts: the people of the organization (OrgPeople), but for the one who opened the parent. When a bot opened the
// parent, everyone counts. A request for changes from any of the people stands until they review again, as with
// review:human; an approval of an earlier commit counts only when the pull request holds the same now (content.ts: the
// bot builds the pull request again on top of main, and the sub PRs on main and their merge commits are the same, #745).
//
// Whether enough approved is kept in the pull request's body (pairComment) and handed to the steps after the bot's
// (GITHUB_OUTPUT `approved`), for the staging stage (#614) to read.

import type { Acceptance } from "./plan.ts";

/** The label of the parent issue that says its work changes the UI/UX (#610). */
export const UI_UX_LABEL = "ui-ux";
/** The approvals a `ui-ux` pull request waits for (two until #711). The texts are made from it. */
export const NEEDED = 1;
/**
 * The label the bot puts on a `ui-ux` pull request, next to review:auto and review:human. Its name says no number, so
 * that NEEDED changes without it.
 */
export const PAIR_LABEL = {
  name: "review:ui-ux",
  color: "5319e7",
  description: `Epic の PR：起票者以外の Org の人 ${NEEDED} 人の Approve で受け入れる（#619・#711）`,
};
/**
 * The names PAIR_LABEL had before (#711). The bot renames such a label to PAIR_LABEL.name when the repository has no
 * PAIR_LABEL yet, and takes it off a pull request wherever it takes PAIR_LABEL off. Staging reads them as PAIR_LABEL.
 */
export const FORMER_PAIR_LABELS: readonly string[] = ["review:two-approvals"];
/** Whether the labels hold PAIR_LABEL, by its name now or one it had before. */
export const hasPairLabel = (labels: string[]) => labels.some((l) => l === PAIR_LABEL.name || FORMER_PAIR_LABELS.includes(l));

export const isUiUx = (parentLabels: string[]) => parentLabels.includes(UI_UX_LABEL);

/**
 * The repositories left out of the approvals of the `ui-ux` review for now (#677). To go back to them for a repository,
 * delete its line: nothing else in the code changes with it.
 */
export const PAIR_EXEMPT_REPOS: readonly string[] = [
  "Gasho.GPUI", // the staging stage (#614) does not show it, so the reviewers have nowhere to try it out
];

/**
 * Whether a `ui-ux` parent is left out of the approvals: every sub-issue is in an exempt repository. Every one counts,
 * open or closed, as not planned too. Not when it has none, or when fewer were read than the parent has (total).
 */
export function isPairExempt(subRepos: string[], total: number, exempt: readonly string[] = PAIR_EXEMPT_REPOS): boolean {
  return subRepos.length > 0 && subRepos.length === total && subRepos.every((r) => exempt.includes(r));
}

/** Why a `ui-ux` pull request does not wait for the approvals, for its body. */
export function pairExemptNote(subRepos: string[]): string {
  return `親の Issue に \`${UI_UX_LABEL}\` がありますが、sub-issue がすべて ${[...new Set(subRepos)].sort().join("・")} にあるので、\`${PAIR_LABEL.name}\` の Approve は待たず、\`bump:*\` の流れで進めます（一時的な扱いです。#677）。`;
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

/** Whether a person's approval counts: anyone but the one who opened the parent (anyone, when a bot opened it). */
export const counts = (login: string, author: Author) => isBot(author.login, author.type) || !same(login, author.login);

export type PairApproval =
  | { kind: "approved"; by: string[] }
  | { kind: "changes_requested"; by: string }
  | { kind: "waiting"; by: string[] };

/**
 * The approvals of what the pull request holds now that count: the latest review (in order, as GitHub lists them) of
 * each person that is not a comment. A request for changes from any person stands until they review again; an approval
 * of an earlier commit counts only when current says it holds the same (content.ts sameContent; by default, only the head
 * counts), and the parent's author's does not.
 */
export function pairApprovalOf(reviews: PairReview[], people: OrgPeople, author: Author, head: string, current: (commit: string) => boolean = (c) => c === head): PairApproval {
  const latest = new Map<string, PairReview>();
  for (const r of reviews) {
    if (!byPerson(r, people) || r.state === "COMMENTED" || r.state === "PENDING") continue;
    latest.set(lower(r.user), r);
  }
  const all = [...latest.values()];
  const changes = all.find((r) => r.state === "CHANGES_REQUESTED");
  if (changes) return { kind: "changes_requested", by: changes.user };
  const by = all.filter((r) => r.state === "APPROVED" && current(r.commit) && counts(r.user, author)).map((r) => r.user);
  return by.length >= NEEDED ? { kind: "approved", by } : { kind: "waiting", by };
}

/** The people the bot asks for a review: those who count, not asked already, and with no review of what it holds now (current). */
export function pairReviewersToRequest(
  people: OrgPeople,
  author: Author,
  requested: string[],
  reviews: PairReview[],
  head: string,
  current: (commit: string) => boolean = (c) => c === head,
): string[] {
  return people.logins.filter(
    (p) =>
      !isBot(p) &&
      counts(p, author) &&
      !requested.some((r) => same(r, p)) &&
      !reviews.some((r) => same(r.user, p) && current(r.commit) && r.state !== "PENDING"),
  );
}

function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const at = (users: string[]) => users.map((u) => `@${u}`).join("・");

/** `epic-acceptance` once every sub-issue is on main (sub is success): NEEDED approvals of what it holds now that count. */
export function pairGate(sub: Acceptance, a: PairApproval, author: Author): Acceptance {
  if (sub.state !== "success") return sub;
  const tag = PAIR_LABEL.name;
  if (a.kind === "approved") return { state: "success", description: clip(`${tag}：${at(a.by)} が Approve した`) };
  if (a.kind === "changes_requested") return { state: "pending", description: clip(`${tag}：@${a.by} が変更を求めた。その人が Approve し直すまで通らない`) };
  const who = isBot(author.login, author.type) ? "Org の人" : `起票者（@${author.login}）以外の Org の人`;
  return { state: "pending", description: clip(`${tag}：${who}のうち ${NEEDED} 人の、今の中身への Approve を待つ（${a.by.length}/${NEEDED}${a.by.length ? `：${at(a.by)}` : ""}）`) };
}

// ---- What other steps read (#614) ----

/** What the bot keeps in the body: whether NEEDED people approved the head commit, and who. */
export interface PairState {
  head: string;
  approved: boolean;
  by: string[];
}

/** The name of the hidden comment: kept from when NEEDED was two, as the staging stage reads it (#614, #711). */
const STATE = "gasho-epic-two-approvals";

export function pairComment(s: PairState): string {
  return `<!-- ${STATE} ${JSON.stringify({ head: s.head, approved: s.approved, by: s.by }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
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
    return { head: s.head, approved: s.approved, by: s.by.filter((u: unknown) => typeof u === "string") };
  } catch {
    return undefined;
  }
}

// ---- The section of the pull request's body ----

/** The heading of the section in the body. No number in it, as in PAIR_LABEL. */
export const PAIR_HEADING = "## レビュー（UI/UX の変更）";

/** The section PAIR_HEADING: who counts, who approved, and what it waits for. */
export function pairSection(o: { author: Author; approval?: PairApproval; state?: PairState }): string {
  const bot = isBot(o.author.login, o.author.type);
  const who = bot ? "Org の人" : `親の Issue を立てた @${o.author.login} 以外の Org の人`;
  const lines = [
    PAIR_HEADING,
    "",
    `親の Issue に \`${UI_UX_LABEL}\`（UI/UX の変更がある）が付いているので、レビューの振り分け（\`review:auto\`・\`review:human\`）はせず、\`${PAIR_LABEL.name}\` にしました（#619）。\`bump:*\` によらず、${who}のうち ${NEEDED} 人が今の中身に Approve すると、\`epic-acceptance\` が通ります。`,
    "",
  ];
  if (!bot) lines.push(`@${o.author.login} の Approve は数えません。`);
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
