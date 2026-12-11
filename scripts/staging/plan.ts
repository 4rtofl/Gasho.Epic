// What the staging stage (#614, #623) does with an Epic pull request, with no GitHub in it: main.ts reads and writes.
//
// - A target: the parent issue has `ui-ux` (#610) and a sub-issue in Gasho.Web, Gasho.Hub or Gasho.Daemon. Not
//   Gasho.Plugins: the stage carries no plugin (GASHO_PLUGINS=none), so a change there could not be checked. The bot puts the label `staging` on it. A person can put `staging` on any Epic pull request to make it
//   a target, and `staging:skip` to take it off (the bot never puts `staging:skip` on).
// - deploy: a target that is not a draft (the bot took the draft off, or the head moved). The build of the head goes up.
// - teardown: two people approved the head commit (#611: the hidden comment of the pull request's body), the pull
//   request closed, or it is no longer a target (`staging:skip`, or a person took `staging` off). The deployment and its
//   builds in R2 go.
// - none: a draft, or not a target and never put up.

export const LABEL = { name: "staging", color: "0e8a16", description: "Epic の PR：検証ステージに上げる（#614）" };
export const SKIP_LABEL = "staging:skip";
export const UI_UX_LABEL = "ui-ux";
/** The repositories with a screen or what the screen talks to: a sub-issue in one of them makes a `ui-ux` parent a target. */
export const STAGED_REPOS = ["Gasho.Web", "Gasho.Hub", "Gasho.Daemon"];
/** The commit status the bot puts on the head: its details link is the stage. */
export const STATUS = "staging";

export interface PullRequest {
  number: number;
  state: "open" | "closed";
  draft: boolean;
  /** The branch, and whether it is in this repository (not a fork). */
  headRef: string;
  sameRepo: boolean;
  headSha: string;
  labels: string[];
  body: string | null;
}

export interface Parent {
  labels: string[];
  /** The repositories of its sub-issues ("Gasho.Web", …). */
  subIssueRepos: string[];
}

export type Action = "deploy" | "teardown" | "none";

export interface Plan {
  action: Action;
  /** Why, in a line for the log and the status. */
  reason: string;
  /** The bot should put `staging` on. */
  addLabel: boolean;
}

/** The parent's number of an Epic pull request (branch epic/<n> in this repository), or undefined. */
export function parentOf(pr: Pick<PullRequest, "headRef" | "sameRepo">): number | undefined {
  const m = /^epic\/(\d+)$/.exec(pr.headRef);
  return pr.sameRepo && m ? Number(m[1]) : undefined;
}

/** Whether the bot makes it a target by itself: `ui-ux` and a sub-issue where the screen is. */
export const autoTarget = (parent: Parent) =>
  parent.labels.includes(UI_UX_LABEL) && parent.subIssueRepos.some((r) => STAGED_REPOS.includes(r));

// ---- What #611 writes in the body (scripts/epic/pair.ts of PR #621) ----

/** Whether two approved the head commit, as the Epic bot last wrote it. */
export interface PairState {
  head: string;
  approved: boolean;
  by: string[];
}

/** The hidden comment `<!-- gasho-epic-two-approvals {...} -->` of the body; the same as pair.ts's parsePairState. */
export function parsePairState(body: string | null | undefined): PairState | undefined {
  const m = /<!-- gasho-epic-two-approvals (\{.*?\}) -->/.exec(body ?? "");
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]);
    if (typeof s?.head !== "string" || typeof s?.approved !== "boolean" || !Array.isArray(s?.by)) return undefined;
    return { head: s.head, approved: s.approved, by: s.by.filter((u: unknown) => typeof u === "string") };
  } catch {
    return undefined;
  }
}

/** Two people approved this very head commit. */
export function approvedHead(pr: Pick<PullRequest, "body" | "headSha">): boolean {
  const s = parsePairState(pr.body);
  return !!s && s.approved && s.head === pr.headSha;
}

export function plan(pr: PullRequest, parent: Parent | undefined): Plan {
  const none = (reason: string): Plan => ({ action: "none", reason, addLabel: false });
  if (parentOf(pr) === undefined) return none("Epic の PR（このリポジトリの epic/<n>）ではない");
  const labeled = pr.labels.includes(LABEL.name);
  const skip = pr.labels.includes(SKIP_LABEL);
  const auto = !!parent && autoTarget(parent);
  const target = !skip && (labeled || auto);
  const addLabel = target && !labeled;
  if (pr.state === "closed") return { action: "teardown", reason: "PR が閉じた", addLabel: false };
  if (skip) return { action: "teardown", reason: `\`${SKIP_LABEL}\` が付いている`, addLabel: false };
  if (!target) return { action: "teardown", reason: "対象でない（`ui-ux` で画面のリポジトリに sub-issue がある親でも、`staging` が付いてもいない）", addLabel: false };
  if (approvedHead(pr)) return { action: "teardown", reason: "今のコミットに 2 人の Approve がそろった", addLabel };
  if (pr.draft) return { action: "none", reason: "Draft のあいだは上げない", addLabel };
  return { action: "deploy", reason: auto ? "`ui-ux` の親で、画面のリポジトリに sub-issue がある" : "`staging` が付いている", addLabel };
}

/** The stage's link: <base>/<number>/. */
export function stageUrl(base: string, pr: number): string {
  return `${base.replace(/\/+$/, "")}/${pr}/`;
}

/** The R2 keys: pr/<number>/<sha>/<file>. */
export const buildPrefix = (pr: number, sha?: string) => (sha ? `pr/${pr}/${sha}/` : `pr/${pr}/`);
