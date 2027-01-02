// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The submodule-update bot (4rtofl/Gasho.Epic#13), run by .github/workflows/epic.yml.
//
// For a parent issue in Gasho.Epic, the bot keeps one pull request on the branch epic/<parent>: one commit on top of
// main that moves each submodule to the merge commit of its last done sub-issue. The pull request is where the parent's
// work is reviewed, all at once (#175, #180): it opens as a draft when the parent is opened from an issue form (an empty
// commit before it has sub-issues), and the bot marks it ready once every sub-issue is on main. parentStance in plan.ts says which parents get
// one; the bot closes the draft of an `[EpicGames]` parent, of a parent of Gasho.Epic only (without `site`, #1761), and of
// a parent closed as not planned, and reopens a draft it closed itself once the parent gets one again (#816; one a person closed stays
// closed). The commit status `epic-acceptance` on that pull request says whether every sub-issue that counts is done,
// and for a parent that waits for an approval whether a code owner (.github/CODEOWNERS) approved what the pull request holds; the
// bot asks them for the review. What it holds is the sub PRs on main and their merge commits (content.ts, #745): the bot
// keeps its key for each head in the body, and an approval of an earlier commit with the key now still counts. When main
// moves, the bot builds the commit again on it only if the pull request, draft or not, moves other things now (a
// submodule's from or to, or the series'), or raises the series and main's versions.json changed. Otherwise it keeps its
// head, on the commit of main it was built on, so that its CI does not run again for nothing (#1566, #1806; keptBase in
// plan.ts). A draft is built on main as it is then before the bot marks it ready. Each run works the state
// out again from GitHub, so running it twice changes nothing.
//
// A run works out only the parents its event touches (#91; scopeOf in plan.ts says which). A workflow_dispatch with no
// issue works out every parent again: the ones the bot handles, and the ones with an open pull request. It starts at
// another parent each run and starts on none after ABSORB_MS, so that it ends well within the job's time and the ones
// left (in its warning and summary) are not the same each time (#1706). A Cloudflare
// Worker (infra/release-trigger) starts that every 10 minutes: GitHub has no event for linking a
// sub-issue to a parent. When the App's rate limit runs out, a run stops there and ends without failing: it logs
// the parents it did not get to, and the next 10-minute run does them. Every run logs the API requests it made.
// The workflow runs one at a time and keeps only the newest waiting run, so a run also takes on what the runs dropped
// since the one before it were for (dropped.ts, #1695): its own parents first, then theirs, each once, then, when the
// last sweep of every parent ended 30 minutes ago or more and one was dropped, every other parent. It starts on none of
// those after ABSORB_MS, to stay within the job's time, and leaves them to the next 10-minute run. One of them failing
// fails the run at the end, after the others; the dropped runs not being readable only gives a warning.
// Things every parent reads the same (main, .gitmodules, versions.json, the releases) are read once a run.
// For a bump:minor or bump:major parent, the same commit raises the series in versions.json (#14), once the series on
// main has come out (an app published <series>.0); until then the series on main takes the parent's work too.
// Whether a parent waits for an approval goes by its bump:* alone (scripts/lib/epic-approval.ts; #1741): bump:minor,
// bump:major and no bump:* do, bump:patch passes on the required checks. For one that waits, once every sub-issue is on
// main (or ready, below), the bot puts `review:human` on the pull request and asks the code owners for a review.
// What the rules before #1741 left on an open pull request (former.ts: the labels, the request to the person the bot had
// chosen, the sub PRs held back) the bot clears the next time it looks at it.
// For every parent with a sub PR, the bot reads the bodies of its sub PRs and puts their screenshots in the body, with the
// ones that have neither an image nor the line `画面の変更：なし` named (shots.ts, #811). They hold nothing back (#1741).
// Sub PRs merged before the rule came into main do not count, and those of Gasho.Installer and Gasho.Senju are not asked
// for them (SHOTS_EXEMPT_REPOS, #1084, #1112). What it read is kept in the body; it reads again when the head changes, and
// every run for the sub PRs that had neither.
// For every parent, the bot reads the same sub PRs' bodies for the section `## 完了の条件と試験`
// (tests-map.ts, #1107), and the bodies of the sub-issues they close: while one has no such section, has not as many
// items as its sub-issues have conditions of completion, or has an item with neither `試験：` nor `試験にしない：`,
// `epic-acceptance` does not pass, whatever else it waits for. The body lists each sub PR's conditions and tests. Sub PRs
// opened before the rule came into main do not count. It is read again as the screenshots are.
// A parent with the label `site` (#1761) also changes what the official site says: its sub-issues in 4rtofl/Gasho are
// kept apart from the others (site.ts), and while it has none, or one of them has no pull request that closes it (open
// and no draft, or merged), `epic-acceptance` does not pass, and a parent that waits for an approval keeps its sub PRs
// out of main. The site's pull request is not waited for beyond that: a person merges it after the release. A sub-issue
// the App may not read (4rtofl/Gasho, while the App is not installed there) stops nothing but that parent's
// `epic-acceptance`, with `site` or without, and the body says so.
// The pull request also says what goes into the gitlink with it (carry.ts, #238, #239): the pull requests merged in
// each repository before the commit it moves to, in two groups (other Epics' sub PRs, and pull requests tied to no
// Epic). Since #894 main takes only approved work, so what it carries waits for nothing (#899: the waiting of #771 and
// #863, and the code owners' label to let one go, are gone). The pull requests are worked out only when the head changes
// and kept in the body.
// One thing is still waited for (revert.ts, #899): the sub PRs merged before #894 unapproved and reverted since. One
// that moves a submodule past such a sub PR and not past its revert does not pass `epic-acceptance`, approved itself or
// not, bump:patch or not, and says which reverts it waits for. The reverts are read once a run, for every parent, from
// #894's sub-issues; what cannot be read fails the run before the status is written (fails closed).
// A parent that waits for an approval (scripts/lib/epic-approval.ts approvalNeeded: bump:minor, bump:major, no bump:*)
// keeps its sub PRs out of main until its Epic pull request is approved (#894; the sub PRs' `epic-approved`, #896). Meanwhile its pull request points the submodules at the open sub PRs' heads, the top of each
// repository's stack (premerge.ts, #897), and is marked ready and reviewed once every sub-issue is on main or has a sub PR
// whose required checks passed and with no request for changes left (#1936). Until it is approved, a sub PR that goes back
// to draft or gets a request for changes turns it back into a draft, with the review request and `review:human` taken
// off, and once that is mended the review is asked for again. Once approved, it stays as it is, and the body and
// `epic-acceptance` say what each sub PR left waits for (premerge.ts heldUpBy). What it holds is the sub PRs' diffs then (content.ts diffKey), which Chusai taking main
// in and the merge keep. A sub PR under the top of its stack that changes them does not move the submodule: the bot then
// builds the commit again all the same, so that an approval of the one before does not count for it (#1781). When Chusai
// alone pushed to the sub PRs that changed since the approval was counted, it still counts, and a comment on the pull
// request lists the commits (solved.ts, #1939). Approved,
// the bot puts `epic-approved` on the sub PRs as success with the Gasho Triage App's token (SUB_PR_TOKEN;
// scripts/sub-pr's approveSubPr turns on their auto-merge), and their merges take them into main, from the bottom of each
// stack up; then the submodules point at the merge commits, as above, and `epic-acceptance`
// passes. It never passes while a submodule points at a sub PR's head. Not approved any more, the sub PRs' success goes
// back to pending. While approved with what it holds now (and not held), the body keeps when the bot first saw it so and
// the description of `epic-acceptance` (approved.ts, #1049): scripts/notify/ tells Discord of one stalled an hour.
// While the approval does not count, the bot keeps the label chusai:skip on those sub PRs, so that Chusai leaves them
// alone; once it does, it takes its labels off and starts chusai-approved.yml for the ones on main that conflict (chusai.ts,
// #1938).
// A bump:patch parent whose open sub PR loosens the forbidden dependencies of `.ael/`, or may (AEL, #1200, #1202, #2057:
// scripts/lib/epic-approval.ts loosensAel, scripts/lib/ael.ts) goes the same way: the sub PR bot holds that sub PR
// (`epic-approved` pending), and the bot points at the open sub PRs' heads, waits for a code owner's approval of what it holds
// now and then puts `epic-approved` on that sub PR.
// It reads the files of a bump:patch parent's open sub PRs every run for it. The other sub PRs of such a parent wait for
// nothing: the bot leaves their `epic-approved` alone, but for one that changes `.ael/`, loosens nothing and is still
// pending, as before #2057: that one it lets go. Once no open sub PR loosens `.ael/` (they went into main), the
// parent goes by its bump:* again.
// The bot assigns its pull request to the assignees of the parent's sub PRs (#1029): those on main, and the open ones
// it points at. It only adds them, so the ones a person put there stay.
// Pull requests on other branches get `epic-acceptance` from the workflow itself, not from here.
// The bot turns on auto-merge (squash) on its pull request out of draft whenever it is off (#81): it merges with no one
// looking once the required checks (`scripts` and `epic-acceptance`) pass. The `hold` label on the pull request holds
// it back: the bot neither marks it ready nor turns auto-merge on, and turns off auto-merge that is on. Otherwise,
// auto-merge someone turned on already stays as it is.
//
//   node scripts/epic/main.ts            act on the event in GITHUB_EVENT_NAME / GITHUB_EVENT_PATH
//   node scripts/epic/main.ts plan N     print what it would do for parent N; writes nothing
//                                        (--any: also for a parent that gets no pull request, to look at it;
//                                        --shots-since=<ISO time>: when the screenshot rule came in, shots.ts;
//                                        --tests-since=<ISO time>: when the rule of the tests came in, tests-map.ts)
//
// Environment: GH_TOKEN (the Gasho Epic App's token, #86: Gasho.Epic contents and pull requests, issues of all the
// repositories), STATUS_TOKEN (Gasho.Epic's commit statuses to read and write, `epic-acceptance`: the Gasho Triage App's
// token, #965, or the workflow's GITHUB_TOKEN while that cannot be made; not for plan), STATUS_TOKEN_NAME (which of them,
// for the usage in the summary; GITHUB_TOKEN when missing), RUNS_TOKEN (the workflow's GITHUB_TOKEN with actions: read,
// for the dropped runs, #1695; missing, they are not looked at), GITHUB_RUN_ID and GITHUB_RUN_NUMBER (this run),
// CHUSAI_TOKEN (the workflow's GITHUB_TOKEN with actions: write, to start chusai-approved.yml, #1938; missing, Chusai is
// not called), EPIC_ABSORB_MS (instead of ABSORB_MS, for the tests), SUB_PR_TOKEN (the Gasho
// Triage App's token with commit statuses, contents and pull requests to write in the repositories, #897: for the sub PRs'
// `epic-approved` and chusai:skip; missing, the bot does not touch the sub PRs and says so), GITHUB_OUTPUT (where `absorbed`, `swept`
// and `notify` go).

import { appendFileSync, readFileSync } from "node:fs";
import {
  changedSince,
  contentComment,
  contentKeyOf,
  diffComment,
  diffKey,
  diffsToRead,
  headsSeen,
  knownKey,
  lastDiffs,
  parseContentKeys,
  reviewKey,
  sameContent,
  withHead,
  type ContentKeys,
  type DiffFile,
  type DiffPull,
  type DiffState,
  type HeldPull,
} from "./content.ts";
import { SOLVED_MARKER, approvedHeadsComment, chusaiPushes, parseApprovedHeads, solvedComment, solvedOf, type Activity, type ApprovedHead, type ApprovedHeads, type Pushes } from "./solved.ts";
import {
  EPIC_APPROVED,
  brokenOf,
  goingIn,
  headsQuery,
  heldUpBy,
  mentionedOf,
  mentionedQuery,
  mergedGate,
  openPullsOf,
  parseHeads,
  parseMentioned,
  premergeTargets,
  readiness,
  readinessOf,
  requiredOf,
  stackedOf,
  stacksOf,
  toldByHeldUp,
  type HeadState,
  type OpenPull,
  type Stack,
} from "./premerge.ts";
import { FREE_DESCRIPTION, approveSubPr, approvedDescription, review as reviewSubPr, setEpicApproved, waitDescription } from "../sub-pr/run.ts";
import { SHOTS_FILE, bodiesQuery, merged, missingOf, parseBodies, parseShotsState, shotsSection, splitBySince, toRead, type ShotsState } from "./shots.ts";
import * as testsMap from "./tests-map.ts";
import { SITE_WAIT_NOTE, checkOf, siteGate, siteSection, splitSite, unreadLine } from "./site.ts";
import {
  alreadyInMain,
  candidatesAfter,
  carriedOf,
  carryComment,
  carrySection,
  commitsQuery,
  commitsToLookUp,
  emptyCarry,
  parseCarry,
  parseCommits,
  type Carry,
  type OwnPull,
  type Range,
} from "./carry.ts";
import { CHUSAI_WORKFLOW, callStep, chusaiComment, parseChusaiState, same, skipSteps, type ChusaiState, type Released } from "./chusai.ts";
import { approvedComment, approvedStateOf, parseApprovedState } from "./approved.ts";
import { FORMER_LABELS, formerReviewer, hadUiUx } from "./former.ts";
import { SWEEP_MS, knownRepos, readDropped, rotate, type Dropped } from "./dropped.ts";
import { REVERTS_QUERY, REVERT_WAIT_NOTE, parseReverted, parseReverts, revertGate, revertSection, revertWaits, revertedQuery, type RevertWait, type Reverted } from "./revert.ts";
import { env, github, isRateLimited, isStatus, readableSubIssues, usageLines, type GitHub } from "../lib/github.ts";
import { judgeAel, type PullFile } from "../lib/ael.ts";
import { AEL_MAX_FILES, inAel, loosensAel } from "../lib/epic-approval.ts";
import { declaresSize } from "../triage/plan.ts";
import {
  CONTEXT,
  EPIC,
  OWNER,
  APP_RELEASES,
  VERSIONS,
  acceptance,
  approvalNeeded,
  autoMergeStep,
  backToDraft,
  branchOf,
  bumpOf,
  CHUSAI_SKIP_LABEL,
  REVIEW_LABEL,
  classify,
  clip,
  closedBotPull,
  closedPullStep,
  commitMessage,
  epicIssueOfUrl,
  HOLD_LABEL,
  approvalOf,
  assigneesQuery,
  assigneesToAdd,
  gate,
  isCandidate,
  isHead,
  keptBase,
  isEpicGames,
  markReady,
  needsApproval,
  parentStance,
  parseCodeowners,
  reviewersToRequest,
  issueParents,
  mergeableNow,
  nextSeries,
  parentOfBranch,
  parseAssignees,
  parseVersions,
  parseGitmodules,
  prBody,
  prTitle,
  scopeOf,
  targets,
  versionsText,
  type Acceptance,
  type Approval,
  type Change,
  type ClosingPull,
  type Head,
  type Review,
  type Scope,
  type SeriesChange,
  type SubIssue,
  type Versions,
} from "./plan.ts";

