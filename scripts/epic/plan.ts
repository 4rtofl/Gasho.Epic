// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The parts of the submodule-update bot (#13) that decide things without touching GitHub: which sub-issues are done,
// where each submodule should point, whether `epic-acceptance` passes, and what the bot writes. main.ts does the rest.
// Tested in plan.test.ts.

import { formField } from "../beta/plan.ts";
import type { OpenPull, Readiness } from "./premerge.ts";
import { bumpOf, needsApproval } from "../lib/epic-approval.ts";
import { HOLD_LABEL } from "../sub-pr/plan.ts";

// bumpOf and needsApproval are in scripts/lib/epic-approval.ts, with approvalNeeded, which the sub PR auto-merge reads
// too (#896).
export { bumpOf, needsApproval, approvalNeeded } from "../lib/epic-approval.ts";

export const OWNER = "4rtofl";
export const EPIC = "Gasho.Epic";
/** The label of a parent whose change the official site describes (#1761), and the repository of the site (site.ts). */
export const SITE_LABEL = "site";
export const SITE_REPO = "Gasho";
/** The commit status that says a parent's work is all on main; the ruleset on main requires it. */
export const CONTEXT = "epic-acceptance";
/** The hidden marker of the bot's pull requests. */
export const MARKER = "<!-- gasho-epic-submodules -->";
/** The file with the series (the x.y the apps share) and the parent that set it (#14). */
export const VERSIONS = "versions.json";

export interface Versions {
  /** The x.y that gasho-daemon, gasho-hub, Mobile, GPUI and gasho-senju release in. */
  series: string;
  /** The Gasho.Epic issue that set the series: the releases name it. */
  issue: number;
}

export function parseVersions(text: string): Versions {
  const v = JSON.parse(text);
  if (typeof v?.series !== "string" || !/^\d+\.\d+$/.test(v.series)) throw new Error(`${VERSIONS}: series is not x.y: ${JSON.stringify(v?.series)}`);
  if (!Number.isInteger(v.issue) || v.issue < 1) throw new Error(`${VERSIONS}: issue is not an issue number: ${JSON.stringify(v.issue)}`);
  return { series: v.series, issue: v.issue };
}

export const versionsText = (v: Versions) => `${JSON.stringify({ series: v.series, issue: v.issue }, null, 2)}\n`;

/**
 * The apps whose releases tell whether a series came out: the repository and the prefix of its tags. Not GPUI, nor
 * Gasho.Senju (#822): its first release is <series>.0 whatever the others did, and counting it would let a bump:minor
 * raise the series before gasho-daemon put out <series>.0, skipping that version. Nor gasho-web, which is retired and
 * releases no more (#1020, #1743).
 */
export const APP_RELEASES = [
  { repo: "Gasho.Daemon", prefix: "daemon-v" },
  { repo: "Gasho.Hub", prefix: "hub-v" },
];

/**
 * The series after the parent's pull request, or undefined when it stays. minor raises y; major raises x and sets y to 0;
 * patch keeps it. Raises wait for a release (#14): while no app has released `<series>.0` yet, the series on main is
 * still to come out and takes this parent's work too, so minor keeps it, and major keeps an `x.0` (and raises any
 * other). It also stays when the series on main was set by this parent already.
 */
export function nextSeries(now: Versions, bump: string | undefined, parent: number, released: boolean): Versions | undefined {
  if ((bump !== "minor" && bump !== "major") || now.issue === parent) return undefined;
  const [x, y] = now.series.split(".").map(Number);
  if (!released && (bump === "minor" || y === 0)) return undefined;
  return { series: bump === "major" ? `${x + 1}.0` : `${x}.${y + 1}`, issue: parent };
}

export interface SeriesChange {
  from: string;
  to: string;
}

export const branchOf = (parent: number) => `epic/${parent}`;

/** The parent's number from a branch the bot made, or undefined for any other branch. */
export function parentOfBranch(ref: string): number | undefined {
  const m = /^epic\/([1-9][0-9]*)$/.exec(ref);
  return m ? Number(m[1]) : undefined;
}

/** On an Epic pull request, it holds it back: the bot neither marks it ready nor turns on auto-merge (#180). */
export { HOLD_LABEL };

/**
 * Chusai (.github/workflows/chusai.yml) leaves pull requests with this label alone, its `skipLabel` (.github/chusai.json
 * keeps the default). The bot puts it on every Epic pull request (#905): it builds epic/<n> again from main every run, so
 * a merge Chusai pushed there would be dropped.
 */
export const CHUSAI_SKIP_LABEL = { name: "chusai:skip", color: "c5def5", description: "Chusai がこの PR に main を取り込まない（Epic の PR は bot が作り直す。#905）" };

/**
 * On an Epic pull request that waits for the code owners' approval (#215, #1741): they, and what watches for them (the
 * Discord messages), find it by this label. The bot puts it on once every sub-issue is on main or ready.
 */
export const REVIEW_LABEL = { name: "review:human", color: "d93f0b", description: "Epic の PR：CODEOWNERS の Approve で受け入れる（#215）" };

/** An `[EpicGames]` parent: its sub-issues are parents in Gasho.Epic, each with an Epic pull request of its own. */
export const isEpicGames = (parent: { title: string; labels: string[] }) => parent.labels.includes("EpicGames") || /^\[EpicGames\]/.test(parent.title);

/**
 * Whether an issue may have an Epic pull request (#180), from what the list of issues tells: open, not an `[EpicGames]`
 * parent, and with sub-issues, or waiting for them: opened from an issue form that declares the size of the change
 * (#618; `declared`, from scripts/triage/plan.ts declaresSize). reconcile then looks at where the sub-issues are
 * (parentStance).
 */
export function isCandidate(parent: { state: string; title: string; labels: string[]; subIssues: number; declared: boolean }): boolean {
  if (parent.state !== "open" || isEpicGames(parent)) return false;
  return parent.subIssues > 0 || parent.declared;
}

