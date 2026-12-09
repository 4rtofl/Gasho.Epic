// The triage bot (4rtofl/Gasho.Epic#12), run by .github/workflows/triage.yml.
//
//   node scripts/triage/main.ts triage   the `triage` label went on an issue: ask Claude, open the sub-issues
//   node scripts/triage/main.ts sync     a person put a bump:* label on an issue: put the same on its open sub-issues
//   node scripts/triage/main.ts prompt N print what Claude would read for issue N; writes nothing, calls no Claude
//
// Environment: GH_TOKEN (the Gasho Triage App's installation token; any token that reads the repositories for
// prompt), GITHUB_EVENT_PATH (not for prompt), and for triage
// ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL (sigw) and optionally TRIAGE_MODEL. GITHUB_SERVER_URL, GITHUB_REPOSITORY and
// GITHUB_RUN_ID, when set, put a link to the run in the bot's comments; GITHUB_STEP_SUMMARY gets the run's cost.

import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync, readFileSync } from "node:fs";
import {
  BUMPS,
  BUMP_ORDER,
  EPIC,
  MARKER,
  OWNER,
  REPO_NAMES,
  TRIAGE_LABEL,
  bumpLabelChange,
  buildPlan,
  estimateCost,
  humanBump,
  isTrusted,
  parentLabels,
  renderComment,
  renderErrorComment,
  renderVerdictComment,
  renderWaitingComment,
  validateResult,
  type Bump,
  type ExistingSubIssue,
  type LabelEvent,
} from "./plan.ts";
import { GitHubError, env, github, type GitHub } from "../lib/github.ts";
import { BETA, parseJudgeMarker, verdictOf, type Verdict } from "../beta/plan.ts";
import { RESULT_SCHEMA, SYSTEM_PROMPT, buildUserMessage, type CommentInput, type RepoDocs } from "./prompt.ts";

const MODEL = process.env.TRIAGE_MODEL || "claude-opus-5-5";
const MAX_TOKENS = 32000;
/** The files read from each repository for Claude, in order; docs/development.md only where none of the others is. */
const DOC_FILES = ["README.md", "CLAUDE.md", "AGENTS.md"];
const DOC_FALLBACK = "docs/development.md";
/** Characters of documents per repository: about 60k tokens for all seven at most. */
const DOC_LIMIT = 24000;

let client: GitHub | undefined;
const api = () => (client ??= github(env("GH_TOKEN")));
const gh = <T>(method: string, path: string, body?: unknown) => api().rest<T>(method, path, body);
const ghAll = <T>(path: string) => api().all<T>(path);
const ghText = (path: string) => api().text(path);

interface Label {
  name: string;
}
interface Issue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: string;
  user: { login: string; type: string } | null;
  labels: Label[];
  type?: { name: string } | null;
  repository_url: string;
  pull_request?: unknown;
}
interface Comment {
  body: string | null;
  user: { login: string; type: string } | null;
}

const names = (labels: Label[]) => labels.map((l) => l.name);
const repoOf = (issue: Issue) => issue.repository_url.split("/").at(-1)!;
const issuePath = (repo: string, n: number) => `/repos/${OWNER}/${repo}/issues/${n}`;

function runUrl(): string | undefined {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = process.env;
  return server && repo && id ? `${server}/${repo}/actions/runs/${id}` : undefined;
}

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

const trustCache = new Map<string, boolean>();
/** Whether the account has write, maintain, admin or triage access to Gasho.Epic. */
async function trusted(login: string): Promise<boolean> {
  if (!trustCache.has(login)) {
    let ok = false;
    try {
      ok = isTrusted(await gh("GET", `/repos/${OWNER}/${EPIC}/collaborators/${encodeURIComponent(login)}/permission`));
    } catch (e) {
      if (!(e instanceof GitHubError && e.status === 404)) throw e;
    }
    trustCache.set(login, ok);
  }
  return trustCache.get(login)!;
}

async function comment(number: number, body: string) {
  await gh("POST", `${issuePath(EPIC, number)}/comments`, { body });
}

