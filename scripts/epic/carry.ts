// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What an Epic pull request carries along (#238, #239). The pull request moves each submodule to the merge commit of its
// last sub PR (targets() in plan.ts), and each repository's main is one line of history: everything merged there before
// that commit goes into the gitlink too, and out with the next release (#232). Some of it is another Epic's sub PRs,
// still waiting for that Epic's approval. The bot lists them in the body, in three groups. A pull request that carries
// another Epic's work still waiting for its approval does not merge until that Epic is free (approved, merged, or let go
// by a code owner's `carry:ok`), approved itself or not, bump:patch or not (#771, #863: carryGate): what goes out is
// approved, by its own Epic. It waits for the approval, not the merge: two Epics whose sub PRs went into main in turn
// would otherwise wait for each other. The gitlink is not stopped short of them: targets() in plan.ts moves a submodule
// to the parent's own last sub PR, so the other Epic's sub PR is before it.
//
// How they are found, with few API requests (#90, #91): the bot compares main's gitlink (from) with where it moves it
// (to) anyway, and that answer lists the commits in between. One GraphQL request turns them into pull requests, the
// sub-issues those closed and their parents in Gasho.Epic; that is worked out only when the head changes, and kept in
// the body between runs, as the route is (lane.ts). One more reads those parents and their Epic pull requests, every
// run: the pull request waiting learns at once that the other Epic was approved, merged or got `carry:ok` (#863).
//
// The other way round, a pull request whose sub PR another Epic carried says which Epic pull request put it in main's
// gitlink first: the commits on main that changed that submodule, and a compare to find the first that took it.
//
// No GitHub here: main.ts reads and writes. Tested in carry.test.ts.

import { LANES, laneOf, parseState, verdictOf, type PullReview } from "./lane.ts";
import { CARRY_OK_LABEL, EPIC, HOLD_LABEL, MARKER, OWNER, approvalOf, bumpOf, clip, type Acceptance, type Review } from "./plan.ts";
import { hasPairLabel, parsePairState } from "./pair.ts";
import { parseContentKeys, sameContent } from "./content.ts";

/** A submodule the pull request moves, with the commits of from...to as compare listed them (newest last). */
export interface Range {
  path: string;
  repo: string;
  from: string;
  to: string;
  commits: string[];
  /** How many commits compare left out of the list (it lists 250 at most). */
  missing: number;
}

/** A sub PR of the parent itself: its merge commit and when it merged. */
export interface OwnPull {
  repo: string;
  number: number;
  /** The merge commit on main, or the head of an open sub PR (open, #897). */
  commit: string;
  at: string;
  /** Not on main yet: a sub PR of a parent that waits for an approval (premerge.ts, #897). */
  open?: boolean;
}

/** A pull request that goes into the gitlink with this one: another Epic's sub PR (parent), or one tied to none. */
export interface CarriedPull {
  repo: string;
  number: number;
  commit: string;
  /** The parent in Gasho.Epic of the sub-issue it closed; undefined when it closed none that has one. */
  parent?: number;
}

/** Where another Epic stands, for the work of it that this pull request carries. */
export interface CarriedEpic {
  parent: number;
  /** Its Epic pull request (the bot's on epic/<parent>), when there is one. */
  pr?: number;
  bump?: "major" | "minor" | "patch";
  /** pending: still waits for its approval (this pull request then waits too, carryGate); free: needs none, has it, or `carry:ok`. */
  kind: "pending" | "free";
  why: string;
  hold: boolean;
}

/** What the bot keeps in the body between runs (the pull requests worked out again when the head or the sub PRs change, epics every run). */
export interface Carry {
  head: string;
  /** The parent's own sub PRs (reviewKey of lane.ts): a change of them works it out again. */
  key: string;
  pulls: CarriedPull[];
  /** Commits that came in with no pull request (pushed to main). */
  commits: { repo: string; sha: string }[];
  epics: CarriedEpic[];
  /** Submodules whose compare left commits out: they could not be looked at, and count as waiting for an approval. */
  unchecked: { path: string; repo: string; count: number }[];
  /** The parent's own sub PRs that another Epic pull request put in main's gitlink first. */
  earlier: { repo: string; pr: number; by: number }[];
}

