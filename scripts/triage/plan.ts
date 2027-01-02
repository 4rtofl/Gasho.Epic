// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The parts of the labeling bot (4rtofl/Gasho.Epic#618) that decide things without touching GitHub: what the issue
// form declares (the size of the change, and whether the official site's text changes), which labels and issue type that
// leads to, and which of them a person already chose. No AI: the person who opens the issue declares, and this reads it.
// The bot opens no sub-issues: the person who takes the work on opens them (#461). main.ts does the rest. Tested in
// plan.test.ts.

import { BETA_LABEL, formField, verdictOf } from "../beta/plan.ts";
import { SITE_LABEL, SITE_REPO } from "../epic/plan.ts";

export const OWNER = "4rtofl";
export const EPIC = "Gasho.Epic";
/** The hidden marker of the bot's own comments. */
export const MARKER = "<!-- gasho-triage -->";

/** The questions of the issue forms (change.yml, bug.yml) and of a judge issue's body (scripts/beta/plan.ts). */
export const SIZE_FIELD = "変更の大きさ";
export const SITE_FIELD = "サイト記載内容の変更";
/** A question only bug.yml asks: how the bot tells a bug from a change. */
export const BUG_FIELD = "起きたこと";

export type Bump = "major" | "minor" | "patch";
export const BUMP_ORDER: Bump[] = ["major", "minor", "patch"];
/** The bump:* labels, as made in Gasho.Epic; the bot makes the same in a repository that lacks one. */
export const BUMPS: Record<Bump, { label: string; color: string; description: string; what: string }> = {
  major: { label: "bump:major", color: "B60205", description: "大型の変更（言語・フレームワークの刷新など）。版の x を上げる", what: "大型の変更" },
  minor: { label: "bump:minor", color: "0E8A16", description: "機能の追加。版の y を上げる", what: "機能の追加" },
  patch: { label: "bump:patch", color: "C5DEF5", description: "軽微な修正。版の z を上げる。sub PR は自動でマージする", what: "軽微な修正" },
};

/** The label of a change the official site describes (#1761): the Epic bot reads it (scripts/epic/site.ts). */
export const SITE = { label: SITE_LABEL, color: "D4C5F9", description: "公式サイトの説明も直す。4rtofl/Gasho の sub-issue と PR がそろうまで、Epic の PR は通らない（#1761）" };

/**
 * Whether a sub-issue in the repository gets its parent's bump:*. Not one in 4rtofl/Gasho (#1761): the site has no
 * version, and the App may not be installed there.
 */
export const takesBump = (repo: string) => repo !== SITE_REPO;

export type Size = "Feature" | "patch" | "nitpick";
export const SIZES: Size[] = ["Feature", "patch", "nitpick"];
export type IssueType = "Feature" | "Bug" | "Task";

/** What the issue declares. A field missing from the body is `undefined`; one with a value the bot cannot read is "unreadable". */
export interface Declaration {
  size: Size | "unreadable" | undefined;
  site: boolean | "unreadable" | undefined;
}

/**
 * Reads one answer: the first word, as the form's options start with it (`Feature（…）`, `あり（…）`) and as a person
 * writes it by hand in a judge issue's body. Case is ignored for the sizes. `matches` gives the value of each word.
 */
