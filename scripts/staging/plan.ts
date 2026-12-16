// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the staging stage (#614, #623) does with an Epic pull request, with no GitHub in it: main.ts reads and writes.
//
// - A target: the parent issue has `ui-ux` (#610) and a sub-issue in Gasho.Web, Gasho.Hub, Gasho.Daemon or
//   Gasho.Plugins (#760: the stage carries the plugins of the commit the pull request's Gasho.Plugins points to). The bot
//   puts the label `staging` on it. A person can put `staging` on any Epic pull request to make it a target, and
//   `staging:skip` to take it off (the bot never puts `staging:skip` on).
// - deploy: a target that is not a draft (the bot took the draft off, or the head moved). The build of the head goes up.
// - teardown: the head commit got its approvals (#611, #711: the hidden comment of the pull request's body), the pull
//   request closed, or it is no longer a target (`staging:skip`, or a person took `staging` off). The deployment and its
//   builds in R2 go.
// - none: a draft, or not a target and never put up.

import { isUiUx, parsePairState } from "../epic/pair.ts";

export { parsePairState, UI_UX_LABEL } from "../epic/pair.ts";

export const LABEL = { name: "staging", color: "0e8a16", description: "Epic の PR：検証ステージに上げる（#614）" };
export const SKIP_LABEL = "staging:skip";
/** The repositories the stage is built from: a sub-issue in one of them makes a `ui-ux` parent a target. */
export const STAGED_REPOS = ["Gasho.Web", "Gasho.Hub", "Gasho.Daemon", "Gasho.Plugins"];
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

/** Whether the bot makes it a target by itself: `ui-ux` and a sub-issue in a repository the stage is built from. */
export const autoTarget = (parent: Parent) =>
  isUiUx(parent.labels) && parent.subIssueRepos.some((r) => STAGED_REPOS.includes(r));

// ---- What #611 writes in the body (scripts/epic/pair.ts) ----

/** The people pair.ts waits for (NEEDED) approved this very head commit. */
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
  if (!target) return { action: "teardown", reason: "対象でない（`ui-ux` でステージのリポジトリに sub-issue がある親でも、`staging` が付いてもいない）", addLabel: false };
  if (approvedHead(pr)) return { action: "teardown", reason: "今のコミットに Approve がそろった", addLabel };
  if (pr.draft) return { action: "none", reason: "Draft のあいだは上げない", addLabel };
  return { action: "deploy", reason: auto ? "`ui-ux` の親で、ステージのリポジトリに sub-issue がある" : "`staging` が付いている", addLabel };
}

/** The stage's link: <base>/<number>/. */
export function stageUrl(base: string, pr: number): string {
  return `${base.replace(/\/+$/, "")}/${pr}/`;
}

/** The R2 keys: pr/<number>/<sha>/<file>. */
export const buildPrefix = (pr: number, sha?: string) => (sha ? `pr/${pr}/${sha}/` : `pr/${pr}/`);

// ---- The comment with the link (#664) ----

/**
 * The bot's one comment on the pull request starts with this line. `state` says what it shows: the link (`up`), or that
 * the stage is gone (`down`).
 */
const COMMENT = "gasho-staging";
/**
 * Who writes it: staging.yml writes with the Gasho Triage App's token (#965), and with GITHUB_TOKEN while that token
 * cannot be made; the comments from before #965 are GITHUB_TOKEN's. Either one's is the bot's comment.
 */
export const COMMENT_AUTHORS: readonly string[] = ["gasho-triage[bot]", "github-actions[bot]"];

/**
 * `discord`: the comment carries the mark that Discord was told while up (#706, discord.ts). `rereviewed`: the ids of the
 * requests for changes Discord was asked again of, once fixed (#740). `toldAt`: when Discord last told each reviewer
 * (GitHub login in lower case → ISO time), for the reminder a day later (#875). Both are written in the mark, so only
 * with `discord`. Going down drops them all.
 */
export type CommentState =
  | { state: "up"; sha: string; url: string; discord?: boolean; rereviewed?: number[]; toldAt?: Record<string, string> }
  | { state: "down"; reason: string };

export interface Comment {
  id: number;
  body?: string | null;
  user: { login: string; type: string } | null;
}

export function commentBody(s: CommentState): string {
  const marker = `<!-- ${COMMENT} ${s.state} -->`;
  if (s.state === "down") return `${marker}\n検証ステージを破棄しました：${s.reason}`;
  return `${marker}
検証ステージに上げました。

- URL: ${s.url}
- 上がっているコミット: \`${s.sha.slice(0, 7)}\`

Discord でログインすると、この PR の画面をモックのエージェントで触れます。開くと起き、15 分触らないと休みます。

入力欄で「/」を打つと、モックのシナリオ（待つあいだ・質問など）を選べます。${s.discord ? `\n${discordMarkLine(s.rereviewed, s.toldAt)}` : ""}`;
}

