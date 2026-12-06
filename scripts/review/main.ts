// The patch review bot (#6, work 7), run by .github/workflows/patch-review.yml, which each repository calls from its
// own pull requests.
//
//   node scripts/review/main.ts review        review the pull request REVIEW_PR of GITHUB_REPOSITORY, and merge it on a pass
//   node scripts/review/main.ts prompt R N    print what Claude would read for pull request N of R (owner/name);
//                                             writes nothing, calls no Claude
//
// Environment: GH_TOKEN (the Gasho Triage App's installation token for the repository; for prompt, any token that
// reads it), GITHUB_REPOSITORY and REVIEW_PR (not for prompt), ANTHROPIC_API_KEY and ANTHROPIC_BASE_URL (sigw),
// optionally PATCH_REVIEW_MODEL and MERGE_METHOD (squash, merge or rebase). GITHUB_SERVER_URL and GITHUB_RUN_ID, when
// set, put a link to the run in the bot's comments; GITHUB_STEP_SUMMARY gets what was decided and the run's cost.

import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync } from "node:fs";
import { env, github, type GitHub } from "../lib/github.ts";
import { estimateCost } from "../triage/plan.ts";
import {
  CONTENT_LIMIT,
  MARKER,
  RESULT_SCHEMA,
  SYSTEM_PROMPT,
  buildUserMessage,
  clip,
  eligibility,
  renderIneligible,
  renderReview,
  renderUnavailable,
  validateReview,
  type ChangedFile,
  type ClosingIssue,
  type Eligibility,
  type FileText,
  type PullRequest,
} from "./plan.ts";

const MODEL = process.env.PATCH_REVIEW_MODEL || "claude-opus-5-5";
const MAX_TOKENS = 32000;
/** The Gasho Triage App (#11): its comments and the auto-merge it turned on are the bot's. */
const APP_SLUG = "gasho-triage";
/** Closing issues read at most; a pull request that closes more is not a minor fix. */
const MAX_CLOSING = 25;
const MERGE_METHODS = { squash: "SQUASH", merge: "MERGE", rebase: "REBASE" } as const;

let client: GitHub | undefined;
const api = () => (client ??= github(env("GH_TOKEN")));
const gh = <T>(method: string, path: string, body?: unknown) => api().rest<T>(method, path, body);

/** REST gives a bot's login as name[bot], GraphQL as name. */
const isBot = (login: string | undefined) => login?.replace(/\[bot\]$/, "") === APP_SLUG;

function runUrl(): string | undefined {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = process.env;
  return server && repo && id ? `${server}/${repo}/actions/runs/${id}` : undefined;
}

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

interface Loaded {
  pr: PullRequest;
  closing: ClosingIssue[];
  closingTotal: number;
  /** Login of whoever turned auto-merge on, if it is on. */
  autoMergeBy?: string;
}