export const emptyCarry = (head: string, key: string): Carry => ({ head, key, pulls: [], commits: [], epics: [], unchecked: [], earlier: [] });

/** Whether the pull request carries anything that still waits for an approval: then it waits too (carryGate). */
export const carriesPending = (c: Carry | undefined) => !!c && (c.epics.some((e) => e.kind === "pending") || c.unchecked.length > 0);

/** What the pull request waits for, for `epic-acceptance`: the Epic pull requests (the parent, with none) and the submodules not looked at. */
export function waitingFor(c: Carry): string {
  const refs = c.epics.filter((e) => e.kind === "pending").map((e) => `#${e.pr ?? e.parent}`);
  const parts: string[] = [];
  if (refs.length > 0) parts.push(`${refs.join("・")} の承認を待つ（承認前の sub PR を運ぶ）`);
  if (c.unchecked.length > 0) parts.push(`${c.unchecked.map((u) => u.path).join("・")} のコミットを確かめられない（承認前として扱う）`);
  return parts.join("。");
}

/**
 * `epic-acceptance` with what the pull request carries (#771, #863): while it carries another Epic's work that waits for
 * that Epic's approval (or commits not looked at), it stays pending, whatever the approvals of its own and its bump:*.
 * A failure (the screenshots, shots.ts; a parent that gets no pull request) stays as it is.
 */
export function carryGate(subs: Acceptance, a: Acceptance, c: Carry | undefined): Acceptance {
  if (!c || subs.state !== "success" || a.state === "failure" || !carriesPending(c)) return a;
  const wait = waitingFor(c);
  return { state: "pending", description: clip(a.state === "pending" ? `${a.description}。${wait}` : wait) };
}

/** The carried pull requests that the route and the automatic review read, as donePulls in main.ts gives the own ones. */
export const carriedForReview = (c: Carry | undefined) => (c?.pulls ?? []).map((p) => ({ repo: p.repo, number: p.number, commit: p.commit }));

// ---- The state in the body ----

const STATE = "gasho-epic-carry";

export function carryComment(c: Carry): string {
  return `<!-- ${STATE} ${JSON.stringify(c).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

export function parseCarry(body: string | null | undefined): Carry | undefined {
  const m = new RegExp(`<!-- ${STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const c = JSON.parse(m[1]);
    if (typeof c?.head !== "string" || typeof c?.key !== "string") return undefined;
    for (const k of ["pulls", "commits", "epics", "unchecked", "earlier"]) if (!Array.isArray(c[k])) return undefined;
    return c as Carry;
  } catch {
    return undefined;
  }
}

// ---- Finding them ----

const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9._-]+$/;

/** The commits of the ranges to look up: those that are not the merge commit of one of the parent's own sub PRs. */
export function commitsToLookUp(ranges: Range[], own: { commit: string }[]): { repo: string; sha: string }[] {
  const mine = new Set(own.map((o) => o.commit));
  const out: { repo: string; sha: string }[] = [];
  for (const r of ranges) for (const sha of r.commits) if (!mine.has(sha) && SHA.test(sha) && NAME.test(r.repo)) out.push({ repo: r.repo, sha });
  return out;
}