const app: GitHub = github(env("GH_TOKEN"));
let statusClient: GitHub | undefined;
const statuses = () => (statusClient ??= github(env("STATUS_TOKEN")));
// The token that reads the workflow's runs (#1695): GITHUB_TOKEN with actions: read, which neither App has. Missing (by
// hand, in tests): the dropped runs are not looked at.
let runsClient: GitHub | undefined;
const runsApi = () => (process.env.RUNS_TOKEN ? (runsClient ??= github(process.env.RUNS_TOKEN)) : undefined);
const REPO = `/repos/${OWNER}/${EPIC}`;
// The token that starts chusai-approved.yml (#1938): GITHUB_TOKEN too, for the same reason.
let chusaiClient: GitHub | undefined;
const chusaiApi = () => (process.env.CHUSAI_TOKEN ? (chusaiClient ??= github(process.env.CHUSAI_TOKEN)) : undefined);
// The token for the sub PRs' `epic-approved` and their auto-merge (#897): the Gasho Triage App's, whose auto-merge the sub
// PR bot knows as its own (scripts/sub-pr). Missing: the bot leaves the sub PRs alone, and the body says why.
let subPrClient: GitHub | undefined;
const subPrApi = () => (process.env.SUB_PR_TOKEN ? (subPrClient ??= github(process.env.SUB_PR_TOKEN)) : undefined);

interface Issue {
  number: number;
  title: string;
  state: string;
  state_reason?: string | null;
  html_url: string;
  body?: string | null;
  labels: { name: string }[];
  sub_issues_summary?: { total: number };
  pull_request?: unknown;
}
interface Pull {
  number: number;
  state: string;
  title: string;
  body: string | null;
  merged_at: string | null;
  html_url: string;
  draft?: boolean;
  node_id?: string;
  labels?: { name: string }[];
  requested_reviewers?: { login: string }[];
  assignees?: { login: string }[] | null;
  user?: { login: string; type: string } | null;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
}

/**
 * The pull requests and issues read that mention a sub-issue (#954): among them, a sub PR stacked on another one's
 * branch, which GitHub does not link to it. More than these, and the sub-issue waits (premerge.ts readinessOf).
 */
const MAX_MENTIONS = 50;

const SUB_ISSUES = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      subIssues(first: 100) {
        nodes {
          number title state stateReason closedAt
          repository { name defaultBranchRef { name } }
          timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
            nodes { ... on ClosedEvent { closer {
              __typename
              ... on PullRequest { number merged mergedAt baseRefName headRefOid mergeCommit { oid } }
              ... on Commit { oid associatedPullRequests(first: 10) { nodes { number merged mergedAt baseRefName headRefOid mergeCommit { oid } } } }
            } } }
          }
          closedByPullRequestsReferences(first: 10, includeClosedPrs: false) {
            nodes { number state isDraft headRefOid headRefName baseRefName repository { name } }
          }
          mentions: timelineItems(itemTypes: [CROSS_REFERENCED_EVENT], last: ${MAX_MENTIONS}) {
            totalCount
            nodes { ... on CrossReferencedEvent { source { __typename ... on PullRequest { number state isDraft headRefOid headRefName baseRefName repository { name } } } } }
          }
        }
      }
    }
  }
}`;

/** The parent's sub-issues, and how many of them the App may not read (#1761). */
async function subIssues(parent: number): Promise<{ subs: SubIssue[]; refused: number }> {
  const data = await app.graphql<any>(SUB_ISSUES, { owner: OWNER, name: EPIC, number: parent }).catch((e) => readableSubIssues<any>(e));
  const nodes = data.repository.issue.subIssues.nodes as any[];
  const read = nodes.filter((n) => n);
  const subs = read.map((n): SubIssue => {
    const c = n.timelineItems.nodes[0]?.closer;
    const pull = (p: any): ClosingPull => ({ kind: "pull_request", number: p.number, merged: p.merged, baseRefName: p.baseRefName, mergeCommit: p.mergeCommit?.oid, mergedAt: p.mergedAt ?? undefined, head: p.headRefOid ?? undefined });
    const openPull = (p: any): OpenPull => ({ repo: p.repository.name, number: p.number, draft: !!p.isDraft, head: p.headRefOid, headRef: p.headRefName, base: p.baseRefName });
    const sameRepoOpen = (p: any) => p?.state === "OPEN" && p.repository?.name === n.repository.name;
    const closing = (n.closedByPullRequestsReferences?.nodes ?? []) as any[];
    const defaultBranch = n.repository.defaultBranchRef?.name ?? "main";
    const linked: OpenPull[] | undefined = n.state === "OPEN" ? closing.filter(sameRepoOpen).map(openPull) : undefined;
    // The open pull requests of its repository that mention it, but GitHub did not link (#954): the bot's own Epic pull
    // requests (epic/<n>) are left out, since they close the parent
    const mentions = (n.mentions?.nodes ?? []) as any[];
    const mentioned =
      n.state === "OPEN"
        ? mentions
            .map((m) => m?.source)
            .filter((p) => p?.__typename === "PullRequest" && sameRepoOpen(p) && parentOfBranch(String(p.headRefName)) === undefined && !linked!.some((l) => l.number === p.number))
            .map(openPull)
            .filter((p, i, all) => all.findIndex((q) => q.number === p.number) === i)
        : undefined;
    return {
      repo: n.repository.name,
      number: n.number,
      title: n.title,
      state: n.state,
      stateReason: n.stateReason,
      defaultBranch,
      closedAt: n.closedAt ?? undefined,
      closer:
        c?.__typename === "PullRequest"
          ? pull(c)
          : c?.__typename === "Commit"
            // the merge commit of the closing pull request, at times (#234): classify finds the pull request in pulls
            ? { kind: "commit", oid: c.oid, pulls: (c.associatedPullRequests?.nodes ?? []).map(pull) }
            : undefined,
      // The open pull requests that close an open sub-issue, in its repository (#897: premerge.ts)
      pulls: linked,
      mentioned: mentioned?.length ? mentioned : undefined,
      mentionsCut: n.state === "OPEN" && (n.mentions?.totalCount ?? 0) > mentions.length ? true : undefined,
      closing:
        n.state === "OPEN"
          ? closing
              .filter((p) => (p?.state === "OPEN" || p?.state === "MERGED") && p.repository?.name === n.repository.name && p.baseRefName === defaultBranch)
              .map((p) => ({ number: p.number, merged: p.state === "MERGED", draft: !!p.isDraft }))
          : undefined,
    };
  });
  return { subs, refused: nodes.length - read.length };
}

/** The pull requests from the parent's branch, newest first. */
async function pullsOf(parent: number): Promise<Pull[]> {
  const head = encodeURIComponent(`${OWNER}:${branchOf(parent)}`);
  return app.rest<Pull[]>("GET", `${REPO}/pulls?head=${head}&state=all&sort=created&direction=desc&per_page=10`);
}

/**
 * Turns on auto-merge (squash) on the bot's open pull request when it is off and the pull request is out of draft
 * (#81, #180), pinned to the bot's commit. With the `hold` label, turns auto-merge off instead.
 */
async function autoMerge(number: number, botHead: string, hold: boolean, dryRun: boolean) {
  const data = await app.graphql<any>(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) { id state isDraft headRefOid autoMergeRequest { enabledBy { login } } }
      }
    }`,
    { owner: OWNER, name: EPIC, number },
  );
  const p = data.repository.pullRequest;
  if (p.state !== "OPEN") return;
  const step = autoMergeStep({ draft: p.isDraft, hold, headSha: p.headRefOid, autoMerge: p.autoMergeRequest != null, autoMergeBy: p.autoMergeRequest?.enabledBy?.login }, botHead);
  if (step.kind === "leave") return console.log(`auto-merge of #${number}: left as it is (${step.why})`);
  if (step.kind === "disable") {
    if (dryRun) return console.log(`would turn off auto-merge of #${number} (${step.why})`);
    await app.graphql(`mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }`, { id: p.id });
    return console.log(`turned off auto-merge of #${number} (${step.why})`);
  }
  if (dryRun) return console.log(`would turn on auto-merge (squash) of #${number} at ${botHead.slice(0, 7)}`);
  try {
    await app.graphql(
      `mutation($id: ID!, $oid: GitObjectID!) {
        enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH, expectedHeadOid: $oid }) { clientMutationId }
      }`,
      { id: p.id, oid: botHead },
    );
    return console.log(`turned on auto-merge (squash) of #${number} at ${botHead.slice(0, 7)}: it merges once the required checks pass`);
  } catch (e) {
    if (!mergeableNow(e)) throw e;
  }
  // GitHub refuses auto-merge when the required checks passed already; merge now, still only that commit.
  await app.rest("PUT", `${REPO}/pulls/${number}/merge`, { merge_method: "squash", sha: botHead });
  console.log(`merged #${number} at ${botHead.slice(0, 7)}: the required checks had passed`);
}

/** Marks the bot's draft ready for review (#180). */
async function ready(pr: Pull, dryRun: boolean) {
  if (dryRun) return console.log(`would mark #${pr.number} ready for review`);
  const id = pr.node_id ?? (await app.rest<Pull>("GET", `${REPO}/pulls/${pr.number}`)).node_id;
  await app.graphql(`mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }`, { id });
  console.log(`marked #${pr.number} ready for review: every sub-issue is on main or has its sub PR ready`);
}

/**
 * Turns the bot's pull request back into a draft (#1936): a sub PR went back to draft or got a request for changes before
 * the approval. The label and the request to the code owners go first, so that no one is asked for what cannot go in, and
 * so that the bot asks again once it marks it ready (a run stopped in between does the rest the next time).
 */
async function unready(pr: Pull, dryRun: boolean): Promise<Pull> {
  if (dryRun) {
    console.log(`would turn #${pr.number} back into a draft: a sub PR went back to draft or has changes requested`);
    return pr;
  }
  await takeOff(pr, [REVIEW_LABEL.name], dryRun);
  const owners = (await codeownersOnce()).map((o) => o.toLowerCase());
  const requested = pr.requested_reviewers ?? [];
  const asked = requested.map((u) => u.login).filter((u) => owners.includes(u.toLowerCase()));
  if (asked.length > 0) {
    await app.rest("DELETE", `${REPO}/pulls/${pr.number}/requested_reviewers`, { reviewers: asked });
    console.log(`took back the request of ${asked.map((o) => `@${o}`).join(" ")} for a review of #${pr.number}`);
  }
  const id = pr.node_id ?? (await app.rest<Pull>("GET", `${REPO}/pulls/${pr.number}`)).node_id;
  await app.graphql(`mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { clientMutationId } }`, { id });
  console.log(`turned #${pr.number} back into a draft: a sub PR went back to draft or has changes requested`);
  return { ...pr, draft: true, labels: (pr.labels ?? []).filter((l) => l.name !== REVIEW_LABEL.name), requested_reviewers: requested.filter((u) => !asked.includes(u.login)) };
}

/** Closes the bot's draft of a parent that gets no pull request (#180). */
async function closeDraft(pr: Pull, why: string, dryRun: boolean) {
  if (dryRun) return console.log(`would close ${pr.html_url} (${why})`);
  await app.rest("PATCH", `${REPO}/pulls/${pr.number}`, { state: "closed" });
  console.log(`closed ${pr.html_url}: ${why}`);
}

