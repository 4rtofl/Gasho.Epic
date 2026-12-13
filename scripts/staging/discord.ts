// The message to Discord when a `review:ui-ux` Epic pull request goes up on the stage (#706), with no GitHub or
// Discord in it: main.ts reads, writes the comment and posts.
//
// - When: the pull request has `review:ui-ux` (or its former name `review:two-approvals`, #711), and the bot's comment with the link (#664) does not carry the
//   mark that it was told (DISCORD_MARK). Going up again keeps the mark, so a new commit tells no one. Going down
//   rewrites the comment without it, so the next time up tells again. A comment with the link from before #706 has no
//   mark: the next time up tells once.
// - Who: the reviewers asked now (users, not teams) who have not approved the head commit. The ones in
//   STAGING_DISCORD_MENTIONS are mentioned; the rest are written by their GitHub name.
// - Only those mentioned are notified (allowed_mentions), whatever the title says.

import { PAIR_LABEL, hasPairLabel } from "../epic/pair.ts";
import { botComment, commentState, DISCORD_MARK, type Comment } from "./plan.ts";

export { DISCORD_MARK, PAIR_LABEL };
/** Discord refuses a message longer than this. */
export const DISCORD_LIMIT = 2000;

export const discordTold = (c: Comment | undefined) => !!c && commentState(c) === "up" && (c.body ?? "").includes(`\n${DISCORD_MARK}`);

export interface DiscordPlan {
  /** Tell Discord now. */
  due: boolean;
  /** The bot's comment already says Discord was told while up: keep the mark. */
  told: boolean;
}

/** Whether going up now tells Discord: a `review:ui-ux` pull request, not told while it has been up. */
export function discordPlan(comments: Comment[], labels: string[]): DiscordPlan {
  const told = discordTold(botComment(comments));
  return { due: hasPairLabel(labels) && !told, told };
}

/**
 * GitHub login (any case) → Discord user ID, from `name=id` pairs split by commas, spaces or new lines. A pair with no
 * name or an ID that is not all digits is left out, and only its place (1, 2, …) goes in `invalid`: a pair written wrong
 * may hold an ID anywhere in it, and the log is public.
 */
export function parseMentions(text: string | undefined): { ids: Map<string, string>; invalid: number[] } {
  const ids = new Map<string, string>();
  const invalid: number[] = [];
  (text ?? "").split(/[\s,]+/).filter(Boolean).forEach((pair, i) => {
    const at = pair.indexOf("=");
    const name = (at < 0 ? pair : pair.slice(0, at)).replace(/^@/, "").toLowerCase();
    const id = at < 0 ? "" : pair.slice(at + 1);
    if (name && /^\d+$/.test(id)) ids.set(name, id);
    else invalid.push(i + 1);
  });
  return { ids, invalid };
}

/** Every run of 5 digits or more in the mentions, to mask in the log before anything else: written wrong or not. */
export const digitRuns = (text: string | undefined) => [...new Set((text ?? "").match(/\d{5,}/g) ?? [])];

export interface Review {
  user: string;
  /** APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING */
  state: string;
  commit: string;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The reviewers asked now who have not approved the head commit (their latest review that is not a comment). */
export function reviewersToTell(requested: string[], reviews: Review[], head: string): string[] {
  const latest = new Map<string, Review>();
  for (const r of reviews) if (r.user && r.state !== "COMMENTED" && r.state !== "PENDING") latest.set(r.user.toLowerCase(), r);
  const approved = (u: string) => {
    const r = latest.get(u.toLowerCase());
    return !!r && r.state === "APPROVED" && r.commit === head;
  };
  const seen = new Set<string>();
  return requested.filter((u) => {
    const k = u.toLowerCase();
    if (seen.has(k) || approved(u)) return false;
    seen.add(k);
    return true;
  });
}

export interface DiscordMessage {
  content: string;
  allowed_mentions: { parse: []; users: string[] };
}

/** Takes the punch out of a mention in text from a person (`@everyone`, `<@…>`): it stays readable but is no mention. */
const defuse = (s: string) => s.replace(/@/g, "@​").replace(/[\r\n]+/g, " ");

export function discordMessage(o: {
  number: number;
  title: string;
  prUrl: string;
  stageUrl: string;
  reviewers: string[];
  ids: Map<string, string>;
}): DiscordMessage {
  const users: string[] = [];
  const who = o.reviewers.map((r) => {
    const id = o.ids.get(r.toLowerCase());
    if (!id) return r;
    if (!users.includes(id)) users.push(id);
    return `<@${id}>`;
  });
  const head = who.length ? `レビューをお願いします：${who.join(" ")}` : "レビューをお願いします";
  const rest = [`ステージ：<${o.stageUrl}>`, `PR：<${o.prUrl}>`];
  const fixed = `${head}\n#${o.number} \n${rest.join("\n")}`.length;
  const title = defuse(o.title);
  const room = Math.max(0, DISCORD_LIMIT - fixed);
  const cut = title.length <= room ? title : `${title.slice(0, Math.max(0, room - 1))}…`;
  const content = `${head}\n#${o.number} ${cut}\n${rest.join("\n")}`.slice(0, DISCORD_LIMIT);
  return { content, allowed_mentions: { parse: [], users } };
}
