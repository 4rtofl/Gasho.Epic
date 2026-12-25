// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The submodule-update bot (4rtofl/Gasho.Epic#13), run by .github/workflows/epic.yml.
//
// For a parent issue in Gasho.Epic, the bot keeps one pull request on the branch epic/<parent>: one commit on top of
// main that moves each submodule to the merge commit of its last done sub-issue. The pull request is where the parent's
// work is reviewed, all at once (#175, #180): it opens as a draft when the parent is opened from an issue form (an empty
// commit before it has sub-issues), and the bot marks it ready once every sub-issue is on main. parentStance in plan.ts says which parents get
// one; the bot closes the draft of an `[EpicGames]` parent, of a parent of Gasho.Epic only, and of a parent closed as
// not planned, and reopens a draft it closed itself once the parent gets one again (#816; one a person closed stays
// closed). The commit status `epic-acceptance` on that pull request says whether every sub-issue that counts is done,
// and for bump:minor and bump:major whether a code owner (.github/CODEOWNERS) approved what the pull request holds; the
// bot asks them for the review. What it holds is the sub PRs on main and their merge commits (content.ts, #745): the bot
// keeps its key for each head in the body, and an approval of an earlier commit with the key now still counts. When main
// moves, the bot builds the commit again on it; a draft that moves the same things (each submodule's from and to, and the
// series') keeps its head instead, on the commit of main it was built on, so that its CI does not run again for nothing
// (#1566; keptBase in plan.ts). It is built on main as it is then before the bot marks it ready. Each run works the state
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
// For a bump:minor or bump:major parent, once every sub-issue is on main, the bot routes the pull request to the
// automatic review (`review:auto`) or to a person (`review:human`) by the rules of rules.ts (route.ts, lane.ts; #215,
// #216), worked out again only when the head changes, and keeps the route in the body. review:auto pull requests are
// handed to the next job (`auto-review`, review.ts) through the step's output `reviews`. With EPIC_AUTO_REVIEW on,
// review:auto passes `epic-acceptance` on the automatic review's approval instead of a code owner's.
// A parent with the label `ui-ux` (#610) is not routed (pair.ts; #611, #619): whatever its bump:*, its pull request gets
// `review:ui-ux` (`review:two-approvals` until #711), the bot asks one of the people of the organization but those left
// out (the parent's assignees, or with none its author; pair.ts, #887) for a review, chosen at random and kept in the body,
// and `epic-acceptance` waits for NEEDED (pair.ts; one since #711) of the people not left out to approve what it holds
// (as above, #745). The pull requests with enough approvals go to the
// steps after this one through the step's output `approved` (for the staging stage, #614). A `ui-ux` parent whose
// sub-issues are all in PAIR_EXEMPT_REPOS (pair.ts; Gasho.GPUI for now, #677, Gasho.Installer and Gasho.Senju for good, #1065, #1112) goes on by
// its bump:* instead, as one without `ui-ux` does. For every `ui-ux` parent (those left out too), the bot reads the
// bodies of the sub PRs on main and puts their screenshots in the body (shots.ts, #811): while one has neither an image nor the line `画面の変更：なし`, `epic-acceptance` does
// not pass, whatever else it waits for. Sub PRs merged before the rule came into main do not count, and those of
// Gasho.Installer and Gasho.Senju are not asked for them (SHOTS_EXEMPT_REPOS, #1084, #1112). What it read is kept in the body; it reads again
// when the head changes, and every run for the sub PRs that had neither.
// For every parent (with `ui-ux` or not), the bot reads the same sub PRs' bodies for the section `## 完了の条件と試験`
// (tests-map.ts, #1107), and the bodies of the sub-issues they close: while one has no such section, has not as many
// items as its sub-issues have conditions of completion, or has an item with neither `試験：` nor `試験にしない：`,
// `epic-acceptance` does not pass, whatever else it waits for. The body lists each sub PR's conditions and tests. Sub PRs
// opened before the rule came into main do not count. It is read again as the screenshots are.
// The pull request also says what goes into the gitlink with it (carry.ts, #238, #239): the pull requests merged in
// each repository before the commit it moves to, in two groups (other Epics' sub PRs, and pull requests tied to no
// Epic). Since #894 main takes only approved work, so what it carries waits for nothing (#899: the waiting of #771 and
// #863, and the code owners' label to let one go, are gone). The carried sub PRs' diffs count in the route and the
// automatic review of bump:minor and bump:major as the own ones do. The pull requests are worked out only when the head
// changes and kept in the body.
// One thing is still waited for (revert.ts, #899): the sub PRs merged before #894 unapproved and reverted since. One
// that moves a submodule past such a sub PR and not past its revert does not pass `epic-acceptance`, approved itself or
// not, bump:patch or not, and says which reverts it waits for. The reverts are read once a run, for every parent, from
// #894's sub-issues; what cannot be read fails the run before the status is written (fails closed).
// A parent that waits for an approval (scripts/lib/epic-approval.ts approvalNeeded: bump:minor, bump:major, no bump:*,
// or `ui-ux` but those left out, #677, #1065) keeps its sub PRs out of main until its Epic pull request is approved (#894; the sub PRs'
// `epic-approved`, #896). Meanwhile its pull request points the submodules at the open sub PRs' heads, the top of each
// repository's stack (premerge.ts, #897), and is marked ready and reviewed once every sub-issue is on main or has a sub PR
// whose required checks passed. What it holds is the sub PRs' diffs then (content.ts diffKey), which Chusai taking main
// in and the merge keep. Approved, the bot puts `epic-approved` on the sub PRs as success with the Gasho Triage App's
// token (SUB_PR_TOKEN; scripts/sub-pr's approveSubPr turns on their auto-merge), and their merges take them into main,
// from the bottom of each stack up; then the submodules point at the merge commits, as above, and `epic-acceptance`
// passes. It never passes while a submodule points at a sub PR's head. Not approved any more, the sub PRs' success goes
// back to pending. While approved with what it holds now (and not held), the body keeps when the bot first saw it so and
// the description of `epic-acceptance` (approved.ts, #1049): the staging stage tells Discord of one stalled an hour.
// A bump:patch parent (without `ui-ux`, or one left out of it) whose open sub PR changes `.ael/` (AEL, #1200, #1202:
// scripts/lib/epic-approval.ts changesAel) goes the same way: the sub PR bot holds that sub PR (`epic-approved`
// pending), and the bot points at the open sub PRs' heads, routes the pull request (H14 of rules.ts makes it
// review:human), waits for a code owner's approval of what it holds now and then puts `epic-approved` on that sub PR.
// It reads the files of a bump:patch parent's open sub PRs every run for it. The other sub PRs of such a parent wait for
// nothing: the bot leaves their `epic-approved` alone. Once no open sub PR changes `.ael/` (they went into main), the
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
// EPIC_ABSORB_MS (instead of ABSORB_MS, for the tests), SUB_PR_TOKEN (the Gasho
// Triage App's token with commit statuses, contents and pull requests to write in the repositories, #897: for the sub PRs'
// `epic-approved`; missing, the bot does not touch the sub PRs and says so), EPIC_AUTO_REVIEW (`on`: the automatic side
// is on), GITHUB_OUTPUT (where `reviews`, `approved`, `absorbed` and `swept` go).

