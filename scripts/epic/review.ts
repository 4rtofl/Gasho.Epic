// The automatic review of a `review:auto` Epic pull request (#215, #216), run by the `auto-review` job of
// .github/workflows/epic.yml after the Epic bot (main.ts) asked for it. It reads the parent, the sub-issues and the sub
// PRs' diffs, asks Claude about the four light criteria (review-plan.ts), and writes the answer as a review comment
// on the pull request. It changes no label and no status: the comment brings the Epic bot back (pull_request_review),
// and the bot reads the answer (lane.ts) and acts on it. With the automatic side on (EPIC_AUTO_REVIEW), an approval with
// follow-ups also opens those issues in Gasho.Epic with `triage`.
//
// Claude is called through Workload Identity Federation (the job's GitHub OIDC token, exchanged for an Anthropic access
// token), as Gasho.Plugins' UI/UX review does: no key is kept. When the variables for it are missing, or Claude fails,
// the review says so and the pull request goes to a person (`epic-acceptance` never passes by mistake).
//
//   node scripts/epic/review.ts <pr> <key>     review the Epic pull request <pr> about the sub PRs <key> (lane.ts reviewKey)
//   node scripts/epic/review.ts prompt <pr>    print what Claude would read; writes nothing, calls no Claude
//
// Environment: GH_TOKEN (the Gasho Epic App's token: pull requests and issues write), EPIC_AUTO_REVIEW, EPIC_REVIEW_MODEL,
// ANTHROPIC_FEDERATION_RULE_ID, ANTHROPIC_ORGANIZATION_ID, ANTHROPIC_SERVICE_ACCOUNT_ID, ANTHROPIC_WORKSPACE_ID, and the
// job's ACTIONS_ID_TOKEN_REQUEST_URL / ACTIONS_ID_TOKEN_REQUEST_TOKEN (permissions: id-token: write).

import Anthropic from "@anthropic-ai/sdk";
import { oidcFederationProvider } from "@anthropic-ai/sdk/lib/credentials/oidc-federation";
import { appendFileSync } from "node:fs";
import { env, github, type GitHub } from "../lib/github.ts";
import { autoReviewActive, laneOf, parseState, reviewKey, verdictOf, type PullReview } from "./lane.ts";
import { EPIC, OWNER, classify, parentOfBranch, type SubIssue } from "./plan.ts";
import { RESULT_SCHEMA, SYSTEM_PROMPT, buildUserMessage, followupIssue, reviewBody, skippedBody, validateResult, type ReviewInput, type ReviewMeta } from "./review-plan.ts";

const MODEL = process.env.EPIC_REVIEW_MODEL || "claude-opus-5-5";
const ACTIVE = autoReviewActive(process.env.EPIC_AUTO_REVIEW);
const REPO = `/repos/${OWNER}/${EPIC}`;
const AUDIENCE = "https://api.anthropic.com";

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
        }
      }
    }
  }
}`;

/** The parent, its sub-issues (with the body) and what closed them. */
async function parentAndSubs(parent: number): Promise<{ title: string; body: string; subs: (SubIssue & { body: string })[] }> {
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
    subIssues.push({ repo: s.repo, number: s.number, title: s.title, body: s.body, pr: v.kind === "done" ? v.pr : undefined, stateReason: s.stateReason });
    if (v.kind === "done" && !done.some((d) => d.repo === s.repo && d.number === v.pr)) done.push({ repo: s.repo, number: v.pr, commit: v.commit });
  }
  const pulls: ReviewInput["pulls"] = [];
  for (const d of done) {
    const meta = await app.rest<{ title: string; body: string | null }>("GET", `/repos/${OWNER}/${d.repo}/pulls/${d.number}`);
    const files = await app.all<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>(`/repos/${OWNER}/${d.repo}/pulls/${d.number}/files`);
    pulls.push({ repo: d.repo, number: d.number, title: meta.title, body: meta.body ?? "", files });
  }
  return { input: { parent: { number: parent, title: p.title, body: p.body }, subIssues, pulls }, key: reviewKey(done), parent };
}

/** A fresh GitHub OIDC token for every exchange: they live about five minutes, and Anthropic takes each one once. */
async function githubIdentityToken(): Promise<string> {
  const url = new URL(env("ACTIONS_ID_TOKEN_REQUEST_URL"));
  url.searchParams.set("audience", AUDIENCE);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${env("ACTIONS_ID_TOKEN_REQUEST_TOKEN")}` } });
  if (!res.ok) throw new Error(`GitHub OIDC token request failed: ${res.status} ${res.statusText}`);
  const body = (await res.json()) as { value?: unknown };
  if (typeof body.value !== "string" || !body.value) throw new Error("GitHub OIDC token response has no value");
  return body.value;
}

/** Why Claude cannot be called here, or undefined when everything for Workload Identity Federation is there. */
function missingCredentials(): string | undefined {
  const missing = ["ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_ORGANIZATION_ID"].filter((n) => !process.env[n]);
  if (missing.length) return `Claude を呼ぶための変数（${missing.join("・")}）が、このリポジトリに無い`;
  if (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) return "GitHub の OIDC トークンを取れない（job に `id-token: write` が無い）";
  return undefined;
}

async function askClaude(userMessage: string) {
  const client = new Anthropic({
    // With credentials given, the SDK reads no ANTHROPIC_API_KEY: a leftover key cannot take over.
    credentials: oidcFederationProvider({
      identityTokenProvider: githubIdentityToken,
      federationRuleId: env("ANTHROPIC_FEDERATION_RULE_ID"),
      organizationId: env("ANTHROPIC_ORGANIZATION_ID"),
      serviceAccountId: process.env.ANTHROPIC_SERVICE_ACCOUNT_ID || undefined,
      workspaceId: process.env.ANTHROPIC_WORKSPACE_ID || undefined,
      baseURL: "https://api.anthropic.com",
      fetch,
    }),
  });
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
    for (const f of result.followups) {
      const issue = await app.rest<{ number: number; title: string }>("POST", `${REPO}/issues`, followupIssue(f, number, parent));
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
