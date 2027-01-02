// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The job ATDD (.github/workflows/atdd.yml, #2310): whether the tests of a pull request tell a wrong implementation from
// a right one. It runs the tests written first before the implementation and after it (Red–Green, red-green.ts), and, when
// the usual tests pass, tries small wrong changes on the lines the pull request changed (mutants.ts).
//
// It only reports: it writes the job summary and ends well whatever it finds. In a repository whose rules name no check
// but `epic-approved`, the bot waits for every check of a sub PR (scripts/epic/premerge.ts, checksOf), so a failure here
// would stop the sub PR. The other repositories of Gasho have a job of the same name that says the same things.
//
// It runs in the repository the pull request is in, with its whole history, and works in worktrees of the commits it
// compares. Environment: GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY, and for the tests ATDD_TOTAL_SECONDS and ATDD_RUN_SECONDS.

import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { mapOfBody } from "../epic/tests-map.ts";
import { Repo, SUITES, reads, suitesOf, type Change, type Kind, type Suite } from "./changes.ts";
import { mutantsOf, mutated, type Mutant } from "./mutants.ts";
import { compare, type Row, type Target } from "./red-green.ts";
import { cell, code, mutationVerdict, redGreenVerdict, render, type Part, type Report, type Tried } from "./report.ts";
import { Clock, install, logged, runTests, type Run } from "./run.ts";

/** The changes tried at most. */
const MOST = 5;

/** Why there is nothing to run, from the kinds of the files. */
function outside(changes: Change[]): string {
  const of = (k: Kind) => changes.filter((c) => c.kind === k);
  const other = of("other");
  if (changes.length === 0) return "変更がない";
  if (other.length > 0) return `未対応の種類のファイルの変更（試すのは \`npm test\` が確かめる TypeScript だけ）：${other.slice(0, 10).map((c) => code(c.path)).join("・")}${other.length > 10 ? ` ほか ${other.length - 10} 件` : ""}`;
  if (of("test").length + of("support").length > 0) return "試験だけの変更";
  if (of("document").length === 0) return "submodule の更新だけの変更";
  return of("submodule").length === 0 ? "文書だけの変更" : "文書と submodule の更新だけの変更";
}

/** The reasons the body gives for having no test, when it gives one for every condition. */
function skips(body: string): string[] {
  const { items } = mapOfBody(body);
  return items.every((i) => i.skip !== undefined) ? items.map((i) => i.skip!) : [];
}

/** The tests of a pull request and whether the history lets them be compared. */
function targetsOf(repo: Repo, base: string, red: string | undefined, head: string, changes: Change[]): Target[] {
  const files = new Set(repo.files(head));
  const moved = red ? repo.changes(red, head).filter((c) => c.kind === "support") : [];
  return changes
    .filter((c) => c.kind === "test" && !c.deleted)
    .map(({ path }): Target => {
      const t: Target = { path, added: repo.addedLines(base, head, path) };
      const first = red && repo.blob(red, path);
      if (!first || first === repo.blob(base, path)) return { ...t, unfit: "先行コミットなし", detail: red ? "試験を先に足したコミットに、この試験の変更がない" : "実装より先に、試験だけを足したコミットがない" };
      if (first !== repo.blob(head, path)) return { ...t, unfit: "途中で試験が変わった", detail: "試験を先に足したコミットのあとで変わった" };
      const used = reads(repo, head, path, files);
      const helper = moved.find((c) => !c.path.endsWith(".ts") || used.has(c.path));
      return helper ? { ...t, unfit: "途中で試験が変わった", detail: `試験が使うファイルが変わった：${helper.path}` } : t;
    });
}

/** The folders of the commits at work, with the dependencies of the packages asked for. */
class Trees {
  readonly repo: Repo;
  readonly clock: Clock;
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "atdd-")));
  readonly made = new Map<string, string>();
  readonly installed = new Set<string>();
  constructor(repo: Repo, clock: Clock) {
    this.repo = repo;
    this.clock = clock;
  }
  async folder(commit: string, suite: Suite): Promise<string> {
    let tree = this.made.get(commit);
    if (!tree) {
      tree = join(this.root, String(this.made.size));
      this.repo.git("worktree", "add", "--quiet", "--detach", tree, commit);
      this.made.set(commit, tree);
    }
    const dir = join(tree, suite.dir);
    if (!this.installed.has(dir) && existsSync(join(dir, "package-lock.json")) && this.clock.limit() > 0) await install(dir, this.clock.limit());
    this.installed.add(dir);
    return dir;
  }
  remove() {
    for (const tree of this.made.values()) this.repo.git("worktree", "remove", "--force", tree);
    rmSync(this.root, { recursive: true, force: true });
  }
}

