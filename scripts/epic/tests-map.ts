// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The conditions of completion and their tests in every sub PR's body (#1105, #1107). A sub PR writes the section
// TESTS_HEADING (`## 完了の条件と試験`): the conditions of completion of the sub-issues it closes, numbered as they are
// there, each with a line TEST_MARK (`試験：`, the file and the name of the test that checks it) or SKIP_MARK
// (`試験にしない：`, why not and how it is checked instead). For every parent the bot handles (with `ui-ux` or not), the
// bot reads the bodies of the same sub PRs as the screenshots (shots.ts: those on main, and the open ones of a parent
// that waits for an approval) and of the sub-issues they close, and does not pass `epic-acceptance` while one of them
// has no such section, has not as many items as its sub-issues have conditions (counted whether they are numbered or
// marked with `-`), or has an item with neither line. The Epic pull request's body says which and what is missing, and
// once all have them, lists each sub PR's conditions and tests in the section of the same heading, so that a reviewer
// sees them in one place. The other conditions (the approvals, the screenshots, the review lanes) stand as they are.
// Whether the tests named are there and check the conditions is not looked at here: the automatic review
// (review-plan.ts) and the people do.
//
// Sub PRs opened before the rule came into main do not count (so the open Epic pull requests are not stopped by it):
// the rule came in with the first commit on main that has TESTS_FILE, and main.ts reads its date (as shots.ts's). Unlike
// the screenshots, a sub PR is compared by when it was opened (createdAt), read with its body.
//
// What is in code (` and ```) or in HTML comments does not count, as in shots.ts. What the bot read is kept in the body
// (a hidden comment, TESTS_STATE), and read again as the screenshots are (toRead): every sub PR when the head or the sub
// PRs change, and otherwise only those that lack something, every run. The section is kept short (MAX_SECTION): past
// it, the items are left in the sub PRs' bodies. No GitHub here: main.ts does the reading and writing.

import type { Acceptance, SubIssue } from "./plan.ts";
import { OWNER, classify } from "./plan.ts";

/** The file of the rule: the date of the first commit on main that has it is when the rule came in. */
export const TESTS_FILE = "scripts/epic/tests-map.ts";
/** The heading of the section in a sub PR's body, and in the Epic pull request's. */
export const TESTS_HEADING = "## 完了の条件と試験";
/** The heading of the conditions in a sub-issue's body. */
export const CONDITIONS_HEADING = "## 完了の条件";
export const TEST_MARK = "試験：";
export const SKIP_MARK = "試験にしない：";
/** Characters of items the section shows at most, all sub PRs together; the rest are left in the sub PRs' bodies. */
export const MAX_SECTION = 10_000;
const COND_MAX = 120;
const LINE_MAX = 200;

/** An item of a sub PR's section: the condition (its first line), and what checks it. */
export interface MapItem {
  cond: string;
  test?: string;
  skip?: string;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Fenced code and HTML comments: what is in them does not count (as in shots.ts). */
const hidden = (body: string) => body.replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;

/** The lines of the section with the heading, up to the next heading of its level or above; undefined when there is none. */
function sectionLines(body: string | null | undefined, heading: string): string[] | undefined {
  const [, marks, name] = HEADING.exec(heading)!;
  const lines = hidden(body ?? "").split(/\r?\n/);
  const at = lines.findIndex((l) => {
    const m = HEADING.exec(l);
    return !!m && m[1]!.length === marks!.length && m[2] === name;
  });
  if (at < 0) return undefined;
  const out: string[] = [];
  for (const l of lines.slice(at + 1)) {
    const m = HEADING.exec(l);
    if (m && m[1]!.length <= marks!.length) break;
    out.push(l);
  }
  return out;
}

const indent = (line: string) => line.length - line.trimStart().length;

/** The items at the top of a list: those not indented past the first. */
function topItems(lines: string[], item: RegExp): number[] {
  const at = lines.flatMap((l, i) => (item.test(l) ? [i] : []));
  if (at.length === 0) return [];
  const top = indent(lines[at[0]!]!);
  return at.filter((i) => indent(lines[i]!) <= top);
}

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/;
const NUMBERED = /^\s*\d{1,9}[.)]\s+(.*)$/;

