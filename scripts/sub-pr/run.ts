// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The parts of the sub PR auto-merge (4rtofl/Gasho.Epic#180) that read and write GitHub: main.ts runs them for one pull
// request, and the Epic bot (scripts/epic/) calls approveSubPr and setEpicApproved once an Epic pull request is approved
// (#896, #897). What is decided is in plan.ts.
//
// The status `epic-approved` (#896) is read and written with its own client (statuses), so that the auto-merge goes on as
// before while the token cannot write commit statuses: then a pull request that waits for nothing goes on, and a sub PR
// of an Epic that waits for an approval stays held, as it would with the status pending.
//
// The issues a pull request closes are those GitHub linked and those its body's closing keywords name (#954): GitHub
// links none for a pull request whose base is not the default branch, a sub PR stacked on another one's branch (#894).
//
// The files of every open pull request are read: in Gasho.Epic for the guarded files (#866), elsewhere for `.ael/`
// (#1202). A change there that loosens the forbidden dependencies, or may (#2057, scripts/lib/ael.ts), makes a sub PR wait
// for its Epic pull request's approval whatever the parent's bump:*.
//
// Right before a sub PR goes into main (its auto-merge turned on, or `epic-approved` put to success), the age of its
// required checks is read (#2241, oldChecks in plan.ts). Too old, and main having moved since, the bot does neither: it
// takes main into the sub PR's branch (takeMainIn), whose push runs the checks and this bot again at the new head. That
// comes first, so that the old head never has a chance to merge. When main cannot be taken in, the sub PR stays out of
// main, and the summary, or the Epic pull request (approveSubPr's blocked), says why. Taking main in has its own client
// (takeIn, #2285): the same App's, with workflows to write, which GitHub asks for when main changed `.github/workflows/`.
// Nothing else uses it. While that token cannot be made, the other one is tried.

import { judgeAel, type PullFile } from "../lib/ael.ts";
import { closesIn } from "../lib/closing.ts";
import { AEL_MAX_FILES } from "../lib/epic-approval.ts";
import { isRateLimited, isStatus, type GitHub } from "../lib/github.ts";
import {
  approvedDescription,
  EPIC_APPROVED,
  EPIC_REPO,
  eligibility,
  gateOf,
  held,
  HOLD_LABEL,
  mergeableNow,
  oldChecks,
  RECHECK_HOURS,
  statusStep,
  step,
  type ChangedFiles,
  type CheckAt,
  type ClosingIssue,
  type EpicPull,
  type Gate,
  type Eligibility,
  type PullRequest,
  type Status,
  type StatusStep,
  type Step,
} from "./plan.ts";

// For the Epic bot (#897): the status's name and the texts it says, from where they are decided.
export { approvedDescription, EPIC_APPROVED, FREE_DESCRIPTION, waitDescription, type EpicPull } from "./plan.ts";

/** The Gasho Triage App (#11): the auto-merge it turned on is the bot's. */
export const APP_SLUG = "gasho-triage";
/** Closing issues read at most. */
const MAX_CLOSING = 50;
/**
 * Changed files read at most (the REST API lists 3000 at most). Past that, in Gasho.Epic a person merges (#866), and
 * elsewhere the pull request is taken to loosen `.ael/` (#1202): the same bound as the Epic bot's.
 */
const MAX_FILES = AEL_MAX_FILES;
const MERGE_METHODS = { squash: "SQUASH", merge: "MERGE", rebase: "REBASE" } as const;
export type MergeMethod = keyof typeof MERGE_METHODS;

/** REST gives a bot's login as name[bot], GraphQL as name. */
export const isBot = (login: string | undefined) => login?.replace(/\[bot\]$/, "") === APP_SLUG;

export interface Clients {
  /** Reads the pull request and its issues, and turns auto-merge on and off. */
  api: GitHub;
  /** Reads and writes the commit status `epic-approved`; none when the token for it could not be made. */
  statuses?: GitHub;
  /** Takes main into the branch, and nothing else (#2285); api does it when the token for it could not be made. */
  takeIn?: GitHub;
}

