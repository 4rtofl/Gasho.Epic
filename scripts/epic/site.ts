// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// A parent whose change the official site describes (4rtofl/Gasho.Epic#1761; the label `site`, put on by the answer to
// サイト記載内容の変更 in the issue form): its Epic pull request does not pass until the site's text is taken care of too.
// The parts that decide without touching GitHub; main.ts reads and writes. Tested in site.test.ts.
//
// The site is 4rtofl/Gasho. It is no submodule and has no version, and what goes into its main is public at once, so its
// pull request goes in after the release with the change, by a person. The Epic pull request therefore waits for the
// pull request to be there (open and no draft, or merged), not for its merge, and the site's sub-issues are kept apart
// from the others: they count in neither the acceptance, the submodules nor what is reviewed. While the parent has no
// `site`, a sub-issue in 4rtofl/Gasho is one as any other, as before #1761.

import { CONTEXT, OWNER, SITE_LABEL, SITE_REPO, classify, clip, type Acceptance, type SubIssue } from "./plan.ts";

export interface SiteSplit<S extends SubIssue = SubIssue> {
  /** The sub-issues the Epic pull request goes by. */
  subs: S[];
  /** The ones in 4rtofl/Gasho, for a parent with `site` only. */
  site: S[] | undefined;
}

export function splitSite<S extends SubIssue>(labels: string[], subs: S[]): SiteSplit<S> {
  if (!labels.includes(SITE_LABEL)) return { subs, site: undefined };
  return { subs: subs.filter((s) => s.repo !== SITE_REPO), site: subs.filter((s) => s.repo === SITE_REPO) };
}

export interface SiteItem {
  number: number;
  title: string;
  /** Closed as not planned: it does not count. */
  excluded: boolean;
  /** The pull request that takes care of it. */
  pull?: { number: number; merged: boolean };
  /** The drafts that close it, which do not count yet. */
  drafts: number[];
}

export interface SiteCheck {
  /** The site's sub-issues; undefined for a parent without `site`. */
  items: SiteItem[] | undefined;
  /** How many other sub-issues the parent has. */
  others: number;
  /** How many of its sub-issues the bot could not read, with `site` or without. */
  unread: number;
}

function itemOf(s: SubIssue): SiteItem {
  const v = classify(s);
  const closing = s.closing ?? [];
  const found = closing.find((p) => p.merged) ?? closing.find((p) => !p.draft);
  return {
    number: s.number,
    title: s.title,
    excluded: v.kind === "excluded",
    pull: v.kind === "done" ? { number: v.pr, merged: true } : found && { number: found.number, merged: found.merged },
    drafts: closing.filter((p) => p.draft && !p.merged).map((p) => p.number),
  };
}

export const checkOf = (split: SiteSplit, unread: number): SiteCheck => ({ items: split.site?.map(itemOf), others: split.subs.length, unread });

const ref = (n: number) => `${OWNER}/${SITE_REPO}#${n}`;
const counted = (items: SiteItem[]) => items.filter((i) => !i.excluded);

/**
 * `epic-acceptance` with the site: it does not pass while the parent has no sub-issue in 4rtofl/Gasho, or one of them no
 * pull request, nor while a sub-issue cannot be read (then nobody knows whether it is done). As the gate of the tests
 * does, it says so once the other sub-issues are in (subs), and never over what failed already.
 */
export function siteGate(subs: Acceptance, a: Acceptance, check: SiteCheck): Acceptance {
  if (subs.state !== "success" || a.state === "failure") return a;
  const failure = (description: string): Acceptance => ({ state: "failure", description: clip(description) });
  if (check.unread > 0) return failure(`bot が読めない sub-issue が ${check.unread} 件ある（${OWNER}/${SITE_REPO} などに Gasho Epic の App が入っているかを確かめる）`);
  if (!check.items) return a;
  const items = counted(check.items);
  if (items.length === 0) return failure(`サイトの説明を直す ${OWNER}/${SITE_REPO} の sub-issue が要る（親の Issue に ${SITE_LABEL} がある）`);
  const missing = items.filter((i) => !i.pull);
  if (missing.length > 0) return failure(`閉じる PR の無いサイトの sub-issue がある：${missing.map((i) => ref(i.number)).join("・")}`);
  return a;
}

/** The line of the checklist in the pull request's body for the sub-issues the bot could not read. */
export const unreadLine = (n: number) =>
  `- [ ] **bot が読めない sub-issue が ${n} 件あります。** その sub-issue のリポジトリ（${OWNER}/${SITE_REPO} など）に、Gasho Epic の App が入っているかを確かめてください（docs/bots.md）。読めるまで、\`${CONTEXT}\` は通りません。`;

function itemLine(i: SiteItem): string {
  const link = `${ref(i.number)}：${i.title}`;
  if (i.excluded) return `- ~~${link}~~（not planned で閉じたので、数えない）`;
  if (i.pull) return `- [x] ${link}（${ref(i.pull.number)} ${i.pull.merged ? "で main に入った" : "が開いている"}）`;
  const drafts = i.drafts.length > 0 ? ` ${i.drafts.map(ref).join("・")} は Draft` : "";
  return `- [ ] ${link}（**閉じる PR が要ります。**${drafts}）`;
}

/** The section of the pull request's body, for a parent with `site`. */
export function siteSection(check: SiteCheck): string {
  const items = check.items ?? [];
  const site = `${OWNER}/${SITE_REPO}`;
  const lines = [
    "## サイト記載内容の変更",
    "",
    `親の Issue に \`${SITE_LABEL}\` があるので、公式サイト（${site}）の説明も直します。${site} の sub-issue と、それを閉じる PR（Draft は数えません）がそろうまで、\`${CONTEXT}\` は通りません。サイトの PR のマージは待ちません。この変更を含むリリースが出たあとに、人がマージします。`,
    "",
    ...items.map(itemLine),
  ];
  if (counted(items).length === 0) {
    lines.push(
      `- [ ] **${site} の sub-issue が要ります。** 取りかかる人が ${site} に立てて、親の Issue につなぎます。つないであるのにここに出ないときは、Gasho Epic の App が ${site} を読めていません（docs/bots.md）。サイトの説明を変えないなら、親の Issue の本文の「サイト記載内容の変更」を「なし」に書き換えます。`,
    );
  }
  if (check.others === 0) lines.push("", `${site} のほかに sub-issue がありません。ほかの sub-issue がつながるまで待ちます。サイトだけの直しは、親の Issue を立てず、${site} に直接 Issue を立てます。`);
  return lines.join("\n");
}

/** The paragraph for 「マージ」. */
export const SITE_WAIT_NOTE = `親の Issue に \`${SITE_LABEL}\` があるので、${OWNER}/${SITE_REPO} の sub-issue か、それを閉じる PR が無いと、ほかの条件がそろっても \`${CONTEXT}\` は通りません（上の「サイト記載内容の変更」）。`;