import { appendFileSync, readFileSync } from "node:fs";
import {
  HISTORY_QUERY,
  LANES,
  asksOwners,
  autoReviewActive,
  decideLane,
  historyOf,
  laneGate,
  laneSection,
  needsAutoReview,
  parseState,
  verdictOf,
  type Lane,
  type LaneDecision,
  type LaneState,
  type PullReview,
} from "./lane.ts";
import {
  FORMER_PAIR_LABELS,
  MEMBERS_FALLBACK_NOTICE,
  PAIR_LABEL,
  hasPairLabel,
  isPairExempt,
  isUiUx,
  leftOutOf,
  orgPeopleOf,
  orgPeopleOfMembers,
  pairApprovalOf,
  pairComment,
  pairExemptNote,
  pairGate,
  pairRequestsToDrop,
  pairReviewersToRequest,
  pairSection,
  parsePairState,
  reviewerOf,
  type Author,
  type LeftOut,
  type OrgPeople,
  type PairApproval,
  type PairReview,
  type PairState,
} from "./pair.ts";
import {
  contentComment,
  contentKeyOf,
  diffComment,
  diffKey,
  diffsToRead,
  laneKeyOf,
  parseContentKeys,
  parseDiffState,
  reviewKey,
  sameContent,
  withHead,
  type DiffFile,
  type DiffPull,
} from "./content.ts";
import {
  EPIC_APPROVED,
  headsQuery,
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
  type HeadState,
  type OpenPull,
  type Stack,
} from "./premerge.ts";
import { FREE_DESCRIPTION, approveSubPr, approvedDescription, setEpicApproved, waitDescription } from "../sub-pr/run.ts";
import { SHOTS_FILE, bodiesQuery, merged, missingOf, parseBodies, parseShotsState, shotsGate, shotsSection, splitBySince, toRead, type ShotsState } from "./shots.ts";
import * as testsMap from "./tests-map.ts";
import { route, type PullFile, type Routing, type SubPull } from "./route.ts";
import {
  alreadyInMain,
  candidatesAfter,
  carriedForReview,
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
import { approvedComment, approvedStateOf, parseApprovedState } from "./approved.ts";
import { SWEEP_MS, knownRepos, readDropped, rotate, type Dropped } from "./dropped.ts";
import { REVERTS_QUERY, REVERT_WAIT_NOTE, parseReverted, parseReverts, revertGate, revertSection, revertWaits, revertedQuery, type RevertWait, type Reverted } from "./revert.ts";
import { PROTOCOL_SCHEMA, NOT_AN_APP } from "./rules.ts";
import { env, github, isRateLimited, isStatus, usageLines, type GitHub } from "../lib/github.ts";
import { AEL_MAX_FILES, changesAel } from "../lib/epic-approval.ts";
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
  branchOf,
  bumpOf,
  CHUSAI_SKIP_LABEL,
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
  type LaneText,
  type Review,
  type Scope,
  type SeriesChange,
  type SubIssue,
  type Versions,
} from "./plan.ts";

const app: GitHub = github(env("GH_TOKEN"));
let statusClient: GitHub | undefined;
const statuses = () => (statusClient ??= github(env("STATUS_TOKEN")));
// The token for the organization's members (#644): epic.yml makes it apart from GH_TOKEN with the Members permission
// only, since a token that asks for a permission the App lacks is not made at all. Empty or missing: the members are not
// read (GH_TOKEN, without the Members permission, may get the public members only, with 200, and miss the rest quietly).
let membersClient: GitHub | undefined;
const members = () => (process.env.MEMBERS_TOKEN ? (membersClient ??= github(process.env.MEMBERS_TOKEN)) : undefined);
// The token that reads the workflow's runs (#1695): GITHUB_TOKEN with actions: read, which neither App has. Missing (by
// hand, in tests): the dropped runs are not looked at.
let runsClient: GitHub | undefined;
const runsApi = () => (process.env.RUNS_TOKEN ? (runsClient ??= github(process.env.RUNS_TOKEN)) : undefined);
const REPO = `/repos/${OWNER}/${EPIC}`;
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
  type?: { name: string } | null;
  user?: { login: string; type: string } | null;
  assignees?: { login: string; type?: string }[] | null;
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
              ... on PullRequest { number merged mergedAt baseRefName mergeCommit { oid } }
              ... on Commit { oid associatedPullRequests(first: 10) { nodes { number merged mergedAt baseRefName mergeCommit { oid } } } }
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

async function subIssues(parent: number): Promise<SubIssue[]> {
  const data = await app.graphql<any>(SUB_ISSUES, { owner: OWNER, name: EPIC, number: parent });
  return (data.repository.issue.subIssues.nodes as any[]).map((n): SubIssue => {
    const c = n.timelineItems.nodes[0]?.closer;
    const pull = (p: any): ClosingPull => ({ kind: "pull_request", number: p.number, merged: p.merged, baseRefName: p.baseRefName, mergeCommit: p.mergeCommit?.oid, mergedAt: p.mergedAt ?? undefined });
    const openPull = (p: any): OpenPull => ({ repo: p.repository.name, number: p.number, draft: !!p.isDraft, head: p.headRefOid, headRef: p.headRefName, base: p.baseRefName });
    const sameRepoOpen = (p: any) => p?.state === "OPEN" && p.repository?.name === n.repository.name;
    const linked: OpenPull[] | undefined = n.state === "OPEN" ? ((n.closedByPullRequestsReferences?.nodes ?? []) as any[]).filter(sameRepoOpen).map(openPull) : undefined;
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
      defaultBranch: n.repository.defaultBranchRef?.name ?? "main",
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
    };
  });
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
 * For a parent that needs an approval (bump:minor, bump:major), once every sub-issue is on main: whether a code owner
 * approved what the pull request holds now (current: the head, or a commit with the same content, #745), and a review request to the code owners not asked yet (#180) when ask says so (lane.ts:
 * not for review:auto with the automatic side on).
 */
