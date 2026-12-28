// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Tells Discord of the Epic pull requests that wait for a review, and of those stalled after their approval: what
// .github/workflows/epic.yml runs at the end of a sweep of every parent (#1788). What to tell, and whom, is in
// discord.ts; what was told is kept in one comment of the bot's on the pull request (mark.ts).
//
//   node scripts/notify/main.ts review    the open `review:human` pull requests out of draft: tells who was asked for a
//                                         review and was not told yet (#706), asks again who requested changes, once fixed
//                                         (#740, #1049), and reminds who has sent no review a day after Discord last told
//                                         them (#875). One message for each pull request
//   node scripts/notify/main.ts stalled   the open Epic pull requests approved with what they hold an hour ago and not
//                                         merged (#1049, stalledPlan): tells @4rna-y, again a day later while it stays so,
//                                         and keeps the time in a comment of its own
//
// A failure is a ::warning, and the exit code stays 0: the next run tries once more.
//
// Environment: GH_TOKEN, GITHUB_REPOSITORY (owner/name); DISCORD_WEBHOOK_URL (with none, nothing is told) and
// DISCORD_MENTIONS; GH_TOKEN_NAME, which token GH_TOKEN is. Every command ends with the API requests it made and what was
// left of the limit, in the log and the job summary (#966).

import { parseApprovedState } from "../epic/approved.ts";
import { parseContentKeys, parseDiffState } from "../epic/content.ts";
import { parentOfBranch } from "../epic/plan.ts";
import { env, github, reportUsage, tokenName } from "../lib/github.ts";
import {
  asksReview,
  digitRuns,
  discordMessage,
  markTime,
  parseMentions,
  remindPlan,
  rereviewPlan,
  stalledBody,
  stalledComment,
  stalledMessage,
  STALLED_MENTION,
  stalledPlan,
  stamp,
  trustedReviewer,
  type FullReview,
  type RereviewPlan,
  type SubPull,
} from "./discord.ts";
import { noticeBody, noticeOf, type Comment, type MarkValue } from "./mark.ts";
import { postDiscord } from "./webhook.ts";

const gh = github(env("GH_TOKEN"));
const repo = env("GITHUB_REPOSITORY");
const [owner] = repo.split("/");

interface ApiPull {
  number: number;
  title: string;
  html_url: string;
  draft: boolean;
  body: string | null;
  labels: { name: string }[];
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  requested_reviewers?: { login: string }[];
}

/** Whether it is an Epic pull request: the branch epic/<n> in this repository. */
const isEpic = (p: ApiPull) => p.head.repo?.full_name === repo && parentOfBranch(p.head.ref) !== undefined;

/** A message for a ::warning: one line, with %, CR and LF escaped. */
const escape = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const warn = (s: string) => console.log(`::warning title=Discord::${escape(s)}`);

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

