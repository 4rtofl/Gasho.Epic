// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The automatic review of a `review:auto` Epic pull request (#215, #216), run by the `auto-review` job of
// .github/workflows/epic.yml after the Epic bot (main.ts) asked for it. It reads the parent, the sub-issues and the sub
// PRs' diffs (and those of the pull requests it carries along into the gitlink, #239, as the bot keeps them in the body),
// asks Claude about the four light criteria (review-plan.ts), and writes the answer as a review comment
// on the pull request. It changes no label and no status: the comment brings the Epic bot back (pull_request_review),
// and the bot reads the answer (lane.ts) and acts on it. With the automatic side on (EPIC_AUTO_REVIEW), an approval with
// follow-ups also opens those issues in Gasho.Epic, as patch Tasks without `ui-ux` (#618), mentioning the code owners
// (the `*` line of .github/CODEOWNERS on main), who relabel them or close them after reading them (#257).
//
// Claude is called through sigw (ANTHROPIC_BASE_URL), with a plain sigw key for this review joined to a named personal
// token (`sgk_….sgu_…`, the secret EPIC_REVIEW_SIGW_API_KEY): the runs that ask for a review are all started by bots,
// which sigw's OIDC exchange would refuse. When the key is missing, or Claude fails, the review
// says so and the pull request goes to a person (`epic-acceptance` never passes by mistake).
//
//   node scripts/epic/review.ts <pr> <key>     review the Epic pull request <pr> about the sub PRs <key> (content.ts reviewKey)
//   node scripts/epic/review.ts prompt <pr>    print what Claude would read; writes nothing, calls no Claude
//
// Environment: GH_TOKEN (the Gasho Epic App's token: pull requests and issues write), EPIC_AUTO_REVIEW, EPIC_REVIEW_MODEL,
// ANTHROPIC_API_KEY (the sigw key `sgk_….sgu_…`), ANTHROPIC_BASE_URL (sigw's Anthropic endpoint).

import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync } from "node:fs";
import { env, github, isStatus, type GitHub } from "../lib/github.ts";
import { carriedForReview, parseCarry } from "./carry.ts";
import { laneKeyOf, parseDiffState, reviewKey } from "./content.ts";
import { autoReviewActive, laneOf, parseState, verdictOf, type PullReview } from "./lane.ts";
import { EPIC, OWNER, classify, parentOfBranch, parseCodeowners, type SubIssue } from "./plan.ts";
import { RESULT_SCHEMA, SYSTEM_PROMPT, buildUserMessage, followupIssue, reviewBody, skippedBody, validateResult, type ReviewInput, type ReviewMeta } from "./review-plan.ts";

const MODEL = process.env.EPIC_REVIEW_MODEL || "claude-opus-5-5";
const ACTIVE = autoReviewActive(process.env.EPIC_AUTO_REVIEW);
const REPO = `/repos/${OWNER}/${EPIC}`;

const app: GitHub = github(env("GH_TOKEN"));

function runUrl(): string | undefined {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = process.env;
  return server && repo && id ? `${server}/${repo}/actions/runs/${id}` : undefined;
}

function summary(lines: string[]) {
  for (const l of lines) console.log(l);
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, lines.map((l) => `${l}\n`).join(""));
}

interface Pull {
  number: number;
  state: string;
  draft?: boolean;
  body: string | null;
  labels: { name: string }[];
  user: { login: string; type: string } | null;
  head: { sha: string; ref: string };
}