interface Candidate extends Mutant {
  path: string;
  source: string;
}

/** The changes to try, the boundaries first, and the files that could not be read. */
function candidatesOf(repo: Repo, base: string, head: string, changes: Change[]): { all: Candidate[]; unread: string[] } {
  const all: Candidate[] = [];
  const unread: string[] = [];
  for (const { path } of changes.filter((c) => c.kind === "source" && !c.deleted)) {
    const source = repo.text(head, path);
    try {
      all.push(...mutantsOf(source, repo.addedLines(base, head, path)).map((m) => ({ ...m, path, source })));
    } catch {
      unread.push(path);
    }
  }
  return { all: all.sort((a, b) => a.order - b.order), unread };
}

async function main() {
  const began = performance.now();
  const clock = new Clock(Number(process.env.ATDD_TOTAL_SECONDS ?? 25 * 60), Number(process.env.ATDD_RUN_SECONDS ?? 8 * 60));
  const pull = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, "utf8")).pull_request as { body: string | null; base: { sha: string }; head: { sha: string } };
  const head = pull.head.sha;
  const repo = new Repo(process.cwd());
  const report: Report = { base: pull.base.sha, head, redGreen: { kind: "not", why: "" }, redGreenSeconds: 0, mutation: { kind: "not", why: "" }, mutationSeconds: 0 };
  const trees = new Trees(repo, clock);
  try {
    await check(repo, trees, clock, pull.body ?? "", report);
  } catch (e) {
    console.log(`::warning title=ATDD::確認を終えられなかった。ログを見る`);
    console.error(e);
    const why = `実行不能：${cell(e instanceof Error ? e.message : String(e))}`;
    for (const part of ["redGreen", "mutation"] as const) if (report[part].kind === "not" && report[part].why === "") report[part] = { kind: "not", why };
  } finally {
    trees.remove();
  }
  const total = (performance.now() - began) / 1000;
  report.redGreenSeconds = Math.max(0, total - report.mutationSeconds);
  const text = render(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  // No API gives the job summary: an agent reads it in the log (gh run view --log).
  logged(text);
  console.log(`::notice title=ATDD::Red–Green：${redGreenVerdict(report.redGreen)}／ミューテーションテスト：${mutationVerdict(report.mutation)}（Summary に詳しく）`);
}

async function check(repo: Repo, trees: Trees, clock: Clock, body: string, report: Report) {
  const { head } = report;
  const base = repo.mergeBase(report.base, head);
  if (!base) {
    const why = "履歴不足：main から分かれた所のコミットを読めない";
    report.redGreen = { kind: "not", why };
    report.mutation = { kind: "not", why };
    return;
  }
  report.base = base;
  const changes = repo.changes(base, head);
  const tested = changes.some((c) => c.kind === "test" && !c.deleted);
  const reasons = skips(body);
  let targets: Target[] = [];
  if (tested) {
    report.red = repo.testsFirst(base, head);
    targets = targetsOf(repo, base, report.red, head, changes);
  } else if (!changes.some((c) => c.kind === "source" || c.kind === "other")) report.redGreen = { kind: "out", why: outside(changes) };
  else if (reasons.length > 0) report.redGreen = { kind: "out", why: `試験にしない：${reasons.map((r) => cell(r)).join("／")}` };
  else if (!changes.some((c) => c.kind === "source")) report.redGreen = { kind: "out", why: outside(changes) };
  else report.redGreen = { kind: "not", why: "試験 0 件：実装を変えたのに、変えた試験がない（試験にしないわけも、本文に無い）" };

  const { all, unread } = candidatesOf(repo, base, head, changes);
  const source = changes.some((c) => c.kind === "source");
  if (all.length === 0) {
    if (unread.length > 0) report.mutation = { kind: "not", why: `実行不能：読めない実装がある：${unread.map(code).join("・")}` };
    else report.mutation = { kind: "out", why: source ? "変えた行に、変異する比較・論理の演算・真偽の値がない" : outside(changes) };
  }

  // The tests before the implementation, then after it. Where changes are to be tried, all the tests of the package run at
  // the head: they are the usual run that has to pass first.
  const fit = targets.filter((t) => !t.unfit);
  const usual: Run[] = [];
  const rows: Row[] = [];
  const files = repo.files(head);
  for (const suite of SUITES.filter((s) => files.some((f) => s.tests.test(f)))) {
    const mine = fit.filter((t) => suite.tests.test(t.path));
    const whole = all.some((m) => suite.sources.test(m.path));
    if (mine.length === 0 && !whole) continue;
    const paths = mine.map((t) => relative(suite.dir, t.path));
    const red: Run = mine.length > 0 ? await runTests(await trees.folder(report.red!, suite), paths, clock.limit()) : await runTests("", [], 0);
    const at = await trees.folder(head, suite);
    const green = await runTests(at, whole ? [suite.glob] : paths, clock.limit());
    if (whole) usual.push(green);
    for (const [i, t] of mine.entries()) rows.push(...compare(t, red, green, { red: join(await trees.folder(report.red!, suite), paths[i]), green: join(at, paths[i]) }));
  }
  if (tested) {
    const none: Run = { tests: [], broken: [], timedOut: false, ok: false, seconds: 0 };
    for (const t of targets) if (t.unfit) rows.push(...compare(t, none, none, { red: "", green: "" }));
    report.redGreen = { kind: "done", rows };
  }
  if (all.length > 0) {
    const from = performance.now();
    report.mutation = await mutate(repo, trees, clock, head, all, usual);
    report.mutationSeconds = (performance.now() - from) / 1000;
  }
}