async function approval(pr: Pull, head: string, current: (commit: string) => boolean, ask: boolean, dryRun: boolean): Promise<{ approval: Approval; owners: string[] }> {
  const owners = await codeownersOnce();
  const reviews: Review[] = (await reviewsOf(pr.number)).map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id }));
  const result = approvalOf(reviews, owners, head, current);
  if (result.kind !== "approved" && !pr.draft && ask) {
    const want = reviewersToRequest(owners, (pr.requested_reviewers ?? []).map((u) => u.login), reviews, head, current);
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

// ---- The review lanes of bump:minor and bump:major (#215, #216; lane.ts, route.ts) ----

/** Whether the automatic side is on (the repository variable EPIC_AUTO_REVIEW is `on`); off, it runs side by side only. */
const ACTIVE = autoReviewActive(process.env.EPIC_AUTO_REVIEW);

/** The Epic pull requests the automatic review is to look at, for the job after this one (epic.yml's `auto-review`). */
const reviewQueue: { pr: number; parent: number; key: string; head: string }[] = [];

const releasedRepos = new Map<string, Promise<boolean>>();
/** Whether a repository has published a release (a draft does not count): S1–S4. Read once a run. */
const repoReleasedOnce = (repo: string) =>
  releasedRepos.get(repo) ??
  releasedRepos
    .set(
      repo,
      app.rest<{ draft: boolean }[]>("GET", `/repos/${OWNER}/${repo}/releases?per_page=10`).then((rs) => rs.some((r) => !r.draft)),
    )
    .get(repo)!;

/**
 * Daemon's protocol.schema.json before and after a sub PR: at the parent of its merge commit, and at the merge commit. For
 * an open one (open: its number, #897), at the merge base with its base branch, and at its head.
 */
async function schemaAround(repo: string, commit: string, open?: number): Promise<{ before?: string; after?: string }> {
  const path = `/repos/${OWNER}/${repo}/contents/${PROTOCOL_SCHEMA.path}`;
  let parent: string | undefined;
  if (open !== undefined) {
    const pull = await app.rest<{ base: { ref: string } }>("GET", `/repos/${OWNER}/${repo}/pulls/${open}`);
    const cmp = await app.rest<{ merge_base_commit?: { sha: string } }>("GET", `/repos/${OWNER}/${repo}/compare/${encodeURIComponent(pull.base.ref)}...${commit}`);
    parent = cmp.merge_base_commit?.sha;
  } else parent = (await app.rest<{ parents: { sha: string }[] }>("GET", `/repos/${OWNER}/${repo}/commits/${commit}`)).parents[0]?.sha;
  return { before: parent ? await app.text(`${path}?ref=${parent}`) : undefined, after: await app.text(`${path}?ref=${commit}`) };
}

/** The sub PRs of the done sub-issues, each once, with the commit each merged as and when. */
function donePulls(subs: SubIssue[]): OwnPull[] {
  const out: OwnPull[] = [];
  for (const s of subs) {
    const v = classify(s);
    if (v.kind === "done" && !out.some((p) => p.repo === s.repo && p.number === v.pr)) out.push({ repo: s.repo, number: v.pr, commit: v.commit, at: v.at });
  }
  return out;
}

/** The parent's own sub PRs: those on main, then the open ones of a parent that waits for an approval (#897). */
function ownPulls(subs: SubIssue[], pre: Premerge | undefined): OwnPull[] {
  return [...donePulls(subs), ...(pre?.pulls ?? []).map((p) => ({ repo: p.repo, number: p.number, commit: p.head, at: "", open: true }))];
}

/** The sub PRs the route and the automatic review read: the parent's own, then those it carries along (#239). */
const reviewPulls = (own: OwnPull[], carry: Carry | undefined) => [...own.map(({ repo, number, commit, open }) => ({ repo, number, commit, open })), ...carriedForReview(carry)];

/** Works the route out from GitHub (route.ts): the sub PRs' files, the schema, the releases and the pull request's timeline. */
async function routeOf(parent: Issue, subs: SubIssue[], own: OwnPull[], bump: ReturnType<typeof bumpOf>, pr: Pull, carry: Carry | undefined): Promise<Routing> {
  const pulls: SubPull[] = [];
  for (const p of reviewPulls(own, carry)) {
    const files = (await app.all<PullFile>(`/repos/${OWNER}/${p.repo}/pulls/${p.number}/files`)).map((f) => ({
      filename: f.filename,
      previous_filename: f.previous_filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch,
    }));
    const schema = p.repo === PROTOCOL_SCHEMA.repo && files.some((f) => f.filename === PROTOCOL_SCHEMA.path) ? await schemaAround(p.repo, p.commit, "open" in p && !!p.open ? p.number : undefined) : undefined;
    pulls.push({ repo: p.repo, number: p.number, files, schema });
  }
  const released: Record<string, boolean> = {};
  for (const repo of new Set(pulls.map((p) => p.repo))) if (!NOT_AN_APP.includes(repo)) released[repo] = await repoReleasedOnce(repo);
  const timeline = await app.graphql<any>(HISTORY_QUERY, { owner: OWNER, name: EPIC, number: pr.number });
  return route({
    bump,
    issueType: parent.type?.name,
    subs: subs.map((s) => ({ repo: s.repo, number: s.number, stateReason: s.stateReason })),
    pulls,
    released,
    history: historyOf(timeline.repository.pullRequest),
  });
}

let labelsMade: Promise<void> | undefined;
/**
 * Makes the labels review:auto, review:human and review:ui-ux when the repository has none yet. review:ui-ux is made by
 * renaming a label it had been before (FORMER_PAIR_LABELS, #711), when there is one: GitHub renames it on every pull
 * request at once, so the staging stage sees no pull request with neither name. A failure to rename fails as one to
 * make does; a former label gone meanwhile is made anew, and review:ui-ux made meanwhile by another run is fine.
 */
const makeLabelsOnce = () =>
  (labelsMade ??= (async () => {
    for (const l of [...Object.values(LANES), PAIR_LABEL]) {
      if (await labelExists(l.name)) continue;
      if (l === PAIR_LABEL && (await renameFormerPairLabel())) continue;
      await app.rest("POST", `${REPO}/labels`, { name: l.name, color: l.color, description: l.description });
      console.log(`made the label ${l.name}`);
    }
  })());

async function labelExists(name: string): Promise<boolean> {
  try {
    await app.rest("GET", `${REPO}/labels/${encodeURIComponent(name)}`);
    return true;
  } catch (e) {
    if (!isStatus(e, 404)) throw e;
    return false;
  }
}

/** Renames the first former name of PAIR_LABEL the repository has to PAIR_LABEL (#711). Whether PAIR_LABEL is there now. */
async function renameFormerPairLabel(): Promise<boolean> {
  for (const old of FORMER_PAIR_LABELS) {
    if (!(await labelExists(old))) continue;
    try {
      await app.rest("PATCH", `${REPO}/labels/${encodeURIComponent(old)}`, { new_name: PAIR_LABEL.name, color: PAIR_LABEL.color, description: PAIR_LABEL.description });
    } catch (e) {
      if (isStatus(e, 404)) continue; // gone meanwhile
      if (isStatus(e, 422) && (await labelExists(PAIR_LABEL.name))) return true; // made meanwhile
      throw e;
    }
    console.log(`renamed the label ${old} to ${PAIR_LABEL.name}`);
    return true;
  }
  return false;
}

/**
 * Puts the lane's label on the pull request (review:auto, review:human or review:ui-ux) and takes the others off, and
 * the former names of review:ui-ux (#711).
 */
async function setLane(pr: Pull, labels: string[], lane: Lane | "pair", dryRun: boolean) {
  const all = [LANES.auto.name, LANES.human.name, PAIR_LABEL.name, ...FORMER_PAIR_LABELS];
  const want = lane === "pair" ? PAIR_LABEL.name : LANES[lane].name;
  const others = all.filter((l) => l !== want && labels.includes(l));
  if (labels.includes(want) && others.length === 0) return;
  if (dryRun) return console.log(`would label #${pr.number} ${want}`);
  await makeLabelsOnce();
  if (!labels.includes(want)) await app.rest("POST", `${REPO}/issues/${pr.number}/labels`, { labels: [want] });
  for (const other of others) await takeOff(pr, other);
  console.log(`labeled #${pr.number} ${want}`);
}

let chusaiLabelMade: Promise<void> | undefined;
/**
 * Puts chusai:skip on the pull request when it is not on (#905), making the label when the repository has none yet.
 * Every run, not only when it opens one: a person may take it off, and the pull requests opened before #905 have none.
 */
async function skipChusai(pr: Pull, dryRun: boolean) {
  if ((pr.labels ?? []).some((l) => l.name === CHUSAI_SKIP_LABEL.name)) return;
  if (dryRun) return console.log(`would label #${pr.number} ${CHUSAI_SKIP_LABEL.name}`);
  await (chusaiLabelMade ??= (async () => {
    if (await labelExists(CHUSAI_SKIP_LABEL.name)) return;
    await app.rest("POST", `${REPO}/labels`, CHUSAI_SKIP_LABEL);
    console.log(`made the label ${CHUSAI_SKIP_LABEL.name}`);
  })());
  await app.rest("POST", `${REPO}/issues/${pr.number}/labels`, { labels: [CHUSAI_SKIP_LABEL.name] });
  console.log(`labeled #${pr.number} ${CHUSAI_SKIP_LABEL.name}`);
}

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

/** Takes a label off the pull request; one taken off already is fine. */
async function takeOff(pr: Pull, label: string) {
  try {
    await app.rest("DELETE", `${REPO}/issues/${pr.number}/labels/${encodeURIComponent(label)}`);
  } catch (e) {
    if (!isStatus(e, 404)) throw e;
  }
}

/**
 * Takes review:ui-ux (and its former names, #711) off a pull request that does not wait for its approvals and got no
 * lane (setLane takes it off otherwise): its parent is left out of them (#677, #1065) or has no `ui-ux` any more, and is
 * bump:patch or not all on main.
 */
async function dropPairLabel(pr: Pull, dryRun: boolean) {
  const names = (pr.labels ?? []).map((l) => l.name).filter((l) => hasPairLabel([l]));
  for (const name of names) {
    if (dryRun) {
      console.log(`would take ${name} off #${pr.number}`);
      continue;
    }
    await takeOff(pr, name);
    console.log(`took ${name} off #${pr.number}`);
  }
}

// ---- The approvals for a `ui-ux` parent (#619, #711; pair.ts) ----

let orgPeople: Promise<OrgPeople> | undefined;
/**
 * The people of the organization, read once a run (#644): the organization's members but bots. When the Gasho Epic App
 * may not read them (no MEMBERS_TOKEN, or 403 or 404), Gasho.Epic's collaborators but the outside ones and bots
 * instead, with a notice; the run goes on. Any other failure (the rate limit, 5xx, the network) fails as the bot's other
 * reads do.
 */
const orgPeopleOnce = () =>
  (orgPeople ??= (async () => {
    const client = members();
    if (client) {
      try {
        return orgPeopleOfMembers(await client.all<{ login: string; type: string }>(`/orgs/${OWNER}/members`));
      } catch (e) {
        if (isRateLimited(e) || !isStatus(e, 403, 404)) throw e;
        console.log(`could not read the members of ${OWNER} (${e instanceof Error ? e.message : e}): falling back on the collaborators`);
      }
    } else console.log(`no MEMBERS_TOKEN: falling back on the collaborators`);
    console.log(`::notice::${MEMBERS_FALLBACK_NOTICE}`);
    const all = await app.all<{ login: string; type: string }>(`${REPO}/collaborators?affiliation=all`);
    const outside = await app.all<{ login: string }>(`${REPO}/collaborators?affiliation=outside`);
    return orgPeopleOf(all, outside);
  })());

/** The Epic pull requests that NEEDED people approved, for the steps after this one (#614). */
const approvedQueue: { pr: number; parent: number; head: string; by: string[] }[] = [];

interface PairOutcome {
  left: LeftOut;
  reviewer?: string;
  reviews: PairReview[];
  current: (commit: string) => boolean;
  approval: PairApproval;
  state: PairState;
}

/**
 * Reads the approvals of what the pull request holds now that count (current, #745), chooses whom to ask (#887), and puts
 * review:ui-ux on. Choosing anew takes back the other people's requests before the body keeps the choice, so that a run
 * stopped in between takes them back again.
 */
async function pairOf(parent: Issue, pr: Pull, head: string, current: (commit: string) => boolean, dryRun: boolean): Promise<PairOutcome> {
  const author: Author = { login: parent.user?.login ?? "", type: parent.user?.type ?? "" };
  const people = await orgPeopleOnce();
  const left = leftOutOf(author, parent.assignees ?? [], people);
  const reviews: PairReview[] = (await reviewsOf(pr.number)).map((r) => ({ user: r.user?.login ?? "", userType: r.user?.type ?? "", state: r.state, commit: r.commit_id }));
  const approval = pairApprovalOf(reviews, people, left, head, current);
  const requested = (pr.requested_reviewers ?? []).map((u) => u.login);
  const before = parsePairState(pr.body)?.reviewer;
  const reviewer = reviewerOf(people, left, before, requested);
  if (reviewer && reviewer !== before) {
    console.log(`#${pr.number}: chose @${reviewer} to ask for the review${before ? ` instead of @${before}` : ""}`);
    await dropRequests(pr, pairRequestsToDrop(people, reviewer, requested), dryRun);
  }
  await setLane(pr, (pr.labels ?? []).map((l) => l.name), "pair", dryRun);
  const state: PairState = { head, approved: approval.kind === "approved", by: approval.kind === "changes_requested" ? [] : approval.by, ...(reviewer ? { reviewer } : {}) };
  return { left, reviewer, reviews, current, approval, state };
}

/** Takes back the requests for a review of the people (#887). */
async function dropRequests(pr: Pull, logins: string[], dryRun: boolean) {
  if (logins.length === 0) return;
  const who = logins.map((o) => `@${o}`).join(" ");
  if (dryRun) return console.log(`would take back the request of ${who} for a review of #${pr.number}`);
  await app.rest("DELETE", `${REPO}/pulls/${pr.number}/requested_reviewers`, { reviewers: logins });
  console.log(`took back the request of ${who} for a review of #${pr.number}`);
}

/** Asks the one chosen for a review of what it holds now, unless asked already (out of draft, not approved yet). */
async function askPair(pr: Pull, head: string, p: PairOutcome, dryRun: boolean) {
  if (p.approval.kind === "approved" || pr.draft) return;
  const want = pairReviewersToRequest(p.reviewer, (pr.requested_reviewers ?? []).map((u) => u.login), p.reviews, head, p.current);
  if (want.length === 0) return;
  if (dryRun) return console.log(`would ask ${want.map((o) => `@${o}`).join(" ")} for a review of #${pr.number}`);
  await app.rest("POST", `${REPO}/pulls/${pr.number}/requested_reviewers`, { reviewers: want });
  console.log(`asked ${want.map((o) => `@${o}`).join(" ")} for a review of #${pr.number}`);
}

interface LaneOutcome {
  state: LaneState;
  decision: LaneDecision;
  text: LaneText;
}

/**
 * The review lane of a bump:minor or bump:major pull request once every sub-issue is on main (#216). The route is kept in
 * the body and worked out again only when the head changes (#90, #91: reading the sub PRs takes API requests). The
 * label goes on before the body is written, so that a run stopped in between leaves the bot's label, not a person's.
 */
async function reviewLane(
  parent: Issue,
  subs: SubIssue[],
  bump: ReturnType<typeof bumpOf>,
  pr: Pull,
  head: string,
  carry: Carry | undefined,
  own: OwnPull[],
  diffs: DiffPull[] | undefined,
  dryRun: boolean,
): Promise<LaneOutcome> {
  const prev = parseState(pr.body);
  // A parent that waits for an approval: the sub PRs by their diffs (content.ts laneKeyOf, #897), so that an answer of
  // the automatic review stands while Chusai takes main into them. The key of before #897 counts too while none is open.
  const legacy = reviewKey(reviewPulls(own, carry));
  const key = diffs ? laneKeyOf(diffs, carriedForReview(carry)) : legacy;
  const keys = diffs && !own.some((p) => p.open) ? [key, legacy] : [key];
  let routing: Routing;
  if (prev && prev.head === head && keys.includes(prev.key)) routing = prev.routing;
  else {
    routing = await routeOf(parent, subs, own, bump, pr, carry);
    console.log(`#${pr.number}: routed to ${routing.route} (${[...routing.hard.map((h) => h.id), ...routing.score.map((s) => `${s.id}${s.points}`)].join(" ") || "nothing hit"}; ${routing.total} points)`);
  }
  const bot = pr.user?.login ?? "";
  const reviews: PullReview[] = (await reviewsOf(pr.number)).map((r) => ({
    id: r.id,
    user: r.user?.login ?? "",
    userType: r.user?.type ?? "",
    body: r.body ?? "",
    submittedAt: r.submitted_at ?? "",
    url: r.html_url,
  }));
  const labels = (pr.labels ?? []).map((l) => l.name);
  const verdict = keys.map((k) => verdictOf(reviews, bot, k)).find((v) => v !== undefined);
  const decision = decideLane({ routing, labels, prev, verdict, now: new Date().toISOString(), active: ACTIVE });
  await setLane(pr, labels, decision.lane, dryRun);
  const state: LaneState = { head, routing, key, label: decision.lane, person: decision.person, personAt: decision.personAt };
  const owners = await codeownersOnce();
  return { state, decision, text: { section: laneSection(state, decision, { active: ACTIVE, owners }), lane: decision.lane, active: ACTIVE } };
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
 * The open sub PRs that change `.ael/` (#1202, changesAel): their files, AEL_MAX_FILES at most each (past that, it is
 * taken to), as the sub PR bot reads them. Drafts too: the sub PR bot holds them as well.
 */
async function aelPullsOf(pulls: OpenPull[]): Promise<OpenPull[]> {
  const out: OpenPull[] = [];
  for (const p of pulls) {
    const list = await app.all<{ filename: string; previous_filename?: string }>(`/repos/${OWNER}/${p.repo}/pulls/${p.number}/files`);
    const paths = list.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));
    if (changesAel({ paths, complete: list.length <= AEL_MAX_FILES })) out.push(p);
  }
  return out;
}