const SUB_ISSUES = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      title body
      subIssues(first: 100) {
        nodes {
          number title body state stateReason closedAt
          repository { name defaultBranchRef { name } }
          timelineItems(itemTypes: [CLOSED_EVENT], last: 1) {
            nodes { ... on ClosedEvent { closer {
              __typename
              ... on PullRequest { number merged mergedAt baseRefName mergeCommit { oid } }
            } } }
          }
          closedByPullRequestsReferences(first: 10, includeClosedPrs: false) { nodes { number state repository { name } } }
        }
      }
    }
  }
}`;

/** The parent, its sub-issues (with the body) and what closed them. */
async function parentAndSubs(parent: number): Promise<{ title: string; body: string; subs: (SubIssue & { body: string; openPull?: number })[] }> {
  const data = await app.graphql<any>(SUB_ISSUES, { owner: OWNER, name: EPIC, number: parent });
  const issue = data.repository.issue;
  const subs = (issue.subIssues.nodes as any[]).map((n) => {
    const c = n.timelineItems.nodes[0]?.closer;
    return {
      repo: n.repository.name,
      number: n.number,
      title: n.title,
      body: n.body ?? "",
      state: n.state,
      stateReason: n.stateReason,
      defaultBranch: n.repository.defaultBranchRef?.name ?? "main",
      closedAt: n.closedAt ?? undefined,
      // The open pull request that closes an open sub-issue (#897), for the sub-issue's line of what Claude reads
      openPull:
        n.state === "OPEN" ? ((n.closedByPullRequestsReferences?.nodes ?? []) as any[]).find((p) => p?.state === "OPEN" && p.repository?.name === n.repository.name)?.number : undefined,
      closer:
        c?.__typename === "PullRequest"
          ? { kind: "pull_request" as const, number: c.number, merged: c.merged, baseRefName: c.baseRefName, mergeCommit: c.mergeCommit?.oid, mergedAt: c.mergedAt ?? undefined }
          : undefined,
    };
  });
  return { title: issue.title, body: issue.body ?? "", subs };
}

/** What Claude reads, and the key of the sub PRs it is about. */
async function gather(pr: Pull): Promise<{ input: ReviewInput; key: string; parent: number }> {
  const parent = parentOfBranch(pr.head.ref);
  if (parent === undefined) throw new Error(`#${pr.number} is not on a branch of the bot: ${pr.head.ref}`);
  const p = await parentAndSubs(parent);
  const done: { repo: string; number: number; commit: string }[] = [];
  const subIssues: ReviewInput["subIssues"] = [];
  for (const s of p.subs) {
    const v = classify(s);
    subIssues.push({ repo: s.repo, number: s.number, title: s.title, body: s.body, pr: v.kind === "done" ? v.pr : s.openPull, stateReason: s.stateReason });
    if (v.kind === "done" && !done.some((d) => d.repo === s.repo && d.number === v.pr)) done.push({ repo: s.repo, number: v.pr, commit: v.commit });
  }
  // The pull requests it carries along (#239), as the Epic bot found them for this head: the same list as its route's.
  const carry = parseCarry(pr.body);
  const carried = carry && carry.head === pr.head.sha ? carry : undefined;
  // A parent that waits for an approval (#897): the sub PRs the Epic bot read for this head, open ones too, and the key of
  // their diffs, as the bot's lane key (content.ts laneKeyOf)
  const diffs = parseDiffState(pr.body);
  const own = diffs && diffs.head === pr.head.sha ? diffs.pulls : undefined;
  const all = [...(own ? own.map((p) => ({ repo: p.repo, number: p.number, commit: p.sha })) : done), ...carriedForReview(carried)];
  const pulls: ReviewInput["pulls"] = [];
  for (const d of all) {
    const meta = await app.rest<{ title: string; body: string | null }>("GET", `/repos/${OWNER}/${d.repo}/pulls/${d.number}`);
    const files = await app.all<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>(`/repos/${OWNER}/${d.repo}/pulls/${d.number}/files`);
    const c = carried?.pulls.find((x) => x.repo === d.repo && x.number === d.number);
    pulls.push({ repo: d.repo, number: d.number, title: meta.title, body: meta.body ?? "", files, ...(c ? { carried: { parent: c.parent } } : {}) });
  }
  const key = own ? laneKeyOf(own, carriedForReview(carried)) : reviewKey(all);
  return { input: { parent: { number: parent, title: p.title, body: p.body }, subIssues, pulls }, key, parent };
}

/** Why Claude cannot be called here, or undefined when the sigw key and its endpoint are there. */
function missingCredentials(): string | undefined {
  const missing = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"].filter((n) => !process.env[n]);
  if (missing.length) return `Claude を呼ぶための sigw の鍵（secret \`EPIC_REVIEW_SIGW_API_KEY\`）か、その送り先（${missing.join("・")}）が無い`;
  return undefined;
}

async function askClaude(userMessage: string) {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), baseURL: env("ANTHROPIC_BASE_URL") });
  const message = await client.beta.messages
    .stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      // A light review: medium effort.
      output_config: { effort: "medium", format: { type: "json_schema", schema: RESULT_SCHEMA as any } },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }],
    })
    .finalMessage();
  const u = message.usage;
  summary(["### Claude", "", `- モデル：${message.model}（stop_reason：${message.stop_reason}）`, `- トークン：入力 ${u.input_tokens}・出力 ${u.output_tokens}`, ""]);
  if (message.stop_reason === "refusal") throw new Error(`Claude がレビューを断った（${message.stop_details?.category ?? "理由不明"}）`);
  if (message.stop_reason !== "end_turn") throw new Error(`Claude が ${message.stop_reason} で止まった`);
  const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Claude の答えが JSON でない");
  }
  return { result: validateResult(parsed), model: message.model };
}

