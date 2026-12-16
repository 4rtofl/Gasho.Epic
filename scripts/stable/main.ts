// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Checks stable.json (#265), run by the scripts job of .github/workflows/ci.yml on every pull request and push, so a
// wrong stable.json fails a required check.
//
//   node scripts/stable/main.ts [file]   check file (stable.json by default); exits 1 with what is wrong
//
// Environment: GH_TOKEN (any token that reads public repositories; in CI, the Gasho Epic App's with contents to read,
// #965, or GITHUB_TOKEN while that cannot be made, as on a pull request from a fork), optionally STABLE_MAIN (the
// branch of Gasho.Epic epic must be on, main by default). GITHUB_STEP_SUMMARY gets the result.

import { appendFileSync, readFileSync } from "node:fs";
import { env, github, isStatus } from "../lib/github.ts";
import { check, EPIC_REPO, parse, type Release, type Source } from "./check.ts";

const file = process.argv[2] ?? "stable.json";
const main = process.env.STABLE_MAIN || "main";

function summary(markdown: string) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

const api = github(env("GH_TOKEN"));
const releases = new Map<string, Promise<Release[]>>();

const src: Source = {
  releases(repo) {
    if (!releases.has(repo)) {
      releases.set(
        repo,
        Promise.all([
          api.all<{ tag_name: string; draft: boolean; prerelease: boolean }>(`/repos/${repo}/releases`),
          api.all<{ name: string; commit: { sha: string } }>(`/repos/${repo}/tags`),
        ]).then(([rs, tags]) => {
          const commits = new Map(tags.map((t) => [t.name, t.commit.sha]));
          return rs.map((r) => ({ tag: r.tag_name, draft: r.draft, prerelease: r.prerelease, commit: commits.get(r.tag_name) }));
        }),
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
    try {
      const c = await api.rest<{ status: string }>("GET", `/repos/${repo}/compare/${ancestor}...${encodeURIComponent(head)}`);
      return c.status === "ahead" || c.status === "identical";
    } catch (e) {
      if (isStatus(e, 404, 422)) return undefined;
      throw e;
    }
  },
};

const parsed = parse(readFileSync(file, "utf8"));
const errors = "errors" in parsed ? parsed.errors : await check(parsed.stable, src, main);
if ("errors" in parsed || errors.length) {
  summary(`${file} が正しくない：\n${errors.map((e) => `- ${e}`).join("\n")}`);
  process.exitCode = 1;
} else {
  const s = parsed.stable;
  summary(`${file} は正しい：epic ${s.epic.slice(0, 7)}、daemon ${s.daemon}・hub ${s.hub}・web ${s.web}`);
}
