// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Checks stable.json (#265), run by the scripts job of .github/workflows/ci.yml on every push, and on every pull
// request but those that only move submodules and the series (scripts/ci/light.ts, #1694), so a wrong stable.json fails a
// required check. It reads nothing else of the working tree, neither versions.json nor the gitlinks. Its daemon, hub and web stay for the install Workers only, until #1020; gpui
// is the version of Gasho (Stable), the app (#1452. check.ts).
//
//   node scripts/stable/main.ts [file]   check file (stable.json by default); exits 1 with what is wrong
//
// Environment: GH_TOKEN (any token that reads public repositories; in CI, the Gasho Epic App's with contents to read,
// #965, or GITHUB_TOKEN while that cannot be made, as on a pull request from a fork), GH_TOKEN_NAME (which token it is,
// for the usage line), optionally STABLE_MAIN (the branch of Gasho.Epic epic must be on, main by default).
// GITHUB_STEP_SUMMARY gets the result, and the API requests made and what was left of the limit (#966).
//
// The apps' tags and their history come over git, not the REST API (#966): finding the release out at an old gitlink
// compares it with every newer release (77 of the 93 requests of a run on 2026-12-16), and CI runs this on every push to
// a pull request. Git reads the public repositories without the API's limit. If git fails, the check reads them through
// the API as before.

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env, github, isStatus, reportUsage, tokenName } from "../lib/github.ts";
import { check, EPIC_REPO, parse, type Release, type Source } from "./check.ts";

const file = process.argv[2] ?? "stable.json";
const main = process.env.STABLE_MAIN || "main";

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

const api = github(env("GH_TOKEN"));
const releases = new Map<string, Promise<Release[]>>();

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const remote = (repo: string) => `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo}`;
let gitFailed = false;
/** Runs f over git; on a failure, says so once and answers undefined, for the caller to read the API instead. */
function overGit<T>(f: () => T): T | undefined {
  if (gitFailed) return undefined;
  try {
    return f();
  } catch (e) {
    gitFailed = true;
    console.log(`::notice title=stable.json::git で読めなかったので、API で読む：${String((e as { stderr?: string }).stderr || (e as Error).message).trim().slice(0, 300)}`);
    return undefined;
  }
}

/** The commit of each tag (an annotated tag's commit, not the tag object), as git ls-remote tells it. */
function tagsOverGit(repo: string): Map<string, string> {
  const tags = new Map<string, string>();
  const peeled = new Set<string>();
  for (const line of git("ls-remote", "--tags", remote(repo)).split("\n")) {
    const m = /^([0-9a-f]{40})\trefs\/tags\/(.+?)(\^\{\})?$/.exec(line);
    if (!m) continue;
    if (m[3]) peeled.add(m[2]);
    if (m[3] || !peeled.has(m[2])) tags.set(m[2], m[1]);
  }
  return tags;
}

/** A bare repository per app, with the history (commits only, no trees: tree:0) of the commits fetched into it. */
const histories = new Map<string, { dir: string; heads: Set<string> }>();
function historyOf(repo: string, head: string): string {
  let h = histories.get(repo);
  if (!h) {
    h = { dir: mkdtempSync(join(tmpdir(), "stable-")), heads: new Set() };
    git("init", "--quiet", "--bare", h.dir);
    histories.set(repo, h);
  }
  if (!h.heads.has(head)) {
    git("-C", h.dir, "fetch", "--quiet", "--no-tags", "--filter=tree:0", remote(repo), head);
    h.heads.add(head);
  }
  return h.dir;
}

/** Whether ancestor is head or in its history: false too when the commit is not in head's history at all. */
function containsOverGit(repo: string, head: string, ancestor: string): boolean {
  const dir = historyOf(repo, head);
  // Only the history of the commits fetched is there: a commit missing is in none of them.
  try {
    git("-C", dir, "cat-file", "-e", `${ancestor}^{commit}`);
  } catch {
    return false;
  }
  try {
    git("-C", dir, "merge-base", "--is-ancestor", ancestor, head);
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
}

const src: Source = {
  releases(repo) {
    if (!releases.has(repo)) {
      const tagged = overGit(() => tagsOverGit(repo));
      releases.set(
        repo,
        Promise.all([
          api.all<{ tag_name: string; draft: boolean; prerelease: boolean }>(`/repos/${repo}/releases`),
          tagged ?? api.all<{ name: string; commit: { sha: string } }>(`/repos/${repo}/tags`).then((tags) => new Map(tags.map((t) => [t.name, t.commit.sha]))),
        ]).then(([rs, commits]) => rs.map((r) => ({ tag: r.tag_name, draft: r.draft, prerelease: r.prerelease, commit: commits.get(r.tag_name) }))),
      );
    }
    return releases.get(repo)!;
  },
  async gitlink(commit, path) {
    try {
      const c = await api.rest<{ type?: string; sha?: string }>("GET", `/repos/${EPIC_REPO}/contents/${path}?ref=${commit}`);
      return c.type === "submodule" ? c.sha : undefined;
    } catch (e) {
      if (isStatus(e, 404)) return undefined;
      throw e;
    }
  },
  async contains(repo, head, ancestor) {
    // Gasho.Epic's main is a branch, and an epic that is not there must say so (undefined): one request, through the API.
    if (repo !== EPIC_REPO && /^[0-9a-f]{40}$/.test(head)) {
      const over = overGit(() => containsOverGit(repo, head, ancestor));
      if (over !== undefined) return over;
    }
    try {
      const c = await api.rest<{ status: string }>("GET", `/repos/${repo}/compare/${ancestor}...${encodeURIComponent(head)}`);
      return c.status === "ahead" || c.status === "identical";
    } catch (e) {
      if (isStatus(e, 404, 422)) return undefined;
      throw e;
    }
  },
};

try {
  const parsed = parse(readFileSync(file, "utf8"));
  const errors = "errors" in parsed ? parsed.errors : await check(parsed.stable, src, main);
  if ("errors" in parsed || errors.length) {
    summary(`${file} が正しくない：\n${errors.map((e) => `- ${e}`).join("\n")}`);
    process.exitCode = 1;
  } else {
    const s = parsed.stable;
    summary(`${file} は正しい：epic ${s.epic.slice(0, 7)}、daemon ${s.daemon}・hub ${s.hub}・web ${s.web}（install Worker のためだけに残す版。#1020）、gpui ${s.gpui ?? "無し（Stable をまだ切り出していない）"}`);
  }
} finally {
  reportUsage("stable.json", [{ name: tokenName(), usage: api.usage() }]);
}
