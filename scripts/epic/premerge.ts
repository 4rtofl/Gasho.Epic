// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The Epic pull request of a parent that waits for an approval, before its sub PRs are on main (4rtofl/Gasho.Epic#894,
// #897). The sub PRs of such a parent (scripts/lib/epic-approval.ts approvalNeeded) stay out of the repositories' main
// until the Epic pull request is approved: the required check `epic-approved` holds them back (#896 puts it on them as
// pending). Meanwhile the Epic pull request points each submodule at the head of the open sub PRs, so that the
// review reads them:
//
// - The sub PRs of one parent in one repository are stacked: the base of the first is the default branch, the base of
//   each later one the branch of the one before (stacksOf). The submodule points at the head of the top one. Two or more
//   on the default branch, or a chain that does not hold together, wait, with what to do in the body.
// - A sub-issue is ready (readiness) when it is on main already, or when its open sub PR is out of draft, stacked as
//   above, the checks the repository requires on it (but `epic-approved`) passed, no request for changes is left on it
//   (#1936), and Chusai is not asking a person on its head. Once every sub-issue that counts is ready, the bot marks the
//   Epic pull request ready and asks for the review as it did once every sub-issue was on main. A conflict with main does
//   not count: Chusai resolves it after the approval (#1932). Nor does Chusai's request for changes when it failed on its
//   own side (#1962), which leaves the conflict as it was.
// - Asked and not approved yet, a sub PR that goes back to draft or gets a request for changes (brokenOf) turns the Epic
//   pull request back into a draft, and the review is asked for again once that is mended (#1936). Checks that run again
//   do not: they would turn it back and forth.
// - Once approved, the bot puts `epic-approved` on the sub PRs as success (scripts/sub-pr's approveSubPr), and their
//   auto-merge takes them into main, from the bottom of each stack up. Once every sub-issue is on main, the submodules
//   point at the merge commits on main, as before, and `epic-acceptance` passes (mergedGate). It never passes while a
//   submodule points at a sub PR's head, whatever else passes. A request for changes that comes after the approval holds
//   its own sub PR only (GitHub does); the others go on. What each one left waits for (heldUpBy) shows meanwhile.
//
// GitHub links a pull request's Closes to its sub-issue only when the base is the default branch (#954): a stacked sub
// PR is found from the pull requests that mention the sub-issue (SubIssue.mentioned), whose bodies are read here
// (bodiesQuery) for a parent that waits for an approval, and counted when their closing keywords name the sub-issue
// (stackedOf, with scripts/lib/closing.ts). A sub-issue mentioned more often than was read waits: one of its sub PRs may
// be among those not read.
//
// No GitHub here: main.ts does the reading and writing. Tested in premerge.test.ts.

import { closesIn } from "../lib/closing.ts";
import { EPIC_APPROVED, isBot } from "../sub-pr/run.ts";
import { CHUSAI_SKIP_LABEL, HOLD_LABEL, OWNER, classify, clip, heldRef, targets, type Acceptance, type SubIssue, type Target } from "./plan.ts";
import { isChusai } from "./solved.ts";

export { EPIC_APPROVED };

/** An open pull request that closes a sub-issue, in the sub-issue's repository. */
export interface OpenPull {
  repo: string;
  number: number;
  draft: boolean;
  /** The head commit. */
  head: string;
  /** The head branch. */
  headRef: string;
  /** The base branch. */
  base: string;
}

/** What the bot reads about a sub PR's head. */
export interface HeadState {
  /** The check runs and the statuses on the head, by name, as success, pending or failure. */
  checks: { name: string; state: "success" | "pending" | "failure" }[];
  /** `epic-approved` on the head as it is now. */
  approved?: { state: string; description: string };
  /** Chusai asked a person about this head (its comment `<!-- chusai state=needs-human head=<head> ... -->`). */
  chusai: boolean;
  /** The sub PR has the `hold` label (#1449): it stays out of main, approved or not, until a person takes the label off. */
  hold?: boolean;
  /** Someone asked for changes on it and has not taken that back (GitHub's `reviewDecision`, #1936), Chusai's own failure aside. */
  changesRequested?: boolean;
  /**
   * Chusai's request for changes says that it failed on its own side (#1962). That holds no review back: it leaves the
   * conflict as it was, for Chusai to solve after the approval.
   */
  chusaiFailed?: boolean;
  /** It conflicts with its base (GitHub's `mergeable`, #1936); not known while GitHub works it out. */
  conflict?: boolean;
  /** GitHub has not worked out yet whether it conflicts (#1938). */
  conflictUnknown?: boolean;
  /** It has chusai:skip on: put there by this bot, or by someone else (or not known who) (#1938). */
  skip?: "bot" | "other";
}

