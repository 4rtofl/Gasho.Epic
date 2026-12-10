// The parts of the triage bot that decide things without touching GitHub or Claude: who may start a triage, what
// Claude's answer must look like, which labels it leads to, and what the bot writes back. The bot opens no sub-issues:
// the person who takes the work on opens them (#461). main.ts does the rest. Tested in plan.test.ts.

import { BETA_LABEL, VERDICTS, betaAfterTriage, betaWanted, type Verdict } from "../beta/plan.ts";

export const OWNER = "4rtofl";
export const EPIC = "Gasho.Epic";
export const TRIAGE_LABEL = "triage";
/** The hidden marker of the bot's own comments, to tell them from others when a later run reads the thread. */
export const MARKER = "<!-- gasho-triage -->";
/** The repositories, with what each holds (README.md of this repository, #2): Claude reads their documents. */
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

/** Claude's answer (the JSON schema in prompt.ts). */
export interface TriageResult {
  decision: "triage" | "needs_info";
  bump: Bump;
  issue_type: IssueType;
  reason: string;
  questions: string[];
}

export interface Plan {
  decision: "triage" | "needs_info";
  bump: Bump;
  /** A person put the bump:* label on before the run: it stays, whatever Claude said. */
  bumpFixed: boolean;
  issueType: IssueType;
  reason: string;
  questions: string[];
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
  if (!Array.isArray(r.questions) || !r.questions.every(isString)) fail("questions is not a list of strings");
  if (r.decision === "needs_info" && (r.questions as string[]).length === 0) fail("needs_info without questions");
  return {
    decision: r.decision,
    bump: r.bump as Bump,
    issue_type: r.issue_type as IssueType,
    reason: r.reason.trim(),
    questions: (r.questions as string[]).map((q) => q.trim()).filter(Boolean),
  };
}

/**
 * What the bot does with Claude's answer: the bump a person chose wins. `beta` goes on a Feature (and on a judge issue
 * that says beta:iterate) unless a person decided otherwise: `labels` and `events` are the issue's, `verdict` is given
 * for a judge issue.
 */
export function buildPlan(
  result: TriageResult,
  ctx: { fixedBump?: Bump; labels?: string[]; events?: LabelEvent[]; judge?: { verdict: Verdict } },
): Plan {
  const judge = ctx.judge !== undefined;
  return {
    decision: result.decision,
    bump: ctx.fixedBump ?? result.bump,
    bumpFixed: ctx.fixedBump !== undefined,
    issueType: result.issue_type,
    reason: result.reason,
    questions: result.questions,
    beta: betaAfterTriage(ctx.labels ?? [], ctx.events ?? [], betaWanted({ issueType: result.issue_type, judge, verdict: ctx.judge?.verdict })),
    verdict: ctx.judge?.verdict,
  };
}

const FOOTER_EDIT = "違っていれば、`bump:*` のラベルを付け替えてください（bot は人が付けたラベルを上書きしません）。";
const FOOTER_SUB_ISSUES =
  "sub-issue は、bot は立てません。取りかかる人が、変更が要るリポジトリに立てて、この Issue につなぎます（CONTRIBUTING.md の「sub-issue の立て方」）。";

/** The bot's comment after a triage. */
export function renderComment(plan: Plan, info: { model: string; runUrl?: string; typeFailed?: boolean }): string {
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
      FOOTER_EDIT,
      "",
      // A Feature's work goes behind its flag; a judge issue's feature is behind it already
      FOOTER_SUB_ISSUES + (plan.beta && !plan.verdict ? "各 sub-issue には「Beta 機能のフラグで包む（#262）」の節を入れます。" : ""),
    );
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