/** Who closed a pull request (#816): its `closed_by`, read as an issue. */
async function closerOf(pr: Pull): Promise<string | undefined> {
  const issue = await app.rest<{ closed_by?: { login: string } | null }>("GET", `${REPO}/issues/${pr.number}`);
  return issue.closed_by?.login;
}

/**
 * Reopens the bot's pull request that the bot closed itself (#816), before the branch moves: GitHub does not reopen one
 * whose branch is gone (or was made again). Undefined when GitHub refuses: reconcile opens a new one.
 */
async function reopen(pr: Pull, dryRun: boolean): Promise<Pull | undefined> {
  if (dryRun) {
    console.log(`would reopen ${pr.html_url}: the bot had closed it`);
    return { ...pr, state: "open" };
  }
  try {
    const p = await app.rest<Pull>("PATCH", `${REPO}/pulls/${pr.number}`, { state: "open" });
    console.log(`reopened ${pr.html_url}: the bot had closed it`);
    return p;
  } catch (e) {
    if (!isStatus(e, 422)) throw e;
    console.log(`could not reopen ${pr.html_url} (the branch is gone?); opening another`);
    return undefined;
  }
}

let codeowners: Promise<string[]> | undefined;
/** The code owners of every file, from .github/CODEOWNERS on main: read once a run, and only when needed. */
const codeownersOnce = () =>
  (codeowners ??= mainOnce().then(async ({ sha }) => parseCodeowners((await app.text(`${REPO}/contents/.github/CODEOWNERS?ref=${sha}`)) ?? "")));

interface RestReview {
  id: number;
  user: { login: string; type: string } | null;
  state: string;
  commit_id: string;
  body: string | null;
  submitted_at?: string;
  html_url?: string;
}

/** The reviews of a pull request, read once per pull request a run. */
const reviewsCache = new Map<number, Promise<RestReview[]>>();
const reviewsOf = (number: number) => reviewsCache.get(number) ?? reviewsCache.set(number, app.all<RestReview>(`${REPO}/pulls/${number}/reviews`)).get(number)!;

/**
 * For a parent that waits for an approval, once every sub-issue is on main or ready: whether a code owner approved what the
 * pull request holds now (current: the head, or a commit with the same content, #745), and, when ask says so, a review
 * request to the code owners not asked yet (#180). Out of draft in this run (fresh), a comment on the same content from
 * before does not keep a code owner from being asked (#1936).
 */
async function approval(pr: Pull, head: string, current: (commit: string) => boolean, ask: boolean, dryRun: boolean, fresh = false): Promise<{ approval: Approval; owners: string[] }> {
  const owners = await codeownersOnce();
  const reviews: Review[] = (await reviewsOf(pr.number)).map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id }));
  const result = approvalOf(reviews, owners, head, current);
  if (result.kind !== "approved" && !pr.draft && ask) {
    const want = reviewersToRequest(owners, (pr.requested_reviewers ?? []).map((u) => u.login), fresh ? reviews.filter((r) => r.state !== "COMMENTED") : reviews, head, current);
    if (want.length > 0) {
      if (dryRun) console.log(`would ask ${want.map((o) => `@${o}`).join(" ")} for a review of #${pr.number}`);
      else {
        await app.rest("POST", `${REPO}/pulls/${pr.number}/requested_reviewers`, { reviewers: want });
        console.log(`asked ${want.map((o) => `@${o}`).join(" ")} for a review of #${pr.number}`);
      }
    }
  }
  return { approval: result, owners };
}

/** Whether a code owner's approval counts for what the sub PRs hold now, and by what (#1936, #1939). */
interface Standing {
  approved: boolean;
  /** The commits whose approval counts. */
  current: (commit: string) => boolean;
  /** The sub PRs' heads when an approval was counted, with what Chusai solved since, for the body (solved.ts). */
  heads: ApprovedHeads | undefined;
}

/**
 * Every place that counts an approval of a parent that waits for one goes through here. It counts for the content the sub
 * PRs hold now (keys, the diffs' first), as the table of the heads tells; then the heads now are kept, unless those of an
 * approval of the same content are. Another content than was approved counts too when Chusai alone pushed to the sub PRs
 * that changed since (#1939). Same: whether the head holds the content now; not when a sub PR changed under it (#1781).
 */
async function standingOf(pr: Pull, head: string, now: ApprovedHead[], keys: string[], table: ContentKeys, same = true): Promise<Standing> {
  const kept = parseApprovedHeads(pr.body);
  const by = async (current: Standing["current"]) => (await approval(pr, head, current, false, true)).approval.kind === "approved";
  const current = sameContent(same ? head : "", keys, table);
  if (await by(current)) return { approved: true, current, heads: kept?.key === keys[0] ? kept : { key: keys[0], pulls: now } };
  if (kept) {
    const before = sameContent(same ? head : "", [...keys, kept.key], table);
    const solved = (await by(before)) ? await solvedOf(kept, now, pushesOf) : undefined;
    if (solved) return { approved: true, current: before, heads: solved };
  }
  return { approved: false, current, heads: kept };
}

/**
 * The same while the sub PRs are not ready (#1936): approved, main taken into a sub PR runs its checks again, and the
 * approval still counts once they pass. The body keeps no key of the diffs meanwhile (content.ts headsSeen), so those of
 * the sub PRs that moved are read here, and only when a code owner approved at all.
 */
async function standingEarly(pr: Pull, head: string, held: HeldPull[], last: DiffState | undefined, open: OpenPull[]): Promise<Standing> {
  const { approval: any } = await approval(pr, head, () => true, false, true);
  if (any.kind !== "approved") return { approved: false, current: () => false, heads: parseApprovedHeads(pr.body) };
  const diffs = await diffsOf(held, last);
  const same = !(last?.head === head && changedSince(last, diffs));
  return standingOf(pr, head, headsOf(diffs, held, open), [contentKeyOf(diffs)], parseContentKeys(pr.body), same);
}

/** The sub PRs as an approval counted now sees them: the head (once merged, the one it went into main at) and the branch. */
function headsOf(diffs: DiffPull[], held: HeldPull[], open: OpenPull[]): ApprovedHead[] {
  const of = <T extends { repo: string; number: number }>(list: T[], d: DiffPull) => list.find((p) => p.repo === d.repo && p.number === d.number);
  return diffs.map((d) => ({ repo: d.repo, number: d.number, ref: (d.open && of(open, d)?.headRef) || "", head: d.open ? d.sha : (of(held, d)?.head ?? ""), key: d.key }));
}

/** The sub PRs of the done sub-issues, each once, with the commit each merged as and when. */
function donePulls(subs: SubIssue[]): OwnPull[] {
  const out: OwnPull[] = [];
  for (const s of subs) {
    const v = classify(s);
    if (v.kind === "done" && !out.some((p) => p.repo === s.repo && p.number === v.pr)) out.push({ repo: s.repo, number: v.pr, commit: v.commit, at: v.at, head: v.head });
  }
  return out;
}

/** The parent's own sub PRs: those on main, then the open ones of a parent that waits for an approval (#897). */
function ownPulls(subs: SubIssue[], pre: Premerge | undefined): OwnPull[] {
  return [...donePulls(subs), ...(pre?.pulls ?? []).map((p) => ({ repo: p.repo, number: p.number, commit: p.head, at: "", open: true }))];
}

async function labelExists(name: string): Promise<boolean> {
  try {
    await app.rest("GET", `${REPO}/labels/${encodeURIComponent(name)}`);
    return true;
  } catch (e) {
    if (!isStatus(e, 404)) throw e;
    return false;
  }
}

/** The labels this run made sure the repository has. */
const labelsMade = new Set<string>();
/** Puts a label on the pull request when it is not on, making the label when the repository has none yet. */
async function putOn(pr: Pull, label: { name: string; color: string; description: string }, dryRun: boolean) {
  if ((pr.labels ?? []).some((l) => l.name === label.name)) return;
  if (dryRun) return console.log(`would label #${pr.number} ${label.name}`);
  if (!labelsMade.has(label.name)) {
    if (!(await labelExists(label.name))) {
      await app.rest("POST", `${REPO}/labels`, label);
      console.log(`made the label ${label.name}`);
    }
    labelsMade.add(label.name);
  }
  await app.rest("POST", `${REPO}/issues/${pr.number}/labels`, { labels: [label.name] });
  console.log(`labeled #${pr.number} ${label.name}`);
}

/**
 * Puts chusai:skip on the pull request when it is not on (#905). Every run, not only when it opens one: a person may take
 * it off, and the pull requests opened before #905 have none.
 */
const skipChusai = (pr: Pull, dryRun: boolean) => putOn(pr, CHUSAI_SKIP_LABEL, dryRun);

/**
 * Assigns the pull request to the assignees of the sub PRs (#1029) it has not got: who did the work shows in the list of
 * pull requests. Adds only. GitHub refusing (the App may not write it) does not stop the run: the next one tries again.
 */
async function assignSubPullPeople(pr: Pull, pulls: { repo: string; number: number }[], dryRun: boolean) {
  if (pulls.length === 0) return;
  const add = assigneesToAdd((pr.assignees ?? []).map((a) => a.login), parseAssignees(await app.graphql<any>(assigneesQuery(pulls)), pulls));
  if (add.length === 0) return;
  const who = add.map((l) => `@${l}`).join(", ");
  if (dryRun) return console.log(`would assign #${pr.number} to ${who}: assigned to its sub PRs`);
  try {
    await app.rest("POST", `${REPO}/issues/${pr.number}/assignees`, { assignees: add });
    console.log(`assigned #${pr.number} to ${who}: assigned to its sub PRs`);
  } catch (e) {
    if (isRateLimited(e) || !isStatus(e, 403, 404, 422)) throw e;
    console.log(`::warning::could not assign #${pr.number} to ${who} (${e instanceof Error ? e.message.slice(0, 120) : e})`);
  }
}

