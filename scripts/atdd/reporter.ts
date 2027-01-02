// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The reporter of `node --test` that run.ts reads: a line of JSON for each test. What the tests themselves print is not
// in it, so a test cannot report on another.
//
// Node reports a file that cannot be loaded as one failed test, and a file with no test in it as one that passed, both
// with the file's name. They are told apart here (kind: "file"): neither is a test.

import { resolve } from "node:path";
import type { TestEvent } from "node:test/reporters";

export interface Line {
  kind: "test" | "file";
  file: string;
  /** With the names of the tests and suites it is in. */
  name: string;
  line: number;
  state: "pass" | "fail" | "skip";
  /** It failed for what it checks (an AssertionError), not for something else. */
  assertion: boolean;
  /** Why it failed. */
  message: string;
}

export default async function* (source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  /** The names around the test at hand, by file. */
  const around = new Map<string, string[]>();
  const stderr = new Map<string, string>();
  for await (const e of source) {
    if (e.type === "test:stderr") {
      const file = e.data.file ?? "";
      stderr.set(file, ((stderr.get(file) ?? "") + e.data.message).slice(0, 10_000));
    }
    if (e.type === "test:start") {
      const file = e.data.file ?? "";
      around.set(file, [...(around.get(file) ?? []).slice(0, e.data.nesting), e.data.name]);
    }
    if (e.type !== "test:pass" && e.type !== "test:fail") continue;
    const d = e.data;
    const file = d.file ?? "";
    const error = e.type === "test:fail" ? (e.data.details.error as Error & { failureType?: string; cause?: any }) : undefined;
    const isFile = d.nesting === 0 && d.line === 1 && d.column === 1 && resolve(d.name) === file;
    if (d.details?.type === "suite" && error?.failureType !== "hookFailed") continue;
    if (error?.failureType === "subtestsFailed") continue;
    const cause = error?.cause;
    const said = isFile ? /^.*Error\b.*$/m.exec(stderr.get(file) ?? "")?.[0] : undefined;
    const line: Line = {
      kind: isFile ? "file" : "test",
      file,
      name: [...(around.get(file) ?? []).slice(0, d.nesting), d.name].join(" > "),
      line: d.line ?? 0,
      // A test marked as to do does not fail the run when it fails.
      state: d.skip !== undefined || d.todo !== undefined ? "skip" : error ? "fail" : "pass",
      assertion: cause?.code === "ERR_ASSERTION",
      message: error ? (said ?? `${cause?.name ? `${cause.name}: ` : ""}${cause?.message ?? cause ?? error.message}`).slice(0, 1000) : "",
    };
    yield `${JSON.stringify(line)}\n`;
  }
}