/**
 * A sub PR's section TESTS_HEADING as it is written, with its heading, for the automatic review (review-plan.ts);
 * undefined when it has none. Code and comments left out, as for the bot.
 */
export function testsMapOfBody(body: string | null | undefined): string | undefined {
  const lines = sectionLines(body, TESTS_HEADING);
  return lines && [TESTS_HEADING, ...lines].join("\n").trimEnd() + "\n";
}

/** How many conditions of completion a sub-issue has, numbered or marked with `-`; undefined when it has no such section. */
export function conditionsOf(body: string | null | undefined): number | undefined {
  const lines = sectionLines(body, CONDITIONS_HEADING);
  return lines && topItems(lines, LIST_ITEM).length;
}

/** What checks a condition, from a line of its item: list marks, quotes, emphasis and a half-width colon let through. */
function markOf(line: string): { test?: string; skip?: string } {
  const t = line.replace(/^\s*(?:>\s*)*(?:[-*+]\s+)?/, "").replace(/^[*_]+/, "");
  const m = /^試験(にしない)?[*_]*\s*[：:][*_]*\s*(.*)$/.exec(t);
  const text = m?.[2]?.trim();
  if (!m || !text) return {};
  return m[1] ? { skip: clip(text, LINE_MAX) } : { test: clip(text, LINE_MAX) };
}

/** A sub PR's section: whether it has one, and its numbered items with what checks each. */
export function mapOfBody(body: string | null | undefined): { found: boolean; items: MapItem[] } {
  const lines = sectionLines(body, TESTS_HEADING);
  if (!lines) return { found: false, items: [] };
  const at = topItems(lines, NUMBERED);
  const items = at.map((start, k): MapItem => {
    const item: MapItem = { cond: clip(NUMBERED.exec(lines[start]!)![1]!.trim(), COND_MAX) };
    for (const l of lines.slice(start + 1, at[k + 1] ?? lines.length)) {
      const mark = markOf(l);
      if (mark.test !== undefined || mark.skip !== undefined) {
        Object.assign(item, mark);
        break;
      }
    }
    return item;
  });
  return { found: true, items };
}

/** A sub PR and what its body, and its sub-issues', had when the bot last read them. */
export interface TestsPull {
  repo: string;
  number: number;
  title: string;
  /** When it was opened; "" when it could not be read. */
  created: string;
  /** The sub-issues it closes, in its repository. */
  issues: number[];
  /** Opened before the rule came into main: it does not count. */
  before: boolean;
  /** Whether its body has the section TESTS_HEADING. */
  found: boolean;
  /** The numbered items in it. */
  count: number;
  /** The conditions of completion of its sub-issues, all together; null when one could not be read. */
  conditions: number | null;
  /** Its sub-issues with no section CONDITIONS_HEADING (counted as none). */
  bare: number[];
  /** The items (from 1) with neither TEST_MARK nor SKIP_MARK. */
  lacking: number[];
  /** The items as shown in the Epic pull request's body. */
  items: MapItem[];
  /** The items were left out of the body to keep it short (MAX_SECTION). */
  cut?: boolean;
}

/** The sub-issues a sub PR closes: those it closed on main, and those it closes as an open sub PR (#897). */
export function issuesOf(subs: SubIssue[], pull: { repo: string; number: number }): number[] {
  return subs
    .filter((s) => {
      if (s.repo !== pull.repo) return false;
      const v = classify(s);
      return (v.kind === "done" && v.pr === pull.number) || (s.pulls ?? []).some((p) => p.repo === pull.repo && p.number === pull.number);
    })
    .map((s) => s.number);
}