/** Takes the labels off the pull request that are on it; one taken off meanwhile is fine. */
async function takeOff(pr: Pull, labels: readonly string[], dryRun: boolean) {
  for (const { name } of (pr.labels ?? []).filter((l) => labels.includes(l.name))) {
    if (dryRun) {
      console.log(`would take ${name} off #${pr.number}`);
      continue;
    }
    try {
      await app.rest("DELETE", `${REPO}/issues/${pr.number}/labels/${encodeURIComponent(name)}`);
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    console.log(`took ${name} off #${pr.number}`);
  }
}

// ---- What the rules before #1741 left (former.ts) ----

/**
 * Takes back the review request the bot had made under the rules before #1741, to the person it had chosen (kept in the
 * body): still asked, and not one the bot asks now (asks). Done before the body is written without it, so that a run
 * stopped in between takes it back again. A request a person made is not known apart, so only that one login goes.
 */
async function dropFormerRequest(pr: Pull, asks: string[], dryRun: boolean): Promise<Pull> {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const who = formerReviewer(pr.body);
  const requested = pr.requested_reviewers ?? [];
  if (!who || asks.some((o) => same(o, who)) || !requested.some((u) => same(u.login, who))) return pr;
  if (dryRun) console.log(`would take back the request of @${who} for a review of #${pr.number}`);
  else {
    await app.rest("DELETE", `${REPO}/pulls/${pr.number}/requested_reviewers`, { reviewers: [who] });
    console.log(`took back the request of @${who} for a review of #${pr.number}`);
  }
  return { ...pr, requested_reviewers: requested.filter((u) => !same(u.login, who)) };
}

/**
 * The open sub PRs of a bump:patch parent that waited for an approval under a rule before and do not now, for the parent's
 * `ui-ux` (#1741) or for any change of `.ael/` (#2057): those whose `epic-approved` is still pending are looked at again as the sub PR bot does (scripts/sub-pr/run.ts), which only
 * sees one when something happens to it. That passes the ones that wait for nothing. What cannot be written only warns:
 * the next run tries again.
 */
async function letGoFormer(tag: string, pulls: OpenPull[], heads: Map<string, HeadState>, dryRun: boolean) {
  const api = subPrApi();
  for (const p of pulls.filter((p) => heads.get(`${p.repo}#${p.number}`)?.approved?.state === "pending")) {
    const repo = `${OWNER}/${p.repo}`;
    if (dryRun || !api) {
      console.log(`${dryRun ? "would look" : "no SUB_PR_TOKEN to look"} at ${repo}#${p.number} again: ${tag} no longer waits for an approval`);
      continue;
    }
    try {
      for (const line of (await reviewSubPr({ api, statuses: api }, repo, p.number)).lines) console.log(`${repo}#${p.number}: ${line}`);
    } catch (e) {
      if (isRateLimited(e) || !isStatus(e, 403, 404, 422)) throw e;
      console.log(`::warning::${tag}: 承認を待たなくなった ${repo}#${p.number} を見直せなかった（${e instanceof Error ? e.message.slice(0, 120) : e}）`);
    }
  }
}

// ---- What the pull request carries along (#238, #239; carry.ts) ----

/** How main's gitlink stands to where the pull request points a submodule, and the commits in between when it moves it. */
interface SubmoduleStatus {
  path: string;
  repo: string;
  /** identical, behind, ahead or diverged, as compare says (identical too when main points there already). */
  status: string;
  range?: Range;
}

/** Whether `commit` is `to` or an ancestor of it: read once per pair a run. */
const containsCache = new Map<string, Promise<boolean>>();
function contains(repo: string, to: string, commit: string): Promise<boolean> {
  const k = `${repo}:${commit}...${to}`;
  let got = containsCache.get(k);
  if (!got) {
    got = app.rest<{ status: string }>("GET", `/repos/${OWNER}/${repo}/compare/${commit}...${to}`).then(
      (c) => c.status === "ahead" || c.status === "identical",
      (e) => {
        if (isStatus(e, 404)) return false;
        throw e;
      },
    );
    containsCache.set(k, got);
  }
  return got;
}

/** Candidates looked at per sub PR at most: the first commit on main after it merged nearly always took it. */
const MAX_CANDIDATES = 5;

/** The last 100 commits on main that changed a submodule's gitlink, newest first: read once per submodule a run. */
const pathCommits = new Map<string, Promise<{ sha: string; date: string; message: string }[]>>();
function pathCommitsOnce(path: string) {
  let got = pathCommits.get(path);
  if (!got) {
    got = mainOnce().then(async ({ sha }) =>
      (await app.rest<{ sha: string; commit: { message: string; committer: { date: string } | null } }[]>("GET", `${REPO}/commits?sha=${sha}&path=${encodeURIComponent(path)}&per_page=100`)).map(
        (c) => ({ sha: c.sha, date: c.commit.committer?.date ?? "", message: c.commit.message }),
      ),
    );
    pathCommits.set(path, got);
  }
  return got;
}

/**
 * The parent's own sub PRs that another Epic pull request put in main's gitlink first, and which one: the commits on
 * main that moved the submodule after the sub PR merged, oldest first, until one points at it or past it. What was
 * found before (known, from the body) stays: main's history does not change. by 0: looked for and not found (a gitlink
 * moved by hand, or long ago), not looked for again.
 */
async function earlierOf(parentNumber: number, own: OwnPull[], statuses: SubmoduleStatus[], known: Carry["earlier"]): Promise<Carry["earlier"]> {
  const out: Carry["earlier"] = [];
  for (const s of statuses) {
    for (const o of alreadyInMain(own, [s])) {
      const had = known.find((k) => k.repo === o.repo && k.pr === o.number);
      if (had) {
        out.push(had);
        continue;
      }
      let by = 0;
      for (const c of candidatesAfter(await pathCommitsOnce(s.path), s.path, o.at).slice(0, MAX_CANDIDATES)) {
        if (await contains(s.repo, c.to, o.commit)) {
          by = c.pr === parentNumber ? 0 : c.pr;
          break;
        }
      }
      out.push({ repo: o.repo, pr: o.number, by });
    }
  }
  return out;
}

/**
 * What the pull request carries along (carry.ts). The pull requests are kept in the body and worked out again only when
 * the head or the own sub PRs change (#90, #91): the commits come from the compares reconcile makes anyway, then one
 * GraphQL request for their pull requests and parents, and for the own sub PRs main has already, the commits on main
 * that moved their submodule.
 */
async function carryOf(parentNumber: number, subs: SubIssue[], all: OwnPull[], statuses: SubmoduleStatus[], head: string, body: string | null | undefined): Promise<Carry> {
  // The open sub PRs (#897) are the parent's own too: their commits are not carried along
  const own = donePulls(subs);
  const key = reviewKey(all);
  const prev = parseCarry(body);
  let carry: Carry;
  if (prev && prev.head === head && prev.key === key) carry = prev;
  else {
    carry = emptyCarry(head, key);
    const ranges = statuses.flatMap((s) => (s.range ? [s.range] : []));
    carry.unchecked = ranges.filter((r) => r.missing > 0).map((r) => ({ path: r.path, repo: r.repo, count: r.missing }));
    const look = commitsToLookUp(ranges, all);
    if (look.length > 0) {
      const infos = parseCommits(await app.graphql<any>(commitsQuery(look)), look);
      const { pulls, commits } = carriedOf(infos, all, parentNumber);
      carry.pulls = pulls;
      carry.commits = commits;
    }
    carry.earlier = await earlierOf(parentNumber, own, statuses, prev?.earlier ?? []);
  }
  console.log(
    `#${parentNumber}: carries ${carry.pulls.length} pull request(s) and ${carry.commits.length} bare commit(s)${carry.unchecked.length ? `; not looked at: ${carry.unchecked.map((u) => u.path).join(" ")}` : ""}${carry.earlier.some((e) => e.by) ? `; in main first: ${carry.earlier.filter((e) => e.by).map((e) => `${e.repo}#${e.pr} by #${e.by}`).join(" ")}` : ""}`,
  );
  return carry;
}

// ---- The sub PRs reverted out of main (#899; revert.ts) ----

let revertedCache: Promise<Reverted[]> | undefined;
/**
 * The sub PRs reverted out of main, with the merge commits of them and of their reverts: read once a run, for every
 * parent (two GraphQL requests; one when there is no revert yet). What cannot be read throws (revert.ts
 * RevertReadError), before the parent's status is written: it fails closed.
 */
const revertedOnce = () =>
  (revertedCache ??= (async () => {
    const reverts = parseReverts(await app.graphql<any>(REVERTS_QUERY));
    const reverted = reverts.length > 0 ? parseReverted(await app.graphql<any>(revertedQuery(reverts)), reverts) : [];
    console.log(`reverted out of main: ${reverted.map((r) => `${r.repo}#${r.number} by #${r.by}`).join(" ") || "none"}`);
    return reverted;
  })());

/** The reverted sub PRs the pull request carries without their reverts (revert.ts revertWaits). */
async function revertWaitsOf(tag: string, statuses: SubmoduleStatus[]): Promise<RevertWait[]> {
  const ranges = statuses.flatMap((s) => (s.range ? [s.range] : []));
  if (ranges.length === 0) return [];
  const reverted = (await revertedOnce()).filter((r) => ranges.some((g) => g.repo === r.repo));
  if (reverted.length === 0) return [];
  const waits = await revertWaits(ranges, reverted, (repo, ancestor, commit) => contains(repo, ancestor, commit));
  if (waits.length > 0) console.log(`${tag}: carries without their reverts: ${waits.map((w) => `${w.repo}#${w.number} (reverted by #${w.by})`).join(" ")}`);
  return waits;
}

// ---- Before the sub PRs are on main (#894, #897; premerge.ts) ----

const requiredCache = new Map<string, Promise<string[] | undefined>>();
/**
 * The checks a repository's rules require on its default branch, `epic-approved` left out: read once per repository a
 * run. Undefined when they cannot be read (then every check on a head counts, premerge.ts checksOf).
 */
function requiredOnce(repo: string, branch: string): Promise<string[] | undefined> {
  const k = `${repo}:${branch}`;
  let got = requiredCache.get(k);
  if (!got) {
    got = app.all<unknown>(`/repos/${OWNER}/${repo}/rules/branches/${encodeURIComponent(branch)}`).then(requiredOf, (e) => {
      if (isRateLimited(e) || !isStatus(e, 403, 404)) throw e;
      console.log(`could not read the rules of ${repo}'s ${branch} (${e instanceof Error ? e.message : e}): every check on a head counts`);
      return undefined;
    });
    requiredCache.set(k, got);
  }
  return got;
}

/** What the bot reads about the open sub PRs of a parent that waits for an approval. */
interface Premerge {
  stacks: Stack[];
  pulls: OpenPull[];
  heads: Map<string, HeadState>;
  required: Map<string, string[] | undefined>;
}

/**
 * The open sub PRs of a parent (premerge.ts openPullsOf), with those stacked on another one's branch, from their bodies'
 * Closes (#954): one query, only when a pull request GitHub did not link mentions an open sub-issue. They go into the
 * sub-issues' pulls, for everything after this.
 */
async function openSubPullsOf(subs: SubIssue[]): Promise<OpenPull[]> {
  const mentioned = mentionedOf(subs);
  if (mentioned.length > 0) {
    const bodies = parseMentioned(await app.graphql<any>(mentionedQuery(mentioned)), mentioned);
    for (const s of subs) if (s.mentioned) s.pulls = stackedOf(s, bodies);
  }
  return openPullsOf(subs);
}

/** What the bot reads about the open sub PRs; pulls, when openSubPullsOf read them already. */
async function premergeOf(subs: SubIssue[], open?: OpenPull[]): Promise<Premerge> {
  const pulls = open ?? (await openSubPullsOf(subs));
  const stacks = stacksOf(subs);
  const required = new Map<string, string[] | undefined>();
  for (const repo of new Set(pulls.map((p) => p.repo))) required.set(repo, await requiredOnce(repo, subs.find((s) => s.repo === repo)?.defaultBranch ?? "main"));
  const heads = pulls.length > 0 ? parseHeads(await app.graphql<any>(headsQuery(pulls)), pulls) : new Map<string, HeadState>();
  return { stacks, pulls, heads, required };
}

/**
 * The open sub PRs that change `.ael/` (#1202), each with why it waits for a person, or undefined when it loosens nothing
 * (#2057, ael.ts): their files, AEL_MAX_FILES at most each (past that, they are taken to loosen it), as the sub PR bot
 * reads them. Drafts too: the sub PR bot holds them as well.
 */
async function aelPullsOf(pulls: OpenPull[]): Promise<Map<OpenPull, string | undefined>> {
  const out = new Map<OpenPull, string | undefined>();
  for (const p of pulls) {
    const repo = `${OWNER}/${p.repo}`;
    const list = await app.all<PullFile>(`/repos/${repo}/pulls/${p.number}/files`);
    const paths = list.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));
    const complete = list.length <= AEL_MAX_FILES;
    const ael = complete ? await judgeAel(app, repo, p.head, list) : undefined;
    if (loosensAel({ paths, complete, ael })) out.set(p, ael && !ael.kept ? ael.why : `変えたファイルが ${AEL_MAX_FILES} より多く、読み切れない`);
    else if (paths.some(inAel)) out.set(p, undefined);
  }
  return out;
}

/**
 * The key of each sub PR's diff (content.ts diffKey): its files before the merge, the merge commit's after. Kept in the
 * body (last, content.ts lastDiffs) and read again only for a sub PR whose commit changed (#90), and not for one that went
 * into main at the head it was read at (#1781).
 */
async function diffsOf(pulls: HeldPull[], last: DiffState | undefined): Promise<DiffPull[]> {
  const { read, kept } = diffsToRead(last, pulls);
  const got: DiffPull[] = [];
  for (const p of read) {
    const files: DiffFile[] = p.open
      ? await app.all<DiffFile>(`/repos/${OWNER}/${p.repo}/pulls/${p.number}/files`)
      : ((await app.rest<{ files?: DiffFile[] }>("GET", `/repos/${OWNER}/${p.repo}/commits/${p.sha}`)).files ?? []);
    got.push({ repo: p.repo, number: p.number, sha: p.sha, open: p.open, key: diffKey(files) });
  }
  return pulls.map((p) => got.find((g) => g.repo === p.repo && g.number === p.number) ?? kept.find((k) => k.repo === p.repo && k.number === p.number)!);
}

// ---- What Chusai solved since the approval (#1939; solved.ts) ----

/**
 * The pushes to a sub PR's branch from the head approved to the head now, when all are Chusai's: the last 100 changes of
 * the branch, which GitHub lists after it is deleted too. A list that cannot be read counts for nothing.
 */
async function pushesOf(p: ApprovedHead, to: string): Promise<Pushes> {
  const got = p.ref === "" ? { why: "Approve のときのブランチがわからない" } : await activityOf(p.repo, p.ref).then((list) => (Array.isArray(list) ? chusaiPushes(list, p.head, to) : list));
  const name = `${OWNER}/${p.repo}#${p.number}`;
  console.log("commits" in got ? `${name}: Chusai alone pushed since the approval (${got.commits.map((c) => c.slice(0, 7)).join(" ")})` : `${name}: the approval does not count for its new diff: ${got.why}`);
  return got;
}

async function activityOf(repo: string, ref: string): Promise<Activity[] | { why: string }> {
  try {
    return await app.rest<Activity[]>("GET", `/repos/${OWNER}/${repo}/activity?ref=${encodeURIComponent(`refs/heads/${ref}`)}&per_page=100`);
  } catch (e) {
    if (isRateLimited(e) || !isStatus(e, 403, 404, 422)) throw e;
    return { why: `push の一覧を読めない（${e instanceof Error ? e.message.slice(0, 120) : e}）` };
  }
}

/**
 * Lists what Chusai solved in the bot's one comment on the pull request, written again when it changed. GitHub refusing
 * it does not stop the run: the next one tries again.
 */
async function commentSolved(pr: Pull, solved: ApprovedHeads, dryRun: boolean) {
  const body = solvedComment(solved);
  if (!body) return;
  if (dryRun) return console.log(`would comment on #${pr.number}:\n${body}`);
  try {
    const comments = await app.all<{ id: number; body?: string | null; user: { type: string } | null }>(`${REPO}/issues/${pr.number}/comments`);
    const mine = comments.find((c) => c.user?.type === "Bot" && (c.body ?? "").startsWith(SOLVED_MARKER));
    if (mine?.body === body) return;
    if (mine) await app.rest("PATCH", `${REPO}/issues/comments/${mine.id}`, { body });
    else await app.rest("POST", `${REPO}/issues/${pr.number}/comments`, { body });
    console.log(`listed on #${pr.number} what Chusai solved since the approval`);
  } catch (e) {
    if (isRateLimited(e) || !isStatus(e, 403, 404, 422)) throw e;
    console.log(`::warning::#${pr.number} に Chusai が解いたコミットを並べられなかった（${e instanceof Error ? e.message.slice(0, 120) : e}）`);
  }
}

/**
 * The sub PRs' `epic-approved` (#897), once the parent's work is approved with what it holds now (approved): every open
 * sub PR whose head does not have the Epic bot's success gets it (approveSubPr, which turns on its auto-merge when its base
 * is main). Not approved (or held), a success on an open sub PR's head goes back to pending: the Epic bot's, as the
 * approval of that content no longer stands, and the sub PR bot's FREE_DESCRIPTION, left from before the parent waited
 * for an approval. Without SUB_PR_TOKEN, nothing is written; what blocks it, for the body. A bump:patch parent that waits
 * only for its sub PRs that may loosen `.ael/` (#1202) touches only those (only): the others' success is the sub PR bot's,
 * which it would write again.
 */
async function releaseSubPulls(parent: number, pr: Pull, pre: Premerge, approved: boolean, dryRun: boolean, only?: OpenPull[]): Promise<string | undefined> {
  const epic = { parent, number: pr.number, url: pr.html_url };
  const api = subPrApi();
  const todo: { p: OpenPull; to: "success" | "pending" }[] = [];
  for (const p of pre.pulls) {
    if (only && !only.some((o) => o.repo === p.repo && o.number === p.number)) continue;
    const now = pre.heads.get(`${p.repo}#${p.number}`)?.approved;
    if (approved && !(now?.state === "success" && now.description === approvedDescription(epic))) todo.push({ p, to: "success" });
    if (!approved && now?.state === "success") todo.push({ p, to: "pending" });
  }
  if (todo.length === 0) return undefined;
  if (!api && !dryRun) {
    const why = "sub PR の `epic-approved` を書くトークン（SUB_PR_TOKEN）が無いので、bot は sub PR を main に入れられない";
    console.log(`#${pr.number}: ${why}`);
    return why;
  }
  let blocked: string | undefined;
  for (const { p, to } of todo) {
    const repo = `${OWNER}/${p.repo}`;
    if (dryRun) {
      console.log(`would set ${EPIC_APPROVED} of ${repo}#${p.number} at ${p.head.slice(0, 7)} to ${to}`);
      continue;
    }
    try {
      if (to === "success") console.log(await approveSubPr(api!, repo, p.number, p.head, epic));
      else {
        await setEpicApproved(api!, repo, p.head, "pending", waitDescription([epic]), pr.html_url);
        console.log(`${EPIC_APPROVED} of ${repo}#${p.number} at ${p.head.slice(0, 7)} back to pending: #${pr.number} is not approved with what it holds now`);
      }
    } catch (e) {
      // The App may not write commit statuses yet (or the sub PR is gone): say so and go on; the next run tries again
      if (isRateLimited(e) || !isStatus(e, 403, 404, 422)) throw e;
      const why = `${repo}#${p.number} の \`${EPIC_APPROVED}\` を書けなかった（${e instanceof Error ? e.message.slice(0, 120) : e}）。Gasho Triage の App の Commit statuses の権限を確かめる`;
      console.log(`::warning::#${pr.number}: ${why}`);
      blocked ??= why;
    }
  }
  return blocked;
}

// ---- Chusai on the sub PRs, before and after the approval (#1938; chusai.ts) ----

/** As CHUSAI_SKIP_LABEL, for the sub PRs' repositories. */
const SUB_PR_SKIP_LABEL = { ...CHUSAI_SKIP_LABEL, description: "Chusai がこの PR に main を取り込まない（bot は、Epic の PR の承認まで付ける。Gasho.Epic#1938）" };

/** The repositories this run made sure have SUB_PR_SKIP_LABEL. */
const skipLabelIn = new Set<string>();
/** Puts chusai:skip on a sub PR, or takes it off. False when GitHub refuses: that stops nothing, the next run tries again. */
async function setSkip(p: OpenPull, to: "on" | "off", dryRun: boolean): Promise<boolean> {
  const { name } = SUB_PR_SKIP_LABEL;
  const what = `${OWNER}/${p.repo}#${p.number}`;
  if (dryRun) return console.log(to === "on" ? `would label ${what} ${name}` : `would take ${name} off ${what}`), true;
  const api = subPrApi();
  if (!api) return console.log(`no SUB_PR_TOKEN to ${to === "on" ? `label ${what} ${name}` : `take ${name} off ${what}`}`), false;
  const repo = `/repos/${OWNER}/${p.repo}`;
  try {
    if (to === "on") {
      if (!skipLabelIn.has(p.repo)) {
        await api.rest("POST", `${repo}/labels`, SUB_PR_SKIP_LABEL).catch((e) => {
          if (!isStatus(e, 422)) throw e; // it has the label
        });
        skipLabelIn.add(p.repo);
      }
      await api.rest("POST", `${repo}/issues/${p.number}/labels`, { labels: [name] });
    } else {
      await api.rest("DELETE", `${repo}/issues/${p.number}/labels/${encodeURIComponent(name)}`).catch((e) => {
        if (!isStatus(e, 404)) throw e; // taken off meanwhile
      });
    }
    console.log(to === "on" ? `labeled ${what} ${name}` : `took ${name} off ${what}`);
    return true;
  } catch (e) {
    if (isRateLimited(e) || !isStatus(e, 403, 404, 422)) throw e;
    console.log(`::warning::could not ${to === "on" ? `label ${what} ${name}` : `take ${name} off ${what}`} (${e instanceof Error ? e.message.slice(0, 120) : e})`);
    return false;
  }
}

/** Starts chusai-approved.yml for a sub PR. Whatever goes wrong only warns, the rate limit too: the bot goes on without Chusai. */
async function callChusai(p: OpenPull, dryRun: boolean): Promise<boolean> {
  const what = `${OWNER}/${p.repo}#${p.number}`;
  if (dryRun) return console.log(`would call Chusai on ${what}: it conflicts with ${p.base}`), true;
  const api = chusaiApi();
  if (!api) return console.log(`no CHUSAI_TOKEN to call Chusai on ${what}`), false;
  try {
    await api.rest("POST", `${REPO}/actions/workflows/${CHUSAI_WORKFLOW}/dispatches`, { ref: "main", inputs: { repository: `${OWNER}/${p.repo}`, "pull-request": String(p.number) } });
    console.log(`called Chusai on ${what}: it conflicts with ${p.base}`);
    return true;
  } catch (e) {
    console.log(`::warning::${what} に Chusai を呼べなかった。次の実行でまた呼ぶ（${String(e instanceof Error ? e.message : e).replace(/\s+/g, " ").slice(0, 200)}）`);
    return false;
  }
}

/**
 * Keeps chusai:skip on the sub PRs that wait for the approval (waiting) and off the others, and calls Chusai on those the
 * approval counts for (released) that conflict with main. What the body keeps of it.
 */
async function settleChusai(subs: SubIssue[], o: { waiting: OpenPull[]; released: OpenPull[]; others: OpenPull[]; heads: Map<string, HeadState> }, was: ChusaiState, dryRun: boolean): Promise<ChusaiState> {
  const pulls = [...o.waiting, ...o.released, ...o.others];
  const heads = new Map(o.heads);
  for (const { p, to } of skipSteps(pulls, heads, (p) => o.waiting.includes(p))) {
    const k = `${p.repo}#${p.number}`;
    if (await setSkip(p, to, dryRun)) heads.set(k, { ...heads.get(k)!, skip: to === "on" ? "bot" : undefined });
  }
  const released: Released[] = [];
  for (const p of o.released) {
    const step = callStep(p, heads.get(`${p.repo}#${p.number}`), subs.find((s) => s.repo === p.repo)?.defaultBranch ?? "main", was.released.find((w) => same(w, p)));
    released.push({ repo: p.repo, number: p.number, looked: step === "done" || (step === "call" && (await callChusai(p, dryRun))) });
  }
  return { skip: pulls.filter((p) => heads.get(`${p.repo}#${p.number}`)?.skip === "bot"), released };
}

// ---- The screenshots of the sub PRs (#811; shots.ts) ----

/** `plan N --shots-since=<ISO time>`: when the rule came in, for a look before it is on main. */
const SHOTS_SINCE_ARG = process.argv.find((a) => a.startsWith("--shots-since="))?.slice("--shots-since=".length);

let shotsSince: Promise<string | undefined> | undefined;
/**
 * When the rule came into main: the date of the oldest commit on main that has SHOTS_FILE (of the last 100 that
 * changed it; past that, a later date, which counts fewer). Undefined while main does not have it. Read once a run, and
 * only for a parent with a sub PR.
 */
const shotsSinceOnce = () =>
  (shotsSince ??= SHOTS_SINCE_ARG
    ? Promise.resolve(SHOTS_SINCE_ARG)
    : mainOnce().then(async ({ sha }) => {
        const commits = await app.rest<{ commit: { committer: { date: string } | null } }[]>("GET", `${REPO}/commits?sha=${sha}&path=${encodeURIComponent(SHOTS_FILE)}&per_page=100`);
        return commits.at(-1)?.commit.committer?.date;
      }));

/**
 * What the counted sub PRs have in their bodies (shots.ts): kept in the body, and read again only for what may have
 * changed (toRead; #90). Undefined while the rule is not on main.
 */
async function shotsOf(tag: string, own: OwnPull[], head: string, body: string | null | undefined): Promise<{ state: ShotsState; before: OwnPull[] } | undefined> {
  const since = await shotsSinceOnce();
  if (!since) {
    console.log(`${tag}: ${SHOTS_FILE} is not on main yet; the screenshots are not looked at`);
    return undefined;
  }
  // An open sub PR (#897, at "") counts: it is not on main yet, so it came after the rule
  const { counted, before } = splitBySince(own, since);
  const key = reviewKey(counted);
  const { read, kept } = toRead(parseShotsState(body), head, key, counted);
  const got = read.length > 0 ? parseBodies(await app.graphql<any>(bodiesQuery(read)), read) : [];
  const state: ShotsState = { head, key, pulls: merged(counted, got, kept) };
  const missing = missingOf(state);
  console.log(
    `${tag}: screenshots of ${counted.length} sub PR(s)${read.length ? ` (read ${read.length})` : ""}${missing.length ? `; neither an image nor 画面の変更：なし: ${missing.map((p) => `${p.repo}#${p.number}`).join(" ")}` : ""}${before.length ? `; before the rule: ${before.length}` : ""}`,
  );
  return { state, before };
}

// ---- The conditions of completion and their tests in every sub PR's body (#1107; tests-map.ts) ----

/** `plan N --tests-since=<ISO time>`: when the rule came in, for a look before it is on main. */
const TESTS_SINCE_ARG = process.argv.find((a) => a.startsWith("--tests-since="))?.slice("--tests-since=".length);

let testsSince: Promise<string | undefined> | undefined;
/**
 * When the rule came into main: the date of the oldest commit on main that has TESTS_FILE (of the last 100 that changed
 * it, as shotsSinceOnce). Undefined while main does not have it. Read once a run, and only for a parent with a sub PR.
 */
const testsSinceOnce = () =>
  (testsSince ??= TESTS_SINCE_ARG
    ? Promise.resolve(TESTS_SINCE_ARG)
    : mainOnce().then(async ({ sha }) => {
        const commits = await app.rest<{ commit: { committer: { date: string } | null } }[]>("GET", `${REPO}/commits?sha=${sha}&path=${encodeURIComponent(testsMap.TESTS_FILE)}&per_page=100`);
        return commits.at(-1)?.commit.committer?.date;
      }));

/**
 * What the parent's own sub PRs have in their section `## 完了の条件と試験`, against their sub-issues' conditions
 * (tests-map.ts): kept in the body, and read again only for what may have changed (toRead; #90). Undefined while the rule
 * is not on main.
 */
async function testsOf(tag: string, subs: SubIssue[], own: OwnPull[], head: string, body: string | null | undefined): Promise<testsMap.TestsState | undefined> {
  const since = await testsSinceOnce();
  if (!since) {
    console.log(`${tag}: ${testsMap.TESTS_FILE} is not on main yet; the conditions and their tests are not looked at`);
    return undefined;
  }
  const pulls = own.map((p) => ({ repo: p.repo, number: p.number, issues: testsMap.issuesOf(subs, p) }));
  const key = reviewKey(own);
  const { read, kept } = testsMap.toRead(testsMap.parseTestsState(body), head, key, pulls);
  const got = read.length > 0 ? testsMap.parseTests(await app.graphql<any>(testsMap.testsQuery(read)), read, since) : [];
  const state: testsMap.TestsState = { head, key, pulls: testsMap.merged(pulls, got, kept) };
  const missing = testsMap.missingOf(state);
  const before = state.pulls.filter((p) => p.before).length;
  console.log(
    `${tag}: conditions and tests of ${pulls.length} sub PR(s)${read.length ? ` (read ${read.length})` : ""}${missing.length ? `; lacking: ${missing.map((p) => `${p.repo}#${p.number}`).join(" ")}` : ""}${before ? `; opened before the rule: ${before}` : ""}`,
  );
  return state;
}

async function setStatus(sha: string, a: Acceptance, targetUrl: string, dryRun: boolean) {
  if (dryRun) return console.log(`would set ${CONTEXT} on ${sha.slice(0, 7)}: ${a.state} ${a.description}`);
  const current = await statuses().rest<{ context: string; state: string; description: string | null }[]>(
    "GET",
    `${REPO}/commits/${sha}/statuses?per_page=100`,
  );
  const last = current.find((s) => s.context === CONTEXT);
  if (last && last.state === a.state && last.description === a.description) return;
  await statuses().rest("POST", `${REPO}/statuses/${sha}`, { state: a.state, description: a.description, context: CONTEXT, target_url: targetUrl });
  console.log(`${CONTEXT} on ${sha.slice(0, 7)}: ${a.state} ${a.description}`);
}

/** What every parent reads the same from main: read once a run (#91). */
interface MainState {
  sha: string;
  tree: string;
  entries: { path: string; mode: string; sha: string }[];
  submodules: { path: string; repo: string }[];
  versions: Versions;
  /** versions.json as it is written there. */
  versionsFile: string;
}
let mainState: Promise<MainState> | undefined;
const mainOnce = () => (mainState ??= readMain());

async function readMain(): Promise<MainState> {
  const sha = (await app.rest<{ object: { sha: string } }>("GET", `${REPO}/git/ref/heads/main`)).object.sha;
  const tree = (await app.rest<{ tree: { sha: string } }>("GET", `${REPO}/git/commits/${sha}`)).tree.sha;
  const entries = (await app.rest<{ tree: { path: string; mode: string; sha: string }[] }>("GET", `${REPO}/git/trees/${tree}?recursive=1`)).tree;
  const submodules = parseGitmodules((await app.text(`${REPO}/contents/.gitmodules?ref=${sha}`)) ?? "");
  const versions = await app.text(`${REPO}/contents/${VERSIONS}?ref=${sha}`);
  if (versions === undefined) throw new Error(`main has no ${VERSIONS}`);
  return { sha, tree, entries, submodules, versions: parseVersions(versions), versionsFile: versions };
}

/** The commits of main and their trees, newest first, as far as read: a page of 100 at a time, once a run. */
const mainTrees = new Map<string, string>();
let mainPages = 0;
let mainReadAll = false;

/**
 * The tree of a commit of main, for a head that stays on an earlier one (#1566), or undefined when main has no such
 * commit. Read from main's history rather than commit by commit, so that the pull requests share the requests (#966):
 * one for the last 100 commits, and another for each 100 further back a head is.
 */
async function mainTreeOf(sha: string): Promise<string | undefined> {
  const main = (await mainOnce()).sha;
  while (!mainTrees.has(sha) && !mainReadAll) {
    const commits = await app.rest<{ sha: string; commit: { tree: { sha: string } } }[]>("GET", `${REPO}/commits?sha=${main}&per_page=100&page=${++mainPages}`);
    for (const c of commits) mainTrees.set(c.sha, c.commit.tree.sha);
    mainReadAll = commits.length < 100;
  }
  return mainTrees.get(sha);
}

const versionsFiles = new Map<string, Promise<string | undefined>>();
/**
 * versions.json at an earlier commit of main, for a pull request that raises the series and whose head stays there
 * (#1806). Read once a run for each commit: such pull requests are often on the same one.
 */
function versionsFileAt(sha: string): Promise<string | undefined> {
  const read = versionsFiles.get(sha) ?? app.text(`${REPO}/contents/${VERSIONS}?ref=${sha}`);
  versionsFiles.set(sha, read);
  return read;
}

const released = new Map<string, Promise<boolean>>();
const seriesReleasedOnce = (series: string) => released.get(series) ?? released.set(series, seriesReleased(series)).get(series)!;

/** Whether any app has published the release `<series>.0` (a draft does not count). */
async function seriesReleased(series: string): Promise<boolean> {
  for (const { repo, prefix } of APP_RELEASES) {
    try {
      const r = await app.rest<{ draft: boolean }>("GET", `/repos/${OWNER}/${repo}/releases/tags/${prefix}${series}.0`);
      if (!r.draft) return true;
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
  }
  return false;
}

/** The head `plan` goes on with when the bot would build a commit again for what a sub PR changed (#1781): no review is of it. */
const NOT_BUILT = "0".repeat(40);

/** Brings the parent's branch, pull request and `epic-acceptance` in line with its sub-issues. */
async function reconcile(parentNumber: number, dryRun = false, any = false) {
  const tag = `#${parentNumber}`;
  const parent = await app.rest<Issue>("GET", `${REPO}/issues/${parentNumber}`);
  if (parent.pull_request) return console.log(`${tag} is a pull request; nothing to do`);
  const labels = parent.labels.map((l) => l.name);
  const pulls = await pullsOf(parentNumber);
  let open = pulls.find((p) => p.state === "open");
  // Where the sub-issues are decides whether the parent has a pull request (#180): read them only when that is open.
  const total = parent.sub_issues_summary?.total ?? 0;
  const reads = parent.state === "open" && total > 0 && !isEpicGames({ title: parent.title, labels });
  const { subs: all, refused } = reads ? await subIssues(parentNumber) : { subs: [], refused: 0 };
  const stance = any
    ? ({ kind: "handled" } as const)
    : parentStance({ state: parent.state, stateReason: parent.state_reason, title: parent.title, labels, subRepos: all.map((s) => s.repo), refused, declared: declaresSize(parent.body) });
  if (stance.kind !== "handled") {
    console.log(`${tag} gets no pull request: ${stance.why}`);
    if (!open) return;
    // Only the bot's draft is closed; a pull request out of draft (from before #180, or marked ready) only fails.
    if (stance.kind === "close" && open.draft) return closeDraft(open, stance.why, dryRun);
    return setStatus(open.head.sha, { state: "failure", description: `親の ${tag} には PR を開かない：${stance.why}`.slice(0, 140) }, parent.html_url, dryRun);
  }
  // A closed pull request stops a new one only when it is the bot's: one a person opened and closed is left out (#68).
  // The bot's own that the bot closed (a parent of Gasho.Epic only, until a sub-issue elsewhere is linked) is reopened
  // (#816); one a person closed stays closed.
  const closed = open ? undefined : closedBotPull(pulls);
  if (closed) {
    const step = closedPullStep({ author: closed.user?.login ?? "", closedBy: await closerOf(closed) }, stance);
    if (step.kind === "leave") return console.log(`${closed.html_url} was closed without merging (${step.why}); not opening another for ${tag}`);
    open = await reopen(closed, dryRun);
  }

  const { sha: mainSha, tree: mainTree, entries, submodules, versions: now, versionsFile } = await mainOnce();

  // A parent with `site` (#1761): from here on, subs is the sub-issues but the site's, and only siteGate reads those.
  // GitHub may leave a sub-issue out of the list instead of refusing it: for such a parent, fewer read than it has count
  // as refused too, so that it does not ask for a sub-issue that is there.
  const split = splitSite(labels, all);
  const { subs } = split;
  const site = checkOf(split, split.site && reads ? Math.max(refused, total - all.length) : refused);

  // A parent that waits for an approval (#894, #897): its sub PRs stay out of main until it is approved, and the pull
  // request points at their heads meanwhile (premerge.ts). So does any other parent with an open sub PR that loosens
  // `.ael/`, or may (#1202, #2057): the sub PR bot holds that one. Every other parent goes on its sub PRs on main, as before.
  const waits = approvalNeeded({ labels });
  let pre: Premerge | undefined;
  let ael: OpenPull[] = [];
  let aelWhy = new Map<OpenPull, string | undefined>();
  // The open sub PRs of a parent that waits for nothing, for the chusai:skip left on them (#1938)
  let freed: OpenPull[] = [];
  const chusaiWas = parseChusaiState(open?.body);
  if (waits) pre = await premergeOf(subs);
  else {
    const open = await openSubPullsOf(subs);
    freed = open;
    aelWhy = await aelPullsOf(open);
    ael = open.filter((p) => aelWhy.get(p) !== undefined);
    if (ael.length > 0) {
      pre = await premergeOf(subs, open);
      console.log(`${tag}: ${ael.map((p) => `${OWNER}/${p.repo}#${p.number} (${aelWhy.get(p)})`).join(" ")} may loosen .ael/: waits for an approval as a bump:minor parent does`);
    }
    // Those that waited under a rule before: a parent's ui-ux (#1741), any change of `.ael/` (#2057)
    const free = open.filter((p) => !ael.includes(p) && (hadUiUx(labels) || aelWhy.has(p)));
    if (free.length > 0) await letGoFormer(tag, free, pre?.heads ?? parseHeads(await app.graphql<any>(headsQuery(free)), free), dryRun);
  }

  const changes: Change[] = [];
  const kept: { path: string; why: string }[] = [];
  const diverged: string[] = [];
  const subStatuses: SubmoduleStatus[] = [];
  const tgts = pre ? premergeTargets(subs, submodules, pre.stacks) : targets(subs, submodules);
  for (const t of tgts) {
    const now = entries.find((e) => e.path === t.path && e.mode === "160000")?.sha;
    if (!now) {
      kept.push({ path: t.path, why: "main に、この submodule が無い" });
      continue;
    }
    if (now === t.commit) {
      subStatuses.push({ path: t.path, repo: t.repo, status: "identical" });
      continue;
    }
    // compare lists the commits of now...t.commit too (250 at most): what goes in with this pull request (carry.ts).
    const cmp = await app.rest<{ status: string; total_commits?: number; commits?: { sha: string }[] }>("GET", `/repos/${OWNER}/${t.repo}/compare/${now}...${t.commit}`);
    const listed = (cmp.commits ?? []).map((c) => c.sha);
    const range: Range | undefined =
      cmp.status === "ahead" ? { path: t.path, repo: t.repo, from: now, to: t.commit, commits: listed, missing: Math.max(0, (cmp.total_commits ?? listed.length) - listed.length) } : undefined;
    subStatuses.push({ path: t.path, repo: t.repo, status: cmp.status, range });
    if (cmp.status === "ahead") changes.push({ path: t.path, repo: t.repo, from: now, to: t.commit, pr: t.pr, premerge: t.premerge });
    // An open sub PR made before main's gitlink moved on has not got it (#897): pointed at for the review all the same,
    // since the merge commit on main it goes to at last has both
    else if (cmp.status === "diverged" && t.premerge) {
      changes.push({ path: t.path, repo: t.repo, from: now, to: t.commit, pr: t.pr, premerge: true });
      diverged.push(t.path);
    } else if (cmp.status === "diverged") kept.push({ path: t.path, why: `main の \`${now.slice(0, 7)}\` と \`${t.commit.slice(0, 7)}\` が分かれている` });
    // behind or identical: main already points at a later commit, which has this work too
  }

  // bump:minor and bump:major raise the series in versions.json in the same commit (#14).
  const bump = bumpOf(labels);
  const next = bump === "minor" || bump === "major" ? nextSeries(now, bump, parentNumber, await seriesReleasedOnce(now.series)) : undefined;
  const series: SeriesChange | undefined = next && { from: now.series, to: next.series };

  const subsDone = acceptance(subs);
  // What starts the review: every sub-issue on main, or, for a parent that waits for an approval, on main or with a
  // sub PR ready (premerge.ts readiness)
  const states = pre && readinessOf(subs, pre.stacks, pre.heads, pre.required);
  const allReady = states ? readiness(subs, states) : subsDone;
  // The same but for the requests for changes, which stop the review from being asked and not what is approved (#1936)
  const letIn = pre ? readiness(subs, readinessOf(subs, pre.stacks, pre.heads, pre.required, true)) : subsDone;
  const pointsPremerge = tgts.some((t) => t.premerge);
  console.log(`${tag}: ${changes.length} submodule(s) to move${pointsPremerge ? " (to sub PRs not on main yet)" : ""}, ${subsDone.state} (${subsDone.description})${pre ? `; ready: ${allReady.state} (${allReady.description})` : ""}`);

  // The parent's own sub PRs: those on main, and for a parent that waits for an approval, the open ones (#897)
  const own = ownPulls(subs, pre);
  const ripe = !!open && (open.draft ? allReady : letIn).state === "success";
  // A parent that waits for an approval holds its sub PRs' diffs (content.ts diffKey, #897), read once they are ready
  const held = own.map((p) => ({ repo: p.repo, number: p.number, sha: p.commit, open: !!p.open, head: p.head }));
  const last = pre && lastDiffs(open?.body);
  const diffs = pre && ripe ? await diffsOf(held, last) : undefined;
  // Another content now than the head was seen with, at the same head: a sub PR under the top of its stack changed, and the
  // head, which points at the top, did not move. An approval of it would count for what it does not hold (sameContent), so
  // the commit is built again; the table keeps the key of the one before (#1781). After a run that ended before it wrote
  // the body, the body has nothing of the head, and it stays. With every sub PR on main, the submodules point at the merge
  // commits, and the head has moved.
  const changedUnderHead = !!diffs && !!last && last.head === open?.head.sha && changedSince(last, diffs) && own.some((p) => p.open);

  const holdNow = (open?.labels ?? []).some((l) => l.name === HOLD_LABEL);
  const branch = branchOf(parentNumber);
  const message = commitMessage(parent, changes, series);
  // The branch is built even with no changes (#180): an empty commit on main opens the draft when the parent is opened,
  // and an open pull request never keeps an older state.
  let headSha = open?.head.sha;
  if (dryRun) {
    console.log(`would point ${branch} at a commit on ${mainSha.slice(0, 7)}${changedUnderHead ? " (a new one: a sub PR changed under the same head)" : ""}:\n${message}`);
    if (changedUnderHead) headSha = NOT_BUILT;
  } else {
    const items: object[] = changes.map((c) => ({ path: c.path, mode: "160000", type: "commit", sha: c.to }));
    if (next) items.push({ path: VERSIONS, mode: "100644", type: "blob", content: versionsText(next) });
    const treeOn = async (base: string) => (items.length === 0 ? base : (await app.rest<{ sha: string }>("POST", `${REPO}/git/trees`, { base_tree: base, tree: items })).sha);
    let head: Head | undefined;
    try {
      const ref = await app.rest<{ object: { sha: string } }>("GET", `${REPO}/git/ref/heads/${branch}`);
      const c = await app.rest<{ sha: string; tree: { sha: string }; parents: { sha: string }[]; message: string }>("GET", `${REPO}/git/commits/${ref.object.sha}`);
      head = { sha: c.sha, tree: c.tree.sha, parents: c.parents.map((p) => p.sha), message: c.message };
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    // A pull request that moves the same things keeps its head, on the commit of main it was built on (#1566, #1806):
    // building it again would only run its CI again. In the run that marks a draft ready, it is built on main as it is
    // now, before that.
    const base = changedUnderHead ? undefined : keptBase(open && { leavesDraft: markReady({ draft: open.draft ?? false, hold: holdNow }, allReady) }, head, message);
    const baseTree = base !== undefined && base !== mainSha ? await mainTreeOf(base) : undefined;
    // One that raises the series writes versions.json, and conflicts with main once main's is another, though the message,
    // which has the series alone, is the same
    const mayStay = async (at: string) => !next || (await versionsFileAt(at)) === versionsFile;
    if (base !== undefined && baseTree !== undefined && (await mayStay(base)) && isHead(head, { base, tree: await treeOn(baseTree), message })) {
      headSha = head!.sha;
      console.log(`${tag}: kept ${branch} at ${headSha.slice(0, 7)}, on ${base.slice(0, 7)} of main: it moves the same things`);
    } else {
      const tree = await treeOn(mainTree);
      if (!changedUnderHead && isHead(head, { base: mainSha, tree, message })) headSha = head!.sha;
      else {
        const commit = await app.rest<{ sha: string }>("POST", `${REPO}/git/commits`, { message, tree, parents: [mainSha] });
        if (head) await app.rest("PATCH", `${REPO}/git/refs/heads/${branch}`, { sha: commit.sha, force: true });
        else await app.rest("POST", `${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
        headSha = commit.sha;
        console.log(`pointed ${branch} at ${commit.sha.slice(0, 7)}${changedUnderHead ? ": a sub PR changed under the same head" : ""}`);
      }
    }
  }

  const carry = headSha ? await carryOf(parentNumber, subs, own, subStatuses, headSha, open?.body) : undefined;
  // The sub PRs reverted out of main that it carries without their reverts (#899): it waits for them
  const reverts = await revertWaitsOf(tag, subStatuses);
  // A code owner's approval: bump:minor, bump:major, and a parent with an open sub PR that may loosen `.ael/` (#1202)
  const need = needsApproval(bump) || ael.length > 0;
  // What the pull request holds (#745): the sub PRs on main and their merge commits. The bot keeps the key of every head
  // it puts there in the body, so that an approval of an earlier commit with the same content still counts. The carried
  // pull requests are left out of it: with the same own sub PRs, what it carries only gets fewer as main moves (#239).
  // A parent that waits for an approval holds its sub PRs' diffs instead (content.ts diffKey, #897): Chusai taking main
  // into a sub PR, and the sub PR going into main, keep them. The key of the merge commits (legacy) still counts while no
  // sub PR is open, so that the approvals of the pull requests from before #897 stand. While the diffs are not read (the
  // sub PRs are not ready), the head keeps the key of the diffs it was seen with, for its approval to count later (#1781),
  // and a new head the sub PRs' commits, to tell whether one changed under it. A head the body says nothing of, from
  // before #1781, stays so: what it held when it was approved is not known.
  const legacy = reviewKey(donePulls(subs));
  const seen = !pre || !headSha || last?.head === headSha || (!last && headSha === open?.head.sha) ? last : headsSeen(last, headSha, held);
  const contentKey = diffs ? contentKeyOf(diffs) : (knownKey(seen) ?? legacy);
  const accepted = diffs && !own.some((p) => p.open) ? [contentKey, legacy] : [contentKey];
  const contentKeys = headSha ? withHead(parseContentKeys(open?.body), headSha, contentKey) : parseContentKeys(open?.body);
  let current = sameContent(headSha ?? "", accepted, contentKeys);
  /** The heads of the sub PRs when an approval was counted (solved.ts, #1939), for the body. */
  let approvedHeads = pre && parseApprovedHeads(open?.body);
  // Approved with what it holds now, though its sub PRs may not be ready (#1936): what they wait for is told as such, and
  // a request for changes no longer counts. Not approved, one of them broken turns the pull request back into a draft
  const leaves = !!open && markReady({ draft: open.draft ?? false, hold: holdNow }, allReady);
  let standing: Standing | undefined;
  if (pre && open && headSha && (!open.draft || leaves)) {
    standing = diffs ? await standingOf(open, headSha, headsOf(diffs, held, pre.pulls), accepted, contentKeys) : await standingEarly(open, headSha, held, last, pre.pulls);
    if (diffs) current = standing.current;
    approvedHeads = standing.heads;
  }
  const approvedNow = !!standing?.approved;
  if (pre && open && backToDraft({ draft: open.draft ?? false }, brokenOf(pre.pulls, pre.heads), approvedNow)) open = await unready(open, dryRun);
  const inOrder = approvedNow ? letIn : allReady;
  const heldUp = pre && approvedNow ? heldUpBy(subs, pre.heads, pre.required) : undefined;
  // The label of a pull request that waits for the code owners (#1741), and off one that does not; and what the rules
  // before left on it. Before the body is written without the request the bot had made
  if (open) {
    if (allReady.state === "success" && need) await putOn(open, REVIEW_LABEL, dryRun);
    await takeOff(open, need ? FORMER_LABELS : [...FORMER_LABELS, REVIEW_LABEL.name], dryRun);
    open = await dropFormerRequest(open, need ? await codeownersOnce() : [], dryRun);
  }
  // Every parent with a sub PR: the screenshots of its sub PRs on main (#811), and of the open ones of a parent that waits
  // for an approval (#897). Shown only (#1741)
  const shots = headSha && own.length > 0 ? await shotsOf(tag, own, headSha, open?.body) : undefined;
  // Every parent with a sub PR: the conditions of completion and their tests in the sub PRs' bodies (#1107)
  const tests = headSha && own.length > 0 ? await testsOf(tag, subs, own, headSha, open?.body) : undefined;

  // A parent that waits for an approval (#897): approved with what it holds now (the approval and the tests
  // pass, out of draft or marked ready now, no `hold`), its sub PRs get `epic-approved` and go into main; not approved,
  // a success on them goes back to pending. Done before the body is written, so that the body says what blocks it.
  let release: { approved: boolean; blocked?: string } | undefined;
  // What `epic-acceptance` says last for such a parent: the reverts it waits for, the sub PRs going into main (mergedGate,
  // #897), and what blocks them once approved
  const finish = (x: Acceptance): Acceptance => {
    if (!pre) return revertGate(subsDone, x, reverts);
    let y = mergedGate(revertGate(inOrder, x, reverts), subsDone, pointsPremerge, pre.pulls, heldUp);
    if (heldUp && states && inOrder.state === "pending" && toldByHeldUp(states, heldUp)) y = goingIn(pre.pulls, heldUp);
    if (release?.blocked && release.approved) y = { state: "pending", description: clip(`承認済み。${release.blocked}`) };
    return y;
  };
  // Approved with what it holds now: when the bot first saw it, and why it has not merged yet (approved.ts, #1049)
  let approvedText: string | undefined;
  // The sub PRs held back until the approval: Gasho.Epic's own are not (scripts/sub-pr gateOf)
  const heldBack = pre ? (waits ? pre.pulls : ael).filter((p) => p.repo !== EPIC) : [];
  if (pre && open && headSha) {
    let g: Acceptance = inOrder;
    if (need && inOrder.state === "success") {
      const { approval: got, owners } = await approval(open, headSha, current, false, true);
      g = gate(inOrder, true, got, owners);
    }
    g = testsMap.testsGate(inOrder, g, tests);
    g = siteGate(inOrder, g, site);
    const draftAfter = (open.draft ?? false) && !markReady({ draft: open.draft ?? false, hold: holdNow }, allReady);
    const approved = g.state === "success" && !holdNow && !draftAfter;
    release = { approved, blocked: await releaseSubPulls(parentNumber, open, pre, approved, dryRun, waits ? undefined : ael) };
    const kept = approvedStateOf(parseApprovedState(open.body), approved, contentKey, finish(g).description, Date.now());
    approvedText = kept && approvedComment(kept);
  }

  // Before the approval Chusai leaves the sub PRs alone; once it counts, it is called on those that conflict (#1938). By
  // approvedNow, not by release.approved, which goes back while a sub PR's checks run again
  const counts = approvedNow && !holdNow;
  const others = (pre ? pre.pulls : freed.filter((p) => chusaiWas.skip.some((s) => same(s, p)))).filter((p) => !heldBack.includes(p));
  const chusaiHeads = pre?.heads ?? (others.length > 0 ? parseHeads(await app.graphql<any>(headsQuery(others)), others) : new Map<string, HeadState>());
  const chusaiText = chusaiComment(await settleChusai(subs, { waiting: counts ? [] : heldBack, released: counts ? heldBack : [], others, heads: chusaiHeads }, chusaiWas, dryRun));

  const title = prTitle(parent);
  const carryText = carry && {
    section: changes.length > 0 ? carrySection(carry, revertSection(reverts)) : carryComment(carry),
    wait: reverts.length > 0 ? REVERT_WAIT_NOTE : undefined,
    earlier: carry.earlier,
  };
  const body = prBody(
    parent,
    subs,
    changes,
    kept,
    series,
    bump,
    {
      content: [contentKeys.length ? contentComment(contentKeys) : "", diffs && headSha ? diffComment({ head: headSha, pulls: diffs }) : seen ? diffComment(seen, false) : "", approvedText ?? "", approvedHeads ? approvedHeadsComment(approvedHeads) : "", chusaiText ?? ""].filter(Boolean).join("\n") || undefined,
      carry: carryText,
      shots: shots && {
        section: shotsSection(shots.state, shots.before, "images"),
        notes: shotsSection(shots.state, shots.before, "notes"),
      },
      premerge: pre && {
        readiness: states!,
        heldUp: approvedNow ? heldUpBy(subs, pre.heads, pre.required, true) : undefined,
        diverged,
        blocked: release?.approved ? release.blocked : undefined,
        ael: waits ? undefined : ael.map((p) => `${OWNER}/${p.repo}#${p.number}：${aelWhy.get(p)}`),
      },
      tests: tests && { section: testsMap.testsSection(tests) },
      site: site.items && { section: siteSection(site), wait: SITE_WAIT_NOTE },
      unread: site.unread > 0 ? unreadLine(site.unread) : undefined,
    },
  );
  let pr = open;
  if (dryRun) {
    console.log(`would ${open ? `update ${open.html_url}` : "open a pull request"}: ${title}\n\n${body}`);
  } else if (!open) {
    try {
      pr = await app.rest<Pull>("POST", `${REPO}/pulls`, { title, body, head: branch, base: "main", draft: true });
      console.log(`opened ${pr.html_url}`);
    } catch (e) {
      if (!isStatus(e, 422)) throw e;
      pr = (await pullsOf(parentNumber)).find((p) => p.state === "open"); // another run opened it just now
      if (!pr) throw e;
    }
  } else if (open.title !== title || (open.body ?? "") !== body) {
    await app.rest("PATCH", `${REPO}/pulls/${open.number}`, { title, body });
    console.log(`updated ${open.html_url}`);
  }
  if (!pr || !headSha) return; // a dry run for a parent with no pull request yet
  // First, so that Chusai's run on a push to main right after the opening finds it on.
  await skipChusai(pr, dryRun);
  // The sub PRs on main, and of a parent that waits for an approval, the open ones it points at (not the drafts, #897)
  await assignSubPullPeople(pr, [...donePulls(subs), ...(pre?.pulls ?? []).filter((p) => !p.draft)], dryRun);

  if (approvedNow && approvedHeads) await commentSolved(pr, approvedHeads, dryRun);

  // Out of draft once every sub-issue is on main (or ready, for a parent that waits for an approval, #897), unless held
  // (#180).
  const hold = (pr.labels ?? []).some((l) => l.name === HOLD_LABEL);
  const draft = pr.draft ?? false;
  if (markReady({ draft, hold }, allReady)) {
    await ready(pr, dryRun);
    pr = { ...pr, draft: false };
  } else if (draft) console.log(`#${pr.number} stays a draft${hold ? ` (\`${HOLD_LABEL}\`)` : ""}`);

  // bump:minor and bump:major wait for a code owner's approval of what it holds now (#180). Whatever the approvals, it
  // waits while it carries a sub PR reverted out of main without its revert (#899).
  // A parent that waits for an approval goes through the same gates from readiness (ready); then, approved (all but the
  // merge passes), its sub PRs go into main, and `epic-acceptance` waits for them (mergedGate, #897).
  let a: Acceptance = inOrder;
  if (need && inOrder.state === "success") {
    const { approval: got, owners } = await approval(pr, headSha, current, true, dryRun, leaves);
    a = gate(inOrder, true, got, owners);
  }
  a = testsMap.testsGate(inOrder, a, tests);
  a = siteGate(inOrder, a, site);
  // A revert waited for does not hold the sub PRs back (release above): their merge into main takes the revert in.
  a = finish(a);
  await setStatus(headSha, a, parent.html_url, dryRun);
  // Only the bot's own branch gets here: pull requests on other branches still wait for a person (#81).
  await autoMerge(pr.number, headSha, hold, dryRun);
}

/** Every parent to work out: the open ones the bot handles, and those whose pull request is open (to fail it if not). */
async function allParents(): Promise<number[]> {
  const issues = await app.all<Issue>(`${REPO}/issues?state=open`);
  const handled = issues.filter(
    (i) => !i.pull_request && isCandidate({ state: i.state, title: i.title, labels: i.labels.map((l) => l.name), subIssues: i.sub_issues_summary?.total ?? 0, declared: declaresSize(i.body) }),
  );
  return [...new Set([...handled.map((i) => i.number), ...(await openPullParents())])].sort((a, b) => a - b);
}

/** The parents whose pull request (on the bot's branch epic/<n>) is open, or only those out of draft. */
async function openPullParents(ready = false): Promise<number[]> {
  const pulls = await app.all<Pull>(`${REPO}/pulls?state=open&base=main`);
  const parents = pulls.filter((p) => p.head.repo?.full_name === `${OWNER}/${EPIC}` && !(ready && p.draft)).map((p) => parentOfBranch(p.head.ref));
  return [...new Set(parents.filter((n) => n !== undefined))].sort((a, b) => a - b);
}

/** The issue's parent in Gasho.Epic, or undefined when it has none there. */
async function parentOf(repo: string, number: number): Promise<number | undefined> {
  try {
    const p = await app.rest<{ number: number; repository_url: string }>("GET", `/repos/${OWNER}/${repo}/issues/${number}/parent`);
    return epicIssueOfUrl(`${p.repository_url}/issues/${p.number}`);
  } catch (e) {
    if (isStatus(e, 404)) return undefined;
    throw e;
  }
}

async function parentsOf(scope: Scope): Promise<number[]> {
  switch (scope.kind) {
    case "all":
      return allParents();
    case "parents":
      return scope.parents;
    case "open-pulls":
      return openPullParents();
    case "none":
      return [];
    case "issue": {
      // An issues event carries parent_issue_url; a notice from another repository carries only the repository and number.
      const parent = scope.parentUrl === undefined ? await parentOf(scope.repo, scope.number) : epicIssueOfUrl(scope.parentUrl);
      return issueParents(scope, parent);
    }
  }
}

/**
 * How long after it started this run still starts on a parent of the dropped runs (#1695), or on any in a sweep of every
 * parent (#1706): with the 1 minute before main.ts and the parent it is at, it stays within 10 minutes, which is
 * epic.yml's timeout-minutes without the 5 for the words to Discord (#1788). The parents its own event touches are never
 * left out.
 */
const ABSORB_MS = Number(process.env.EPIC_ABSORB_MS || 7.5 * 60_000);
const STARTED = Date.now();
const inTime = () => Date.now() - STARTED < ABSORB_MS;
const warnDropped = (text: string, e?: unknown) => console.log(`::warning title=押し出された実行::${text}${e === undefined ? "" : `：${String(e instanceof Error ? e.message : e).replace(/\s+/g, " ")}`}`);

/** The runs dropped since the run before looked (dropped.ts), or undefined when they cannot be read: that stops nothing. */
async function droppedRuns(): Promise<Dropped | undefined> {
  const api = runsApi();
  if (!api) return undefined;
  try {
    const d = await readDropped(api, { run: Number(env("GITHUB_RUN_ID")), repos: knownRepos(), now: Date.now() });
    const what = d.targets.map((t) => (t.kind === "parent" ? `#${t.parent}` : `${t.repo}#${t.number}`));
    console.log(`dropped runs: ${d.runs} (${[...what, ...(d.main ? ["main moved"] : []), ...(d.sweep === "none" ? [] : ["every parent"])].join(" ") || "none"})`);
    if (d.sweep === "recent") console.log(`押し出された、すべての親の見直しは拾わない：前の見直しから ${SWEEP_MS / 60_000} 分たっていない`);
    return d;
  } catch (e) {
    warnDropped("押し出された実行を読めなかったので、この実行の親だけを作り直す", e);
    return undefined;
  }
}

/** The parents of the dropped runs, in order. What cannot be looked up is left to the next sweep of every parent. */
async function parentsOfDropped(d: Dropped, scope: Scope): Promise<number[]> {
  const parents = new Set<number>();
  const look = async (what: string, read: () => Promise<number[]>) => {
    try {
      for (const p of await read()) parents.add(p);
    } catch (e) {
      if (isRateLimited(e)) throw e;
      warnDropped(`${what} を読めなかったので、次の見直しに任せる`, e);
    }
  };
  for (const t of d.targets) {
    if (t.kind === "parent") parents.add(t.parent);
    else await look(`${t.repo}#${t.number} の親`, async () => issueParents(t, await parentOf(t.repo, t.number)));
  }
  // main moved: what a pull request out of draft moves may have changed, and one to be built again on main waits for its
  // checks. The drafts are left to the next sweep of every parent
  if (d.main && scope.kind !== "all" && scope.kind !== "open-pulls") await look("開いている PR", () => openPullParents(true));
  return [...parents];
}

/** Writes to the log, and to the job summary when there is one (GITHUB_STEP_SUMMARY). */
function summary(lines: string[]) {
  for (const l of lines) console.log(l);
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, lines.map((l) => `${l}\n`).join(""));
}

/**
 * Whether it tried all it took from the dropped runs (`absorbed`) and took a sweep on (`swept`), which steps of the job
 * keep for the next runs to read (dropped.ts, #1695), and whether the job tells Discord at its end (`notify`, #1788).
 */
function writeOutputs() {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${absorbed ? "absorbed=true\n" : ""}${swept ? "swept=true\n" : ""}${notify ? "notify=true\n" : ""}`);
}

function reportUsage() {
  const clients = [{ name: "Gasho Epic App", usage: app.usage() }];
  if (statusClient) clients.push({ name: `${process.env.STATUS_TOKEN_NAME || "GITHUB_TOKEN"} (statuses)`, usage: statusClient.usage() });
  if (runsClient) clients.push({ name: "GITHUB_TOKEN (runs)", usage: runsClient.usage() });
  summary(["", "### API", "", ...usageLines(clients).map((l) => `- ${l}`)]);
}

/** For the job's last steps (writeOutputs): it tried all it took from the dropped runs, and took a sweep on. */
let absorbed = false;
let swept = false;
/**
 * The job looks at the pull requests that wait for an approval (scripts/notify/, #1788): after a sweep of every parent,
 * and in place of a dropped one that is due, also when no time was left to work its parents out. Not after the other
 * runs, since it reads the comments and the reviews of each (#966).
 */
let notify = false;

async function main() {
  if (process.argv[2] === "plan") return reconcile(Number(process.argv[3]), true, process.argv.includes("--any"));
  const name = env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  const scope = scopeOf(name, event);
  console.log(`${name}: ${scope.why}`);
  notify = scope.kind === "all";
  const numbers = (list: number[]) => list.map((p) => `#${p}`).join(" ") || "なし";
  let own: number[] | undefined;
  let picked: number[] = [];
  const tried = new Set<number>();
  const done: number[] = [];
  let failure: { error: unknown } | undefined;
  const attempt = async (p: number) => {
    if (tried.has(p)) return;
    tried.add(p);
    await reconcile(p);
    done.push(p);
  };
  // What fails for a dropped run's parent, or for this run's own, does not keep the others waiting: the run fails at the
  // end. The rate limit stops it at once, as ever.
  const apart = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (e) {
      if (isRateLimited(e)) throw e;
      if (failure) console.log(`::error::${String(e instanceof Error ? e.message : e).replace(/\s+/g, " ")}`);
      failure ??= { error: e };
    }
  };
  const report = (stopped: string[] = []) =>
    summary([
      `### Epic`,
      "",
      `${name}: ${scope.why}`,
      "",
      `作り直した親：${numbers(done)}`,
      ...(picked.length > 0 ? ["", `押し出された実行から拾った親：${numbers(picked)}`] : []),
      ...(swept ? ["", "押し出された、すべての親の見直しも拾いました。"] : []),
      ...stopped,
    ]);
  try {
    own = await parentsOf(scope);
    console.log(`parents: ${own.map((p) => `#${p}`).join(" ") || "none"}${scope.kind === "all" ? " (all)" : ""}`);
    const dropped = await droppedRuns();
    if (dropped?.sweep === "due") notify = true;
    // This run's own parents, those of the dropped runs, then the rest of a dropped sweep. When its own are all of them
    // (or all with an open pull request), the dropped ones among them go first: someone may wait for them.
    const wide = scope.kind === "all" || scope.kind === "open-pulls";
    // A sweep of every parent starts at another one each run, and stops starting on them when its time is over (#1706)
    const sweep = scope.kind === "all";
    const byRun = (list: number[]) => rotate(list, Number(process.env.GITHUB_RUN_NUMBER) || 0);
    const late: number[] = [];
    const attemptOwn = async (p: number) => {
      if (!sweep || inTime()) await attempt(p);
      else if (!tried.has(p) && !late.includes(p)) late.push(p);
    };
    if (dropped && wide) {
      picked = await parentsOfDropped(dropped, scope);
      for (const p of picked) if (own.includes(p)) await apart(() => attemptOwn(p));
    }
    await apart(async () => {
      for (const p of sweep ? byRun(own!) : own!) await attemptOwn(p);
    });
    if (sweep && late.length > 0) {
      const text = `時間が足りないので、途中で止めた。始めなかった親：${numbers(late)}。次の 10 分ごとの補いで作り直す`;
      console.log(`::warning title=すべての親の見直し::${text}`);
      summary(["", text]);
      late.length = 0;
    }
    if (dropped) {
      if (!wide) picked = await parentsOfDropped(dropped, scope);
      const absorb = async (parents: number[]) => {
        for (const p of parents) {
          if (tried.has(p) || (sweep && own!.includes(p))) continue; // done, or said above not to be started
          if (inTime()) await apart(() => attempt(p));
          else late.push(p);
        }
      };
      await absorb(picked);
      if (dropped.sweep === "due" && scope.kind !== "all" && inTime()) {
        swept = true;
        await apart(async () => absorb(byRun(await allParents())));
      }
      if (late.length > 0) {
        const text = `時間が足りないので、押し出された実行の親を作り直さなかった：${numbers(late)}。次の 10 分ごとの補いで作り直す`;
        warnDropped(text);
        summary(["", text]);
      }
      absorbed = true;
    }
    report();
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    // The rate limit ran out: stop here and end without failing. The next 10-minute run works out every parent (#91).
    const what = own ? numbers([...new Set([...own, ...picked])].filter((p) => !done.includes(p))) : `作り直す親を決められなかった（${scope.why}）`;
    console.log(`::warning::API の上限に当たったので、作り直しを止めた。終えなかった親：${what}。次の 10 分ごとの補いで作り直す`);
    console.log(String(e instanceof Error ? e.message : e));
    report(["", `**API の上限に当たったので止めた。** 終えなかった親：${what}。次の 10 分ごとの補いで作り直します。`]);
  }
  if (failure) throw failure.error;
}

try {
  await main();
} finally {
  writeOutputs();
  reportUsage();
}