/** Whom to ask again (#740, #1049; rereviewPlan), from what the Epic bot keeps in the body: nothing else is read. */
function rereviewOf(pull: ApiPull, reviews: ApiReview[], requested: string[], ids: Map<string, string>, mark: MarkValue): RereviewPlan {
  return rereviewPlan({
    reviews: fullReviews(reviews),
    trusted: (r) => trustedReviewer(r, requested, ids),
    content: parseContentKeys(pull.body),
    diffs: parseDiffState(pull.body),
    head: pull.head.sha,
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

/** The people asked for a review now (not the teams). */
const askedOf = (pull: ApiPull) => (pull.requested_reviewers ?? []).map((u) => u.login);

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
 * The words on the reviews: every open Epic pull request that waits for an approval (asksReview), out of draft and not
 * approved with what it holds now. In one message: who was not told yet (remindPlan fresh), who requested changes now
 * fixed (rereviewPlan), and whom to remind (remindPlan due). The comment with the mark comes first and the post only
 * then, so that a comment the bot cannot write tells no one (or every run would tell again); a post that fails puts the
 * comment back as it was (what the requests for changes stood against stays), or takes a new one away, so the next run
 * tries once more. With no one told yet and no one asked, nothing is written.
 */
async function cmdReview() {
  const hook = process.env.DISCORD_WEBHOOK_URL;
  if (!hook) return void console.log("Discord: no STAGING_DISCORD_WEBHOOK_URL, so no word of the reviews");
  for (const run of digitRuns(process.env.DISCORD_MENTIONS)) console.log(`::add-mask::${run}`);
  const { ids, invalid } = parseMentions(process.env.DISCORD_MENTIONS);
  const warnInvalid = invalidWarner(invalid);
  let open: ApiPull[];
  try {
    open = await gh.all<ApiPull>(`/repos/${repo}/pulls?state=open`);
  } catch (e) {
    return warn(`レビューを待つ PR を読めなかった：${e instanceof Error ? e.message : String(e)}`);
  }
  const targets = open.filter((p) => isEpic(p) && !p.draft && asksReview(p.labels.map((l) => l.name)) && !parseApprovedState(p.body));
  for (const pull of targets) {
    const number = pull.number;
    try {
      const mine = noticeOf(await gh.all<Comment>(`/repos/${repo}/issues/${number}/comments`));
      const requested = askedOf(pull);
      if (!mine && !requested.length) continue;
      const mark: MarkValue = mine?.mark ?? { rereviewed: [], toldAt: {}, cr: {} };
      const reviews = await gh.all<ApiReview>(`/repos/${repo}/pulls/${number}/reviews`);
      const now = Date.now();
      const p = remindPlan({ requested, reviews: timedReviews(reviews), head: pull.head.sha, toldAt: mark.toldAt, now });
      const again = rereviewOf(pull, reviews, requested, ids, mark);
      const againWho = [...new Set(again.due.map((r) => r.user))];
      const told = [...p.fresh, ...p.due, ...againWho];
      if (!mine && !told.length) continue;
      const before = noticeBody({ rereviewed: told.length ? mark.rereviewed : again.rereviewed, toldAt: mark.toldAt, cr: again.seen });
      const after = noticeBody({ rereviewed: again.rereviewed, toldAt: stamp(mark.toldAt, told, now), cr: again.cr });
      const body = told.length ? after : before;
      if (mine && body === mine.comment.body) continue;
      let id = mine?.comment.id;
      if (id === undefined) id = (await gh.rest<{ id: number }>("POST", `/repos/${repo}/issues/${number}/comments`, { body }))?.id;
      else await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body });
      if (!told.length) continue;

      warnInvalid();
      const message = discordMessage({
        number,
        title: pull.title,
        prUrl: pull.html_url,
        reviewers: p.fresh,
        ids,
        remind: p.due,
        ...(againWho.length ? { again: { reviewers: againWho, fixes: subPulls(again.fixes) } } : {}),
      });
      const failed = await postDiscord(hook, message);
      const named = (names: string[]) => names.map((r) => (ids.has(r.toLowerCase()) ? `@${r}` : r)).join(", ");
      if (!failed) {
        if (againWho.length) console.log(`Discord: asked again of #${number} (changed: ${again.fixes.join(", ") || "none read"}): ${named(againWho)} (@ is a mention)`);
        if (p.fresh.length) console.log(`Discord: told of #${number}: ${named(p.fresh)} (@ is a mention)`);
        if (p.due.length) console.log(`Discord: reminded of #${number}: ${named(p.due)} (@ is a mention)`);
        continue;
      }
      warn(`#${number} のレビューを Discord で頼めなかった（${failed}）。次の回に、もう一度送る`);
      if (mine) await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body: before });
      else if (id !== undefined) await gh.rest("DELETE", `/repos/${repo}/issues/comments/${id}`);
      console.log(`comment on #${number}: put back as it was`);
    } catch (e) {
      warn(`#${number} のレビューを Discord で頼めなかった：${e instanceof Error ? e.message : String(e)}`);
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
  let open: ApiPull[];
  try {
    open = await gh.all<ApiPull>(`/repos/${repo}/pulls?state=open`);
  } catch (e) {
    return warn(`Approve のあと止まった PR を読めなかった：${e instanceof Error ? e.message : String(e)}`);
  }
  const now = Date.now();
  const targets = open.filter((p) => isEpic(p) && stalledPlan({ approved: parseApprovedState(p.body), told: undefined, now }));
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

const cmd = process.argv[2];
try {
  if (cmd === "review") await cmdReview();
  else if (cmd === "stalled") await cmdStalled();
  else {
    console.error("usage: main.ts review | stalled");
    process.exit(2);
  }
} finally {
  // Also when a request failed (the rate limit, #963): what this command used and what is left, by token (#966).
  reportUsage(`discord ${cmd}`, [{ name: tokenName(), usage: gh.usage() }]);
}
