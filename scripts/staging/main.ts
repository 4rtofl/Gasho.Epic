// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The GitHub side of the staging stage (#614, #623): what .github/workflows/staging-build.yml and staging.yml ask.
// What to do is in plan.ts; the R2 and the front desk are called by the workflow (curl and the AWS CLI).
//
//   node scripts/staging/main.ts plan <pr> [--label]   GITHUB_OUTPUT: action, pr, sha, reason. --label puts `staging` on
//                                                      when the bot makes it a target (staging.yml only: write access)
//   node scripts/staging/main.ts approved              GITHUB_OUTPUT: prs, the open `staging` pull requests whose head
//                                                      got their approvals (#611, #711), as a JSON array of
//                                                      {pr, sha} (the head, so that the workflow need not read it)
//   node scripts/staging/main.ts status <sha> <state> <description> [<url>]
//                                                      the commit status `staging` on <sha>
//   node scripts/staging/main.ts comment <pr> up <sha> <stage origin>
//   node scripts/staging/main.ts comment <pr> down <reason>
//                                                      the bot's one comment on the pull request (#664): the link, or
//                                                      why the stage is gone (only over a comment with the link). A
//                                                      failure is a ::warning, and the exit code stays 0. Going up, a
//                                                      `review:ui-ux` pull request also tells Discord (#706,
//                                                      discord.ts): DISCORD_WEBHOOK_URL, DISCORD_MENTIONS. It asks
//                                                      again who requested changes, once fixed (#740, #1049). It
//                                                      writes in the comment when it told each reviewer (#875)
//   node scripts/staging/main.ts remind                the open `review:ui-ux` pull requests up on the stage that
//                                                      Discord was told of: tells who was asked after the message
//                                                      (#1049), asks again who requested changes once fixed (#740,
//                                                      #1049), reminds who has sent no review a day after Discord
//                                                      last told them (#875, remindPlan), and writes the times.
//                                                      DISCORD_WEBHOOK_URL, DISCORD_MENTIONS. A failure is a
//                                                      ::warning, and the exit code stays 0
//   node scripts/staging/main.ts stalled               the open Epic pull requests approved with what they hold an
//                                                      hour ago and not merged (#1049, stalledPlan): tells @4rna-y,
//                                                      again a day later while it stays so, and keeps the time in a
//                                                      comment of the bot's. DISCORD_WEBHOOK_URL, DISCORD_MENTIONS. A
//                                                      failure is a ::warning, and the exit code stays 0
//
// Environment: GH_TOKEN, GITHUB_REPOSITORY (owner/name); GH_TOKEN_NAME, which token GH_TOKEN is. Every command ends with
// the API requests it made and what was left of the limit, in the log and the job summary (#966).

import { appendFileSync } from "node:fs";
import { parseApprovedState } from "../epic/approved.ts";
import { parseContentKeys, parseDiffState } from "../epic/content.ts";
import { hasPairLabel, parsePairState } from "../epic/pair.ts";
import { env, github, isStatus, reportUsage, tokenName } from "../lib/github.ts";
import {
  digitRuns,
  discordMessage,
  discordPlan,
  markTime,
  parseMentions,
  remindPlan,
  rereviewPlan,
  reviewersToTell,
  stalledBody,
  stalledComment,
  stalledMessage,
  STALLED_MENTION,
  stalledPlan,
  stamp,
  trustedReviewer,
  withPairReviewer,
  type DiscordMessage,
  type FullReview,
  type RereviewPlan,
  type SubPull,
} from "./discord.ts";
import { approvedHead, botComment, commentBody, commentSha, commentUrl, commentWrite, discordMarkOf, LABEL, parentOf, plan, SKIP_LABEL, stageUrl, STATUS, withDiscordMark, type Comment, type CommentState, type CrSnapshot, type Parent, type PullRequest } from "./plan.ts";

const gh = github(env("GH_TOKEN"));
const repo = env("GITHUB_REPOSITORY");
const [owner] = repo.split("/");

