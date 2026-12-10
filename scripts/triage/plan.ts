// The parts of the triage bot that decide things without touching GitHub or Claude: who may start a triage, what
// Claude's answer must look like, which sub-issues to open from it, and what the bot writes back. main.ts does the
// rest. Tested in plan.test.ts.

import { BETA_LABEL, VERDICTS, betaAfterTriage, betaNote, betaWanted, type Verdict } from "../beta/plan.ts";

export const OWNER = "4rtofl";
export const EPIC = "Gasho.Epic";
export const TRIAGE_LABEL = "triage";
/** The hidden marker of the bot's own comments, to tell them from others when a later run reads the thread. */
export const MARKER = "<!-- gasho-triage -->";
/** At most one sub-issue per repository, so never more than the repositories there are. */
export const MAX_SUB_ISSUES = 7;
const MAX_TITLE = 256; // GitHub's limit for an issue title
const MAX_BODY = 60000; // under GitHub's 65536 for an issue body

/** The repositories the bot may open sub-issues in, with what each holds (README.md of this repository, #2). */
export const REPOS: { name: string; about: string }[] = [
  { name: "Gasho.Daemon", about: "Rust の gasho-daemon。terminal-host、status line の中継、worktree の hook など" },
  { name: "Gasho.Hub", about: "gasho-hub（Gasho サーバー）と protocol。gasho-daemon と、すべての表示側（Web・Mobile・GPUI）がつなぐ" },
  { name: "Gasho.Web", about: "画面（gasho-web）、プラグインの SDK（plugin-sdk）、E2E" },
  { name: "Gasho.Mobile", about: "Kotlin Multiplatform の iOS・Android アプリ。gasho-hub につなぐ" },
  { name: "Gasho.GPUI", about: "GPUI のネイティブアプリ。gasho-hub につなぐ" },
  { name: "Gasho.Plugins", about: "Gasho のプラグイン。プラグインごとに版を持つ" },
  { name: "Gasho.Epic", about: "このリポジトリ。submodule、Issue の運用（テンプレート・トリアージの bot）、版の系列" },
];
export const REPO_NAMES = REPOS.map((r) => r.name);

export type Bump = "major" | "minor" | "patch";
export const BUMP_ORDER: Bump[] = ["major", "minor", "patch"];
/** The bump:* labels, as made in Gasho.Epic; the bot makes the same in a repository that lacks one. */
export const BUMPS: Record<Bump, { label: string; color: string; description: string; what: string }> = {
  major: { label: "bump:major", color: "B60205", description: "大型の変更（言語・フレームワークの刷新など）。版の x を上げる", what: "大型の変更" },
  minor: { label: "bump:minor", color: "0E8A16", description: "機能の追加。版の y を上げる", what: "機能の追加" },
  patch: { label: "bump:patch", color: "C5DEF5", description: "軽微な修正。版の z を上げる。sub PR は自動でマージする", what: "軽微な修正" },
};

export type IssueType = "Feature" | "Bug" | "Task" | "Epic";
export const ISSUE_TYPES: IssueType[] = ["Feature", "Bug", "Task", "Epic"];

export interface ProposedSubIssue {
  repo: string;
  title: string;
  body: string;
}

/** Claude's answer (the JSON schema in prompt.ts). */
export interface TriageResult {
  decision: "triage" | "needs_info";
  bump: Bump;
  issue_type: IssueType;
  reason: string;
  questions: string[];
  order: string;
  sub_issues: ProposedSubIssue[];
}

export interface ExistingSubIssue {
  repo: string;
  number: number;
  title: string;
  state: string;
}

export interface PlannedSubIssue {
  repo: string;
  title: string;
  body: string;
  labels: string[];
}

export interface Plan {
  decision: "triage" | "needs_info";
  bump: Bump;
  /** A person put the bump:* label on before the run: it stays, whatever Claude said. */
  bumpFixed: boolean;
  issueType: IssueType;
  reason: string;
  questions: string[];
  order: string;
  create: PlannedSubIssue[];
  skipped: { repo: string; title: string; why: string }[];
  /** Whether the issue carries `beta` after the triage (#264): a Feature, or a judge issue that says beta:iterate. */
  beta: boolean;
  /** The verdict, when the issue is a judge issue (#263). */
  verdict?: Verdict;
}

