// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The job summary "ATDD" (#2310). Names of tests and files, and what a test said, are the pull request's: they are put so
// that they make no tag, no row and no line of their own.

import type { Row } from "./red-green.ts";

export type Outcome = "検出" | "生存" | "実行不能" | "時間切れ";

/** A change that was tried. */
export interface Tried {
  path: string;
  line: number;
  from: string;
  to: string;
  outcome: Outcome;
  detail: string;
  seconds: number;
}

/** What a part of the summary says: what it did (rows), or why it did nothing. */
export type Part<T> = { kind: "done"; rows: T[]; note?: string } | { kind: "out" | "not"; why: string };

export interface Report {
  base: string;
  red?: string;
  head: string;
  redGreen: Part<Row>;
  redGreenSeconds: number;
  mutation: Part<Tried>;
  mutationSeconds: number;
}

const MAX_ROWS = 100;
const MAX_TEXT = 200;

export function cell(text: string, max = MAX_TEXT): string {
  const line = text.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
  const short = line.length > max ? `${line.slice(0, max - 1)}…` : line;
  return short.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\\`*_[\]|~]/g, "\\$&");
}
export const code = (text: string) => `\`${text.replace(/[`\s\u0000-\u001f\u007f]/g, "?").replace(/\|/g, "\\|")}\``;
const seconds = (n: number) => `${n.toFixed(1)} 秒`;

const table = (head: string[], rows: string[][]) => [
  `| ${head.join(" | ")} |`,
  `|${head.map(() => "---|").join("")}`,
  ...rows.slice(0, MAX_ROWS).map((r) => `| ${r.join(" | ")} |`),
  ...(rows.length > MAX_ROWS ? ["", `ほか ${rows.length - MAX_ROWS} 件は、ログにある`] : []),
];

const OUT = "➖ 対象外";

export function redGreenVerdict(p: Part<Row>): string {
  if (p.kind === "out") return OUT;
  return p.kind === "done" && p.rows.length > 0 && p.rows.every((r) => r.reason === "確かめた") ? "✅ 確かめた" : "⚠️ 成功と数えない";
}

export function mutationVerdict(p: Part<Tried>): string {
  if (p.kind !== "done") return p.kind === "out" ? OUT : "⚠️ 試していない";
  return (["検出", "生存", "実行不能", "時間切れ"] as const).map((o) => `${o} ${p.rows.filter((r) => r.outcome === o).length}`).join("・");
}

function counts(rows: Row[]): string {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.reason, (by.get(r.reason) ?? 0) + 1);
  return [...by].map(([reason, n]) => `${reason} ${n}`).join("・");
}

export function render(r: Report): string {
  const rg = r.redGreen;
  const mt = r.mutation;
  return [
    "# ATDD",
    "",
    "報告だけの確認です。このチェックが通っても、報告を書けたことしか表しません。結果の読み方は、Gasho.Epic の CONTRIBUTING.md の「試験の妥当性を確かめる（ATDD）」にあります。",
    "",
    "## Red–Green",
    "",
    `**判定：${redGreenVerdict(rg)}**`,
    "",
    `わけ：${rg.kind === "done" ? counts(rg.rows) || "試験 0 件。足した試験も、実装前に落ちた試験もない" : rg.why}`,
    "",
    `- main から分かれた所：${code(r.base)}`,
    `- 実装前（Red）：${r.red ? code(r.red) : "なし"}`,
    `- 実装後（Green）：${code(r.head)}`,
    `- 所要時間：${seconds(r.redGreenSeconds)}`,
    ...(rg.kind === "done" && rg.rows.length > 0
      ? ["", ...table(["試験", "実装前", "実装後", "判定", "落ちたときの文"], rg.rows.map((w) => [`${code(w.file)}${w.name === undefined ? "" : ` ${cell(w.name)}`}`, w.red, w.green, w.reason, cell(w.message)]))]
      : []),
    "",
    "## ミューテーションテスト",
    "",
    `**判定：${mutationVerdict(mt)}**`,
    "",
    ...(mt.kind === "done" ? (mt.note ? [mt.note, ""] : []) : [`わけ：${mt.why}`, ""]),
    `- 対象のコミット：${code(r.head)}`,
    `- 所要時間：${seconds(r.mutationSeconds)}`,
    ...(mt.kind === "done" ? ["", ...table(["場所", "変異", "結果", "理由", "所要時間"], mt.rows.map((m) => [code(`${m.path}:${m.line}`), `${code(m.from)} → ${code(m.to)}`, m.outcome, cell(m.detail), seconds(m.seconds)]))] : []),
    "",
  ].join("\n");
}
