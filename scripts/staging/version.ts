// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The versions the stage's programs say (#686, #688): those gasho-daemon, gasho-hub and gasho-web get when the Epic pull
// request is released. On main their sources stay at an older version (a release writes the version as it builds,
// without committing it), and gasho-hub enables a Beta feature by the versions, so a build as the source is would have
// them off. build.sh runs this before it builds.
//
//   node scripts/staging/version.ts            decides the versions from versions.json and the repositories' tags, writes
//                                              them into the checked out submodules (not committed), and prints them:
//                                              Gasho.Daemon=1.80.0, one a line
//
// What cannot be decided or written ends it with a failure: the stage never goes up with the old versions.
// No secret is used or needed: the tags are read from the public repositories with `git ls-remote`.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { APP_RELEASES, parseVersions, VERSIONS } from "../epic/plan.ts";

/** The newest x.y.z of the tags `<prefix><x.y.z>` in what `git ls-remote --tags` says; other tags are passed over. */
export function lastRelease(lsRemote: string, prefix: string): string {
  const versions = lsRemote
    .split("\n")
    .map((line) => line.split("\t")[1] ?? "")
    .filter((ref) => ref.startsWith(`refs/tags/${prefix}`))
    .map((ref) => ref.slice(`refs/tags/${prefix}`.length))
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .map((v) => v.split(".").map(Number));
  versions.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const last = versions.at(-1);
  if (!last) throw new Error(`no release (a tag ${prefix}x.y.z)`);
  return last.join(".");
}

/**
 * The version after `last` under `series`, as each repository's scripts/release.ts decides it (nextVersion) for a
 * source that changed: <series>.0 when the series is newer, else z up. A series older than `last` throws: the pull
 * request is behind main, and the bot makes its branch again on main.
 */
export function nextVersion(last: string, series: string): string {
  const [x, y, z] = last.split(".").map(Number);
  const [sx, sy] = series.split(".").map(Number);
  const order = sx - x || sy - y;
  if (order < 0) throw new Error(`the series ${series} is older than the last release ${last}`);
  return order > 0 ? `${sx}.${sy}.0` : `${x}.${y}.${z + 1}`;
}

/** The version of each program, by repository, from the text of versions.json and each repository's tags. */
export function stageVersions(versionsJson: string, tagsOf: (repo: string) => string): Record<string, string> {
  const { series } = parseVersions(versionsJson);
  return Object.fromEntries(
    APP_RELEASES.map(({ repo, prefix }) => {
      try {
        return [repo, nextVersion(lastRelease(tagsOf(repo), prefix), series)];
      } catch (e) {
        throw new Error(`${repo}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  );
}

/**
 * Writes `version` into the source checked out at `dir`, with the step its release workflow writes it with
 * (`scripts/release.ts apply`, which reads the plan of the release from $PLAN): where the version is and how it is
 * written are the repository's own. build.sh checks that the built program says it.
 */
export function writeVersion(dir: string, version: string): void {
  execFileSync(process.execPath, ["scripts/release.ts", "apply"], {
    cwd: dir,
    env: { ...process.env, PLAN: JSON.stringify({ release: { version } }) },
    stdio: ["ignore", process.stderr.fd, "inherit"],
  });
}

function main() {
  const root = resolve(import.meta.dirname, "../..");
  // Outside the checkout: in builder.Dockerfile's container, a worktree's .git points to a folder that is not there.
  const git = (...args: string[]) => execFileSync("git", args, { cwd: tmpdir(), encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  const tagsOf = (repo: string) => git("ls-remote", "--tags", "--refs", git("config", "-f", join(root, ".gitmodules"), `submodule.${repo}.url`).trim());
  const versions = stageVersions(readFileSync(join(root, VERSIONS), "utf8"), tagsOf);
  for (const [repo, version] of Object.entries(versions)) {
    writeVersion(join(root, repo), version);
    console.log(`${repo}=${version}`);
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (e) {
    console.error(`::error title=検証ステージの版::版を決められないか、書き込めない：${(e instanceof Error ? e.message : String(e)).replace(/\n/g, " ")}`);
    process.exit(1);
  }
}