/** Whether the person who put the triage label on may start a triage (and spend a call to Claude). */
export function isTrusted(permission: { permission?: string; role_name?: string } | undefined): boolean {
  if (!permission) return false;
  return ["admin", "maintain", "write", "triage"].includes(permission.role_name ?? "") ||
    ["admin", "write"].includes(permission.permission ?? "");
}

/** The bump on the issue's labels; the largest if there are several. */
export function bumpFromLabels(labels: string[]): Bump | undefined {
  return BUMP_ORDER.find((b) => labels.includes(BUMPS[b].label));
}

export interface LabelEvent {
  event: string;
  label?: { name: string } | null;
  actor?: { type?: string } | null;
}

/**
 * The bump a person chose: among the bump:* labels on the issue, those whose last `labeled` event was not by a bot
 * (the bot's own choice from an earlier run may change; a person's never does). The largest if there are several.
 */
export function humanBump(labels: string[], events: LabelEvent[]): Bump | undefined {
  return BUMP_ORDER.find((b) => {
    if (!labels.includes(BUMPS[b].label)) return false;
    const last = events.filter((e) => e.event === "labeled" && e.label?.name === BUMPS[b].label).at(-1);
    return !last || last.actor?.type !== "Bot";
  });
}

/**
 * The parent's labels after a triage: `triage` off, and the chosen bump:* alone unless a person chose it. `beta` on or
 * off as given (Plan.beta, where a person's choice already won); left as it is when not given.
 */
export function parentLabels(labels: string[], bump: Bump, bumpFixed: boolean, beta?: boolean): string[] {
  const bumpLabels = BUMP_ORDER.map((b) => BUMPS[b].label);
  let kept = labels.filter((l) => l !== TRIAGE_LABEL && (bumpFixed || !bumpLabels.includes(l)));
  if (!kept.includes(BUMPS[bump].label)) kept = [...kept, BUMPS[bump].label];
  if (beta === false) kept = kept.filter((l) => l !== BETA_LABEL);
  if (beta === true && !kept.includes(BETA_LABEL)) kept = [...kept, BETA_LABEL];
  return kept;
}

/** For an issue's labels, which bump:* labels to take off and whether to put `want` on, so that it alone remains. */
export function bumpLabelChange(labels: string[], want: Bump): { remove: string[]; add?: string } {
  const remove = BUMP_ORDER.filter((b) => b !== want && labels.includes(BUMPS[b].label)).map((b) => BUMPS[b].label);
  return { remove, add: labels.includes(BUMPS[want].label) ? undefined : BUMPS[want].label };
}

function fail(message: string): never {
  throw new Error(`Claude's answer is not usable: ${message}`);
}

function isString(v: unknown): v is string {
  return typeof v === "string";
}

/** Checks Claude's parsed JSON against what the rest of the bot relies on, beyond what the schema enforces. */
export function validateResult(raw: unknown): TriageResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) fail("not an object");
  const r = raw as Record<string, unknown>;
  if (r.decision !== "triage" && r.decision !== "needs_info") fail(`decision ${String(r.decision)}`);
  if (!BUMP_ORDER.includes(r.bump as Bump)) fail(`bump ${String(r.bump)}`);
  if (!ISSUE_TYPES.includes(r.issue_type as IssueType)) fail(`issue_type ${String(r.issue_type)}`);
  if (!isString(r.reason) || !r.reason.trim()) fail("no reason");
  if (!isString(r.order)) fail("order is not a string");
  if (!Array.isArray(r.questions) || !r.questions.every(isString)) fail("questions is not a list of strings");
  if (!Array.isArray(r.sub_issues)) fail("sub_issues is not a list");
  const subs = r.sub_issues.map((s, i): ProposedSubIssue => {
    if (typeof s !== "object" || s === null) fail(`sub_issues[${i}] is not an object`);
    const o = s as Record<string, unknown>;
    if (!isString(o.repo) || !REPO_NAMES.includes(o.repo)) fail(`sub_issues[${i}].repo ${String(o.repo)}`);
    if (!isString(o.title) || !o.title.trim()) fail(`sub_issues[${i}] has no title`);
    if (!isString(o.body) || !o.body.trim()) fail(`sub_issues[${i}] has no body`);
    return { repo: o.repo, title: o.title, body: o.body };
  });
  if (r.decision === "needs_info" && (r.questions as string[]).length === 0) fail("needs_info without questions");
  if (r.decision === "triage" && subs.length === 0) fail("triage without sub-issues");
  return {
    decision: r.decision,
    bump: r.bump as Bump,
    issue_type: r.issue_type as IssueType,
    reason: r.reason.trim(),
    questions: (r.questions as string[]).map((q) => q.trim()).filter(Boolean),
    order: r.order.trim(),
    sub_issues: subs,
  };
}