/** One GraphQL query for the commits: the pull request that merged each, the issues it closed and their parents. */
export function commitsQuery(commits: { repo: string; sha: string }[]): string {
  const repos = [...new Set(commits.map((c) => c.repo))];
  const parts = repos.map((repo, i) => {
    const objects = commits
      .filter((c) => c.repo === repo)
      .map(
        (c) => `c${c.sha}: object(oid: "${c.sha}") { ... on Commit {
        associatedPullRequests(first: 3) { nodes {
          number merged mergeCommit { oid } baseRepository { name }
          closingIssuesReferences(first: 10) { nodes {
            number repository { name }
            parent { number state repository { name owner { login } } labels(first: 30) { nodes { name } } }
          } }
        } }
      } }`,
      );
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${objects.join("\n      ")}\n    }`;
  });
  return `query {\n    ${parts.join("\n    ")}\n  }`;
}

/** What a commit is: merged by a pull request (with the parent in Gasho.Epic of an issue it closed), or pushed with none. */
export interface CommitInfo {
  repo: string;
  sha: string;
  pull?: { number: number; commit: string; parent?: { number: number; state: string; labels: string[] } };
  /** With no merged pull request: the open (not merged) ones it is on, in its repository (#897). */
  open?: number[];
}

/** Reads the answer to commitsQuery. */
export function parseCommits(data: any, commits: { repo: string; sha: string }[]): CommitInfo[] {
  const repos = [...new Set(commits.map((c) => c.repo))];
  return commits.map((c) => {
    const node = data?.[`r${repos.indexOf(c.repo)}`]?.[`c${c.sha}`];
    const pulls: any[] = node?.associatedPullRequests?.nodes ?? [];
    const pr = pulls.find((p) => p?.merged && p?.baseRepository?.name === c.repo && p?.mergeCommit?.oid === c.sha) ?? pulls.find((p) => p?.merged && p?.baseRepository?.name === c.repo);
    if (!pr) {
      const open = pulls.filter((p) => p && !p.merged && p.baseRepository?.name === c.repo).map((p) => p.number as number);
      return open.length ? { repo: c.repo, sha: c.sha, open } : { repo: c.repo, sha: c.sha };
    }
    const parents = ((pr.closingIssuesReferences?.nodes ?? []) as any[])
      .map((i) => i?.parent)
      .filter((p) => p && p.repository?.name === EPIC && p.repository?.owner?.login === OWNER);
    const p = parents[0];
    return {
      repo: c.repo,
      sha: c.sha,
      pull: {
        number: pr.number,
        commit: pr.mergeCommit?.oid ?? c.sha,
        parent: p ? { number: p.number, state: p.state, labels: ((p.labels?.nodes ?? []) as any[]).map((l) => l.name) } : undefined,
      },
    };
  });
}

/**
 * The pull requests and bare commits that come in with this one: every one in the ranges, but the parent's own sub PRs
 * (and anything else that closed one of the parent's sub-issues). A commit of an own sub PR that is open (#897: its
 * commits, and the merges of main into it) is the parent's own too.
 */
export function carriedOf(infos: CommitInfo[], own: { repo: string; number: number }[], self: number): { pulls: CarriedPull[]; commits: { repo: string; sha: string }[] } {
  const pulls: CarriedPull[] = [];
  const commits: { repo: string; sha: string }[] = [];
  for (const i of infos) {
    if (!i.pull) {
      if (!i.open?.some((n) => own.some((o) => o.repo === i.repo && o.number === n))) commits.push({ repo: i.repo, sha: i.sha });
      continue;
    }
    const p = i.pull;
    if (own.some((o) => o.repo === i.repo && o.number === p.number) || p.parent?.number === self) continue;
    if (pulls.some((x) => x.repo === i.repo && x.number === p.number)) continue;
    pulls.push({ repo: i.repo, number: p.number, commit: p.commit, parent: p.parent?.number });
  }
  return { pulls, commits };
}

/** The other Epics' parents of the carried pull requests, each once, with the state and labels the commits query read. */
export function carriedParents(infos: CommitInfo[], pulls: CarriedPull[]): { number: number; state: string; labels: string[] }[] {
  const out: { number: number; state: string; labels: string[] }[] = [];
  for (const p of pulls) {
    if (p.parent === undefined || out.some((o) => o.number === p.parent)) continue;
    const info = infos.find((i) => i.pull?.parent?.number === p.parent)!.pull!.parent!;
    out.push(info);
  }
  return out;
}

/**
 * One GraphQL query, every run (#863), for those parents (their state and labels now) and their Epic pull requests (the
 * bot's branch epic/<n>), with their reviews and who put labels on them (for `carry:ok`).
 */
export function epicsQuery(parents: number[]): string {
  const parts = parents.map(
    (n) => `i${n}: issue(number: ${n}) { number state labels(first: 30) { nodes { name } } }
    e${n}: pullRequests(headRefName: "epic/${n}", first: 5, orderBy: { field: CREATED_AT, direction: DESC }) { nodes {
      number state isDraft headRefOid body author { login }
      labels(first: 30) { nodes { name } }
      reviews(last: 100) { nodes { author { login __typename } state commit { oid } body submittedAt url } }
      labeledEvents: timelineItems(itemTypes: [LABELED_EVENT], last: 100) { nodes { ... on LabeledEvent { label { name } actor { login } } } }
    } }`,
  );
  return `query {\n  repository(owner: "${OWNER}", name: "${EPIC}") {\n    ${parts.join("\n    ")}\n  }\n}`;
}

/** An Epic pull request as epicsQuery reads it. */
export interface EpicPull {
  number: number;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  head: string;
  body: string;
  author: string;
  labels: string[];
  reviews: { user: string; userType: string; state: string; commit: string; body: string; submittedAt: string; url?: string }[];
  /** Who put `carry:ok` on last (its last LabeledEvent), when epicsQuery read one. */
  carryOkBy?: string;
}

/** The parents as epicsQuery read them now; one it did not read is left out (the caller keeps what it had). */
export function parseParents(data: any, parents: number[]): Map<number, { number: number; state: string; labels: string[] }> {
  const out = new Map<number, { number: number; state: string; labels: string[] }>();
  for (const n of parents) {
    const i = data?.repository?.[`i${n}`];
    if (i && typeof i.state === "string") out.set(n, { number: n, state: i.state, labels: ((i.labels?.nodes ?? []) as any[]).map((l) => l.name) });
  }
  return out;
}

export function parseEpics(data: any, parents: number[]): Map<number, EpicPull[]> {
  const out = new Map<number, EpicPull[]>();
  for (const n of parents) {
    const nodes: any[] = data?.repository?.[`e${n}`]?.nodes ?? [];
    out.set(
      n,
      nodes.map((p) => ({
        number: p.number,
        state: p.state,
        draft: !!p.isDraft,
        head: p.headRefOid ?? "",
        body: p.body ?? "",
        author: p.author?.login ?? "",
        labels: ((p.labels?.nodes ?? []) as any[]).map((l) => l.name),
        reviews: ((p.reviews?.nodes ?? []) as any[]).map((r) => ({
          user: r.author?.login ?? "",
          userType: r.author?.__typename ?? "",
          state: r.state,
          commit: r.commit?.oid ?? "",
          body: r.body ?? "",
          submittedAt: r.submittedAt ?? "",
          url: r.url ?? undefined,
        })),
        carryOkBy: ((p.labeledEvents?.nodes ?? []) as any[]).filter((e) => e?.label?.name === CARRY_OK_LABEL && e?.actor?.login).at(-1)?.actor.login,
      })),
    );
  }
  return out;
}

/**
 * Where another Epic stands (#239, #770, #863), in this order:
 * 1. Its Epic pull request merged already: needs no approval (free).
 * 2. A missing one, a closed one (or a closed parent) and one with `hold`: waits (pending), bump:patch or not, as it
 *    would not merge on its own either. `carry:ok` does not change that.
 * 3. An open one with `carry:ok` that a code owner (CODEOWNERS' `*` line) put on last: its sub PRs on main may go out
 *    before it merges (free), a draft or `review:ui-ux` too. Put on by anyone else, or by someone epicsQuery could not
 *    read, it counts for nothing: the steps below decide, and a pending one says why it did not count.
 * 4. A draft: waits (pending).
 * 5. One with `review:ui-ux` (pair.ts, #711): the approvals the bot last wrote down for its head, bump:patch or not.
 * 6. bump:patch: needs no approval.
 * 7. bump:minor, bump:major or no bump:* yet: an approval of what it holds now, as that pull request counts it: a code
 *    owner's Approve of its head or of a commit with the same content (content.ts, #745), or with the automatic side on
 *    (EPIC_AUTO_REVIEW), the automatic review's approve of `review:auto` (as laneGate in lane.ts).
 */
export function epicVerdict(parent: { number: number; state: string; labels: string[] }, pulls: EpicPull[], o: { owners: string[]; active: boolean }): CarriedEpic {
  const bump = bumpOf(parent.labels);
  const pr = pulls.find((p) => p.body.includes(MARKER)) ?? pulls[0];
  const base = { parent: parent.number, pr: pr?.number, bump, hold: !!pr && pr.state === "OPEN" && pr.labels.includes(HOLD_LABEL) };
  const free = (why: string): CarriedEpic => ({ ...base, kind: "free", why });
  let note: string | undefined;
  const pending = (why: string): CarriedEpic => ({ ...base, kind: "pending", why: note ? `${why}、${note}` : why });
  if (pr?.state === "MERGED") return free("Epic の PR はマージ済み");
  if (!pr) return pending("Epic の PR が無い");
  if (pr.state === "CLOSED") return pending("Epic の PR が閉じている");
  if (String(parent.state).toUpperCase() === "CLOSED") return pending("親の Issue が閉じている");
  if (base.hold) return pending(`\`${HOLD_LABEL}\` が付いている`);
  // `carry:ok` (#863): only a code owner's lets the Epic's sub PRs go out before it merges
  if (pr.labels.includes(CARRY_OK_LABEL)) {
    const by = pr.carryOkBy;
    if (by && o.owners.some((x) => x.toLowerCase() === by.toLowerCase())) return free(`\`${CARRY_OK_LABEL}\`（@${by} が先に出してよいとした）`);
    note = by ? `\`${CARRY_OK_LABEL}\` は code owner が付けたものでない` : `\`${CARRY_OK_LABEL}\` を付けた人を確かめられない`;
  }
  if (pr.draft) return pending("Draft");
  // `review:ui-ux` (pair.ts, #711): what the bot last wrote about the head in that pull request's body
  if (hasPairLabel(pr.labels)) {
    const st = parsePairState(pr.body);
    if (st && st.head === pr.head && st.approved) return free(`今の中身を ${st.by.map((u) => `@${u}`).join("・")} が Approve 済み`);
    return pending("承認待ち");
  }
  if (bump === "patch") return free("`bump:patch`");
  // An approval of an earlier commit with the same content counts (content.ts, #745), as in that pull request itself
  const keys = parseContentKeys(pr.body);
  const headKey = keys.find((k) => k.commit === pr.head)?.key;
  const current = headKey ? sameContent(pr.head, headKey, keys) : (c: string) => c === pr.head;
  const reviews: Review[] = pr.reviews.map((r) => ({ user: r.user, state: r.state, commit: r.commit }));
  const approval = approvalOf(reviews, o.owners, pr.head, current);
  if (approval.kind === "approved") return free(`今の中身を @${approval.by} が Approve 済み`);
  if (approval.kind === "changes_requested") return pending(`@${approval.by} が変更を求めている`);
  if (o.active && laneOf(pr.labels) === "auto") {
    const state = parseState(pr.body);
    const pr_: PullReview[] = pr.reviews.map((r, i) => ({ id: i, user: r.user, userType: r.userType, body: r.body, submittedAt: r.submittedAt, url: r.url }));
    const v = state ? verdictOf(pr_, pr.author, state.key) : undefined;
    if (v?.kind === "approve" || v?.kind === "approve_with_followups") return free(`自動レビューが approve 済み（\`${LANES.auto.name}\`）`);
  }
  return pending("承認待ち");
}