/** The open sub PRs of a parent in one repository, bottom first, or why they do not hold together. */
export interface Stack {
  repo: string;
  pulls: OpenPull[];
  problem?: string;
}

const pullRef = (p: { repo: string; number: number }) => `${OWNER}/${p.repo}#${p.number}`;
const counts = (s: SubIssue) => classify(s).kind === "open";

/** The open sub PRs of the open sub-issues that count, each once. */
export function openPullsOf(subs: SubIssue[]): OpenPull[] {
  const out: OpenPull[] = [];
  for (const s of subs) {
    if (!counts(s)) continue;
    for (const p of s.pulls ?? []) if (p.repo === s.repo && !out.some((o) => o.repo === p.repo && o.number === p.number)) out.push(p);
  }
  return out;
}

// ---- The stacked sub PRs GitHub does not link (#954) ----

/** The pull requests that mention an open sub-issue that counts, and may close it from their body, each once. */
export function mentionedOf(subs: SubIssue[]): OpenPull[] {
  const out: OpenPull[] = [];
  for (const s of subs) {
    if (!counts(s)) continue;
    for (const p of s.mentioned ?? []) if (p.repo === s.repo && !out.some((o) => o.repo === p.repo && o.number === p.number)) out.push(p);
  }
  return out;
}

/** One GraphQL query for the bodies of the pull requests (mentionedOf). */
export function mentionedQuery(pulls: OpenPull[]): string {
  const repos = [...new Set(pulls.map((p) => p.repo))].filter((r) => NAME.test(r));
  const parts = repos.map((repo, i) => {
    const prs = pulls.filter((p) => p.repo === repo && Number.isInteger(p.number)).map((p) => `p${p.number}: pullRequest(number: ${p.number}) { number body }`);
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") { ${prs.join(" ")} }`;
  });
  return `query StackedBodies {\n    ${parts.join("\n    ")}\n  }`;
}

/** Reads the answer to mentionedQuery: each body by `<repo>#<number>`, none for a pull request that is gone. */
export function parseMentioned(data: any, pulls: OpenPull[]): Map<string, string> {
  const repos = [...new Set(pulls.map((p) => p.repo))].filter((r) => NAME.test(r));
  const out = new Map<string, string>();
  for (const p of pulls) {
    const node = data?.[`r${repos.indexOf(p.repo)}`]?.[`p${p.number}`];
    if (node && node.number === p.number) out.set(key(p), String(node.body ?? ""));
  }
  return out;
}

/**
 * The sub-issue's pull requests with the stacked ones (#954): pulls, then each mentioned pull request whose body closes
 * it, by `#N` or `owner/<its repository>#N`. What GitHub linked stays, whatever the body says.
 */
export function stackedOf(s: SubIssue, bodies: Map<string, string>): OpenPull[] {
  const out = [...(s.pulls ?? [])];
  for (const p of s.mentioned ?? []) {
    if (p.repo !== s.repo || out.some((o) => o.repo === p.repo && o.number === p.number)) continue;
    if (closesIn(bodies.get(key(p)), `${OWNER}/${s.repo}`).includes(s.number)) out.push(p);
  }
  return out;
}

/** The stacks of the open sub PRs, a repository each (stacksOf above). */
export function stacksOf(subs: SubIssue[]): Stack[] {
  const pulls = openPullsOf(subs);
  const out: Stack[] = [];
  for (const repo of [...new Set(pulls.map((p) => p.repo))]) {
    const mine = pulls.filter((p) => p.repo === repo);
    const main = subs.find((s) => s.repo === repo)?.defaultBranch ?? "main";
    out.push(stackOf(repo, mine, main));
  }
  return out;
}

