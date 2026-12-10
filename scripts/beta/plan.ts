// The parts of the Beta flow (4rtofl/Gasho.Epic#263, #264) that decide things without touching GitHub: the labels,
// which closed issue gets a judge issue, and what that issue says. main.ts does the rest; the triage bot uses the labels
// and the marker to put `beta` on Feature issues and to read judge issues. Tested in plan.test.ts.

export const OWNER = "4rtofl";
export const EPIC = "Gasho.Epic";

/** A feature that goes out as a Beta feature (#262) and is judged once people used it. */
export const BETA_LABEL = "beta";
export const BETA = { label: BETA_LABEL, color: "FBCA04", description: "Beta 機能として出す Feature。Epic の PR のマージで閉じると、bot が判定の Issue を立てる（#263）" };

export type Verdict = "ga" | "plugin" | "iterate" | "drop";
export const VERDICT_ORDER: Verdict[] = ["ga", "plugin", "iterate", "drop"];
/** The verdicts a judge issue is given by people, as labels. The names match result and status in Gasho.Hub's features.json. */
export const VERDICTS: Record<Verdict, { label: string; color: string; description: string; what: string; work: string }> = {
  ga: {
    label: "beta:ga",
    color: "0E8A16",
    description: "Beta の判定：正規版にする",
    what: "正規版",
    work: "フラグの分岐を消して常に有効にし、Beta 機能の一覧の concluded に移す（result は ga）",
  },
  plugin: {
    label: "beta:plugin",
    color: "1D76DB",
    description: "Beta の判定：プラグインにする",
    what: "プラグイン",
    work: "Gasho.Plugins に移して本体から外し、Beta 機能の一覧の concluded に移す（result は plugin、plugin にその ID）",
  },
  iterate: {
    label: "beta:iterate",
    color: "D93F0B",
    description: "Beta の判定：Beta のまま直して、もう一度判定する",
    what: "改善",
    work: "Beta 機能のフラグの中で直し、Beta 機能の一覧の status を iterate にする。閉じると、bot がもう一度判定の Issue を立てる",
  },
  drop: {
    label: "beta:drop",
    color: "5C5C5C",
    description: "Beta の判定：廃止する",
    what: "廃止",
    work: "コードを消し、Beta 機能の一覧の concluded に移す（result は drop）",
  },
};
export const VERDICT_LABELS = VERDICT_ORDER.map((v) => VERDICTS[v].label);

/** Where the Beta features are listed (#262). */
export const FEATURE_LIST = "4rtofl/Gasho.Hub の `go/internal/beta/features.json`";

/** The judging questions: the criteria of #218, as #263 lists them. Kept word for word. */
export const CHECKLIST = [
  "外部サービスや CLI に頼るか",
  "有効にしただけで、LLM や API の費用を全員に課すか",
  "利用者が押さずに状態を変える、または入れる人に信頼の判断を求める能力を持つか",
  "1 つしか入らない枠の選択肢の 1 つか",
  "誰にでも要るか",
  "Beta のあいだに仕様が落ち着いたか",
];

/** The hidden line in a judge issue's body: the issue it judges, and the round (2 and on after `beta:iterate`). */
export function judgeMarker(original: number, round: number): string {
  return `<!-- gasho-beta-judge: ${original} round ${round} -->`;
}

export function parseJudgeMarker(body: string | null | undefined): { original: number; round: number } | undefined {
  const m = /<!-- gasho-beta-judge: (\d+) round (\d+) -->/.exec(body ?? "");
  return m ? { original: Number(m[1]), round: Number(m[2]) } : undefined;
}

/**
 * The verdict on a judge issue: the one beta:* verdict label on it. `none` and `several` are for the triage bot, which
 * asks for one before calling Claude.
 */
export function verdictOf(labels: string[]): { kind: "one"; verdict: Verdict } | { kind: "none" } | { kind: "several"; labels: string[] } {
  const on = VERDICT_ORDER.filter((v) => labels.includes(VERDICTS[v].label));
  if (on.length === 0) return { kind: "none" };
  if (on.length > 1) return { kind: "several", labels: on.map((v) => VERDICTS[v].label) };
  return { kind: "one", verdict: on[0] };
}

export interface LabelEvent {
  event: string;
  label?: { name: string } | null;
  actor?: { type?: string } | null;
}

/**
 * Whether the issue should carry `beta` after a triage. The bot wants it on a Feature, and on a judge issue that says
 * `beta:iterate` (so that it is judged again once it closes); never on another judge issue. A person's choice wins, as
 * with bump:*: if the last time `beta` went on or off was a person's doing (or it is on with no event, as on an issue
 * from before the bot), it stays as it is.
 */
export function betaWanted(issue: { issueType: string; judge: boolean; verdict?: Verdict }): boolean {
  if (issue.judge) return issue.verdict === "iterate";
  return issue.issueType === "Feature";
}

export function betaAfterTriage(labels: string[], events: LabelEvent[], want: boolean): boolean {
  const has = labels.includes(BETA_LABEL);
  const last = events.filter((e) => (e.event === "labeled" || e.event === "unlabeled") && e.label?.name === BETA_LABEL).at(-1);
  if (last ? last.actor?.type !== "Bot" : has) return has;
  return want;
}

/** The line the triage bot adds to every sub-issue of a Beta feature. Names #262 as the sub-issue's repository reads it. */
export function betaNote(repo: string): string {
  const ref = repo === EPIC ? "#262" : `${OWNER}/${EPIC}#262`;
  return [
    "## Beta 機能",
    "",
    `- Beta 機能のフラグで包む（${ref}）。Beta チャネルで On のときだけ動くようにし、Stable では動かさない`,
    `- 機能の ID は ${FEATURE_LIST} に足す（Gasho.Hub の作業で）。ほかのリポジトリは、その ID が有効かを読んで分ける`,
  ].join("\n");
}