/** Everything the bot decided about a pull request. */
export interface Decision {
  pr: PullRequest;
  closing: ClosingIssue[];
  files?: ChangedFiles;
  gate: Gate;
  /** The Epic pull requests the sub PR waits for. */
  pulls: EpicPull[];
  /** The `epic-approved` the head has now; undefined when there is none or it could not be read. */
  now?: Status;
  status: StatusStep;
  verdict: Eligibility;
  step: Step;
  /** It is about to go into main on checks that are too old (#2241): since when the oldest of them is. */
  old?: { at: string };
}

async function load(api: GitHub, repo: string, number: number): Promise<{ pr: PullRequest; closing: ClosingIssue[]; closingTotal: number; changedFiles: number; body: string | null }> {
  const [owner, name] = repo.split("/");
  const data = await api.graphql<any>(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        nameWithOwner
        defaultBranchRef { name }
        pullRequest(number: $number) {
          id number state isDraft baseRefName headRefName headRefOid changedFiles body
          headRepository { nameWithOwner }
          labels(first: 100) { nodes { name } }
          autoMergeRequest { enabledBy { login } }
          closingIssuesReferences(first: ${MAX_CLOSING}) {
            totalCount
            nodes {
              number repository { nameWithOwner }
              ${PARENT}
            }
          }
        }
      }
    }`,
    { owner, name, number },
  );
  const r = data.repository;
  const p = r?.pullRequest;
  if (!p) throw new Error(`${repo}#${number} is not a pull request`);
  return {
    pr: {
      number: p.number,
      state: String(p.state).toLowerCase(),
      draft: p.isDraft,
      headRepo: p.headRepository?.nameWithOwner ?? null,
      baseRepo: r.nameWithOwner,
      baseRef: p.baseRefName,
      defaultBranch: r.defaultBranchRef?.name ?? "main",
      headRef: p.headRefName,
      headSha: p.headRefOid,
      nodeId: p.id,
      autoMerge: p.autoMergeRequest != null,
      autoMergeBy: p.autoMergeRequest?.enabledBy?.login,
      hold: p.labels.nodes.some((l: any) => l.name === HOLD_LABEL),
    },
    closing: p.closingIssuesReferences.nodes.map(closingIssue),
    closingTotal: p.closingIssuesReferences.totalCount,
    changedFiles: p.changedFiles,
    body: p.body ?? null,
  };
}

/** What the queries read of a closing issue's parent. */
const PARENT = `parent {
                number repository { nameWithOwner }
                labels(first: 100) { nodes { name } }
              }`;

const closingIssue = (i: any): ClosingIssue => ({
  repo: i.repository.nameWithOwner,
  number: i.number,
  parentRepo: i.parent?.repository?.nameWithOwner ?? null,
  parentNumber: i.parent?.number,
  parent: i.parent && { labels: i.parent.labels.nodes.map((l: any) => l.name) },
});

/**
 * The issues the body closes (scripts/lib/closing.ts) that GitHub did not link (#954): all of them when the base is not
 * the default branch, as GitHub links none then. One query for them all, none when there are none; a number that is a
 * pull request, or no issue at all, is left out, as GitHub would not close it. Past MAX_CLOSING, the rest are counted
 * (more) and not read.
 */
