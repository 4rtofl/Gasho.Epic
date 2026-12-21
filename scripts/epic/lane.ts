// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Which review a bump:minor or bump:major Epic pull request waits for (#215, #216): `review:auto` (the bot's automatic
// review with Claude) or `review:human` (a CODEOWNERS approval, as before). route.ts works out the route from the sub
// PRs; this file keeps it in the pull request's body, reads a person's change of the label and the automatic review's
// answer, and says what `epic-acceptance` waits for. No GitHub here: main.ts and review.ts do the reading and writing.
//
// The lanes move one way only by themselves: none → auto or human, auto → human. Only a person moves human → auto, by
// putting `review:auto` on in place of `review:human`. While the automatic side is off (the repository variable
// EPIC_AUTO_REVIEW is not `on`), `review:auto` still waits for a CODEOWNERS approval, and the automatic review only writes
// its answer on the pull request, to be compared with the person's.

import { createHash } from "node:crypto";
import type { Acceptance, Approval } from "./plan.ts";
import type { Hit, Routing } from "./route.ts";

export type Lane = "auto" | "human";
export const LANES: Record<Lane, { name: string; color: string; description: string }> = {
  auto: { name: "review:auto", color: "0e8a16", description: "Epic の PR：bot の自動レビューで受け入れる（#215）" },
  human: { name: "review:human", color: "d93f0b", description: "Epic の PR：CODEOWNERS の Approve で受け入れる（#215）" },
};

/** The lane of the labels: `review:human` wins over `review:auto`. */
export function laneOf(labels: string[]): Lane | undefined {
  if (labels.includes(LANES.human.name)) return "human";
  if (labels.includes(LANES.auto.name)) return "auto";
  return undefined;
}

/** Whether the automatic side is on: `review:auto` merges on the automatic review's approval. Off unless the variable says `on`. */
export const autoReviewActive = (value: string | undefined) => /^(on|true|1)$/i.test((value ?? "").trim());

/** What the bot keeps in the pull request's body, between runs. */
export interface LaneState {
  /** The head the route was worked out on: it is worked out again when the head changes. */
  head: string;
  routing: Routing;
  /** The sub PRs the route and the automatic review are about (reviewKey). */
  key: string;
  /** The lane label as the bot last left it. */
  label?: Lane;
  /** The lane a person chose by changing the label, and when the bot saw it. */
  person?: Lane;
  personAt?: string;
}

const STATE = "gasho-epic-review";

