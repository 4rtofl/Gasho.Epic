// The GitHub side of the staging stage (#614, #623): what .github/workflows/staging-build.yml and staging.yml ask.
// What to do is in plan.ts; the R2 and the front desk are called by the workflow (curl and the AWS CLI).
//
//   node scripts/staging/main.ts plan <pr> [--label]   GITHUB_OUTPUT: action, pr, sha, reason. --label puts `staging` on
//                                                      when the bot makes it a target (staging.yml only: write access)
//   node scripts/staging/main.ts approved              GITHUB_OUTPUT: prs, the open `staging` pull requests whose head
//                                                      two people approved (#611), as a JSON array of numbers
//   node scripts/staging/main.ts status <sha> <state> <description> [<url>]
//                                                      the commit status `staging` on <sha>
//   node scripts/staging/main.ts comment <pr> up <sha> <stage origin>
//   node scripts/staging/main.ts comment <pr> down <reason>
//                                                      the bot's one comment on the pull request (#664): the link, or
//                                                      why the stage is gone (only over a comment with the link). A
//                                                      failure is a ::warning, and the exit code stays 0. Going up, a
//                                                      `review:two-approvals` pull request also tells Discord (#706,
//                                                      discord.ts): DISCORD_WEBHOOK_URL, DISCORD_MENTIONS
//
// Environment: GH_TOKEN, GITHUB_REPOSITORY (owner/name).

import { appendFileSync } from "node:fs";
import { env, github, isStatus } from "../lib/github.ts";
import { digitRuns, discordMessage, discordPlan, parseMentions, reviewersToTell, type DiscordMessage } from "./discord.ts";
import { approvedHead, botComment, commentBody, commentWrite, LABEL, parentOf, plan, stageUrl, STATUS, type Comment, type CommentState, type Parent, type PullRequest } from "./plan.ts";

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

/** The parent's labels and the repositories of its sub-issues (any owner's: only the name counts). */
async function parentOfPull(pr: PullRequest): Promise<Parent | undefined> {
  const n = parentOf(pr);
  if (n === undefined) return undefined;
  try {
    const issue = await gh.rest<{ labels: { name: string }[] }>("GET", `/repos/${repo}/issues/${n}`);
    const subs = await gh.all<{ repository_url: string }>(`/repos/${repo}/issues/${n}/sub_issues`);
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
  const prs = open.map(toPull).filter((p) => p.labels.includes(LABEL.name) && parentOf(p) !== undefined && approvedHead(p)).map((p) => p.number);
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

/**
 * Going down, or up with no Discord in it. Going up, a pull request Discord should hear of (discordPlan) gets the
 * message made first, then the comment with the mark, and only then the post: a comment the bot cannot write tells no
 * one (or every new commit would tell again). A post that fails takes the mark off again, so the next time up tries once
 * more.
 */
async function cmdComment(number: number, next: CommentState) {
  try {
    const comments = await gh.all<Comment>(`/repos/${repo}/issues/${number}/comments`);
    if (next.state === "down") return void (await writeComment(number, comments, next));
    const pull = await gh.rest<ApiPullFull>("GET", `/repos/${repo}/pulls/${number}`);
    const { due, told } = discordPlan(comments, pull.labels.map((l) => l.name));
    const hook = process.env.DISCORD_WEBHOOK_URL;
    if (due && !hook) console.log(`::notice title=検証ステージ::STAGING_DISCORD_WEBHOOK_URL がまだ無いので、#${number} を Discord に知らせなかった（README の「検証ステージ」）`);
    if (!due || !hook) return void (await writeComment(number, comments, { ...next, discord: told }));

    const reviews = await gh.all<{ user: { login: string } | null; state: string; commit_id: string }>(`/repos/${repo}/pulls/${number}/reviews`);
    const reviewers = reviewersToTell(
      (pull.requested_reviewers ?? []).map((u) => u.login),
      reviews.map((r) => ({ user: r.user?.login ?? "", state: r.state, commit: r.commit_id })),
      pull.head.sha,
    );
    for (const run of digitRuns(process.env.DISCORD_MENTIONS)) console.log(`::add-mask::${run}`);
    const { ids, invalid } = parseMentions(process.env.DISCORD_MENTIONS);
    if (invalid.length) warn(`STAGING_DISCORD_MENTIONS の ${invalid.length} つの組を読めなかった（${invalid.join("・")} 番目。名前=数字の ID で書く）。その人は名前で書く`);
    const message = discordMessage({ number, title: pull.title, prUrl: pull.html_url, stageUrl: next.url, reviewers, ids });

    const id = await writeComment(number, comments, { ...next, discord: true });
    const failed = await postDiscord(hook, message);
    const named = reviewers.map((r) => (ids.has(r.toLowerCase()) ? `@${r}` : r));
    if (!failed) return console.log(`Discord: told of #${number}${named.length ? `: ${named.join(", ")} (@ is a mention)` : ", with no one to mention"}`);
    warn(`#${number} を Discord に知らせられなかった（${failed}）。次に上がったときに、もう一度送る`);
    if (id !== undefined) {
      await gh.rest("PATCH", `/repos/${repo}/issues/comments/${id}`, { body: commentBody({ ...next, discord: false }) });
      console.log(`comment on #${number}: took the Discord mark off`);
    }
  } catch (e) {
    // The stage is already up or down, and the status says so: the comment must not fail the run.
    warn(`#${number} のコメントを書けなかった：${e instanceof Error ? e.message : String(e)}`);
  }
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "plan" && /^\d+$/.test(args[0] ?? "")) await cmdPlan(Number(args[0]), args.includes("--label"));
else if (cmd === "approved") await cmdApproved();
else if (cmd === "status" && args.length >= 3) await cmdStatus(args[0], args[1], args[2], args[3]);
else if (cmd === "comment" && /^\d+$/.test(args[0] ?? "") && args[1] === "up" && args.length === 4) {
  await cmdComment(Number(args[0]), { state: "up", sha: args[2], url: stageUrl(args[3], Number(args[0])) });
} else if (cmd === "comment" && /^\d+$/.test(args[0] ?? "") && args[1] === "down" && args.length === 3) {
  await cmdComment(Number(args[0]), { state: "down", reason: args[2] });
} else {
  console.error("usage: main.ts plan <pr> [--label] | approved | status <sha> <state> <description> [<url>] | comment <pr> up <sha> <stage origin> | comment <pr> down <reason>");
  process.exit(2);
}
console.log(`GitHub API: ${gh.usage().calls} requests`);