/**
 * The bot's pull request that was closed without merging, when it is the bot's latest (newest first, as `pulls` lists
 * them): the bot does not open another for the parent. Only the bot's pull requests (with MARKER in the body) count. A
 * pull request a person opened on epic/<n> before the bot (4rtofl/Gasho.Epic#69 for #68) and closed is left out, and the
 * bot opens its own.
 */
export function closedBotPull<P extends { body: string | null; merged_at: string | null; state: string }>(pulls: P[]): P | undefined {
  const last = pulls.find((p) => (p.body ?? "").includes(MARKER));
  return last && last.state === "closed" && !last.merged_at ? last : undefined;
}

/**
 * What the bot does with a parent (#180). It keeps a draft pull request on epic/<n> from the time the parent is opened:
 * before it has sub-issues (it declares the size of the change in the issue form, #618) and after, while a sub-issue is in
 * another repository. It closes the draft of an `[EpicGames]` parent, of a parent whose sub-issues all turned out to be
 * in Gasho.Epic (not with `site`, #1761: the pull request is what waits for the site's), and of a parent closed as not
 * planned. A sub-issue the App may not read (refused, #1761) is in another repository: the App reads Gasho.Epic.
 * Anything else (closed as completed, no sub-issues and no declaration: a sub-issue in Gasho.Epic, an issue a bot
 * opened, an old issue) gets no pull request, and an open one fails `epic-acceptance`.
 */
export type Stance = { kind: "handled" } | { kind: "close"; why: string } | { kind: "skip"; why: string };

/**
 * What the bot does with its latest pull request when it was closed without merging (closedBotPull), for a parent it
 * handles (#816). One the bot closed itself (closeDraft: a parent whose sub-issues were all in Gasho.Epic, say) is
 * reopened once the parent has a pull request again, as when a sub-issue in another repository is linked; reconcile
 * opens a new one when it cannot be reopened (the branch is gone). One a person closed stays closed (#68). Who closed
 * it is the `closed_by` of the pull request read as an issue; the bot is the author of its own pull requests. Without
 * `closed_by` (not known), it stays closed too.
 */
export type ClosedStep = { kind: "reopen" } | { kind: "leave"; why: string };

export function closedPullStep(pull: { author: string; closedBy: string | null | undefined }, stance: Stance): ClosedStep {
  if (stance.kind !== "handled") return { kind: "leave", why: `親には PR を開かない：${stance.why}` };
  const by = pull.closedBy ?? "";
  if (!by) return { kind: "leave", why: "誰が閉じたかがわからない" };
  if (!pull.author || by.toLowerCase() !== pull.author.toLowerCase()) return { kind: "leave", why: `${by} が閉じた` };
  return { kind: "reopen" };
}

export function parentStance(parent: { state: string; stateReason?: string | null; title: string; labels: string[]; subRepos: string[]; refused?: number; declared: boolean }): Stance {
  if (isEpicGames(parent)) return { kind: "close", why: "[EpicGames] の親（sub-issue が Gasho.Epic の Issue）には PR を開かない" };
  if (parent.state !== "open") {
    return String(parent.stateReason ?? "").toLowerCase() === "not_planned" ? { kind: "close", why: "親が not planned で閉じた" } : { kind: "skip", why: "親が閉じている" };
  }
  if (parent.refused) return { kind: "handled" };
  if (parent.subRepos.length > 0) {
    return parent.subRepos.every((r) => r === EPIC) && !parent.labels.includes(SITE_LABEL) ? { kind: "close", why: "sub-issue がすべて Gasho.Epic の中にある" } : { kind: "handled" };
  }
  return parent.declared ? { kind: "handled" } : { kind: "skip", why: "sub-issue が無く、テンプレートで変更の大きさを申告してもいない" };
}

