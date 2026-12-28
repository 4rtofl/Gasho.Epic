// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Tells Discord when a run of Gasho.iOS's release.yml, which uploads the iPhone app to TestFlight, fails
// (4rtofl/Gasho.Epic#1954). What is told, and how it is told once, is in watch.ts. .github/workflows/macos-main.yml runs
// it, after the watch on main's macOS checks.
//
//   node scripts/ios-release/main.ts watch   reads GitHub, tells Discord, and keeps what was told in a comment. GH_TOKEN,
//                                            GITHUB_REPOSITORY, DISCORD_WEBHOOK_URL. With no webhook it does nothing.
//   node scripts/ios-release/main.ts plan    prints what it would tell; writes and tells nothing. GH_TOKEN.
//
// Ends with 1 when a part of it did not go through (the next run tries once more).

import { env, github, reportUsage, tokenName } from "../lib/github.ts";
import { postDiscord } from "../notify/webhook.ts";
import { sweep } from "./watch.ts";

const cmd = process.argv[2];
if (cmd !== "watch" && cmd !== "plan") {
  console.error("usage: main.ts watch | plan");
  process.exit(2);
}

const TITLE = "Gasho.iOS のリリース";
const hook = process.env.DISCORD_WEBHOOK_URL;
if (cmd === "watch" && !hook) {
  console.log(`::notice title=${TITLE}::STAGING_DISCORD_WEBHOOK_URL がまだ無いので、Gasho.iOS のリリースを見なかった（docs/discord.md）`);
} else {
  const gh = github(env("GH_TOKEN"));
  const warn = (line: string) => console.log(`::warning title=${TITLE}::${line.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
  try {
    const ok = await sweep({
      gh,
      repo: process.env.GITHUB_REPOSITORY ?? "4rtofl/Gasho.Epic",
      now: Date.now(),
      ...(cmd === "watch" && hook ? { post: (m) => postDiscord(hook, m) } : {}),
      log: (line) => console.log(line),
      warn,
    });
    if (!ok) process.exitCode = 1;
  } catch (e) {
    warn(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
  reportUsage(cmd, [{ name: tokenName(), usage: gh.usage() }]);
}