/** The state as a hidden comment. `<` and `>` are escaped, so that no text in it can close the comment. */
export function stateComment(s: LaneState): string {
  return `<!-- ${STATE} ${JSON.stringify(s).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}

export function parseState(body: string | null | undefined): LaneState | undefined {
  const m = new RegExp(`<!-- ${STATE} (\\{.*?\\}) -->`).exec(body ?? "");
  if (!m) return undefined;
  try {
    const s = JSON.parse(m[1]);
    if (typeof s?.head !== "string" || typeof s?.key !== "string" || typeof s?.routing?.route !== "string") return undefined;
    return s as LaneState;
  } catch {
    return undefined;
  }
}

/** The sub PRs (with the commits they merged as) that a route and an automatic review are about. */
export function reviewKey(pulls: { repo: string; number: number; commit: string }[]): string {
  const text = pulls
    .map((p) => `${p.repo}#${p.number}@${p.commit}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

// ---- The automatic review's answer ----

export type VerdictKind = "approve" | "approve_with_followups" | "human" | "skipped";

export interface AutoVerdict {
  kind: VerdictKind;
  key: string;
  /** When the review was submitted. */
  at: string;
  url?: string;
  /** Why: the reasons for a person, or why the review was skipped. */
  why?: string;
}

const VERDICT = "gasho-epic-auto-review";

/** The hidden line in the automatic review's comment that the bot reads back. */
export function verdictComment(v: { kind: VerdictKind; key: string; head: string }): string {
  return `<!-- ${VERDICT} ${JSON.stringify({ kind: v.kind, key: v.key, head: v.head })} -->`;
}

export interface PullReview {
  id: number;
  user: string;
  userType: string;
  body: string;
  submittedAt: string;
  url?: string;
}

const KINDS: VerdictKind[] = ["approve", "approve_with_followups", "human", "skipped"];

const time = (iso: string | undefined) => (iso ? Date.parse(iso) || 0 : 0);

/**
 * The automatic review's latest answer about these sub PRs (key), from the reviews of the pull request. Only the bot's
 * own reviews count (bot: the login of the bot that opened the pull request): anyone can write a review that looks
 * like one.
 */
export function verdictOf(reviews: PullReview[], bot: string, key: string): AutoVerdict | undefined {
  let latest: AutoVerdict | undefined;
  for (const r of reviews) {
    if (r.user.toLowerCase() !== bot.toLowerCase() || r.userType !== "Bot") continue;
    const m = new RegExp(`<!-- ${VERDICT} (\\{.*?\\}) -->`).exec(r.body);
    if (!m) continue;
    let v: any;
    try {
      v = JSON.parse(m[1]);
    } catch {
      continue;
    }
    if (v?.key !== key || !KINDS.includes(v?.kind)) continue;
    if (!latest || time(r.submittedAt) >= time(latest.at)) latest = { kind: v.kind, key, at: r.submittedAt, url: r.url };
  }
  return latest;
}

const approves = (v: AutoVerdict | undefined) => v?.kind === "approve" || v?.kind === "approve_with_followups";
const sendsToPerson = (v: AutoVerdict | undefined) => v?.kind === "human" || v?.kind === "skipped";

// ---- The lane ----

export interface LaneDecision {
  lane: Lane;
  /** rules: the route; person: a person's label; review: the automatic review sent it to a person (H13); kept: the bot does not move human → auto. */
  by: "rules" | "person" | "review" | "kept";
  person?: Lane;
  personAt?: string;
  /** The automatic review's answer that counts: none from before a person chose the lane. */
  verdict?: AutoVerdict;
}

/**
 * The lane of an Epic pull request. A label that is not the one the bot last left is a person's choice, and stands
 * until a person changes it again (a review:human put on before the bot routed counts too; a review:auto then does not,
 * as the bot may have put it on and stopped before it wrote its state). The automatic review answering "a person", or
 * failing, sends it to a person (H13), unless a person chose auto after that answer; only with the automatic side on.
 * The bot itself never moves a pull request from human to auto.
 */
export function decideLane(o: { routing: Routing; labels: string[]; prev?: LaneState; verdict?: AutoVerdict; now: string; active: boolean }): LaneDecision {
  const current = laneOf(o.labels);
  let person = o.prev?.person;
  let personAt = o.prev?.personAt;
  const changed = o.prev?.label !== undefined ? current !== o.prev.label : current === "human";
  if (changed) {
    person = current;
    personAt = current ? o.now : undefined;
  }
  const verdict = o.verdict && time(o.verdict.at) > time(personAt) ? o.verdict : undefined;
  const keep = { person, personAt, verdict };
  if (person === "human") return { lane: "human", by: "person", ...keep };
  // While the automatic side runs side by side only, its answer is written down and changes no label.
  if (o.active && sendsToPerson(verdict)) return { lane: "human", by: "review", ...keep };
  if (person === "auto") return { lane: "auto", by: "person", ...keep };
  if (o.prev?.label === "human") return { lane: "human", by: "kept", ...keep };
  return { lane: o.routing.route, by: "rules", ...keep };
}

/** Whether the automatic review is to run: the lane is auto, out of draft, and no answer counts for these sub PRs yet. */
export const needsAutoReview = (d: LaneDecision, draft: boolean) => d.lane === "auto" && !draft && d.verdict === undefined;

/** Whether the bot asks the code owners for a review: always but for review:auto with the automatic side on. */
export const asksOwners = (lane: Lane, active: boolean) => lane === "human" || !active;

function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * `epic-acceptance` once every sub-issue is on main (sub is success), from the gate of the approval (gated: gate() in
 * plan.ts). review:human, and review:auto while the automatic side is off, wait for the code owners as before. With it
 * on, review:auto passes on the automatic review's approval (a code owner's approval passes too).
 */
export function laneGate(sub: Acceptance, gated: Acceptance, d: LaneDecision, o: { active: boolean; approval: Approval }): Acceptance {
  if (sub.state !== "success") return sub;
  const tag = LANES[d.lane].name + (d.lane === "auto" && !o.active ? "（試し）" : "");
  if (d.lane === "auto" && o.active && o.approval.kind !== "changes_requested") {
    if (o.approval.kind === "approved") return { state: "success", description: clip(`${tag}：@${o.approval.by} が Approve した`) };
    if (approves(d.verdict)) return { state: "success", description: clip(`${tag}：自動レビューが approve した（${sub.description}）`) };
    return { state: "pending", description: clip(`${tag}：自動レビューを待つ`) };
  }
  return { state: gated.state, description: clip(`${tag}：${gated.description}`) };
}

// ---- The section of the pull request's body ----

const code = (s: string) => `\`${s.replaceAll("`", "'")}\``;
const hitLine = (h: Hit, points: boolean) =>
  `- ${h.id} ${h.label}${points ? `：${(h.points ?? 0) > 0 ? "+" : ""}${h.points ?? 0}` : ""}${h.detail.length ? `（${h.detail.map(code).join("、")}）` : ""}`;

const VERDICT_TEXT: Record<VerdictKind, string> = {
  approve: "approve",
  approve_with_followups: "approve と追いかけの Issue",
  human: "人に回す",
  skipped: "できなかった（人のレビューに回す）",
};