async function postReview(pr: Pull, body: string) {
  await app.rest("POST", `${REPO}/pulls/${pr.number}/reviews`, { commit_id: pr.head.sha, event: "COMMENT", body });
}

const reviewsOf = async (number: number): Promise<PullReview[]> =>
  (await app.all<{ id: number; user: { login: string; type: string } | null; body: string | null; submitted_at?: string; html_url?: string }>(`${REPO}/pulls/${number}/reviews`)).map((r) => ({
    id: r.id,
    user: r.user?.login ?? "",
    userType: r.user?.type ?? "",
    body: r.body ?? "",
    submittedAt: r.submitted_at ?? "",
    url: r.html_url,
  }));

async function review(number: number, wantKey: string) {
  const pr = await app.rest<Pull>("GET", `${REPO}/pulls/${number}`);
  const labels = pr.labels.map((l) => l.name);
  if (pr.state !== "open" || pr.draft) return console.log(`#${number} is not open out of draft; nothing to do`);
  if (laneOf(labels) !== "auto") return console.log(`#${number} is not review:auto any more; nothing to do`);
  const { input, key, parent } = await gather(pr);
  if (key !== wantKey) return console.log(`#${number}: the sub PRs changed since the bot asked (${wantKey} → ${key}); the next run asks again`);
  // Another run may have answered already (runs queue up per pull request). An answer from before a person put
  // review:auto back on does not count (lane.ts decideLane).
  const state = parseState(pr.body);
  const bot = pr.user?.login ?? "";
  const done = verdictOf(await reviewsOf(number), bot, key);
  if (done && (!state?.personAt || Date.parse(done.at) > Date.parse(state.personAt))) return console.log(`#${number} has an answer for ${key} already: ${done.kind}`);

  const meta: ReviewMeta = { key, head: pr.head.sha, active: ACTIVE, model: MODEL, runUrl: runUrl() };
  const missing = missingCredentials();
  if (missing) {
    console.log(`::warning::自動レビューを飛ばした：${missing}`);
    await postReview(pr, skippedBody(`${missing}ので、自動レビューを飛ばしました。`, meta));
    return;
  }
  const { text, omitted } = buildUserMessage(input);
  let answer: Awaited<ReturnType<typeof askClaude>>;
  try {
    answer = await askClaude(text);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.log(`::warning::自動レビューに失敗した：${why}`);
    await postReview(pr, skippedBody(`Claude を呼べなかったか、答えを読めませんでした（${why.slice(0, 300)}）。`, meta));
    return;
  }
  const { result, model } = answer;
  const opened: { number: number; title: string }[] = [];
  if (result.verdict === "approve_with_followups" && ACTIVE) {
    const owners = parseCodeowners((await app.text(`${REPO}/contents/.github/CODEOWNERS?ref=main`)) ?? "");
    for (const f of result.followups) {
      const draft = followupIssue(f, number, parent, owners);
      let issue: { number: number; title: string };
      try {
        issue = await app.rest("POST", `${REPO}/issues`, draft);
      } catch (e) {
        // The App may not set the issue type (#618): open it with the labels alone
        if (!isStatus(e, 403, 422)) throw e;
        console.log(`::warning::could not open the follow-up with the issue type: ${e instanceof Error ? e.message : e}`);
        const { type: _, ...rest } = draft;
        issue = await app.rest("POST", `${REPO}/issues`, rest);
      }
      opened.push({ number: issue.number, title: issue.title });
      console.log(`opened #${issue.number}: ${issue.title}`);
    }
  }
  await postReview(pr, reviewBody(result, { ...meta, model, omitted, opened }));
  summary([`### 自動レビュー`, "", `#${number}：${result.verdict}${ACTIVE ? "" : "（試しに並べて走らせている）"}`]);
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "prompt") {
    const pr = await app.rest<Pull>("GET", `${REPO}/pulls/${Number(arg)}`);
    const { input, key } = await gather(pr);
    const { text, omitted } = buildUserMessage(input);
    console.log(`key ${key}; ${text.length} characters; left out: ${omitted.length}\n\n${text}`);
    return;
  }
  const number = Number(cmd);
  if (!Number.isInteger(number) || number < 1 || !arg) throw new Error("usage: node scripts/epic/review.ts <pr> <key> | prompt <pr>");
  await review(number, arg);
}

await main();
