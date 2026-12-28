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
//   above, the checks the repository requires on it (but `epic-approved`) passed, and Chusai is not asking a person on
//   its head. Once every sub-issue that counts is ready, the bot marks the Epic pull request ready and asks for the review
//   as it did once every sub-issue was on main.
// - Once approved, the bot puts `epic-approved` on the sub PRs as success (scripts/sub-pr's approveSubPr), and their
//   auto-merge takes them into main, from the bottom of each stack up. Once every sub-issue is on main, the submodules
//   point at the merge commits on main, as before, and `epic-acceptance` passes (mergedGate). It never passes while a
//   submodule points at a sub PR's head, whatever else passes.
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
import { CHUSAI_SKIP_LABEL, HOLD_LABEL, OWNER, classify, clip, targets, type Acceptance, type SubIssue, type Target } from "./plan.ts";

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
  /** Whether it conflicts with its base, as GitHub says: MERGEABLE, CONFLICTING or UNKNOWN (not worked out yet) (#1938). */
  mergeable?: string;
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
  | { kind: "waiting"; why: string; pulls: OpenPull[] };

const key = (p: { repo: string; number: number }) => `${p.repo}#${p.number}`;

/** Each sub-issue's readiness (readiness above), in the order of subs. */
export function readinessOf(subs: SubIssue[], stacks: Stack[], heads: Map<string, HeadState>, required: Map<string, string[] | undefined>): Readiness[] {
  return subs.map((s): Readiness => {
    const v = classify(s);
    if (v.kind !== "open") return { kind: v.kind };
    const pulls = (s.pulls ?? []).filter((p) => p.repo === s.repo);
    if (s.mentionsCut) return { kind: "waiting", why: `${OWNER}/${s.repo}#${s.number} を参照する PR と Issue が多く、積んだ sub PR を読み切れない`, pulls };
    if (pulls.length === 0) return { kind: "waiting", why: "sub PR がまだ無い", pulls };
    const st = stacks.find((x) => x.repo === s.repo);
    if (st?.problem) return { kind: "waiting", why: st.problem, pulls };
    for (const p of pulls) {
      if (p.draft) return { kind: "waiting", why: `${pullRef(p)} が Draft`, pulls };
      const h = heads.get(key(p));
      if (!h) return { kind: "waiting", why: `${pullRef(p)} のチェックを読めていない`, pulls };
      if (h.chusai) return { kind: "waiting", why: `${pullRef(p)} で Chusai が main の取り込みに人の判断を求めている`, pulls };
      const c = checksOf(required.get(s.repo), h);
      if (c.state !== "success") return { kind: "waiting", why: `${pullRef(p)}：${c.why}`, pulls };
    }
    return { kind: "ready", pulls };
  });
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
    const first = r.find((x) => x.kind === "waiting") as { why: string } | undefined;
    return { state: "pending", description: clip(`そろった sub-issue：${done + ready}/${counted.length}${first ? `（${first.why}）` : ""}`) };
  }
  if (ready === 0) return { state: "success", description: `すべての sub-issue が main に入った（${done}/${counted.length}）` };
  return { state: "success", description: clip(`すべての sub-issue に sub PR がそろった（${done + ready}/${counted.length}。マージ前 ${ready}）`) };
}

/**
 * `epic-acceptance` of a parent that waits for an approval, from what the gates made of readiness (a): while a sub-issue
 * is not on main (merged), or a submodule points at a sub PR's head (premerge), it does not pass. Approved (all but the
 * merge passes), it says the sub PRs are going into main and which are left, and which of them `hold` keeps out (heads).
 */
export function mergedGate(a: Acceptance, merged: Acceptance, premerge: boolean, left: OpenPull[], heads?: Map<string, HeadState>): Acceptance {
  if (a.state === "failure") return a;
  if (merged.state === "success" && !premerge) return a;
  if (a.state === "success") {
    const name = (p: OpenPull) => `${pullRef(p)}${heads?.get(key(p))?.hold ? `（\`${HOLD_LABEL}\` のラベルがある）` : ""}`;
    return { state: "pending", description: clip(`承認済み。sub PR を main に入れるのを待つ（残り：${left.map(name).join("・") || "submodule の更新"}）`) };
  }
  return a;
}

/** The marker of Chusai's comment (4rtofl/Chusai src/render.ts). */
const CHUSAI_MARKER = /<!-- chusai state=([\w-]+) head=([0-9a-f]+) main=([0-9a-f]+) -->/;

/** Whether Chusai asked a person about this head, from the pull request's comments (its login and body). */
export function chusaiAsks(comments: { login: string; body: string }[], head: string): boolean {
  const mine = comments.filter((c) => /^chusai(\[bot\])?$/i.test(c.login) && CHUSAI_MARKER.test(c.body));
  const last = mine.at(-1);
  if (!last) return false;
  const [, state, at] = CHUSAI_MARKER.exec(last.body)!;
  return state === "needs-human" && at.length >= 7 && head.startsWith(at);
}

const NAME = /^[A-Za-z0-9._-]+$/;

/** One GraphQL query for the heads of the open sub PRs: the checks and statuses on each, and the last comments. */
export function headsQuery(pulls: OpenPull[]): string {
  const repos = [...new Set(pulls.map((p) => p.repo))].filter((r) => NAME.test(r));
  const parts = repos.map((repo, i) => {
    const prs = pulls
      .filter((p) => p.repo === repo && Number.isInteger(p.number))
      .map(
        (p) => `p${p.number}: pullRequest(number: ${p.number}) {
        headRefOid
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
    out.set(key(p), { checks, approved, chusai: chusaiAsks(comments, p.head), ...(hold ? { hold } : {}), ...(node.mergeable ? { mergeable: node.mergeable } : {}), ...(skip ? { skip } : {}) });
  }
  return out;
}