const labelsMade = new Set<string>();
/**
 * Makes the bump:* label in the repository if it lacks it, with the same color and description as in Gasho.Epic; or,
 * given `beta`, the `beta` label (#264).
 */
async function ensureLabel(repo: string, bump: Bump | "beta") {
  const key = `${repo}:${bump}`;
  if (labelsMade.has(key)) return;
  const { label, color, description } = bump === "beta" ? BETA : BUMPS[bump];
  try {
    await gh("GET", `/repos/${OWNER}/${repo}/labels/${encodeURIComponent(label)}`);
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 404)) throw e;
    await gh("POST", `/repos/${OWNER}/${repo}/labels`, { name: label, color, description });
    console.log(`made the label ${label} in ${repo}`);
  }
  labelsMade.add(key);
}

/** Leaves `bump` the only bump:* label on the issue. */
async function setBump(repo: string, issue: Issue, bump: Bump) {
  const change = bumpLabelChange(names(issue.labels), bump);
  for (const l of change.remove) await gh("DELETE", `${issuePath(repo, issue.number)}/labels/${encodeURIComponent(l)}`);
  if (change.add) {
    await ensureLabel(repo, bump);
    await gh("POST", `${issuePath(repo, issue.number)}/labels`, { labels: [change.add] });
  }
  if (change.remove.length > 0 || change.add) console.log(`${repo}#${issue.number}: ${BUMPS[bump].label}`);
}

async function subIssues(number: number): Promise<Issue[]> {
  return ghAll<Issue>(`${issuePath(EPIC, number)}/sub_issues`);
}

/** What Claude reads about each repository: its top-level listing and its README and the like, cut at DOC_LIMIT. */
async function readDocs(): Promise<RepoDocs[]> {
  return Promise.all(
    REPO_NAMES.map(async (repo): Promise<RepoDocs> => {
      let listing: string[] = [];
      try {
        const items = await gh<{ name: string; type: string }[]>("GET", `/repos/${OWNER}/${repo}/contents/`);
        listing = items.map((i) => (i.type === "dir" ? `${i.name}/` : i.name));
      } catch (e) {
        if (!(e instanceof GitHubError && e.status === 404)) throw e; // an empty repository has no contents
      }
      const files: RepoDocs["files"] = [];
      let left = DOC_LIMIT;
      for (const path of DOC_FILES) {
        if (left <= 0) break;
        const text = await ghText(`/repos/${OWNER}/${repo}/contents/${path}`);
        if (text === undefined) continue;
        files.push({ path, text: text.slice(0, left), truncated: text.length > left });
        left -= text.length;
      }
      if (files.length === 0) {
        const text = await ghText(`/repos/${OWNER}/${repo}/contents/${DOC_FALLBACK}`);
        if (text !== undefined) files.push({ path: DOC_FALLBACK, text: text.slice(0, left), truncated: text.length > left });
      }
      return { repo, listing, files };
    }),
  );
}

async function askClaude(userMessage: string) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  // In Actions the key comes from sigw's step, which is allowed to fail; its log says why.
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set: sigw did not give a key (see the sigw step's log)");
  const client = new Anthropic({ apiKey, baseURL: env("ANTHROPIC_BASE_URL") });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM_PROMPT,
    output_config: { format: { type: "json_schema", schema: RESULT_SCHEMA } },
    messages: [{ role: "user", content: userMessage }],
  });
  const message = await stream.finalMessage();
  const u = message.usage;
  summary(
    [
      "### Claude",
      "",
      `- モデル：${message.model}（stop_reason：${message.stop_reason}）`,
      `- トークン：入力 ${u.input_tokens}・出力 ${u.output_tokens}・キャッシュの書き込み ${u.cache_creation_input_tokens ?? 0}・読み込み ${u.cache_read_input_tokens ?? 0}`,
      `- 費用の見積もり：$${estimateCost(u).toFixed(4)}（Claude Opus 5.5 の単価で）`,
      "",
    ].join("\n"),
  );
  if (message.stop_reason === "refusal") {
    throw new Error(`Claude declined (${message.stop_details?.category ?? "no category"})`);
  }
  if (message.stop_reason !== "end_turn") throw new Error(`Claude stopped with ${message.stop_reason}`);
  const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Claude's answer is not JSON: ${text.slice(0, 500)}`);
  }
  return { result: validateResult(parsed), model: message.model };
}

