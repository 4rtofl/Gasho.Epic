// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The bot's one comment on an Epic pull request that keeps what Discord was told of its review (#706, #740, #875, #1049),
// with no GitHub in it: main.ts reads and writes it, discord.ts goes by it.

const COMMENT = "gasho-epic-notify";
/**
 * Who writes it: epic.yml's steps for Discord write with the Gasho Triage App's token (#965), and with GITHUB_TOKEN while that token
 * cannot be made. Either one's is the bot's comment.
 */
export const COMMENT_AUTHORS: readonly string[] = ["gasho-triage[bot]", "github-actions[bot]"];

export interface Comment {
  id: number;
  body?: string | null;
  user: { login: string; type: string } | null;
}

/**
 * What a request for changes stood against (#1049): the key of what the pull request held then (scripts/epic/content.ts),
 * and the key of each sub PR's diff (`Gasho.Web#229` → key) when the bot had read them for it. Kept in the mark from the
 * first time the request is seen until Discord asks again of it, so that a later change of the content is the fix.
 */
export interface CrSnapshot {
  key: string;
  pulls?: Record<string, string>;
}

/** What the mark says: Discord was told of the pull request, and this. */
export interface MarkValue {
  /** The ids of the requests for changes Discord was asked again of, once fixed (#740). */
  rereviewed: number[];
  /** When Discord last told each reviewer (GitHub login in lower case → ISO time), for the reminder a day later (#875). */
  toldAt: Record<string, string>;
  /** The requests for changes that stand and were not asked again of yet, by review id (#1049). */
  cr: Record<string, CrSnapshot>;
}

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

/** The parts of a value that read: what goes in the mark, and what comes out of one. */
function clean(v: { rereviewed?: unknown; told?: unknown; cr?: unknown } | undefined): MarkValue {
  const entries = (o: unknown) => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o as Record<string, unknown>) : []);
  return {
    rereviewed: Array.isArray(v?.rereviewed) ? [...new Set(v.rereviewed.filter((n: unknown): n is number => Number.isSafeInteger(n)))].sort((a, b) => a - b) : [],
    toldAt: byKey(Object.fromEntries(entries(v?.told).map(toldEntry).filter((e) => e !== undefined))),
    cr: byKey(
      Object.fromEntries(
        entries(v?.cr).flatMap(([id, s]) => {
          const snap = /^\d+$/.test(id) ? crSnapshot(s) : undefined;
          return snap ? [[id, snap]] : [];
        }),
      ),
    ),
  };
}

/**
 * The comment: the mark (`<!-- gasho-epic-notify {"rereviewed":[123],"told":{"4rna-y":"2026-12-16T03:00:00Z"},"cr":{"456":{"key":"…"}}} -->`),
 * then a line for who reads the pull request.
 */
export function noticeBody(m: MarkValue): string {
  const { rereviewed, toldAt, cr } = clean({ rereviewed: m.rereviewed, told: m.toldAt, cr: m.cr });
  const value = {
    ...(rereviewed.length ? { rereviewed } : {}),
    ...(Object.keys(toldAt).length ? { told: toldAt } : {}),
    ...(Object.keys(cr).length ? { cr } : {}),
  };
  return `<!-- ${COMMENT} ${JSON.stringify(value)} -->
Discord でレビューをお願いしました。24 時間レビューが無いときと、Request changes のあとに直しが入ったときは、もう一度知らせます。`;
}

const NOTICE = new RegExp(`^<!-- ${COMMENT} (\\{[^\n]*?\\}) -->`);
/**
 * The mark until #1742: the last line of the comment with the link to the verification stage. The pull requests open
 * then have it. The next word to Discord, or the next look, rewrites that comment as the one of now.
 */
const STAGE = /^<!-- gasho-staging up -->[\s\S]*\n<!-- gasho-staging discord(?: (\{[^\n]*?\}))? -->/;

/** The bot's comment, with what its mark says; undefined when Discord was not told of the pull request yet. */
export function noticeOf(comments: Comment[]): { comment: Comment; mark: MarkValue } | undefined {
  const mine = comments.filter((c) => c.user?.type === "Bot" && COMMENT_AUTHORS.includes(c.user.login));
  for (const re of [NOTICE, STAGE]) {
    for (const comment of mine) {
      const m = re.exec(comment.body ?? "");
      if (!m) continue;
      try {
        return { comment, mark: clean(m[1] ? JSON.parse(m[1]) : undefined) };
      } catch {
        return { comment, mark: clean(undefined) };
      }
    }
  }
  return undefined;
}