async function load(repo: string, number: number): Promise<Loaded> {
  const [owner, name] = repo.split("/");
  const data = await api().graphql<any>(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        nameWithOwner
        defaultBranchRef { name }
        pullRequest(number: $number) {
          id number title body state isDraft baseRefName headRefOid
          headRepository { nameWithOwner }
          autoMergeRequest { enabledBy { login } }
          closingIssuesReferences(first: ${MAX_CLOSING}) {
            totalCount
            nodes { number title body repository { nameWithOwner } labels(first: 50) { nodes { name } } }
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
      title: p.title,
      body: p.body ?? "",
      state: String(p.state).toLowerCase(),
      draft: p.isDraft,
      headRepo: p.headRepository?.nameWithOwner ?? null,
      baseRepo: r.nameWithOwner,
      baseRef: p.baseRefName,
      defaultBranch: r.defaultBranchRef?.name ?? "main",
      headSha: p.headRefOid,
      nodeId: p.id,
      autoMerge: p.autoMergeRequest != null,
    },
    closing: p.closingIssuesReferences.nodes.map((i: any) => ({
      repo: i.repository.nameWithOwner,
      number: i.number,
      title: i.title,
      body: i.body ?? "",
      labels: i.labels.nodes.map((l: any) => l.name),
    })),
    closingTotal: p.closingIssuesReferences.totalCount,
    autoMergeBy: p.autoMergeRequest?.enabledBy?.login,
  };
}

/** How many status checks the rulesets require on the branch. */
async function requiredChecks(repo: string, branch: string): Promise<number> {
  const rules = await api().all<{ type: string; parameters?: { required_status_checks?: unknown[] } }>(`/repos/${repo}/rules/branches/${encodeURIComponent(branch)}`);
  return rules.filter((r) => r.type === "required_status_checks").reduce((n, r) => n + (r.parameters?.required_status_checks?.length ?? 0), 0);
}

async function changedFiles(repo: string, number: number): Promise<ChangedFile[]> {
  const files = await api().all<any>(`/repos/${repo}/pulls/${number}/files`);
  return files.map((f) => ({
    path: f.filename,
    ...(f.previous_filename ? { previousPath: f.previous_filename } : {}),
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    ...(typeof f.patch === "string" ? { patch: f.patch } : {}),
  }));
}

/** The changed files after the change, read at the reviewed commit, until the diffs and these fill the limit. */
async function fileTexts(repo: string, sha: string, files: ChangedFile[]): Promise<FileText[]> {
  let left = CONTENT_LIMIT - files.reduce((n, f) => n + (f.patch?.length ?? 0), 0);
  const out: FileText[] = [];
  for (const f of files) {
    if (f.status === "removed") continue;
    if (left <= 0) {
      out.push({ path: f.path, note: "長いので読ませていない" });
      continue;
    }
    const path = f.path.split("/").map(encodeURIComponent).join("/");
    const text = await api().text(`/repos/${repo}/contents/${path}?ref=${sha}`);
    if (text === undefined) out.push({ path: f.path, note: "読めなかった" });
    else if (text.includes("\u0000")) out.push({ path: f.path, note: "バイナリ" });
    else {
      out.push({ path: f.path, text });
      left -= text.length;
    }
  }
  return out;
}

async function askClaude(userMessage: string) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
  const client = new Anthropic({ apiKey, baseURL: env("ANTHROPIC_BASE_URL") });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    system: SYSTEM_PROMPT,
    output_config: { format: { type: "json_schema", schema: RESULT_SCHEMA } },
    messages: [{ role: "user", content: userMessage }],
  });
  const message = await stream.finalMessage();
  const u = message.usage;
  const cost = estimateCost(u);
  summary(
    [
      "### Claude",
      "",
      `- モデル：${message.model}（stop_reason：${message.stop_reason}）`,
      `- トークン：入力 ${u.input_tokens}・出力 ${u.output_tokens}・キャッシュの書き込み ${u.cache_creation_input_tokens ?? 0}・読み込み ${u.cache_read_input_tokens ?? 0}`,
      `- 費用の見積もり：$${cost.toFixed(4)}（Claude Opus 5.5 の単価で）`,
      "",
    ].join("\n"),
  );
  if (message.stop_reason === "refusal") throw new Error(`Claude declined (${message.stop_details?.category ?? "no category"})`);
  if (message.stop_reason !== "end_turn") throw new Error(`Claude stopped with ${message.stop_reason}`);
  const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Claude's answer is not JSON: ${text.slice(0, 500)}`);
  }
  return { review: validateReview(parsed), model: message.model, cost };
}

/** The bot's comment on the pull request, edited in place so that only the latest verdict shows. */
async function upsertComment(repo: string, number: number, body: string, onlyIfExists = false) {
  const comments = await api().all<{ id: number; body: string | null; user: { login: string } | null }>(`/repos/${repo}/issues/${number}/comments`);
  const mine = comments.filter((c) => isBot(c.user?.login) && c.body?.startsWith(MARKER)).at(-1);
  if (mine) await gh("PATCH", `/repos/${repo}/issues/comments/${mine.id}`, { body });
  else if (!onlyIfExists) await gh("POST", `/repos/${repo}/issues/${number}/comments`, { body });
}

async function disableAutoMerge(pr: PullRequest) {
  await api().graphql(`mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }`, { id: pr.nodeId });
  console.log(`turned off the auto-merge the bot had turned on for #${pr.number}`);
}

/**
 * Merges the reviewed commit once the required checks pass: GitHub's auto-merge, pinned to that commit. When the
 * pull request can already be merged, GitHub refuses auto-merge, and the bot merges it now, still only that commit.
 */
async function merge(repo: string, pr: PullRequest): Promise<string> {
  const key = (process.env.MERGE_METHOD || "squash") as keyof typeof MERGE_METHODS;
  const method = MERGE_METHODS[key];
  if (!method) throw new Error(`unknown MERGE_METHOD ${key}; use squash, merge or rebase`);
  try {
    await api().graphql(
      `mutation($id: ID!, $method: PullRequestMergeMethod!, $oid: GitObjectID!) {
        enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $oid }) { clientMutationId }
      }`,
      { id: pr.nodeId, method, oid: pr.headSha },
    );
    return "自動マージを有効にした（必須のチェックが通ったらマージされる）";
  } catch (e) {
    if (!/\b(clean|unstable|has_hooks) status\b/i.test(String(e))) throw e;
  }
  await gh("PUT", `/repos/${repo}/pulls/${pr.number}/merge`, { merge_method: key, sha: pr.headSha });
  return "必須のチェックがもう通っていたので、すぐにマージした";
}

