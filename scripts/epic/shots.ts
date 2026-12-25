// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The screenshots of a `ui-ux` parent's sub PRs (#809, #811). A sub PR that changes a screen puts a screenshot in its
// body (`![...](...)` or `<img ...>`); one that changes none writes the line NO_CHANGE (`画面の変更：なし`). For a parent
// with `ui-ux` (pair.ts; one whose sub-issues are all in PAIR_EXEMPT_REPOS too), the bot reads the bodies of the sub PRs
// that closed its sub-issues and are on main (not planned ones do not count), shows their images in the section
// SHOTS_HEADING of the Epic pull request's body, and does not pass `epic-acceptance` while any of them has neither. The
// other conditions (the approvals, the review lanes) stand as they are. Parents without `ui-ux` go on as before.
//
// The sub PRs of SHOTS_EXEMPT_REPOS (Gasho.Installer, #1084; Gasho.Senju, #1112) are not asked for either: one with neither does not stop
// `epic-acceptance`, and is not read again every run for it; its images, if any, are shown as the others' are. This is
// not PAIR_EXEMPT_REPOS (Gasho.GPUI is there for now, and its sub PRs are asked for as before).
//
// Sub PRs merged before the rule came into main do not count (so the open `ui-ux` pull requests are not stopped by it):
// the rule came in with the first commit on main that has SHOTS_FILE, and main.ts reads its date (sinceOf).
//
// What the bot read is kept in the body (a hidden comment, SHOTS_STATE), and read again only for what may have changed
// (#90: reading takes API requests): every counted sub PR when the head or the counted sub PRs change, and otherwise
// only those that had neither, every run, since a body can be edited after the merge (toRead). No GitHub here: main.ts
// does the reading and writing.

import type { Acceptance } from "./plan.ts";
import { OWNER } from "./plan.ts";

/** The line a sub PR that changes no screen writes in its body. */
export const NO_CHANGE = "画面の変更：なし";
/** The file of the rule: the date of the first commit on main that has it is when the rule came in. */
export const SHOTS_FILE = "scripts/epic/shots.ts";
/** The heading of the section in the Epic pull request's body. */
export const SHOTS_HEADING = "## スクリーンショット";
/** The images shown per sub PR at most; the rest are counted and left in the sub PR's body. */
export const MAX_SHOWN = 10;
/** The repositories whose sub PRs are not asked for an image or NO_CHANGE (#1084, #1112). Kept here, not in scripts/lib (#866). */
export const SHOTS_EXEMPT_REPOS: readonly string[] = ["Gasho.Installer", "Gasho.Senju"];

/** Whether a sub PR of the repository is not asked for an image or NO_CHANGE. */
export const isShotsExempt = (repo: string) => SHOTS_EXEMPT_REPOS.includes(repo);

/** An image as the bot shows it again: an https URL, and the alt text and width it had. */
export interface Shot {
  src: string;
  alt?: string;
  width?: string;
}

/** What a sub PR's body has. */
export interface BodyShots {
  /** The images that can be shown again (https, at most MAX_SHOWN). */
  images: Shot[];
  /** Every image in the body, shown or not. */
  count: number;
  /** Whether it has the line NO_CHANGE. */
  none: boolean;
}

/** Fenced code and HTML comments: what is in them is not part of what the body shows. */
const hidden = (body: string) => body.replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");

const MD_IMAGE = /!\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const HTML_IMAGE = /<img\b[^>]*>/gi;

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
};