/** The section 「レビューの振り分け」: what hit, the points and the threshold, the lane and what it waits for. */
export function laneSection(state: LaneState, d: LaneDecision, o: { active: boolean; owners: string[] }): string {
  const r = state.routing;
  const lines = ["## レビューの振り分け", ""];
  const result = r.route === "human" ? "人のレビュー" : "自動レビュー";
  lines.push(
    `決まった規則（[\`scripts/epic/rules.ts\`](https://github.com/4rtofl/Gasho.Epic/blob/main/scripts/epic/rules.ts)）で、sub PR の差分（「一緒に出るほかの変更」の PR も含む）から振り分けました（コミット \`${state.head.slice(0, 7)}\` のとき。head が変わると決め直します）。規則の答えは**${result}**です。`,
    "",
  );
  if (r.hard.length > 0) {
    lines.push("必須の条件（1 つでも当たれば人）：", "");
    for (const h of r.hard) lines.push(hitLine(h, false));
    lines.push("");
  } else lines.push("必須の条件（H1〜H12・H14）には当たりません。", "");
  lines.push(`点数：合計 **${r.total} 点**（${r.threshold} 点以上で人）`, "");
  for (const h of r.score) lines.push(hitLine(h, true));
  if (r.score.length > 0) lines.push("");

  const label = code(LANES[d.lane].name);
  const why = {
    rules: "規則の答えのとおり",
    person: "人がラベルを付け替えたので、それに従う",
    review: "自動レビューが人に回した（H13）",
    kept: "前に人のレビューにしたので、そのまま（bot は自動へ戻さない）",
  }[d.by];
  lines.push(`今は ${label} です（${why}）。`);
  if (d.verdict) lines.push(`自動レビューの答え：**${VERDICT_TEXT[d.verdict.kind]}**${d.verdict.url ? `（[レビュー](${d.verdict.url})）` : ""}。`);
  const owners = o.owners.length ? o.owners.map((u) => `@${u}`).join("・") : "CODEOWNERS";
  if (d.lane === "human") lines.push(`待っているもの：今の中身への CODEOWNERS（${owners}）の Approve。`);
  else if (o.active) lines.push("待っているもの：bot の自動レビューの approve（CODEOWNERS の Approve でも通ります）。");
  else {
    lines.push(
      `待っているもの：今の中身への CODEOWNERS（${owners}）の Approve。自動の側を試しに並べて走らせている間は、\`review:auto\` でも Approve を待ち、自動レビューの答えはコメントにだけ出ます。`,
    );
  }
  lines.push(
    "",
    `振り分けを変えるときは、ラベルを付け替えます：\`${LANES.human.name}\` で人のレビュー、\`${LANES.auto.name}\` で自動レビュー。bot は人の付け替えに従い、自分で人から自動へは変えません。`,
    "",
    stateComment(state),
  );
  return lines.join("\n");
}

// ---- What happened on the pull request (H12) ----

/** The query for historyOf: the labels ever put on, the pushes and the comments, the last 100 of each. */
export const HISTORY_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      labels: timelineItems(itemTypes: [LABELED_EVENT], last: 100) { nodes { ... on LabeledEvent { label { name } } } }
      pushes: timelineItems(itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT, PULL_REQUEST_COMMIT], last: 100) {
        nodes {
          __typename
          ... on HeadRefForcePushedEvent { actor { login __typename } }
          ... on PullRequestCommit { commit { author { name user { login } } } }
        }
      }
      talk: timelineItems(itemTypes: [ISSUE_COMMENT, PULL_REQUEST_REVIEW], last: 100) {
        nodes {
          __typename
          ... on IssueComment { author { login __typename } }
          ... on PullRequestReview { state author { login __typename } }
        }
      }
    }
  }
}`;

const isBotName = (name: string | undefined) => !!name && /\[bot\]$/i.test(name);

/**
 * H12 from the pull request's timeline (HISTORY_QUERY): `hold` was put on at some time, someone but a bot pushed to
 * epic/<n> (a force push, or a commit someone else wrote), or someone but a bot commented (a comment, or a review that
 * comments or asks for changes; an approval is not a comment).
 */
export function historyOf(pull: any): { hold: boolean; pushers: string[]; commenters: string[] } {
  const hold = (pull?.labels?.nodes ?? []).some((n: any) => n?.label?.name === "hold");
  const pushers = new Set<string>();
  for (const n of pull?.pushes?.nodes ?? []) {
    if (n?.__typename === "HeadRefForcePushedEvent") {
      if (n.actor && n.actor.__typename !== "Bot") pushers.add(n.actor.login);
    } else if (n?.__typename === "PullRequestCommit") {
      const a = n.commit?.author;
      const who = a?.user?.login ?? a?.name;
      if (who && !isBotName(who)) pushers.add(who);
    }
  }
  const commenters = new Set<string>();
  for (const n of pull?.talk?.nodes ?? []) {
    const a = n?.author;
    if (!a || a.__typename === "Bot" || isBotName(a.login)) continue;
    if (n.__typename === "IssueComment" || (n.__typename === "PullRequestReview" && (n.state === "COMMENTED" || n.state === "CHANGES_REQUESTED"))) commenters.add(a.login);
  }
  return { hold, pushers: [...pushers].sort(), commenters: [...commenters].sort() };
}