/**
 * The key of each sub PR's diff (content.ts diffKey): its files before the merge, the merge commit's after. Kept in the
 * body and read again only for a sub PR whose commit changed (#90).
 */
async function diffsOf(pulls: { repo: string; number: number; sha: string; open: boolean }[], body: string | null | undefined): Promise<DiffPull[]> {
  const { read, kept } = diffsToRead(parseDiffState(body), pulls);
  const got: DiffPull[] = [];
  for (const p of read) {
    const files: DiffFile[] = p.open
      ? await app.all<DiffFile>(`/repos/${OWNER}/${p.repo}/pulls/${p.number}/files`)
      : ((await app.rest<{ files?: DiffFile[] }>("GET", `/repos/${OWNER}/${p.repo}/commits/${p.sha}`)).files ?? []);
    got.push({ ...p, key: diffKey(files) });
  }
  return pulls.map((p) => got.find((g) => g.repo === p.repo && g.number === p.number) ?? kept.find((k) => k.repo === p.repo && k.number === p.number)!);
}

/**
 * The sub PRs' `epic-approved` (#897), once the parent's work is approved with what it holds now (approved): every open
 * sub PR whose head does not have the Epic bot's success gets it (approveSubPr, which turns on its auto-merge when its base
 * is main). Not approved (or held), a success on an open sub PR's head goes back to pending: the Epic bot's, as the
 * approval of that content no longer stands, and the sub PR bot's FREE_DESCRIPTION, left from before the parent waited
 * for an approval. Without SUB_PR_TOKEN, nothing is written; what blocks it, for the body. A bump:patch parent that waits
 * only for its sub PRs that change `.ael/` (#1202) touches only those (only): the others' success is the sub PR bot's,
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

// ---- The screenshots of a `ui-ux` parent's sub PRs (#811; shots.ts) ----

/** `plan N --shots-since=<ISO time>`: when the rule came in, for a look before it is on main. */
const SHOTS_SINCE_ARG = process.argv.find((a) => a.startsWith("--shots-since="))?.slice("--shots-since=".length);