/** Everything Claude reads about the issue, and what the bot needs to know about it besides. */
async function gather(issue: Issue, judge?: { verdict: Verdict; original: number }) {
  const number = issue.number;
  const author = issue.user?.login ?? "ghost";
  const all = await ghAll<Comment>(`${issuePath(EPIC, number)}/comments`);
  const comments: CommentInput[] = [];
  for (const c of all) {
    const login = c.user?.login ?? "ghost";
    const bot = c.user?.type === "Bot" && (c.body ?? "").includes(MARKER);
    // The person who started this vouches for the issue, not for every passer-by: read the author and maintainers.
    if (bot || login === author || (c.user?.type !== "Bot" && (await trusted(login)))) {
      comments.push({ author: login, body: (c.body ?? "").replace(MARKER, "").trim(), bot });
    }
  }
  const subs = await subIssues(number);
  const existing: ExistingSubIssue[] = subs.map((s) => ({ repo: repoOf(s), number: s.number, title: s.title, state: s.state }));
  const labels = names(issue.labels);
  const events = await ghAll<LabelEvent>(`${issuePath(EPIC, number)}/events`);
  const fixedBump = humanBump(labels, events);
  const docs = await readDocs();
  const userMessage = buildUserMessage({
    docs,
    issue: { number, title: issue.title, author, type: issue.type?.name, labels, body: issue.body ?? "" },
    comments,
    existing,
    fixedBump,
    judge,
  });
  return { subs, existing, labels, events, fixedBump, userMessage };
}

async function triage(event: any) {
  const number: number = event.issue.number;
  const sender: { login: string; type: string } = event.sender;
  const issue = await gh<Issue>("GET", issuePath(EPIC, number));
  if (issue.pull_request) return console.log("a pull request; nothing to do");
  if (!names(issue.labels).includes(TRIAGE_LABEL)) return console.log("the triage label is off again; nothing to do");
  if (sender.type === "Bot") return console.log(`${sender.login} is a bot; nothing to do`);
  if (!(await trusted(sender.login))) {
    console.log(`${sender.login} cannot start a triage; waiting for a maintainer`);
    await comment(number, renderWaitingComment());
    return;
  }

  // A judge issue (#263) is triaged for the work after the verdict: without exactly one verdict label, there is nothing
  // to triage yet. Take `triage` off, so that putting it on again starts over, and ask for one.
  const marker = parseJudgeMarker(issue.body);
  let judge: { verdict: Verdict; original: number } | undefined;
  if (marker) {
    const v = verdictOf(names(issue.labels));
    if (v.kind !== "one") {
      console.log(`a judge issue with ${v.kind === "none" ? "no verdict" : v.labels.join(", ")}; asking for one verdict`);
      await gh("DELETE", `${issuePath(EPIC, number)}/labels/${encodeURIComponent(TRIAGE_LABEL)}`).catch((e) => {
        if (!(e instanceof GitHubError && e.status === 404)) throw e;
      });
      await comment(number, renderVerdictComment(v.kind === "none" ? [] : v.labels));
      return;
    }
    judge = { verdict: v.verdict, original: marker.original };
  }

  try {
    const { subs, existing, labels, events, fixedBump, userMessage } = await gather(issue, judge);
    console.log(`asking ${MODEL}: ${userMessage.length} characters, ${existing.length} sub-issues so far, bump ${fixedBump ?? "open"}`);

    const { result, model } = await askClaude(userMessage);
    const plan = buildPlan(result, { parent: number, fixedBump, existing, labels, events, judge });
    console.log(JSON.stringify({ result, plan }, null, 2));

    if (plan.decision === "needs_info") {
      await comment(number, renderComment(plan, [], { model, runUrl: runUrl() }));
      return;
    }

    const created: { repo: string; number: number; title: string }[] = [];
    for (const p of plan.create) {
      await ensureLabel(p.repo, plan.bump);
      const sub = await gh<Issue>("POST", `/repos/${OWNER}/${p.repo}/issues`, { title: p.title, body: p.body, labels: p.labels });
      await gh("POST", `${issuePath(EPIC, number)}/sub_issues`, { sub_issue_id: sub.id });
      console.log(`opened ${p.repo}#${sub.number} and made it a sub-issue of #${number}`);
      created.push({ repo: p.repo, number: sub.number, title: p.title });
    }
    for (const s of subs.filter((s) => s.state === "open")) await setBump(repoOf(s), s, plan.bump);

    await ensureLabel(EPIC, plan.bump);
    if (plan.beta) await ensureLabel(EPIC, "beta");
    // Read the labels again: people may have changed them while Claude was thinking. A `beta` a person put on or took
    // off meanwhile stays as they left it.
    const now = names((await gh<Issue>("GET", issuePath(EPIC, number))).labels);
    const betaMoved = now.includes(BETA.label) !== labels.includes(BETA.label);
    const newLabels = parentLabels(now, plan.bump, plan.bumpFixed, betaMoved ? undefined : plan.beta);
    let typeFailed = false;
    try {
      await gh("PATCH", issuePath(EPIC, number), { labels: newLabels, type: plan.issueType });
    } catch (e) {
      if (!(e instanceof GitHubError && (e.status === 403 || e.status === 422))) throw e;
      console.warn(`could not set the issue type: ${e.message}`);
      typeFailed = true;
      await gh("PATCH", issuePath(EPIC, number), { labels: newLabels });
    }
    await comment(number, renderComment(plan, created, { model, runUrl: runUrl(), typeFailed }));
  } catch (e) {
    await comment(number, renderErrorComment(runUrl())).catch((c) => console.error(`could not comment: ${c}`));
    throw e;
  }
}