async function bodyClosing(api: GitHub, repo: string, body: string | null, linked: ClosingIssue[]): Promise<{ issues: ClosingIssue[]; more: number }> {
  const numbers = closesIn(body, repo).filter((n) => !linked.some((i) => i.repo === repo && i.number === n));
  if (numbers.length === 0) return { issues: [], more: 0 };
  const read = numbers.slice(0, MAX_CLOSING);
  const [owner, name] = repo.split("/");
  const data = await api.graphql<any>(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        ${read.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { __typename ... on Issue { number repository { nameWithOwner } ${PARENT} } }`).join("\n        ")}
      }
    }`,
    { owner, name },
  );
  const issues = read.flatMap((n) => {
    const i = data.repository?.[`i${n}`];
    return i?.__typename === "Issue" ? [closingIssue(i)] : [];
  });
  return { issues, more: numbers.length - read.length };
}

/** The names of the status checks the rulesets require on the branch. */
async function requiredChecks(api: GitHub, repo: string, branch: string): Promise<string[]> {
  const rules = await api.all<{ type: string; parameters?: { required_status_checks?: { context: string }[] } }>(`/repos/${repo}/rules/branches/${encodeURIComponent(branch)}`);
  return rules.filter((r) => r.type === "required_status_checks").flatMap((r) => (r.parameters?.required_status_checks ?? []).map((c) => c.context));
}

/**
 * The checks on the head, each with when GitHub began it, and when main moved last. A check run's time is its suite's: that
 * is when GitHub merged the head with main to check it, and running a job again later checks that same merge.
 */
async function checkAges(api: GitHub, repo: string, head: string): Promise<{ checks: CheckAt[]; mainAt: string }> {
  const [owner, name] = repo.split("/");
  const checks: CheckAt[] = [];
  for (let after: string | null = null; ; ) {
    const data: any = await api.graphql<any>(
      `query CheckAges($owner: String!, $name: String!, $oid: GitObjectID!, $after: String) {
        repository(owner: $owner, name: $name) {
          defaultBranchRef { target { ... on Commit { committedDate } } }
          object(oid: $oid) { ... on Commit { statusCheckRollup { contexts(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              __typename
              ... on CheckRun { name checkSuite { createdAt } }
              ... on StatusContext { context createdAt }
            }
          } } } }
        }
      }`,
      { owner, name, oid: head, after },
    );
    const mainAt = data.repository?.defaultBranchRef?.target?.committedDate;
    if (!mainAt || !data.repository.object) throw new Error(`could not read the checks of ${repo} at ${head}, or its default branch`);
    const contexts = data.repository.object.statusCheckRollup?.contexts;
    for (const c of contexts?.nodes ?? []) checks.push(c.__typename === "CheckRun" ? { name: c.name, at: c.checkSuite.createdAt } : { name: c.context, at: c.createdAt });
    if (!contexts?.pageInfo.hasNextPage) return { checks, mainAt };
    after = contexts.pageInfo.endCursor;
  }
}

/**
 * The files the pull request changes, both sides of a rename. Not complete when there are more than MAX_FILES, or when
 * the list comes back shorter than GitHub's count of them. With what ael.ts judges of the change of `.ael/` at the head.
 */
async function files(api: GitHub, repo: string, number: number, head: string, count: number): Promise<ChangedFiles> {
  if (count > MAX_FILES) return { paths: [], complete: false };
  const list = await api.all<PullFile>(`/repos/${repo}/pulls/${number}/files`);
  const paths = list.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));
  if (list.length < count) return { paths, complete: false };
  const ael = repo === EPIC_REPO ? undefined : await judgeAel(api, repo, head, list);
  return { paths, complete: true, ...(ael ? { ael } : {}) };
}

/** The open Epic pull request (epic/<parent>) of each parent, where the bot opened one. */
async function epicPulls(api: GitHub, parents: number[]): Promise<EpicPull[]> {
  const [owner] = EPIC_REPO.split("/");
  return Promise.all(
    parents.map(async (parent) => {
      try {
        const [p] = await api.rest<{ number: number; html_url: string }[]>("GET", `/repos/${EPIC_REPO}/pulls?state=open&head=${owner}:${encodeURIComponent(`epic/${parent}`)}`);
        return p ? { parent, number: p.number, url: p.html_url } : { parent };
      } catch (e) {
        console.log(`could not read the Epic pull request of #${parent}: ${e}`);
        return { parent };
      }
    }),
  );
}

/** The latest `epic-approved` of the commit, if any. Undefined too when it could not be read (no permission). */
async function statusOf(statuses: GitHub | undefined, repo: string, sha: string): Promise<Status | undefined> {
  if (!statuses) return undefined;
  try {
    const combined = await statuses.rest<{ statuses: { context: string; state: string; description: string | null }[] }>("GET", `/repos/${repo}/commits/${sha}/status`);
    const s = combined.statuses.find((x) => x.context === EPIC_APPROVED);
    return s && { state: s.state, description: s.description };
  } catch (e) {
    if (!isStatus(e, 403, 404)) throw e;
    console.log(`could not read ${EPIC_APPROVED} of ${sha.slice(0, 7)}: ${e}`);
    return undefined;
  }
}

/**
 * Puts the commit status `epic-approved` on a commit. Every write of it goes through here: this bot's, and the Epic
 * bot's once an Epic pull request is approved, or no longer is (#897).
 */
