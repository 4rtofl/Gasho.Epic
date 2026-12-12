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
//                                                      failure is a ::warning, and the exit code stays 0
//
// Environment: GH_TOKEN, GITHUB_REPOSITORY (owner/name).

import { appendFileSync } from "node:fs";
import { env, github, isStatus } from "../lib/github.ts";
import { approvedHead, commentWrite, LABEL, parentOf, plan, stageUrl, STATUS, type Comment, type CommentState, type Parent, type PullRequest } from "./plan.ts";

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

async function cmdComment(number: number, next: CommentState) {
  try {
    const write = commentWrite(await gh.all<Comment>(`/repos/${repo}/issues/${number}/comments`), next);
    if (!write) return console.log(`comment on #${number}: nothing to write`);
    if (write.id === undefined) await gh.rest("POST", `/repos/${repo}/issues/${number}/comments`, { body: write.body });
    else await gh.rest("PATCH", `/repos/${repo}/issues/comments/${write.id}`, { body: write.body });
    console.log(`comment on #${number}: ${next.state} (${write.id === undefined ? "new" : `rewrote ${write.id}`})`);
  } catch (e) {
    // The stage is already up or down, and the status says so: the comment must not fail the run.
    const why = (e instanceof Error ? e.message : String(e)).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
    console.log(`::warning title=検証ステージ::#${number} のコメントを書けなかった：${why}`);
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