async function mutate(repo: Repo, trees: Trees, clock: Clock, head: string, all: Candidate[], usual: Run[]): Promise<Part<Tried>> {
  if (usual.some((r) => r.timedOut)) return { kind: "not", why: "時間切れ：通常の試験が終わらなかった" };
  const failed = usual.flatMap((r) => [...r.tests.filter((l) => l.state === "fail"), ...r.broken]);
  if (failed.length > 0 || usual.some((r) => !r.ok)) return { kind: "not", why: `通常の試験が落ちた：${failed.slice(0, 5).map((l) => cell(l.name)).join("・")}${failed.length > 5 ? ` ほか ${failed.length - 5} 件` : ""}` };
  if (usual.every((r) => r.tests.every((l) => l.state !== "pass"))) return { kind: "not", why: "通常の試験が 0 件" };

  const files = new Set(repo.files(head));
  const tests = [...files].filter((f) => SUITES.some((s) => s.tests.test(f)));
  const read = new Map(tests.map((f) => [f, reads(repo, head, f, files)]));
  // One that does not end is stopped after twice what all the tests took.
  const most = (usual.reduce((n, r) => n + r.seconds, 0) * 2 + 30) * 1000;
  const rows: Tried[] = [];
  for (const m of all.slice(0, MOST)) {
    const from = performance.now();
    const row = { path: m.path, line: m.line, from: m.from, to: m.to, outcome: "生存" as Tried["outcome"], detail: "", seconds: 0 };
    rows.push(row);
    const suites = suitesOf({ path: m.path, kind: "source" }).map((suite) => ({ suite, files: tests.filter((f) => suite.tests.test(f) && read.get(f)!.has(m.path)).map((f) => relative(suite.dir, f)) }));
    const count = suites.reduce((n, s) => n + s.files.length, 0);
    if (count === 0) {
      row.outcome = "実行不能";
      row.detail = "この実装を読む試験がない";
      continue;
    }
    row.detail = `試験のファイル ${count} 個がすべて通った`;
    for (const { suite, files: related } of suites) {
      if (related.length === 0) continue;
      const dir = await trees.folder(head, suite);
      const file = join(trees.made.get(head)!, m.path);
      writeFileSync(file, mutated(m.source, m));
      const run = await runTests(dir, related, clock.limit(most), true).finally(() => writeFileSync(file, m.source));
      const noticed = run.tests.find((l) => l.state === "fail");
      if (noticed) [row.outcome, row.detail] = ["検出", noticed.name];
      else if (run.timedOut) [row.outcome, row.detail] = ["時間切れ", "試験が終わらないか、残り時間がない"];
      else if (!run.ok) [row.outcome, row.detail] = ["実行不能", run.broken[0]?.message ?? "試験を動かせない"];
      else continue;
      break;
    }
    row.seconds = (performance.now() - from) / 1000;
  }
  return { kind: "done", rows, note: `変えた行の候補 ${all.length} 件のうち ${rows.length} 件を試した。通常の試験は通っている（${usual.reduce((n, r) => n + r.seconds, 0).toFixed(1)} 秒）。` };
}

await main();