function stackOf(repo: string, pulls: OpenPull[], main: string): Stack {
  const refs = (ps: OpenPull[]) => ps.map((p) => `#${p.number}`).join("・");
  const bottoms = pulls.filter((p) => p.base === main);
  if (bottoms.length === 0) return { repo, pulls, problem: `${refs(pulls)} の base が ${main} でも、この Epic のほかの sub PR のブランチでもない` };
  if (bottoms.length > 1) {
    return { repo, pulls, problem: `${refs(bottoms)} の base がどれも ${main}。積んでください（後の sub PR の base を、前の sub PR のブランチにする）` };
  }
  const chain = [bottoms[0]];
  for (;;) {
    const next = pulls.filter((p) => p.base === chain.at(-1)!.headRef);
    if (next.length > 1) return { repo, pulls, problem: `${refs(next)} がどれも #${chain.at(-1)!.number} の上にある。1 列に積んでください` };
    if (next.length === 0 || chain.includes(next[0])) break;
    chain.push(next[0]);
  }
  const off = pulls.filter((p) => !chain.includes(p));
  if (off.length > 0) return { repo, pulls, problem: `${refs(off)} の base が、この Epic の sub PR の積み（${refs(chain)}）につながらない` };
  return { repo, pulls: chain };
}

/**
 * Where each submodule points: for a repository with a stack that holds together and is out of draft, the head of its
 * top sub PR (premerge); for the others, the merge commit of the last sub PR on main (targets in plan.ts).
 */
export function premergeTargets(subs: SubIssue[], submodules: { path: string; repo: string }[], stacks: Stack[]): Target[] {
  const out = targets(subs, submodules);
  for (const st of stacks) {
    if (st.problem || st.pulls.some((p) => p.draft)) continue;
    const sm = submodules.find((m) => m.repo === st.repo);
    if (!sm) continue;
    const top = st.pulls.at(-1)!;
    const issues = subs.filter((s) => s.repo === st.repo && classify(s).kind !== "excluded").map((s) => s.number);
    const t: Target = { path: sm.path, repo: st.repo, commit: top.head, pr: top.number, issues, premerge: true };
    const i = out.findIndex((o) => o.path === sm.path);
    if (i >= 0) out[i] = t;
    else out.push(t);
  }
  return out;
}

/** The contexts a repository's rules require on its default branch (GET rules/branches/<branch>), `epic-approved` left out. */
export function requiredOf(rules: unknown): string[] {
  const out: string[] = [];
  for (const r of Array.isArray(rules) ? rules : []) {
    if (r?.type !== "required_status_checks") continue;
    for (const c of r?.parameters?.required_status_checks ?? []) {
      const name = c?.context;
      if (typeof name === "string" && name !== EPIC_APPROVED && !out.includes(name)) out.push(name);
    }
  }
  return out;
}

/**
 * Whether the checks a repository requires (but `epic-approved`) passed on a head. With none read (the rules could not
 * be read, or require nothing), every check on the head but `epic-approved` counts, and at least one must be there.
 */
export function checksOf(required: string[] | undefined, h: HeadState): { state: "success" | "pending" | "failure"; why?: string } {
  const checks = h.checks.filter((c) => c.name !== EPIC_APPROVED);
  const names = required && required.length > 0 ? required : [...new Set(checks.map((c) => c.name))];
  if (names.length === 0) return { state: "pending", why: "チェックがまだ無い" };
  const failed: string[] = [];
  const waiting: string[] = [];
  for (const n of names) {
    const last = checks.filter((c) => c.name === n).at(-1);
    if (!last || last.state === "pending") waiting.push(n);
    else if (last.state === "failure") failed.push(n);
  }
  if (failed.length > 0) return { state: "failure", why: `必須のチェックが落ちた：${failed.join("・")}` };
  if (waiting.length > 0) return { state: "pending", why: `必須のチェックを待つ：${waiting.join("・")}` };
  return { state: "success" };
}

/** Where a sub-issue stands before its sub PR is on main. */
export type Readiness =
  | { kind: "done" }
  | { kind: "excluded" }
  | { kind: "closed_without_merge" }
  | { kind: "ready"; pulls: OpenPull[] }
  /** changes: those of its sub PRs with a request for changes left (#1936); rest: what else it waits for, if anything. */
  | { kind: "waiting"; why: string; pulls: OpenPull[]; changes?: OpenPull[]; rest?: string };

const key = (p: { repo: string; number: number }) => `${p.repo}#${p.number}`;

/**
 * Each sub-issue's readiness (readiness above), in the order of subs. Lenient, for one approved already (#1936): the
 * requests for changes do not count.
 */