let shotsSince: Promise<string | undefined> | undefined;
/**
 * When the rule came into main: the date of the oldest commit on main that has SHOTS_FILE (of the last 100 that
 * changed it; past that, a later date, which counts fewer). Undefined while main does not have it. Read once a run, and
 * only for a `ui-ux` parent.
 */
const shotsSinceOnce = () =>
  (shotsSince ??= SHOTS_SINCE_ARG
    ? Promise.resolve(SHOTS_SINCE_ARG)
    : mainOnce().then(async ({ sha }) => {
        const commits = await app.rest<{ commit: { committer: { date: string } | null } }[]>("GET", `${REPO}/commits?sha=${sha}&path=${encodeURIComponent(SHOTS_FILE)}&per_page=100`);
        return commits.at(-1)?.commit.committer?.date;
      }));

/**
 * What the counted sub PRs of a `ui-ux` parent have in their bodies (shots.ts): kept in the body, and read again only
 * for what may have changed (toRead; #90). Undefined while the rule is not on main.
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
  return { sha, tree, entries, submodules, versions: parseVersions(versions) };
}

/** The commits of main and their trees, newest first, as far as read: a page of 100 at a time, once a run. */
const mainTrees = new Map<string, string>();
let mainPages = 0;
let mainReadAll = false;