/** How a sub-issue names its parent: `#N` inside Gasho.Epic, `4rtofl/Gasho.Epic#N` elsewhere. */
export function parentRef(repo: string, parent: number): string {
  return repo === EPIC ? `#${parent}` : `${OWNER}/${EPIC}#${parent}`;
}

/**
 * A sub-issue's body: the sentence that ties it to its parent (as the hand-made ones begin), then Claude's text, then
 * for a Beta feature the note that the work goes behind its flag (#264).
 */
export function subIssueBody(repo: string, parent: number, nth: number, body: string, beta = false): string {
  const note = beta ? `\n\n${betaNote(repo)}` : "";
  const text = `${parentRef(repo, parent)} の ${nth} つめの作業です。${body.trim()}${note}\n`;
  return text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}\n\n（長すぎたので、ここで切りました）\n` : text;
}

/**
 * What the bot does with Claude's answer: the bump a person chose wins, one sub-issue per repository, none where one is.
 * `beta` goes on a Feature (and on a judge issue that says beta:iterate) unless a person decided otherwise: `labels`
 * and `events` are the issue's, `verdict` is given for a judge issue. Only a Feature's sub-issues get the Beta note: a
 * judge issue's work is about a feature that is behind its flag already.
 */
export function buildPlan(
  result: TriageResult,
  ctx: { parent: number; fixedBump?: Bump; existing: ExistingSubIssue[]; labels?: string[]; events?: LabelEvent[]; judge?: { verdict: Verdict } },
): Plan {
  const bump = ctx.fixedBump ?? result.bump;
  const judge = ctx.judge !== undefined;
  const beta = betaAfterTriage(ctx.labels ?? [], ctx.events ?? [], betaWanted({ issueType: result.issue_type, judge, verdict: ctx.judge?.verdict }));
  const note = beta && !judge;
  const create: PlannedSubIssue[] = [];
  const skipped: Plan["skipped"] = [];
  if (result.decision === "triage") {
    const seen = new Set<string>();
    for (const s of result.sub_issues) {
      const title = s.title.trim().slice(0, MAX_TITLE);
      const had = ctx.existing.find((e) => e.repo === s.repo);
      if (had) {
        skipped.push({ repo: s.repo, title, why: `すでに ${OWNER}/${had.repo}#${had.number} がある` });
      } else if (seen.has(s.repo)) {
        skipped.push({ repo: s.repo, title, why: "同じリポジトリへの 2 つめ" });
      } else if (create.length >= MAX_SUB_ISSUES) {
        skipped.push({ repo: s.repo, title, why: `${MAX_SUB_ISSUES} を超えた` });
      } else {
        seen.add(s.repo);
        const nth = ctx.existing.length + create.length + 1;
        create.push({ repo: s.repo, title, body: subIssueBody(s.repo, ctx.parent, nth, s.body, note), labels: [BUMPS[bump].label] });
      }
    }
  }
  return {
    decision: result.decision,
    bump,
    bumpFixed: ctx.fixedBump !== undefined,
    issueType: result.issue_type,
    reason: result.reason,
    questions: result.questions,
    order: result.order,
    create,
    skipped,
    beta,
    verdict: ctx.judge?.verdict,
  };
}

const FOOTER_EDIT =
  "違っていれば、`bump:*` のラベルを付け替えてください（bot は人が付けたラベルを上書きしません）。sub-issue は、それぞれを直接直してください。";