async function review() {
  const repo = env("GITHUB_REPOSITORY");
  const number = Number(env("REVIEW_PR"));
  if (!Number.isInteger(number) || number <= 0) throw new Error(`REVIEW_PR is not a pull request number: ${process.env.REVIEW_PR}`);
  const { pr, closing, closingTotal, autoMergeBy } = await load(repo, number);

  // A push or an edited body undoes the earlier pass: auto-merge must not merge what nobody reviewed. Auto-merge that a
  // person turned on is theirs, and stays.
  if (pr.autoMerge && isBot(autoMergeBy)) await disableAutoMerge(pr);

  const files = await changedFiles(repo, number);
  const verdict: Eligibility =
    closingTotal > closing.length
      ? { ok: false, why: `閉じる Issue が ${MAX_CLOSING} より多い` }
      : eligibility(pr, closing, files, await requiredChecks(repo, pr.baseRef));
  if (!verdict.ok) {
    summary(`対象外：${verdict.why}`);
    // Only where the bot spoke before, so that its earlier pass does not stand; other pull requests hear nothing.
    await upsertComment(repo, number, renderIneligible(verdict.why, pr.headSha), true);
    return;
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    // sigw takes only Org members as who ran the workflow: a bot's push (Chusai's, for one) gets no key.
    const why = "sigw から Claude の鍵を受け取れませんでした（push したのが Org のメンバーでない bot のときなど。sigw の手順のログを見てください）";
    summary(why);
    await upsertComment(repo, number, renderUnavailable(why, pr.headSha, runUrl()));
    return;
  }

  let reviewed: Awaited<ReturnType<typeof askClaude>>;
  try {
    const { diffs, texts } = clip(files, await fileTexts(repo, pr.headSha, files));
    const userMessage = buildUserMessage(pr, closing, diffs, texts);
    console.log(`asking ${MODEL} about ${repo}#${number} at ${pr.headSha}: ${files.length} files, ${userMessage.length} characters`);
    reviewed = await askClaude(userMessage);
  } catch (e) {
    await upsertComment(repo, number, renderUnavailable("bot が途中で失敗しました", pr.headSha, runUrl())).catch((c) => console.error(`could not comment: ${c}`));
    throw e;
  }
  const { review: result, model, cost } = reviewed;
  summary(`判定：${result.verdict}（${pr.headSha}）\n\n${result.summary}`);

  const now = await load(repo, number);
  if (now.pr.headSha !== pr.headSha) {
    summary(`レビューの間に新しいコミット（${now.pr.headSha}）が来たので、この判定は使わない。新しいコミットは、次の実行がレビューする`);
    return;
  }
  const info = { sha: pr.headSha, model, runUrl: runUrl(), cost };
  await upsertComment(repo, number, renderReview(result, info));
  if (result.verdict !== "pass") return;
  try {
    summary(await merge(repo, pr));
  } catch (e) {
    // The review stands; only the merge did not start. Say so in the same comment, and fail the run.
    await upsertComment(repo, number, renderReview(result, { ...info, mergeFailed: true })).catch((c) => console.error(`could not comment: ${c}`));
    throw e;
  }
}

const mode = process.argv[2];
if (mode === "prompt") {
  const [repo, n] = [process.argv[3], Number(process.argv[4])];
  if (!repo?.includes("/") || !Number.isInteger(n)) throw new Error("usage: prompt owner/name number");
  const { pr, closing } = await load(repo, n);
  const files = await changedFiles(repo, n);
  console.error(`eligibility: ${JSON.stringify(eligibility(pr, closing, files, await requiredChecks(repo, pr.baseRef)))}`);
  const { diffs, texts } = clip(files, await fileTexts(repo, pr.headSha, files));
  const userMessage = buildUserMessage(pr, closing, diffs, texts);
  console.log(`${SYSTEM_PROMPT}\n\n----- user -----\n\n${userMessage}`);
  console.error(`system: ${SYSTEM_PROMPT.length} characters, user: ${userMessage.length} characters`);
} else if (mode === "review") {
  await review();
} else {
  throw new Error(`unknown mode ${mode}; use review or prompt`);
}