export function readinessOf(subs: SubIssue[], stacks: Stack[], heads: Map<string, HeadState>, required: Map<string, string[] | undefined>, lenient = false): Readiness[] {
  const restOf = (s: SubIssue, pulls: OpenPull[]): string | undefined => {
    if (s.mentionsCut) return `${OWNER}/${s.repo}#${s.number} を参照する PR と Issue が多く、積んだ sub PR を読み切れない`;
    if (pulls.length === 0) return "sub PR がまだ無い";
    const st = stacks.find((x) => x.repo === s.repo);
    if (st?.problem) return st.problem;
    for (const p of pulls) {
      if (p.draft) return `${pullRef(p)} が Draft`;
      const h = heads.get(key(p));
      if (!h) return `${pullRef(p)} のチェックを読めていない`;
      if (h.chusai) return `${pullRef(p)} で Chusai が main の取り込みに人の判断を求めている`;
      const c = checksOf(required.get(s.repo), h);
      if (c.state !== "success") return `${pullRef(p)}：${c.why}`;
    }
    return undefined;
  };
  return subs.map((s): Readiness => {
    const v = classify(s);
    if (v.kind !== "open") return { kind: v.kind };
    const pulls = (s.pulls ?? []).filter((p) => p.repo === s.repo);
    const rest = restOf(s, pulls);
    const changes = lenient ? [] : pulls.filter((p) => heads.get(key(p))?.changesRequested);
    if (changes.length > 0) return { kind: "waiting", why: `${changes.map(pullRef).join("・")} に変更依頼が残っている${rest ? `。${rest}` : ""}`, pulls, changes, rest };
    return rest ? { kind: "waiting", why: rest, pulls, rest } : { kind: "ready", pulls };
  });
}

/** Whether what the review was asked for no longer holds (#1936): a sub PR went back to draft, or got a request for changes. */
export const brokenOf = (pulls: OpenPull[], heads: Map<string, HeadState>) => pulls.some((p) => p.draft || heads.get(key(p))?.changesRequested);

/**
 * Why each open sub PR of an approved parent is not in main yet (#1936), by `<repo>#<number>`; one that waits for nothing
 * known here (its auto-merge, the one below it in the stack) is left out. Named: with the names of the checks, for the
 * body; without, for the 140 letters of a status.
 */
export function heldUpBy(subs: SubIssue[], heads: Map<string, HeadState>, required: Map<string, string[] | undefined>, named = false): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of openPullsOf(subs)) {
    const h = heads.get(key(p));
    const main = subs.find((s) => s.repo === p.repo)?.defaultBranch ?? "main";
    const why: string[] = [];
    if (p.draft) why.push("Draft");
    if (h?.hold) why.push(`\`${HOLD_LABEL}\` のラベルがある`);
    if (h?.conflict) why.push(`${p.base === main ? "main" : "下の sub PR"} と衝突している`);
    if (h?.changesRequested) why.push("変更依頼が残っている");
    if (h?.chusaiFailed) why.push("Chusai が衝突を解けなかった（Chusai の側の失敗）");
    if (h?.chusai) why.push("Chusai が人の判断を求めている");
    const c = h ? checksOf(required.get(p.repo), h) : undefined;
    if (!c) why.push("チェックを読めていない");
    else if (c.state !== "success") why.push(named ? c.why! : c.state === "failure" ? "必須のチェックが落ちた" : "必須のチェックを待っている");
    if (why.length > 0) out.set(key(p), why);
  }
  return out;
}

/**
 * Like acceptance() in plan.ts, for a parent that waits for an approval: every sub-issue that counts is on main or
 * ready. Success here marks the Epic pull request ready and starts the review; it is not `epic-acceptance` yet
 * (mergedGate).
 */