/** An https URL with nothing in it that could get out of an attribute. */
const safeUrl = (url: string | undefined) => (url && /^https:\/\/[^\s"'<>`\\]+$/.test(url) ? url : undefined);
const safeAlt = (alt: string | undefined) => {
  const a = (alt ?? "").replace(/[<>"&`\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
  return a || undefined;
};
const safeWidth = (w: string | undefined) => (w && /^\d{1,4}%?$/.test(w) ? w : undefined);

/** An image from what the body gave, made safe; undefined when its URL is not one to show. */
function shotOf(src: unknown, alt: unknown, width: unknown): Shot | undefined {
  const url = safeUrl(typeof src === "string" ? src : undefined);
  if (!url) return undefined;
  const shot: Shot = { src: url };
  const a = safeAlt(typeof alt === "string" ? alt : undefined);
  const w = safeWidth(typeof width === "string" ? width : undefined);
  if (a) shot.alt = a;
  if (w) shot.width = w;
  return shot;
}

/** Whether a line says NO_CHANGE: with list marks, quotes, emphasis, code marks, spaces, `:` and a last `。` let through. */
function saysNone(line: string): boolean {
  const t = line
    .replace(/^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/, "")
    .replace(/[*_`\s]/g, "")
    .replace(/[：:]/g, ":")
    .replace(/。$/, "");
  return t === NO_CHANGE.replace("：", ":");
}

/** The images and the line NO_CHANGE in a sub PR's body; code and comments are left out. */
export function shotsOfBody(body: string | null | undefined): BodyShots {
  const text = hidden(body ?? "");
  const none = text.split(/\r?\n/).some(saysNone);
  const noCode = text.replace(/(`+)[^`\n]*?\1/g, "");
  const found: { at: number; shot?: Shot }[] = [];
  for (const m of noCode.matchAll(MD_IMAGE)) found.push({ at: m.index, shot: shotOf(m[2], m[1], undefined) });
  for (const m of noCode.matchAll(HTML_IMAGE)) found.push({ at: m.index, shot: shotOf(attr(m[0], "src"), attr(m[0], "alt"), attr(m[0], "width")) });
  found.sort((a, b) => a.at - b.at);
  const images = found.flatMap((f) => (f.shot ? [f.shot] : [])).slice(0, MAX_SHOWN);
  return { images, count: found.length, none };
}

/** A counted sub PR and what its body had when the bot last read it. */
export interface ShotPull extends BodyShots {
  repo: string;
  number: number;
  title: string;
}

export const hasShots = (p: BodyShots) => p.count > 0 || p.none;

/** Whether a sub PR asks for nothing more: it has an image or NO_CHANGE, or it is not asked for them (#1084). */
const settled = (p: ShotPull) => hasShots(p) || isShotsExempt(p.repo);

/** A sub PR on main: its repository, number, merge commit and when it merged. */
export interface DonePull {
  repo: string;
  number: number;
  commit: string;
  at: string;
}

/** The sub PRs that count (merged when the rule was on main, or after) and those merged before it. */
export function splitBySince<P extends DonePull>(pulls: P[], since: string): { counted: P[]; before: P[] } {
  const t = Date.parse(since);
  const isBefore = (p: P) => p.at !== "" && Date.parse(p.at) < t;
  return { counted: pulls.filter((p) => !isBefore(p)), before: pulls.filter(isBefore) };
}

// ---- What the bot keeps in the body ----

/** What the bot last read: for the head and the counted sub PRs (key, content.ts reviewKey), each sub PR's body. */
export interface ShotsState {
  head: string;
  key: string;
  pulls: ShotPull[];
}

const SHOTS_STATE = "gasho-epic-shots";

export function shotsComment(s: ShotsState): string {
  const pulls = s.pulls.map((p) => ({ repo: p.repo, number: p.number, title: p.title, count: p.count, none: p.none, images: p.images }));
  return `<!-- ${SHOTS_STATE} ${JSON.stringify({ head: s.head, key: s.key, pulls }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

/** What the bot last read, from the body; undefined when there is none or it cannot be read. */
export function parseShotsState(body: string | null | undefined): ShotsState | undefined {
  const m = new RegExp(`<!-- ${SHOTS_STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]);
    if (typeof s?.head !== "string" || typeof s?.key !== "string" || !Array.isArray(s?.pulls)) return undefined;
    const pulls = (s.pulls as any[]).flatMap((p): ShotPull[] => {
      if (typeof p?.repo !== "string" || typeof p?.number !== "number" || typeof p?.count !== "number" || typeof p?.none !== "boolean") return [];
      const images = (Array.isArray(p.images) ? p.images : []).flatMap((i: any): Shot[] => {
        const shot = shotOf(i?.src, i?.alt, i?.width);
        return shot ? [shot] : [];
      });
      return [{ repo: p.repo, number: p.number, title: typeof p.title === "string" ? p.title : "", count: p.count, none: p.none, images }];
    });
    return { head: s.head, key: s.key, pulls };
  } catch {
    return undefined;
  }
}

/**
 * Which counted sub PRs to read now, and what is kept from the last run. With the same head and the same counted sub
 * PRs, only those that had neither an image nor NO_CHANGE are read again (a body can be edited after the merge), but not
 * those of SHOTS_EXEMPT_REPOS (nothing waits for them); once every one has, nothing is read until the head changes.
 * Otherwise, every counted one is read.
 */
export function toRead<P extends { repo: string; number: number }>(prev: ShotsState | undefined, head: string, key: string, counted: P[]): { read: P[]; kept: ShotPull[] } {
  if (!prev || prev.head !== head || prev.key !== key) return { read: counted, kept: [] };
  const had = (p: P) => prev.pulls.find((q) => q.repo === p.repo && q.number === p.number);
  const read = counted.filter((p) => {
    const h = had(p);
    return !h || !settled(h);
  });
  const kept = counted.flatMap((p) => {
    const h = had(p);
    return h && settled(h) ? [h] : [];
  });
  return { read, kept };
}

/** One GraphQL request for the title and body of each sub PR. */
export function bodiesQuery(pulls: { repo: string; number: number }[]): string {
  const repos = [...new Set(pulls.map((p) => p.repo))];
  const parts = repos.map((repo, i) => {
    const items = pulls.filter((p) => p.repo === repo).map((p) => `p${p.number}: pullRequest(number: ${p.number}) { number title body }`);
    return `r${i}: repository(owner: "${OWNER}", name: "${repo}") {\n      ${items.join("\n      ")}\n    }`;
  });
  return `query {\n    ${parts.join("\n    ")}\n  }`;
}

/** The sub PRs as bodiesQuery answered; one it could not find has neither. */
export function parseBodies(data: any, pulls: { repo: string; number: number }[]): ShotPull[] {
  const repos = [...new Set(pulls.map((p) => p.repo))];
  return pulls.map((p) => {
    const node = data?.[`r${repos.indexOf(p.repo)}`]?.[`p${p.number}`];
    return { repo: p.repo, number: p.number, title: typeof node?.title === "string" ? node.title : "", ...shotsOfBody(node?.body) };
  });
}

/** The counted sub PRs in the order given, from what was read now and what was kept. */
export function merged<P extends { repo: string; number: number }>(counted: P[], read: ShotPull[], kept: ShotPull[]): ShotPull[] {
  return counted.flatMap((p) => {
    const got = read.find((q) => q.repo === p.repo && q.number === p.number) ?? kept.find((q) => q.repo === p.repo && q.number === p.number);
    return got ? [got] : [];
  });
}

/** The counted sub PRs that stop `epic-acceptance`: neither an image nor NO_CHANGE, and not of SHOTS_EXEMPT_REPOS. */
export const missingOf = (s: ShotsState) => s.pulls.filter((p) => !settled(p));

const ref = (p: { repo: string; number: number }) => `${p.repo}#${p.number}`;
const link = (p: { repo: string; number: number }) => `${OWNER}/${p.repo}#${p.number}`;

function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * `epic-acceptance` with the screenshots: once every sub-issue is on main (sub is success), it does not pass while a
 * counted sub PR has neither an image nor NO_CHANGE. What failed already stays as it is.
 */
export function shotsGate(sub: Acceptance, a: Acceptance, s: ShotsState | undefined): Acceptance {
  if (!s || sub.state !== "success" || a.state === "failure") return a;
  const missing = missingOf(s);
  if (missing.length === 0) return a;
  return { state: "failure", description: clip(`スクリーンショットも「${NO_CHANGE}」も無い sub PR がある：${missing.map(ref).join("・")}`) };
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An image as HTML, from the parts kept (all safe: see safeUrl, safeAlt, safeWidth). */
export const imageTag = (i: Shot) => `<img src="${i.src}"${i.alt ? ` alt="${escapeHtml(i.alt)}"` : ""}${i.width ? ` width="${i.width}"` : ""}>`;

/** The section SHOTS_HEADING: every counted sub PR with its images, NO_CHANGE, or how to put them in. */
export function shotsSection(s: ShotsState, before: { repo: string; number: number }[]): string {
  const lines = [
    SHOTS_HEADING,
    "",
    `親の Issue に \`ui-ux\` があるので、main に入った sub PR の本文から、スクリーンショットをここに並べます（#809）。画面を変えた sub PR は本文に画像（\`![説明](URL)\` か \`<img>\`）を貼り、画面を変えない sub PR は \`${NO_CHANGE}\` の行を書きます。どちらも無い sub PR があるあいだ、\`epic-acceptance\` は通りません。sub PR の本文はマージのあとでも直せます。直すと、bot が次にこの PR を作り直したとき（10 分ごとの見直しでも）読み直します。`,
  ];
  if (s.pulls.length === 0) lines.push("", "main に入った sub PR は、まだありません。");
  for (const p of s.pulls) {
    const title = p.title ? `：${escapeHtml(p.title)}` : "";
    lines.push("", `### ${link(p)}${title}`, "");
    if (p.images.length > 0) {
      lines.push(p.images.map(imageTag).join("\n"));
      const rest = p.count - p.images.length;
      if (rest > 0) lines.push("", `ほかに ${rest} 枚あります（https の画像のほか、${MAX_SHOWN} 枚より後のものは sub PR の本文で見てください）。`);
      if (p.none) lines.push("", `本文に \`${NO_CHANGE}\` の行もあります。`);
    } else if (p.count > 0) lines.push(`本文に画像が ${p.count} 枚あります（https でないので、ここには出しません）。`);
    else if (p.none) lines.push(NO_CHANGE);
    else if (isShotsExempt(p.repo)) lines.push(`画像も \`${NO_CHANGE}\` もありません。${p.repo} の sub PR には求めないので、\`epic-acceptance\` は止めません（#1084）。`);
    else lines.push(`**画像も \`${NO_CHANGE}\` もありません。** ${link(p)} の本文に、スクリーンショット（\`![説明](URL)\` か \`<img>\`）か、画面を変えないなら \`${NO_CHANGE}\` の行を書いてください。`);
  }
  if (before.length > 0) lines.push("", `この決まりが main に入る前に main に入ったので、数えない sub PR：${before.map(link).join("・")}`);
  lines.push("", shotsComment(s));
  return lines.join("\n");
}