/** The hidden last line of the comment with the link once Discord was told (#706). */
export const DISCORD_MARK = `<!-- ${COMMENT} discord -->`;

/** The mark line in a comment's body: `\n<!-- gasho-staging discord … -->` and its value, if any. */
const MARK_RE = new RegExp(`\n<!-- ${COMMENT} discord(?: (\\{[^\n]*?\\}))? -->`);

/** A GitHub login (no `-->` can be made of it) and a time that reads, as the mark keeps them. */
const toldEntry = ([k, v]: [string, unknown]): [string, string] | undefined =>
  /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/.test(k) && typeof v === "string" && !Number.isNaN(Date.parse(v)) ? [k, v] : undefined;

/**
 * The mark, with the ids of the requests for changes asked again of (#740) and when each reviewer was last told (#875)
 * when there are any: `<!-- gasho-staging discord {"rereviewed":[123,456],"told":{"yu1sh":"2026-12-16T03:00:00Z"}} -->`.
 * With neither it is DISCORD_MARK as before #740.
 */
export function discordMarkLine(rereviewed: number[] = [], toldAt: Record<string, string> = {}): string {
  const ids = [...new Set(rereviewed)].sort((a, b) => a - b);
  const told = Object.fromEntries(Object.entries(toldAt).filter((e) => toldEntry(e)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const value = { ...(ids.length ? { rereviewed: ids } : {}), ...(Object.keys(told).length ? { told } : {}) };
  return Object.keys(value).length ? `<!-- ${COMMENT} discord ${JSON.stringify(value)} -->` : DISCORD_MARK;
}

export interface DiscordMark {
  told: boolean;
  rereviewed: number[];
  toldAt: Record<string, string>;
}

/**
 * The mark in a comment: whether Discord was told while up, of which requests for changes it was asked again, and when
 * it last told each reviewer. The mark with no value (#706, before #740) asked again of none, and has no times (#875: the
 * reminder starts their clocks). A value that does not read is taken as none.
 */
export function discordMarkOf(c: Comment | undefined): DiscordMark {
  if (!c || commentState(c) !== "up") return { told: false, rereviewed: [], toldAt: {} };
  const m = MARK_RE.exec(c.body ?? "");
  if (!m) return { told: false, rereviewed: [], toldAt: {} };
  let rereviewed: number[] = [];
  let toldAt: Record<string, string> = {};
  try {
    const v = m[1] ? JSON.parse(m[1]) : undefined;
    if (Array.isArray(v?.rereviewed)) rereviewed = v.rereviewed.filter((n: unknown): n is number => Number.isSafeInteger(n));
    if (v?.told && typeof v.told === "object" && !Array.isArray(v.told)) {
      toldAt = Object.fromEntries(Object.entries(v.told as Record<string, unknown>).map(toldEntry).filter((e) => e !== undefined));
    }
  } catch {
    rereviewed = [];
    toldAt = {};
  }
  return { told: true, rereviewed, toldAt };
}

/**
 * The comment's body with its mark rewritten to say these (#875: the reminder writes only the mark, and leaves the rest
 * as the run that put the stage up wrote it), or undefined when it shows no link with a mark.
 */
export function withDiscordMark(c: Comment, rereviewed: number[], toldAt: Record<string, string>): string | undefined {
  if (!discordMarkOf(c).told) return undefined;
  return (c.body ?? "").replace(MARK_RE, () => `\n${discordMarkLine(rereviewed, toldAt)}`);
}

/** The stage's link a comment with the link shows. */
export const commentUrl = (c: Comment) => (commentState(c) === "up" ? /\n- URL: (\S+)\n/.exec(c.body ?? "")?.[1] : undefined);

export const commentState = (c: Comment): CommentState["state"] | undefined =>
  new RegExp(`^<!-- ${COMMENT} (up|down) -->`).exec(c.body ?? "")?.[1] as CommentState["state"] | undefined;

/** The bot's one comment: only the bot's own counts, as a person may have quoted or copied it, marker and all. */
export const botComment = (comments: Comment[]) =>
  comments.find((c) => c.user?.type === "Bot" && COMMENT_AUTHORS.includes(c.user.login) && commentState(c) !== undefined);

/**
 * What to write so that the pull request's comments say `next`: a new comment, the bot's one rewritten, or nothing.
 * Going down writes only over a comment that shows the link. So it can be asked any number of times, and it puts right a
 * comment an earlier teardown failed to rewrite.
 */
export function commentWrite(comments: Comment[], next: CommentState): { id?: number; body: string } | undefined {
  const mine = botComment(comments);
  const body = commentBody(next);
  if (next.state === "down") return mine && commentState(mine) === "up" ? { id: mine.id, body } : undefined;
  if (!mine) return { body };
  return mine.body === body ? undefined : { id: mine.id, body };
}