export function readiness(subs: SubIssue[], r: Readiness[]): Acceptance {
  if (subs.length === 0) return { state: "pending", description: "sub-issue がまだ無い（取りかかる人が立てて親につなぐのを待つ）" };
  const bad = subs.filter((_, i) => r[i].kind === "closed_without_merge").map((s) => `${s.repo}#${s.number}`);
  if (bad.length > 0) return { state: "failure", description: clip(`main に入った PR なしで閉じた sub-issue がある：${bad.join("・")}`) };
  const counted = r.filter((x) => x.kind !== "excluded");
  if (counted.length === 0) return { state: "failure", description: "数に入る sub-issue が無い（すべて対象外）" };
  const done = counted.filter((x) => x.kind === "done").length;
  const ready = counted.filter((x) => x.kind === "ready").length;
  if (done + ready < counted.length) {
    // Every sub PR with a request for changes left (#1936), then the first other thing waited for
    const waiting = r.filter((x) => x.kind === "waiting");
    const changes = [...new Set(waiting.flatMap((x) => x.changes ?? []).map(pullRef))];
    const why = [changes.length > 0 ? `変更依頼が残っている：${changes.join("・")}` : undefined, waiting.find((x) => x.rest)?.rest].filter(Boolean).join("。");
    return { state: "pending", description: clip(`そろった sub-issue：${done + ready}/${counted.length}${why ? `（${why}）` : ""}`) };
  }
  if (ready === 0) return { state: "success", description: `すべての sub-issue が main に入った（${done}/${counted.length}）` };
  return { state: "success", description: clip(`すべての sub-issue に sub PR がそろった（${done + ready}/${counted.length}。マージ前 ${ready}）`) };
}

/**
 * `epic-acceptance` of a parent that waits for an approval, from what the gates made of readiness (a): while a sub-issue
 * is not on main (merged), or a submodule points at a sub PR's head (premerge), it does not pass. Approved (all but the
 * merge passes), it says the sub PRs are going into main (goingIn).
 */
export function mergedGate(a: Acceptance, merged: Acceptance, premerge: boolean, left: OpenPull[], why?: Map<string, string[]>): Acceptance {
  if (a.state === "failure") return a;
  if (merged.state === "success" && !premerge) return a;
  return a.state === "success" ? goingIn(left, why) : a;
}

/**
 * `epic-acceptance` of an approved parent whose sub PRs are going into main: those left, and what holds each up
 * (heldUpBy). Too long for a status, it leaves the owner out and names those held up first (#1936).
 */
export function goingIn(left: OpenPull[], why?: Map<string, string[]>): Acceptance {
  const text = (refs: string[]) => `承認済み。sub PR を main に入れるのを待つ（残り：${refs.join("・") || "submodule の更新"}）`;
  const full = text(left.map((p) => heldRef(p, why)));
  if (clip(full) === full) return { state: "pending", description: full };
  const first = [...left.filter((p) => why?.has(key(p))), ...left.filter((p) => !why?.has(key(p)))];
  return { state: "pending", description: clip(text(first.map((p) => heldRef(p, why).slice(`${OWNER}/`.length)))) };
}

/**
 * Whether goingIn tells all that an approved parent waits for (#1936) while its sub PRs are not ready (r): a sub-issue
 * with no sub PR yet, or a stack that does not hold together, it does not.
 */
export const toldByHeldUp = (r: Readiness[], why: Map<string, string[]>) => r.every((x) => x.kind !== "waiting" || x.pulls.some((p) => why.has(key(p))));

/** The marker of Chusai's comment (4rtofl/Chusai src/render.ts). */
const CHUSAI_MARKER = /<!-- chusai state=([\w-]+) head=([0-9a-f]+) main=([0-9a-f]+) -->/;

/** Whether Chusai asked a person about this head, from the pull request's comments (its login and body). */
export function chusaiAsks(comments: { login: string; body: string }[], head: string): boolean {
  const mine = comments.filter((c) => isChusai(c.login) && CHUSAI_MARKER.test(c.body));
  const last = mine.at(-1);
  if (!last) return false;
  const [, state, at] = CHUSAI_MARKER.exec(last.body)!;
  return state === "needs-human" && at.length >= 7 && head.startsWith(at);
}

/** The marker of Chusai's request for changes when it failed on its own side (REVIEW_MARKER_PATTERN there); state=needs-human asks a person. */
const CHUSAI_FAILED = /<!-- chusai review state=failed head=[0-9a-f]+ main=[0-9a-f]+ -->/;

/**
 * Whose request for changes is left on a pull request (#1962): Chusai's own failure, or any other. One it cannot tell
 * counts as any other. By the author too, since anyone can write the marker.
 */
function requestsOf(node: any): Pick<HeadState, "changesRequested" | "chusaiFailed"> {
  if (node.reviewDecision !== "CHANGES_REQUESTED") return {};
  const asked = ((node.latestOpinionatedReviews?.nodes ?? []) as any[]).filter((r) => r?.state === "CHANGES_REQUESTED");
  const failed = asked.filter((r) => isChusai(r.author?.login ?? "") && CHUSAI_FAILED.test(r.body ?? ""));
  return {
    ...(failed.length === 0 || failed.length < asked.length ? { changesRequested: true } : {}),
    ...(failed.length > 0 ? { chusaiFailed: true } : {}),
  };
}

