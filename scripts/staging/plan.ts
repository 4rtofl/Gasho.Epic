// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// What the staging stage (#614, #623) does with an Epic pull request, with no GitHub in it: main.ts reads and writes.
//
// - A target: the parent issue has `ui-ux` (which no new issue gets since #1741; the stage goes in #1742) and a sub-issue in Gasho.Web, Gasho.Hub, Gasho.Daemon or
//   Gasho.Plugins (#760: the stage carries the plugins of the commit the pull request's Gasho.Plugins points to). The bot
//   puts the label `staging` on it. A person can put `staging` on any Epic pull request to make it a target, and
//   `staging:skip` to take it off (the bot never puts `staging:skip` on).
// - deploy: a target that is not a draft (the bot took the draft off, or the head moved). The build of the head goes up.
// - teardown: the pull request is approved with what it holds now (the Epic bot's line in its body,
//   scripts/epic/approved.ts), it closed, or it is no longer a target (`staging:skip`, or a person took `staging` off). The deployment and its
//   builds in R2 go.
// - none: a draft, or not a target and never put up.

import { parseApprovedState } from "../epic/approved.ts";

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
  parent.labels.includes("ui-ux") && parent.subIssueRepos.some((r) => STAGED_REPOS.includes(r));

/**
 * Whether the pull request is approved with what it holds now: the line the Epic bot keeps in the body while it is
 * (scripts/epic/approved.ts), for every parent that waits for an approval.
 */
