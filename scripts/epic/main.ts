// The submodule-update bot (4rtofl/Gasho.Epic#13), run by .github/workflows/epic.yml.
//
// For a parent issue in Gasho.Epic, the bot keeps one pull request on the branch epic/<parent>: one commit on top of
// main that moves each submodule to the merge commit of its last done sub-issue. The pull request is where the parent's
// work is reviewed, all at once (#175, #180): it opens as a draft when the parent is opened (an empty commit before
// triage), and the bot marks it ready once every sub-issue is on main. parentStance in plan.ts says which parents get
// one; the bot closes the draft of an `[EpicGames]` parent, of a parent of Gasho.Epic only, and of a parent closed as
// not planned. The commit status `epic-acceptance` on that pull request says whether every sub-issue that counts is done,
// and for bump:minor and bump:major whether a code owner (.github/CODEOWNERS) approved the head commit; the bot asks
// them for the review. Each run works the state out again from GitHub, so running it twice changes nothing.
//
// A run works out only the parents its event touches (#91; scopeOf in plan.ts says which). A workflow_dispatch with no
// issue works out every parent again: the ones the bot handles, and the ones with an open pull request. A Cloudflare
// Worker (4rtofl/Gasho's infra/release-trigger) starts that every 10 minutes: GitHub has no event for linking a
// sub-issue to a parent, and the workflow runs one at a time and drops all but the newest waiting run, so it also picks
// up what the dropped runs left. When the App's rate limit runs out, a run stops there and ends without failing: it logs
// the parents it did not get to, and the next 10-minute run does them. Every run logs the API requests it made.
// Things every parent reads the same (main, .gitmodules, versions.json, the releases) are read once a run.
// For a bump:minor or bump:major parent, the same commit raises the series in versions.json (#14), once the series on
// main has come out (an app published <series>.0); until then the series on main takes the parent's work too.
// For a bump:minor or bump:major parent, once every sub-issue is on main, the bot routes the pull request to the
// automatic review (`review:auto`) or to a person (`review:human`) by the rules of rules.ts (route.ts, lane.ts; #215,
// #216), worked out again only when the head changes, and keeps the route in the body. review:auto pull requests are
// handed to the next job (`auto-review`, review.ts) through the step's output `reviews`. With EPIC_AUTO_REVIEW on,
// review:auto passes `epic-acceptance` on the automatic review's approval instead of a code owner's.
// The pull request also says what goes into the gitlink with it (carry.ts, #238, #239): the pull requests merged in
// each repository before the commit it moves to, in three groups (another Epic's work that waits for its approval,
// work that needs none, and pull requests tied to no Epic). One that carries work waiting for an approval needs an
// approval itself, even with bump:patch, and goes through the same review lanes; the carried sub PRs' diffs count in
// the route and the automatic review as the own ones do. Worked out only when the head changes, and kept in the body.
// Pull requests on other branches get `epic-acceptance` from the workflow itself, not from here.
// The bot turns on auto-merge (squash) on its pull request out of draft whenever it is off (#81): it merges with no one
// looking once the required checks (`scripts` and `epic-acceptance`) pass. The `hold` label on the pull request holds
// it back: the bot neither marks it ready nor turns auto-merge on, and turns off auto-merge that is on. Otherwise,
// auto-merge someone turned on already stays as it is.
//
//   node scripts/epic/main.ts            act on the event in GITHUB_EVENT_NAME / GITHUB_EVENT_PATH
//   node scripts/epic/main.ts plan N     print what it would do for parent N; writes nothing
//                                        (--any: also for a parent that gets no pull request, to look at it)
//
// Environment: GH_TOKEN (the Gasho Epic App's token, #86: Gasho.Epic contents and pull requests, issues of all the
// repositories), STATUS_TOKEN (the workflow's GITHUB_TOKEN with statuses: write; not for plan), EPIC_AUTO_REVIEW (`on`:
// the automatic side is on), GITHUB_OUTPUT (where `reviews` goes).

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
  reviewKey,
  verdictOf,
  type Lane,
  type LaneDecision,
  type LaneState,
  type PullReview,
} from "./lane.ts";
import { route, type PullFile, type Routing, type SubPull } from "./route.ts";
import {
  alreadyInMain,
  candidatesAfter,
  carriedForReview,
  carriedOf,
  carriedParents,
  carriesPending,
  carryComment,
  carrySection,
  commitsQuery,
  commitsToLookUp,
  emptyCarry,
  epicVerdict,
  epicsQuery,
  parseCarry,
  parseCommits,
  parseEpics,
  type Carry,
  type OwnPull,
  type Range,
} from "./carry.ts";
import { PROTOCOL_SCHEMA, NOT_AN_APP } from "./rules.ts";
import { env, github, isRateLimited, isStatus, type GitHub } from "../lib/github.ts";
import {
  CONTEXT,
  EPIC,
  OWNER,
  APP_RELEASES,
  VERSIONS,
  acceptance,
  autoMergeStep,
  branchOf,
  bumpOf,
  classify,
  closedBotPull,
  commitMessage,
  epicIssueOfUrl,
  HOLD_LABEL,
  approvalOf,
  gate,
  isCandidate,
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
  parseVersions,
  parseGitmodules,
  prBody,
  prTitle,
  scopeOf,
  targets,
  usageLines,
  versionsText,
  type Acceptance,
  type Approval,
  type Change,
  type ClosingPull,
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
const REPO = `/repos/${OWNER}/${EPIC}`;

interface Issue {
  number: number;
  title: string;
  state: string;
  state_reason?: string | null;
  html_url: string;
  labels: { name: string }[];
  sub_issues_summary?: { total: number };
  pull_request?: unknown;
  type?: { name: string } | null;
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
  user?: { login: string; type: string } | null;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
}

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
  console.log(`marked #${pr.number} ready for review: every sub-issue is on main`);
}

