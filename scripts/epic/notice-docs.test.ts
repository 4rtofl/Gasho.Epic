// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The documents say who tells Gasho.Epic of a sub-issue now (4rtofl/Gasho.Epic#1800, #1949): the Worker infra/github-events,
// and no workflow of the repositories, whose epic-notify.yml is gone. The Worker's README says how to reach the Cloudflare
// account of the organization 4rtofl, where the Worker is: which login of `cf`, and which account.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
/** What reads as if a repository still had the workflow. */
const STILL_THERE = /残っているあいだ|残します|消すまで|それまでは両方|両方が知らせ/;

describe("who tells Gasho.Epic of a sub-issue (#1949)", () => {
  for (const file of [".github/workflows/epic.yml", "docs/epic-pr.md", "CONTRIBUTING.md"]) {
    it(`${file} names the Worker, and no epic-notify.yml`, () => {
      const text = read(file);
      assert.match(text, /infra\/github-events/);
      assert.doesNotMatch(text, /epic-notify\.yml/);
    });
  }

  it("CONTRIBUTING.md's section of what a person does for the Worker says the Worker tells", () => {
    const section = /\n### sub-issue の知らせの Worker で人が行うこと\n([\s\S]*?)\n##/.exec(read("CONTRIBUTING.md"))?.[1];
    assert.ok(section, "no section");
    assert.match(section, /知らせるのは、この Worker です/);
    assert.doesNotMatch(section, STILL_THERE);
  });
});

describe("infra/github-events/README.md (#1949)", () => {
  const readme = read("infra/github-events/README.md");
  const lines = readme.split("\n");

  it("has no sentence that takes epic-notify.yml to be there still", () => {
    for (const line of lines.filter((l) => l.includes("epic-notify.yml"))) {
      assert.doesNotMatch(line, STILL_THERE, line);
      assert.match(line, /あった|消した/, line);
    }
    assert.doesNotMatch(readme, /2 度受けても/);
  });

  it("says the account is the organization's, and how to find the login and the account", () => {
    const setup = readme.slice(readme.indexOf("\n## 準備（人が行う）\n"), readme.indexOf("\n### 1. "));
    assert.match(setup, /4rtofl の Org/);
    assert.match(setup, /npx cf auth list/);
    assert.match(setup, /npx cf accounts list/);
    assert.match(setup, /CLOUDFLARE_ACCOUNT_ID/);
    assert.match(setup, /More than one account available/);
    // The account's ID is read with cf, not written here, as infra/release-trigger writes none.
    assert.doesNotMatch(readme, /CLOUDFLARE_ACCOUNT_ID=[0-9a-f]{32}/);
  });

  it("every command that reaches the Worker names the account and the login", () => {
    const commands = lines.filter((l) => /npx cf (deploy|workers secrets|observability tail)/.test(l));
    assert.ok(commands.some((l) => l.includes("npx cf deploy") && l.includes("--secrets-file")), "the first deploy");
    assert.ok(commands.some((l) => l.includes("secrets update GITHUB_APP_PRIVATE_KEY")), "the key");
    assert.ok(commands.some((l) => l.includes("secrets update GITHUB_WEBHOOK_SECRET")), "the webhook's secret");
    assert.ok(commands.some((l) => l.includes("observability tail")), "the log");
    for (const line of commands) {
      const calls = line.match(/npx cf (deploy|workers secrets|observability tail)[^`]*/g) ?? [];
      const named = line.match(/CLOUDFLARE_ACCOUNT_ID=<[^>]+> npx cf (deploy|workers secrets|observability tail)[^`]*--profile <[^>]+>/g) ?? [];
      assert.equal(named.length, calls.length, line);
    }
  });
});