/** The submodules in .gitmodules: the path and the repository (the last part of the URL, without .git). */
export function parseGitmodules(text: string): { path: string; repo: string }[] {
  const out: { path: string; repo: string }[] = [];
  for (const block of text.split(/^\[submodule /m).slice(1)) {
    const path = /^\s*path\s*=\s*(.+?)\s*$/m.exec(block)?.[1];
    const url = /^\s*url\s*=\s*(.+?)\s*$/m.exec(block)?.[1];
    if (!path || !url) continue;
    const repo = url.replace(/\.git$/, "").split("/").at(-1)!;
    out.push({ path, repo });
  }
  return out;
}

export interface ClosingPull {
  kind: "pull_request";
  number: number;
  merged: boolean;
  baseRefName: string;
  mergeCommit?: string;
  mergedAt?: string;
  /** Its head: once merged, the one that went in. */
  head?: string;
}

/**
 * Who closed a sub-issue. GitHub sometimes records the merge commit of the closing pull request instead of the pull
 * request itself (#234: Gasho.Daemon#148, closed by #155, has its merge commit as closer); `pulls` are the pull
 * requests that commit belongs to.
 */
export type Closer = ClosingPull | { kind: "commit"; oid: string; pulls?: ClosingPull[] };

export interface SubIssue {
  repo: string;
  number: number;
  title: string;
  state: "OPEN" | "CLOSED";
  stateReason: string | null;
  defaultBranch: string;
  closedAt?: string;
  closer?: Closer;
  /**
   * The open pull requests that close it (#897), read for a parent that waits for an approval only: its Epic pull
   * request points at their heads before they are on main (premerge.ts).
   */
  pulls?: OpenPull[];
  /**
   * The open pull requests of its repository that mention it and are not in pulls (#954): one stacked on another sub
   * PR's branch, whose Closes GitHub does not link. Their bodies are read for a parent that waits for an approval only
   * (premerge.ts stackedOf), and those that close it go into pulls.
   */
  mentioned?: OpenPull[];
  /** More pull requests and issues mention it than were read, so a stacked sub PR of it may be missing (#954). */
  mentionsCut?: boolean;
  /** The pull requests of its repository into its default branch, open or merged, that close it while it is open (site.ts, #1761). */
  closing?: { number: number; merged: boolean; draft: boolean }[];
}

export type Verdict =
  | { kind: "done"; commit: string; at: string; pr: number; head?: string }
  | { kind: "open" }
  | { kind: "excluded" }
  | { kind: "closed_without_merge" };

/** A pull request merged into the default branch, whose merge commit is `commit` when given. */
function mergedInto(p: ClosingPull, branch: string, commit?: string): p is ClosingPull & { mergeCommit: string } {
  return p.merged && !!p.mergeCommit && p.baseRefName === branch && (commit === undefined || p.mergeCommit === commit);
}

/**
 * Where a sub-issue stands. Done: closed by a pull request merged into the repository's default branch (#13), or by
 * the merge commit of one (#234). Not planned: left out. Anything else that is closed (by hand, by a commit pushed to main, as a duplicate) has no merged
 * pull request, and `epic-acceptance` fails until it is closed by one, or as not planned.
 */
export function classify(s: SubIssue): Verdict {
  if (s.state === "OPEN") return { kind: "open" };
  if (s.stateReason === "NOT_PLANNED") return { kind: "excluded" };
  const c = s.closer;
  const p = c?.kind === "commit" ? c.pulls?.find((p) => mergedInto(p, s.defaultBranch, c.oid)) : c;
  if (p && mergedInto(p, s.defaultBranch)) return { kind: "done", commit: p.mergeCommit, at: p.mergedAt ?? s.closedAt ?? "", pr: p.number, ...(p.head ? { head: p.head } : {}) };
  return { kind: "closed_without_merge" };
}

export interface Target {
  path: string;
  repo: string;
  commit: string;
  pr?: number;
  issues: number[];
  /** The commit is the head of an open sub PR, not on main yet (premerge.ts, #897). */
  premerge?: boolean;
}

/** For each submodule with done sub-issues, the commit of the last one merged: main has the earlier ones too. */
export function targets(subs: SubIssue[], submodules: { path: string; repo: string }[]): Target[] {
  const out: (Target & { at: string })[] = [];
  for (const s of subs) {
    const v = classify(s);
    const sm = submodules.find((m) => m.repo === s.repo);
    if (v.kind !== "done" || !sm) continue;
    const had = out.find((t) => t.path === sm.path);
    if (!had) out.push({ path: sm.path, repo: s.repo, commit: v.commit, pr: v.pr, issues: [s.number], at: v.at });
    else {
      had.issues.push(s.number);
      if (v.at > had.at) Object.assign(had, { commit: v.commit, pr: v.pr, at: v.at });
    }
  }
  return out.map(({ at: _, ...t }) => t);
}

export interface Acceptance {
  state: "success" | "pending" | "failure";
  description: string;
}

const ref = (s: SubIssue) => `${s.repo}#${s.number}`;

/** `epic-acceptance`: every sub-issue that counts is done. Not planned ones do not count. */
export function acceptance(subs: SubIssue[]): Acceptance {
  if (subs.length === 0) return { state: "pending", description: "sub-issue がまだ無い（取りかかる人が立てて親につなぐのを待つ）" };
  const verdicts = subs.map((s) => ({ s, v: classify(s) }));
  const counted = verdicts.filter(({ v }) => v.kind !== "excluded");
  const done = counted.filter(({ v }) => v.kind === "done").length;
  const bad = counted.filter(({ v }) => v.kind === "closed_without_merge").map(({ s }) => ref(s));
  if (bad.length > 0) return { state: "failure", description: clip(`main に入った PR なしで閉じた sub-issue がある：${bad.join("・")}`) };
  if (counted.length === 0) return { state: "failure", description: "数に入る sub-issue が無い（すべて対象外）" };
  if (done < counted.length) return { state: "pending", description: `main に入った sub-issue：${done}/${counted.length}` };
  return { state: "success", description: `すべての sub-issue が main に入った（${done}/${counted.length}）` };
}

export function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface Change {
  path: string;
  repo: string;
  from: string;
  to: string;
  pr?: number;
  /** `to` is the head of an open sub PR, not on main yet (#897). */
  premerge?: boolean;
}

const short = (sha: string) => sha.slice(0, 7);
const issueLink = (repo: string, n: number) => (repo === EPIC ? `#${n}` : `${OWNER}/${repo}#${n}`);

/** A sub PR, with why it is not in main yet when that is known (premerge.ts heldUpBy, #1936). */
export function heldRef(p: OpenPull, heldUp: Map<string, string[]> | undefined): string {
  const why = heldUp?.get(`${p.repo}#${p.number}`);
  return `${OWNER}/${p.repo}#${p.number}${why ? `（${why.join("、")}）` : ""}`;
}

/**
 * The note on an open sub-issue in the checklist of a parent that waits for an approval (#897). Approved, what holds its
 * sub PRs up (heldUp, #1936).
 */
function readinessNote(r: Readiness, heldUp?: Map<string, string[]>): string | undefined {
  if (heldUp && (r.kind === "ready" || r.kind === "waiting") && r.pulls.some((p) => heldUp.has(`${p.repo}#${p.number}`))) {
    return `承認済み。main に入るのを待つ：${r.pulls.map((p) => heldRef(p, heldUp)).join("・")}`;
  }
  if (r.kind === "ready") return `マージ前の ${r.pulls.map((p) => `${OWNER}/${p.repo}#${p.number}`).join("・")}。必須のチェックが通った`;
  if (r.kind === "waiting") return r.why;
  return undefined;
}

/** The sub PR a change moves a submodule to, for the commit message and the body: one not on main yet says so (#897). */
const changeRef = (c: Change) => (c.pr ? `（${c.premerge ? "マージ前の " : ""}${OWNER}/${c.repo}#${c.pr}）` : "");

/** The parent's title and number, within 200 characters: a long title is cut, the number stays. */
export function prTitle(parent: { number: number; title: string }): string {
  const title = parent.title.replace(/^\[EpicGames\]\s*/, "");
  const suffix = `（#${parent.number}）`;
  const room = 200 - suffix.length;
  return `${title.length > room ? `${title.slice(0, room - 1)}…` : title}${suffix}`;
}

/**
 * The commit on top of main. Its text depends only on the changes, so the same state makes the same message, and names
 * everything the pull request moves: the head stays while the message is the same (keptBase, #1566, #1806). With no
 * changes the commit is empty: the pull request then shows nothing to merge, not an older state.
 */
export function commitMessage(parent: { number: number; title: string }, changes: Change[], series?: SeriesChange): string {
  if (series) {
    const lines = [`submodule を更新し、系列を ${series.to} にする（#${parent.number}）`, ""];
    lines.push(
      changes.some((c) => c.premerge)
        ? `#${parent.number} の承認を待つあいだ、submodule をマージ前の sub PR の head に向け、アプリの版の系列を ${series.from} から ${series.to} に上げる。`
        : `#${parent.number} の sub-issue の作業が main に入ったので、submodule をそのコミットに進め、アプリの版の系列を ${series.from} から ${series.to} に上げる。`,
      "",
    );
    for (const c of changes) lines.push(`- ${c.path}: ${short(c.from)} → ${short(c.to)}${changeRef(c)}`);
    lines.push(`- ${VERSIONS}: ${series.from} → ${series.to}`);
    return lines.join("\n");
  }
  const pre = changes.some((c) => c.premerge);
  if (changes.length === 0) {
    return `submodule を更新する: 進めるものは無い（#${parent.number}）\n\n#${parent.number} の sub-issue の作業で、main の submodule より先に進めるものは無い。`;
  }
  const lines = [`submodule を更新する: ${changes.map((c) => c.path).join("・")}（#${parent.number}）`, ""];
  lines.push(
    pre
      ? `#${parent.number} の承認を待つあいだ、submodule をマージ前の sub PR の head に向ける（承認のあと、sub PR が main に入ると、そのマージのコミットに進める）。`
      : `#${parent.number} の sub-issue の作業が main に入ったので、submodule をそのコミットに進める。`,
    "",
  );
  for (const c of changes) lines.push(`- ${c.path}: ${short(c.from)} → ${short(c.to)}${changeRef(c)}`);
  return lines.join("\n");
}

/** The commit at the head of epic/<n>. */
export interface Head {
  sha: string;
  tree: string;
  parents: string[];
  message: string;
}

/**
 * The commit of main the head of an open pull request may stay on, draft (#1566) or not (#1806): the one it is on,
 * however far main has moved since, as long as the pull request moves the same things. The ruleset does not ask for a
 * branch up to date with main, so it merges from there. commitMessage names all it moves (each submodule's from and to,
 * and the series'), so the message tells. Undefined when the bot builds the head on main as it is now: in the run that
 * marks the draft ready (leavesDraft), when what it moves changed, and for a head the bot did not write. Whether the bot
 * wrote it, the message alone does not tell (a person can amend the commit and keep it): the head stays only when the
 * commit is on main and isHead says it is what the bot writes on it. Nor does the message tell of the rest of
 * versions.json: main.ts compares that for a pull request that raises the series.
 */
export function keptBase(pr: { leavesDraft: boolean } | undefined, head: Head | undefined, message: string): string | undefined {
  if (!pr || pr.leavesDraft || !head) return undefined;
  return head.parents.length === 1 && head.message === message ? head.parents[0] : undefined;
}

/** Whether the head is the commit the bot writes on base: that one parent, the tree and the message. */
export const isHead = (head: Head | undefined, want: { base: string; tree: string; message: string }): boolean =>
  !!head && head.tree === want.tree && head.parents.length === 1 && head.parents[0] === want.base && head.message === want.message;

/**
 * What the pull request carries along besides its own sub PRs (carry.ts, #239): the section under 「## submodule」,
 * why it does not merge when it carries a sub PR reverted out of main without its revert (revert.ts, #899), and the
 * own sub PRs another Epic pull request put in main first.
 */
export interface CarryText {
  section: string;
  /** The paragraph for 「マージ」 (REVERT_WAIT_NOTE), when it waits for reverts. */
  wait?: string;
  earlier: { repo: string; pr: number; by: number }[];
}

/**
 * A parent that waits for an approval (#897, premerge.ts): where each sub-issue stands before its sub PR is on main
 * (in the order of subs). Whether it is approved, and what is left, `epic-acceptance` says (mergedGate).
 */
export interface PremergeText {
  readiness: Readiness[];
  /** The submodules pointed at a sub PR's head that has not got main's gitlink in it (compare: diverged). */
  diverged: string[];
  /** Why the bot could not put `epic-approved` on the sub PRs (no token, or the App may not write it), when it could not. */
  blocked?: string;
  /**
   * A parent that waits only because open sub PRs loosen `.ael/`, or may (#1202, #2057): those sub PRs, each with why
   * (owner/repo#number：why). Undefined
   * for a parent that waits by its labels.
   */
  ael?: string[];
  /** Approved with what it holds now (#1936): why each sub PR is not in main yet (premerge.ts heldUpBy). */
  heldUp?: Map<string, string[]>;
}

/** The parts of the body that are there only for some pull requests, or only some of the time. */
export interface BodyParts {
  /** The hidden table of the heads and the keys of their content (contentComment in content.ts, #745). */
  content?: string;
  /** What goes into the gitlink with it (carry.ts, #239). */
  carry?: CarryText;
  /** The section of the sub PRs' screenshots (shots.ts, #811). */
  shots?: { section: string; notes?: string };
  /** A parent that waits for an approval (#897): its sub PRs go into main once it is approved. */
  premerge?: PremergeText;
  /** The section of the sub PRs' conditions of completion and their tests (tests-map.ts, #1107). */
  tests?: { section: string };
  /** Of a parent with `site` (site.ts, #1761): its section, and why it does not merge, for 「マージ」. */
  site?: { section: string; wait: string };
  /** The line for the sub-issues the bot could not read (site.ts unreadLine), when there are some. */
  unread?: string;
}

// Issue text is untrusted. Keep GitHub closing keywords, mentions, HTML and bot markers inert.
function description(body: string | null | undefined, shots?: BodyParts["shots"]): string[] {
  const lines: string[] = [];
  function field(title: string, label: string, fallback?: string) {
    const value = formField(body, label) ?? (fallback && formField(body, fallback));
    if (!value) return;
    const text = value.replaceAll("<", "&lt;").replaceAll("@", "@\u200b")
      .replace(/\b(close[sd]?|fix(?:es|ed)?|resolve[sd]?)\b/gi, "$&\u200b")
      .replace(/^ {0,3}(?:`{3,}|~{3,})/gm, "\\$&");
    lines.push(`## ${title}`, "", text, "");
  }
  field("概要", "やりたいこと", "期待したこと");
  field("背景", "背景", "起きたこと");
  field("変更内容", "終わりの条件");
  field("期待する効果", "仮説");
  field("守ること・対象外", "守ること・対象外");
  if (shots?.section) lines.push(shots.section, "");
  field("確かめ方", "確かめ方", "再現の手順");
  return lines;
}

function details(title: string, lines: string[]): string[] {
  return ["<details>", `<summary>${title}</summary>`, "", ...lines, "", "</details>", ""];
}

/** The pull request's body: what closes, the acceptance checklist, what moves (and carries along), and how it is reviewed and merged. */
export function prBody(
  parent: { number: number; title: string; body?: string | null },
  subs: SubIssue[],
  changes: Change[],
  kept: { path: string; why: string }[],
  series?: SeriesChange,
  bump?: string,
  parts: BodyParts = {},
): string {
  const { content, carry, shots, premerge, tests, site, unread } = parts;
  const lines: string[] = [];
  const related = new Set<string>();
  const ael = premerge?.ael?.length ? premerge.ael : undefined;
  if (ael) {
    lines.push(
      `#${parent.number} は ${bump ? `\`bump:${bump}\`` : "`bump:*` が無い Epic"} ですが、\`.ael/\` の禁じる依存を緩めるか、緩めるかどうかを bot が判断できない sub PR（${ael.join("・")}）があるので、承認の要る Epic と同じに扱います。その sub PR は、この PR の承認まで各リポジトリの main に入りません（必須のチェック \`epic-approved\`）。それまで submodule はマージ前の sub PR の head を指し、承認のあと sub PR が main に入ると、そのマージのコミットに進めます。`,
      "",
      "## 受け入れの条件",
      "",
      `sub-issue のすべてに、必須のチェックが通り、変更依頼の残っていない sub PR がそろうと、Draft を外してレビューに進みます。承認のあと、すべての sub-issue が各リポジトリの main に入った PR で閉じると、\`${CONTEXT}\` が通ります。not planned で閉じたものは数えません。`,
      "",
    );
  } else if (premerge) {
    lines.push(
      `#${parent.number} は承認の要る Epic なので、sub PR は、この PR の承認まで各リポジトリの main に入りません（必須のチェック \`epic-approved\`）。それまで submodule はマージ前の sub PR の head を指し、承認のあと sub PR が main に入ると、そのマージのコミットに進めます。`,
      "",
      "## 受け入れの条件",
      "",
      `sub-issue のすべてに、必須のチェックが通り、変更依頼の残っていない sub PR がそろうと、Draft を外してレビューに進みます。承認のあと、すべての sub-issue が各リポジトリの main に入った PR で閉じると、\`${CONTEXT}\` が通ります。not planned で閉じたものは数えません。`,
      "",
    );
  } else {
    lines.push(`#${parent.number} の sub-issue の作業が各リポジトリの main に入ると、submodule をそのコミットに進めます。`, "");
    lines.push("## 受け入れの条件", "", `すべての sub-issue が、各リポジトリの main に入った PR で閉じると、\`${CONTEXT}\` が通ります。not planned で閉じたものは数えません。`, "");
  }
  if (subs.length === 0) lines.push("sub-issue はまだありません。取りかかる人が sub-issue を立てて親につなぐと、10 分ごとの見直しで、ここに並びます。");
  for (const [i, s] of subs.entries()) {
    const v = classify(s);
    const link = issueLink(s.repo, s.number);
    if (v.kind === "done") related.add(`${OWNER}/${s.repo}#${v.pr}`);
    const ready = premerge?.readiness[i];
    if (ready?.kind === "ready" || ready?.kind === "waiting") {
      for (const p of ready.pulls) related.add(`${OWNER}/${p.repo}#${p.number}`);
    }
    const note = premerge && v.kind === "open" ? premerge.readiness[i] && readinessNote(premerge.readiness[i], premerge.heldUp) : undefined;
    if (v.kind === "done") {
      const by = carry?.earlier.find((e) => e.repo === s.repo && e.pr === v.pr)?.by;
      lines.push(`- [x] ${link}：${s.title}（${OWNER}/${s.repo}#${v.pr} で main に入った${by ? `。#${by} で先に main の gitlink に入った` : ""}）`);
    }
    else if (v.kind === "open") lines.push(`- [ ] ${link}：${s.title}${note ? `（${note}）` : ""}`);
    else if (v.kind === "excluded") lines.push(`- ~~${link}：${s.title}~~（not planned で閉じたので、数えない）`);
    else lines.push(`- [ ] ${link}：${s.title}（閉じたが、main に入った PR が無い。PR で閉じ直すか、not planned にする）`);
  }
  if (unread) lines.push(unread);
  const modules = ["## submodule", ""];
  if (changes.length === 0) modules.push("進めるものはありません。");
  else {
    modules.push("| パス | 今 | 更新後 |", "|---|---|---|");
    for (const c of changes) {
      const compare = `https://github.com/${OWNER}/${c.repo}/compare/${c.from}...${c.to}`;
      modules.push(`| ${c.path} | \`${short(c.from)}\` | [\`${short(c.to)}\`](${compare})${changeRef(c)} |`);
    }
  }
  for (const k of kept) modules.push(`- ${k.path} は進めない：${k.why}`);
  for (const d of premerge?.diverged ?? []) {
    modules.push(`- ${d} は、main の gitlink のコミットを含まない sub PR の head を指しています（sub PR に main を取り込むと含みます）。マージのときは main のマージのコミットに進めるので、出るものには影響しません。`);
  }
  if (carry?.section) modules.push("", carry.section);
  if (series) {
    modules.push("", "## 版の系列", "");
    modules.push(`\`${VERSIONS}\` の系列を ${series.from} から ${series.to} に上げます。マージすると、gasho-daemon・gasho-hub の次のリリースが ${series.to}.0 になります（変更の無いリポジトリも出します）。`);
  }
  if (shots?.notes) lines.push("", shots.notes);
  if (site) lines.push("", site.section);
  lines.push("", "## マージ", "");
  if (premerge) {
    lines.push(
      "この PR は Draft で開き、sub-issue のすべてに、必須のチェック（`epic-approved` を除く）が通り、変更依頼（Request changes）の残っていない sub PR がそろうと、bot が Draft を外してレビューに進めます。Approve の前に、sub PR が Draft に戻るか変更依頼が付くと、この PR も Draft に戻し、直るとまたレビューを依頼します。同じリポジトリに sub PR が 2 つ以上あるときは積みます（後の sub PR の base を前の sub PR のブランチにする）。submodule は、いちばん上の sub PR の head を指します。",
      `承認されると、bot が${ael ? " `.ael/` を緩めうる" : ""} sub PR の \`epic-approved\` を通し、sub PR は自動マージで下から順に各リポジトリの main に入ります。すべて入ると、bot が submodule を main のマージのコミットに進め、\`${CONTEXT}\` が通ってマージします。submodule がマージ前の sub PR を指すあいだは、\`${CONTEXT}\` は通りません。`,
    );
    if (premerge.blocked) lines.push(`**承認済みですが、sub PR を main に入れられずに待っています**：${premerge.blocked}。直ると、bot が次に動いたとき（10 分ごとの見直しでも）に続けます。`);
  } else lines.push("この PR は Draft で開き、sub-issue がすべて main に入ると、bot が Draft を外します。");
  const asBump = bump ? `\`bump:${bump}\`` : "`bump:*` がまだ無い";
  // A bump:patch parent that waits for its sub PRs that may loosen `.ael/` (#1202)
  const aelOnly = !!ael && !needsApproval(bump);
  if (!needsApproval(bump) && !ael) lines.push(`\`bump:patch\` なので、Draft が外れたあと、必須のチェック（\`scripts\`・\`${CONTEXT}\`）が通ると自動でマージします。`);
  else {
    const why = aelOnly ? "`.ael/` を緩めうる sub PR があるので" : `${asBump}${bump ? " な" : ""}ので`;
    lines.push(
      `${why}、sub-issue がすべて${premerge ? "そろう" : " main に入る"}と、bot が CODEOWNERS にレビューを依頼します。\`${CONTEXT}\` は、今の中身に CODEOWNERS の Approve が付くまで通りません。自動マージは有効にしておくので、Approve が付くとマージします。`,
      premerge ? SAME_DIFF : SAME_CONTENT,
    );
  }
  if (carry?.wait) lines.push(carry.wait);
  if (tests) lines.push(`完了の条件と試験の対応が足りない sub PR があると、ほかの条件がそろっても \`${CONTEXT}\` は通りません（上の「完了の条件と試験」）。`);
  if (site) lines.push(site.wait);
  lines.push(`止めたいときは、この PR に \`${HOLD_LABEL}\` のラベルを付けます（Draft を外さず、自動マージも外します）。外すと、bot が次に動いたときに戻ります。`);
  lines.push(
    "",
    "<sub>このブランチは bot（scripts/epic）が作り直すので、手で push しないでください。sub-issue を手でつないだときは、10 分ごとの見直しで拾います。すぐにやり直すなら、Actions の「Epic」を手で動かします。</sub>",
    "",
  );
  const links = related.size ? ["## 関連する変更", "", ...Array.from(related, (ref) => `- ${ref}`), ""] : [];
  const operations = [
    ...(tests ? details("完了の条件と試験", [tests.section]) : []),
    ...details("submodule の更新と一緒に入る変更", modules),
    ...details("レビューとマージの状況", lines),
    ...(content ? [content, ""] : []),
  ];
  const render = (intro: string[]) => [MARKER, ...intro, `Closes #${parent.number}`, "", ...links, ...operations].join("\n");
  const body = render(description(parent.body, shots));
  // A long issue must not crowd out the bot's state at the end of the PR.
  return body.length <= 65536 ? body : render([`変更の詳細は #${parent.number} を参照してください。`, "", ...description(null, shots)]);
}

/** How an approval is counted across the bot building the pull request again (#745), for the body. */
const SAME_CONTENT =
  "中身は、main に入った sub PR と、それぞれのマージのコミットの組です。main が進んで bot が PR を作り直しても、中身が同じなら、前のコミットへの Approve を数えます。中身が変わったら、Approve し直します。";

/** The same for a parent that waits for an approval (#897): the content is the sub PRs' diffs (content.ts diffKey), and Chusai may change them (solved.ts, #1939). */
const SAME_DIFF =
  "中身は、sub PR ごとの差分（足した行と消した行）の組です。Chusai などが衝突せずに main を取り込んでも、sub PR が main に入っても、中身が同じなら、前のコミットへの Approve を数えます。Approve のあとに sub PR へ push したのが Chusai だけなら、衝突を解いて差分が変わっても、前の Approve を数えます（解いたコミットは、この PR のコメントに並べます）。Chusai のほかの人や bot が push して差分が変わったら、Approve し直します。";

/** What the bot does about auto-merge on its open pull request (#81, #180). */
export type AutoMergeStep = { kind: "enable" } | { kind: "disable"; why: string } | { kind: "leave"; why: string };

/**
 * The bot turns on auto-merge (squash) on its own pull request whenever it is off, once the pull request is out of
 * draft, so that it merges once the required checks (`scripts` and `epic-acceptance`) pass, with no one looking. For a
 * bump:minor or bump:major parent, `epic-acceptance` waits for an approval too (gate). It leaves it alone when someone
 * turned it on already (a person's choice of method stays), while the pull request is a draft (the bot marks it ready
 * once every sub-issue is on main), and when the head is not the commit the bot just put there (another push came; the
 * next run sees it). The `hold` label holds the pull request back: no auto-merge, and auto-merge on already is turned off.
 */
export function autoMergeStep(pr: { draft: boolean; hold?: boolean; headSha: string; autoMergeBy?: string | null; autoMerge: boolean }, botHead: string): AutoMergeStep {
  if (pr.hold) return pr.autoMerge ? { kind: "disable", why: `\`${HOLD_LABEL}\` のラベルがある` } : { kind: "leave", why: `\`${HOLD_LABEL}\` のラベルがある` };
  if (pr.draft) return { kind: "leave", why: "Draft である" };
  if (pr.autoMerge) return { kind: "leave", why: `自動マージは、もう有効（${pr.autoMergeBy ?? "だれか"}）` };
  if (pr.headSha !== botHead) return { kind: "leave", why: `head が bot の置いたコミット（${short(botHead)}）でない` };
  return { kind: "enable" };
}

/** Whether the bot marks its draft ready for review (#180): every sub-issue that counts is on main, and no `hold`. */
export const markReady = (pr: { draft: boolean; hold: boolean }, subs: Acceptance) => pr.draft && !pr.hold && subs.state === "success";

/**
 * Whether the bot turns its pull request back into a draft (#1936): it asked for the review, no approval stands, and a
 * sub PR went back to draft or got a request for changes (premerge.ts brokenOf). With `hold` too: markReady waits for the
 * label to go.
 */
export const backToDraft = (pr: { draft: boolean }, broken: boolean, approved: boolean) => !pr.draft && broken && !approved;

/** The users the CODEOWNERS on main gives every file: the last rule for `*`. Teams are left out. */
export function parseCodeowners(text: string): string[] {
  let owners: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    const [pattern, ...rest] = line.split(/\s+/);
    if (pattern !== "*" && pattern !== "/*" && pattern !== "**") continue;
    owners = rest.filter((o) => /^@[A-Za-z0-9-]+$/.test(o)).map((o) => o.slice(1));
  }
  return owners;
}

export interface Review {
  user: string;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING */
  state: string;
  commit: string;
}

export type Approval = { kind: "approved"; by: string } | { kind: "changes_requested"; by: string } | { kind: "waiting" };

/**
 * Whether a code owner approved what the pull request holds now: the latest review (in order, as GitHub lists them) of
 * each code owner that is not a comment. A request for changes from any of them stands until they review again; an
 * approval of an earlier commit counts only when current says it holds the same (content.ts sameContent, #745; by
 * default, only the head counts).
 */
export function approvalOf(reviews: Review[], owners: string[], head: string, current: (commit: string) => boolean = (c) => c === head): Approval {
  const latest = new Map<string, Review>();
  for (const r of reviews) {
    const user = r.user.toLowerCase();
    if (!owners.some((o) => o.toLowerCase() === user) || r.state === "COMMENTED" || r.state === "PENDING") continue;
    latest.set(user, r);
  }
  const all = [...latest.values()];
  const changes = all.find((r) => r.state === "CHANGES_REQUESTED");
  if (changes) return { kind: "changes_requested", by: changes.user };
  const approved = all.find((r) => r.state === "APPROVED" && current(r.commit));
  return approved ? { kind: "approved", by: approved.user } : { kind: "waiting" };
}

/** `epic-acceptance` with the approval: for bump:minor and bump:major, success waits for a code owner's approval (#180). */
export function gate(subs: Acceptance, need: boolean, approval: Approval, owners: string[]): Acceptance {
  if (!need || subs.state !== "success") return subs;
  if (approval.kind === "approved") return { state: "success", description: clip(`${subs.description}。@${approval.by} が Approve した`) };
  if (approval.kind === "changes_requested") return { state: "pending", description: clip(`@${approval.by} が変更を求めた。その人が Approve し直すと通る`) };
  if (owners.length === 0) return { state: "pending", description: "Approve が要るが、CODEOWNERS に人がいない" };
  return { state: "pending", description: clip(`今の中身への CODEOWNERS（${owners.map((o) => `@${o}`).join("・")}）の Approve を待つ`) };
}

/** The code owners the bot asks for a review: those not asked already and with no review of what it holds now (current). */
export function reviewersToRequest(owners: string[], requested: string[], reviews: Review[], head: string, current: (commit: string) => boolean = (c) => c === head): string[] {
  const lower = (s: string) => s.toLowerCase();
  return owners.filter(
    (o) => !requested.some((r) => lower(r) === lower(o)) && !reviews.some((r) => lower(r.user) === lower(o) && current(r.commit) && r.state !== "PENDING"),
  );
}

/** One GraphQL query for the assignees of the sub PRs (#1029). */
export function assigneesQuery(pulls: { repo: string; number: number }[]): string {
  const repos = [...new Set(pulls.map((p) => p.repo))];
  const parts = repos.map((repo, i) => {
    const items = pulls.filter((p) => p.repo === repo).map((p) => `p${p.number}: pullRequest(number: ${p.number}) { assignees(first: 10) { nodes { login } } }`);
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${items.join("\n      ")}\n    }`;
  });
  return `query SubPullAssignees {\n    ${parts.join("\n    ")}\n  }`;
}

/** The logins assigneesQuery answered, in the order of the sub PRs; one it could not find has none. */
export function parseAssignees(data: any, pulls: { repo: string; number: number }[]): string[] {
  const repos = [...new Set(pulls.map((p) => p.repo))];
  return pulls.flatMap((p) => ((data?.[`r${repos.indexOf(p.repo)}`]?.[`p${p.number}`]?.assignees?.nodes ?? []) as any[]).map((n) => n?.login).filter((l): l is string => typeof l === "string" && l !== ""));
}

/**
 * Whom the bot assigns its pull request to (#1029): the sub PRs' assignees it has not got yet, each once (GitHub's logins
 * compare without case). It never takes anyone off, so the assignees a person put there stay.
 */
export function assigneesToAdd(have: string[], wanted: string[]): string[] {
  const lower = (s: string) => s.toLowerCase();
  const out: string[] = [];
  for (const w of wanted) if (![...have, ...out].some((h) => lower(h) === lower(w))) out.push(w);
  return out;
}

/**
 * Whether GitHub refused auto-merge because the pull request can be merged already (the required checks passed): then
 * the bot merges it now, as scripts/sub-pr does.
 */
export const mergeableNow = (error: unknown) => /\b(clean|unstable|has_hooks) status\b/i.test(String(error));

/**
 * Which parents a run works out (#91). A run whose event says what changed works out only the parents it touches, so
 * that a burst of events does not use up the App's rate limit: one parent issue opened, closed or relabeled is that
 * parent and the parent it hangs under; a sub-issue's notice (repository_dispatch from the Worker
 * infra/github-events, which carries only the repository
 * and the number) is the sub-issue's parent, looked up on GitHub; CI on epic/<n> is
 * parent n; main moving is the parents with an open pull request, which are rebuilt on the new main (one that moves the
 * same things keeps its head, keptBase). Only the
 * workflow_dispatch with no issue (the Cloudflare Worker every 10 minutes, or a person) works out every parent: it also
 * picks up what the others left (a run cancelled while waiting, a run that hit the rate limit, a sub-issue linked by hand).
 */
export type Scope =
  | { kind: "all"; why: string }
  | { kind: "parents"; parents: number[]; why: string }
  /** The issue itself if it is in Gasho.Epic, and its parent in Gasho.Epic. parentUrl undefined: look the parent up. */
  | { kind: "issue"; repo: string; number: number; parentUrl?: string | null; why: string }
  | { kind: "open-pulls"; why: string }
  | { kind: "none"; why: string };

const isIssueNumber = (n: unknown) => Number.isInteger(n) && (n as number) > 0;

export function scopeOf(name: string, event: any): Scope {
  switch (name) {
    case "issues": {
      const issue = event.issue;
      const parentUrl = issue && "parent_issue_url" in issue ? (issue.parent_issue_url ?? null) : undefined;
      return { kind: "issue", repo: EPIC, number: issue.number, parentUrl, why: `#${issue.number} ${event.action}` };
    }
    case "repository_dispatch": {
      const { repo, number } = event.client_payload ?? {};
      if (typeof repo !== "string" || !/^[A-Za-z0-9._-]+$/.test(repo) || !isIssueNumber(number)) {
        return { kind: "none", why: `a notice the bot cannot read: ${JSON.stringify(event.client_payload ?? null)}` };
      }
      return { kind: "issue", repo, number, why: `from ${repo}#${number}` };
    }
    case "workflow_run": {
      const run = event.workflow_run;
      const parent = parentOfBranch(String(run?.head_branch ?? ""));
      const why = `${run?.head_branch} at ${String(run?.head_sha ?? "").slice(0, 7)}`;
      return parent === undefined ? { kind: "none", why: `${why}: not a branch of the bot` } : { kind: "parents", parents: [parent], why };
    }
    case "pull_request_review":
    case "pull_request": {
      // An approval (or a dismissed one) and the `hold` label on an Epic pull request (#180)
      const pr = event.pull_request;
      const parent = pr?.head?.repo?.full_name === `${OWNER}/${EPIC}` ? parentOfBranch(String(pr?.head?.ref ?? "")) : undefined;
      const why = `${name} ${event.action} on #${pr?.number} (${pr?.head?.ref})`;
      return parent === undefined ? { kind: "none", why: `${why}: not a branch of the bot` } : { kind: "parents", parents: [parent], why };
    }
    case "push":
      return { kind: "open-pulls", why: `main at ${String(event.after ?? "").slice(0, 7)}` };
    case "workflow_dispatch": {
      const input = String(event.inputs?.issue ?? "").trim();
      if (!input) return { kind: "all", why: "workflow_dispatch (every 10 minutes, or by hand)" };
      const n = Number(input.replace(/^#/, ""));
      return isIssueNumber(n) ? { kind: "parents", parents: [n], why: `workflow_dispatch for #${n}` } : { kind: "none", why: `not an issue number: ${input}` };
    }
    default:
      return { kind: "all", why: name };
  }
}

/** The number of an issue in Gasho.Epic from its API URL (a parent_issue_url), or undefined for any other repository. */
export function epicIssueOfUrl(url: string | null | undefined): number | undefined {
  const m = /\/repos\/([^/]+)\/([^/]+)\/issues\/([1-9][0-9]*)$/.exec(url ?? "");
  return m && m[1] === OWNER && m[2] === EPIC ? Number(m[3]) : undefined;
}

/** The parents of an issue scope, in order and without repeats: the issue itself (in Gasho.Epic only), then its parent. */
export function issueParents(scope: { repo: string; number: number }, parent: number | undefined): number[] {
  const out = scope.repo === EPIC ? [scope.number] : [];
  if (parent !== undefined && !out.includes(parent)) out.push(parent);
  return out;
}

