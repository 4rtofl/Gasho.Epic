// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Puts screenshots on the branch `screenshots` of Gasho.Epic and prints the Markdown to paste into the sub PR's body
// (#839, #841). What it does is in branch.ts. It needs no working tree of Gasho.Epic: run it from anywhere with Node 24.
//
//   node scripts/shots/push.ts --repo <repository> --pr <number> <file>[=<alt text>] ...
//     e.g. node scripts/shots/push.ts --repo Gasho.GPUI --pr 271 shots/home.png=ホームの画面 shots/grant-dialog.png
//
// The images go to `<repository>/<number>/<the file's name>`. Stdout gets one line of Markdown per image (the URL fixed
// to the commit); the rest goes to stderr. It exits 1 and pushes nothing when the pull request is not found, a file is
// not an image (PNG, JPEG, GIF, WebP) or is over 5 MB, or a name is already there.
//
// Environment: GH_TOKEN (or GITHUB_TOKEN) that can push to Gasho.Epic; without either, it asks `gh auth token`.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { github, isStatus } from "../lib/github.ts";
import { BRANCH, EPIC_REPO, MAX_BYTES, OWNER, parseArgs, pushShots, USAGE, type Shot } from "./branch.ts";

function token(): string {
  const t = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (t) return t;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  } catch {
    throw new Error("GH_TOKEN が無く、gh auth token も使えない");
  }
}

try {
  const args = parseArgs(process.argv.slice(2), (p) => existsSync(p) && statSync(p).isFile());
  const shots: Shot[] = args.files.map(({ file, alt }) => {
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`${file}：ファイルが無い`);
    if (statSync(file).size > MAX_BYTES) throw new Error(`${file}：大きすぎる（${MAX_BYTES / 1024 / 1024} MB まで）`);
    return { name: basename(file), bytes: readFileSync(file), alt };
  });
  const gh = github(token());
  try {
    await gh.rest("GET", `/repos/${OWNER}/${args.repo}/pulls/${args.pr}`);
  } catch (e) {
    if (isStatus(e, 404)) throw new Error(`${OWNER}/${args.repo}#${args.pr}：PR が見つからない`);
    throw e;
  }
  const pushed = await pushShots(gh, args.repo, args.pr, shots, (line) => console.error(line));
  console.error(`${EPIC_REPO} の ${BRANCH} に${pushed.created ? "（ブランチを作って）" : ""} ${pushed.shots.length} 枚を置いた：${pushed.commit}`);
  for (const s of pushed.shots) console.log(s.markdown);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  console.error(`使い方：${USAGE}`);
  process.exitCode = 1;
}