/** Closes the bot's draft of a parent that gets no pull request (#180). */
async function closeDraft(pr: Pull, why: string, dryRun: boolean) {
  if (dryRun) return console.log(`would close ${pr.html_url} (${why})`);
  await app.rest("PATCH", `${REPO}/pulls/${pr.number}`, { state: "closed" });
  console.log(`closed ${pr.html_url}: ${why}`);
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
 * approved the head commit, and a review request to the code owners not asked yet (#180) when ask says so (lane.ts:
 * not for review:auto with the automatic side on).
 */
async function approval(pr: Pull, head: string, ask: boolean, dryRun: boolean): Promise<{ approval: Approval; owners: string[] }> {
  const owners = await codeownersOnce();
  const reviews: Review[] = (await reviewsOf(pr.number)).map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id }));
  const result = approvalOf(reviews, owners, head);
  if (result.kind !== "approved" && !pr.draft && ask) {
    const want = reviewersToRequest(owners, (pr.requested_reviewers ?? []).map((u) => u.login), reviews, head);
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

/** Daemon's protocol.schema.json before and after a sub PR: at the parent of its merge commit, and at the merge commit. */
async function schemaAround(repo: string, commit: string): Promise<{ before?: string; after?: string }> {
  const c = await app.rest<{ parents: { sha: string }[] }>("GET", `/repos/${OWNER}/${repo}/commits/${commit}`);
  const path = `/repos/${OWNER}/${repo}/contents/${PROTOCOL_SCHEMA.path}`;
  const parent = c.parents[0]?.sha;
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

/** The sub PRs the route and the automatic review read: the parent's own, then those it carries along (#239). */
const reviewPulls = (subs: SubIssue[], carry: Carry | undefined) => [...donePulls(subs).map(({ repo, number, commit }) => ({ repo, number, commit })), ...carriedForReview(carry)];

/** Works the route out from GitHub (route.ts): the sub PRs' files, the schema, the releases and the pull request's timeline. */
async function routeOf(parent: Issue, subs: SubIssue[], bump: ReturnType<typeof bumpOf>, pr: Pull, carry: Carry | undefined): Promise<Routing> {
  const pulls: SubPull[] = [];
  for (const p of reviewPulls(subs, carry)) {
    const files = (await app.all<PullFile>(`/repos/${OWNER}/${p.repo}/pulls/${p.number}/files`)).map((f) => ({
      filename: f.filename,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch,
    }));
    const schema = p.repo === PROTOCOL_SCHEMA.repo && files.some((f) => f.filename === PROTOCOL_SCHEMA.path) ? await schemaAround(p.repo, p.commit) : undefined;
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
/** Makes the labels review:auto and review:human when the repository has none yet. */
const makeLabelsOnce = () =>
  (labelsMade ??= (async () => {
    for (const l of Object.values(LANES)) {
      try {
        await app.rest("GET", `${REPO}/labels/${encodeURIComponent(l.name)}`);
      } catch (e) {
        if (!isStatus(e, 404)) throw e;
        await app.rest("POST", `${REPO}/labels`, { name: l.name, color: l.color, description: l.description });
        console.log(`made the label ${l.name}`);
      }
    }
  })());

/** Puts the lane's label on the pull request and takes the other off. */
async function setLane(pr: Pull, labels: string[], lane: Lane, dryRun: boolean) {
  const want = LANES[lane].name;
  const other = LANES[lane === "auto" ? "human" : "auto"].name;
  if (labels.includes(want) && !labels.includes(other)) return;
  if (dryRun) return console.log(`would label #${pr.number} ${want}`);
  await makeLabelsOnce();
  if (!labels.includes(want)) await app.rest("POST", `${REPO}/issues/${pr.number}/labels`, { labels: [want] });
  if (labels.includes(other)) {
    try {
      await app.rest("DELETE", `${REPO}/issues/${pr.number}/labels/${encodeURIComponent(other)}`);
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
  }
  console.log(`labeled #${pr.number} ${want}`);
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
async function reviewLane(parent: Issue, subs: SubIssue[], bump: ReturnType<typeof bumpOf>, pr: Pull, head: string, carry: Carry | undefined, dryRun: boolean): Promise<LaneOutcome> {
  const prev = parseState(pr.body);
  const key = reviewKey(reviewPulls(subs, carry));
  let routing: Routing;
  if (prev && prev.head === head && prev.key === key) routing = prev.routing;
  else {
    routing = await routeOf(parent, subs, bump, pr, carry);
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
  const decision = decideLane({ routing, labels, prev, verdict: verdictOf(reviews, bot, key), now: new Date().toISOString(), active: ACTIVE });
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
 * What the pull request carries along (carry.ts): kept in the body and worked out again only when the head or the own
 * sub PRs change (#90, #91). The commits come from the compares reconcile makes anyway; then one GraphQL request for
 * their pull requests and parents, one for those parents' Epic pull requests, and for the own sub PRs main has already,
 * the commits on main that moved their submodule.
 */
async function carryOf(parentNumber: number, subs: SubIssue[], statuses: SubmoduleStatus[], head: string, body: string | null | undefined): Promise<Carry> {
  const own = donePulls(subs);
  const key = reviewKey(own);
  const prev = parseCarry(body);
  if (prev && prev.head === head && prev.key === key) return prev;
  const carry = emptyCarry(head, key);
  const ranges = statuses.flatMap((s) => (s.range ? [s.range] : []));
  carry.unchecked = ranges.filter((r) => r.missing > 0).map((r) => ({ path: r.path, repo: r.repo, count: r.missing }));
  const look = commitsToLookUp(ranges, own);
  if (look.length > 0) {
    const infos = parseCommits(await app.graphql<any>(commitsQuery(look)), look);
    const { pulls, commits } = carriedOf(infos, own, parentNumber);
    carry.pulls = pulls;
    carry.commits = commits;
    const parents = carriedParents(infos, pulls);
    if (parents.length > 0) {
      const numbers = parents.map((p) => p.number);
      const epics = parseEpics(await app.graphql<any>(epicsQuery(numbers)), numbers);
      const owners = await codeownersOnce();
      carry.epics = parents.map((p) => epicVerdict(p, epics.get(p.number) ?? [], { owners, active: ACTIVE }));
    }
  }
  carry.earlier = await earlierOf(parentNumber, own, statuses, prev?.earlier ?? []);
  const pending = carry.epics.filter((e) => e.kind === "pending").map((e) => `#${e.parent}`);
  console.log(
    `#${parentNumber}: carries ${carry.pulls.length} pull request(s) and ${carry.commits.length} bare commit(s)${pending.length ? `; waiting for an approval: ${pending.join(" ")}` : ""}${carry.unchecked.length ? `; not looked at: ${carry.unchecked.map((u) => u.path).join(" ")}` : ""}${carry.earlier.some((e) => e.by) ? `; in main first: ${carry.earlier.filter((e) => e.by).map((e) => `${e.repo}#${e.pr} by #${e.by}`).join(" ")}` : ""}`,
  );
  return carry;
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
  const open = pulls.find((p) => p.state === "open");
  // Where the sub-issues are decides whether the parent has a pull request (#180): read them only when that is open.
  const total = parent.sub_issues_summary?.total ?? 0;
  const subs = parent.state === "open" && total > 0 && !isEpicGames({ title: parent.title, labels }) ? await subIssues(parentNumber) : [];
  const stance = any
    ? ({ kind: "handled" } as const)
    : parentStance({ state: parent.state, stateReason: parent.state_reason, title: parent.title, labels, subRepos: subs.map((s) => s.repo) });
  if (stance.kind !== "handled") {
    console.log(`${tag} gets no pull request: ${stance.why}`);
    if (!open) return;
    // Only the bot's draft is closed; a pull request out of draft (from before #180, or marked ready) only fails.
    if (stance.kind === "close" && open.draft) return closeDraft(open, stance.why, dryRun);
    return setStatus(open.head.sha, { state: "failure", description: `親の ${tag} には PR を開かない：${stance.why}`.slice(0, 140) }, parent.html_url, dryRun);
  }
  // A closed pull request stops a new one only when it is the bot's: one a person opened and closed is left out (#68).
  const closed = open ? undefined : closedBotPull(pulls);
  if (closed) return console.log(`${closed.html_url} was closed without merging; not opening another for ${tag}`);

  const { sha: mainSha, tree: mainTree, entries, submodules, versions: now } = await mainOnce();

  const changes: Change[] = [];
  const kept: { path: string; why: string }[] = [];
  const statuses: SubmoduleStatus[] = [];
  for (const t of targets(subs, submodules)) {
    const now = entries.find((e) => e.path === t.path && e.mode === "160000")?.sha;
    if (!now) {
      kept.push({ path: t.path, why: "main に、この submodule が無い" });
      continue;
    }
    if (now === t.commit) {
      statuses.push({ path: t.path, repo: t.repo, status: "identical" });
      continue;
    }
    // compare lists the commits of now...t.commit too (250 at most): what goes in with this pull request (carry.ts).
    const cmp = await app.rest<{ status: string; total_commits?: number; commits?: { sha: string }[] }>("GET", `/repos/${OWNER}/${t.repo}/compare/${now}...${t.commit}`);
    const listed = (cmp.commits ?? []).map((c) => c.sha);
    const range: Range | undefined =
      cmp.status === "ahead" ? { path: t.path, repo: t.repo, from: now, to: t.commit, commits: listed, missing: Math.max(0, (cmp.total_commits ?? listed.length) - listed.length) } : undefined;
    statuses.push({ path: t.path, repo: t.repo, status: cmp.status, range });
    if (cmp.status === "ahead") changes.push({ path: t.path, repo: t.repo, from: now, to: t.commit, pr: t.pr });
    else if (cmp.status === "diverged") kept.push({ path: t.path, why: `main の \`${now.slice(0, 7)}\` と \`${t.commit.slice(0, 7)}\` が分かれている` });
    // behind or identical: main already points at a later commit, which has this work too
  }

  // bump:minor and bump:major raise the series in versions.json in the same commit (#14).
  const bump = bumpOf(labels);
  const next = bump === "minor" || bump === "major" ? nextSeries(now, bump, parentNumber, await seriesReleasedOnce(now.series)) : undefined;
  const series: SeriesChange | undefined = next && { from: now.series, to: next.series };

  const subsDone = acceptance(subs);
  console.log(`${tag}: ${changes.length} submodule(s) to move, ${subsDone.state} (${subsDone.description})`);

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
    const tree = items.length === 0 ? { sha: mainTree } : await app.rest<{ sha: string }>("POST", `${REPO}/git/trees`, { base_tree: mainTree, tree: items });
    let head: { sha: string; tree: string; parents: string[]; message: string } | undefined;
    try {
      const ref = await app.rest<{ object: { sha: string } }>("GET", `${REPO}/git/ref/heads/${branch}`);
      const c = await app.rest<{ sha: string; tree: { sha: string }; parents: { sha: string }[]; message: string }>("GET", `${REPO}/git/commits/${ref.object.sha}`);
      head = { sha: c.sha, tree: c.tree.sha, parents: c.parents.map((p) => p.sha), message: c.message };
    } catch (e) {
      if (!isStatus(e, 404)) throw e;
    }
    const same = head && head.tree === tree.sha && head.parents.length === 1 && head.parents[0] === mainSha && head.message === message;
    if (same) headSha = head!.sha;
    else {
      const commit = await app.rest<{ sha: string }>("POST", `${REPO}/git/commits`, { message, tree: tree.sha, parents: [mainSha] });
      if (head) await app.rest("PATCH", `${REPO}/git/refs/heads/${branch}`, { sha: commit.sha, force: true });
      else await app.rest("POST", `${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
      headSha = commit.sha;
      console.log(`pointed ${branch} at ${commit.sha.slice(0, 7)}`);
    }
  }

  // What goes into the gitlink with this pull request (#239): bump:patch needs an approval too when some of it waits for one.
  const carry = headSha ? await carryOf(parentNumber, subs, statuses, headSha, open?.body) : undefined;
  const need = needsApproval(bump, carriesPending(carry));

  // bump:minor and bump:major (and bump:patch that carries work waiting for an approval): the review lane, once every
  // sub-issue is on main (#216). A pull request opened just now gets it on the next run (its CI starts one).
  const lane = open && headSha && need && subsDone.state === "success" ? await reviewLane(parent, subs, bump, open, headSha, carry, dryRun) : undefined;

  const title = prTitle(parent);
  const carryText = carry && { section: changes.length > 0 ? carrySection(carry, bump) : carryComment(carry), pending: carriesPending(carry), earlier: carry.earlier };
  const body = prBody(parent, subs, changes, kept, series, bump, lane?.text, carryText);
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

  // Out of draft once every sub-issue is on main, unless held (#180).
  const hold = (pr.labels ?? []).some((l) => l.name === HOLD_LABEL);
  const draft = pr.draft ?? false;
  if (markReady({ draft, hold }, subsDone)) {
    await ready(pr, dryRun);
    pr = { ...pr, draft: false };
  } else if (draft) console.log(`#${pr.number} stays a draft${hold ? ` (\`${HOLD_LABEL}\`)` : ""}`);

  // bump:minor and bump:major (and bump:patch carrying work that waits, #239) wait for a code owner's approval of the
  // head commit (#180). review:auto with the automatic side on waits for the automatic review instead (#216).
  let a: Acceptance = subsDone;
  if (need && subsDone.state === "success") {
    const { approval: got, owners } = await approval(pr, headSha, asksOwners(lane?.decision.lane ?? "human", ACTIVE), dryRun);
    a = gate(subsDone, true, got, owners);
    if (lane) {
      a = laneGate(subsDone, a, lane.decision, { active: ACTIVE, approval: got });
      if (needsAutoReview(lane.decision, pr.draft ?? false)) {
        reviewQueue.push({ pr: pr.number, parent: parentNumber, key: lane.state.key, head: headSha });
        console.log(`#${pr.number}: the automatic review is to look at it${ACTIVE ? "" : " (side by side: its answer goes in a comment only)"}`);
      }
    }
  }
  await setStatus(headSha, a, parent.html_url, dryRun);
  // Only the bot's own branch gets here: pull requests on other branches still wait for a person (#81).
  await autoMerge(pr.number, headSha, hold, dryRun);
}

/** Every parent to work out: the open ones the bot handles, and those whose pull request is open (to fail it if not). */
async function allParents(): Promise<number[]> {
  const issues = await app.all<Issue>(`${REPO}/issues?state=open`);
  const handled = issues.filter(
    (i) => !i.pull_request && isCandidate({ state: i.state, title: i.title, labels: i.labels.map((l) => l.name), subIssues: i.sub_issues_summary?.total ?? 0 }),
  );
  return [...new Set([...handled.map((i) => i.number), ...(await openPullParents())])].sort((a, b) => a - b);
}

/** The parents whose pull request (on the bot's branch epic/<n>) is open. */
async function openPullParents(): Promise<number[]> {
  const pulls = await app.all<Pull>(`${REPO}/pulls?state=open&base=main`);
  const parents = pulls.filter((p) => p.head.repo?.full_name === `${OWNER}/${EPIC}`).map((p) => parentOfBranch(p.head.ref));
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

/** Writes to the log, and to the job summary when there is one (GITHUB_STEP_SUMMARY). */
function summary(lines: string[]) {
  for (const l of lines) console.log(l);
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, lines.map((l) => `${l}\n`).join(""));
}

/** Hands the pull requests for the automatic review to the next job (epic.yml's `auto-review`), as a JSON list. */
function writeReviewQueue() {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `reviews=${JSON.stringify(reviewQueue)}\n`);
  if (reviewQueue.length > 0) summary(["", "### 自動レビュー", "", ...reviewQueue.map((r) => `- #${r.pr}（親 #${r.parent}、\`${r.head.slice(0, 7)}\`）`)]);
}

function reportUsage() {
  const clients = [{ name: "Gasho Epic App", usage: app.usage() }];
  if (statusClient) clients.push({ name: "GITHUB_TOKEN (statuses)", usage: statusClient.usage() });
  summary(["", "### API", "", ...usageLines(clients).map((l) => `- ${l}`)]);
}

async function main() {
  if (process.argv[2] === "plan") return reconcile(Number(process.argv[3]), true, process.argv.includes("--any"));
  const name = env("GITHUB_EVENT_NAME");
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  const scope = scopeOf(name, event);
  console.log(`${name}: ${scope.why}`);
  let parents: number[] | undefined;
  const done: number[] = [];
  try {
    parents = await parentsOf(scope);
    console.log(`parents: ${parents.map((p) => `#${p}`).join(" ") || "none"}${scope.kind === "all" ? " (all)" : ""}`);
    for (const p of parents) {
      await reconcile(p);
      done.push(p);
    }
    summary([`### Epic`, "", `${name}: ${scope.why}`, "", `作り直した親：${done.map((p) => `#${p}`).join(" ") || "なし"}`]);
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    // The rate limit ran out: stop here and end without failing. The next 10-minute run works out every parent (#91).
    const left = parents ? parents.filter((p) => !done.includes(p)) : undefined;
    const what = left ? left.map((p) => `#${p}`).join(" ") : `作り直す親を決められなかった（${scope.why}）`;
    console.log(`::warning::API の上限に当たったので、作り直しを止めた。終えなかった親：${what}。次の 10 分ごとの補いで作り直す`);
    console.log(String(e instanceof Error ? e.message : e));
    summary([
      `### Epic`,
      "",
      `${name}: ${scope.why}`,
      "",
      `作り直した親：${done.map((p) => `#${p}`).join(" ") || "なし"}`,
      "",
      `**API の上限に当たったので止めた。** 終えなかった親：${what}。次の 10 分ごとの補いで作り直します。`,
    ]);
  }
}

try {
  await main();
} finally {
  writeReviewQueue();
  reportUsage();
}