const NAME = /^[A-Za-z0-9._-]+$/;

/** One GraphQL query for the heads of the open sub PRs: the checks and statuses on each, the reviews' decision and the reviews it comes from, whether it conflicts, and the last comments. */
export function headsQuery(pulls: OpenPull[]): string {
  const repos = [...new Set(pulls.map((p) => p.repo))].filter((r) => NAME.test(r));
  const parts = repos.map((repo, i) => {
    const prs = pulls
      .filter((p) => p.repo === repo && Number.isInteger(p.number))
      .map(
        (p) => `p${p.number}: pullRequest(number: ${p.number}) {
        headRefOid
        reviewDecision
        latestOpinionatedReviews(first: 100, writersOnly: true) { nodes { state author { login } body } }
        mergeable
        labels(first: 100) { nodes { name } }
        labeled: timelineItems(itemTypes: [LABELED_EVENT], last: 100) { nodes { ... on LabeledEvent { actor { __typename login } label { name } } } }
        commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { nodes {
          __typename
          ... on CheckRun { name status conclusion }
          ... on StatusContext { context state description }
        } } } } } }
        comments(last: 30) { nodes { author { login } body } }
      }`,
      );
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${prs.join("\n      ")}\n    }`;
  });
  return `query {\n    ${parts.join("\n    ")}\n  }`;
}

const runState = (status: string, conclusion: string | null): "success" | "pending" | "failure" => {
  if (status !== "COMPLETED") return "pending";
  return ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(String(conclusion)) ? "success" : "failure";
};
const contextState = (state: string): "success" | "pending" | "failure" => (state === "SUCCESS" ? "success" : state === "PENDING" || state === "EXPECTED" ? "pending" : "failure");

/**
 * Who put chusai:skip on, for a pull request that has it (#1938): whoever labeled it last. The bot labels the sub PRs with
 * the Gasho Triage App's token.
 */
function skipOf(node: any): HeadState["skip"] {
  const named = (l: any) => l?.name === CHUSAI_SKIP_LABEL.name;
  if (!((node.labels?.nodes ?? []) as any[]).some(named)) return undefined;
  const by = ((node.labeled?.nodes ?? []) as any[]).filter((e) => named(e?.label)).at(-1)?.actor;
  return by?.__typename === "Bot" && isBot(by.login) ? "bot" : "other";
}

/** Reads the answer to headsQuery, by `<repo>#<number>`. A head that moved since the sub-issues were read is left out. */
export function parseHeads(data: any, pulls: OpenPull[]): Map<string, HeadState> {
  const repos = [...new Set(pulls.map((p) => p.repo))].filter((r) => NAME.test(r));
  const out = new Map<string, HeadState>();
  for (const p of pulls) {
    const node = data?.[`r${repos.indexOf(p.repo)}`]?.[`p${p.number}`];
    const commit = node?.commits?.nodes?.[0]?.commit;
    if (!node || node.headRefOid !== p.head || commit?.oid !== p.head) continue;
    const checks: HeadState["checks"] = [];
    let approved: HeadState["approved"];
    for (const c of commit.statusCheckRollup?.contexts?.nodes ?? []) {
      if (c?.__typename === "CheckRun") checks.push({ name: c.name, state: runState(c.status, c.conclusion) });
      else if (c?.__typename === "StatusContext") {
        checks.push({ name: c.context, state: contextState(c.state) });
        if (c.context === EPIC_APPROVED) approved = { state: String(c.state).toLowerCase(), description: c.description ?? "" };
      }
    }
    const comments = ((node.comments?.nodes ?? []) as any[]).map((c) => ({ login: c?.author?.login ?? "", body: c?.body ?? "" }));
    const hold = ((node.labels?.nodes ?? []) as any[]).some((l) => l?.name === HOLD_LABEL);
    const skip = skipOf(node);
    out.set(key(p), { checks, approved, chusai: chusaiAsks(comments, p.head), ...(hold ? { hold } : {}), ...requestsOf(node), ...(node.mergeable === "CONFLICTING" ? { conflict: true } : {}), ...(node.mergeable === "UNKNOWN" ? { conflictUnknown: true } : {}), ...(skip ? { skip } : {}) });
  }
  return out;
}
