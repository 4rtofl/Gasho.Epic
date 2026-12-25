// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The post to Discord's webhook, for the words on the reviews (main.ts) and the watch on main's macOS checks
// (scripts/macos/, #1550).

import type { DiscordMessage } from "./discord.ts";

/**
 * Posts to the webhook. What goes in the log is the HTTP status only: an error from fetch may carry the URL, and the
 * message the IDs.
 */
export async function postDiscord(hook: string, message: DiscordMessage): Promise<string | undefined> {
  try {
    const res = await fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "gasho-epic-bots" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    return res.ok ? undefined : `HTTP ${res.status}`;
  } catch (e) {
    return e instanceof Error && e.name === "TimeoutError" ? "時間切れ" : "つながらなかった";
  }
}