function output(values: Record<string, string>) {
  const file = process.env.GITHUB_OUTPUT;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v.replace(/\n/g, " ")}`);
  if (file) appendFileSync(file, lines.map((l) => `${l}\n`).join(""));
  for (const l of lines) console.log(l);
}

interface ApiPull {
  number: number;
  state: "open" | "closed";
  draft: boolean;
  body: string | null;
  labels: { name: string }[];
  head: { ref: string; sha: string; repo: { full_name: string } | null };
}

const toPull = (p: ApiPull): PullRequest => ({
  number: p.number,
  state: p.state,
  draft: p.draft,
  headRef: p.head.ref,
  sameRepo: p.head.repo?.full_name === repo,
  headSha: p.head.sha,
  labels: p.labels.map((l) => l.name),
  body: p.body,
});

interface ApiSubIssue {
  number: number;
  repository_url: string;
}

/** The sub-issues of parent issue n, every page. */
const subIssuesOf = (n: number) => gh.all<ApiSubIssue>(`/repos/${repo}/issues/${n}/sub_issues`);

/** The parent's labels and the repositories of its sub-issues (any owner's: only the name counts). */
async function parentOfPull(pr: PullRequest): Promise<Parent | undefined> {
  const n = parentOf(pr);
  if (n === undefined) return undefined;
  try {
    const issue = await gh.rest<{ labels: { name: string }[] }>("GET", `/repos/${repo}/issues/${n}`);
    const subs = await subIssuesOf(n);
    return {
      labels: issue.labels.map((l) => l.name),
      subIssueRepos: [...new Set(subs.filter((s) => s.repository_url.includes(`/repos/${owner}/`)).map((s) => s.repository_url.split("/").pop() ?? ""))],
    };
  } catch (e) {
    if (isStatus(e, 404)) return undefined;
    throw e;
  }
}

async function ensureLabel() {
  try {
    await gh.rest("GET", `/repos/${repo}/labels/${encodeURIComponent(LABEL.name)}`);
  } catch (e) {
    if (!isStatus(e, 404)) throw e;
    await gh.rest("POST", `/repos/${repo}/labels`, LABEL);
  }
}

async function cmdPlan(number: number, label: boolean) {
  const pr = toPull(await gh.rest<ApiPull>("GET", `/repos/${repo}/pulls/${number}`));
  const p = plan(pr, await parentOfPull(pr));
  if (p.addLabel && label) {
    await ensureLabel();
    await gh.rest("POST", `/repos/${repo}/issues/${number}/labels`, { labels: [LABEL.name] });
    console.log(`put ${LABEL.name} on #${number}`);
  }
  output({ action: p.action, pr: String(number), sha: pr.headSha, reason: p.reason });
}

async function cmdApproved() {
  const open = await gh.all<ApiPull>(`/repos/${repo}/pulls?state=open`);
  const prs = open
    .map(toPull)
    .filter((p) => p.labels.includes(LABEL.name) && parentOf(p) !== undefined && approvedHead(p))
    .map((p) => ({ pr: p.number, sha: p.headSha }));
  output({ prs: JSON.stringify(prs) });
}

async function cmdStatus(sha: string, state: string, description: string, url?: string) {
  await gh.rest("POST", `/repos/${repo}/statuses/${sha}`, {
    state,
    context: STATUS,
    description: description.length > 140 ? `${description.slice(0, 139)}…` : description,
    ...(url ? { target_url: url } : {}),
  });
  console.log(`${STATUS}: ${state} on ${sha.slice(0, 12)}: ${description}`);
}

/** A message for a ::warning or ::notice: one line, with %, CR and LF escaped. */
const escape = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const warn = (s: string) => console.log(`::warning title=検証ステージ::${escape(s)}`);

/** Writes the comment as `next` says, and returns its id (undefined when there is no comment and nothing to write). */
async function writeComment(number: number, comments: Comment[], next: CommentState): Promise<number | undefined> {
  const write = commentWrite(comments, next);
  if (!write) {
    console.log(`comment on #${number}: nothing to write`);
    return botComment(comments)?.id;
  }
  let id = write.id;
  if (id === undefined) id = (await gh.rest<{ id: number }>("POST", `/repos/${repo}/issues/${number}/comments`, { body: write.body }))?.id;
  else await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body: write.body });
  console.log(`comment on #${number}: ${next.state}${next.state === "up" && next.discord ? " (Discord told)" : ""} (${write.id === undefined ? "new" : `rewrote ${write.id}`})`);
  return id;
}

/**
 * Posts to the webhook. What goes in the log is the HTTP status only: an error from fetch may carry the URL, and the
 * message the IDs.
 */