export async function setEpicApproved(api: GitHub, repo: string, sha: string, state: "success" | "pending" | "failure" | "error", description: string, url?: string): Promise<void> {
  await api.rest("POST", `/repos/${repo}/statuses/${sha}`, { state, context: EPIC_APPROVED, description, ...(url ? { target_url: url } : {}) });
}

/**
 * Works out what the bot does about the pull request, writing nothing. approving: for the Epic bot, about to put
 * `epic-approved` to success on one that waits.
 */
export async function decide(c: Clients, repo: string, number: number, approving = false): Promise<Decision> {
  const loaded = await load(c.api, repo, number);
  const { pr, changedFiles } = loaded;
  // What GitHub linked and what the body closes, together (#954): a sub PR stacked on another one's branch has nothing
  // linked, and either side naming a sub-issue of an Epic that waits makes it wait
  const fromBody = await bodyClosing(c.api, repo, loaded.body, loaded.closing);
  const closing = [...loaded.closing, ...fromBody.issues];
  const closingTotal = loaded.closingTotal + fromBody.issues.length + fromBody.more;
  // Gasho.Epic keeps files out of auto-merge (#866); in the other repositories, loosening `.ael/` makes a sub PR wait
  // (#1202, #2057). A closed one needs neither.
  const changed = pr.state === "open" ? await files(c.api, repo, number, pr.headSha, changedFiles) : undefined;
  const gate: Gate = closingTotal > closing.length && pr.baseRepo !== EPIC_REPO && pr.state === "open" ? waitAll(closing) : gateOf(pr, closing, changed);
  const pulls = gate.kind === "wait" ? await epicPulls(c.api, gate.parents) : [];
  const now = gate.kind === "none" ? undefined : await statusOf(c.statuses, repo, pr.headSha);
  const status = statusStep(gate, now, pulls);
  const required = closingTotal > closing.length ? [] : await requiredChecks(c.api, repo, pr.baseRef);
  const base: Eligibility = closingTotal > closing.length ? { ok: false, why: `閉じる Issue が ${MAX_CLOSING} より多い` } : eligibility(pr, closing, required.length, changed);
  const verdict = held(base, status.state, pulls);
  const d: Decision = { pr, closing, files: changed, gate, pulls, now, status, verdict, step: step(pr, verdict, isBot) };
  // The checks' age counts only where this lets the pull request into main (#2241)
  const letsIn = approving ? base.ok && gate.kind === "wait" : verdict.ok && (d.step.kind === "enable" || status.write?.state === "success");
  if (letsIn) {
    const { checks, mainAt } = await checkAges(c.api, repo, pr.headSha);
    d.old = oldChecks(required, checks, mainAt, Date.now());
  }
  return d;
}

/** With more closing issues than were read, the ones not read may be under an Epic that waits: so it waits. */
function waitAll(closing: ClosingIssue[]): Gate {
  const parents = [...new Set(closing.flatMap((i) => (i.parentRepo === EPIC_REPO && i.parentNumber !== undefined ? [i.parentNumber] : [])))].sort((a, b) => a - b);
  return { kind: "wait", parents };
}

const runUrl = () =>
  process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined;

/** Tells the Epic bot that a sub-issue's pull request changed (as epic-notify does), so it looks again without waiting. */
async function notifyEpic(api: GitHub, closing: ClosingIssue[], parents: number[]): Promise<void> {
  for (const parent of parents) {
    const i = closing.find((x) => x.parentRepo === EPIC_REPO && x.parentNumber === parent);
    if (!i) continue;
    try {
      await api.rest("POST", `/repos/${EPIC_REPO}/dispatches`, { event_type: "sub-issue-changed", client_payload: { repo: i.repo.split("/")[1], number: i.number } });
    } catch (e) {
      console.log(`could not tell the Epic bot about ${i.repo}#${i.number}: ${e}`);
    }
  }
}

