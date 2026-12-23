// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// Tells Discord when a macOS check of main, or of a commit in its release, fails in Gasho.GPUI, Gasho.Hub or Gasho.Web
// (4rtofl/Gasho.Epic#1550). What is told, and how it is told once, is in watch.ts. .github/workflows/macos-main.yml runs it.
//
//   node scripts/macos/main.ts watch   reads GitHub, tells Discord, and keeps what was told in a comment. GH_TOKEN,
//                                      GITHUB_REPOSITORY, DISCORD_WEBHOOK_URL. With no webhook it does nothing.
//   node scripts/macos/main.ts plan    prints what it would tell; writes and tells nothing. GH_TOKEN.
//
// Ends with 1 when a part of it did not go through (the next run tries once more).

import { env, github, reportUsage, tokenName } from "../lib/github.ts";
import { postDiscord } from "../staging/webhook.ts";
import { sweep } from "./watch.ts";

const cmd = process.argv[2];
if (cmd !== "watch" && cmd !== "plan") {
  console.error("usage: main.ts watch | plan");
  process.exit(2);
}

const hook = process.env.DISCORD_WEBHOOK_URL;
if (cmd === "watch" && !hook) {
  console.log("::notice title=main の macOS::STAGING_DISCORD_WEBHOOK_URL がまだ無いので、main の macOS の確かめを見なかった（docs/staging.md）");
} else {
  const gh = github(env("GH_TOKEN"));
  const warn = (line: string) => console.log(`::warning title=main の macOS::${line.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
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