function readAnswer<T>(text: string | undefined, matches: [RegExp, T][]): T | "unreadable" | undefined {
  if (text === undefined) return undefined;
  const t = text.trim().replace(/^[`*_\s]+/, "");
  for (const [re, v] of matches) if (re.test(t)) return v;
  return "unreadable";
}

/** The answers in an issue's body (from the form, or written by hand under the same headings). Other headings are read past. */
export function readDeclaration(body: string | null | undefined): Declaration {
  return {
    size: readAnswer<Size>(formField(body, SIZE_FIELD), [
      [/^feature(?![a-z])/i, "Feature"],
      [/^patch(?![a-z])/i, "patch"],
      [/^nitpick(?![a-z])/i, "nitpick"],
    ]),
    site: readAnswer<boolean>(formField(body, SITE_FIELD), [
      [/^あり(?!ませ)/, true],
      [/^なし/, false],
    ]),
  };
}

/** Whether the issue declares its size in the new form (#618): what makes it a parent waiting for its Epic pull request. */
export function declaresSize(body: string | null | undefined): boolean {
  const s = readDeclaration(body).size;
  return s !== undefined && s !== "unreadable";
}

/** The bump and issue type a size leads to (#610): a patch is a Bug in a bug report and a Task otherwise. */
export function classify(size: Size, bug: boolean): { bump: Bump; issueType: IssueType; beta: boolean } {
  switch (size) {
    case "Feature":
      return { bump: "minor", issueType: "Feature", beta: true };
    case "patch":
      return { bump: "patch", issueType: bug ? "Bug" : "Task", beta: false };
    case "nitpick":
      return { bump: "patch", issueType: "Task", beta: false };
  }
}

export interface LabelEvent {
  event: string;
  label?: { name: string } | null;
  actor?: { type?: string } | null;
}

/** The last time the label went on or off, by whom. */
function lastMove(label: string, events: LabelEvent[]): LabelEvent | undefined {
  return events.filter((e) => (e.event === "labeled" || e.event === "unlabeled") && e.label?.name === label).at(-1);
}

/**
 * Whether a person decided the label: the last time it went on or off was not a bot's doing, or it is on with no event
 * (as on an issue from before the bot). Such a label stays as it is.
 */
export function personMoved(label: string, labels: string[], events: LabelEvent[]): boolean {
  const last = lastMove(label, events);
  return last ? last.actor?.type !== "Bot" : labels.includes(label);
}

/**
 * The bump a person chose: among the bump:* labels on the issue, those whose last `labeled` event was not by a bot.
 * The largest if there are several.
 */
export function humanBump(labels: string[], events: LabelEvent[]): Bump | undefined {
  return BUMP_ORDER.find((b) => {
    if (!labels.includes(BUMPS[b].label)) return false;
    const last = events.filter((e) => e.event === "labeled" && e.label?.name === BUMPS[b].label).at(-1);
    return !last || last.actor?.type !== "Bot";
  });
}

/** For an issue's labels, which bump:* labels to take off and whether to put `want` on, so that it alone remains. */
export function bumpLabelChange(labels: string[], want: Bump): { remove: string[]; add?: string } {
  const remove = BUMP_ORDER.filter((b) => b !== want && labels.includes(BUMPS[b].label)).map((b) => BUMPS[b].label);
  return { remove, add: labels.includes(BUMPS[want].label) ? undefined : BUMPS[want].label };
}

export interface IssueInput {
  body: string | null;
  labels: string[];
  events: LabelEvent[];
  /** A judge issue of the Beta flow (#263): `beta` goes on only when its verdict is beta:iterate. */
  judge: boolean;
}

/** What changed that the bot answers: a new issue, an edit of the body (with the body before), a verdict label. */
export type Trigger = { kind: "opened" } | { kind: "edited"; before: string | null } | { kind: "verdict" };

export interface Plan {
  /** The issue's labels afterwards; undefined when they stay. */
  labels?: string[];
  /** The issue type to set; undefined when it stays. */
  issueType?: IssueType;
  /** The bump to put on the open sub-issues, as sync does; undefined when they stay. */
  subBump?: Bump;
  /** The answers the bot could not read: it comments on them and leaves their labels as they are. */
  unreadable: string[];
  /** What the bot did, for the log. */
  notes: string[];
}

/**
 * What the bot does with an issue. It answers only the questions whose answer changed (all of them on a new issue), so
 * that a title edit or a person's relabeling is left alone. A label a person put on or took off stays: a person's
 * bump:* (humanBump), `beta` and `site` (personMoved). The issue type follows the size whenever the size changes.
 */
export function buildPlan(issue: IssueInput, trigger: Trigger): Plan {
  const now = readDeclaration(issue.body);
  const before = trigger.kind === "edited" ? readDeclaration(trigger.before) : undefined;
  const sizeChanged = trigger.kind === "opened" || (trigger.kind === "edited" && now.size !== before!.size);
  const siteChanged = trigger.kind === "opened" || (trigger.kind === "edited" && now.site !== before!.site);
  const plan: Plan = { unreadable: [], notes: [] };
  let labels = [...issue.labels];
  let changed = false;

  if (sizeChanged && now.size === "unreadable") plan.unreadable.push(SIZE_FIELD);
  if (siteChanged && now.site === "unreadable") plan.unreadable.push(SITE_FIELD);

  // The size: bump:*, the issue type and `beta`. A verdict label on a judge issue moves only `beta`.
  const size = now.size === "unreadable" ? undefined : now.size;
  if (size && (sizeChanged || trigger.kind === "verdict")) {
    const bug = formField(issue.body, BUG_FIELD) !== undefined;
    const c = classify(size, bug);
    const v = verdictOf(labels);
    const beta = issue.judge ? v.kind === "one" && v.verdict === "iterate" : c.beta;
    if (trigger.kind !== "verdict") {
      const fixed = humanBump(labels, issue.events);
      const bump = fixed ?? c.bump;
      if (!fixed) {
        const change = bumpLabelChange(labels, bump);
        labels = labels.filter((l) => !change.remove.includes(l));
        if (change.add) labels.push(change.add);
        changed ||= change.remove.length > 0 || change.add !== undefined;
      }
      plan.subBump = bump;
      plan.issueType = c.issueType;
      plan.notes.push(`${SIZE_FIELD}：${size} → ${BUMPS[bump].label}${fixed ? "（人が付けたまま）" : ""}・${c.issueType}`);
    }
    if (!personMoved(BETA_LABEL, labels, issue.events) && labels.includes(BETA_LABEL) !== beta) {
      labels = beta ? [...labels, BETA_LABEL] : labels.filter((l) => l !== BETA_LABEL);
      changed = true;
      plan.notes.push(`${BETA_LABEL}：${beta ? "付ける" : "外す"}`);
    }
  }

  // The site: `site` on for あり, off for なし
  if (siteChanged && typeof now.site === "boolean") {
    if (personMoved(SITE_LABEL, labels, issue.events)) plan.notes.push(`${SITE_LABEL}：人が付け外ししたまま`);
    else if (labels.includes(SITE_LABEL) !== now.site) {
      labels = now.site ? [...labels, SITE_LABEL] : labels.filter((l) => l !== SITE_LABEL);
      changed = true;
      plan.notes.push(`${SITE_LABEL}：${now.site ? "付ける" : "外す"}`);
    }
  }

  if (changed) plan.labels = labels;
  return plan;
}

/** The bot's comment when it could not read an answer: it put no label for it. */
export function renderUnreadableComment(fields: string[]): string {
  const how: Record<string, string> = {
    [SIZE_FIELD]: "`Feature`・`patch`・`nitpick` のどれか",
    [SITE_FIELD]: "`あり`・`なし` のどちらか",
  };
  return [
    MARKER,
    "## ラベル",
    "",
    `本文の${fields.map((f) => `「${f}」`).join("・")}が読めなかったので、そのラベルは付けていません。見出し（\`### ${fields[0]}\` など）の下の行を、次の語で始めてください。本文を直すと、bot が読み直します。`,
    "",
    ...fields.map((f) => `- ${f}：${how[f]}`),
    "",
  ].join("\n");
}
