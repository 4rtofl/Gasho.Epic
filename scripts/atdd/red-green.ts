// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Red–Green (#2310): the same tests, before the implementation and after it. A test counts when it failed for what it
// checks at the commit of tests, has not changed since, and passes at the head. What cannot be told is never a success.

import type { Line } from "./reporter.ts";
import type { Run } from "./run.ts";

export type Reason =
  | "確かめた"
  | "実装前から成功"
  | "想定外の失敗"
  | "実装後に失敗"
  | "実行していない"
  | "試験 0 件"
  | "途中で試験が変わった"
  | "先行コミットなし"
  | "ビルド失敗"
  | "時間切れ";

/** A test, or a file of tests (name: undefined) about which there is no more to say. */
export interface Row {
  file: string;
  name?: string;
  red: string;
  green: string;
  reason: Reason;
  message: string;
}

export interface Target {
  path: string;
  /** Why it cannot be compared, known from the history alone. */
  unfit?: "途中で試験が変わった" | "先行コミットなし";
  /** What makes it unfit, such as the file that changed. */
  detail?: string;
  /** The lines the pull request adds to it. */
  added: Set<number>;
}

const STATE = { pass: "成功", fail: "失敗", skip: "飛ばした" } as const;
const NONE = "—";

/** By name; tests of the same name are told apart by their order. */
function byName(run: Run, file: string): Map<string, Line> {
  const out = new Map<string, Line>();
  for (const l of run.tests) {
    if (l.file !== file) continue;
    let key = l.name;
    for (let n = 2; out.has(key); n++) key = `${l.name} (${n})`;
    out.set(key, l);
  }
  return out;
}

/** What to say of a target, from its runs at the commit of tests and at the head. `file`: its path in each. */
export function compare(t: Target, red: Run, green: Run, file: { red: string; green: string }): Row[] {
  const whole = (reason: Reason, message = ""): Row[] => [{ file: t.path, red: NONE, green: NONE, reason, message }];
  if (t.unfit) return whole(t.unfit, t.detail);
  const before = byName(red, file.red);
  const after = byName(green, file.green);
  const unloaded = { red: red.broken.find((l) => l.file === file.red), green: green.broken.find((l) => l.file === file.green) };
  if (unloaded.red && before.size === 0) return whole("ビルド失敗", `実装前：${unloaded.red.message}`);
  if (unloaded.green && after.size === 0) return whole("ビルド失敗", `実装後：${unloaded.green.message}`);
  if ((red.timedOut && before.size === 0) || (green.timedOut && after.size === 0)) return whole("時間切れ");

  const rows: Row[] = [];
  for (const name of new Set([...after.keys(), ...before.keys()])) {
    const b = before.get(name);
    const a = after.get(name);
    // One that was there before the pull request, and that the implementation makes no difference to, is not looked at.
    if (!t.added.has((a ?? b)!.line) && b?.state !== "fail") continue;
    const row = (reason: Reason, message = "") => rows.push({ file: t.path, name, red: b ? STATE[b.state] : NONE, green: a ? STATE[a.state] : NONE, reason, message });
    if ((!b && red.timedOut) || (!a && green.timedOut)) row("時間切れ");
    else if (!b || !a || b.state === "skip" || a.state === "skip") row("実行していない");
    else if (a.state === "fail") row("実装後に失敗", a.message);
    else if (b.state === "pass") row("実装前から成功");
    else if (!b.assertion) row("想定外の失敗", b.message);
    else row("確かめた", b.message);
  }
  return rows;
}