async function postDiscord(hook: string, message: DiscordMessage): Promise<string | undefined> {
  try {
    const res = await fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "gasho-epic-bots" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    return res.ok ? undefined : `HTTP ${res.status}`;
  } catch (e) {
    return e instanceof Error && e.name === "TimeoutError" ? "時間切れ" : "つながらなかった";
  }
}

interface ApiPullFull extends ApiPull {
  title: string;
  html_url: string;
  requested_reviewers?: { login: string }[];
}

type ApiReview = { id: number; user: { login: string; type?: string } | null; state: string; commit_id: string; author_association?: string; submitted_at?: string | null };

const fullReviews = (reviews: ApiReview[]): FullReview[] =>
  reviews.map((r) => ({
    id: r.id,
    user: r.user?.login ?? "",
    userType: r.user?.type ?? "",
    association: r.author_association ?? "",
    state: r.state,
    submittedAt: r.submitted_at ?? null,
    commit: r.commit_id,
  }));

const timedReviews = (reviews: ApiReview[]) => reviews.map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id, submittedAt: r.submitted_at ?? null }));

/**
 * Whom to ask again (#740, #1049; rereviewPlan), from what the Epic bot keeps in the body: the table of the heads' content
 * and the sub PRs' diffs. `up` is the commit up on the stage. Nothing else is read.
 */
function rereviewOf(pull: ApiPullFull, up: string, reviews: ApiReview[], requested: string[], ids: Map<string, string>, mark: { rereviewed: number[]; cr: Record<string, CrSnapshot> }): RereviewPlan {
  return rereviewPlan({
    reviews: fullReviews(reviews),
    trusted: (r) => trustedReviewer(r, requested, ids),
    content: parseContentKeys(pull.body),
    diffs: parseDiffState(pull.body),
    head: pull.head.sha,
    up,
    rereviewed: mark.rereviewed,
    cr: mark.cr,
  });
}

/** The sub PRs by name, with their links. */
const subPulls = (names: string[]): SubPull[] =>
  names.map((name) => {
    const [r, n] = name.split("#");
    return { name, url: `https://github.com/${owner}/${r}/pull/${n}` };
  });

/** Whom to ask for a review: those asked now and the one the Epic bot chose (#1049), who have not approved the head. */
const toAsk = (pull: ApiPullFull, reviews: ApiReview[]) => {
  const plain = reviews.map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id }));
  return withPairReviewer((pull.requested_reviewers ?? []).map((u) => u.login), parsePairState(pull.body), plain, pull.head.sha);
};

/**
 * Going down, or up with no Discord in it. Going up, a pull request Discord should hear of (discordPlan, or a request for
 * changes now fixed: rereviewPlan) gets the message made first, then the comment with the mark, and only then the post:
 * a comment the bot cannot write tells no one (or every new commit would tell again). The first message and the one
 * asking again, due at once, are one message, and both go in the mark. A post that fails puts the mark back as it was,
 * so the next time up tries once more.
 */