/** Writes the status the decision calls for. What it did, for the summary. */
async function writeStatus(c: Clients, repo: string, d: Decision): Promise<string | undefined> {
  if (d.gate.kind === "none") return undefined;
  const w = d.status.write;
  if (!w) return `\`${EPIC_APPROVED}\` は、もう ${d.status.state}${d.now?.description ? `（${d.now.description}）` : ""}`;
  if (!c.statuses) return `\`${EPIC_APPROVED}\` を付けられない（ステータスを書くトークンが無い）。${d.status.state} として扱う`;
  const url = d.gate.kind === "wait" ? d.pulls.find((p) => p.url)?.url ?? `https://github.com/${EPIC_REPO}/issues/${d.gate.parents[0]}` : runUrl();
  try {
    await setEpicApproved(c.statuses, repo, d.pr.headSha, w.state, w.description, url);
  } catch (e) {
    if (!isStatus(e, 403, 404, 422)) throw e;
    return `\`${EPIC_APPROVED}\` を付けられなかった（${(e as Error).message.slice(0, 200)}）。${d.status.state} として扱う`;
  }
  // A sub PR that waits got a new head (Chusai merged main into it, say): the Epic bot looks at it again now.
  if (w.state === "pending" && d.gate.kind === "wait") await notifyEpic(c.api, d.closing, d.gate.parents);
  return `\`${EPIC_APPROVED}\` を ${w.state} にした（${w.description}）`;
}

const OLD = `必須のチェックが ${RECHECK_HOURS} 時間以上前のもの`;

/** What came of taking main in: done; same, the branch had all of it; or why it could not be. */
type TakenIn = { kind: "done"; line: string } | { kind: "same" } | { kind: "failed"; why: string };

/**
 * Takes main into the pull request's branch (#2241). By `merges` and not `pulls/<n>/update-branch`, which answers before it
 * merged and never says that it could not. The push is the App's, so it runs the workflows, which one by GITHUB_TOKEN would
 * not. A push that came in between is merged with main as well: its checks are the new head's.
 */
async function takeMainIn(api: GitHub, repo: string, pr: PullRequest): Promise<TakenIn> {
  try {
    const made = await api.rest<{ sha: string } | undefined>("POST", `/repos/${repo}/merges`, {
      base: pr.headRef,
      head: pr.defaultBranch,
      commit_message: `${pr.defaultBranch} を取り込む（${OLD}のため）`,
    });
    if (!made) return { kind: "same" };
    return { kind: "done", line: `${OLD}で、そのあとに ${pr.defaultBranch} が進んだので、${pr.defaultBranch} を取り込んだ（\`${made.sha.slice(0, 7)}\`）。新しい head で必須のチェックが通るまで main に入らない` };
  } catch (e) {
    if (isRateLimited(e) || !isStatus(e, 403, 404, 409, 422)) throw e;
    const text = (e as Error).message;
    const why = isStatus(e, 409) ? `${pr.defaultBranch} と衝突している` : (/"message":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1] ?? text).slice(0, 200);
    return { kind: "failed", why: `${OLD}で、${pr.defaultBranch} を取り込めなかった（${why}）` };
  }
}

/** Turns on auto-merge; when GitHub refuses because the required checks passed already, merges now. */
async function enable(api: GitHub, repo: string, pr: PullRequest, key: MergeMethod): Promise<string> {
  const method = MERGE_METHODS[key];
  if (!method) throw new Error(`unknown MERGE_METHOD ${key}; use squash, merge or rebase`);
  try {
    await api.graphql(
      `mutation($id: ID!, $method: PullRequestMergeMethod!) {
        enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method }) { clientMutationId }
      }`,
      { id: pr.nodeId, method },
    );
    return "自動マージを有効にした（必須のチェックが通ったらマージされる）";
  } catch (e) {
    if (!mergeableNow(e)) throw e;
  }
  await api.rest("PUT", `/repos/${repo}/pulls/${pr.number}/merge`, { merge_method: key, sha: pr.headSha });
  return "必須のチェックがもう通っていたので、すぐにマージした";
}

/** Turns auto-merge off. What it did, for the summary. */
async function disable(api: GitHub, pr: PullRequest, why: string): Promise<string> {
  await api.graphql(`mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }`, { id: pr.nodeId });
  return `${isBot(pr.autoMergeBy) ? "bot" : pr.autoMergeBy ?? "だれか"} が有効にした自動マージを外した：${why}`;
}

/**
 * Does what the decision calls for: the status first, then auto-merge. What it did, line by line, for the summary. Only
 * before a success does auto-merge go off first (#1449): the status may be the last check GitHub waited for to merge.
 */