// ---- The other way round: which Epic pull request put the parent's own sub PR in main's gitlink first ----

/**
 * The parent's own sub PRs that main's gitlink has already. A submodule main points at the last one of (or past it:
 * status behind or identical) has them all; one the pull request moves (status ahead) has those that are not in
 * from...to. Nothing is said for a submodule that diverged, or whose compare left commits out.
 */
export function alreadyInMain(own: OwnPull[], status: { repo: string; status: string; range?: Range }[]): OwnPull[] {
  const out: OwnPull[] = [];
  for (const s of status) {
    const mine = own.filter((o) => o.repo === s.repo);
    if (s.status === "behind" || s.status === "identical") out.push(...mine);
    else if (s.status === "ahead" && s.range && s.range.missing === 0) out.push(...mine.filter((o) => !s.range!.commits.includes(o.commit)));
  }
  return out;
}

/**
 * A commit on Gasho.Epic's main that the bot made (commitMessage in plan.ts, squashed): the Epic pull request in its
 * subject, `…（#163） (#193)`, and where it moved the submodule, `- <path>: <from> → <to>`.
 */
export function parseEpicCommit(message: string, path: string): { pr: number; to: string } | undefined {
  const subject = message.split("\n", 1)[0];
  const pr = /\(#([1-9][0-9]*)\)\s*$/.exec(subject);
  if (!pr) return undefined;
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const line = new RegExp(`^- ${esc}: [0-9a-f]+ → ([0-9a-f]{7,40})`, "m").exec(message);
  return line ? { pr: Number(pr[1]), to: line[1] } : undefined;
}

/** The commits on main that moved a submodule (newest first, as GitHub lists them), oldest first and from after `at`. */
export function candidatesAfter(commits: { sha: string; date: string; message: string }[], path: string, at: string): { pr: number; to: string }[] {
  const t = Date.parse(at) || 0;
  return commits
    .filter((c) => (Date.parse(c.date) || 0) >= t)
    .map((c) => parseEpicCommit(c.message, path))
    .filter((c) => c !== undefined)
    .reverse();
}

// ---- The body ----

const repoRef = (repo: string, n: number) => (repo === EPIC ? `#${n}` : `${OWNER}/${repo}#${n}`);
const bumpText = (b: CarriedEpic["bump"]) => (b ? `\`bump:${b}\`` : "`bump:*` が無い");

function epicLine(e: CarriedEpic, pulls: CarriedPull[]): string {
  const mark = e.hold ? `**⚠️ \`${HOLD_LABEL}\`** ` : "";
  // The reason bump:patch needs none is the label itself: said once, not 「`bump:patch`、`bump:patch`」 (#770)
  const about = [...new Set([bumpText(e.bump), e.why])].join("、");
  const who = e.pr ? `#${e.pr}（#${e.parent} の Epic の PR、${about}）` : `#${e.parent}（${about}）`;
  return `- ${mark}${who}：${pulls.map((p) => repoRef(p.repo, p.number)).join("・")}`;
}

/**
 * The section 「一緒に出るほかの変更」 under 「## submodule」: what goes into the gitlink with this pull request, in three
 * groups, and that it does not merge while it carries work that waits for an approval (carryGate).
 */
export function carrySection(c: Carry): string {
  const lines = ["### 一緒に出るほかの変更", ""];
  const of = (e: CarriedEpic) => c.pulls.filter((p) => p.parent === e.parent);
  const pending = c.epics.filter((e) => e.kind === "pending");
  const free = c.epics.filter((e) => e.kind === "free");
  const loose = c.pulls.filter((p) => p.parent === undefined);
  const nothing = c.pulls.length === 0 && c.commits.length === 0 && c.unchecked.length === 0;
  if (nothing) lines.push("submodule を進めても、ほかの Epic の sub PR や、Epic につながらない PR は一緒に入りません。");
  else {
    lines.push(
      `submodule を進めると、各リポジトリの main で更新後のコミットより前に入った、次の変更も gitlink に入り、次のリリースで一緒に出ます（どの PR が入るかは、コミット \`${c.head.slice(0, 7)}\` のときに調べました。head が変わると調べ直します。ほかの Epic の PR の承認やマージは、bot が動くたびに読み直します）。`,
    );
    if (pending.length > 0 || c.unchecked.length > 0) {
      lines.push("", "**承認前**（その Epic の PR がまだ承認されていない）", "");
      for (const e of pending) lines.push(epicLine(e, of(e)));
      for (const u of c.unchecked) lines.push(`- ${u.path}：コミットが多く、${u.count} 個を確かめられなかった（承認前として扱う）`);
      lines.push(
        "",
        `承認前のものを運ぶので、それらが承認されるまでマージしません（下の「マージ」）。その Epic の PR に承認が付くか、マージされるか、code owner が \`${CARRY_OK_LABEL}\` を付けると、「承認の要らないもの」に移ります。`,
      );
    }
    if (free.length > 0) {
      lines.push("", `**承認の要らないもの**（\`bump:patch\`、承認済み、マージ済み、または code owner が \`${CARRY_OK_LABEL}\` を付けた）`, "");
      for (const e of free) lines.push(epicLine(e, of(e)));
    }
    if (loose.length > 0 || c.commits.length > 0) {
      lines.push("", "**Epic につながらない PR**（Epic の sub-issue を閉じていない）", "");
      for (const p of loose) lines.push(`- ${repoRef(p.repo, p.number)}`);
      for (const k of c.commits) lines.push(`- ${OWNER}/${k.repo}@${k.sha.slice(0, 7)}（PR を通らずに main に入ったコミット）`);
    }
  }
  lines.push("", carryComment(c));
  return lines.join("\n");
}