async function cmdComment(number: number, next: CommentState) {
  try {
    const comments = await gh.all<Comment>(`/repos/${repo}/issues/${number}/comments`);
    if (next.state === "down") return void (await writeComment(number, comments, next));
    const pull = await gh.rest<ApiPullFull>("GET", `/repos/${repo}/pulls/${number}`);
    const labels = pull.labels.map((l) => l.name);
    const { due, told, rereviewed, toldAt, since, cr } = discordPlan(comments, labels);
    const before = { ...next, discord: told, rereviewed, toldAt, since, cr };
    const hook = process.env.DISCORD_WEBHOOK_URL;
    if (due && !hook) console.log(`::notice title=検証ステージ::STAGING_DISCORD_WEBHOOK_URL がまだ無いので、#${number} を Discord に知らせなかった（README の「検証ステージ」）`);
    // Asking again is for a `review:ui-ux` pull request, as the first message: with it out (told) or due now.
    const rereview = hasPairLabel(labels) && (due || told);
    if (!hook || (!due && !rereview)) return void (await writeComment(number, comments, before));

    for (const run of digitRuns(process.env.DISCORD_MENTIONS)) console.log(`::add-mask::${run}`);
    const { ids, invalid } = parseMentions(process.env.DISCORD_MENTIONS);
    const reviews = await gh.all<ApiReview>(`/repos/${repo}/pulls/${number}/reviews`);
    const requested = (pull.requested_reviewers ?? []).map((u) => u.login);
    const again = rereview ? rereviewOf(pull, next.sha, reviews, requested, ids, { rereviewed, cr }) : { due: [], fixes: [], rereviewed, cr, seen: cr };
    if (!due && !again.due.length) return void (await writeComment(number, comments, { ...before, rereviewed: again.rereviewed, cr: again.cr }));

    if (invalid.length) warn(`STAGING_DISCORD_MENTIONS の ${invalid.length} つの組を読めなかった（${invalid.join("・")} 番目。名前=数字の ID で書く）。その人は名前で書く`);
    // Those asked, and the one the Epic bot chose though GitHub took back their request (#1049)
    const reviewers = due
      ? reviewersToTell(
          toAsk(pull, reviews),
          reviews.map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id })),
          pull.head.sha,
        )
      : [];
    const againWho = [...new Set(again.due.map((r) => r.user))];
    const message = discordMessage({
      number,
      title: pull.title,
      prUrl: pull.html_url,
      stageUrl: next.url,
      reviewers,
      ids,
      ...(againWho.length ? { again: { reviewers: againWho, fixes: subPulls(again.fixes) } } : {}),
    });

    // The time each one asked was told, for the reminder a day later (#875), and when Discord first told (#1049).
    const now = Date.now();
    const id = await writeComment(number, comments, { ...next, discord: true, rereviewed: again.rereviewed, cr: again.cr, toldAt: stamp(toldAt, [...reviewers, ...againWho], now), since: since ?? (due ? markTime(now) : undefined) });
    const failed = await postDiscord(hook, message);
    const named = (names: string[]) => names.map((r) => (ids.has(r.toLowerCase()) ? `@${r}` : r));
    if (!failed) {
      if (againWho.length) console.log(`Discord: asked again of #${number} (changed: ${again.fixes.join(", ") || "none read"}): ${named(againWho).join(", ")} (@ is a mention)`);
      if (due) console.log(`Discord: told of #${number}${reviewers.length ? `: ${named(reviewers).join(", ")} (@ is a mention)` : ", with no one to mention"}`);
      return;
    }
    warn(`#${number} を Discord に知らせられなかった（${failed}）。次に上がったときに、もう一度送る`);
    if (id !== undefined) {
      // What the requests for changes stood against stays: it was read before the fix
      await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body: commentBody({ ...before, cr: again.seen }) });
      console.log(`comment on #${number}: put the Discord mark back as it was`);
    }
  } catch (e) {
    // The stage is already up or down, and the status says so: the comment must not fail the run.
    warn(`#${number} のコメントを書けなかった：${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The warning once a run that some pairs of STAGING_DISCORD_MENTIONS do not read: their places only. */
function invalidWarner(invalid: number[]) {
  let warned = false;
  return () => {
    if (!invalid.length || warned) return;
    warned = true;
    warn(`STAGING_DISCORD_MENTIONS の ${invalid.length} つの組を読めなかった（${invalid.join("・")} 番目。名前=数字の ID で書く）。その人は名前で書く`);
  };
}

/**
 * The reminder a day later (#875), and what the next run after the message tells (#1049): every open `review:ui-ux` Epic
 * pull request whose bot comment shows the link with the mark that Discord was told (and whose head has not got its
 * approvals: the job `approved` takes it down). In one message: who was asked after the message and has no time
 * (remindPlan fresh), who requested changes now fixed (rereviewPlan), and whom to remind (remindPlan due). As going up,
 * the comment comes first and the post only then; a post that fails puts the mark back as it was (the clocks started
 * and what the requests for changes stood against stay), so the next run tries once more. The comment is read again
 * just before it is written, and left for the next run if a run of the stage rewrote it meanwhile.
 */
async function cmdRemind() {
  const hook = process.env.DISCORD_WEBHOOK_URL;
  if (!hook) return void console.log("Discord: no STAGING_DISCORD_WEBHOOK_URL, so no reminders");
  for (const run of digitRuns(process.env.DISCORD_MENTIONS)) console.log(`::add-mask::${run}`);
  const { ids, invalid } = parseMentions(process.env.DISCORD_MENTIONS);
  const warnInvalid = invalidWarner(invalid);
  let open: ApiPullFull[];
  try {
    open = await gh.all<ApiPullFull>(`/repos/${repo}/pulls?state=open`);
  } catch (e) {
    return warn(`Discord で知らせ直す PR を読めなかった：${e instanceof Error ? e.message : String(e)}`);
  }
  const targets = open.filter((p) => {
    const pr = toPull(p);
    return parentOf(pr) !== undefined && hasPairLabel(pr.labels) && pr.labels.includes(LABEL.name) && !pr.labels.includes(SKIP_LABEL) && !approvedHead(pr);
  });
  for (const pull of targets) {
    const number = pull.number;
    try {
      const mine = botComment(await gh.all<Comment>(`/repos/${repo}/issues/${number}/comments`));
      const mark = discordMarkOf(mine);
      const url = mine && commentUrl(mine);
      if (!mine || !mark.told || !url) continue;
      const reviews = await gh.all<ApiReview>(`/repos/${repo}/pulls/${number}/reviews`);
      const requested = (pull.requested_reviewers ?? []).map((u) => u.login);
      const now = Date.now();
      const p = remindPlan({ requested: toAsk(pull, reviews), reviews: timedReviews(reviews), head: pull.head.sha, toldAt: mark.toldAt, since: mark.since, now });
      const again = rereviewOf(pull, commentSha(mine) ?? "", reviews, requested, ids, mark);
      const againWho = [...new Set(again.due.map((r) => r.user))];
      const told = [...p.fresh, ...p.due, ...againWho];
      const before = withDiscordMark(mine, { ...mark, toldAt: stamp(mark.toldAt, p.start, now), cr: again.seen });
      // The ids asked again of before stay as they are: going up drops those that no longer stand
      const rereviewed = [...new Set([...mark.rereviewed, ...again.due.map((r) => r.id)])].sort((a, b) => a - b);
      const after = withDiscordMark(mine, { ...mark, rereviewed, cr: again.cr, toldAt: stamp(mark.toldAt, [...p.start, ...told], now) });
      if (!told.length && before === mine.body) continue;
      const fresh = await gh.rest<Comment>("GET", `/repos/${repo}/issues/comments/${mine.id}`);
      if (fresh.body !== mine.body || before === undefined || after === undefined) {
        console.log(`Discord: the comment on #${number} changed meanwhile; the next run reminds`);
        continue;
      }
      await gh.rest("PATCH", `/repos/${repo}/issues/comments/${mine.id}`, { body: told.length ? after : before });
      if (p.start.length) console.log(`Discord: started the clocks on #${number}: ${p.start.join(", ")}`);
      if (!told.length) continue;

      warnInvalid();
      const message = discordMessage({
        number,
        title: pull.title,
        prUrl: pull.html_url,
        stageUrl: url,
        reviewers: p.fresh,
        ids,
        remind: p.due,
        ...(againWho.length ? { again: { reviewers: againWho, fixes: subPulls(again.fixes) } } : {}),
      });
      const failed = await postDiscord(hook, message);
      const named = (names: string[]) => names.map((r) => (ids.has(r.toLowerCase()) ? `@${r}` : r)).join(", ");
      if (!failed) {
        if (againWho.length) console.log(`Discord: asked again of #${number} (changed: ${again.fixes.join(", ") || "none read"}): ${named(againWho)} (@ is a mention)`);
        if (p.fresh.length) console.log(`Discord: told of #${number} who was asked after the message: ${named(p.fresh)} (@ is a mention)`);
        if (p.due.length) console.log(`Discord: reminded of #${number}: ${named(p.due)} (@ is a mention)`);
        continue;
      }
      warn(`#${number} のレビューを Discord で頼み直せなかった（${failed}）。次の回に、もう一度送る`);
      await gh.rest("PATCH", `/repos/${repo}/issues/comments/${mine.id}`, { body: before });
      console.log(`comment on #${number}: put the times back as they were`);
    } catch (e) {
      warn(`#${number} を Discord で知らせ直せなかった：${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/**
 * The Epic pull requests stalled after their approval (#1049): every open one (epic/<n> in this repository) whose body
 * has the Epic bot's line that it is approved with what it holds now (scripts/epic/approved.ts: only a parent that waits
 * for an approval has it, and only while approved) since STALL_AFTER or more, not told of since (stalledPlan). Discord
 * tells STALLED_MENTION only, with the description of `epic-acceptance` the Epic bot kept in the line. The time goes in a
 * comment of the bot's first, and only then the post; a post that fails puts the comment back as it was (deletes the one
 * made just now), so the next run tries once more.
 */
async function cmdStalled() {
  const hook = process.env.DISCORD_WEBHOOK_URL;
  if (!hook) return void console.log("Discord: no STAGING_DISCORD_WEBHOOK_URL, so no word of stalled pull requests");
  for (const run of digitRuns(process.env.DISCORD_MENTIONS)) console.log(`::add-mask::${run}`);
  const { ids, invalid } = parseMentions(process.env.DISCORD_MENTIONS);
  const warnInvalid = invalidWarner(invalid);
  let open: ApiPullFull[];
  try {
    open = await gh.all<ApiPullFull>(`/repos/${repo}/pulls?state=open`);
  } catch (e) {
    return warn(`Approve のあと止まった PR を読めなかった：${e instanceof Error ? e.message : String(e)}`);
  }
  const now = Date.now();
  const targets = open.filter((p) => parentOf(toPull(p)) !== undefined && stalledPlan({ approved: parseApprovedState(p.body), told: undefined, now }));
  for (const pull of targets) {
    const number = pull.number;
    const approved = parseApprovedState(pull.body)!;
    try {
      const mine = stalledComment(await gh.all<Comment>(`/repos/${repo}/issues/${number}/comments`));
      if (!stalledPlan({ approved, told: mine?.told, now })) continue;
      const body = stalledBody(markTime(now));
      let id = mine?.comment.id;
      if (id === undefined) id = (await gh.rest<{ id: number }>("POST", `/repos/${repo}/issues/${number}/comments`, { body }))?.id;
      else await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body });
      warnInvalid();
      if (!ids.has(STALLED_MENTION)) warn(`STAGING_DISCORD_MENTIONS に ${STALLED_MENTION} の組が無いので、Approve のあと止まった PR の知らせを名前で書いた`);
      const failed = await postDiscord(hook, stalledMessage({ number, title: pull.title, prUrl: pull.html_url, why: approved.why, ids }));
      if (!failed) {
        console.log(`Discord: told of #${number}, stalled since its approval at ${approved.at}: ${ids.has(STALLED_MENTION) ? "@" : ""}${STALLED_MENTION} (@ is a mention)`);
        continue;
      }
      warn(`Approve のあと止まった #${number} を Discord に知らせられなかった（${failed}）。次の回に、もう一度送る`);
      if (id === undefined) continue;
      if (mine) await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body: mine.comment.body ?? "" });
      else await gh.rest("DELETE", `/repos/${repo}/issues/comments/${id}`);
      console.log(`comment on #${number}: put the time back as it was`);
    } catch (e) {
      warn(`Approve のあと止まった #${number} を Discord に知らせられなかった：${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === "plan" && /^\d+$/.test(args[0] ?? "")) await cmdPlan(Number(args[0]), args.includes("--label"));
  else if (cmd === "approved") await cmdApproved();
  else if (cmd === "remind") await cmdRemind();
  else if (cmd === "stalled") await cmdStalled();
  else if (cmd === "status" && args.length >= 3) await cmdStatus(args[0], args[1], args[2], args[3]);
  else if (cmd === "comment" && /^\d+$/.test(args[0] ?? "") && args[1] === "up" && args.length === 4) {
    await cmdComment(Number(args[0]), { state: "up", sha: args[2], url: stageUrl(args[3], Number(args[0])) });
  } else if (cmd === "comment" && /^\d+$/.test(args[0] ?? "") && args[1] === "down" && args.length === 3) {
    await cmdComment(Number(args[0]), { state: "down", reason: args[2] });
  } else {
    console.error("usage: main.ts plan <pr> [--label] | approved | remind | stalled | status <sha> <state> <description> [<url>] | comment <pr> up <sha> <stage origin> | comment <pr> down <reason>");
    process.exit(2);
  }
} finally {
  // Also when a request failed (the rate limit, #963): what this command used and what is left, by token (#966).
  reportUsage(`staging ${cmd}`, [{ name: tokenName(), usage: gh.usage() }]);
}