export async function act(c: Clients, repo: string, d: Decision, method: MergeMethod = "squash"): Promise<string[]> {
  const { step } = d;
  // Nothing that lets the old head into main: neither the success nor auto-merge (#2241)
  const taken = d.old && (await takeMainIn(c.takeIn ?? c.api, repo, d.pr));
  if (taken?.kind === "done") return [taken.line];
  if (taken?.kind === "failed") return [`${taken.why}。古い結果のままではマージしない。${d.pr.defaultBranch} を取り込んで push すると、続ける`];
  const off = step.kind === "disable" && d.status.write?.state === "success" ? await disable(c.api, d.pr, step.why) : undefined;
  const lines: string[] = [];
  const s = await writeStatus(c, repo, d);
  if (s) lines.push(s);
  if (step.kind === "leave") lines.push(`そのまま：${step.why}`);
  else if (step.kind === "disable") lines.push(off ?? (await disable(c.api, d.pr, step.why)));
  else lines.push(await enable(c.api, repo, d.pr, method));
  const ael = d.files?.ael;
  if (ael) lines.push(ael.kept ? "`.ael/` の変更は、禁じる依存を緩めない。親の `bump:*` のとおりに扱う" : `\`.ael/\` の変更は、親の \`bump:*\` によらず人の承認を待つ：${ael.why}`);
  return lines;
}

/** Looks at the pull request again and acts: what the workflow does on each event. */
export async function review(c: Clients, repo: string, number: number, method: MergeMethod = "squash"): Promise<{ decision: Decision; lines: string[] }> {
  const decision = await decide(c, repo, number);
  return { decision, lines: await act(c, repo, decision, method) };
}

/**
 * For the Epic bot (#897), once the Epic pull request of the sub PR's parent is approved with what it holds now: puts
 * `epic-approved` success on the sub PR's head, then looks at the sub PR again, which turns auto-merge on when its base
 * is main. Head is the commit the Epic bot checked: when the sub PR has moved on since, nothing is written. A sub PR
 * stacked on another one's branch gets the success too, and its auto-merge once GitHub moves its base to main (the
 * pull request's `edited`). One token does it all but taking main in (takeIn, as in Clients): the Gasho Triage App's,
 * with commit statuses to write, so that the auto-merge it turns on is the bot's (isBot). A sub PR with `hold` (#1449) gets the success too, but no auto-merge: one
 * that is on goes off before the success, which may be the last check it waited for. One about to go into main on checks
 * that are too old (#2241) gets main taken in instead, and no success: the Epic bot comes back to it at the new head.
 * Blocked: why main could not be taken in, for the Epic pull request to say.
 */
export async function approveSubPr(api: GitHub, repo: string, number: number, head: string, pull: EpicPull, takeIn?: GitHub, method: MergeMethod = "squash"): Promise<{ line: string; blocked?: string }> {
  const c: Clients = { api, statuses: api, takeIn };
  const first = await decide(c, repo, number, true);
  if (first.pr.state !== "open") return { line: `${repo}#${number} は閉じている` };
  if (first.pr.headSha !== head) return { line: `${repo}#${number} の head が ${head.slice(0, 7)} から ${first.pr.headSha.slice(0, 7)} に変わった` };
  if (first.gate.kind !== "wait") return { line: `${repo}#${number} は承認を待たない（${first.gate.kind === "none" ? first.gate.why : "承認の要らない Epic の sub PR"}）` };
  const taken = first.old && (await takeMainIn(takeIn ?? api, repo, first.pr));
  if (taken?.kind === "done") return { line: `${repo}#${number}：${taken.line}` };
  if (taken?.kind === "failed") {
    const blocked = `${repo}#${number} は、${taken.why}`;
    return { line: blocked, blocked };
  }
  const off = first.pr.hold && first.step.kind === "disable" ? `${await disable(api, first.pr, first.step.why)}。` : "";
  if (first.now?.state !== "success" || first.now.description !== approvedDescription(pull)) {
    await setEpicApproved(api, repo, head, "success", approvedDescription(pull), pull.url ?? `https://github.com/${EPIC_REPO}/issues/${pull.parent}`);
  }
  const { lines } = await review(c, repo, number, method);
  return { line: `${repo}#${number}：\`${EPIC_APPROVED}\` を success にした。${off}${lines.join("。")}` };
}