export const approvedHead = (pr: Pick<PullRequest, "body">): boolean => parseApprovedState(pr.body) !== undefined;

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
 * What a request for changes stood against (#1049): the key of what the pull request held then (scripts/epic/content.ts),
 * and the key of each sub PR's diff (`Gasho.Web#229` → key) when the bot had read them for it. Kept in the mark from the
 * first time the stage sees the request until Discord asks again of it, so that a later change of the content is the fix.
 */
export interface CrSnapshot {
  key: string;
  pulls?: Record<string, string>;
}

/** What the mark says besides that Discord was told (discord.ts). */
export interface MarkValue {
  /** The ids of the requests for changes Discord was asked again of, once fixed (#740). */
  rereviewed: number[];
  /** When Discord last told each reviewer (GitHub login in lower case → ISO time), for the reminder a day later (#875). */
  toldAt: Record<string, string>;
  /** When Discord first told of the pull request while up (#1049): a mark with it tells at once who is asked after. */
  since?: string;
  /** The requests for changes that stand and were not asked again of yet, by review id (#1049). */
  cr: Record<string, CrSnapshot>;
}

/**
 * `discord`: the comment carries the mark that Discord was told while up (#706, discord.ts), with what MarkValue says.
 * They are written in the mark, so only with `discord`. Going down drops them all.
 */
export type CommentState =
  | ({ state: "up"; sha: string; url: string; discord?: boolean } & Partial<MarkValue>)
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

入力欄で「/」を打つと、モックのシナリオ（待つあいだ・質問など）を選べます。${s.discord ? `\n${discordMarkLine(s)}` : ""}`;
}

/** The hidden last line of the comment with the link once Discord was told (#706). */
export const DISCORD_MARK = `<!-- ${COMMENT} discord -->`;

/** The mark line in a comment's body: `\n<!-- gasho-staging discord … -->` and its value, if any. */
const MARK_RE = new RegExp(`\n<!-- ${COMMENT} discord(?: (\\{[^\n]*?\\}))? -->`);

/** A GitHub login (no `-->` can be made of it) and a time that reads, as the mark keeps them. */
const toldEntry = ([k, v]: [string, unknown]): [string, string] | undefined =>
  /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/.test(k) && typeof v === "string" && !Number.isNaN(Date.parse(v)) ? [k, v] : undefined;

const byKey = <V>(o: Record<string, V>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** A name of a sub PR (`Gasho.Web#229`) and a key, as the mark keeps them: nothing that can close the comment. */
const SAFE = /^[A-Za-z0-9._-]+(?:#\d+)?$/;

/** A snapshot that reads, or undefined. */
function crSnapshot(v: unknown): CrSnapshot | undefined {
  const o = v as { key?: unknown; pulls?: unknown } | null;
  if (!o || typeof o.key !== "string" || !SAFE.test(o.key)) return undefined;
  if (o.pulls === undefined) return { key: o.key };
  if (!o.pulls || typeof o.pulls !== "object" || Array.isArray(o.pulls)) return undefined;
  const pulls = Object.entries(o.pulls as Record<string, unknown>).filter((e): e is [string, string] => SAFE.test(e[0]) && typeof e[1] === "string" && SAFE.test(e[1]));
  return { key: o.key, pulls: byKey(Object.fromEntries(pulls)) };
}

/**
 * The mark, with the ids of the requests for changes asked again of (#740), when each reviewer was last told (#875),
 * when Discord first told and what the requests for changes stood against (#1049) when there are any:
 * `<!-- gasho-staging discord {"rereviewed":[123],"told":{"yu1sh":"2026-12-16T03:00:00Z"},"since":"…","cr":{"456":{"key":"…"}}} -->`.
 * With none it is DISCORD_MARK as before #740.
 */
export function discordMarkLine(m: Partial<MarkValue> = {}): string {
  const ids = [...new Set(m.rereviewed ?? [])].sort((a, b) => a - b);
  const told = byKey(Object.fromEntries(Object.entries(m.toldAt ?? {}).filter((e) => toldEntry(e))));
  const since = m.since && !Number.isNaN(Date.parse(m.since)) && /^[0-9TZ:.-]+$/.test(m.since) ? m.since : undefined;
  const cr = byKey(Object.fromEntries(Object.entries(m.cr ?? {}).flatMap(([id, v]) => (/^\d+$/.test(id) && crSnapshot(v) ? [[id, crSnapshot(v)!]] : []))));
  const value = {
    ...(ids.length ? { rereviewed: ids } : {}),
    ...(Object.keys(told).length ? { told } : {}),
    ...(since ? { since } : {}),
    ...(Object.keys(cr).length ? { cr } : {}),
  };
  return Object.keys(value).length ? `<!-- ${COMMENT} discord ${JSON.stringify(value)} -->` : DISCORD_MARK;
}

export interface DiscordMark extends MarkValue {
  told: boolean;
}

/**
 * The mark in a comment: whether Discord was told while up, of which requests for changes it was asked again, and when
 * it last told each reviewer. The mark with no value (#706, before #740) asked again of none, and has no times (#875: the
 * reminder starts their clocks). A value that does not read is taken as none.
 */
export function discordMarkOf(c: Comment | undefined): DiscordMark {
  const none: DiscordMark = { told: false, rereviewed: [], toldAt: {}, cr: {} };
  if (!c || commentState(c) !== "up") return none;
  const m = MARK_RE.exec(c.body ?? "");
  if (!m) return none;
  const mark: DiscordMark = { ...none, told: true };
  try {
    const v = m[1] ? JSON.parse(m[1]) : undefined;
    if (Array.isArray(v?.rereviewed)) mark.rereviewed = v.rereviewed.filter((n: unknown): n is number => Number.isSafeInteger(n));
    if (v?.told && typeof v.told === "object" && !Array.isArray(v.told)) {
      mark.toldAt = Object.fromEntries(Object.entries(v.told as Record<string, unknown>).map(toldEntry).filter((e) => e !== undefined));
    }
    if (typeof v?.since === "string" && !Number.isNaN(Date.parse(v.since))) mark.since = v.since;
    if (v?.cr && typeof v.cr === "object" && !Array.isArray(v.cr)) {
      mark.cr = Object.fromEntries(Object.entries(v.cr as Record<string, unknown>).flatMap(([id, s]) => (/^\d+$/.test(id) && crSnapshot(s) ? [[id, crSnapshot(s)!]] : [])));
    }
  } catch {
    return { ...none, told: true };
  }
  return mark;
}

/**
 * The comment's body with its mark rewritten to say these (#875: the reminder writes only the mark, and leaves the rest
 * as the run that put the stage up wrote it), or undefined when it shows no link with a mark.
 */
export function withDiscordMark(c: Comment, m: Partial<MarkValue>): string | undefined {
  if (!discordMarkOf(c).told) return undefined;
  return (c.body ?? "").replace(MARK_RE, () => `\n${discordMarkLine(m)}`);
}

/** The first 7 characters of the commit up on the stage, as a comment with the link shows it. */
export const commentSha = (c: Comment) => (commentState(c) === "up" ? /\n- 上がっているコミット: `([0-9a-f]{7,40})`\n/.exec(c.body ?? "")?.[1] : undefined);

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