/**
 * The tree of a commit of main, for a draft whose head stays on an earlier one (#1566), or undefined when main has no
 * such commit. Read from main's history rather than commit by commit, so that the drafts share the requests (#966): one
 * for the last 100 commits, and another for each 100 further back a draft is.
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
  const subs = parent.state === "open" && total > 0 && !isEpicGames({ title: parent.title, labels }) ? await subIssues(parentNumber) : [];
  const stance = any
    ? ({ kind: "handled" } as const)
    : parentStance({ state: parent.state, stateReason: parent.state_reason, title: parent.title, labels, subRepos: subs.map((s) => s.repo), declared: declaresSize(parent.body) });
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

  const { sha: mainSha, tree: mainTree, entries, submodules, versions: now } = await mainOnce();

  // A parent that waits for an approval (#894, #897): its sub PRs stay out of main until it is approved, and the pull
  // request points at their heads meanwhile (premerge.ts). So does any other parent with an open sub PR that changes
  // `.ael/` (#1202): the sub PR bot holds that one. Every other parent goes on its sub PRs on main, as before.
  const subRepos = subs.map((s) => s.repo);
  const waits = approvalNeeded({ labels, subRepos, total });
  let pre: Premerge | undefined;
  let ael: OpenPull[] = [];
  if (waits) pre = await premergeOf(subs);
  else {
    const open = await openSubPullsOf(subs);
    ael = open.length > 0 ? await aelPullsOf(open) : [];
    if (ael.length > 0) {
      pre = await premergeOf(subs, open);
      console.log(`${tag}: ${ael.map((p) => `${OWNER}/${p.repo}#${p.number}`).join(" ")} change .ael/: waits for an approval as a bump:minor parent does`);
    }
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
  const allReady = pre ? readiness(subs, readinessOf(subs, pre.stacks, pre.heads, pre.required)) : subsDone;
  const pointsPremerge = tgts.some((t) => t.premerge);
  console.log(`${tag}: ${changes.length} submodule(s) to move${pointsPremerge ? " (to sub PRs not on main yet)" : ""}, ${subsDone.state} (${subsDone.description})${pre ? `; ready: ${allReady.state} (${allReady.description})` : ""}`);

  const holdNow = (open?.labels ?? []).some((l) => l.name === HOLD_LABEL);
  const branch = branchOf(parentNumber);
  const message = commitMessage(parent, changes, series);
  // The branch is built even with no changes (#180): an empty commit on main opens the draft when the parent is opened,
  // and an open pull request never keeps an older state.
  let headSha = open?.head.sha;
  if (dryRun) {
    console.log(`would point ${branch} at a commit on ${mainSha.slice(0, 7)}:\n${message}`);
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
    // A draft that moves the same things keeps its head, on the commit of main it was built on (#1566): building it again
    // would only run its CI again. In the run that marks it ready, it is built on main as it is now, before that.
    const draftNow = open?.draft ?? false;
    const base = keptBase(open && { draft: draftNow, leavesDraft: markReady({ draft: draftNow, hold: holdNow }, allReady) }, head, message);
    const baseTree = base !== undefined && base !== mainSha ? await mainTreeOf(base) : undefined;
    if (base !== undefined && baseTree !== undefined && isHead(head, { base, tree: await treeOn(baseTree), message })) {
      headSha = head!.sha;
      console.log(`${tag}: kept ${branch} at ${headSha.slice(0, 7)}, on ${base.slice(0, 7)} of main: a draft that moves the same things`);
    } else {
      const tree = await treeOn(mainTree);
      if (isHead(head, { base: mainSha, tree, message })) headSha = head!.sha;
      else {
        const commit = await app.rest<{ sha: string }>("POST", `${REPO}/git/commits`, { message, tree, parents: [mainSha] });
        if (head) await app.rest("PATCH", `${REPO}/git/refs/heads/${branch}`, { sha: commit.sha, force: true });
        else await app.rest("POST", `${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
        headSha = commit.sha;
        console.log(`pointed ${branch} at ${commit.sha.slice(0, 7)}`);
      }
    }
  }

  // bump:minor and bump:major: the review lane, once every sub-issue is on main (#216). A pull request opened just now
  // gets it on the next run (its CI starts one). A `ui-ux` parent is not routed: people approve it (#619), unless its
  // sub-issues are all in repositories left out (#677, #1065): then it goes on as one without `ui-ux`.
  // The parent's own sub PRs: those on main, and for a parent that waits for an approval, the open ones (#897)
  const own = ownPulls(subs, pre);
  const carry = headSha ? await carryOf(parentNumber, subs, own, subStatuses, headSha, open?.body) : undefined;
  // The sub PRs reverted out of main that it carries without their reverts (#899): it waits for them
  const reverts = await revertWaitsOf(tag, subStatuses);
  // A code owner's approval: bump:minor, bump:major, and a parent with an open sub PR that changes `.ael/` (#1202)
  const need = needsApproval(bump) || ael.length > 0;
  const exempt = isUiUx(labels) && isPairExempt(subRepos, total);
  const needsPair = isUiUx(labels) && !exempt;
  const ripe = !!open && !!headSha && allReady.state === "success";
  // What the pull request holds (#745): the sub PRs on main and their merge commits. The bot keeps the key of every head
  // it puts there in the body, so that an approval of an earlier commit with the same content still counts. The carried
  // pull requests are left out of it: with the same own sub PRs, what it carries only gets fewer as main moves (#239).
  // A parent that waits for an approval holds its sub PRs' diffs instead (content.ts diffKey, #897): Chusai taking main
  // into a sub PR, and the sub PR going into main, keep them. The key of the merge commits (legacy) still counts while no
  // sub PR is open, so that the approvals of the pull requests from before #897 stand.
  const legacy = reviewKey(donePulls(subs));
  const diffs = pre && ripe ? await diffsOf(own.map((p) => ({ repo: p.repo, number: p.number, sha: p.commit, open: !!p.open })), open?.body) : undefined;
  const contentKey = diffs ? contentKeyOf(diffs) : legacy;
  const accepted = diffs && !own.some((p) => p.open) ? [contentKey, legacy] : [contentKey];
  const contentKeys = headSha ? withHead(parseContentKeys(open?.body), headSha, contentKey) : parseContentKeys(open?.body);
  const current = sameContent(headSha ?? "", accepted, contentKeys);
  const pair = ripe && needsPair ? await pairOf(parent, open!, headSha!, current, dryRun) : undefined;
  const lane = ripe && !needsPair && need ? await reviewLane(parent, subs, bump, open!, headSha!, carry, own, diffs, dryRun) : undefined;
  // A `ui-ux` parent (one left out by #677 or #1065 too): the screenshots of its sub PRs on main (#811), and of the open ones of
  // a parent that waits for an approval (#897)
  const shots = headSha && isUiUx(labels) ? await shotsOf(tag, own, headSha, open?.body) : undefined;
  // Every parent with a sub PR: the conditions of completion and their tests in the sub PRs' bodies (#1107)
  const tests = headSha && own.length > 0 ? await testsOf(tag, subs, own, headSha, open?.body) : undefined;
  if (open && !needsPair && !lane) await dropPairLabel(open, dryRun);

  // A parent that waits for an approval (#897): approved with what it holds now (the approval gates, the screenshots and
  // the tests pass, out of draft or marked ready now, no `hold`), its sub PRs get `epic-approved` and go into main; not approved,
  // a success on them goes back to pending. Done before the body is written, so that the body says what blocks it.
  let release: { approved: boolean; blocked?: string } | undefined;
  // What `epic-acceptance` says last for such a parent: the reverts it waits for, the sub PRs going into main (mergedGate,
  // #897), and what blocks them once approved
  const finish = (x: Acceptance): Acceptance => {
    if (!pre) return revertGate(subsDone, x, reverts);
    let y = mergedGate(revertGate(allReady, x, reverts), subsDone, pointsPremerge, pre.pulls, pre.heads);
    if (release?.blocked && release.approved) y = { state: "pending", description: clip(`承認済み。${release.blocked}`) };
    return y;
  };
  // Approved with what it holds now: when the bot first saw it, and why it has not merged yet (approved.ts, #1049)
  let approvedText: string | undefined;
  if (pre && open && headSha) {
    let g: Acceptance = allReady;
    if (pair) g = pairGate(allReady, pair.approval, pair.left);
    else if (need && allReady.state === "success") {
      const { approval: got, owners } = await approval(open, headSha, current, false, true);
      g = gate(allReady, true, got, owners);
      if (lane) g = laneGate(allReady, g, lane.decision, { active: ACTIVE, approval: got });
    }
    g = shotsGate(allReady, g, shots?.state);
    g = testsMap.testsGate(allReady, g, tests);
    const draftAfter = (open.draft ?? false) && !markReady({ draft: open.draft ?? false, hold: holdNow }, allReady);
    const approved = g.state === "success" && !holdNow && !draftAfter;
    release = { approved, blocked: await releaseSubPulls(parentNumber, open, pre, approved, dryRun, waits ? undefined : ael) };
    const kept = approvedStateOf(parseApprovedState(open.body), approved, contentKey, finish(g).description, Date.now());
    approvedText = kept && approvedComment(kept);
  }

  const title = prTitle(parent);
  // Not all ready again (a sub-issue came in): the body keeps whom the bot chose to ask (#887), approving nothing.
  const keptReviewer = needsPair && !pair && headSha ? parsePairState(open?.body)?.reviewer : undefined;
  const pairSectionText = pair
    ? pairSection({ left: pair.left, reviewer: pair.reviewer, approval: pair.approval, state: pair.state })
    : keptReviewer && pairComment({ head: headSha!, approved: false, by: [], reviewer: keptReviewer });
  const pairText = needsPair ? { section: pairSectionText } : undefined;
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
      lane: lane?.text,
      pair: pairText,
      pairExempt: exempt ? pairExemptNote(subRepos) : undefined,
      content: [contentKeys.length ? contentComment(contentKeys) : "", diffs && headSha ? diffComment({ head: headSha, pulls: diffs }) : "", approvedText ?? ""].filter(Boolean).join("\n") || undefined,
      carry: carryText,
      shots: shots && { section: shotsSection(shots.state, shots.before) },
      premerge: pre && {
        readiness: readinessOf(subs, pre.stacks, pre.heads, pre.required),
        diverged,
        blocked: release?.approved ? release.blocked : undefined,
        ael: waits ? undefined : ael.map((p) => `${OWNER}/${p.repo}#${p.number}`),
      },
      tests: tests && { section: testsMap.testsSection(tests) },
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

  // Out of draft once every sub-issue is on main (or ready, for a parent that waits for an approval, #897), unless held
  // (#180).
  const hold = (pr.labels ?? []).some((l) => l.name === HOLD_LABEL);
  const draft = pr.draft ?? false;
  if (markReady({ draft, hold }, allReady)) {
    await ready(pr, dryRun);
    pr = { ...pr, draft: false };
  } else if (draft) console.log(`#${pr.number} stays a draft${hold ? ` (\`${HOLD_LABEL}\`)` : ""}`);

  // bump:minor and bump:major wait for a code owner's approval of the head commit (#180). review:auto with the automatic
  // side on waits for the automatic review instead (#216). Whatever the approvals, it waits while it carries a sub PR
  // reverted out of main without its revert (#899).
  // A parent that waits for an approval goes through the same gates from readiness (ready); then, approved (all but the
  // merge passes), its sub PRs go into main, and `epic-acceptance` waits for them (mergedGate, #897).
  let a: Acceptance = allReady;
  if (pair) {
    await askPair(pr, headSha, pair, dryRun);
    a = pairGate(allReady, pair.approval, pair.left);
    if (pair.state.approved) approvedQueue.push({ pr: pr.number, parent: parentNumber, head: headSha, by: pair.state.by });
  } else if (need && allReady.state === "success") {
    const { approval: got, owners } = await approval(pr, headSha, current, asksOwners(lane?.decision.lane ?? "human", ACTIVE), dryRun);
    a = gate(allReady, true, got, owners);
    if (lane) {
      a = laneGate(allReady, a, lane.decision, { active: ACTIVE, approval: got });
      if (needsAutoReview(lane.decision, pr.draft ?? false)) {
        reviewQueue.push({ pr: pr.number, parent: parentNumber, key: lane.state.key, head: headSha });
        console.log(`#${pr.number}: the automatic review is to look at it${ACTIVE ? "" : " (side by side: its answer goes in a comment only)"}`);
      }
    }
  }
  a = shotsGate(allReady, a, shots?.state);
  a = testsMap.testsGate(allReady, a, tests);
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
 * parent (#1706): with the 1 minute before main.ts and the parent it is at, it stays within epic.yml's timeout-minutes
 * (10). The parents its own event touches are never left out.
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
  // main moved: the pull requests out of draft are to be built on it. The drafts keep their head anyway (#1566)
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
 * Hands the pull requests for the automatic review to the next job (epic.yml's `auto-review`), and those NEEDED people
 * approved (`approved`, for #614), as JSON lists. And whether it tried all it took from the dropped runs (`absorbed`) and
 * took a sweep on (`swept`), which the job's last steps keep for the next runs to read (dropped.ts, #1695).
 */
