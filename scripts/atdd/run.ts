// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Runs tests of a pull request and reads what came of each (reporter.ts). The tests are the pull request's code: they get
// none of the job's variables (a token, the file of the job summary), and what they print reaches the log only behind a
// mark, so that the runner takes none of it for a command.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Line } from "./reporter.ts";

const REPORTER = fileURLToPath(new URL("./reporter.ts", import.meta.url));
const KEPT = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ", "CI"];

export interface Run {
  tests: Line[];
  /** Files that could not be loaded, or that failed besides their tests. */
  broken: Line[];
  /** It was stopped for the time. */
  timedOut: boolean;
  /** It ended by itself, and no test or file failed. */
  ok: boolean;
  seconds: number;
}

/** When all there is to do must be done, and how long one run may take. */
export class Clock {
  readonly end: number;
  readonly each: number;
  constructor(total: number, each: number) {
    this.end = performance.now() + total * 1000;
    this.each = each * 1000;
  }
  /** The time in ms the next run may take; 0 when none is left. */
  limit(most = this.each): number {
    return Math.max(0, Math.min(most, this.each, this.end - performance.now()));
  }
}

const env = () => Object.fromEntries(KEPT.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));

/** Runs a command in a process group of its own, and stops all of the group after `limit` ms, or when `line` says so. */
function group(command: string, args: string[], cwd: string, limit: number, line?: (text: string) => boolean): Promise<{ code: number | null; timedOut: boolean; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: env(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const stop = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It has ended already.
      }
    };
    let timedOut = false;
    const timer = setTimeout(() => ((timedOut = true), stop()), limit);
    let stderr = "";
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
    createInterface({ input: child.stdout }).on("line", (text) => line?.(text) && stop());
    child.on("error", (e) => (clearTimeout(timer), reject(e)));
    child.on("close", (code) => (clearTimeout(timer), resolve({ code, timedOut, stderr })));
  });
}

/** Text of a pull request's for the log: behind a mark, so that no line of it is a command for the runner. */
export const logged = (text: string) => console.log(text.replace(/\r\n?|\n/g, "\n").replace(/^/gm, "  | "));

/**
 * Runs the tests of the files (or globs) in `cwd`. `bail`: stops at the first test that fails. Node's own time limit is
 * there for when this process is stopped itself, and leaves the group behind.
 */
export async function runTests(cwd: string, files: string[], limit: number, bail = false): Promise<Run> {
  const run: Run = { tests: [], broken: [], timedOut: limit <= 0, ok: false, seconds: 0 };
  if (limit <= 0 || files.length === 0) return run;
  const began = performance.now();
  const ended = await group(process.execPath, ["--test", "--disable-warning=ExperimentalWarning", `--test-reporter=${REPORTER}`, "--test-reporter-destination=stdout", `--test-timeout=${Math.ceil(limit) + 10_000}`, ...files], cwd, limit, (text) => {
    let l: Line;
    try {
      l = JSON.parse(text);
    } catch {
      return false;
    }
    if (l.kind === "test") run.tests.push(l);
    else if (l.state === "fail") run.broken.push(l);
    if (l.state === "fail") logged(`${l.file} ${l.name}\n${l.message}`);
    return bail && l.kind === "test" && l.state === "fail";
  });
  run.timedOut = ended.timedOut;
  run.seconds = (performance.now() - began) / 1000;
  run.ok = ended.code === 0 && !run.timedOut && run.broken.length === 0 && run.tests.every((l) => l.state !== "fail");
  if (ended.code !== 0 && run.tests.length + run.broken.length === 0) logged(ended.stderr);
  return run;
}

/** Puts a package's dependencies in, as its lockfile has them, without running their scripts. */
export async function install(cwd: string, limit: number): Promise<void> {
  const r = await group("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd, limit);
  if (r.code === 0) return;
  logged(r.stderr);
  throw new Error(r.timedOut ? "時間切れ：依存を入れ終わらなかった" : "依存を入れられなかった（npm ci）");
}