/**
 * A person put a bump:* label on an issue: as #12 says, a person's choice wins. The bump:* labels the bot put on the
 * issue come off, and its open sub-issues get the person's label instead of theirs.
 */
async function sync(event: any) {
  const bump = BUMP_ORDER.find((b) => BUMPS[b].label === event.label?.name);
  if (!bump) throw new Error(`not a bump:* label: ${event.label?.name}`);
  const issue = await gh<Issue>("GET", issuePath(EPIC, event.issue.number));
  const labels = names(issue.labels);
  if (!labels.includes(BUMPS[bump].label)) return console.log(`${BUMPS[bump].label} is off again; nothing to do`);
  const events = await ghAll<LabelEvent>(`${issuePath(EPIC, issue.number)}/events`);
  for (const b of BUMP_ORDER) {
    if (b === bump || !labels.includes(BUMPS[b].label)) continue;
    const last = events.filter((e) => e.event === "labeled" && e.label?.name === BUMPS[b].label).at(-1);
    if (last?.actor?.type === "Bot") {
      await gh("DELETE", `${issuePath(EPIC, issue.number)}/labels/${encodeURIComponent(BUMPS[b].label)}`);
      console.log(`took the bot's ${BUMPS[b].label} off #${issue.number}`);
    }
  }
  const subs = (await subIssues(issue.number)).filter((s) => s.state === "open");
  if (subs.length === 0) return console.log("no open sub-issues; nothing more to do");
  for (const s of subs) await setBump(repoOf(s), s, bump);
}

const mode = process.argv[2];
if (mode === "prompt") {
  const issue = await gh<Issue>("GET", issuePath(EPIC, Number(process.argv[3])));
  const marker = parseJudgeMarker(issue.body);
  const v = marker ? verdictOf(names(issue.labels)) : undefined;
  const { userMessage } = await gather(issue, marker && v?.kind === "one" ? { verdict: v.verdict, original: marker.original } : undefined);
  console.log(`${SYSTEM_PROMPT}\n\n----- user -----\n\n${userMessage}`);
  console.error(`system: ${SYSTEM_PROMPT.length} characters, user: ${userMessage.length} characters`);
} else {
  const event = JSON.parse(readFileSync(env("GITHUB_EVENT_PATH"), "utf8"));
  if (mode === "triage") await triage(event);
  else if (mode === "sync") await sync(event);
  else throw new Error(`unknown mode ${mode}; use triage, sync or prompt`);
}