function writeReviewQueue() {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `reviews=${JSON.stringify(reviewQueue)}\napproved=${JSON.stringify(approvedQueue)}\n${absorbed ? "absorbed=true\n" : ""}${swept ? "swept=true\n" : ""}`);
  if (reviewQueue.length > 0) summary(["", "### 自動レビュー", "", ...reviewQueue.map((r) => `- #${r.pr}（親 #${r.parent}、\`${r.head.slice(0, 7)}\`）`)]);
}

function reportUsage() {
  const clients = [{ name: "Gasho Epic App", usage: app.usage() }];
  if (statusClient) clients.push({ name: `${process.env.STATUS_TOKEN_NAME || "GITHUB_TOKEN"} (statuses)`, usage: statusClient.usage() });
  if (runsClient) clients.push({ name: "GITHUB_TOKEN (runs)", usage: runsClient.usage() });
  if (membersClient) clients.push({ name: "Gasho Epic App (members)", usage: membersClient.usage() });
  summary(["", "### API", "", ...usageLines(clients).map((l) => `- ${l}`)]);
}

/** For the job's last steps (writeReviewQueue): it tried all it took from the dropped runs, and took a sweep on. */
let absorbed = false;
let swept = false;

async function main() {
  if (process.argv[2] === "plan") return reconcile(Number(process.argv[3]), true, process.argv.includes("--any"));
  const name = env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  const scope = scopeOf(name, event);
  console.log(`${name}: ${scope.why}`);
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
  writeReviewQueue();
  reportUsage();
}