/** The bot's comment after a triage. `created` are the sub-issues opened in this run, in the plan's order. */
export function renderComment(
  plan: Plan,
  created: { repo: string; number: number; title: string }[],
  info: { model: string; runUrl?: string; typeFailed?: boolean },
): string {
  const lines = [MARKER, "## トリアージ", ""];
  if (plan.decision === "needs_info") {
    lines.push("決めるのに足りないことがあるので、教えてください。", "");
    for (const q of plan.questions) lines.push(`- ${q}`);
    lines.push("", plan.reason, "", "Issue を書き足すか、コメントで答えてから、`triage` のラベルを外して付け直すと、もう一度トリアージします。");
  } else {
    const bump = BUMPS[plan.bump];
    lines.push(
      `- 変更の大きさ：\`${bump.label}\`（${bump.what}）${plan.bumpFixed ? "。人が付けたラベルのまま" : ""}`,
      `- Issue type：${plan.issueType}${info.typeFailed ? "（付けられませんでした。手で付けてください）" : ""}`,
      ...(plan.verdict ? [`- 判定：\`${VERDICTS[plan.verdict].label}\`（${VERDICTS[plan.verdict].what}）`] : []),
      ...(plan.beta
        ? [`- Beta 機能：\`${BETA_LABEL}\` を付けました。Epic の PR のマージで閉じると、判定の Issue が立ちます（#263）`]
        : []),
      `- 理由：${plan.reason}`,
      "",
      "### sub-issue",
      "",
    );
    if (created.length === 0) lines.push("新しく立てたものはありません。");
    created.forEach((c, i) => lines.push(`${i + 1}. ${OWNER}/${c.repo}#${c.number}：${c.title}`));
    if (plan.skipped.length > 0) {
      lines.push("", "立てなかったもの：", "");
      for (const s of plan.skipped) lines.push(`- ${s.repo}「${s.title}」：${s.why}`);
    }
    if (plan.order) lines.push("", `順番：${plan.order}`);
    lines.push("", FOOTER_EDIT);
  }
  const run = info.runUrl ? `（[実行](${info.runUrl})）` : "";
  lines.push("", `<sub>Gasho Triage が ${info.model} で決めました${run}。</sub>`, "");
  return lines.join("\n");
}

/** The bot's comment when someone without write or triage access started it: no call to Claude yet. */
export function renderWaitingComment(): string {
  return [
    MARKER,
    "## トリアージ",
    "",
    "Issue をありがとうございます。トリアージは、メンテナーが `triage` のラベルを外して付け直したときに始めます。",
    "",
  ].join("\n");
}

/**
 * The bot's comment when a judge issue got `triage` without exactly one verdict label: no call to Claude. The bot takes
 * `triage` off first, so that putting it on again starts the triage.
 */
export function renderVerdictComment(found: string[]): string {
  const labels = Object.values(VERDICTS).map((v) => `\`${v.label}\`（${v.what}）`).join("・");
  const what = found.length === 0 ? "判定のラベルがありません" : `判定のラベルが ${found.length} つあります（${found.map((l) => `\`${l}\``).join("・")}）`;
  return [
    MARKER,
    "## トリアージ",
    "",
    `この Issue は Beta の判定の Issue ですが、${what}。${labels} のどれか 1 つを付け、判定のあとの作業を書き足してから、\`triage\` を付け直してください。`,
    "",
  ].join("\n");
}

/** The bot's comment when the run failed after it started. */
export function renderErrorComment(runUrl: string | undefined): string {
  const run = runUrl ? `[実行のログ](${runUrl})を見てください。` : "Actions のログを見てください。";
  return [MARKER, "## トリアージ", "", `トリアージに失敗しました。${run}直したら、\`triage\` のラベルを外して付け直すと、やり直します。`, ""].join("\n");
}

/** Prices of Claude Opus 5.5 per million tokens (input, output, cache write for 5 minutes, cache read). */
const PRICE = { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 };

/** A rough cost in dollars: the model may hand a declined request to a fallback model with other prices. */
export function estimateCost(usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): number {
  const m = 1_000_000;
  return (
    (usage.input_tokens * PRICE.input) / m +
    (usage.output_tokens * PRICE.output) / m +
    ((usage.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite) / m +
    ((usage.cache_read_input_tokens ?? 0) * PRICE.cacheRead) / m
  );
}