/** One GraphQL request for each sub PR's title, opening time and body, and each of their sub-issues' body. */
export function testsQuery(pulls: { repo: string; number: number; issues: number[] }[]): string {
  const repos = [...new Set(pulls.map((p) => p.repo))];
  const parts = repos.map((repo, i) => {
    const mine = pulls.filter((p) => p.repo === repo);
    const items = mine.map((p) => `p${p.number}: pullRequest(number: ${p.number}) { number title createdAt body }`);
    for (const n of [...new Set(mine.flatMap((p) => p.issues))]) items.push(`i${n}: issue(number: ${n}) { number body }`);
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${items.join("\n      ")}\n    }`;
  });
  return `query {\n    ${parts.join("\n    ")}\n  }`;
}

/** The sub PRs as testsQuery answered: one it could not find has no section, and one opened before since does not count. */
export function parseTests(data: any, pulls: { repo: string; number: number; issues: number[] }[], since: string): TestsPull[] {
  const repos = [...new Set(pulls.map((p) => p.repo))];
  const t = Date.parse(since);
  return pulls.map((p) => {
    const r = data?.[`r${repos.indexOf(p.repo)}`];
    const node = r?.[`p${p.number}`];
    const created = typeof node?.createdAt === "string" ? node.createdAt : "";
    const { found, items } = mapOfBody(typeof node?.body === "string" ? node.body : "");
    let conditions: number | null = 0;
    const bare: number[] = [];
    for (const n of p.issues) {
      const issue = r?.[`i${n}`];
      if (!issue || typeof issue !== "object") {
        conditions = null;
        break;
      }
      const c = conditionsOf(typeof issue.body === "string" ? issue.body : "");
      if (c === undefined) bare.push(n);
      conditions += c ?? 0;
    }
    const lacking = items.flatMap((item, i) => (item.test === undefined && item.skip === undefined ? [i + 1] : []));
    return {
      repo: p.repo,
      number: p.number,
      title: typeof node?.title === "string" ? node.title : "",
      created,
      issues: p.issues,
      before: created !== "" && Date.parse(created) < t,
      found,
      count: items.length,
      conditions,
      bare,
      lacking,
      items,
    };
  });
}

const link = (repo: string, number: number) => `${OWNER}/${repo}#${number}`;
const issueLinks = (p: TestsPull, ns = p.issues) => ns.map((n) => link(p.repo, n)).join("・");

/** What a counted sub PR lacks, as lines for the body; none for one that does not count. */
export function problemsOf(p: TestsPull): string[] {
  if (p.before) return [];
  if (!p.found) return [`**\`${TESTS_HEADING}\` の節がありません。**`];
  const out: string[] = [];
  if (p.conditions === null) out.push(`**閉じる sub-issue（${issueLinks(p)}）を読めなかった。** bot が次にこの PR を作り直したとき、読み直します。`);
  else if (p.count !== p.conditions) {
    const bare = p.bare.length > 0 ? `（${issueLinks(p, p.bare)} には \`${CONDITIONS_HEADING}\` の節が無いので、0 と数えた）` : "";
    out.push(`**項目の数が合いません。** この sub PR の項目：${p.count}、閉じる sub-issue（${issueLinks(p)}）の完了の条件：${p.conditions}${bare}`);
  }
  if (p.lacking.length > 0) out.push(`**\`${TEST_MARK}\` も \`${SKIP_MARK}\` も無い項目があります：${p.lacking.join("・")}**`);
  return out;
}

/** Whether a sub PR asks for nothing more: it does not count, or lacks nothing. */
const settled = (p: TestsPull) => problemsOf(p).length === 0;

// ---- What the bot keeps in the body ----

/** What the bot last read: for the head and the sub PRs (key, content.ts reviewKey), each sub PR's section. */
export interface TestsState {
  head: string;
  key: string;
  pulls: TestsPull[];
}

const TESTS_STATE = "gasho-epic-tests";

export function testsComment(s: TestsState): string {
  return `<!-- ${TESTS_STATE} ${JSON.stringify({ head: s.head, key: s.key, pulls: s.pulls }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

const nums = (v: unknown): number[] | undefined => (Array.isArray(v) && v.every((n) => Number.isInteger(n)) ? (v as number[]) : undefined);
const str = (v: unknown, max: number) => (typeof v === "string" ? clip(v, max) : undefined);

/** What the bot last read, from the body (the last such comment); undefined when there is none or it cannot be read. */
export function parseTestsState(body: string | null | undefined): TestsState | undefined {
  const m = [...(body ?? "").matchAll(new RegExp(`<!-- ${TESTS_STATE} (\\{.*?\\}) -->`, "g"))].at(-1);
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]!);
    if (typeof s?.head !== "string" || typeof s?.key !== "string" || !Array.isArray(s?.pulls)) return undefined;
    const pulls = (s.pulls as any[]).flatMap((p): TestsPull[] => {
      const issues = nums(p?.issues);
      const bare = nums(p?.bare);
      const lacking = nums(p?.lacking);
      if (typeof p?.repo !== "string" || !Number.isInteger(p?.number) || !issues || !bare || !lacking) return [];
      if (typeof p.before !== "boolean" || typeof p.found !== "boolean" || !Number.isInteger(p.count) || !(p.conditions === null || Number.isInteger(p.conditions))) return [];
      const items = (Array.isArray(p.items) ? p.items : []).flatMap((i: any): MapItem[] => {
        const cond = str(i?.cond, COND_MAX);
        if (cond === undefined) return [];
        const item: MapItem = { cond };
        const test = str(i.test, LINE_MAX);
        const skip = str(i.skip, LINE_MAX);
        if (test !== undefined) item.test = test;
        if (skip !== undefined) item.skip = skip;
        return [item];
      });
      const out: TestsPull = {
        repo: p.repo,
        number: p.number,
        title: typeof p.title === "string" ? p.title : "",
        created: typeof p.created === "string" ? p.created : "",
        issues,
        before: p.before,
        found: p.found,
        count: p.count,
        conditions: p.conditions,
        bare,
        lacking,
        items,
      };
      if (p.cut === true) out.cut = true;
      return [out];
    });
    return { head: s.head, key: s.key, pulls };
  } catch {
    return undefined;
  }
}

/**
 * Which sub PRs to read now, and what is kept from the last run (as shots.ts's toRead). With the same head and the same
 * sub PRs, only those that lack something are read again (a body can be edited after the merge); once none does, nothing
 * is read until the head changes. Otherwise, every one is read.
 */
export function toRead<P extends { repo: string; number: number }>(prev: TestsState | undefined, head: string, key: string, pulls: P[]): { read: P[]; kept: TestsPull[] } {
  if (!prev || prev.head !== head || prev.key !== key) return { read: pulls, kept: [] };
  const had = (p: P) => prev.pulls.find((q) => q.repo === p.repo && q.number === p.number);
  const read = pulls.filter((p) => {
    const h = had(p);
    return !h || !settled(h);
  });
  const kept = pulls.flatMap((p) => {
    const h = had(p);
    return h && settled(h) ? [h] : [];
  });
  return { read, kept };
}

/** The sub PRs in the order given, from what was read now and what was kept. */
export function merged<P extends { repo: string; number: number }>(pulls: P[], read: TestsPull[], kept: TestsPull[]): TestsPull[] {
  return pulls.flatMap((p) => {
    const got = read.find((q) => q.repo === p.repo && q.number === p.number) ?? kept.find((q) => q.repo === p.repo && q.number === p.number);
    return got ? [got] : [];
  });
}

/** The counted sub PRs that stop `epic-acceptance`. */
export const missingOf = (s: TestsState) => s.pulls.filter((p) => !settled(p));

/**
 * `epic-acceptance` with the conditions and their tests: once every sub-issue is in (sub is success), it does not pass
 * while a counted sub PR lacks something. What failed already stays as it is, and otherwise what passed or waited.
 */
export function testsGate(sub: Acceptance, a: Acceptance, s: TestsState | undefined): Acceptance {
  if (!s || sub.state !== "success" || a.state === "failure") return a;
  const missing = missingOf(s);
  if (missing.length === 0) return a;
  return { state: "failure", description: clip(`完了の条件と試験の足りない sub PR がある：${missing.map((p) => `${p.repo}#${p.number}`).join("・")}`, 140) };
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Text from a sub PR, made safe for the body: HTML escaped (in code spans, where it shows as it is, no comment can begin
 * or end), and no mentions that ping people.
 */
export function safe(text: string): string {
  return text
    .split(/(`+[^`]*?`+)/)
    .map((part, i) => (i % 2 === 1 ? part.replace(/<!--/g, "<!-\u200b-").replace(/-->/g, "-\u200b->") : escapeHtml(part).replace(/@(?=[A-Za-z0-9-])/g, "@\u200b")))
    .join("");
}

const itemSize = (i: MapItem) => i.cond.length + (i.test ?? i.skip ?? "").length + 16;

/** The sub PRs with the items that fit in MAX_SECTION; the items of the rest are left out (cut). */
function fit(pulls: TestsPull[]): TestsPull[] {
  let used = 0;
  return pulls.map((p) => {
    if (p.before || p.items.length === 0) return p;
    const size = p.items.reduce((n, i) => n + itemSize(i), 0);
    if (used + size > MAX_SECTION) return { ...p, items: [], cut: true };
    used += size;
    return p;
  });
}

/** The section TESTS_HEADING of the Epic pull request's body: every counted sub PR with its items, or what it lacks. */
export function testsSection(s: TestsState): string {
  const state: TestsState = { ...s, pulls: fit(s.pulls) };
  const counted = state.pulls.filter((p) => !p.before);
  const before = state.pulls.filter((p) => p.before);
  const lines = [
    TESTS_HEADING,
    "",
    `sub PR の本文の \`${TESTS_HEADING}\` から、完了の条件と試験の対応をここに並べます（#1105）。sub PR は、閉じる sub-issue の「完了の条件」を同じ番号で並べ、それぞれに \`${TEST_MARK}\`（確かめる試験のファイルと名前）か \`${SKIP_MARK}\`（わけと確かめ方）の行を書きます。節が無い・項目の数が合わない・どちらの行も無い項目がある sub PR があるあいだ、\`epic-acceptance\` は通りません。sub PR の本文はマージのあとでも直せます。直すと、bot が次にこの PR を作り直したとき（10 分ごとの見直しでも）読み直します。試験が本当にあるか、条件を確かめているかは、bot では見ません。`,
  ];
  if (counted.length === 0) lines.push("", "数える sub PR は、まだありません。");
  for (const p of counted) {
    const title = p.title ? `：${escapeHtml(p.title)}` : "";
    lines.push("", `### ${link(p.repo, p.number)}${title}`, "");
    const problems = problemsOf(p);
    if (!p.found) {
      lines.push(
        `${problems[0]} ${link(p.repo, p.number)} の本文に \`${TESTS_HEADING}\` の節を足し、閉じる sub-issue（${issueLinks(p)}）の完了の条件を同じ番号で並べて、それぞれに \`${TEST_MARK}\` か \`${SKIP_MARK}\` の行を書いてください。`,
      );
      continue;
    }
    if (problems.length > 0) lines.push(problems.join("\n\n"), "");
    if (p.cut) lines.push(`項目が多いので、ここには出しません。${link(p.repo, p.number)} の本文で見てください。`);
    else if (p.items.length === 0) lines.push("項目はありません。");
    else {
      for (const [i, item] of p.items.entries()) {
        lines.push(`${i + 1}. ${safe(item.cond)}`);
        if (item.test !== undefined) lines.push(`   ${TEST_MARK}${safe(item.test)}`);
        else if (item.skip !== undefined) lines.push(`   ${SKIP_MARK}${safe(item.skip)}`);
        else lines.push(`   （\`${TEST_MARK}\` も \`${SKIP_MARK}\` もありません）`);
      }
    }
    if (lines.at(-1) === "") lines.pop();
  }
  if (before.length > 0) lines.push("", `この決まりが main に入る前に開いたので、数えない sub PR：${before.map((p) => link(p.repo, p.number)).join("・")}`);
  lines.push("", testsComment(state));
  return lines.join("\n");
}