/** Who closed an issue: a pull request (or a commit, with the pull requests it belongs to), as the ClosedEvent says. */
export interface Closer {
  kind: "pull_request" | "commit" | "none";
  pulls: { number: number; merged: boolean; repo: string; baseRefName: string; headRefName: string }[];
}

export interface ClosedIssue {
  number: number;
  title: string;
  state: string;
  stateReason: string | null;
  labels: string[];
  body: string | null;
  closer: Closer;
}

export type Decision = { kind: "open"; epicPull: number } | { kind: "skip"; why: string };

/**
 * Whether a closed issue gets a judge issue (#263): a `beta` issue of Gasho.Epic, closed as completed by an Epic pull
 * request (the bot's epic/<n>) merged into main. Not one closed as not planned, by hand or by another pull request, and
 * not one without `beta`. A judge issue that went out again after `beta:iterate` carries `beta`, and counts the same.
 */
export function decide(issue: ClosedIssue): Decision {
  if (issue.state.toUpperCase() !== "CLOSED") return { kind: "skip", why: "閉じていない" };
  if (!issue.labels.includes(BETA_LABEL)) return { kind: "skip", why: "`beta` が無い" };
  if ((issue.stateReason ?? "").toUpperCase() !== "COMPLETED") return { kind: "skip", why: `${issue.stateReason ?? "理由なし"} で閉じた` };
  const pull = issue.closer.pulls.find((p) => p.merged && p.repo === `${OWNER}/${EPIC}` && p.baseRefName === "main" && p.headRefName.startsWith("epic/"));
  if (!pull) return { kind: "skip", why: "Epic の PR のマージで閉じていない" };
  return { kind: "open", epicPull: pull.number };
}

/** The hidden line that says which closed issue a judge issue was opened for: what keeps the bot from opening two. */
export const judgedMarker = (closed: number) => `<!-- gasho-beta-judged: ${closed} -->`;

/**
 * The judge issue already opened for the closed issue, among the issues that refer to it (its timeline's
 * cross-references: a judge issue's body names the issue it was opened for, so it is always among them).
 */
export function existingJudge(closed: number, refs: { number: number; repo: string; body: string | null }[]): number | undefined {
  return refs.find((r) => r.repo === `${OWNER}/${EPIC}` && r.number !== closed && (r.body ?? "").includes(judgedMarker(closed)))?.number;
}

/**
 * The answer to one question of an issue form: the text under `### <label>`, up to the next `###`. Undefined when the
 * heading is missing or the answer is empty (GitHub writes `_No response_`).
 */
export function formField(body: string | null | undefined, label: string): string | undefined {
  const lines = (body ?? "").replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => l.trim() === `### ${label}`);
  if (start < 0) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^###\s/.test(l));
  const text = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
  return !text || text === "_No response_" ? undefined : text;
}

const MAX_TITLE = 256;
const MAX_FIELD = 20000;

export function judgeTitle(originalTitle: string, round: number): string {
  const title = `Beta の判定：${originalTitle}${round > 1 ? `（${round} 周め）` : ""}`;
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;
}

function quote(text: string | undefined): string {
  if (!text) return "（元の Issue に書かれていません。分かる人がコメントで足してください）";
  const cut = text.length > MAX_FIELD ? `${text.slice(0, MAX_FIELD)}\n\n（長すぎたので、ここで切りました）` : text;
  return cut.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
}

/** The judge issue's body. `previous` is the judge issue that said `beta:iterate`, from the second round on. */
export function judgeBody(input: {
  original: { number: number; title: string; body: string | null };
  closed: number;
  epicPull: number;
  round: number;
  previous?: number;
}): string {
  const o = input.original;
  const lines = [
    judgeMarker(o.number, input.round),
    judgedMarker(input.closed),
    "",
    `#${o.number}「${o.title}」が、Epic の PR #${input.epicPull} のマージで Beta チャネルに出ました。使ってみて、この機能の行き先を決めます（#263）。`,
  ];
  if (input.previous !== undefined) lines.push("", `前の判定 #${input.previous} で「改善」と決め、直したものです（${input.round} 周め）。`);
  lines.push(
    "",
    "## 元の Issue",
    "",
    `- #${o.number}`,
    "",
    "### 仮説",
    "",
    quote(formField(o.body, "仮説")),
    "",
    "### 確かめ方",
    "",
    quote(formField(o.body, "確かめ方")),
    "",
    "## 判定に使う問い（#218 の基準）",
    "",
    "使って気づいたことを、この Issue にコメントしてください。前の 4 つのどれかに当たるならプラグイン、当たらず、誰にでも要り、仕様が落ち着いたなら正規版が目安です。",
    "",
    ...CHECKLIST.map((q) => `- [ ] ${q}`),
    "",
    "## 判定",
    "",
    "決められると思ったら、ここで相談して決めます。期限はありません。決めたら、次のどれかのラベルを付け、判定のあとの作業をこの Issue に書き足してから `triage` を付けます。Triage の bot が、作業の sub-issue を立てます。",
    "",
    ...VERDICT_ORDER.map((v) => `- \`${VERDICTS[v].label}\`（${VERDICTS[v].what}）：${VERDICTS[v].work}`),
    "",
    `Beta 機能の一覧（${FEATURE_LIST}）の \`judge\` には、この Issue を書きます。一覧の形は、4rtofl/Gasho.Hub の \`docs/beta-features.md\` にあります。`,
    "",
  );
  return lines.join("\n");
}
